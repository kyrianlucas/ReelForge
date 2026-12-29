import { describe, expect, it } from "vitest";
import { authErrorMessage } from "@/lib/auth-errors";
import { confirmSchema, profileSchema, signUpSchema, toFieldErrors } from "@/lib/validation";

describe("signUpSchema", () => {
  it("tidies the email", () => {
    const result = signUpSchema.parse({ email: "  Ada@Example.COM ", password: "longenough1", terms: "on" });
    expect(result.email).toBe("ada@example.com");
  });

  it.each([
    ["too short", "short1"],
    ["missing a number", "onlyletters"],
    ["missing a letter", "12345678901"],
    ["over 72 bytes", `a1${"é".repeat(36)}`],
  ])("rejects a password that is %s", (_reason, password) => {
    const result = signUpSchema.safeParse({ email: "ada@example.com", password, terms: "on" });
    expect(result.success).toBe(false);
    if (!result.success) expect(toFieldErrors(result.error)).toHaveProperty("password");
  });
});

describe("the terms box", () => {
  it("must be ticked", () => {
    const result = signUpSchema.safeParse({ email: "ada@example.com", password: "longenough1" });
    expect(Object.keys(toFieldErrors(result.error!))).toEqual(["terms"]);
  });
});

describe("profileSchema", () => {
  it.each(["", "   ", "x".repeat(51)])("rejects the name %j", (displayName) => {
    expect(profileSchema.safeParse({ displayName }).success).toBe(false);
  });
});

describe("confirmSchema", () => {
  it("only allows link types we send", () => {
    expect(confirmSchema.safeParse({ token_hash: "abc", type: "email" }).success).toBe(true);
    expect(confirmSchema.safeParse({ token_hash: "abc", type: "email_change" }).success).toBe(false);
    expect(confirmSchema.safeParse({ type: "email" }).success).toBe(false);
  });
});

describe("authErrorMessage", () => {
  it("never shows an unknown internal code to the user", () => {
    expect(authErrorMessage("strange_internal_code")).not.toContain("strange_internal_code");
  });
});
