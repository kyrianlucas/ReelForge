import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteAccount, findUser, refundTake, setAccount, setLimits, setPaused } from "@/actions/admin";
import { checkCode, startTwoStep } from "@/actions/two-step";
import AdminPage from "@/app/admin/page";
import AdminUserPage from "@/app/admin/users/[id]/page";
import { formatMoney, type AdminUser, type Money, type Overview } from "@/lib/admin";
import { collectStripeFees } from "@/lib/stripe-fees";
import { createAdminClient } from "@/lib/supabase/admin";
import { actAs, appCode, call, createUser, credits, deleteTestUsers, inRollback, pool, type Db } from "./helpers";

if (existsSync(".env")) process.loadEnvFile(".env");

/** Who is signed in. Each is a real client with a real session. */
let visitor: SupabaseClient;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => visitor }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

// Stripe's side: what it would answer about a payment and its disputes.
const { retrieve, listDisputes } = vi.hoisted(() => ({ retrieve: vi.fn(), listDisputes: vi.fn() }));
vi.mock("stripe", () => ({
  default: class {
    paymentIntents = { retrieve };
    disputes = { list: listDisputes };
  },
}));

const users: string[] = [];
beforeAll(() => {
  vi.stubEnv("SITE_URL", "http://localhost:3000");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_example");
});
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(async () => {
  await deleteTestUsers(users);
  await pool.end();
});

async function newUser(db: Db, isAdmin = false) {
  const id = await createUser(db);
  if (db === pool) users.push(id);
  if (isAdmin) await db.query("insert into private.admins (user_id) values ($1)", [id]);
  return id;
}

async function pay(db: Db, user: string, cents = 500) {
  const { rows } = await db.query(
    "insert into public.payments (user_id, pack_id, amount_cents, credits) values ($1, 'short', $2, $3) returning id",
    [user, cents, cents],
  );
  const [id, intent] = [rows[0].id as string, `pi_${randomUUID()}`];
  await call(db, "record_payment", id, `cs_${id}`, intent, cents, "cad");
  return { id, intent };
}
const giveBack = (db: Db, intent: string, cents: number, takesMoney = true) =>
  call(db, "record_reversal", `re_${randomUUID()}`, intent, cents, takesMoney, "active", true, new Date());

/** A 5-second Seedance clip: 36 credits for the user, US$0.12 for us. */
async function makeTake(db: Db, user: string, failure?: string) {
  const id = randomUUID();
  expect(await call(db, "start_generation", user, id, "seedance-fast", "x", 5, "16:9", 36)).toBe("started");
  if (failure) await call(db, "fail_generation", id, failure);
  else await call(db, "complete_generation", id, "a.mp4", "a.webp");
  return id;
}

const overview = async (db: Db, admin: string) => (await call(db, "admin_overview", admin)) as unknown as Overview;
const userReport = async (db: Db, admin: string, user: string) =>
  (await call(db, "admin_user", admin, user)) as unknown as AdminUser;
const history = async (db: Db, admin: string): Promise<string[]> =>
  (await db.query("select details from public.admin_actions where admin_id = $1 order by id", [admin])).rows.map((r) => r.details);

describe("the money figures", () => {
  /** What changed between two reports. The local database may hold other data. */
  const change = (before: Money, after: Money) =>
    Object.fromEntries((Object.keys(after) as (keyof Money)[]).map((key) => [key, after[key] - before[key]]));

  it("add up: packs, minus refunds, minus Stripe, minus fal", async () => {
    await inRollback(async (db) => {
      const admin = await newUser(db, true);
      const before = await overview(db, admin);
      const ada = await newUser(db);

      const known = await pay(db, ada, 500);
      await call(db, "set_payment_fee", known.id, 60, new Date(Date.now() + 1000));
      const estimated = await pay(db, ada, 1000); // 2.9% + 30 cents = 59 cents
      await giveBack(db, estimated.intent, 200);
      await giveBack(db, known.intent, 500, false); // a dispute we won
      await makeTake(db, ada);
      await makeTake(db, ada, "failed"); // fal may still bill this one
      await makeTake(db, ada, "rejected"); // but never this one
      // Two takes x US$0.12 x 1.50 = 36 cents.

      const after = await overview(db, admin);
      const expected = {
        revenue: 1500,
        returned: 200,
        fees: 60 + 59,
        feesEstimated: 1,
        fal: 36,
        profit: 1500 - 200 - 119 - 36,
        takes: 3,
        failed: 2,
      };
      expect(change(before.today, after.today)).toEqual(expected);
      expect(change(before.month, after.month)).toEqual(expected);
      expect(after.spentUsd - before.spentUsd).toBeCloseTo(0.24);
      expect(after.creditsOwed - before.creditsOwed).toBe(1500 - 200 - 36);
      expect(after.spenders).toContainEqual(expect.objectContaining({ id: ada, paid: 1500, takes: 3 }));
    });
  });

  it("start today at midnight in Toronto", async () => {
    await inRollback(async (db) => {
      const admin = await newUser(db, true);
      const before = await overview(db, admin);
      const ada = await newUser(db);
      const [early, late] = [await pay(db, ada, 500), await pay(db, ada, 700)];
      const midnight = "date_trunc('day', now(), 'America/Toronto')";
      await db.query(`update public.payments set paid_at = ${midnight} - interval '1 second' where id = $1`, [early.id]);
      await db.query(`update public.payments set paid_at = ${midnight} where id = $1`, [late.id]);
      expect((await overview(db, admin)).today.revenue - before.today.revenue).toBe(700);
    });
  });

  it("are written clearly", () => {
    expect([formatMoney(123450), formatMoney(-5), formatMoney(0)]).toEqual(["CA$1,234.50", "\u2212CA$0.05", "CA$0.00"]);
  });
});

describe("Stripe's real fees", () => {
  const fee = (cents: number, currency = "cad") => ({ fee: cents, currency });
  const answer = (charge: object, disputes: object[] = []) => {
    retrieve.mockReset().mockResolvedValue({ latest_charge: { balance_transaction: charge } });
    listDisputes.mockReset().mockResolvedValue({ data: disputes.map((d) => ({ balance_transactions: [d] })) });
  };
  const savedFee = async (id: string) =>
    (await pool.query("select stripe_fee_cents as fee from public.payments where id = $1", [id])).rows[0].fee;
  const isWaiting = async (id: string) =>
    (await pool.query("select id from public.get_payments_without_fee()")).rows.some((row) => row.id === id);

  it("are saved once, and looked up again after a dispute", async () => {
    const { id, intent } = await pay(pool, await newUser(pool));
    answer(fee(48));
    await collectStripeFees();
    expect(await savedFee(id)).toBe(48);
    expect(await isWaiting(id)).toBe(false);

    await giveBack(pool, intent, 500);
    expect(await isWaiting(id)).toBe(true);
    answer(fee(48), [fee(2000)]);
    await collectStripeFees();
    expect(await savedFee(id)).toBe(2048);
    await pool.query("delete from public.payment_reversals where payment_intent = $1", [intent]);
  });

  it("stay on the list while Stripe can't answer clearly", async () => {
    const { id } = await pay(pool, await newUser(pool));
    for (const reply of [() => answer(fee(48, "usd")), () => retrieve.mockRejectedValue(new Error("Stripe is down"))]) {
      reply();
      expect(await collectStripeFees()).toBe(0);
      expect(await savedFee(id)).toBeNull();
      expect(await isWaiting(id)).toBe(true);
    }
  });

  it("aren't marked as final if a dispute arrives while we ask", async () => {
    const { id, intent } = await pay(pool, await newUser(pool));
    const askedAt = new Date();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await giveBack(pool, intent, 500);
    await call(pool, "set_payment_fee", id, 48, askedAt);
    expect(await isWaiting(id)).toBe(true);
    await pool.query("delete from public.payment_reversals where payment_intent = $1", [intent]);
  });
});

describe("the buttons", () => {
  it("pause and resume, and remember who did it", async () => {
    await inRollback(async (db) => {
      const admin = await newUser(db, true);
      await call(db, "admin_set_paused", admin, true);
      expect((await overview(db, admin)).isPaused).toBe(true);
      await call(db, "admin_set_paused", admin, false);
      expect((await overview(db, admin)).isPaused).toBe(false);
      expect(await history(db, admin)).toEqual(["Paused all generation", "Resumed generation"]);
    });
  });

  it("change the markup for new takes only", async () => {
    await inRollback(async (db) => {
      const admin = await newUser(db, true);
      const ada = await newUser(db);
      await call(db, "add_credits", ada, "purchase", 200, randomUUID());
      const old = await makeTake(db, ada);
      expect(await call(db, "admin_set_limits", admin, 3, 40)).toBe("saved");

      const start = (price: number) =>
        call(db, "start_generation", ada, randomUUID(), "seedance-fast", "x", 5, "16:9", price);
      expect(await start(36)).toBe("price_changed");
      expect(await start(54)).toBe("started");
      expect((await userReport(db, admin, ada)).takes.find(({ id }) => id === old)?.credits).toBe(36);
      expect(await history(db, admin)).toEqual(["Markup 2 to 3, daily cap US$50 to US$40"]);
    });
  });

  it.each([
    [1.2, 50],
    [200, 50],
    [2, 501],
    [2, -1],
    [null, 50],
    [2, null],
  ])("refuse a markup of %s with a cap of %s", async (markup, cap) => {
    await inRollback(async (db) => {
      const admin = await newUser(db, true);
      expect(await call(db, "admin_set_limits", admin, markup, cap)).toBe("out_of_range");
      expect(await overview(db, admin)).toMatchObject({ markup: 2, capUsd: 50 });
      expect(await history(db, admin)).toEqual([]);
    });
  });

  it("let a higher cap end the cap's pause, but never the kill switch", async () => {
    await inRollback(async (db) => {
      const admin = await newUser(db, true);
      await call(db, "admin_set_paused", admin, true);
      await db.query("update public.app_settings set paused_until = now() + interval '1 hour'");
      await call(db, "admin_set_limits", admin, 2, 40);
      expect((await overview(db, admin)).pausedUntil).not.toBeNull();
      await call(db, "admin_set_limits", admin, 2, 80);
      expect(await overview(db, admin)).toMatchObject({ pausedUntil: null, isPaused: true });
    });
  });

  it("suspend and reactivate an account", async () => {
    await inRollback(async (db) => {
      const admin = await newUser(db, true);
      const ada = await newUser(db);
      await call(db, "add_credits", ada, "purchase", 100, randomUUID());
      expect(await call(db, "admin_set_account", admin, ada, true, "Stolen card")).toBe("saved");
      expect(await call(db, "admin_set_account", admin, ada, true, "Again")).toBe("unchanged");
      expect(await call(db, "check_generation_allowed", ada)).toBe("account_suspended");
      expect((await overview(db, admin)).flagged).toContainEqual(
        expect.objectContaining({ id: ada, status: "suspended", reason: "Admin: Stolen card" }),
      );
      expect(await call(db, "admin_set_account", admin, ada, false, "Mistake")).toBe("saved");
      expect(await call(db, "check_generation_allowed", ada)).toBe("ok");
      expect(await history(db, admin)).toEqual(["Suspended: Stolen card", "Reactivated: Mistake"]);
    });
  });

  it("can't suspend an admin, or work without a reason", async () => {
    await inRollback(async (db) => {
      const admin = await newUser(db, true);
      expect(await call(db, "admin_set_account", admin, admin, true, "Oops")).toBe("is_admin");
      await expect(call(db, "admin_set_account", admin, await newUser(db), true, "  ")).rejects.toThrow(/reason/);
    });
  });

  it("refund a take once, even when pressed 10 times at the same moment", async () => {
    const admin = await newUser(pool, true);
    const ada = await newUser(pool);
    await call(pool, "add_credits", ada, "purchase", 100, randomUUID());
    const take = await makeTake(pool, ada);
    expect((await credits(pool, ada)).balance).toBe(64);
    const answers = await Promise.all(Array.from({ length: 10 }, () => call(pool, "admin_refund_take", admin, take)));
    expect(answers.filter((answer) => answer === "refunded")).toHaveLength(1);
    expect((await credits(pool, ada)).balance).toBe(100);
    expect(await history(pool, admin)).toHaveLength(1);
    expect((await userReport(pool, admin, ada)).takes[0]).toMatchObject({ id: take, isRefunded: true });
  });

  it("don't refund a take that failed or doesn't exist", async () => {
    await inRollback(async (db) => {
      const admin = await newUser(db, true);
      const ada = await newUser(db);
      await call(db, "add_credits", ada, "purchase", 100, randomUUID());
      expect(await call(db, "admin_refund_take", admin, await makeTake(db, ada, "failed"))).toBe("not_charged");
      expect(await call(db, "admin_refund_take", admin, randomUUID())).toBe("not_charged");
      expect((await credits(db, ada)).balance).toBe(100);
    });
  });
});

describe("who may use it", () => {
  // Every admin function, called the way our own server would.
  const calls: [string, string][] = [
    ["admin_overview", "$1"],
    ["admin_user", "$1, $1"],
    ["admin_find_user", "$1, 'a@example.test'"],
    ["admin_set_paused", "$1, false"],
    ["admin_set_limits", "$1, 3, 100"],
    ["admin_set_account", "$1, $1, false, 'x'"],
    ["admin_refund_take", "$1, $1"],
    ["admin_delete_account", "$1, $1"],
  ];

  it("covers every admin function", async () => {
    const { rows } = await pool.query("select proname from pg_proc where proname like 'admin\\_%' and proname <> 'admin_access' order by 1");
    expect(rows.map(({ proname }) => proname)).toEqual(calls.map(([name]) => name).sort());
  });

  it.each(calls)("%s refuses a normal user, even through our server", async (name, args) => {
    await inRollback(async (db) => {
      const ada = await newUser(db);
      await expect(db.query(`select public.${name}(${args})`, [ada])).rejects.toThrow(/Only an admin/);
    });
  });

  it.each(calls)("%s can't be called from a browser, even by an admin", async (name, args) => {
    await inRollback(async (db) => {
      const admin = await newUser(db, true);
      await actAs(db, admin);
      await expect(db.query(`select public.${name}(${args})`, [admin])).rejects.toThrow(/permission denied/);
    });
  });

  it.each(["authenticated", "service_role"])("%s can't make anyone an admin or touch the history", async (role) => {
    await inRollback(async (db) => {
      const ada = await newUser(db);
      await db.query("savepoint before");
      for (const sql of [
        `insert into private.admins (user_id) values ('${ada}')`,
        "insert into public.admin_actions (admin_id, action, details) values (gen_random_uuid(), 'x', 'x')",
        "delete from public.admin_actions",
      ]) {
        await db.query(`set local role ${role}`);
        await expect(db.query(sql)).rejects.toThrow(/permission denied/);
        await db.query("rollback to savepoint before");
      }
    });
  });

  it("keeps the history unchanged, even for the database owner", async () => {
    await inRollback(async (db) => {
      const admin = await newUser(db, true);
      await call(db, "admin_set_paused", admin, false);
      await expect(db.query("update public.admin_actions set details = 'nothing'")).rejects.toThrow(/only be added to/);
    });
  });
});

describe("the pages and actions", () => {
  async function signIn(isAdmin: boolean) {
    const login = { email: `${randomUUID()}@example.test`, password: randomUUID() };
    const { data, error } = await createAdminClient().auth.admin.createUser({ ...login, email_confirm: true });
    if (error) throw error;
    users.push(data.user.id);
    if (isAdmin) await pool.query("insert into private.admins (user_id) values ($1)", [data.user.id]);
    const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    expect((await client.auth.signInWithPassword(login)).error).toBeNull();
    return { client, id: data.user.id, ...login };
  }
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    return data;
  };
  /** What redirect() throws. */
  const goesTo = (path: string) => ({ digest: expect.stringContaining(`;${path};`) });
  const openUser = (id: string) =>
    AdminUserPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) });

  let admin: Awaited<ReturnType<typeof signIn>>;
  let ada: Awaited<ReturnType<typeof signIn>>;
  beforeAll(async () => {
    [admin, ada] = await Promise.all([signIn(true), signIn(false)]);
  });

  /** Sets up two-step login the way the page does, and returns the app's secret. */
  async function setUpTwoStep() {
    const { secret } = await startTwoStep();
    await expect(checkCode({}, form({ code: appCode(secret!) }))).rejects.toMatchObject(goesTo("/admin"));
    return secret!;
  }

  it("look like they don't exist to a normal user", async () => {
    visitor = ada.client;
    const attempts = [
      () => AdminPage(),
      () => openUser(ada.id),
      () => setPaused({}, form({ paused: "false" })),
      () => setLimits({}, form({ markup: "3", capUsd: "100" })),
      () => setAccount({}, form({ userId: ada.id, suspend: "false", reason: "x" })),
      () => refundTake({}, form({ takeId: randomUUID() })),
      () => findUser({}, form({ email: admin.email })),
      () => deleteAccount({}, form({ userId: ada.id })),
      () => startTwoStep(),
      () => checkCode({}, form({ code: "123456" })),
    ];
    for (const attempt of attempts) await expect(attempt()).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404/);
  });

  it("send a signed-out visitor to the login page", async () => {
    visitor = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!);
    await expect(AdminPage()).rejects.toThrow(/NEXT_REDIRECT/);
    await expect(setPaused({}, form({ paused: "true" }))).rejects.toThrow(/NEXT_REDIRECT/);
  });

  it("stay closed to an admin who has only given a password", async () => {
    visitor = admin.client;
    const before = await pool.query("select count(*) from public.admin_actions");
    for (const attempt of [
      () => AdminPage(),
      () => openUser(ada.id),
      () => setPaused({}, form({ paused: "true" })),
      () => deleteAccount({}, form({ userId: ada.id })),
    ]) {
      await expect(attempt()).rejects.toMatchObject(goesTo("/admin/verify"));
    }
    expect((await pool.query("select count(*) from public.admin_actions")).rows).toEqual(before.rows);
  });

  it("open with a code, and a second thief can't add their own app", async () => {
    const boss = await signIn(true);
    visitor = boss.client;
    expect((await checkCode({}, form({ code: "12345" }))).fieldErrors).toHaveProperty("code");
    await startTwoStep(); // a setup that was never finished
    const secret = await setUpTwoStep();
    expect(await AdminPage()).toBeTruthy();

    // Someone who stole the password signs in somewhere else.
    const thief = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await thief.auth.signInWithPassword({ email: boss.email, password: boss.password });
    visitor = thief;
    await expect(AdminPage()).rejects.toMatchObject(goesTo("/admin/verify"));
    await expect(startTwoStep()).rejects.toMatchObject(goesTo("/admin/verify"));
    expect((await thief.auth.mfa.enroll({ factorType: "totp", friendlyName: "Thief" })).error).not.toBeNull();
    expect((await thief.auth.updateUser({ password: "anotherlongone1" })).error).not.toBeNull();
    const wrong = appCode(secret, 1000);
    expect((await checkCode({}, form({ code: wrong }))).fieldErrors).toHaveProperty("code");
    await expect(AdminPage()).rejects.toMatchObject(goesTo("/admin/verify"));
  });

  it.each([
    ["a fresh code", { aal: "aal2", amr: [{ method: "totp", timestamp: 0 }] }, "yes"],
    ["a code from 13 hours ago", { aal: "aal2", amr: [{ method: "totp", timestamp: -13 * 3600 }] }, "needs_code"],
    ["a password only", { aal: "aal1", amr: [{ method: "password", timestamp: 0 }] }, "needs_code"],
    ["no details at all", {}, "needs_code"],
  ])("answer an admin with %s: %j gives %s", async (_what, claims, answer) => {
    await inRollback(async (db) => {
      const boss = await newUser(db, true);
      const seconds = Math.floor(Date.now() / 1000);
      const amr = "amr" in claims ? claims.amr?.map((step) => ({ ...step, timestamp: seconds + step.timestamp })) : undefined;
      const token = { ...claims, ...(amr && { amr }), sub: boss, role: "authenticated" };
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(token)]);
      await db.query("set local role authenticated");
      expect(await call(db, "admin_access")).toBe(answer);
    });
  });

  it("work for the admin", async () => {
    visitor = admin.client;
    await setUpTwoStep();
    expect(await AdminPage()).toBeTruthy();
    expect(await openUser(ada.id)).toBeTruthy();
    await expect(openUser(randomUUID())).rejects.toThrow(/404/);
    await expect(openUser("nonsense")).rejects.toThrow(/404/);
    await expect(findUser({}, form({ email: ` ${ada.email.toUpperCase()} ` }))).rejects.toThrow(/NEXT_REDIRECT/);
    expect((await findUser({}, form({ email: "nobody@example.test" }))).fieldErrors).toHaveProperty("email");

    expect(await setAccount({}, form({ userId: ada.id, suspend: "true", reason: "Test" }))).toEqual({
      notice: "Account suspended.",
    });
    expect((await userReport(pool, admin.id, ada.id)).status).toBe("suspended");
  });

  it("delete an account for good, but keep the books", async () => {
    visitor = admin.client;
    const leaver = await signIn(false);
    await pay(pool, leaver.id, 500);
    const take = await makeTake(pool, leaver.id);
    const running = randomUUID();
    await call(pool, "start_generation", leaver.id, running, "seedance-fast", "secret plan", 5, "16:9", 36);
    const file = `${leaver.id}/${take}/take.mp4`;
    const storage = createAdminClient().storage.from("takes");
    expect((await storage.upload(file, Buffer.from("x"), { contentType: "video/mp4" })).error).toBeNull();
    const remove = () => deleteAccount({}, form({ userId: leaver.id }));

    expect((await remove()).error).toMatch(/still running/);
    await call(pool, "fail_generation", running, "failed", "secret plan went wrong");
    expect(await deleteAccount({}, form({ userId: admin.id }))).toHaveProperty("error");
    expect(await remove()).toEqual({ notice: "Account deleted." });
    expect(await remove()).toEqual({ notice: "Account deleted." }); // pressing twice is harmless

    const report = await userReport(pool, admin.id, leaver.id);
    expect(report).toMatchObject({ paid: 500, balance: 500 - 36 });
    expect(report.takes.map(({ prompt }) => prompt)).toEqual(["[deleted]", "[deleted]"]);
    const { rows } = await pool.query("select to_jsonb(u) as row from auth.users u where id = $1", [leaver.id]);
    expect(JSON.stringify(rows)).not.toContain(leaver.email);
    expect((await storage.download(file)).error).not.toBeNull();
    expect((await leaver.client.auth.getUser()).data.user).toBeNull();
    expect((await leaver.client.auth.signInWithPassword({ email: leaver.email, password: leaver.password })).error).not.toBeNull();
    expect((await history(pool, admin.id)).filter((line) => line.startsWith("Deleted an account"))).toHaveLength(1);
    expect(await openUser(leaver.id)).toBeTruthy();
  });

  it.each([
    [{ markup: "", capUsd: "50" }, "markup"],
    [{ markup: "2", capUsd: "" }, "capUsd"],
    [{ markup: "two", capUsd: "50" }, "markup"],
    [{ markup: "2", capUsd: "5000" }, "capUsd"],
  ])("explain a mistake in %j", async (fields, wrong) => {
    visitor = admin.client;
    expect(Object.keys((await setLimits({}, form(fields))).fieldErrors!)).toEqual([wrong]);
  });
});
