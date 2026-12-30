import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as stuckJobs } from "@/app/api/jobs/run/route";
import { POST as falWebhook } from "@/app/api/webhooks/fal/route";
import { startGeneration, type NewGeneration } from "@/lib/generation-flow";
import { deleteOldFiles } from "@/lib/storage";
import { startFakeFal } from "../../scripts/fake-fal";
import { actAs, call, createUser, credits, deleteTestUsers, inRollback, pool } from "./helpers";

if (existsSync(".env")) process.loadEnvFile(".env");

// The real flow, the real webhook code and the real (local) database.
// Only fal is replaced, by a pretend one that fails on command.
const CRON_SECRET = "only-for-tests-".repeat(3);
const PRICE = 36; // Seedance fast, 5 seconds
const users: string[] = [];
let fal: Awaited<ReturnType<typeof startFakeFal>>;
/** What our webhook answered, in order. */
let answers: { status: number; result?: string }[] = [];

async function deliver(url: string, init: RequestInit) {
  const response = await falWebhook(new Request(url, init));
  answers.push({ status: response.status, result: (await response.json()).result });
}

beforeAll(async () => {
  fal = await startFakeFal({ deliver });
  vi.stubEnv("SITE_URL", "http://localhost:3000");
  vi.stubEnv("FAL_KEY", "pretend");
  vi.stubEnv("FAL_QUEUE_URL", fal.url);
  vi.stubEnv("FAL_JWKS_URL", `${fal.url}/.well-known/jwks.json`);
  vi.stubEnv("OPENAI_API_KEY", "pretend");
  vi.stubEnv("MODERATION_URL", `${fal.url}/v1/moderations`);
  vi.stubEnv("SMTP_URL", "smtp://127.0.0.1:54325");
  vi.stubEnv("ALERT_FROM", "ReelForge <alerts@example.test>");
  vi.stubEnv("OWNER_EMAIL", "owner@example.test");
  vi.stubEnv("CRON_SECRET", CRON_SECRET);
});
beforeEach(() => {
  answers = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(async () => {
  await fal.close();
  await deleteTestUsers(users);
  await deleteOldFiles();
  await pool.end();
});

async function userWith(amount: number) {
  const user = await createUser(pool);
  users.push(user);
  await call(pool, "add_credits", user, "purchase", amount, randomUUID());
  return user;
}

const newJob = (userId: string, prompt = "A lighthouse in fog", change: Partial<NewGeneration> = {}): NewGeneration => ({
  id: randomUUID(),
  userId,
  modelId: "seedance-fast",
  prompt,
  seconds: 5,
  aspectRatio: "16:9",
  expectedCredits: PRICE,
  ...change,
});

async function read(id: string) {
  const { rows } = await pool.query("select * from public.generations where id = $1", [id]);
  return rows[0];
}
const waitFor = (id: string, status: string) =>
  vi.waitFor(async () => expect((await read(id))?.status).toBe(status), { timeout: 5000, interval: 25 });

/** Starts a job for a new user with 100 credits. */
async function start(prompt?: string) {
  const user = await userWith(100);
  const job = newJob(user, prompt);
  const answer = await startGeneration(job);
  return { user, id: job.id, job, answer };
}

const makeOld = (id: string, minutes: number) =>
  pool.query("update public.generations set created_at = now() - make_interval(mins => $2) where id = $1", [id, minutes]);

async function checkStuckJobs(password = CRON_SECRET) {
  const response = await stuckJobs(
    new Request("http://localhost/api/jobs/run", { method: "POST", headers: { authorization: `Bearer ${password}` } }),
  );
  return { status: response.status, settled: (await response.json()).settled as Record<string, string> };
}

describe("a normal generation", () => {
  it("reserves first, then charges once the result arrives", async () => {
    const user = await userWith(100);
    const job = newJob(user);
    expect(await startGeneration(job)).toBe("started");
    await waitFor(job.id, "succeeded");
    expect(await credits(pool, user)).toEqual({ balance: 100 - PRICE, held: 0 });
    expect((await read(job.id)).file_path).toBe(`${user}/${job.id}/take.webm`);
  });

  it("charges once when fal reports it twice", async () => {
    const { user, id } = await start("[twice]");
    await vi.waitFor(() => expect(answers).toHaveLength(2), { timeout: 5000 });
    expect(answers.map(({ result }) => result)).toEqual(["succeeded", "already_succeeded"]);
    await waitFor(id, "succeeded");
    expect((await credits(pool, user)).balance).toBe(100 - PRICE);
  });

  it("asks fal for the result when the message arrives without it", async () => {
    const { user, id } = await start("[empty]");
    await waitFor(id, "succeeded");
    expect((await credits(pool, user)).balance).toBe(100 - PRICE);
  });

  it("sends one job when the same click arrives 10 times", async () => {
    const user = await userWith(100);
    const job = newJob(user);
    const before = fal.submissions();
    const results = await Promise.all(Array.from({ length: 10 }, () => startGeneration(job)));
    expect(results.filter((answer) => answer === "started")).toHaveLength(1);
    expect(fal.submissions() - before).toBe(1);
    await waitFor(job.id, "succeeded");
    expect((await credits(pool, user)).balance).toBe(100 - PRICE);
  });

  it("never sends more jobs than the credits allow", async () => {
    const user = await userWith(100); // enough for 2 jobs of 36
    const before = fal.submissions();
    const results = await Promise.all(Array.from({ length: 10 }, () => startGeneration(newJob(user))));
    expect(results.filter((answer) => answer === "started")).toHaveLength(2);
    expect(results.filter((answer) => answer === "insufficient_credits")).toHaveLength(8);
    expect(fal.submissions() - before).toBe(2);
  });
});

describe("nothing is sent and nothing is charged", () => {
  it.each<[string, Partial<NewGeneration>, string]>([
    ["the price on screen was out of date", { expectedCredits: 1 }, "price_changed"],
    ["the model doesn't exist", { modelId: "nope" }, "unavailable"],
    ["the length isn't on offer", { seconds: 60 }, "unavailable"],
    ["a video has no length", { seconds: null }, "unavailable"],
    ["the shape isn't on offer", { aspectRatio: "99:1" }, "unavailable"],
  ])("when %s", async (_name, change, answer) => {
    const user = await userWith(100);
    const before = fal.submissions();
    expect(await startGeneration(newJob(user, "x", change))).toBe(answer);
    expect(fal.submissions()).toBe(before);
    expect(await credits(pool, user)).toEqual({ balance: 100, held: 0 });
  });

  it("when the account is suspended", async () => {
    const user = await userWith(100);
    await pool.query("update public.profiles set status = 'suspended' where id = $1", [user]);
    const before = fal.submissions();
    expect(await startGeneration(newJob(user))).toBe("account_suspended");
    expect(fal.submissions()).toBe(before);
  });
});

describe("when something goes wrong, the credits come back", () => {
  it("the job fails", async () => {
    const { user, id } = await start("[fail]");
    await waitFor(id, "failed");
    expect(await credits(pool, user)).toEqual({ balance: 100, held: 0 });
    expect((await read(id)).failure).toBe("failed");
  });

  it("fal refuses the job", async () => {
    const { user, id, answer } = await start("[refuse]");
    expect(answer).toBe("refused");
    expect((await read(id)).failure).toBe("rejected");
    expect(await credits(pool, user)).toEqual({ balance: 100, held: 0 });
  });

  it("fal's answer is lost: sends once, keeps waiting, and the webhook settles it", async () => {
    const before = fal.submissions();
    const { user, id, answer } = await start("[lost]");
    expect(answer).toBe("started");
    await waitFor(id, "succeeded");
    expect(fal.submissions() - before).toBe(1);
    expect((await credits(pool, user)).balance).toBe(100 - PRICE);
  });

  it("fal has a server error: holds the credits, then returns them after the time limit", async () => {
    const before = fal.submissions();
    const { user, id } = await start("[busy]");
    expect(fal.submissions() - before).toBe(1); // never resent
    expect(await credits(pool, user)).toEqual({ balance: 100 - PRICE, held: PRICE });
    await makeOld(id, 16);
    expect((await checkStuckJobs()).settled[id]).toBe("failed");
    expect(await credits(pool, user)).toEqual({ balance: 100, held: 0 });
  });
});

describe("collecting results when fal can't reach us", () => {
  const collect = async (password = CRON_SECRET) => {
    const headers = { authorization: `Bearer ${password}` };
    const response = await stuckJobs(new Request("http://localhost/api/jobs/run?collect", { method: "POST", headers }));
    return { status: response.status, collected: (await response.json()).collected as Record<string, string> };
  };

  it("charges a finished job once, however often we ask", async () => {
    const { user, id } = await start("[silent]");
    await vi.waitFor(() => expect([...fal.jobs.values()].at(-1)!.done).toBe(true), { timeout: 5000 });
    const rounds = await Promise.all([collect(), collect(), collect()]);
    expect(rounds.map(({ collected }) => collected[id])).toContain("succeeded");
    expect((await collect()).collected).not.toHaveProperty(id);
    expect((await read(id)).status).toBe("succeeded");
    expect(await credits(pool, user)).toEqual({ balance: 100 - PRICE, held: 0 });
  });

  it("returns the credits of a failed job", async () => {
    const { user, id } = await start("[silent] [fail]");
    await vi.waitFor(() => expect([...fal.jobs.values()].at(-1)!.done).toBe(true), { timeout: 5000 });
    expect((await collect()).collected[id]).toBe("failed");
    expect(await credits(pool, user)).toEqual({ balance: 100, held: 0 });
  });

  it("leaves a running job alone, and needs the password", async () => {
    const { user, id } = await start("[stuck]");
    expect((await collect("wrong")).status).toBe(401);
    expect((await collect()).collected[id]).toBe("running");
    expect(fal.cancelled).not.toContain((await read(id)).fal_request_id);
    expect(await credits(pool, user)).toEqual({ balance: 100 - PRICE, held: PRICE });
    await makeOld(id, 16);
    await checkStuckJobs();
  });
});

describe("the stuck-job check", () => {
  it("cancels a job that never ends, then returns the credits", async () => {
    const { user, id } = await start("[stuck]");
    await makeOld(id, 16);
    expect((await checkStuckJobs()).settled[id]).toBe("failed");
    const job = await read(id);
    expect(job.failure).toBe("timed_out");
    expect(fal.cancelled).toContain(job.fal_request_id);
    expect(await credits(pool, user)).toEqual({ balance: 100, held: 0 });
  });

  it("charges for a job that finished but whose webhook got lost", async () => {
    const { user, id } = await start("[silent]");
    await makeOld(id, 16);
    expect((await checkStuckJobs()).settled[id]).toBe("succeeded");
    expect(await credits(pool, user)).toEqual({ balance: 100 - PRICE, held: 0 });
  });

  it("leaves recent jobs alone", async () => {
    const { id } = await start("[stuck]");
    await makeOld(id, 14);
    expect((await checkStuckJobs()).settled).not.toHaveProperty(id);
    expect((await read(id)).status).toBe("running");
  });

  it("waits if fal can't be reached, until the database returns the credits by itself", async () => {
    const { user, id } = await start("[stuck]");
    await makeOld(id, 16);
    vi.stubEnv("FAL_QUEUE_URL", "http://localhost:1");
    // fal's client retries reads for a while, so don't wait for real time.
    const settled = (await checkStuckJobs()).settled;
    vi.stubEnv("FAL_QUEUE_URL", fal.url);
    expect(settled[id]).toBe("try_again");
    expect((await credits(pool, user)).held).toBe(PRICE);

    await makeOld(id, 61);
    await pool.query("select private.release_abandoned_generations()");
    expect(await credits(pool, user)).toEqual({ balance: 100, held: 0 });
  });

  it("doesn't charge when the result arrives after the credits went back", async () => {
    const { user, id } = await start("[stuck]");
    await makeOld(id, 16);
    await checkStuckJobs();
    expect(await call(pool, "complete_generation", id, "late.mp4", "late.webp")).toBe("too_late");
    expect(await credits(pool, user)).toEqual({ balance: 100, held: 0 });
    expect((await read(id)).late_success_at).not.toBeNull();
  });

  it("settles once when it runs at the same moment as the webhook", async () => {
    // Repeated, because which one wins is down to luck each time.
    for (let round = 0; round < 8; round++) {
      const { user, id } = await start("[stuck]");
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          i % 2
            ? call(pool, "complete_generation", id, "a.mp4", "a.webp")
            : call(pool, "fail_generation", id, "timed_out"),
        ),
      );
      expect(results.filter((result) => result === "succeeded" || result === "failed")).toHaveLength(1);
      const { status } = await read(id);
      expect(await credits(pool, user)).toEqual({ balance: status === "succeeded" ? 100 - PRICE : 100, held: 0 });
    }
  });

  it("needs the password", async () => {
    expect((await checkStuckJobs("a-guess")).status).toBe(401);
  });
});

describe("forged webhooks", () => {
  /** A job that is still running, and a true-looking "it failed" message for it. */
  async function setUp() {
    const { user, id } = await start("[stuck]");
    const { webhook_token: token, fal_request_id: requestId } = await read(id);
    const address = (job = id, secret = token) =>
      `http://localhost:3000/api/webhooks/fal?${new URLSearchParams({ generation: job, token: secret })}`;
    const body = (request = requestId) => JSON.stringify({ request_id: request, status: "ERROR", error: "x", payload: null });
    return { user, id, requestId, address, body };
  }
  const post = async (url: string, init: RequestInit) => (await falWebhook(new Request(url, init))).status;

  it("refuses a missing, wrong, altered or old signature", async () => {
    const { id, requestId, address, body } = await setUp();
    const good = fal.signedRequest(body(), requestId);
    const otherFal = await startFakeFal(); // has different keys
    const old = fal.signedRequest(body(), requestId, Math.floor(Date.now() / 1000) - 3600);

    expect(await post(address(), { method: "POST", body: body() })).toBe(401);
    expect(await post(address(), otherFal.signedRequest(body(), requestId))).toBe(401);
    expect(await post(address(), { ...good, body: body().replace("ERROR", "OK") })).toBe(401);
    expect(await post(address(), old)).toBe(401);
    await otherFal.close();
    expect((await read(id)).status).toBe("running");
  });

  it("refuses a properly signed message from another fal customer", async () => {
    const { user, id, requestId, address, body } = await setUp();
    // Right signature, but they can't know the token...
    expect(await post(address(id, randomUUID()), fal.signedRequest(body(), requestId))).toBe(404);
    // ...and their own job has a different id.
    expect(await post(address(), fal.signedRequest(body("their-job"), "their-job"))).toBe(404);
    expect((await read(id)).status).toBe("running");
    expect((await credits(pool, user)).held).toBe(PRICE);
  });

  it("accepts the real thing", async () => {
    const { id, requestId, address, body } = await setUp();
    expect(await post(address(), fal.signedRequest(body(), requestId))).toBe(200);
    expect((await read(id)).status).toBe("failed");
  });
});

describe("prices", () => {
  it("are fal's cost x markup x exchange rate, rounded up", async () => {
    await inRollback(async (db) => {
      await db.query("update public.app_settings set markup = 3, usd_to_cad = 1.5");
      const { rows } = await db.query("select credits::int from public.get_prices() where model_id = 'kling-turbo'");
      // 5 s x US$0.07 x 3 x 1.5 = CA$1.575 -> 158 credits
      expect(rows.map(({ credits: price }) => price)).toEqual([158, 315]);
    });
  });

  it("always bring in more than fal charges", async () => {
    const { rows } = await pool.query(`
      select p.credits / 100.0 as paid_cad, m.cost_usd * coalesce(p.seconds, 1) * s.usd_to_cad as cost_cad
      from public.get_prices() p join public.models m on m.id = p.model_id cross join public.app_settings s`);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(Number(row.paid_cad)).toBeGreaterThanOrEqual(Number(row.cost_cad) * 2);
  });

  it("can't be set to sell at a loss", async () => {
    await inRollback(async (db) => {
      await expect(db.query("update public.app_settings set markup = 1")).rejects.toThrow(/check constraint/);
    });
  });
});

describe("from the browser", () => {
  it("a user sees only their own generations", async () => {
    const [{ id }, other] = [await start("[stuck]"), await start("[stuck]")];
    await inRollback(async (db) => {
      await actAs(db, (await read(id)).user_id);
      const { rows } = await db.query("select id from public.generations");
      expect(rows).toEqual([{ id }]);
      expect(rows).not.toContainEqual({ id: other.id });
    });
  });

  it.each([
    ["start a generation directly", "select public.start_generation(auth.uid(), gen_random_uuid(), 'x', 'x', 5, 'x', 1)"],
    ["mark a generation as failed", "select public.fail_generation(gen_random_uuid(), 'failed')"],
    ["edit a generation", "update public.generations set status = 'failed'"],
    ["see the webhook token", "select webhook_token from public.generations"],
    ["see what fal charges us", "select cost_usd from public.generations"],
    ["see the markup", "select markup from public.app_settings"],
  ])("a user cannot %s", async (_name, sql) => {
    await inRollback(async (db) => {
      await actAs(db, await createUser(db));
      await expect(db.query(sql)).rejects.toThrow(/permission denied/);
    });
  });
});
