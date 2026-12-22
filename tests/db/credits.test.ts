import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { actAs, call, createUser, credits, inRollback, pool } from "./helpers";

afterAll(() => pool.end());

const DENIED = { code: "42501" };

async function userWith(db: PoolClient, amount: number) {
  const user = await createUser(db);
  await call(db, "add_credits", user, "purchase", amount, randomUUID());
  return user;
}

describe("adding credits", () => {
  it("counts the same payment only once", () =>
    inRollback(async (db) => {
      const ada = await createUser(db);
      expect(await call(db, "add_credits", ada, "purchase", 500, "cs_1")).toBe("added");
      expect(await call(db, "add_credits", ada, "purchase", 500, "cs_1")).toBe("already_added");
      expect(await credits(db, ada)).toEqual({ balance: 500, held: 0 });
    }));

  it("refuses one payment id with a different amount", () =>
    inRollback(async (db) => {
      const ada = await createUser(db);
      await call(db, "add_credits", ada, "purchase", 500, "cs_1");
      await expect(call(db, "add_credits", ada, "purchase", 900, "cs_1")).rejects.toThrow(/different payment/);
    }));

  it.each([
    ["a negative purchase", "purchase", -5],
    ["zero credits", "bonus", 0],
    ["a million-plus typo", "purchase", 1_000_001],
    ["a hand-made refund", "refund", 5],
    ["a hand-made adjustment", "adjustment", 5],
  ])("refuses %s", (_name, kind, amount) =>
    inRollback(async (db) => {
      const ada = await createUser(db);
      await expect(call(db, "add_credits", ada, kind, amount, "key")).rejects.toThrow();
    }),
  );
});

describe("a generation", () => {
  it("that succeeds is charged once, however often we hear about it", () =>
    inRollback(async (db) => {
      const ada = await userWith(db, 100);
      const job = randomUUID();
      expect(await call(db, "reserve_credits", ada, job, 30)).toBe("reserved");
      expect(await credits(db, ada)).toEqual({ balance: 70, held: 30 });

      expect(await call(db, "charge_reservation", job)).toBe("charged");
      expect(await call(db, "charge_reservation", job)).toBe("already_charged");
      expect(await credits(db, ada)).toEqual({ balance: 70, held: 0 });
    }));

  it("that fails gives everything back, once", () =>
    inRollback(async (db) => {
      const ada = await userWith(db, 100);
      const job = randomUUID();
      await call(db, "reserve_credits", ada, job, 30);
      expect(await call(db, "release_reservation", job)).toBe("released");
      expect(await call(db, "release_reservation", job)).toBe("already_released");
      expect(await credits(db, ada)).toEqual({ balance: 100, held: 0 });
    }));

  it("that was already refunded is not charged by a late success", () =>
    inRollback(async (db) => {
      const ada = await userWith(db, 100);
      const job = randomUUID();
      await call(db, "reserve_credits", ada, job, 30);
      await call(db, "release_reservation", job);
      expect(await call(db, "charge_reservation", job)).toBe("already_released");
      expect(await credits(db, ada)).toEqual({ balance: 100, held: 0 });
    }));

  it("that was already charged is not given back by a late failure", () =>
    inRollback(async (db) => {
      const ada = await userWith(db, 100);
      const job = randomUUID();
      await call(db, "reserve_credits", ada, job, 30);
      await call(db, "charge_reservation", job);
      expect(await call(db, "release_reservation", job)).toBe("already_charged");
      expect(await credits(db, ada)).toEqual({ balance: 70, held: 0 });
    }));

  it("reserves once when the same request is sent twice", () =>
    inRollback(async (db) => {
      const ada = await userWith(db, 100);
      const job = randomUUID();
      await call(db, "reserve_credits", ada, job, 30);
      expect(await call(db, "reserve_credits", ada, job, 30)).toBe("already_reserved");
      expect(await credits(db, ada)).toEqual({ balance: 70, held: 30 });
    }));

  it("can use the last credit but not one more", () =>
    inRollback(async (db) => {
      const ada = await userWith(db, 30);
      expect(await call(db, "reserve_credits", ada, randomUUID(), 31)).toBe("insufficient_credits");
      expect(await call(db, "reserve_credits", ada, randomUUID(), 30)).toBe("reserved");
      expect(await call(db, "reserve_credits", ada, randomUUID(), 1)).toBe("insufficient_credits");
    }));

  it.each([0, -30])("cannot reserve %i credits", (amount) =>
    inRollback(async (db) => {
      const ada = await userWith(db, 100);
      await expect(call(db, "reserve_credits", ada, randomUUID(), amount)).rejects.toThrow(/more than zero/);
    }),
  );

  it("is blocked for a suspended account", () =>
    inRollback(async (db) => {
      const ada = await userWith(db, 100);
      await db.query("update public.profiles set status = 'suspended' where id = $1", [ada]);
      expect(await call(db, "reserve_credits", ada, randomUUID(), 1)).toBe("account_suspended");
    }));

  it("still settles if the account is suspended while it runs", () =>
    inRollback(async (db) => {
      const ada = await userWith(db, 100);
      const job = randomUUID();
      await call(db, "reserve_credits", ada, job, 30);
      await db.query("update public.profiles set status = 'suspended' where id = $1", [ada]);
      expect(await call(db, "release_reservation", job)).toBe("released");
    }));
});

describe("refunding a charge", () => {
  it("gives the credits back once, and only after a charge", () =>
    inRollback(async (db) => {
      const ada = await userWith(db, 100);
      const job = randomUUID();
      await call(db, "reserve_credits", ada, job, 30);
      expect(await call(db, "refund_charge", job)).toBe("not_charged");
      await call(db, "charge_reservation", job);
      expect(await call(db, "refund_charge", job)).toBe("refunded");
      expect(await call(db, "refund_charge", job)).toBe("already_refunded");
      expect(await credits(db, ada)).toEqual({ balance: 100, held: 0 });
    }));
});

describe("the ledger is protected", () => {
  it.each([
    ["update", "update public.credit_ledger set amount = 999999"],
    ["delete", "delete from public.credit_ledger"],
    ["truncate", "truncate public.credit_ledger"],
  ])("even the database owner cannot %s rows", (_name, sql) =>
    inRollback(async (db) => {
      await userWith(db, 100);
      await expect(db.query(sql)).rejects.toThrow(/append-only/);
    }),
  );

  it("users see only their own rows, without private details", () =>
    inRollback(async (db) => {
      const ada = await userWith(db, 100);
      await userWith(db, 900);
      await actAs(db, ada);
      const { rows } = await db.query("select user_id, amount::int from public.credit_ledger");
      expect(rows).toEqual([{ user_id: ada, amount: 100 }]);
      expect((await db.query("select * from public.get_my_credits()")).rows).toEqual([{ balance: "100", held: "0" }]);
      await expect(db.query("select idempotency_key from public.credit_ledger")).rejects.toMatchObject(DENIED);
    }));

  // A user who could call any of these could give themselves free credits.
  it.each([
    ["add_credits", "select public.add_credits($1, 'bonus', 1000, 'free')"],
    ["reserve_credits", "select public.reserve_credits($1, gen_random_uuid(), 1)"],
    ["charge_reservation", "select public.charge_reservation($1)"],
    ["release_reservation", "select public.release_reservation($1)"],
    ["refund_charge", "select public.refund_charge($1)"],
    [
      "a direct insert",
      "insert into public.credit_ledger (user_id, kind, amount, idempotency_key) values ($1, 'bonus', 1000, 'x')",
    ],
  ])("users cannot use %s", (_name, sql) =>
    inRollback(async (db) => {
      const ada = await createUser(db);
      await actAs(db, ada);
      await expect(db.query(sql, [ada])).rejects.toMatchObject(DENIED);
    }),
  );

  it("our server can move credits, but only through the functions", () =>
    inRollback(async (db) => {
      const ada = await createUser(db);
      await db.query("set local role service_role");
      expect(await call(db, "add_credits", ada, "bonus", 10, "welcome")).toBe("added");
      await expect(
        db.query(
          "insert into public.credit_ledger (user_id, kind, amount, idempotency_key) values ($1, 'bonus', 10, 'x')",
          [ada],
        ),
      ).rejects.toMatchObject(DENIED);
    }));
});
