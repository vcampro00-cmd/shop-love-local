import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { whatsappDigits, type CashBook, type CashEntry, type Reminder } from "@/lib/cash";
import { createStripeClient, getStripeErrorMessage } from "@/lib/stripe.server";
import { openOrderInstallments } from "@/lib/pricing";

type Ctx = { supabase: any; userId: string };

async function assertAdmin(ctx: Ctx) {
  const { data } = await ctx.supabase.rpc("has_role", { _user_id: ctx.userId, _role: "admin" });
  if (data !== true) throw new Error("Accès réservé au propriétaire.");
}

/** Entrées automatiques = paiements reçus sur les commandes ; le reste est saisi à la main. */
export const getCashBook = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CashBook> => {
    await assertAdmin(context);
    const [orders, expenses, staff] = await Promise.all([
      context.supabase.from("orders").select("id, ref, name, amount_paid, total, status, updated_at, payment_method").or("amount_paid.gt.0,status.eq.livre").order("updated_at", { ascending: false }),
      context.supabase.from("expenses").select("id, label, amount, spent_on, kind, employee_id, units, unit_price, order_id, created_at, on_credit, purchase_id").order("spent_on", { ascending: false }).order("created_at", { ascending: false }),
      context.supabase.from("employees").select("id, name, unit_price").order("created_at"),
    ]);
    if (orders.error || expenses.error || staff.error) throw new Error("Impossible d'afficher la caisse.");
    // A concluded sale ("livre") counts in full, even when paid on site at pickup.
    // Cash sales count only once concluded, minus the seller's commission recorded for that order.
    const commissionByOrder = new Map<string, number>();
    for (const e of expenses.data ?? []) if (e.kind === "salaire" && e.order_id) commissionByOrder.set(e.order_id, (commissionByOrder.get(e.order_id) ?? 0) + Number(e.amount));
    const autoEntries: CashEntry[] = (orders.data ?? [])
      .filter((o: any) => o.payment_method !== "especes" || o.status === "livre")
      .map((o: any) => {
        const cash = o.payment_method === "especes";
        return {
          id: o.id,
          date: o.updated_at,
          label: `${o.ref} — ${o.name}`,
          // Seller commissions are tracked per seller only; they are never deducted from sales.
          // Card sales count only what Stripe really collected; the 2nd instalment adds itself once charged.
          amount: cash ? Number(o.total) : Number(o.amount_paid),
          kind: cash ? "especes" : "auto",
          createdAt: o.updated_at,
        };
      });
    const manual: CashEntry[] = [];
    const sortieRows: CashEntry[] = [];
    const purchaseRows: CashEntry[] = [];
    const employeeRows: CashEntry[] = [];
    let drawer: CashBook["drawer"] = null;
    const repayments: CashEntry[] = [];
    for (const e of expenses.data ?? []) {
      if (e.kind === "fond") {
        if (!drawer || e.created_at > drawer.setAt) drawer = { amount: Number(e.amount), setAt: e.created_at };
        continue;
      }
      // Salary rows are grouped by employee name, so commissions use the seller's name.
      const empName = e.kind === "salaire" && e.employee_id ? (staff.data ?? []).find((x: any) => x.id === e.employee_id)?.name : undefined;
      const row: CashEntry = { id: e.id, date: e.spent_on, label: empName ?? e.label, amount: Number(e.amount), kind: e.kind as CashEntry["kind"], units: e.units, unitPrice: e.unit_price == null ? null : Number(e.unit_price), createdAt: e.created_at, onCredit: Boolean(e.on_credit), purchaseId: e.purchase_id ?? null, orderId: e.order_id ?? null };
      if (e.kind === "remboursement") repayments.push(row);
      // "Paiement convenu" paid through the /pagar link: a real card payment, counts automatically.
      else if (e.kind === "auto") autoEntries.push(row);
      else if (e.kind === "lien") autoEntries.push({ ...row, kind: "auto", manual: true, link: true });
      else if (e.kind === "entree") manual.push(e.on_credit ? { ...row, kind: "especes", manual: true } : { ...row, manual: true });
      else if (e.kind === "achat") purchaseRows.push(row);
      else if (e.kind === "salaire") employeeRows.push(row);
      else sortieRows.push(row);
    }
    const entries = [...autoEntries, ...manual].sort((a, b) => b.date.localeCompare(a.date));
    return { entries, expenses: sortieRows, purchases: purchaseRows, employees: employeeRows, staff: (staff.data ?? []).map((s: any) => ({ id: s.id, name: s.name, unitPrice: Number(s.unit_price) })), drawer, repayments };
  });

const KINDS = z.enum(["entree", "sortie", "achat", "salaire", "lien"]);

export const addExpense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) =>
    z.object({
      label: z.string().trim().min(1).max(200),
      amount: z.number().positive().max(1_000_000),
      spent_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      kind: KINDS.default("sortie"),
      employee_id: z.string().uuid().optional(),
      units: z.number().int().positive().max(100_000).optional(),
      unit_price: z.number().positive().max(1_000_000).optional(),
      on_credit: z.boolean().optional(),
    }).parse(i),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    let row: { label: string; amount: number; spent_on: string; kind: string; employee_id?: string; units?: number; unit_price?: number; on_credit?: boolean } = { label: data.label, amount: data.amount, spent_on: data.spent_on, kind: data.kind, on_credit: (data.kind === "achat" || data.kind === "entree") && data.on_credit === true };
    if (data.kind === "salaire" && data.employee_id) {
      const { data: emp } = await context.supabase.from("employees").select("id, name").eq("id", data.employee_id).maybeSingle();
      if (!emp) throw new Error("Employé introuvable.");
      row = { ...row, label: emp.name, employee_id: emp.id };
    }
    const { error } = await context.supabase.from("expenses").insert(row);
    if (error) throw new Error("La ligne n'a pas pu être enregistrée.");
    return { ok: true };
  });

export const deleteExpense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { error } = await context.supabase.from("expenses").delete().eq("id", data.id);
    if (error) throw new Error("La ligne n'a pas pu être supprimée.");
    return { ok: true };
  });

export const addEmployee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ name: z.string().trim().min(1).max(100), unit_price: z.number().min(0).max(1_000_000) }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { error } = await context.supabase.from("employees").insert(data);
    if (error) throw new Error("L'employé n'a pas pu être ajouté.");
    return { ok: true };
  });

export const deleteEmployee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { error } = await context.supabase.from("employees").delete().eq("id", data.id);
    if (error) throw new Error("L'employé n'a pas pu être supprimé.");
    return { ok: true };
  });

// ---- Rappels de paiement (envoyés à la main via le WhatsApp du propriétaire) ----

export const listReminders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Reminder[]> => {
    await assertAdmin(context);
    // Paid reminders disappear; the rest are sorted by due date (soonest first, undated last).
    const { data, error } = await context.supabase.from("payment_reminders").select("id, name, phone, amount, note, due_date, payment_link, created_at, paid_session_id, installment, installments, charge_error, stripe_customer_id, stripe_payment_method_id, cash").is("paid_session_id", null).is("cancelled_at", null).eq("warranty_only", false).order("due_date", { ascending: true, nullsFirst: false }).order("created_at", { ascending: true });
    if (error) throw new Error("Impossible d'afficher les rappels.");
    const manual: Reminder[] = (data ?? []).map((r: any) => ({ id: r.id, name: r.name, phone: r.phone, amount: Number(r.amount), note: r.note ?? "", dueDate: r.due_date ?? null, paymentLink: r.payment_link, paid: Boolean(r.paid_session_id), createdAt: r.created_at, cash: Boolean(r.cash), canCharge: r.installment > 1 && Boolean(r.stripe_customer_id && r.stripe_payment_method_id), ...(r.installments > 1 && r.installment > 1 && { note: `${r.note ?? ""}${r.charge_error ? " — échec du prélèvement automatique" : " — prélèvement automatique"}`, failed: Boolean(r.charge_error) }) }));
    // Second instalments of site orders: read-only, dated on the automatic charge day, gone once paid.
    const { data: orders, error: orderError } = await context.supabase.from("orders").select("*").in("payment_status", ["acompte_paye", "echec_solde"]).order("created_at").limit(500);
    if (orderError) throw new Error("Impossible d'afficher les échéances des commandes.");
    const paris = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
    const fromOrders: Reminder[] = (orders ?? []).flatMap((o) => openOrderInstallments(o).map((part, index) => ({
      id: part.number === 2 ? o.id : `${o.id}-third`, orderId: o.id, installment: part.number, threeTimes: o.payment_plan === "split3",
      name: o.name, phone: o.phone ?? "", amount: part.amount,
      note: `Commande ${o.ref} — ${part.number}e paiement${index === 0 && o.payment_status === "echec_solde" ? " (échec du prélèvement)" : ""}`,
      dueDate: part.dueAt ? paris(part.dueAt) : null, paymentLink: null, paid: false, createdAt: o.created_at,
      fromOrder: true, canCharge: index === 0, failed: index === 0 && o.payment_status === "echec_solde",
    })));
    return [...manual, ...fromOrders].sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.createdAt.localeCompare(b.createdAt));
  });

/** Garanties des rappels payés, pour les télécharger et les envoyer à la main. */
export const listWarranties = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ id: string; name: string; phone: string; months: number; token: string; paidAt: string; sent: boolean; imei: string; manual: boolean }[]> => {
    await assertAdmin(context);
    const { data, error } = await context.supabase.from("payment_reminders").select("id, name, phone, warranty_months, warranty_token, warranty_sent_at, warranty_imei, paid_at, warranty_only").not("warranty_months", "is", null).not("paid_at", "is", null).order("paid_at", { ascending: false }).limit(50);
    if (error) throw new Error("Impossible d'afficher les garanties.");
    return (data ?? []).map((r: any) => ({ id: r.id, name: r.name, phone: r.phone ?? "", months: r.warranty_months, token: r.warranty_token, paidAt: r.paid_at, sent: Boolean(r.warranty_sent_at), imei: r.warranty_imei ?? "", manual: Boolean(r.warranty_only) }));
  });

/** Enregistre le numéro IMEI du téléphone d'une garantie (pour prouver de quel appareil il s'agit). */
export const setWarrantyImei = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid(), imei: z.string().trim().max(30).default("") }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { error } = await context.supabase.from("payment_reminders").update({ warranty_imei: data.imei || null }).eq("id", data.id);
    if (error) throw new Error("L'IMEI n'a pas pu être enregistré.");
    return { ok: true };
  });

export const addReminder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) =>
    z.object({
      name: z.string().trim().min(1).max(100),
      phone: z.string().trim().min(6).max(20),
      amount: z.number().positive().max(1_000_000),
      note: z.string().trim().max(300).default(""),
      dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
      installments: z.number().int().min(1).max(3).default(1),
      contractLang: z.enum(["fr", "pt"]).default("fr"),
      warrantyMonths: z.number().int().min(1).max(120).nullable().default(null),
      imei: z.string().trim().max(30).default(""),
      /** Reste d'une vente en espèces : pas de lien carte, le propriétaire valide à la main. */
      cash: z.boolean().default(false),
      /** Dates choisies à la main pour chaque échéance (ventes en espèces). */
      dueDates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(3).optional(),
      /** Total de la vente en espèces (acompte compris), pour les confirmations suivantes. */
      saleTotal: z.number().positive().max(1_000_000).optional(),
    }).parse(i),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { splitReminder } = await import("@/lib/pricing");
    const first = data.dueDate ?? new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
    const parts = data.installments > 1 ? splitReminder(data.amount, data.installments, first) : [{ amount: data.amount, dueDate: data.dueDate }];
    const dueDates = data.dueDates;
    if (dueDates && dueDates.length === parts.length) parts.forEach((p, i) => { const day = dueDates[i]; if (day) p.dueDate = day; });
    const groupId = parts.length > 1 ? crypto.randomUUID() : null;
    const rows = parts.map((p, i) => ({
      name: data.name, phone: data.phone, amount: p.amount, due_date: p.dueDate,
      // La garantie part au paiement de la 1re échéance.
      warranty_months: i === 0 ? data.warrantyMonths : null,
      warranty_imei: i === 0 && data.imei ? data.imei : null,
      group_id: groupId, installment: i + 1, installments: parts.length, group_total: parts.length > 1 ? data.amount : null, contract_lang: data.contractLang,
      cash: data.cash, sale_total: data.cash ? (data.saleTotal ?? null) : null,
      note: parts.length > 1 ? `${data.note ? data.note + " — " : ""}${i + 1}/${parts.length}` : data.note,
    }));
    const { data: inserted, error } = await context.supabase.from("payment_reminders").insert(rows).select("id, amount, due_date");
    const row = inserted?.[0];
    if (error || !row) throw new Error("Le rappel n'a pas pu être enregistré.");
    // À la création, le client reçoit tout de suite le lien du 1er rappel (même daté ou en plusieurs fois) ;
    // les rappels suivants partent seuls le jour de leur date. Un rappel en espèces n'a pas de lien carte :
    // aucun envoi automatique, le propriétaire confirme la vente lui-même sur WhatsApp.
    let whatsapp: { sent: number; failed: number } | null = null;
    if (!data.cash) {
      try {
        const { sendDueReminders } = await import("@/lib/whatsapp.server");
        const r = await sendDueReminders({ onlyReminderId: row.id });
        whatsapp = { sent: r.sent, failed: r.failed };
      } catch (e) {
        console.error("Immediate WhatsApp reminder failed", e);
        whatsapp = { sent: 0, failed: 1 };
      }
    }
    return { ok: true, whatsapp, id: row.id, payments: (inserted ?? []).map((p) => ({ amount: Number(p.amount), dueDate: p.due_date })) };
  });

/** Garantie seule, sans paiement sur le site (vente en espèces) : le PDF compte à partir d'aujourd'hui et aucun rappel WhatsApp ne part. */
export const addWarranty = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) =>
    z.object({
      name: z.string().trim().min(1).max(100),
      phone: z.string().trim().min(6).max(20),
      amount: z.number().positive().max(1_000_000),
      months: z.number().int().min(1).max(120),
      imei: z.string().trim().max(30).default(""),
    }).parse(i),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { error } = await context.supabase.from("payment_reminders").insert({
      name: data.name, phone: data.phone, amount: data.amount, note: "Garantie seule",
      due_date: null, warranty_months: data.months, warranty_imei: data.imei || null,
      warranty_only: true, paid_at: new Date().toISOString(), installment: 1, installments: 1, contract_lang: "fr",
    });
    if (error) throw new Error("La garantie n'a pas pu être enregistrée.");
    return { ok: true };
  });

export const deleteReminder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { error } = await context.supabase.from("payment_reminders").delete().eq("id", data.id);
    if (error) throw new Error("Le rappel n'a pas pu être supprimé.");
    return { ok: true };
  });

/** Annule un rappel non payé : plus aucun envoi ni prélèvement ; il reste visible pour le justificatif. */
export const chargeReminderNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { chargeReminderInstallmentNow } = await import("./payments.server");
    const result = await chargeReminderInstallmentNow(data.id);
    return result.ok ? { ok: true as const } : { error: result.reason };
  });

/** Vente en espèces : le client a payé en main propre, le propriétaire valide à la main. Le rappel disparaît alors de la liste. */
export const markReminderPaid = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    // Seuls les rappels en espèces peuvent être validés à la main ; un rappel carte passe par Stripe.
    const { data: updated, error } = await context.supabase.from("payment_reminders")
      .update({ paid_at: new Date().toISOString(), paid_session_id: `cash-manual-${data.id}` })
      .eq("id", data.id).eq("cash", true).is("paid_session_id", null).is("cancelled_at", null)
      .select("id");
    if (error || !updated?.length) throw new Error("Ce rappel ne peut pas être marqué payé.");
    // Confirmation WhatsApp au client : total payé à ce jour, reste et prochaines échéances.
    let whatsapp: boolean | null = null;
    try {
      const { data: r } = await context.supabase.from("payment_reminders").select("id, name, phone, amount, group_id, group_total, sale_total").eq("id", data.id).single();
      if (r?.phone) {
        const q = context.supabase.from("payment_reminders").select("amount, due_date, paid_session_id, cancelled_at").eq("cash", true);
        const { data: rows } = await (r.group_id ? q.eq("group_id", r.group_id) : q.eq("id", r.id));
        const open = (rows ?? []).filter((x) => !x.paid_session_id && !x.cancelled_at).sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
        const rest = open.reduce((s, x) => s + Number(x.amount), 0);
        const total = Number(r.sale_total ?? r.group_total ?? r.amount);
        const { sendCashConfirmation } = await import("./whatsapp.server");
        const res = await sendCashConfirmation(r.phone, r.name, total, Math.max(0, total - rest), open.map((x) => ({ amount: Number(x.amount), dueDate: x.due_date })));
        whatsapp = res.sent;
      }
    } catch (e) { console.error("cash paid confirmation", e); whatsapp = false; }
    return { ok: true, whatsapp };
  });

/** Le client prévu en espèces paie finalement par carte : l'échéance devient un rappel carte seul (lien /pagar). */
export const cashReminderToCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { data: updated, error } = await context.supabase.from("payment_reminders")
      .update({ cash: false, group_id: null, installment: 1, installments: 1, group_total: null })
      .eq("id", data.id).eq("cash", true).is("paid_session_id", null).is("cancelled_at", null)
      .select("id");
    if (error || !updated?.length) throw new Error("Ce rappel ne peut pas passer en paiement par carte.");
    return { ok: true };
  });

/** Le propriétaire corrige le numéro WhatsApp d'un ou plusieurs rappels encore ouverts (jamais les payés ni les annulés). */
export const setReminderPhone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ ids: z.array(z.string().uuid()).min(1).max(100), phone: z.string().trim().min(6).max(25) }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const phone = whatsappDigits(data.phone);
    if (phone.length < 8 || phone.length > 15) throw new Error("Téléphone invalide.");
    const { data: updated, error } = await context.supabase.from("payment_reminders")
      .update({ phone })
      .in("id", data.ids).is("paid_session_id", null).is("cancelled_at", null)
      .select("id");
    if (error || !updated?.length) throw new Error("Le numéro n'a pas pu être enregistré.");
    return { ok: true, updated: updated.length };
  });

export const setReminderAmount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid(), amount: z.number().finite().positive().max(1_000_000).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 0.000001) }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { data: updated, error } = await context.supabase.from("payment_reminders")
      .update({ amount: data.amount }).eq("id", data.id)
      .is("paid_session_id", null).is("cancelled_at", null).is("checkout_started_at", null)
      .eq("warranty_only", false).select("id");
    if (error || !updated?.length) throw new Error("Modification impossible : paiement payé, annulé ou déjà démarré par carte.");
    return { ok: true };
  });

export const cancelReminder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { error } = await context.supabase.from("payment_reminders").update({ cancelled_at: new Date().toISOString() }).eq("id", data.id).is("paid_session_id", null).is("cancelled_at", null);
    if (error) throw new Error("Le rappel n'a pas pu être annulé.");
    return { ok: true };
  });

/** Rappels annulés, avec le lien du justificatif d'annulation. */
export const listCancelledReminders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ id: string; name: string; phone: string; amount: number; cancelledAt: string; token: string }[]> => {
    await assertAdmin(context);
    const { data } = await context.supabase.from("payment_reminders").select("id, name, phone, amount, cancelled_at, cancel_token").not("cancelled_at", "is", null).order("cancelled_at", { ascending: false }).limit(30);
    return (data ?? []).map((r: any) => ({ id: r.id, name: r.name, phone: r.phone ?? "", amount: Number(r.amount), cancelledAt: r.cancelled_at, token: r.cancel_token }));
  });

/** Crée (ou renvoie) le lien de paiement par carte du rappel, au montant exact saisi. */
export const createReminderLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid(), origin: z.string().url() }).parse(i))
  .handler(async ({ data, context }): Promise<{ url: string } | { error: string }> => {
    await assertAdmin(context);
    const { data: row } = await context.supabase.from("payment_reminders").select("id").eq("id", data.id).maybeSingle();
    if (!row) return { error: "Rappel introuvable." };
    // Lien court sur le site ; la page /pagar ouvre le paiement Stripe au montant enregistré.
    return { url: `${new URL(data.origin).origin}/pagar/${row.id}` };
  });

/** Le propriétaire compte l'argent en caisse ; les ventes en espèces conclues ensuite s'y ajoutent. */
export const setCashDrawer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ amount: z.number().min(0).max(1_000_000) }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { error } = await context.supabase.from("expenses").insert({ label: "Argent en caisse", amount: data.amount, spent_on: new Date().toISOString().slice(0, 10), kind: "fond" });
    if (error) throw new Error("Le montant n'a pas pu être enregistré.");
    return { ok: true };
  });

/** Rembourse une partie (ou tout) d'un achat de téléphones pris à crédit. */
export const payDebt = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ purchaseId: z.string().uuid(), amount: z.number().positive().max(1_000_000) }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { data: p } = await context.supabase.from("expenses").select("id, label, amount, kind, on_credit").eq("id", data.purchaseId).maybeSingle();
    if (!p || p.kind !== "achat" || !p.on_credit) throw new Error("Achat à crédit introuvable.");
    const { data: paidRows } = await context.supabase.from("expenses").select("amount").eq("purchase_id", p.id).eq("kind", "remboursement");
    const remaining = Number(p.amount) - (paidRows ?? []).reduce((s: number, r: any) => s + Number(r.amount), 0);
    if (data.amount > Math.round(remaining * 100) / 100) throw new Error("Le montant dépasse ce qui reste à payer.");
    const { error } = await context.supabase.from("expenses").insert({ label: `Remboursement — ${p.label}`, amount: data.amount, spent_on: new Date().toISOString().slice(0, 10), kind: "remboursement", purchase_id: p.id });
    if (error) throw new Error("Le paiement n'a pas pu être enregistré.");
    return { ok: true };
  });

/** Corrige le dernier montant saisi (faute de frappe) sans perdre les mouvements faits depuis. */
export const correctCashDrawer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ amount: z.number().min(0).max(1_000_000) }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { data: last } = await context.supabase.from("expenses").select("id, spent_on, created_at").eq("kind", "fond").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!last) throw new Error("Aucun montant à corriger.");
    const { error } = await context.supabase.from("expenses").insert({ label: "Argent en caisse", amount: data.amount, spent_on: last.spent_on, kind: "fond", created_at: last.created_at });
    if (error) throw new Error("Le montant n'a pas pu être corrigé.");
    await context.supabase.from("expenses").delete().eq("id", last.id);
    return { ok: true };
  });

/** Vente en espèces : envoie automatiquement la confirmation WhatsApp au client. */
export const sendCashConfirmationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ name: z.string().trim().min(1).max(120), phone: z.string().max(30), total: z.number().positive().max(100000), paid: z.number().min(0).max(100000), reminderId: z.string().uuid().optional() }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { sendCashConfirmation } = await import("./whatsapp.server");
    let payments: { amount: number; dueDate: string | null }[] = [];
    if (data.reminderId) {
      const { data: reminder, error } = await context.supabase.from("payment_reminders").select("id, group_id, cash, phone").eq("id", data.reminderId).single();
      if (error || !reminder || !reminder.cash || reminder.phone !== data.phone) throw new Error("Rappel introuvable.");
      const query = context.supabase.from("payment_reminders").select("amount, due_date").eq("cash", true).is("paid_session_id", null).is("cancelled_at", null);
      const { data: rows, error: scheduleError } = await (reminder.group_id ? query.eq("group_id", reminder.group_id) : query.eq("id", reminder.id));
      if (scheduleError) throw scheduleError;
      payments = (rows ?? []).map((p) => ({ amount: Number(p.amount), dueDate: p.due_date }));
    }
    return sendCashConfirmation(data.phone, data.name, data.total, Math.min(data.paid, data.total), payments);
  });
