import { expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      inputValidator: () => builder,
      handler: (handler: unknown) => handler,
    };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/stripe.server", () => ({ createStripeClient: vi.fn(), getStripeErrorMessage: vi.fn() }));

import { markReminderPaid } from "@/lib/cash.functions";

it("marks consecutive cash payments paid without reusing the unique payment identifier", async () => {
  const stored = new Set(["cash-manual"]);
  let update: Record<string, unknown> = {};
  let id = "";
  const query = {
    update: (values: Record<string, unknown>) => { update = values; return query; },
    eq: (column: string, value: unknown) => { if (column === "id") id = String(value); return query; },
    is: () => query,
    select: () => query,
    single: async () => ({ data: { phone: null } }),
    then: (resolve: (result: unknown) => void) => {
      const key = String(update['paid_session_id']);
      const duplicate = stored.has(key);
      if (!duplicate) stored.add(key);
      resolve({ data: duplicate ? null : [{ id }], error: duplicate ? { code: "23505" } : null });
    },
  };
  const context = { userId: "owner", supabase: { rpc: async () => ({ data: true }), from: () => query } };
  const handler = markReminderPaid as unknown as (args: { data: { id: string }; context: typeof context }) => Promise<{ ok: boolean }>;
  for (const reminderId of ["625d1a24-a0b7-45ae-b87b-6251bbfbc049", "9db8d651-64e4-400d-992d-e2f31be74b15"]) {
    expect(await handler({ data: { id: reminderId }, context })).toMatchObject({ ok: true });
    expect(update['paid_session_id']).toBe(`cash-manual-${reminderId}`);
  }
  expect(stored.size).toBe(3);
});