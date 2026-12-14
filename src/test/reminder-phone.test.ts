import { expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = { middleware: () => builder, inputValidator: () => builder, handler: (handler: unknown) => handler };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/stripe.server", () => ({ createStripeClient: vi.fn(), getStripeErrorMessage: vi.fn() }));

import { setReminderPhone } from "@/lib/cash.functions";
import { remindersSharingPhone, type Reminder } from "@/lib/cash";

const rem = (id: string, phone: string, extra: Partial<Reminder> = {}): Reminder => ({ id, name: id, phone, amount: 100, note: "", dueDate: null, paymentLink: null, createdAt: "2026-12-14", ...extra });

it("proposes only the other open instalments that still carry the old number", () => {
  const edited = rem("a", "+33 6 12 34 56 78");
  const list = [edited, rem("b", "33612345678"), rem("paid", "33612345678", { paid: true }), rem("other", "33699999999"), rem("order", "0612345678", { fromOrder: true, orderId: "o1" })];
  expect(remindersSharingPhone(list, edited).map((x) => x.id)).toEqual(["b", "order"]);
});

it("does not propose the other instalment of the same site order, already corrected with it", () => {
  const second = rem("o1", "33612345678", { fromOrder: true, orderId: "o1" });
  const third = rem("o1-third", "33612345678", { fromOrder: true, orderId: "o1" });
  expect(remindersSharingPhone([second, third], second)).toEqual([]);
});

it("saves the corrected number in international digits, only on reminders that are neither paid nor cancelled", async () => {
  const filters: string[] = [];
  let saved: Record<string, unknown> = {};
  const query = {
    update: (values: Record<string, unknown>) => { saved = values; return query; },
    in: () => query,
    is: (column: string) => { filters.push(column); return query; },
    select: async () => ({ data: [{ id: "1" }], error: null }),
  };
  const context = { userId: "owner", supabase: { rpc: async () => ({ data: true }), from: () => query } };
  const handler = setReminderPhone as unknown as (args: { data: { ids: string[]; phone: string }; context: typeof context }) => Promise<{ updated: number }>;
  expect(await handler({ data: { ids: ["625d1a24-a0b7-45ae-b87b-6251bbfbc049"], phone: "06 11 22 33 44" }, context })).toMatchObject({ updated: 1 });
  expect(saved).toEqual({ phone: "33611223344" });
  expect(filters).toEqual(["paid_session_id", "cancelled_at"]);
  await expect(handler({ data: { ids: ["625d1a24-a0b7-45ae-b87b-6251bbfbc049"], phone: "123456" }, context })).rejects.toThrow("Téléphone invalide.");
});
