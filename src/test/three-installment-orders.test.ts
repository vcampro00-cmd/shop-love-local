import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fullOnly: false, inserted: {} as Record<string, unknown>, checkout: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ createServerFn: () => {
  let validate: (input: unknown) => unknown = (input) => input;
  const builder = {
    middleware: () => builder,
    inputValidator: (fn: (input: unknown) => unknown) => { validate = fn; return builder; },
    handler: (fn: (args: { data: unknown }) => unknown) => (args: { data: unknown }) => fn({ data: validate(args.data) }),
  };
  return builder;
} }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/catalog.server", () => ({ readCatalog: async () => [{ id: "iphone-se-2020", active: true, price: 300, fullPaymentOnly: mocks.fullOnly }] }));
vi.mock("@/lib/site-texts.server", () => ({ readSiteTexts: async () => ({ 'delivery.fee': '20' }) }));
vi.mock("@/lib/inventory.functions", () => ({ promoInfo: async () => ({ valid: true, amount: 20, sellerId: null }) }));
vi.mock("@/lib/stripe.server", () => ({ createStripeClient: () => ({ checkout: { sessions: { create: mocks.checkout } }, customers: { create: async () => ({ id: "customer" }) } }), getStripeErrorMessage: () => "Stripe error" }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: () => {
  const query = {
    insert: (value: Record<string, unknown>) => { mocks.inserted = value; return query; },
    select: () => query, eq: () => query,
    single: async () => ({ data: { id: "00000000-0000-4000-8000-000000000001", ref: "VCEXAMPLE" }, error: null }),
    maybeSingle: async () => ({ data: { ...mocks.inserted, id: "00000000-0000-4000-8000-000000000001", ref: "VCEXAMPLE", payment_status: "en_attente" }, error: null }),
  }; return query;
} } }));
import { createOrder, startPayment } from "@/lib/orders.functions";

const payload = { name: "Test Buyer", phone: "+33 6 12 34 56 78", items: [{ id: "iphone-se-2020", qty: 1 }], plan: "split3" as const, delivery_method: "retrait" as const, split_code: "OWNER-TEST" };
beforeEach(() => { vi.stubEnv("SPLIT_PAYMENT_CODE", "OWNER-TEST"); mocks.fullOnly = false; mocks.inserted = {}; mocks.checkout.mockReset().mockResolvedValue({ client_secret: "checkout_test_secret" }); });
afterEach(() => vi.unstubAllEnvs());

describe("public three-payment order validation", () => {
  it("requires the owner's code even if the browser submits three payments directly", async () => {
    await expect(createOrder({ data: { ...payload, split_code: "wrong" } })).rejects.toThrow("Code");
    expect(mocks.inserted).toEqual({});
  });
  it("never allows three payments for a full-payment-only phone", async () => {
    mocks.fullOnly = true;
    await expect(createOrder({ data: payload })).rejects.toThrow("uniquement en une fois");
    expect(mocks.inserted).toEqual({});
  });
  it("records 300 euros and two 100-euro balances without a customer account", async () => {
    await createOrder({ data: payload });
    expect(mocks.inserted).toMatchObject({ customer_id: null, total: 300, payment_plan: "split3", second_amount: 100, third_amount: 100 });
  });
  it("recomputes the owner's total with delivery and promo before dividing", async () => {
    await createOrder({ data: { ...payload, delivery_method: "livraison", address: "10 Rue Exemple, Paris", postal_code: "75001", promo_code: "VCAMPRO20" } });
    expect(mocks.inserted).toMatchObject({ subtotal: 300, delivery_fee: 20, discount: 20, total: 300, second_amount: 100, third_amount: 100 });
  });
  it("charges Stripe only the first 100 euros and saves the card for the other two payments", async () => {
    await createOrder({ data: payload });
    const result = await startPayment({ data: { id: "00000000-0000-4000-8000-000000000001", environment: "sandbox", origin: "http://localhost:8080" } });
    expect(result).toEqual({ clientSecret: "checkout_test_secret" });
    expect(mocks.checkout).toHaveBeenCalledWith(expect.objectContaining({ ui_mode: "embedded_page", line_items: [expect.objectContaining({ price_data: expect.objectContaining({ unit_amount: 10000 }) })], payment_intent_data: expect.objectContaining({ setup_future_usage: "off_session", description: "Commande VCEXAMPLE — 1er paiement sur 3" }) }));
  });
});