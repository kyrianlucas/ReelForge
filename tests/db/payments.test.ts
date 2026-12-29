import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/webhooks/stripe/route";
import { actAs, call, createUser, credits, deleteTestUsers, inRollback, pool, type Db } from "./helpers";

if (existsSync(".env")) process.loadEnvFile(".env");

// These tests send signed messages to the real webhook code, which saves them
// in the real (local) database. Only Stripe itself is missing.
const SECRET = "whsec_only_for_tests";
const users: string[] = [];
const intents: string[] = [];
const now = () => Math.floor(Date.now() / 1000);

type SendOptions = { created?: number; secret?: string; signedAt?: number; livemode?: boolean; changeBody?: (body: string) => string };

async function send(type: string, object: object, options: SendOptions = {}) {
  const { created = now(), secret = SECRET, signedAt = now(), livemode = false, changeBody = (body) => body } = options;
  const payload = JSON.stringify({ id: `evt_${randomUUID()}`, object: "event", type, created, livemode, data: { object } });
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret, timestamp: signedAt });
  const response = await POST(
    new Request("http://localhost/api/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": signature },
      body: changeBody(payload),
    }),
  );
  return { status: response.status, result: (await response.json()).result as string | undefined };
}

const order = async (db: Db, user: string) =>
  (await db.query("select * from public.create_payment($1, 'short', 500, 500)", [user])).rows[0];

/** A user who has opened checkout for a CA$5 pack (500 credits) but hasn't paid. */
async function checkout() {
  const user = await createUser(pool);
  const { payment_id: paymentId } = await order(pool, user);
  const intent = `pi_${randomUUID()}`;
  users.push(user);
  intents.push(intent);
  const session = {
    id: `cs_${randomUUID()}`,
    payment_status: "paid",
    payment_intent: intent,
    amount_total: 500,
    currency: "cad",
    metadata: { payment_id: paymentId },
  };
  return { user, paymentId, intent, session };
}

async function paidCheckout() {
  const order = await checkout();
  expect(await pay(order.session)).toEqual({ status: 200, result: "paid" });
  return order;
}

const pay = (session: object, options?: SendOptions) => send("checkout.session.completed", session, options);
const refund = (intent: string, amount: number, status = "succeeded", id = `re_${randomUUID()}`) => ({
  id,
  payment_intent: intent,
  amount,
  status,
});
const dispute = (intent: string, status: string, id = `dp_${randomUUID()}`) => ({
  id,
  payment_intent: intent,
  amount: 500,
  status,
});

const balance = async (user: string) => (await credits(pool, user)).balance;
const accountStatus = async (user: string) =>
  (await pool.query("select status from public.profiles where id = $1", [user])).rows[0].status;

beforeAll(() => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_example");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
});
beforeEach(() => {
  // The webhook logs failures on purpose; keep the test output readable.
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(async () => {
  await pool.query("delete from public.payment_reversals where payment_intent = any($1)", [intents]);
  await deleteTestUsers(users);
  await pool.end();
});

describe("fake messages", () => {
  it.each<[string, SendOptions]>([
    ["signed with the wrong secret", { secret: "whsec_a_guess" }],
    ["changed after signing", { changeBody: (body) => body.replace("500", "501") }],
    ["recorded and replayed later", { signedAt: now() - 3600 }],
  ])("refuses a message %s", async (_name, options) => {
    const { user, session } = await checkout();
    expect((await pay(session, options)).status).toBe(400);
    expect(await balance(user)).toBe(0);
  });

  it("refuses a message with no signature", async () => {
    const response = await POST(new Request("http://localhost/", { method: "POST", body: "{}" }));
    expect(response.status).toBe(400);
  });
});

describe("a payment", () => {
  it("never mixes test and live money, in either direction", async () => {
    const { user, session } = await checkout();
    expect((await pay(session, { livemode: true })).status).toBe(500);
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_example");
    expect((await pay(session)).status).toBe(500);
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_example");
    expect(await balance(user)).toBe(0);
    expect((await pay(session)).result).toBe("paid");
  });

  it("adds nothing until Stripe confirms it, then exactly the pack's credits", async () => {
    const { user, session } = await checkout();
    expect(await balance(user)).toBe(0);
    expect((await pay(session)).result).toBe("paid");
    expect(await balance(user)).toBe(500);
  });

  it("adds credits once when Stripe sends the message 20 times at the same moment", async () => {
    const { user, session } = await checkout();
    const answers = await Promise.all(Array.from({ length: 20 }, () => pay(session)));
    expect(answers.filter(({ result }) => result === "paid")).toHaveLength(1);
    expect(answers.filter(({ result }) => result === "already_paid")).toHaveLength(19);
    expect(await balance(user)).toBe(500);
  });

  it("waits when checkout finished but the money hasn't arrived", async () => {
    const { user, session } = await checkout();
    expect((await pay({ ...session, payment_status: "unpaid" })).result).toBe("not_paid_yet");
    expect(await balance(user)).toBe(0);
  });

  it.each([
    ["a smaller amount", { amount_total: 5 }],
    ["another currency", { currency: "jpy" }],
    ["an unknown payment", { metadata: { payment_id: randomUUID() } }],
  ])("adds nothing for %s, and asks Stripe to retry", async (_name, change) => {
    const { user, session } = await checkout();
    expect((await pay({ ...session, ...change })).status).toBe(500);
    expect(await balance(user)).toBe(0);
  });

  it("ignores checkouts and events that aren't ours", async () => {
    const { session } = await checkout();
    expect((await pay({ ...session, metadata: {} })).result).toBe("not_ours");
    expect((await send("customer.created", { id: "cus_1" })).result).toBe("ignored");
  });
});

describe("a refund", () => {
  it("removes the credits once, however often it is reported", async () => {
    const { user, intent } = await paidCheckout();
    const object = refund(intent, 500);
    await Promise.all(Array.from({ length: 10 }, () => send("refund.created", object)));
    await send("refund.updated", object);
    expect(await balance(user)).toBe(0);
    expect(await accountStatus(user)).toBe("active");
  });

  it("removes a matching share for partial refunds", async () => {
    const { user, intent } = await paidCheckout();
    await send("refund.created", refund(intent, 100));
    expect(await balance(user)).toBe(400);
    await send("refund.created", refund(intent, 400));
    expect(await balance(user)).toBe(0);
  });

  it("gives the credits back if the refund fails", async () => {
    const { user, intent } = await paidCheckout();
    const object = refund(intent, 500, "pending");
    await send("refund.created", object, { created: now() - 60 });
    expect(await balance(user)).toBe(0);
    await send("refund.failed", { ...object, status: "failed" });
    expect(await balance(user)).toBe(500);
  });

  it("ignores old news that arrives late", async () => {
    const { user, intent } = await paidCheckout();
    const object = refund(intent, 500, "failed");
    await send("refund.failed", object);
    const late = await send("refund.created", { ...object, status: "pending" }, { created: now() - 60 });
    expect(late.result).toBe("out_of_date");
    expect(await balance(user)).toBe(500);
  });

  it("still counts when it arrives before the payment", async () => {
    const { user, intent, session } = await checkout();
    expect((await send("refund.created", refund(intent, 500))).result).toBe("waiting_for_payment");
    expect((await pay(session)).result).toBe("paid");
    expect(await balance(user)).toBe(0);
  });

  it("counts when it arrives at the same moment as the payment", async () => {
    // Repeated, because which message wins is down to luck each time.
    for (let round = 0; round < 10; round++) {
      const { user, intent, session } = await checkout();
      await Promise.all([pay(session), send("refund.created", refund(intent, 500)), pay(session)]);
      expect(await balance(user)).toBe(0);
    }
  });

  it("puts the balance below zero and flags the account if the credits were spent", async () => {
    const { user, intent } = await paidCheckout();
    const job = randomUUID();
    await call(pool, "reserve_credits", user, job, 300);
    await call(pool, "charge_reservation", job);
    await send("refund.created", refund(intent, 500));
    expect(await balance(user)).toBe(-300);
    expect(await accountStatus(user)).toBe("flagged");
    expect(await call(pool, "reserve_credits", user, randomUUID(), 1)).toBe("insufficient_credits");
  });
});

describe("a dispute", () => {
  it("removes the credits, suspends the account and blocks new purchases", async () => {
    const { user, intent } = await paidCheckout();
    await send("charge.dispute.created", dispute(intent, "needs_response"));
    expect(await balance(user)).toBe(0);
    expect(await accountStatus(user)).toBe("suspended");
    expect((await order(pool, user)).answer).toBe("account_suspended");
    expect(await call(pool, "reserve_credits", user, randomUUID(), 1)).toBe("account_suspended");
  });

  it("never takes more than was sold when a refunded payment is also disputed", async () => {
    const { user, intent } = await paidCheckout();
    await send("refund.created", refund(intent, 500));
    await send("charge.dispute.created", dispute(intent, "needs_response"));
    expect(await balance(user)).toBe(0);
  });

  it("returns the credits if we win, but leaves the suspension to an admin", async () => {
    const { user, intent } = await paidCheckout();
    const object = dispute(intent, "needs_response");
    await send("charge.dispute.created", object, { created: now() - 60 });
    await send("charge.dispute.closed", { ...object, status: "won" });
    expect(await balance(user)).toBe(500);
    expect(await accountStatus(user)).toBe("suspended");
  });

  it("doesn't suspend again when an old message repeats after an admin decision", async () => {
    const { user, intent } = await paidCheckout();
    const object = dispute(intent, "needs_response");
    await send("charge.dispute.created", object);
    await pool.query("update public.profiles set status = 'active' where id = $1", [user]);
    await send("charge.dispute.updated", { ...object, status: "under_review" });
    expect(await accountStatus(user)).toBe("active");
  });

  it("only flags the account while the bank is just asking", async () => {
    const { user, intent } = await paidCheckout();
    await send("charge.dispute.created", dispute(intent, "warning_needs_response"));
    expect(await balance(user)).toBe(500);
    expect(await accountStatus(user)).toBe("flagged");
  });

  it("suspends the account even if it arrives before the payment", async () => {
    const { user, intent, session } = await checkout();
    await send("charge.dispute.created", dispute(intent, "needs_response"));
    await pay(session);
    expect(await balance(user)).toBe(0);
    expect(await accountStatus(user)).toBe("suspended");
  });
});

describe("from the browser", () => {
  it("a user sees only their own payments", async () => {
    await inRollback(async (db) => {
      const [ada, bob] = [await createUser(db), await createUser(db)];
      const { payment_id: mine } = await order(db, ada);
      await order(db, bob);
      await actAs(db, ada);
      const { rows } = await db.query("select id from public.payments");
      expect(rows).toEqual([{ id: mine }]);
    });
  });

  it.each([
    ["confirm a payment", "select public.record_payment(gen_random_uuid(), 'cs', 'pi', 500, 'cad')"],
    ["create a payment", "select public.create_payment(auth.uid(), 'short', 1, 999999)"],
    ["edit a payment", "update public.payments set credits = 999999"],
    ["see Stripe's ids", "select payment_intent from public.payments"],
    ["see refunds and disputes", "select * from public.payment_reversals"],
    ["see why accounts were flagged", "select * from public.account_flags"],
  ])("a user cannot %s", async (_name, sql) => {
    await inRollback(async (db) => {
      await actAs(db, await createUser(db));
      await expect(db.query(sql)).rejects.toThrow(/permission denied/);
    });
  });
});
