import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { afterAll, describe, expect, it, vi } from "vitest";
import { actAs, call, createUser, inRollback, pool, type Db } from "./helpers";

if (existsSync(".env")) process.loadEnvFile(".env");
afterAll(() => pool.end());

describe("the accepted terms", () => {
  it("are remembered, and can't be changed by the user", async () => {
    await inRollback(async (db) => {
      const id = randomUUID();
      await db.query("insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)", [
        id,
        `${id}@example.test`,
        { terms_version: "2026-12-29" },
      ]);
      const { rows } = await db.query("select terms_version from public.profiles where id = $1", [id]);
      expect(rows[0].terms_version).toBe("2026-12-29");
      await actAs(db, id);
      await expect(db.query("update public.profiles set terms_version = 'x'")).rejects.toThrow(/permission denied/);
    });
  });
});

describe("the health check", () => {
  /** Only what this test adds: the local database may hold other data. */
  const problems = async (db: Db) => (await call(db, "find_problems")) as unknown as string[];

  it("notices takes and alerts that nobody handles", async () => {
    await inRollback(async (db) => {
      await db.query("update public.owner_alerts set sent_at = now()");
      await db.query("delete from public.generations where status in ('queued', 'running')");
      expect(await problems(db)).not.toContain("unfinished takes");
      expect(await problems(db)).not.toContain("unsent alerts");

      const user = await createUser(db);
      await call(db, "add_credits", user, "purchase", 100, randomUUID());
      const take = randomUUID();
      await call(db, "start_generation", user, take, "seedance-fast", "x", 5, "16:9", 36);
      await db.query("insert into public.owner_alerts (key, subject, body) values ($1, 'x', 'x')", [take]);
      expect(await problems(db)).not.toContain("unfinished takes"); // still fresh

      await db.query("update public.generations set created_at = now() - interval '31 minutes' where id = $1", [take]);
      await db.query("update public.owner_alerts set created_at = now() - interval '31 minutes' where key = $1", [take]);
      expect(await problems(db)).toEqual(expect.arrayContaining(["unfinished takes", "unsent alerts"]));
    });
  });

  it("can't be asked by a browser", async () => {
    await inRollback(async (db) => {
      await actAs(db, await createUser(db));
      await expect(call(db, "find_problems")).rejects.toThrow(/permission denied/);
    });
  });

  it("answers 200, or 503 when the database is gone, and says nothing private", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const open = async () => {
      vi.resetModules();
      const response = await (await import("@/app/api/health/route")).GET();
      return { status: response.status, body: await response.json() };
    };
    const healthy = await open();
    expect(healthy.status).toBe(healthy.body.problems.length === 0 ? 200 : 503);
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:9");
    expect(await open()).toEqual({ status: 503, body: { ok: false, problems: ["database"] } });
    vi.unstubAllEnvs();
  });
});
