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

  it("refuses pretend money while the real fal is connected", () => {
    const attempt = () => parseCheckoutEnv({ ...checkout, FAL_QUEUE_URL: "https://queue.fal.run" });
    expect(attempt).toThrow(/can't be used with the real fal/);
  });

  // Everything that must be ready before a real card can be charged.
  const live = {
    SITE_URL: "https://reelforge.example",
    STRIPE_SECRET_KEY: "sk_live_abc123",
    LIVE_PAYMENTS: "yes",
    FAL_QUEUE_URL: "https://queue.fal.run",
    BUSINESS_NAME: "Example Studio",
    BUSINESS_ADDRESS: "1 Example Street",
    BUSINESS_PROVINCE: "Ontario",
    SUPPORT_EMAIL: "help@example.test",
    TURNSTILE_SITE_KEY: "0x4AAAAAAA",
    SMTP_URL: "smtps://mail.example.test",
    OWNER_EMAIL: "owner@example.test",
    CRON_SECRET: "x".repeat(32),
  };

  it("accepts a live key when everything else is ready", () => {
    expect(parseCheckoutEnv(live)).toEqual(live);
  });

  it.each(Object.keys(live).filter((name) => name !== "STRIPE_SECRET_KEY"))(
    "refuses a live key without %s, and never prints the key",
    (name) => {
      const attempt = () => parseCheckoutEnv({ ...live, [name]: undefined });
      expect(attempt).toThrow(new RegExp(name));
      expect(attempt).not.toThrow(/abc123/);
    },
  );

  it.each([
    ["a site without https", { SITE_URL: "http://reelforge.example" }],
    ["the pretend fal", { FAL_QUEUE_URL: "http://localhost:54400" }],
    ["a robot check that lets everyone in", { TURNSTILE_SITE_KEY: "1x00000000000000000000AA" }],
    ["an empty business name", { BUSINESS_NAME: "  " }],
    ["a switch that isn't exactly yes", { LIVE_PAYMENTS: "true" }],
  ])("refuses a live key with %s", (_what, change) => {
    expect(() => parseCheckoutEnv({ ...live, ...change })).toThrow(new RegExp(Object.keys(change)[0]!));
  });

  it("refuses keys pasted in the wrong place", () => {
    expect(() => parseAdminEnv({ SUPABASE_SECRET_KEY: "sb_publishable_x" })).toThrow(/must be the secret key/);
    expect(() => parseWebhookEnv({ STRIPE_WEBHOOK_SECRET: "sk_test_x" })).toThrow(/whsec_/);
    expect(() => parseWebhookEnv({})).toThrow(/is missing/);
  });
});
