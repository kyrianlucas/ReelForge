import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env-schema";

const good = {
  SUPABASE_URL: "http://127.0.0.1:54321",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_example",
};

describe("parseEnv", () => {
  it("accepts a complete .env", () => {
    expect(parseEnv(good)).toEqual(good);
  });

  it("names the missing setting", () => {
    expect(() => parseEnv({ ...good, SUPABASE_URL: undefined })).toThrow(/SUPABASE_URL/);
  });

  it("refuses the secret key, without printing it", () => {
    const attempt = () => parseEnv({ ...good, SUPABASE_PUBLISHABLE_KEY: "sb_secret_abc123" });
    expect(attempt).toThrow(/not the secret key/);
    expect(attempt).not.toThrow(/abc123/);
  });
});
