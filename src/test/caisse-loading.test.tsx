import { Component, useCallback, type ReactNode } from "react";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { todayParis, type CashBook } from "@/lib/cash";

vi.mock("@tanstack/react-router", async () => {
  const { useState } = await import("react");
  type Search = { rappels?: string };
  let update: (fn: (prev: Search) => Search) => void;
  return {
    createFileRoute: () => (options: object) => ({
      options,
      useSearch: () => {
        const [search, setSearch] = useState<Search>({});
        update = setSearch;
        return search;
      },
      useNavigate: () => ({ search }: { search: (prev: Search) => Search }) => update(search),
    }),
  };
});
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: (...args: unknown[]) => unknown) => useCallback(fn, [fn]),
}));
vi.mock("@/lib/content", () => ({ useText: () => (key: string) => key }));
vi.mock("@/lib/orders.functions", () => ({
  cancelSecondPayment: vi.fn(), chargeSecondPaymentNow: vi.fn(), setSecondChargeDate: vi.fn(), setOrderPhone: vi.fn().mockResolvedValue({ ok: true }),
}));
vi.mock("@/lib/cash.functions", () => Object.fromEntries([
  "addEmployee", "addExpense", "addReminder", "addWarranty", "deleteEmployee",
  "deleteExpense", "deleteReminder", "cancelReminder", "chargeReminderNow",
  "listCancelledReminders", "getCashBook", "listReminders", "listWarranties",
  "markReminderPaid", "cashReminderToCard", "setWarrantyImei", "setCashDrawer", "payDebt",
  "correctCashDrawer", "sendCashConfirmationFn", "setReminderPhone", "setReminderAmount",
].map((name) => [name, vi.fn().mockResolvedValue([])])));

import { addReminder, getCashBook, listReminders, sendCashConfirmationFn, setReminderPhone, setReminderAmount } from "@/lib/cash.functions";
import { Route } from "@/routes/_authenticated/caisse";

describe("Caisse loading", () => {
  it("edits only the selected manual reminder amount", async () => {
    vi.mocked(getCashBook).mockResolvedValueOnce({ entries: [], expenses: [], purchases: [], employees: [] });
    vi.mocked(listReminders).mockResolvedValue([{ id: "p1", name: "Amount client", phone: "33612345678", amount: 100, note: "", dueDate: null, paymentLink: null, createdAt: "2026-12-14", cash: true }]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const Caisse = Route.options.component;
    if (!Caisse) throw new Error("Missing component");
    const view = render(<QueryClientProvider client={qc}><Caisse /></QueryClientProvider>);
    fireEvent.click(await view.findByRole("button", { name: "cash.reminderEditAmount — Amount client" }));
    fireEvent.change(view.getByRole("textbox", { name: "cash.reminderEditAmount — Amount client" }), { target: { value: "125,50" } });
    fireEvent.click(view.getByRole("button", { name: "cash.reminderAmountSave" }));
    await waitFor(() => expect(setReminderAmount).toHaveBeenCalledWith({ data: { id: "p1", amount: 125.5 } }));
    view.unmount(); qc.clear(); vi.mocked(listReminders).mockReset().mockResolvedValue([]);
  });
  it("corrects one reminder's number, then offers the same change for the other open instalments", async () => {
    vi.mocked(getCashBook).mockResolvedValueOnce({ entries: [], expenses: [], purchases: [], employees: [] });
    vi.mocked(listReminders).mockResolvedValue([
      { id: "p1", name: "Wrong one", phone: "33612345678", amount: 100, note: "", dueDate: "2099-01-01", paymentLink: null, createdAt: "2026-12-13", cash: true },
      { id: "p2", name: "Wrong two", phone: "33612345678", amount: 100, note: "", dueDate: "2099-01-08", paymentLink: null, createdAt: "2026-12-13", cash: true },
      { id: "x", name: "Someone else", phone: "33699999999", amount: 100, note: "", dueDate: "2099-01-08", paymentLink: null, createdAt: "2026-12-13" },
    ]);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const Caisse = Route.options.component;
    if (!Caisse) throw new Error("Caisse component is missing");
    const view = render(<QueryClientProvider client={queryClient}><Caisse /></QueryClientProvider>);
    fireEvent.click(await view.findByRole("button", { name: "cash.reminderEditPhone — Wrong one" }));
    fireEvent.change(view.getByRole("textbox", { name: "cash.reminderEditPhone — Wrong one" }), { target: { value: "+33 6 11 22 33 44" } });
    fireEvent.click(view.getByRole("button", { name: "cash.reminderPhoneSave" }));
    await waitFor(() => expect(setReminderPhone).toHaveBeenCalledWith({ data: { ids: ["p1"], phone: "33611223344" } }));
    fireEvent.click(await view.findByRole("button", { name: "cash.reminderPhoneOthersYes" }));
    await waitFor(() => expect(setReminderPhone).toHaveBeenLastCalledWith({ data: { ids: ["p2"], phone: "33611223344" } }));
    expect(setReminderPhone).toHaveBeenCalledTimes(2);
    vi.mocked(listReminders).mockReset().mockResolvedValue([]);
    view.unmount();
    queryClient.clear();
  });
  it("switches between overdue, today and all reminders using the filter buttons", async () => {
    vi.mocked(getCashBook).mockResolvedValueOnce({ entries: [], expenses: [], purchases: [], employees: [] });
    vi.mocked(listReminders).mockResolvedValueOnce([
      { id: "late", name: "Late client", phone: "33612345678", amount: 100, note: "", dueDate: "2000-01-01", paymentLink: null, createdAt: "2000-01-01" },
      { id: "today", name: "Today client", phone: "33612345679", amount: 100, note: "", dueDate: todayParis(), paymentLink: null, createdAt: "2000-01-01" },
      { id: "future", name: "Future client", phone: "33612345680", amount: 100, note: "", dueDate: "2099-01-01", paymentLink: null, createdAt: "2000-01-01" },
    ]);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const Caisse = Route.options.component;
    if (!Caisse) throw new Error("Caisse component is missing");
    const view = render(<QueryClientProvider client={queryClient}><Caisse /></QueryClientProvider>);
    await view.findByRole("link", { name: "cash.reminderOpenChat — Future client" });
    fireEvent.click(view.getByRole("button", { name: "cash.remFilterOverdue" }));
    expect(view.getByRole("link", { name: "cash.reminderOpenChat — Late client" })).toBeInTheDocument();
    expect(view.queryByRole("link", { name: "cash.reminderOpenChat — Today client" })).toBeNull();
    expect(view.queryByRole("link", { name: "cash.reminderOpenChat — Future client" })).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "cash.remFilterToday" }));
    expect(view.getByRole("link", { name: "cash.reminderOpenChat — Today client" })).toBeInTheDocument();
    expect(view.queryByRole("link", { name: "cash.reminderOpenChat — Late client" })).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "cash.remFilterAll" }));
    expect(view.getByRole("link", { name: "cash.reminderOpenChat — Late client" })).toBeInTheDocument();
    expect(view.getByRole("link", { name: "cash.reminderOpenChat — Future client" })).toBeInTheDocument();
    view.unmount();
    queryClient.clear();
  });
  it("opens WhatsApp conversations without prefilled messages for cash, card and site reminders", async () => {
    vi.mocked(getCashBook).mockResolvedValueOnce({ entries: [], expenses: [], purchases: [], employees: [] });
    vi.mocked(listReminders).mockResolvedValueOnce([
      { id: "cash-chat", name: "Cash client", phone: "+33 6 12 34 56 78", amount: 100, note: "", dueDate: null, paymentLink: null, createdAt: "2026-12-13", cash: true },
      { id: "card-chat", name: "Card client", phone: "0033612345679", amount: 100, note: "", dueDate: null, paymentLink: null, createdAt: "2026-12-13" },
      { id: "order-chat", name: "Site client", phone: "0612345680", amount: 100, note: "", dueDate: null, paymentLink: null, createdAt: "2026-12-13", fromOrder: true },
    ]);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const Caisse = Route.options.component;
    if (!Caisse) throw new Error("Caisse component is missing");
    const view = render(<QueryClientProvider client={queryClient}><Caisse /></QueryClientProvider>);
    for (const [name, phone] of [["Cash client", "33612345678"], ["Card client", "33612345679"], ["Site client", "33612345680"]]) {
      const link = await view.findByRole("link", { name: `cash.reminderOpenChat — ${name}` });
      expect(link.getAttribute("href")).toBe(`https://wa.me/${phone}`);
      expect(link.getAttribute("target")).toBe("_blank");
    }
    view.unmount();
    queryClient.clear();
  });
  it("sends a cash schedule immediately with zero received and a future first payment", async () => {
    vi.mocked(getCashBook).mockResolvedValueOnce({ entries: [], expenses: [], purchases: [], employees: [] });
    vi.mocked(addReminder).mockResolvedValueOnce({ ok: true, whatsapp: null, id: "00000000-0000-4000-8000-000000000001", payments: [{ amount: 300, dueDate: "2026-12-15" }] });
    vi.mocked(sendCashConfirmationFn).mockResolvedValueOnce({ sent: true });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const Caisse = Route.options.component;
    if (!Caisse) throw new Error("Caisse component is missing");
    const view = render(<QueryClientProvider client={queryClient}><Caisse /></QueryClientProvider>);
    await waitFor(() => expect(view.queryAllByPlaceholderText("cash.reminderName").length).toBeGreaterThan(0));
    const nameField = view.getAllByPlaceholderText("cash.reminderName")[0];
    const phoneField = view.getAllByPlaceholderText("cash.reminderPhone")[0];
    if (!nameField || !phoneField) throw new Error("Reminder fields missing");
    fireEvent.change(nameField, { target: { value: "BEN OUMAR" } });
    fireEvent.change(phoneField, { target: { value: "33612345678" } });
    const form = nameField.closest("form");
    if (!form) throw new Error("Reminder form missing");
    const amount = form.querySelector('input[placeholder="cash.amountPlaceholder"]');
    if (!amount) throw new Error("Amount field missing");
    fireEvent.change(amount, { target: { value: "300" } });
    fireEvent.change(view.getByRole("combobox", { name: "cash.remMethodCard" }), { target: { value: "cash" } });
    const date = form.querySelector('input[type="date"]');
    if (!date) throw new Error("First payment date missing");
    fireEvent.change(date, { target: { value: "2026-12-15" } });
    fireEvent.submit(form);
    await waitFor(() => expect(sendCashConfirmationFn).toHaveBeenCalledWith({ data: { name: "BEN OUMAR", phone: "33612345678", total: 300, paid: 0, reminderId: "00000000-0000-4000-8000-000000000001" } }));
    expect(addReminder).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ amount: 300, cash: true, dueDates: ["2026-12-15"] }) }));
    view.unmount();
    queryClient.clear();
  });
  it("offers cash instalments before the amount is typed and accepts amounts written with spaces and €", async () => {
    vi.mocked(getCashBook).mockResolvedValueOnce({ entries: [], expenses: [], purchases: [], employees: [] });
    vi.mocked(addReminder).mockResolvedValueOnce({ ok: true, whatsapp: null, id: "00000000-0000-4000-8000-000000000002", payments: [] });
    vi.mocked(sendCashConfirmationFn).mockResolvedValueOnce({ sent: true });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const Caisse = Route.options.component;
    if (!Caisse) throw new Error("Caisse component is missing");
    const view = render(<QueryClientProvider client={queryClient}><Caisse /></QueryClientProvider>);
    await waitFor(() => expect(view.queryAllByPlaceholderText("cash.reminderName").length).toBeGreaterThan(0));
    fireEvent.change(view.getByRole("combobox", { name: "cash.remMethodCard" }), { target: { value: "cash" } });
    const times = view.getByRole("combobox", { name: "cash.remRestTimes" });
    fireEvent.change(times, { target: { value: "3" } });
    const nameField = view.getAllByPlaceholderText("cash.reminderName")[0]!;
    fireEvent.change(nameField, { target: { value: "ERICK" } });
    fireEvent.change(view.getAllByPlaceholderText("cash.reminderPhone")[0]!, { target: { value: "33612345678" } });
    const form = nameField.closest("form")!;
    fireEvent.change(form.querySelector('input[placeholder="cash.amountPlaceholder"]')!, { target: { value: "1 200 €" } });
    fireEvent.submit(form);
    await waitFor(() => expect(addReminder).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ amount: 1200, cash: true, installments: 3, saleTotal: 1200 }) })));
    view.unmount();
    queryClient.clear();
  });

  it("does not crash when the owner's cash book finishes loading", async () => {
    const errors: Error[] = [];
    class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
      override state = { failed: false };
      static getDerivedStateFromError() { return { failed: true }; }
      override componentDidCatch(error: Error) { errors.push(error); }
      override render() { return this.state.failed ? null : this.props.children; }
    }
    let resolveBook: ((book: CashBook) => void) | undefined;
    vi.mocked(getCashBook).mockReturnValueOnce(new Promise((resolve) => { resolveBook = resolve; }));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const Caisse = Route.options.component;
    if (!Caisse) throw new Error("Caisse component is missing");
    const view = render(<QueryClientProvider client={queryClient}><Boundary><Caisse /></Boundary></QueryClientProvider>);
    await waitFor(() => expect(getCashBook).toHaveBeenCalled());
    expect(queryClient.getQueryState(["cash-book"])?.status).toBe("pending");
    await act(async () => {
      resolveBook?.({ entries: [], expenses: [], purchases: [], employees: [] });
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    await waitFor(() => expect(queryClient.getQueryState(["cash-book"])?.status).toBe("success"));
    expect(errors).toEqual([]);
    view.unmount();
    queryClient.clear();
  });
});