import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { openOrderInstallments, orderPaymentAmounts, splitPayment } from "@/lib/pricing";

const mocks = vi.hoisted(() => ({ row: {} as Record<string, unknown>, create: vi.fn(), retrieve: vi.fn(), updates: [] as Record<string, unknown>[] }));
vi.mock("@/lib/stripe.server", () => ({
  createStripeClient: () => ({ paymentIntents: { create: mocks.create }, checkout: { sessions: { retrieve: mocks.retrieve } } }),
  getStripeErrorMessage: () => "Carte refusée",
}));
vi.mock("@/lib/catalog.server", () => ({ readCatalog: async () => [] }));
vi.mock("@/lib/email-templates/send-email", () => ({ sendTemplateEmail: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: () => {
    let patch: Record<string, unknown> | undefined;
    let matches = true;
    const query = {
      select: () => query,
      or: () => query, order: () => query, limit: () => query,
      eq: (key: string, value: unknown) => { if (mocks.row[key] !== value) matches = false; return query; },
      is: (key: string) => { if (mocks.row[key] != null) matches = false; return query; },
      in: (key: string, values: unknown[]) => { if (!values.includes(mocks.row[key])) matches = false; return query; },
      maybeSingle: async () => ({ data: { ...mocks.row } }),
      update: (value: Record<string, unknown>) => { patch = value; return query; },
      then: (resolve: (value: unknown) => void) => {
        if (patch && matches) { mocks.updates.push(patch); Object.assign(mocks.row, patch); }
        return Promise.resolve(resolve({ data: matches ? [mocks.row] : [], error: null }));
      },
    };
    return query;
  } },
}));
import { applyPaidSession, chargeSecondNow, chargeDueInstallments } from "@/lib/payments.server";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-11T13:45:00Z"));
  mocks.row = { id: "order", ref: "VCEXAMPLE", name: "Test", payment_plan: "split3", payment_status: "en_attente", total: 300, amount_paid: 0, second_amount: 100, third_amount: 100, second_paid_at: null, third_paid_at: null, second_charge_due_at: null, third_charge_due_at: null, payment_env: "sandbox" };
  mocks.updates.length = 0;
  mocks.create.mockReset().mockResolvedValue({ id: "pi_paid", status: "succeeded" });
  mocks.retrieve.mockReset().mockResolvedValue({ payment_status: "paid", amount_total: 10000, metadata: { orderId: "order" }, customer: "customer", payment_intent: { payment_method: "card" } });
});
afterEach(() => vi.useRealTimers());

describe("three instalments in the shop checkout", () => {
  it("divides 300 euros into exactly three 100-euro payments", () => {
    expect(orderPaymentAmounts(300, "split3")).toEqual([100, 100, 100]);
    expect(splitPayment(300, "split3")).toEqual({ now: 100, later: 200 });
  });
  it("preserves every cent including delivery and discounts", () => {
    expect(orderPaymentAmounts(320, "split3")).toEqual([106.67, 106.67, 106.66]);
    expect(orderPaymentAmounts(280, "split3")).toEqual([93.34, 93.33, 93.33]);
  });
  it("saves the card and schedules balances 7 and 14 days after the first payment", async () => {
    await applyPaidSession("cs_test", "sandbox");
    expect(mocks.row).toMatchObject({ amount_paid: 100, payment_status: "acompte_paye", stripe_customer_id: "customer", stripe_payment_method_id: "card", second_charge_due_at: "2026-12-18T13:45:00.000Z", third_charge_due_at: "2026-12-25T13:45:00.000Z" });
  });
  it("keeps both 100-euro balances visible after the first payment", async () => {
    await applyPaidSession("cs_test", "sandbox");
    expect(openOrderInstallments(mocks.row as Parameters<typeof openOrderInstallments>[0])).toEqual([
      { number: 2, amount: 100, dueAt: "2026-12-18T13:45:00.000Z" },
      { number: 3, amount: 100, dueAt: "2026-12-25T13:45:00.000Z" },
    ]);
  });
  it("charges only 100 euros, credits 200 and removes only the second reminder", async () => {
    await applyPaidSession("cs_test", "sandbox");
    expect(await chargeSecondNow("order", 2)).toEqual({ ok: true });
    expect(mocks.row).toMatchObject({ amount_paid: 200, payment_status: "acompte_paye", second_charge_due_at: null });
    expect(openOrderInstallments(mocks.row as Parameters<typeof openOrderInstallments>[0])).toEqual([{ number: 3, amount: 100, dueAt: "2026-12-25T13:45:00.000Z" }]);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ amount: 10000, metadata: { orderId: "order", installment: "2" } }), { idempotencyKey: "order-order-second-2026-12-18T13:45:00.000Z" });
  });
  it("settles at 300 euros only after the third payment using a different key", async () => {
    await applyPaidSession("cs_test", "sandbox");
    await chargeSecondNow("order", 2);
    expect(await chargeSecondNow("order", 3)).toEqual({ ok: true });
    expect(mocks.row).toMatchObject({ amount_paid: 300, payment_status: "paye", third_charge_due_at: null });
    expect(openOrderInstallments(mocks.row as Parameters<typeof openOrderInstallments>[0])).toEqual([]);
    expect(mocks.create).toHaveBeenLastCalledWith(expect.objectContaining({ amount: 10000, metadata: { orderId: "order", installment: "3" } }), { idempotencyKey: "order-order-third-2026-12-25T13:45:00.000Z" });
  });
  it("never recharges the second instalment after it was collected manually", async () => {
    await applyPaidSession("cs_test", "sandbox");
    await chargeSecondNow("order", 2);
    expect((await chargeSecondNow("order", 2)).ok).toBe(false);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });
  it("automatic collection waits for the next unpaid due date even if a later date is overdue", async () => {
    await applyPaidSession("cs_test", "sandbox");
    mocks.row['third_charge_due_at'] = "2026-12-10T13:45:00Z";
    expect(await chargeDueInstallments()).toEqual({ charged: 0, failed: 0 });
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("automatic collection after manual collection charges only the third and never repeats it", async () => {
    await applyPaidSession("cs_test", "sandbox");
    await chargeSecondNow("order", 2);
    expect(await chargeDueInstallments()).toEqual({ charged: 0, failed: 0 });
    vi.setSystemTime(new Date("2026-12-25T14:00:00Z"));
    expect(await chargeDueInstallments()).toEqual({ charged: 1, failed: 0 });
    expect(await chargeDueInstallments()).toEqual({ charged: 0, failed: 0 });
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(mocks.row['amount_paid']).toBe(300);
  });
  it("does not collect the third before the second or any balance after cancellation", async () => {
    await applyPaidSession("cs_test", "sandbox");
    expect((await chargeSecondNow("order", 3)).ok).toBe(false);
    mocks.row['payment_status'] = "solde_annule";
    expect((await chargeSecondNow("order", 2)).ok).toBe(false);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("keeps the existing two-payment schedule and 150-euro balance unchanged", async () => {
    Object.assign(mocks.row, { payment_plan: "split", second_amount: 150, third_amount: 0 });
    mocks.retrieve.mockResolvedValueOnce({ payment_status: "paid", amount_total: 15000, metadata: { orderId: "order" }, customer: "customer", payment_intent: { payment_method: "card" } });
    await applyPaidSession("cs_test", "sandbox");
    await chargeSecondNow("order", 2);
    expect(mocks.row).toMatchObject({ amount_paid: 300, payment_status: "paye", third_charge_due_at: null });
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ amount: 15000 }), expect.anything());
  });
});