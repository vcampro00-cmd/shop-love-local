import { describe, expect, it, vi } from "vitest";
import { filterReminders } from "@/lib/cash";

const reminders = [
  { id: "late-cash", dueDate: "2026-12-13", cash: true, paid: false },
  { id: "late-order", dueDate: "2026-12-01", fromOrder: true, paid: false },
  { id: "paid", dueDate: "2026-12-12", paid: true },
  { id: "today", dueDate: "2026-12-14", paid: false },
  { id: "future", dueDate: "2026-12-15", paid: false },
  { id: "undated", dueDate: null, paid: false },
];

describe("reminder date filters", () => {
  it("shows only unpaid reminders due before today in overdue, including cash and site sales", () => {
    expect(filterReminders(reminders, "overdue", "2026-12-14").map((r) => r.id)).toEqual(["late-cash", "late-order"]);
  });
  it("keeps today's filter limited to the exact due date", () => {
    expect(filterReminders(reminders, "today", "2026-12-14").map((r) => r.id)).toEqual(["today"]);
  });
  it("keeps all reminders in all and unknown filters", () => {
    expect(filterReminders(reminders, "all", "2026-12-14")).toEqual(reminders);
    expect(filterReminders(reminders, "invalid", "2026-12-14")).toEqual(reminders);
  });
  it("uses the Paris date even before midnight UTC", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-13T23:30:00Z"));
      expect(filterReminders(reminders, "overdue").map((r) => r.id)).toEqual(["late-cash", "late-order"]);
    } finally { vi.useRealTimers(); }
  });
});