import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

// These tests create and delete users, so they must never reach a real database.
if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname)) {
  throw new Error("Database tests only run against a local database.");
}

export const pool = new Pool({ connectionString: url, max: 5 });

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

export async function createUser(db: PoolClient): Promise<string> {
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
