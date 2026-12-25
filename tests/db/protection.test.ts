import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendAlerts } from "@/lib/alerts";
import { requestGeneration, settleStuckJobs, type NewGeneration } from "@/lib/generation-flow";
import { deleteOldFiles } from "@/lib/storage";
import { prepareUpload } from "@/lib/uploads";
import { POST as falWebhook } from "@/app/api/webhooks/fal/route";
import { startFakeFal } from "../../scripts/fake-fal";
import { actAs, call, createUser, credits, deleteTestUsers, inRollback, pool, type Db } from "./helpers";

if (existsSync(".env")) process.loadEnvFile(".env");

const inbox = "http://127.0.0.1:54324";
const owner = `owner-${randomUUID()}@example.test`;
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
  vi.stubEnv("SMTP_URL", "smtp://127.0.0.1:54325");
  vi.stubEnv("ALERT_FROM", "ReelForge <alerts@example.test>");
  vi.stubEnv("OWNER_EMAIL", owner);
});
beforeEach(() => {
  webhookStatuses = [];
  fal.moderation.isDown = false;
  fal.moderation.flagImages = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(async () => {
  await fal.close();
  await pool.query("delete from public.owner_alerts where body ~ any ($1)", [users]);
  await deleteTestUsers(users);
  await deleteOldFiles();
  await pool.end();
});

async function userWith(amount: number, db: Db = pool) {
  const user = await createUser(db);
  if (db === pool) users.push(user);
  await db.query("update auth.users set email_confirmed_at = now() where id = $1", [user]);
  if (amount > 0) await call(db, "add_credits", user, "purchase", amount, randomUUID());
  return user;
}

// Prices: a 5-second Seedance clip costs 36 credits and US$0.12. FLUX schnell costs 1 credit.
const startVideo = (db: Db, user: string) =>
  call(db, "start_generation", user, randomUUID(), "seedance-fast", "x", 5, "16:9", 36);
const startImage = (db: Db, user: string, id: string = randomUUID()) =>
  call(db, "start_generation", user, id, "flux-schnell", "x", null, "16:9", 1);

const tally = (answers: string[]) => {
  const counts: Record<string, number> = {};
  for (const answer of answers) counts[answer] = (counts[answer] ?? 0) + 1;
  return counts;
};
const spentToday = async () => Number((await pool.query("select private.spent_today() as spent")).rows[0].spent);
const accountStatus = async (db: Db, user: string) =>
  (await db.query("select status from public.profiles where id = $1", [user])).rows[0].status;

/** Changes the real settings for a test that needs many connections, then puts them back. */
async function withCap(cap: number, run: () => Promise<void>) {
  const { rows } = await pool.query("select daily_cap_usd, is_paused, paused_until from public.app_settings");
  await pool.query("delete from public.owner_alerts where key like 'daily_cap:%'");
  try {
    await pool.query("update public.app_settings set daily_cap_usd = $1, paused_until = null", [cap]);
    await run();
  } finally {
    await pool.query("update public.app_settings set daily_cap_usd = $1, is_paused = $2, paused_until = $3", [
      rows[0].daily_cap_usd,
      rows[0].is_paused,
      rows[0].paused_until,
    ]);
    await pool.query("delete from public.owner_alerts where key like 'daily_cap:%'");
  }
}

describe("the daily cap", () => {
  it("holds when 20 users press Generate at the same moment, and emails the owner once", async () => {
    const people = await Promise.all(Array.from({ length: 20 }, () => userWith(100)));
    const before = await spentToday();
    await withCap(Math.ceil((before + 0.25) * 100) / 100, async () => {
      const answers = await Promise.all(people.map((user) => startVideo(pool, user)));
      expect(tally(answers)).toEqual({ started: 2, paused: 18 });
      expect((await spentToday()) - before).toBeCloseTo(0.24);

      // Everything is paused now, even something cheap that would still fit.
      expect(await startImage(pool, people[0]!)).toBe("paused");

      await Promise.all([sendAlerts(), sendAlerts(), sendAlerts()]);
      const found = await fetch(`${inbox}/api/v1/search?query=${encodeURIComponent(`to:"${owner}"`)}`);
      const { messages } = (await found.json()) as { messages: { Subject: string }[] };
      expect(messages.map(({ Subject }) => Subject)).toEqual(["ReelForge paused: daily spending cap reached"]);
    });
  });

  it("takes nothing from users it turns away", async () => {
    await inRollback(async (db) => {
      const ada = await userWith(100, db);
      await db.query("update public.app_settings set daily_cap_usd = 0");
      expect(await startVideo(db, ada)).toBe("paused");
      expect(await credits(db, ada)).toEqual({ balance: 100, held: 0 });
    });
  });

  it("can't be triggered by someone who can't pay", async () => {
    await inRollback(async (db) => {
      const [poor, ada] = [await userWith(1, db), await userWith(100, db)];
      await db.query("update public.app_settings set daily_cap_usd = private.spent_today() + 0.05");
      expect(await startVideo(db, poor)).toBe("insufficient_credits");
      expect(await startImage(db, ada)).toBe("started");
    });
  });

  it("starts again by itself at midnight", async () => {
    await inRollback(async (db) => {
      const ada = await userWith(100, db);
      await db.query("update public.app_settings set daily_cap_usd = 0");
      expect(await startVideo(db, ada)).toBe("paused");
      const { rows } = await db.query(
        `select to_char(paused_until at time zone business_timezone, 'HH24:MI') as at,
                paused_until > now() and paused_until <= now() + interval '25 hours' as is_next from public.app_settings`,
      );
      expect(rows[0]).toEqual({ at: "00:00", is_next: true });

      await db.query("update public.app_settings set daily_cap_usd = 50, paused_until = now() - interval '1 second'");
      expect(await startVideo(db, ada)).toBe("started");
    });
  });

  it("counts running and failed jobs, but not refused ones or yesterday's", async () => {
    await inRollback(async (db) => {
      const spent = async () => Number((await db.query("select private.spent_today() as s")).rows[0].s);
      const before = await spent();
      const add = async () => {
        const id = randomUUID();
        await call(db, "start_generation", await userWith(100, db), id, "seedance-fast", "x", 5, "16:9", 36);
        return id;
      };
      await add();
      expect((await spent()) - before).toBeCloseTo(0.12);
      await call(db, "fail_generation", await add(), "failed");
      expect((await spent()) - before).toBeCloseTo(0.24);
      await call(db, "fail_generation", await add(), "rejected");
      expect((await spent()) - before).toBeCloseTo(0.24);
      await db.query("update public.generations set created_at = now() - interval '25 hours' where id = $1", [await add()]);
      expect((await spent()) - before).toBeCloseTo(0.24);
    });
  });
});

describe("the kill switch", () => {
  it("stops everyone, and lets them continue when it is turned off", async () => {
    await inRollback(async (db) => {
      const ada = await userWith(100, db);
      await call(db, "set_generation_paused", true);
      expect(await call(db, "check_generation_allowed", ada)).toBe("paused");
      expect(await startVideo(db, ada)).toBe("paused");
      await call(db, "set_generation_paused", false);
      expect(await startVideo(db, ada)).toBe("started");
    });
  });

  it("waits for a job that is being accepted, so nothing starts after it returns", async () => {
    const ada = await userWith(100);
    const first = await pool.connect();
    const second = await pool.connect();
    try {
      await first.query("begin");
      await second.query("begin");
      expect(await startVideo(first, ada)).toBe("started");
      let isDone = false;
      const pause = call(second, "set_generation_paused", true).then(() => (isDone = true));
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(isDone).toBe(false);
      await first.query("commit");
      await pause;
    } finally {
      await second.query("rollback");
      await first.query("rollback");
      first.release();
      second.release();
    }
  });
});

describe("limits per user", () => {
  it("allows 3 a minute, even when 10 arrive at the same moment", async () => {
    const ada = await userWith(1000);
    const answers = await Promise.all(Array.from({ length: 10 }, () => startVideo(pool, ada)));
    expect(tally(answers)).toEqual({ started: 3, too_fast: 7 });
  });

  it("allows more after a minute, up to the daily limit", async () => {
    await inRollback(async (db) => {
      const ada = await userWith(1000, db);
      await db.query("update public.app_settings set max_per_day = 4");
      const age = (time: string) =>
        db.query("update public.generations set created_at = created_at - $2::interval where user_id = $1", [ada, time]);
      for (let i = 0; i < 3; i++) expect(await startVideo(db, ada)).toBe("started");
      expect(await startVideo(db, ada)).toBe("too_fast");
      await age("2 minutes");
      expect(await startVideo(db, ada)).toBe("started");
      expect(await startVideo(db, ada)).toBe("daily_limit");
      await age("24 hours");
      expect(await startVideo(db, ada)).toBe("started");
    });
  });
});

describe("the free take", () => {
  it("is given once, for the cheapest model only", async () => {
    await inRollback(async (db) => {
      const ada = await userWith(0, db);
      expect(await startVideo(db, ada)).toBe("insufficient_credits");
      expect(await startImage(db, ada)).toBe("started");
      expect(await credits(db, ada)).toEqual({ balance: 0, held: 1 });
      expect(await startImage(db, ada)).toBe("insufficient_credits");
    });
  });

  it("is given once when 10 requests arrive at the same moment", async () => {
    const ada = await userWith(0);
    const answers = await Promise.all(Array.from({ length: 10 }, () => startImage(pool, ada)));
    expect(tally(answers)).toEqual({ started: 1, insufficient_credits: 9 });
  });

  it("can be tried again if it fails", async () => {
    await inRollback(async (db) => {
      const ada = await userWith(0, db);
      const id = randomUUID();
      await startImage(db, ada, id);
      await call(db, "fail_generation", id, "failed");
      expect(await startImage(db, ada)).toBe("started");
    });
  });

  it("needs a confirmed email address", async () => {
    await inRollback(async (db) => {
      const ada = await createUser(db);
      expect(await startImage(db, ada)).toBe("insufficient_credits");
    });
  });
});

describe("purchases by new accounts", () => {
  const buy = async (db: Db, user: string, cents: number) =>
    (await db.query("select * from public.create_payment($1, 'x', $2, $3)", [user, cents, cents])).rows[0];
  const pay = (db: Db, id: string, cents = 500) =>
    call(db, "record_payment", id, `cs_${id}`, `pi_${id}`, cents, "cad");

  it("are limited to one small pack in the first week", async () => {
    await inRollback(async (db) => {
      const ada = await createUser(db);
      expect((await buy(db, ada, 2500)).answer).toBe("new_account_limit");
      const first = await buy(db, ada, 500);
      expect(first.answer).toBe("ok");
      await pay(db, first.payment_id);
      expect((await buy(db, ada, 500)).answer).toBe("new_account_limit");

      await db.query("update public.profiles set created_at = now() - interval '8 days' where id = $1", [ada]);
      expect((await buy(db, ada, 2500)).answer).toBe("ok");
    });
  });

  it("share one checkout, so two open tabs can't both be paid", async () => {
    const ada = await createUser(pool);
    users.push(ada);
    const orders = await Promise.all(Array.from({ length: 10 }, () => buy(pool, ada, 500)));
    expect(new Set(orders.map(({ payment_id }) => payment_id)).size).toBe(1);
  });

  it("can start over when checkout didn't open, and a late payment still counts", async () => {
    await inRollback(async (db) => {
      const ada = await createUser(db);
      const first = await buy(db, ada, 500);
      await call(db, "abandon_payment", first.payment_id);
      expect((await buy(db, ada, 500)).payment_id).not.toBe(first.payment_id);
      expect(await pay(db, first.payment_id)).toBe("paid");
      expect((await credits(db, ada)).balance).toBe(500);
    });
  });
});

describe("blocked attempts", () => {
  const block = (db: Db, user: string, category: string, source: string) =>
    call(db, "record_blocked_attempt", user, "prompt", category, source, "x");

  it("flag the account after three", async () => {
    await inRollback(async (db) => {
      const ada = await createUser(db);
      await block(db, ada, "sexual", "rules");
      await block(db, ada, "violence", "ai");
      expect(await accountStatus(db, ada)).toBe("active");
      await block(db, ada, "sexual", "ai");
      expect(await accountStatus(db, ada)).toBe("flagged");
    });
  });

  it.each([
    ["rules", "flagged"],
    ["ai", "suspended"],
  ])("about minors, found by %s, leave the account %s and alert the owner", async (source, status) => {
    await inRollback(async (db) => {
      const ada = await createUser(db);
      await block(db, ada, "minors", source);
      expect(await accountStatus(db, ada)).toBe(status);
      const { rows } = await db.query("select body from public.owner_alerts where body like $1", [`%${ada}%`]);
      expect(rows).toHaveLength(1);
    });
  });

  it("count towards the limit per minute, so the check can't be flooded", async () => {
    await inRollback(async (db) => {
      const ada = await createUser(db);
      for (let i = 0; i < 3; i++) await block(db, ada, "sexual", "rules");
      expect(await call(db, "check_generation_allowed", ada)).toBe("too_fast");
    });
  });
});

describe("the content check", () => {
  const newJob = (userId: string, prompt: string): NewGeneration => ({
    id: randomUUID(),
    userId,
    modelId: "flux-schnell",
    prompt,
    seconds: null,
    aspectRatio: "16:9",
    expectedCredits: 1,
  });
  const read = async (id: string) =>
    (await pool.query("select * from public.generations where id = $1", [id])).rows[0];
  const blockedFor = async (user: string) =>
    (await pool.query("select stage, category, source from public.blocked_attempts where user_id = $1", [user])).rows;
  const waitForWebhook = () => vi.waitFor(() => expect(webhookStatuses.length).toBeGreaterThan(0), { timeout: 5000 });

  it.each([
    ["our word list", "a nude portrait", "sexual", "rules"],
    ["the AI check", "something subtle [ai-violence]", "violence", "ai"],
  ])("stops a prompt found by %s before anything is sent or charged", async (_name, prompt, category, source) => {
    const ada = await userWith(10);
    const before = fal.submissions();
    expect(await requestGeneration(newJob(ada, prompt))).toEqual({ blocked: category });
    expect(fal.submissions()).toBe(before);
    expect(await credits(pool, ada)).toEqual({ balance: 10, held: 0 });
    expect(await blockedFor(ada)).toEqual([{ stage: "prompt", category, source }]);
  });

  it("never passes the worst prompts on to anyone", async () => {
    const ada = await userWith(10);
    const before = fal.moderation.checked;
    expect(await requestGeneration(newJob(ada, "nude teen"))).toEqual({ blocked: "minors" });
    expect(fal.moderation.checked).toBe(before);
  });

  it("allows nothing while the AI check is down", async () => {
    const ada = await userWith(10);
    const before = fal.submissions();
    fal.moderation.isDown = true;
    await expect(requestGeneration(newJob(ada, "a quiet lake"))).rejects.toThrow(/content check/);
    expect(fal.submissions()).toBe(before);
    expect(await credits(pool, ada)).toEqual({ balance: 10, held: 0 });
  });

  it.each([
    ["the AI check", "a quiet lake [unsafe]"],
    ["fal's own checker", "a quiet lake [marked]"],
  ])("hides a finished picture stopped by %s, and returns the credits", async (_name, prompt) => {
    const ada = await userWith(10);
    const job = newJob(ada, prompt);
    expect(await requestGeneration(job)).toEqual({ answer: "started" });
    await waitForWebhook();
    expect(await read(job.id)).toMatchObject({ status: "failed", failure: "blocked", file_path: null });
    expect(await credits(pool, ada)).toEqual({ balance: 10, held: 0 });
    expect(await blockedFor(ada)).toEqual([{ stage: "result", category: "sexual", source: "ai" }]);
  });

  it("doesn't show a picture it couldn't check, and finishes the job later", async () => {
    const ada = await userWith(10);
    const job = newJob(ada, "a quiet lake [check-later]");
    expect(await requestGeneration(job)).toEqual({ answer: "started" });
    await waitForWebhook();
    expect(webhookStatuses).toEqual([500]);
    expect(await read(job.id)).toMatchObject({ status: "running", file_path: null });

    fal.moderation.isDown = false;
    await pool.query("update public.generations set created_at = now() - interval '16 minutes' where id = $1", [job.id]);
    await settleStuckJobs();
    expect((await read(job.id)).status).toBe("succeeded");
    expect((await credits(pool, ada)).balance).toBe(9);
  });
});

describe("uploads", () => {
  const picture = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: "#336655" } });
  let ada: string;
  beforeAll(async () => {
    ada = await userWith(0);
  });

  it("are redrawn without the location and other hidden data", async () => {
    const original = await picture(3000, 1500)
      .jpeg()
      .withExif({ IFD0: { Copyright: "secret-note" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "45/1 30/1 0/1" } })
      .toBuffer();
    expect(original.includes("secret-note")).toBe(true);
    const result = await prepareUpload(ada, original);
    if (!result.ok) throw new Error(result.reason);
    expect(result).toMatchObject({ width: 2048, height: 1024 });
    expect((await sharp(result.image).metadata()).exif).toBeUndefined();
    expect(result.image.includes("secret-note")).toBe(false);
  });

  it.each<[string, () => Promise<Uint8Array> | Uint8Array, string]>([
    ["a file over 10 MB", () => new Uint8Array(10 * 1024 * 1024 + 1), "too_big"],
    ["a web page pretending to be a picture", () => Buffer.from("<html><script>alert(1)</script></html>"), "wrong_type"],
    ["an SVG, which can contain code", () => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500"/>'), "wrong_type"],
    ["a GIF", () => picture(400, 400).gif().toBuffer(), "wrong_type"],
    ["a damaged picture", async () => (await picture(400, 400).jpeg().toBuffer()).subarray(0, 300), "wrong_type"],
    ["a small file that unpacks into a huge picture", () => picture(9000, 9000).png().toBuffer(), "wrong_type"],
    ["a tiny picture", () => picture(100, 100).png().toBuffer(), "too_small"],
  ])("refuse %s", async (_name, make, reason) => {
    expect(await prepareUpload(ada, await make())).toEqual({ ok: false, reason });
  });

  it("are stopped and logged when the AI check says no", async () => {
    fal.moderation.flagImages = true;
    const file = await picture(400, 400).webp().toBuffer();
    expect(await prepareUpload(ada, file)).toEqual({ ok: false, reason: "blocked", category: "sexual" });
    const { rows } = await pool.query("select stage from public.blocked_attempts where user_id = $1", [ada]);
    expect(rows).toEqual([{ stage: "upload" }]);
  });

  it("are refused while the AI check is down", async () => {
    fal.moderation.isDown = true;
    await expect(prepareUpload(ada, await picture(400, 400).png().toBuffer())).rejects.toThrow(/content check/);
  });
});

describe("from the browser", () => {
  it.each([
    ["turn off the kill switch", "select public.set_generation_paused(false)"],
    ["raise the cap", "update public.app_settings set daily_cap_usd = 9999"],
    ["read blocked prompts", "select * from public.blocked_attempts"],
    ["read the owner's alerts", "select * from public.owner_alerts"],
    ["make their account look old", "update public.profiles set created_at = '2020-01-01'"],
    ["clear their own flag", "update public.profiles set status = 'active'"],
  ])("a user cannot %s", async (_name, sql) => {
    await inRollback(async (db) => {
      await actAs(db, await createUser(db));
      await expect(db.query(sql)).rejects.toThrow(/permission denied/);
    });
  });
});
