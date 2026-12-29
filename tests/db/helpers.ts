import { createHmac, randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

// These tests create and delete users, so they must never reach a real database.
if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname)) {
  throw new Error("Database tests only run against a local database.");
}

/** Enough connections for the race tests to really run side by side. */
export const pool = new Pool({ connectionString: url, max: 25 });

export type Db = Pick<PoolClient, "query">;

/** Runs a test inside a transaction that is always undone, so nothing is left behind. */
export async function inRollback(run: (db: PoolClient) => Promise<void>) {
  const db = await pool.connect();
  try {
    await db.query("begin");
    await run(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

export async function createUser(db: Db): Promise<string> {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${id}@example.test`]);
  return id;
}

/** Acts exactly like the API does for a signed-in user. */
export async function actAs(db: PoolClient, userId: string) {
  await db.query("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify({ sub: userId, role: "authenticated" }),
  ]);
  await db.query("set local role authenticated");
}

/** Calls one of our SQL functions and returns its answer. */
export async function call(db: Db, name: string, ...args: unknown[]): Promise<string> {
  const placeholders = args.map((_, i) => `$${i + 1}`).join(", ");
  const { rows } = await db.query(`select public.${name}(${placeholders}) as answer`, args);
  return rows[0].answer;
}

/** A user's balance, and the part of their credits set aside for running jobs. */
export async function credits(db: Db, userId: string): Promise<{ balance: number; held: number }> {
  const { rows } = await db.query(
    `select coalesce(sum(amount), 0)::int as balance,
            coalesce(-sum(amount) filter (where kind in ('reserve', 'release')), 0)::int as held
     from public.credit_ledger where user_id = $1`,
    [userId],
  );
  return rows[0];
}

/**
 * Race tests need rows that are really saved, and the ledger refuses deletes.
 * Only the database owner can pause that protection, and only this test does.
 */
export async function deleteTestUsers(userIds: string[]) {
  const db = await pool.connect();
  try {
    await db.query("begin");
    await db.query("alter table public.credit_ledger disable trigger credit_ledger_no_change");
    await db.query("delete from public.credit_ledger where user_id = any($1)", [userIds]);
    await db.query("alter table public.credit_ledger enable trigger credit_ledger_no_change");
    await db.query("alter table public.admin_actions disable trigger admin_actions_no_change");
    await db.query("delete from public.admin_actions where admin_id = any($1)", [userIds]);
    await db.query("alter table public.admin_actions enable trigger admin_actions_no_change");
    await db.query("delete from public.generations where user_id = any($1)", [userIds]);
    await db.query("delete from public.payments where user_id = any($1)", [userIds]);
    await db.query("delete from auth.users where id = any($1)", [userIds]);
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    db.release();
  }
}

/** What an authenticator app shows for this secret, now or some steps of 30 seconds later. */
export function appCode(secret: string, stepsLater = 0): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret].map((letter) => alphabet.indexOf(letter).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + stepsLater));
  const hash = createHmac("sha1", key).update(counter).digest();
  const number = hash.readUInt32BE(hash[19]! & 15) & 0x7fffffff;
  return String(number % 1_000_000).padStart(6, "0");
}