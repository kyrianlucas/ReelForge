import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "./helpers";

// Uses the real local Auth server and its test inbox (Mailpit).
const api = "http://127.0.0.1:54321";
const inbox = "http://127.0.0.1:54324";

if (existsSync(".env")) process.loadEnvFile(".env");
const key = process.env.SUPABASE_PUBLISHABLE_KEY ?? "";
if (!key) throw new Error("SUPABASE_PUBLISHABLE_KEY is missing. Copy .env.example to .env and fill it in.");

const email = `verify-${randomUUID()}@example.test`;
const password = "correct-horse-1";
const newClient = () => createClient(api, key, { auth: { persistSession: false } });

async function linkFromEmail(): Promise<URL> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const found = await fetch(`${inbox}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    const { messages } = (await found.json()) as { messages: { ID: string }[] };
    if (messages[0]) {
      const message = await fetch(`${inbox}/api/v1/message/${messages[0].ID}`);
      const { HTML } = (await message.json()) as { HTML: string };
      const href = HTML.match(/href="([^"]+)"/)?.[1];
      if (!href) throw new Error("The email has no link in it.");
      return new URL(href.replaceAll("&amp;", "&"));
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("The verification email never arrived.");
}

// Auth may still be starting if the database was only just switched on.
beforeAll(async () => {
  for (let attempt = 0; attempt < 60; attempt++) {
    const health = await fetch(`${api}/auth/v1/health`, { headers: { apikey: key } }).catch(() => null);
    if (health?.ok) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("The Auth server is not answering. Is the database running? Try: npm run db:start");
});

afterAll(async () => {
  await pool.query("delete from auth.users where email = $1", [email]);
  await pool.end();
});

describe("email verification", () => {
  it("blocks login until the emailed link is used, and the link works once", async () => {
    const signUp = await newClient().auth.signUp({ email, password });
    expect(signUp.error).toBeNull();
    expect(signUp.data.session).toBeNull();

    const early = await newClient().auth.signInWithPassword({ email, password });
    expect(early.error?.code).toBe("email_not_confirmed");

    const link = await linkFromEmail();
    expect(link.origin + link.pathname).toBe("http://localhost:3000/auth/confirm");
    expect(link.searchParams.get("type")).toBe("email");
    const token_hash = link.searchParams.get("token_hash") ?? "";

    const confirmed = await newClient().auth.verifyOtp({ token_hash, type: "email" });
    expect(confirmed.error).toBeNull();
    const reused = await newClient().auth.verifyOtp({ token_hash, type: "email" });
    expect(reused.error).not.toBeNull();

    const client = newClient();
    const login = await client.auth.signInWithPassword({ email, password });
    expect(login.error).toBeNull();

    // Through the real API, the user sees exactly one profile: their own.
    const { data } = await client.from("profiles").select("id");
    expect(data).toEqual([{ id: login.data.user?.id }]);
  });

  it("does not reveal that an email already has an account", async () => {
    const again = await newClient().auth.signUp({ email, password });
    expect(again.error).toBeNull();
    expect(again.data.session).toBeNull();
  });
});
