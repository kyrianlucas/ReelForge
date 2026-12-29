import type { ErrorEvent } from "@sentry/nextjs";
import { describe, expect, it } from "vitest";
import { cleanEvent, hidePrivate } from "@/lib/monitoring";

describe("hidePrivate", () => {
  it.each([
    ["No user ada.b+x@example.co.uk found", "No user [email] found"],
    ["key sk_live_51Habc_DEF is wrong", "key [key] is wrong"],
    ["whsec_abcdef123 and sb_secret_abc-123", "[key] and [key]"],
    ["Authorization: Bearer abc.def", "Authorization: Bearer [token]"],
    ["bad token eyJhbGci.eyJzdWIi.sig_-1", "bad token [token]"],
    ["GET https://x.test/a/b?token=secret#x failed", "GET https://x.test/a/b failed"],
    ["Could not save take 7: disk full", "Could not save take 7: disk full"],
  ])("turns %j into %j", (text, safe) => {
    expect(hidePrivate(text)).toBe(safe);
  });
});

describe("cleanEvent", () => {
  it("keeps the bug and drops the person", () => {
    const cleaned = cleanEvent({
      type: undefined,
      exception: { values: [{ type: "Error", value: "Mail to ada@example.test failed" }] },
      request: {
        url: "https://reelforge.example/auth/confirm?token_hash=secret",
        method: "GET",
        headers: { cookie: "session" },
        data: "prompt",
        query_string: "token_hash=secret",
      },
      user: { email: "ada@example.test", ip_address: "1.2.3.4" },
      breadcrumbs: [{ message: "typed a prompt" }],
      contexts: { nextjs: { request_path: "/auth/confirm?token_hash=secret", route_type: "render" } },
      extra: { problem: "An alert was not sent", id: "7", arguments: ["a private prompt"] },
    } as ErrorEvent);

    expect(cleaned.exception?.values?.[0]?.value).toBe("Mail to [email] failed");
    expect(cleaned.request).toEqual({ url: "https://reelforge.example/auth/confirm", method: "GET" });
    expect(cleaned.contexts?.nextjs).toEqual({ request_path: "/auth/confirm", route_type: "render" });
    expect(cleaned.extra).toEqual({ problem: "An alert was not sent", id: "7" });
    expect(JSON.stringify(cleaned)).not.toMatch(/secret|prompt|1\.2\.3\.4|ada@|session/);
  });
});
