import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import ffmpegPath from "ffmpeg-static";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as falWebhook } from "@/app/api/webhooks/fal/route";
import { GET as openMedia } from "@/app/media/[id]/[kind]/route";
import { settleStuckJobs, startGeneration, type NewGeneration } from "@/lib/generation-flow";
import { download, MAX_RESULT_BYTES, prepareFile, UnusableFile } from "@/lib/media";
import { deleteOldFiles } from "@/lib/storage";
import { createAdminClient } from "@/lib/supabase/admin";
import { startFakeFal } from "../../scripts/fake-fal";
import { call, createUser, credits, deleteTestUsers, pool } from "./helpers";

if (existsSync(".env")) process.loadEnvFile(".env");

/** Who is signed in when a page asks for a file. Each is a real client with a real session. */
let visitor: SupabaseClient;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => visitor }));

const users: string[] = [];
let fal: Awaited<ReturnType<typeof startFakeFal>>;
let webhookStatuses: number[] = [];

beforeAll(async () => {
  fal = await startFakeFal({
    deliver: async (url, init) => webhookStatuses.push((await falWebhook(new Request(url, init))).status),
  });
  vi.stubEnv("SITE_URL", "http://localhost:3000");
  vi.stubEnv("FAL_KEY", "pretend");
  vi.stubEnv("FAL_QUEUE_URL", fal.url);
  vi.stubEnv("FAL_JWKS_URL", `${fal.url}/.well-known/jwks.json`);
  vi.stubEnv("OPENAI_API_KEY", "pretend");
  vi.stubEnv("MODERATION_URL", `${fal.url}/v1/moderations`);
});
beforeEach(() => {
  webhookStatuses = [];
  fal.files.areDown = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(async () => {
  await fal.close();
  await deleteTestUsers(users);
  await deleteOldFiles(); // their files no longer belong to anyone
  await pool.end();
});

async function userWith(amount: number) {
  const user = await createUser(pool);
  users.push(user);
  await call(pool, "add_credits", user, "purchase", amount, randomUUID());
  return user;
}

const image = { modelId: "flux-schnell", seconds: null, expectedCredits: 1 };
const video = { modelId: "seedance-fast", seconds: 5, expectedCredits: 36 };

/** Makes a take and waits until our webhook has answered. */
async function make(user: string, model: Pick<NewGeneration, "modelId" | "seconds" | "expectedCredits">, prompt = "A lake") {
  const id = randomUUID();
  webhookStatuses = [];
  expect(await startGeneration({ id, userId: user, prompt, aspectRatio: "16:9", ...model })).toBe("started");
  await vi.waitFor(() => expect(webhookStatuses.length).toBeGreaterThan(0), { timeout: 10_000 });
  return id;
}

const read = async (id: string) => (await pool.query("select * from public.generations where id = $1", [id])).rows[0];
const storedFiles = async (user: string): Promise<string[]> =>
  (
    await pool.query("select name from storage.objects where bucket_id = 'takes' and name like $1 order by name", [`${user}/%`])
  ).rows.map(({ name }) => name);
const fetchStored = async (path: string) => {
  const { data, error } = await createAdminClient().storage.from("takes").download(path);
  if (error) throw error;
  return Buffer.from(await data.arrayBuffer());
};
const expire = (id: string) =>
  pool.query("update public.generations set expires_at = now() - interval '1 second' where id = $1", [id]);

describe("a finished take", () => {
  it("is saved in our own storage for 30 days, with a small preview", async () => {
    const user = await userWith(100);
    const id = await make(user, image);
    expect(await storedFiles(user)).toEqual([`${user}/${id}/preview.webp`, `${user}/${id}/take.png`]);

    const take = await read(id);
    expect((await sharp(await fetchStored(take.file_path)).metadata()).format).toBe("png");
    const preview = await fetchStored(take.preview_path);
    expect(await sharp(preview).metadata()).toMatchObject({ format: "webp", width: 640 });
    expect(preview.length).toBeLessThan(60_000);
    expect(Math.round((take.expires_at - Date.now()) / 86_400_000)).toBe(30);
  });

  it("can be a video, whose preview is its first picture", async () => {
    const user = await userWith(100);
    const id = await make(user, video);
    expect(await storedFiles(user)).toEqual([`${user}/${id}/preview.webp`, `${user}/${id}/take.webm`]);
    expect((await sharp(await fetchStored(`${user}/${id}/preview.webp`)).metadata()).format).toBe("webp");
  });

  it("is only fetched once when fal reports it twice", async () => {
    const user = await userWith(100);
    const before = fal.files.downloads;
    await make(user, image, "[twice]");
    await vi.waitFor(() => expect(webhookStatuses).toEqual([200, 200]), { timeout: 10_000 });
    expect(fal.files.downloads - before).toBe(1);
  });
});

describe("nothing is stored and the credits come back", () => {
  it.each([
    ["a picture is unsafe", image, "[unsafe]", "blocked"],
    ["only a later part of a video is unsafe", video, "[unsafe]", "blocked"],
    ["a picture is damaged", image, "[broken]", "failed"],
    ["a video is damaged", video, "[broken]", "failed"],
  ])("when %s", async (_name, model, prompt, failure) => {
    const user = await userWith(100);
    const id = await make(user, model, prompt);
    expect(await read(id)).toMatchObject({ status: "failed", failure });
    expect(await credits(pool, user)).toEqual({ balance: 100, held: 0 });
    expect(await storedFiles(user)).toEqual([]);
  });
});

describe("a take is only charged once it is safely stored", () => {
  async function expectWaitingThenDone(user: string, id: string, repair: () => unknown) {
    expect(webhookStatuses).toEqual([500]); // so fal tries again
    expect((await read(id)).status).toBe("running");
    expect(await credits(pool, user)).toEqual({ balance: 99, held: 1 });
    await repair();
    await pool.query("update public.generations set created_at = now() - interval '16 minutes' where id = $1", [id]);
    await settleStuckJobs();
    expect((await read(id)).status).toBe("succeeded");
    expect(await credits(pool, user)).toEqual({ balance: 99, held: 0 });
    expect(await storedFiles(user)).toHaveLength(2);
  }

  it("when fal's file can't be downloaded at first", async () => {
    const user = await userWith(100);
    fal.files.areDown = true;
    const id = await make(user, image);
    await expectWaitingThenDone(user, id, () => (fal.files.areDown = false));
  });

  it("when our storage refuses it at first", async () => {
    const user = await userWith(100);
    const { rows } = await pool.query("select allowed_mime_types as types from storage.buckets where id = 'takes'");
    const setTypes = (types: string[]) =>
      pool.query("update storage.buckets set allowed_mime_types = $1 where id = 'takes'", [types]);
    try {
      await setTypes(["image/gif"]);
      const id = await make(user, image);
      await expectWaitingThenDone(user, id, () => setTypes(rows[0].types));
    } finally {
      await setTypes(rows[0].types);
    }
  });
});

describe("the clean-up", () => {
  it("deletes expired takes and leftovers, and nothing else", async () => {
    const user = await userWith(100);
    const [old, current] = [await make(user, image), await make(user, image)];
    const leftovers = [`${user}/${randomUUID()}/take.png`, `${user}/not-a-take/take.png`];
    for (const path of leftovers) {
      const { error } = await createAdminClient()
        .storage.from("takes")
        .upload(path, Buffer.from("x"), { contentType: "image/png" });
      expect(error).toBeNull();
    }
    await expire(old);

    expect(await deleteOldFiles()).toBeGreaterThanOrEqual(4);
    expect(await storedFiles(user)).toEqual([`${user}/${current}/preview.webp`, `${user}/${current}/take.png`]);
    await expect(fetchStored(`${user}/${old}/take.png`)).rejects.toBeTruthy();
    // The record stays, because the credits were spent.
    expect((await read(old)).status).toBe("succeeded");
    expect((await credits(pool, user)).balance).toBe(98);
  });

  it("deletes files that arrive after the job was given up", async () => {
    const user = await userWith(100);
    const id = await make(user, image, "[broken]");
    await createAdminClient()
      .storage.from("takes")
      .upload(`${user}/${id}/take.png`, Buffer.from("x"), { contentType: "image/png" });
    await deleteOldFiles();
    expect(await storedFiles(user)).toEqual([]);
  });
});

describe("opening a file", () => {
  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = process.env;
  const newVisitor = () =>
    createClient(SUPABASE_URL!, SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });

  /** A real account that signs in like a real visitor. */
  async function signIn() {
    const login = { email: `${randomUUID()}@example.test`, password: randomUUID() };
    const { data, error } = await createAdminClient().auth.admin.createUser({ ...login, email_confirm: true });
    if (error) throw error;
    users.push(data.user.id);
    const client = newVisitor();
    expect((await client.auth.signInWithPassword(login)).error).toBeNull();
    return { client, id: data.user.id };
  }
  const open = (id: string, kind: string) =>
    openMedia(new Request("http://localhost/"), { params: Promise.resolve({ id, kind }) });

  let ada: Awaited<ReturnType<typeof signIn>>;
  let take: string;
  beforeAll(async () => {
    ada = await signIn();
    await call(pool, "add_credits", ada.id, "purchase", 100, randomUUID());
    take = await make(ada.id, image);
  });
  beforeEach(() => {
    visitor = ada.client;
  });

  it("works for its owner", async () => {
    const response = await open(take, "preview");
    expect(response.status).toBe(307);
    expect(response.headers.get("cache-control")).toBe("private, max-age=3000");
    const picture = await fetch(response.headers.get("location")!);
    expect(picture.headers.get("content-type")).toBe("image/webp");
    expect((await sharp(Buffer.from(await picture.arrayBuffer())).metadata()).width).toBe(640);
  });

  it("downloads with a sensible name", async () => {
    const response = await open(take, "download");
    const file = await fetch(response.headers.get("location")!);
    expect(file.headers.get("content-disposition")).toContain(`reelforge-${take.slice(0, 8)}.png`);
    await file.body?.cancel();
  });

  it("fails for another user, a signed-out visitor and a made-up address", async () => {
    visitor = (await signIn()).client;
    expect((await open(take, "file")).status).toBe(404);
    visitor = newVisitor();
    expect((await open(take, "file")).status).toBe(404);
    visitor = ada.client;
    expect((await open(randomUUID(), "file")).status).toBe(404);
    expect((await open(take, "secrets")).status).toBe(404);
    expect((await open("../../etc", "file")).status).toBe(404);
  });

  it("fails once the take has expired, even before the clean-up runs", async () => {
    const old = await make(ada.id, image);
    await expire(old);
    expect((await open(old, "file")).status).toBe(404);
  });

  it("can't be done around our server", async () => {
    const { file_path: path } = await read(take);
    expect((await fetch(`${SUPABASE_URL}/storage/v1/object/public/takes/${path}`)).ok).toBe(false);
    const storage = ada.client.storage.from("takes");
    expect((await storage.download(path)).error).not.toBeNull();
    expect((await storage.createSignedUrl(path, 60)).error).not.toBeNull();
    expect((await storage.list(ada.id)).data ?? []).toEqual([]);
    const upload = await storage.upload(`${ada.id}/x/take.png`, Buffer.from("x"), { contentType: "image/png" });
    expect(upload.error).not.toBeNull();
    await storage.remove([path]);
    expect(await storedFiles(ada.id)).toContain(path);
  });
});

describe("reading a file from outside", () => {
  it("accepts the MP4 files that real models make, and looks at every second", async () => {
    const folder = mkdtempSync(join(tmpdir(), "reelforge-test-"));
    try {
      const path = join(folder, "a.mp4");
      execFileSync(ffmpegPath!, ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=1920x1080:d=5:r=10", "-pix_fmt", "yuv420p", path]);
      const file = await prepareFile("video", readFileSync(path));
      expect(file).toMatchObject({ type: "video/mp4", extension: "mp4" });
      expect(file.frames).toHaveLength(5);
      expect(await sharp(file.frames[0]!).metadata()).toMatchObject({ width: 1024, height: 576 });
    } finally {
      rmSync(folder, { recursive: true });
    }
  });

  it.each([
    ["a playlist that points at other files", "#EXTM3U\nfile:///etc/passwd\n"],
    ["a web page", "<html></html>"],
    ["an empty file", ""],
  ])("refuses %s", async (_name, text) => {
    await expect(prepareFile("video", Buffer.from(text))).rejects.toThrow(UnusableFile);
    await expect(prepareFile("image", Buffer.from(text))).rejects.toThrow(UnusableFile);
  });

  it("stops downloading a file that is too large", async () => {
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1024 * 1024;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    const fetching = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(endless));
    await expect(download("https://example.test/huge")).rejects.toThrow(/too large/);
    fetching.mockRestore();
    expect(sent).toBeLessThan(MAX_RESULT_BYTES + 5 * 1024 * 1024);
  });
});
