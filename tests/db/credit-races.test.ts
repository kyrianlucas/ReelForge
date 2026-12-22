import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, createUser, credits, deleteTestUsers, pool } from "./helpers";

// These tests save real rows from many connections at once, because a race
// condition can't happen inside a single transaction.
const users: string[] = [];

async function userWith(amount: number) {
  const user = await createUser(pool);
  users.push(user);
  await call(pool, "add_credits", user, "purchase", amount, randomUUID());
  return user;
}

/** Starts all the work at the same moment and counts each kind of answer. */
async function allAtOnce(count: number, work: (index: number) => Promise<string>) {
  const answers = await Promise.all(Array.from({ length: count }, (_, i) => work(i)));
  const tally: Record<string, number> = {};
  for (const answer of answers) tally[answer] = (tally[answer] ?? 0) + 1;
  return tally;
}

// Open every connection first, so slow connecting doesn't space the requests out.
beforeAll(async () => {
  const clients = await Promise.all(Array.from({ length: 25 }, () => pool.connect()));
  for (const client of clients) client.release();
});

afterAll(async () => {
  await deleteTestUsers(users);
  await pool.end();
});

describe("at the same moment", () => {
  it("50 requests cannot spend more than the user has", async () => {
    const ada = await userWith(100);
    const tally = await allAtOnce(50, () => call(pool, "reserve_credits", ada, randomUUID(), 10));
    expect(tally).toEqual({ reserved: 10, insufficient_credits: 40 });
    expect(await credits(pool, ada)).toEqual({ balance: 0, held: 100 });
  });

  it("one payment reported 20 times adds credits once", async () => {
    const ada = await userWith(1);
    const payment = randomUUID();
    const tally = await allAtOnce(20, () => call(pool, "add_credits", ada, "purchase", 500, payment));
    expect(tally).toEqual({ added: 1, already_added: 19 });
    expect((await credits(pool, ada)).balance).toBe(501);
  });

  it("success and failure reports for one job settle it exactly once", async () => {
    // Repeated, because which report wins is down to luck each time.
    for (let round = 0; round < 10; round++) {
      const ada = await userWith(100);
      const job = randomUUID();
      await call(pool, "reserve_credits", ada, job, 30);
      const tally = await allAtOnce(10, (i) =>
        call(pool, i % 2 ? "charge_reservation" : "release_reservation", job),
      );
      expect((tally.charged ?? 0) + (tally.released ?? 0)).toBe(1);
      expect(await credits(pool, ada)).toEqual({ balance: tally.charged ? 70 : 100, held: 0 });
    }
  });

  it("20 refund clicks refund once", async () => {
    const ada = await userWith(100);
    const job = randomUUID();
    await call(pool, "reserve_credits", ada, job, 30);
    await call(pool, "charge_reservation", job);
    const tally = await allAtOnce(20, () => call(pool, "refund_charge", job));
    expect(tally).toEqual({ refunded: 1, already_refunded: 19 });
    expect((await credits(pool, ada)).balance).toBe(100);
  });
});

describe("the lock", () => {
  it("makes a second request wait, then see the new balance", async () => {
    const ada = await userWith(10);
    const first = await pool.connect();
    try {
      await first.query("begin");
      expect(await call(first, "reserve_credits", ada, randomUUID(), 10)).toBe("reserved");

      let finished = false;
      const second = call(pool, "reserve_credits", ada, randomUUID(), 10).finally(() => (finished = true));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(finished).toBe(false); // still waiting for the first to finish

      await first.query("commit");
      expect(await second).toBe("insufficient_credits");
    } finally {
      await first.query("rollback");
      first.release();
    }
  });

  it("does not make other users wait", async () => {
    const [ada, bob] = [await userWith(10), await userWith(10)];
    const first = await pool.connect();
    try {
      await first.query("begin");
      await call(first, "reserve_credits", ada, randomUUID(), 10);
      expect(await call(pool, "reserve_credits", bob, randomUUID(), 10)).toBe("reserved");
    } finally {
      await first.query("rollback");
      first.release();
    }
  });

  it("refuses to run where it could not protect the balance", async () => {
    const ada = await userWith(10);
    const db = await pool.connect();
    try {
      await db.query("begin isolation level repeatable read");
      await expect(call(db, "reserve_credits", ada, randomUUID(), 10)).rejects.toThrow(/read committed/);
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});

it("a busy random day never loses or invents a credit", async () => {
  const people = await Promise.all([userWith(200), userWith(200), userWith(200)]);
  const spent = new Map(people.map((person) => [person, 0]));

  await allAtOnce(150, async (i) => {
    const person = people[i % people.length]!;
    const job = randomUUID();
    const price = 5 + (i % 4) * 10;
    if ((await call(pool, "reserve_credits", person, job, price)) !== "reserved") return "refused";
    if (i % 3 === 0) return call(pool, "release_reservation", job);
    const answer = await call(pool, "charge_reservation", job);
    if (i % 5 === 0) return call(pool, "refund_charge", job);
    spent.set(person, spent.get(person)! + price);
    return answer;
  });

  for (const person of people) {
    const { balance, held } = await credits(pool, person);
    expect({ balance, held }).toEqual({ balance: 200 - spent.get(person)!, held: 0 });
    expect(balance).toBeGreaterThanOrEqual(0);
  }
});
