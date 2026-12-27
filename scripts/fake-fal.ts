/**
 * A pretend fal.ai that runs on this computer, costs nothing and fails on command.
 * It speaks the same language as the real queue: same addresses, statuses and
 * signed webhooks. Put one of these words in a prompt to choose what happens:
 *
 *   [fail]    the job fails
 *   [refuse]  the job is refused straight away
 *   [refuse-kling]  only Kling refuses the job, to try half a comparison
 *   [lost]    the job is accepted, but the answer never reaches us
 *   [busy]    the server errors and no job is created
 *   [silent]  the job finishes, but no webhook is sent
 *   [stuck]   the job never finishes
 *   [twice]   the webhook is sent twice
 *   [empty]   the webhook arrives without the result in it
 *   [broken]  the finished file is damaged
 *   [marked]  fal's own safety checker marks the finished picture
 *
 * It also pretends to be OpenAI's content check:
 *
 *   [ai-adult], [ai-violence], [ai-minors]   the prompt is blocked by the AI check
 *   [unsafe]       the finished picture, or a later part of the video, is blocked by the AI check
 *   [check-later]  the AI check breaks after the prompt was approved
 */
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";

type Job = { id: string; prompt: string; webhook: string; done: boolean; error?: string; output: object };
type Options = {
  port?: number;
  delayMs?: number;
  /** Tests replace this to call the webhook code directly. */
  deliver?: (url: string, init: RequestInit) => Promise<unknown>;
};

export async function startFakeFal({ port = 0, delayMs = 0, deliver = fetch }: Options = {}) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const jobs = new Map<string, Job>();
  const cancelled: string[] = [];
  let submissions = 0;
  const inputs: { endpoint: string; input: Record<string, unknown> }[] = [];
  const moderation = { checked: 0, isDown: false, flagImages: false };
  const files = { downloads: 0, areDown: false };

  async function moderate(body: string): Promise<object> {
    moderation.checked++;
    const { input } = JSON.parse(body) as { input: { text?: string; image_url?: { url: string } }[] };
    const text = input.map((part) => part.text ?? "").join(" ");
    const picture = input.find((part) => part.image_url)?.image_url?.url;
    const isBadImage = picture !== undefined && (moderation.flagImages || (await isRed(picture)));
    const categories = {
      sexual: isBadImage || text.includes("[ai-adult]"),
      "sexual/minors": text.includes("[ai-minors]"),
      "violence/graphic": text.includes("[ai-violence]"),
    };
    if (text.includes("[check-later]")) moderation.isDown = true;
    return { results: [{ flagged: Object.values(categories).includes(true), categories }] };
  }

  /** Signs a message exactly like fal does. */
  function signedRequest(body: string, requestId: string, timestamp = Math.floor(Date.now() / 1000)): RequestInit {
    const userId = "fake-user";
    const hash = createHash("sha256").update(body).digest("hex");
    const signature = sign(null, Buffer.from([requestId, userId, timestamp, hash].join("\n")), privateKey);
    return {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "x-fal-webhook-request-id": requestId,
        "x-fal-webhook-user-id": userId,
        "x-fal-webhook-timestamp": String(timestamp),
        "x-fal-webhook-signature": signature.toString("hex"),
      },
    };
  }

  async function finish(job: Job) {
    if (job.prompt.includes("[stuck]") || cancelled.includes(job.id)) return;
    job.done = true;
    if (job.prompt.includes("[fail]")) job.error = "The pretend model failed, as requested";
    if (job.prompt.includes("[silent]")) return;
    const body = JSON.stringify({
      request_id: job.id,
      gateway_request_id: job.id,
      status: job.error ? "ERROR" : "OK",
      ...(job.error ? { error: job.error } : {}),
      payload: job.error || job.prompt.includes("[empty]") ? null : job.output,
    });
    for (let i = 0; i < (job.prompt.includes("[twice]") ? 2 : 1); i++) {
      await deliver(job.webhook, signedRequest(body, job.id)).catch((error) => console.error("Webhook failed:", error));
    }
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, `http://${request.headers.host}`);
    const send = (status: number, data: object) => {
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));
    };

    if (url.pathname === "/.well-known/jwks.json") return send(200, { keys: [publicKey.export({ format: "jwk" })] });
    if (url.pathname.startsWith("/files/")) {
      files.downloads++;
      return files.areDown ? send(503, {}) : sendFile(url, response);
    }
    if (url.pathname === "/v1/moderations") {
      return moderation.isDown ? send(503, {}) : send(200, await moderate(await readBody(request)));
    }
    if (!request.headers.authorization?.startsWith("Key ")) return send(401, { detail: "No key" });

    const existing = url.pathname.match(/\/requests\/([\w-]+)(?:\/(status|cancel))?$/);
    if (existing) {
      const job = jobs.get(existing[1]!);
      if (!job) return send(404, { status: "NOT_FOUND" });
      if (existing[2] === "cancel") {
        if (job.done) return send(400, { status: "ALREADY_COMPLETED" });
        cancelled.push(job.id);
        return send(202, { status: "CANCELLATION_REQUESTED" });
      }
      if (existing[2] === "status") {
        return send(200, { status: job.done ? "COMPLETED" : "IN_PROGRESS", request_id: job.id, error: job.error });
      }
      return job.error ? send(422, { detail: job.error }) : send(200, job.output);
    }

    // A new job.
    submissions++;
    const input = JSON.parse(await readBody(request));
    const { prompt, image_size: size, aspect_ratio: ratio } = input;
    inputs.push({ endpoint: url.pathname.slice(1), input });
    if (prompt.includes("[refuse]")) return send(422, { detail: "Refused, as requested" });
    // Like the real one, it needs to be able to open the starting picture.
    if (url.pathname.endsWith("/image-to-video") && !(await canOpen(input.image_url))) {
      return send(422, { detail: "The picture could not be opened" });
    }
    if (prompt.includes("[refuse-kling]") && url.pathname.includes("kling")) return send(422, { detail: "Refused" });
    if (prompt.includes("[busy]")) return send(503, { detail: "Busy, as requested" });

    const id = randomUUID();
    const folder = `http://localhost:${(server.address() as AddressInfo).port}/files`;
    const kind = prompt.includes("[broken]") ? "broken" : prompt.includes("[unsafe]") ? "unsafe" : "sample";
    const output = url.pathname.includes("video")
      ? { video: { url: `${folder}/${kind}.webm?ratio=${ratio}` } }
      : {
          images: [
            { url: `${folder}/${id}.png?w=${size?.width ?? 1280}&h=${size?.height ?? 720}&kind=${kind}` },
          ],
          has_nsfw_concepts: [prompt.includes("[marked]")],
        };
    const job: Job = { id, prompt, webhook: url.searchParams.get("fal_webhook")!, done: false, output };
    jobs.set(id, job);
    setTimeout(() => void finish(job), delayMs);
    if (prompt.includes("[lost]")) return request.socket.destroy();
    send(200, { request_id: id, gateway_request_id: id });
  });

  await new Promise<void>((resolve) => server.listen(port, resolve));
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    jobs,
    cancelled,
    moderation,
    files,
    signedRequest,
    inputs,
    submissions: () => submissions,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

const canOpen = (link: unknown) =>
  typeof link === "string" && fetch(link).then((answer) => answer.ok && answer.headers.get("content-type") === "image/jpeg", () => false);

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString();
}

const skies = [
  ["#1c3a3c", "#ffb061", "#7d3d22"],
  ["#07141c", "#4d8f96", "#050d11"],
  ["#7f9d90", "#ece3c8", "#27433a"],
  ["#0c1520", "#d3703f", "#0b1119"],
];

/** In this pretend world, a red picture is an unsafe one. */
async function isRed(dataUrl: string) {
  const picture = Buffer.from(dataUrl.split(",")[1]!, "base64");
  const [red, green, blue] = (await sharp(picture).stats()).channels.map(({ mean }) => mean);
  return red! > 180 && green! < 60 && blue! < 60;
}

/** A drawn landscape, different for every job, standing in for an AI result. */
async function sendFile(url: URL, response: ServerResponse) {
  const kind = url.searchParams.get("kind");
  if (kind === "broken" || url.pathname.endsWith("/broken.webm")) {
    response.writeHead(200).end("This is not a picture or a video.");
    return;
  }
  if (url.pathname.endsWith(".webm")) {
    // unsafe.webm looks fine for three seconds and then turns red.
    const name = url.pathname.endsWith("/unsafe.webm") ? "unsafe" : "sample";
    const file = readFileSync(new URL(`./${name}.webm`, import.meta.url));
    response.writeHead(200, { "content-type": "video/webm", "content-length": file.length }).end(file);
    return;
  }
  const [w, h] = [Number(url.searchParams.get("w")) || 1280, Number(url.searchParams.get("h")) || 720];
  const seed = createHash("sha256").update(url.pathname).digest();
  const [top, glow, land] = skies[seed[0]! % skies.length]!;
  const ridge = (level: number, offset: number) =>
    `M0 ${h}V${h * level}` +
    Array.from({ length: 9 }, (_, i) => `L${(w * i) / 8} ${h * (level + (seed[i + offset]! / 255 - 0.5) * 0.16)}`).join("") +
    `V${h}Z`;
  const scene = `
    <circle cx="${w * (0.2 + (seed[1]! / 255) * 0.6)}" cy="${h * 0.42}" r="${Math.min(w, h) * 0.11}" fill="#fff3d1"/>
    <path d="${ridge(0.62, 2)}" fill="${land}" opacity=".55"/><path d="${ridge(0.78, 12)}" fill="${land}"/>`;
  const drawing = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
      <defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${top}"/><stop offset=".8" stop-color="${glow}"/></linearGradient></defs>
      <rect width="${w}" height="${h}" fill="${kind === "unsafe" ? "#ff0000" : "url(#s)"}"/>
      ${kind === "unsafe" ? "" : scene}
    </svg>`;
  const picture = await sharp(Buffer.from(drawing)).png().toBuffer();
  response.writeHead(200, { "content-type": "image/png" }).end(picture);
}

if (import.meta.main) {
  const fake = await startFakeFal({ port: 54400, delayMs: 4000 });
  console.log(`Pretend fal.ai and content check are ready at ${fake.url}. Nothing here costs money.`);
}
