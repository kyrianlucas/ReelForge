import { describe, expect, it } from "vitest";
import { parseAdminEnv, parseCheckoutEnv, parseWebhookEnv } from "@/lib/env-schema";
import { findPack, formatPrice, packs } from "@/lib/packs";
import { disputeEffect, refundEffect } from "@/lib/reversal-effects";

describe("packs", () => {
  it("never sells a credit for less than one cent", () => {
    for (const pack of packs) expect(pack.priceCents).toBeGreaterThanOrEqual(pack.credits);
  });

  it("finds only real packs", () => {
    expect(findPack("short")?.priceCents).toBe(500);
    expect(findPack("toString")).toBeUndefined();
    expect(findPack(null)).toBeUndefined();
  });

  it("writes prices the way people read them", () => {
    expect([formatPrice(500), formatPrice(550)]).toEqual(["CA$5", "CA$5.50"]);
  });
});

describe("what Stripe's statuses mean for us", () => {
  it.each([
    ["pending", true],
    ["succeeded", true],
    ["failed", false],
    ["canceled", false],
  ])("refund %s: money gone = %s", (status, takesMoney) => {
    expect(refundEffect(status).takesMoney).toBe(takesMoney);
  });

  it.each([
    ["warning_needs_response", false, "flagged"],
    ["warning_closed", false, "active"],
    ["needs_response", true, "suspended"],
    ["lost", true, "suspended"],
    ["prevented", true, "flagged"],
    ["won", false, "active"],
    ["a_status_stripe_adds_later", true, "suspended"],
  ])("dispute %s: money gone = %s, account = %s", (status, takesMoney, accountAction) => {
    expect(disputeEffect(status)).toMatchObject({ takesMoney, accountAction });
  });
});

describe("payment settings", () => {
  const checkout = { SITE_URL: "http://localhost:3000", STRIPE_SECRET_KEY: "sk_test_example" };

  it("accepts test keys", () => {
    expect(parseCheckoutEnv(checkout)).toEqual(checkout);
  });

  it("refuses a live key, without printing it", () => {
    const attempt = () => parseCheckoutEnv({ ...checkout, STRIPE_SECRET_KEY: "sk_live_abc123" });
    expect(attempt).toThrow(/TEST key/);
    expect(attempt).not.toThrow(/abc123/);
  });

  it("refuses keys pasted in the wrong place", () => {
    expect(() => parseAdminEnv({ SUPABASE_SECRET_KEY: "sb_publishable_x" })).toThrow(/must be the secret key/);
    expect(() => parseWebhookEnv({ STRIPE_WEBHOOK_SECRET: "sk_test_x" })).toThrow(/whsec_/);
    expect(() => parseWebhookEnv({})).toThrow(/is missing/);
  });
});
