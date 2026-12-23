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

beforeEach(() => {
  vi.stubEnv("SITE_URL", "http://localhost:3000");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_example");
  vi.spyOn(console, "error").mockImplementation(() => {});
  rpc.mockReset().mockResolvedValue({ data: "payment-1", error: null });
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
    rpc.mockResolvedValue({ data: null, error: null });
    expect((await buy({ packId: "short" })).error).toMatch(/suspended/);
    expect(createSession).not.toHaveBeenCalled();
  });

  it("refuses to run with a live Stripe key", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_example");
    expect((await buy({ packId: "short" })).error).toMatch(/haven't been charged/);
    expect(createSession).not.toHaveBeenCalled();
  });
});
