import { afterAll, describe, expect, it } from "vitest";
import { actAs, createUser, inRollback, pool } from "./helpers";

afterAll(() => pool.end());

const DENIED = { code: "42501" }; // Postgres: "insufficient privilege"

describe("profiles", () => {
  it("are created automatically for new users", () =>
    inRollback(async (db) => {
      const ada = await createUser(db);
      const { rows } = await db.query("select status, display_name from public.profiles where id = $1", [ada]);
      expect(rows).toEqual([{ status: "active", display_name: null }]);
    }));

  it("let a user see only their own row", () =>
    inRollback(async (db) => {
      const ada = await createUser(db);
      await createUser(db);
      await actAs(db, ada);
      const { rows } = await db.query("select id from public.profiles");
      expect(rows).toEqual([{ id: ada }]);
    }));

  it("let a user rename themselves but nobody else", () =>
    inRollback(async (db) => {
      const ada = await createUser(db);
      const bob = await createUser(db);
      await actAs(db, ada);
      const own = await db.query("update public.profiles set display_name = 'Ada' where id = $1", [ada]);
      const other = await db.query("update public.profiles set display_name = 'Hacked' where id = $1", [bob]);
      expect([own.rowCount, other.rowCount]).toEqual([1, 0]);
    }));

  it("stop a suspended user from un-suspending themselves", () =>
    inRollback(async (db) => {
      const ada = await createUser(db);
      await db.query("update public.profiles set status = 'suspended' where id = $1", [ada]);
      await actAs(db, ada);
      await expect(
        db.query("update public.profiles set status = 'active' where id = $1", [ada]),
      ).rejects.toMatchObject(DENIED);
    }));

  it.each([
    ["insert", "insert into public.profiles (id) values (gen_random_uuid())"],
    ["delete", "delete from public.profiles"],
  ])("cannot be changed by a user with %s", (_name, sql) =>
    inRollback(async (db) => {
      const ada = await createUser(db);
      await actAs(db, ada);
      await expect(db.query(sql)).rejects.toMatchObject(DENIED);
    }),
  );

  it("are hidden from visitors who are not signed in", () =>
    inRollback(async (db) => {
      await createUser(db);
      await db.query("set local role anon");
      await expect(db.query("select * from public.profiles")).rejects.toMatchObject(DENIED);
    }));
});

describe("safe defaults for every later phase", () => {
  it("every public table has Row Level Security on", async () => {
    const { rows } = await pool.query(
      `select relname from pg_class
       where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity`,
    );
    expect(rows).toEqual([]);
  });

  it("new tables and functions start locked for users", () =>
    inRollback(async (db) => {
      await db.query("create table public.probe (id int)");
      await db.query("create function public.probe_fn() returns int language sql as 'select 1'");
      const { rows } = await db.query(
        `select role,
                has_table_privilege(role, 'public.probe', 'select, insert, update, delete') as table_open,
                has_function_privilege(role, 'public.probe_fn()', 'execute') as function_open
         from unnest(array['anon', 'authenticated']) as role`,
      );
      expect(rows).toEqual([
        { role: "anon", table_open: false, function_open: false },
        { role: "authenticated", table_open: false, function_open: false },
      ]);
    }));
});
