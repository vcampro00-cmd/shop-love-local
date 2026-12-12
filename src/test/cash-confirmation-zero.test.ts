import { expect, it, vi } from "vitest";

const { send } = vi.hoisted(() => ({ send: vi.fn(async () => ({ sent: true })) }));
vi.mock("@tanstack/react-start", () => ({ createServerFn: () => {
  let validate: (input: unknown) => unknown = (input) => input;
  const builder = {
    middleware: () => builder,
    inputValidator: (fn: (input: unknown) => unknown) => { validate = fn; return builder; },
    handler: (fn: (args: unknown) => unknown) => (args: { data: unknown; context: unknown }) => fn({ ...args, data: validate(args.data) }),
  };
  return builder;
} }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/stripe.server", () => ({ createStripeClient: vi.fn(), getStripeErrorMessage: vi.fn() }));
vi.mock("@/lib/whatsapp.server", () => ({ sendCashConfirmation: send }));
import { sendCashConfirmationFn } from "@/lib/cash.functions";

it("accepts zero received and reads the future schedule from the saved cash reminder", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const query = {
    select: () => query, eq: () => query, is: () => query,
    single: async () => ({ data: { id, group_id: null, cash: true, phone: "33612345678" }, error: null }),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve({ data: [{ amount: 300, due_date: "2026-12-15" }], error: null })),
  };
  const call = sendCashConfirmationFn as unknown as (args: { data: unknown; context: unknown }) => Promise<unknown>;
  await expect(call({ data: { name: "BEN OUMAR", phone: "33612345678", total: 300, paid: 0, reminderId: id }, context: { userId: "owner", supabase: { rpc: async () => ({ data: true }), from: () => query } } })).resolves.toEqual({ sent: true });
  expect(send).toHaveBeenCalledWith("33612345678", "BEN OUMAR", 300, 0, [{ amount: 300, dueDate: "2026-12-15" }]);
});