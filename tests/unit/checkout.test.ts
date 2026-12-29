import { beforeEach, describe, expect, it, vi } from "vitest";
import { buyPack } from "@/actions/checkout";

const { rpc, createSession } = vi.hoisted(() => ({ rpc: vi.fn(), createSession: vi.fn() }));

vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "user-1", email: "ada@example.test" }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect to ${url}`);
  },
}));
vi.mock("stripe", () => ({
  default: class {
    checkout = { sessions: { create: createSession } };
  },
}));

function buy(fields: Record<string, string>) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return buyPack({}, form);
}

/** What the database says when we ask to create an order. */
const createdAt = "2026-12-24T12:00:00.000Z";
const answerWith = (answer: string) =>
  rpc.mockReset().mockImplementation(() => ({
    single: async () => ({ data: { answer, payment_id: "payment-1", payment_created_at: createdAt }, error: null }),
  }));

beforeEach(() => {
  vi.stubEnv("SITE_URL", "http://localhost:3000");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_example");
  vi.spyOn(console, "error").mockImplementation(() => {});
  answerWith("ok");
  createSession.mockReset().mockResolvedValue({ url: "https://checkout.stripe.test/1" });
});

describe("buyPack", () => {
  it("uses our own price and credits, whatever else the browser sends", async () => {
    await expect(buy({ packId: "epic", priceCents: "1", credits: "999999" })).rejects.toThrow(
      "redirect to https://checkout.stripe.test/1",
    );
    expect(rpc).toHaveBeenCalledWith("create_payment", {
      p_user_id: "user-1",
      p_pack_id: "epic",
      p_amount_cents: 2500,
      p_credits: 2500,
    });
    const [session, options] = createSession.mock.calls[0]!;
    expect(session.line_items[0].price_data).toMatchObject({ currency: "cad", unit_amount: 2500 });
    expect(session.metadata).toEqual({ payment_id: "payment-1" });
    expect(options).toEqual({ idempotencyKey: "payment-1" });
  });

  it("refuses a pack that doesn't exist", async () => {
    expect(await buy({ packId: "free-money" })).toHaveProperty("error");
    expect(createSession).not.toHaveBeenCalled();
  });

  it("never opens checkout for a suspended account", async () => {
    answerWith("account_suspended");
    expect((await buy({ packId: "short" })).error).toMatch(/suspended/);
    expect(createSession).not.toHaveBeenCalled();
  });

  it("explains the limit for new accounts", async () => {
    answerWith("new_account_limit");
    expect((await buy({ packId: "epic" })).error).toMatch(/first week/);
    expect(createSession).not.toHaveBeenCalled();
  });

  it("asks Stripe for exactly the same checkout when the order is the same", async () => {
    await expect(buy({ packId: "short" })).rejects.toThrow();
    await expect(buy({ packId: "short" })).rejects.toThrow();
    const [first, second] = createSession.mock.calls;
    expect(first).toEqual(second);
    expect(first![0].expires_at).toBe(Date.parse(createdAt) / 1000 + 23 * 60 * 60);
  });

  it("lets go of the order when Stripe fails, so the user can try again", async () => {
    createSession.mockRejectedValue(new Error("Stripe is down"));
    expect((await buy({ packId: "short" })).error).toMatch(/haven't been charged/);
    expect(rpc).toHaveBeenLastCalledWith("abandon_payment", { p_payment_id: "payment-1" });
  });

  it("refuses to open with a live Stripe key while anything is missing", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_example");
    expect((await buy({ packId: "short" })).error).toMatch(/haven't been charged/);
    expect(createSession).not.toHaveBeenCalled();
  });
});
