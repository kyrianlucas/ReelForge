import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generate } from "@/actions/generate";
import { animateTake, deleteTake, uploadPicture } from "@/actions/takes";
import { POST as falWebhook } from "@/app/api/webhooks/fal/route";
import { GET as openMedia } from "@/app/media/[id]/[kind]/route";
import { startGeneration, type NewGeneration } from "@/lib/generation-flow";
import { addPicture, findMyPicture } from "@/lib/pictures";
import { deleteOldFiles } from "@/lib/storage";
import { getMyTakes } from "@/lib/studio";
import { createAdminClient } from "@/lib/supabase/admin";
import { startFakeFal } from "../../scripts/fake-fal";
import { actAs, call, createUser, credits, deleteTestUsers, inRollback, pool, type Db } from "./helpers";

if (existsSync(".env")) process.loadEnvFile(".env");

/** Who is signed in. Each is a real client with a real session. */
let visitor: SupabaseClient;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => visitor }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));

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
  fal.moderation.isDown = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(async () => {
  await fal.close();
  await deleteTestUsers(users);
  await deleteOldFiles(); // their files no longer belong to anyone
  await pool.end();
});

async function userWith(amount: number, db: Db = pool) {
  const user = await createUser(db);
  if (db === pool) users.push(user);
  if (amount > 0) await call(db, "add_credits", user, "purchase", amount, randomUUID());
  return user;
}
/** A real account that signs in like a real visitor. */
async function signIn(amount: number) {
  const login = { email: `${randomUUID()}@example.test`, password: randomUUID() };
  const { data, error } = await createAdminClient().auth.admin.createUser({ ...login, email_confirm: true });
  if (error) throw error;
  users.push(data.user.id);
  await call(pool, "add_credits", data.user.id, "purchase", amount, randomUUID());
  const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  expect((await client.auth.signInWithPassword(login)).error).toBeNull();
  return { client, id: data.user.id };
}

const seedance = { modelId: "seedance-fast", seconds: 5, expectedCredits: 36 };
const kling = { modelId: "kling-turbo", seconds: 5, expectedCredits: 105 };
const flux = { modelId: "flux-schnell", seconds: null, expectedCredits: 1 };
type Setup = Pick<NewGeneration, "modelId" | "seconds" | "expectedCredits">;

const newJob = (userId: string, setup: Setup, change: Partial<NewGeneration> = {}): NewGeneration => ({
  id: randomUUID(),
  userId,
  prompt: "A quiet lake",
  aspectRatio: "16:9",
  ...setup,
  ...change,
});
const newComparison = (userId: string, change: Partial<NewGeneration> = {}) =>
  newJob(userId, seedance, { rival: { id: randomUUID(), modelId: "kling-turbo", expectedCredits: 105 }, ...change });

const webhooks = (count: number) =>
  vi.waitFor(() => expect(webhookStatuses).toHaveLength(count), { timeout: 10_000 });
const takesOf = async (db: Db, user: string) =>
  (await db.query("select * from public.generations where user_id = $1 order by credits", [user])).rows;
const storedFiles = async (user: string): Promise<string[]> =>
  (await pool.query("select name from storage.objects where name like $1 order by name", [`${user}/%`])).rows.map((r) => r.name);
const picture = (width = 640, height = 480, background = "#336655") =>
  sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
const open = (id: string, kind: string) => openMedia(new Request("http://localhost/"), { params: Promise.resolve({ id, kind }) });
const form = (fields: Record<string, string | Blob>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

describe("a video from a picture", () => {
  it.each([
    [seedance, "fal-ai/bytedance/seedance/v1/pro/fast/image-to-video", { aspect_ratio: "auto", resolution: "720p" }],
    [kling, "fal-ai/kling-video/v2.5-turbo/pro/image-to-video", {}],
  ])("sends the picture to $modelId and costs the normal price", async (setup, endpoint, extra) => {
    const user = await userWith(200);
    const { id: uploadId } = await addPicture(user, await picture());
    const job = newJob(user, setup, { aspectRatio: "auto", uploadId });
    expect(await startGeneration(job)).toBe("started");
    await webhooks(1);

    const sent = fal.inputs.at(-1)!;
    expect(sent.endpoint).toBe(endpoint);
    const { image_url: link, ...input } = sent.input;
    expect(input).toEqual(expect.objectContaining({ prompt: "A quiet lake", duration: "5", ...extra }));
    if (setup === kling) expect(input).not.toHaveProperty("aspect_ratio");
    expect(link).toContain(`${user}/${uploadId}/source.jpg?token=`);

    expect((await takesOf(pool, user))[0]).toMatchObject({ status: "succeeded", fal_endpoint: endpoint });
    expect(await credits(pool, user)).toEqual({ balance: 200 - setup.expectedCredits, held: 0 });
  });

  it("goes along with the job when the real fal can't reach this computer, and no webhook is asked for", async () => {
    const user = await userWith(200);
    const { id: uploadId } = await addPicture(user, await picture());
    const realFetch = globalThis.fetch;
    const sent: { url: string; input: Record<string, string> }[] = [];
    vi.stubEnv("FAL_QUEUE_URL", "https://queue.fal.run");
    vi.stubEnv("FAL_JWKS_URL", "https://rest.fal.ai/.well-known/jwks.json");
    vi.stubEnv("MODERATION_URL", "https://api.openai.com/v1/moderations");
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      const address = url instanceof Request ? url.url : String(url);
      if (!address.startsWith("https://queue.fal.run/")) return realFetch(url, init);
      sent.push({ url: address, input: JSON.parse(String(init!.body)) });
      return Response.json({ request_id: randomUUID() });
    });
    try {
      expect(await startGeneration(newJob(user, seedance, { aspectRatio: "auto", uploadId }))).toBe("started");
    } finally {
      vi.stubGlobal("fetch", realFetch);
      vi.stubEnv("FAL_QUEUE_URL", fal.url);
      vi.stubEnv("FAL_JWKS_URL", `${fal.url}/.well-known/jwks.json`);
      vi.stubEnv("MODERATION_URL", `${fal.url}/v1/moderations`);
    }
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("https://queue.fal.run/fal-ai/bytedance/seedance/v1/pro/fast/image-to-video");
    const image = Buffer.from(sent[0]!.input.image_url!.replace("data:image/jpeg;base64,", ""), "base64");
    expect((await sharp(image).metadata()).format).toBe("jpeg");
  });

  it("only starts from the user's own, checked and fresh picture", async () => {
    await inRollback(async (db) => {
      const [ada, bob] = [await userWith(500, db), await userWith(500, db)];
      const add = async (owner: string) => {
        const id = randomUUID();
        expect(await call(db, "start_upload", owner, id)).toBe("ok");
        return id;
      };
      const start = (upload: string | null, shape = "auto", model = "seedance-fast", seconds: number | null = 5, price = 36) =>
        call(db, "start_generation", ada, randomUUID(), model, "x", seconds, shape, price, upload);

      const mine = await add(ada);
      expect(await start(mine)).toBe("picture_gone"); // not checked yet
      await call(db, "finish_upload", mine, "a.jpg");
      const theirs = await add(bob);
      await call(db, "finish_upload", theirs, "b.jpg");

      expect(await start(theirs)).toBe("picture_gone");
      expect(await start(randomUUID())).toBe("picture_gone");
      expect(await start(mine, "16:9")).toBe("unavailable");
      expect(await start(null, "auto")).toBe("unavailable");
      expect(await start(mine, "auto", "flux-schnell", null, 1)).toBe("unavailable");
      expect(await credits(db, ada)).toEqual({ balance: 500, held: 0 });

      expect(await start(mine)).toBe("started");
      await db.query("update public.uploads set expires_at = now() where id = $1", [mine]);
      expect(await start(mine)).toBe("picture_gone");
    });
  });
});

describe("adding a picture", () => {
  it("is limited per minute and per day, and closed to suspended accounts", async () => {
    await inRollback(async (db) => {
      const ada = await userWith(0, db);
      const start = () => call(db, "start_upload", ada, randomUUID());
      for (let i = 0; i < 6; i++) expect(await start()).toBe("ok");
      expect(await start()).toBe("too_fast");
      await db.query("update public.uploads set created_at = now() - interval '1 hour' where user_id = $1", [ada]);
      await db.query("update public.app_settings set max_uploads_per_day = 6");
      expect(await start()).toBe("daily_limit");
      await db.query("update public.profiles set status = 'suspended' where id = $1", [ada]);
      expect(await start()).toBe("account_suspended");
    });
  });

  it("can't get past the limit by sending many at the same moment", async () => {
    const ada = await userWith(0);
    const answers = await Promise.all(Array.from({ length: 15 }, () => call(pool, "start_upload", ada, randomUUID())));
    expect(answers.filter((answer) => answer === "ok")).toHaveLength(6);
  });

  it("stores nothing when the picture is refused", async () => {
    const ada = await userWith(0);
    expect((await addPicture(ada, await picture(640, 480, "#ff0000"))).error).toMatch(/isn't allowed/);
    expect((await addPicture(ada, await picture(1000, 350))).error).toMatch(/long and narrow/);
    expect((await addPicture(ada, Buffer.from("<svg/>"))).error).toMatch(/JPEG, PNG or WebP/);
    fal.moderation.isDown = true;
    await expect(addPicture(ada, await picture())).rejects.toThrow(/content check/);
    expect(await storedFiles(ada)).toEqual([]);
  });

  it("works from the form, and only its owner can see it", async () => {
    const [ada, bob] = await Promise.all([signIn(1), signIn(1)]);
    visitor = ada.client;
    const { id } = await uploadPicture(form({ picture: new Blob([new Uint8Array(await picture())]) }));
    expect(await findMyPicture(id!)).toBe(id);
    const link = (await open(id!, "source")).headers.get("location")!;
    expect((await fetch(link)).headers.get("content-type")).toBe("image/jpeg");
    expect((await open(id!, "file")).status).toBe(404);

    visitor = bob.client;
    expect(await findMyPicture(id!)).toBeNull();
    expect((await open(id!, "source")).status).toBe(404);
  });

  it("is deleted after a day, with two spare hours for jobs that just started", async () => {
    const ada = await userWith(0);
    const { id } = await addPicture(ada, await picture());
    const expireAgo = (time: string) =>
      pool.query("update public.uploads set expires_at = now() - $2::interval where id = $1", [id, time]);
    await expireAgo("1 hour");
    await deleteOldFiles();
    expect(await storedFiles(ada)).toHaveLength(1);
    await expireAgo("121 minutes");
    await deleteOldFiles();
    expect(await storedFiles(ada)).toEqual([]);
  });
});

describe("a comparison", () => {
  it("makes the same shot twice and charges for both", async () => {
    const ada = await userWith(200);
    const job = newComparison(ada);
    expect(await startGeneration(job)).toBe("started");
    await webhooks(2);
    expect(await takesOf(pool, ada)).toMatchObject([
      { id: job.id, model_id: "seedance-fast", credits: "36", status: "succeeded", comparison_id: job.id },
      { id: job.rival!.id, model_id: "kling-turbo", credits: "105", status: "succeeded", comparison_id: job.id },
    ]);
    expect(await credits(pool, ada)).toEqual({ balance: 200 - 141, held: 0 });
  });

  it("only charges the half that worked", async () => {
    const ada = await userWith(200);
    expect(await startGeneration(newComparison(ada, { prompt: "[refuse-kling]" }))).toBe("half_refused");
    await webhooks(1);
    expect((await takesOf(pool, ada)).map(({ status }) => status)).toEqual(["succeeded", "failed"]);
    expect(await credits(pool, ada)).toEqual({ balance: 200 - 36, held: 0 });
  });

  it("starts once, even when the same click arrives 10 times at once", async () => {
    const ada = await userWith(1000);
    const before = fal.submissions();
    const job = newComparison(ada);
    const answers = await Promise.all(Array.from({ length: 10 }, () => startGeneration(job)));
    expect(answers.filter((answer) => answer === "started")).toHaveLength(1);
    await webhooks(2);
    expect(fal.submissions() - before).toBe(2);
    expect(await credits(pool, ada)).toEqual({ balance: 1000 - 141, held: 0 });
  });

  it("works from a picture too", async () => {
    const ada = await userWith(200);
    const { id: uploadId } = await addPicture(ada, await picture());
    expect(await startGeneration(newComparison(ada, { uploadId, aspectRatio: "auto" }))).toBe("started");
    await webhooks(2);
    expect((await credits(pool, ada)).balance).toBe(59);
  });

  const compare = (db: Db, user: string, change: { ids?: string[]; models?: string[]; seconds?: number | null; prices?: number[] } = {}) =>
    call(
      db,
      "start_comparison",
      user,
      change.ids ?? [randomUUID(), randomUUID()],
      change.models ?? ["seedance-fast", "kling-turbo"],
      "x",
      change.seconds === undefined ? 5 : change.seconds,
      "16:9",
      change.prices ?? [36, 105],
    );
  const same = randomUUID();

  it.each([
    ["the user can't afford both", 140, {}, "insufficient_credits"],
    ["the second price is old", 500, { prices: [36, 104] }, "price_changed"],
    ["the first price is old", 500, { prices: [35, 105] }, "price_changed"],
    ["both models are the same", 500, { models: ["seedance-fast", "seedance-fast"], prices: [36, 36] }, "unavailable"],
    ["one makes a picture and the other a video", 500, { models: ["flux-schnell", "kling-turbo"], prices: [1, 105] }, "unavailable"],
    ["there are three", 500, { ids: [randomUUID(), randomUUID(), randomUUID()] }, "unavailable"],
    ["both have the same name", 500, { ids: [same, same] }, "unavailable"],
    ["a model doesn't exist", 500, { models: ["seedance-fast", "nope"] }, "unavailable"],
  ])("reserves nothing when %s", async (_name, balance, change, answer) => {
    await inRollback(async (db) => {
      const ada = await userWith(balance, db);
      expect(await compare(db, ada, change)).toBe(answer);
      expect(await takesOf(db, ada)).toEqual([]);
      expect(await credits(db, ada)).toEqual({ balance, held: 0 });
    });
  });

  it("counts as two takes for the limit per minute", async () => {
    await inRollback(async (db) => {
      const ada = await userWith(1000, db);
      expect(await compare(db, ada)).toBe("started");
      expect(await compare(db, ada)).toBe("too_fast"); // only one place is left
      expect(await takesOf(db, ada)).toHaveLength(2);
    });
  });

  it("pauses everyone and reserves nothing when only half fits under the daily cap", async () => {
    await inRollback(async (db) => {
      const ada = await userWith(1000, db);
      await db.query("delete from public.owner_alerts where key like 'daily_cap:%'");
      // Room for Seedance (US$0.12), but not for Kling (US$0.35) as well.
      await db.query("update public.app_settings set daily_cap_usd = private.spent_today() + 0.40");
      expect(await compare(db, ada)).toBe("paused");
      expect(await takesOf(db, ada)).toEqual([]);
      expect(await credits(db, ada)).toEqual({ balance: 1000, held: 0 });
      expect((await db.query("select private.is_generation_paused() as paused")).rows[0].paused).toBe(true);
      expect((await db.query("select from public.owner_alerts where key like 'daily_cap:%'")).rows).toHaveLength(1);
    });
  });

  it("doesn't use up the free take when it can't start", async () => {
    await inRollback(async (db) => {
      const ada = await userWith(0, db);
      await db.query("update auth.users set email_confirmed_at = now() where id = $1", [ada]);
      const images = { models: ["flux-schnell", "flux-2-pro"], seconds: null, prices: [1, 9] };
      expect(await compare(db, ada, images)).toBe("insufficient_credits");
      expect(await credits(db, ada)).toEqual({ balance: 0, held: 0 });
      expect(await call(db, "start_generation", ada, randomUUID(), "flux-schnell", "x", null, "16:9", 1)).toBe("started");
    });
  });

  it("can be started from the form, and blocked words stop both", async () => {
    const ada = await signIn(200);
    visitor = ada.client;
    const send = (prompt: string) =>
      generate(
        {},
        form({
          requestId: randomUUID(),
          rivalId: randomUUID(),
          rivalModelId: "kling-turbo",
          rivalCredits: "105",
          modelId: "seedance-fast",
          expectedCredits: "36",
          seconds: "5",
          aspectRatio: "16:9",
          prompt,
        }),
      );
    expect((await send("a nude portrait")).error).toMatch(/no credits were used/);
    expect((await credits(pool, ada.id)).balance).toBe(200);
    expect((await send("A quiet lake")).notice).toBeTruthy();
    await webhooks(2);
    expect((await credits(pool, ada.id)).balance).toBe(59);
  });
});

describe("the gallery", () => {
  let ada: Awaited<ReturnType<typeof signIn>>;
  let bob: Awaited<ReturnType<typeof signIn>>;
  let still: string;
  beforeAll(async () => {
    [ada, bob] = await Promise.all([signIn(1000), signIn(100)]);
    still = randomUUID();
    webhookStatuses = [];
    expect(await startGeneration(newJob(ada.id, flux, { id: still }))).toBe("started");
    await webhooks(1);
  });
  beforeEach(() => {
    visitor = ada.client;
  });
  const makeRoom = () =>
    pool.query("update public.generations set created_at = created_at - interval '2 minutes' where user_id = $1", [ada.id]);
  const remove = (id: string) => deleteTake({}, form({ takeId: id }));

  it("turns one of the user's own pictures into a starting picture", async () => {
    await expect(animateTake({}, form({ takeId: still }))).rejects.toThrow(/NEXT_REDIRECT/);
    const { rows } = await pool.query("select id from public.uploads where user_id = $1 and path is not null", [ada.id]);
    expect(rows).toHaveLength(1);
    expect(await findMyPicture(rows[0].id)).toBe(rows[0].id);

    visitor = bob.client;
    expect((await animateTake({}, form({ takeId: still }))).error).toMatch(/no longer available/);
  });

  it("can be filtered and read in pages, without splitting a comparison", async () => {
    await makeRoom();
    expect(await startGeneration(newComparison(ada.id))).toBe("started");
    await webhooks(2);
    const ids = async (search: Parameters<typeof getMyTakes>[0]) => {
      const { takes, older } = await getMyTakes(search);
      return { models: takes.map(({ model_id: model }) => model).sort(), older };
    };
    expect(await ids({ limit: 10 })).toEqual({ models: ["flux-schnell", "kling-turbo", "seedance-fast"], older: null });
    expect((await ids({ limit: 10, kind: "image" })).models).toEqual(["flux-schnell"]);
    expect((await ids({ limit: 10, kind: "video" })).models).toEqual(["kling-turbo", "seedance-fast"]);

    const first = await ids({ limit: 2 });
    expect(first.models).toEqual(["kling-turbo", "seedance-fast"]);
    expect(await ids({ limit: 2, before: first.older! })).toEqual({ models: ["flux-schnell"], older: null });

    // Now a newer take pushes the page's edge into the middle of the comparison.
    await makeRoom();
    await pool.query("update public.generations set created_at = now() where id = $1", [still]);
    const cut = await ids({ limit: 2 });
    expect(cut.models).toEqual(["flux-schnell"]);
    expect((await ids({ limit: 2, before: cut.older! })).models).toEqual(["kling-turbo", "seedance-fast"]);
  });

  it("doesn't let anyone else delete a take", async () => {
    visitor = bob.client;
    expect(await remove(still)).toEqual({});
    visitor = ada.client;
    expect((await getMyTakes({ limit: 10 })).takes.map(({ id }) => id)).toContain(still);
    expect((await open(still, "file")).status).toBe(307);
  });

  it("deletes the files at once, but keeps the credits spent and the record", async () => {
    const before = await credits(pool, ada.id);
    const counted = async () => (await pool.query("select private.spent_today() as usd")).rows[0].usd;
    const spent = await counted();
    expect(await remove(still)).toEqual({});

    expect((await getMyTakes({ limit: 10 })).takes.map(({ id }) => id)).not.toContain(still);
    expect((await open(still, "file")).status).toBe(404);
    expect((await storedFiles(ada.id)).filter((name) => name.includes(still))).toEqual([]);
    expect(await credits(pool, ada.id)).toEqual(before);
    expect(await counted()).toBe(spent); // so deleting can't make room under the cap
    expect(await remove(still)).toEqual({}); // twice is harmless
  });

  it("deletes the files later if storage was down", async () => {
    await inRollback(async (db) => {
      const { rows } = await db.query("select id from public.generations where user_id = $1 and seconds = 5 limit 1", [ada.id]);
      const files = async () =>
        (await db.query("select path from public.get_files_to_delete() where path like $1", [`%${rows[0].id}%`])).rows;
      expect(await files()).toHaveLength(0);
      await db.query("select * from public.delete_take($1, $2)", [ada.id, rows[0].id]);
      expect(await files()).toHaveLength(2);
    });
  });

  it("still counts deleted takes towards the limit per minute, and keeps running ones", async () => {
    await inRollback(async (db) => {
      const user = await userWith(100, db);
      for (let i = 0; i < 3; i++) {
        const id = randomUUID();
        expect(await call(db, "start_generation", user, id, "flux-schnell", "x", null, "16:9", 1)).toBe("started");
        if (i === 0) {
          await db.query("select public.delete_take($1, $2)", [user, id]);
          expect((await takesOf(db, user))[0].deleted_at).toBeNull(); // still running
        }
        await call(db, "complete_generation", id, "a.png", "a.webp");
        await db.query("select public.delete_take($1, $2)", [user, id]);
      }
      expect((await takesOf(db, user)).every((take) => take.deleted_at)).toBe(true);
      expect(await call(db, "check_generation_allowed", user)).toBe("too_fast");
    });
  });
});

describe("from the browser", () => {
  it.each([
    ["start a comparison", "select public.start_comparison(auth.uid(), '{}', '{}', 'x', 5, 'x', '{}')"],
    ["skip the picture check", "select public.finish_upload(gen_random_uuid(), 'x')"],
    ["add a picture row", "insert into public.uploads (id, user_id, path) values (gen_random_uuid(), auth.uid(), 'x')"],
    ["point a picture at another file", "update public.uploads set path = 'x'"],
    ["delete someone's take", "select public.delete_take(gen_random_uuid(), gen_random_uuid())"],
    ["see which takes were deleted", "select deleted_at from public.generations"],
  ])("a user cannot %s", async (_name, sql) => {
    await inRollback(async (db) => {
      await actAs(db, await createUser(db));
      await expect(db.query(sql)).rejects.toThrow(/permission denied/);
    });
  });
});
