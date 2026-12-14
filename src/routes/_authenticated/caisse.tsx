import { createFileRoute } from "@tanstack/react-router";
import { cancelSecondPayment, chargeSecondPaymentNow, setOrderPhone, setSecondChargeDate } from "@/lib/orders.functions";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Check, Download, MessageCircle, Pencil, Trash2, X } from "lucide-react";
import { addEmployee, addExpense, addReminder, addWarranty, deleteEmployee, deleteExpense, deleteReminder, cancelReminder, chargeReminderNow, listCancelledReminders, getCashBook, listReminders, listWarranties, markReminderPaid, cashReminderToCard, setWarrantyImei } from "@/lib/cash.functions";
import { setCashDrawer, payDebt, correctCashDrawer, sendCashConfirmationFn, setReminderPhone, setReminderAmount } from "@/lib/cash.functions";
import { canChargeReminder, purchaseDebts, cashInDrawer, availableMonths, employeeTotals, filterBookByMonth, filterReminders, formatDueDate, monthOf, normalizeBook, reminderMessage, remindersSharingPhone, stripeFee, summarizeCash, todayParis, whatsappDigits, type CashBook, type CashEntry, type Reminder } from "@/lib/cash";
import { brl } from "@/lib/products";
import { useText } from "@/lib/content";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { paymentSchedule } from "@/lib/payment-schedule";

export const Route = createFileRoute("/_authenticated/caisse")({
  validateSearch: (search: Record<string, unknown>): { rappels?: string } =>
    typeof search["rappels"] === "string" ? { rappels: search["rappels"] } : {},
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Caisse — Vcampro" },
      { name: "description", content: "Entrées, sorties et gains nets de la boutique Vcampro." },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Caisse — Vcampro" },
      { property: "og:description", content: "Entrées, sorties et gains nets de la boutique." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Caisse,
});

/** Numéro du rappel, modifiable sur place ; propose ensuite la même correction aux autres échéances ouvertes du même numéro. */
function ReminderPhone({ r, reminders, children }: { r: Reminder; reminders: Reminder[]; children: React.ReactNode }) {
  const t = useText();
  const qc = useQueryClient();
  const saveRem = useServerFn(setReminderPhone);
  const saveOrder = useServerFn(setOrderPhone);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [others, setOthers] = useState<{ phone: string; list: Reminder[] } | null>(null);
  const shown = whatsappDigits(r.phone);

  async function save() {
    const digits = whatsappDigits(value);
    if (digits.length < 8 || digits.length > 15) { toast.error(t("cash.reminderPhoneInvalid")); return; }
    if (digits === shown) { setEditing(false); return; }
    const sharing = remindersSharingPhone(reminders, r);
    setBusy(true);
    try {
      if (r.fromOrder) await saveOrder({ data: { id: r.orderId ?? r.id, phone: `+${digits}` } });
      else await saveRem({ data: { ids: [r.id], phone: digits } });
      toast.success(t("cash.reminderPhoneSaved"));
      setEditing(false);
      setOthers(sharing.length > 0 ? { phone: digits, list: sharing } : null);
      await qc.invalidateQueries({ queryKey: ["reminders"] });
    } catch (e) { toast.error(e instanceof Error ? e.message : "Erreur"); }
    setBusy(false);
  }

  async function applyOthers() {
    if (!others) return;
    setBusy(true);
    try {
      const manual = others.list.filter((x) => !x.fromOrder).map((x) => x.id);
      const orders = [...new Set(others.list.filter((x) => x.fromOrder).map((x) => x.orderId ?? x.id))];
      if (manual.length > 0) await saveRem({ data: { ids: manual, phone: others.phone } });
      for (const id of orders) await saveOrder({ data: { id, phone: `+${others.phone}` } });
      toast.success(t("cash.reminderPhoneSaved"));
      setOthers(null);
      await qc.invalidateQueries({ queryKey: ["reminders"] });
    } catch (e) { toast.error(e instanceof Error ? e.message : "Erreur"); }
    setBusy(false);
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {editing ? (
          <>
            <Input autoFocus inputMode="tel" aria-label={`${t("cash.reminderEditPhone")} — ${r.name}`} value={value} onChange={(e) => setValue(e.target.value)} maxLength={20} className="h-9 w-44"
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } }} />
            <Button type="button" size="icon" disabled={busy} onClick={() => void save()} aria-label={t("cash.reminderPhoneSave")} title={t("cash.reminderPhoneSave")}><Check className="h-4 w-4" aria-hidden="true" /></Button>
            <Button type="button" size="icon" variant="outline" disabled={busy} onClick={() => setEditing(false)} aria-label={t("cash.reminderPhoneCancel")} title={t("cash.reminderPhoneCancel")}><X className="h-4 w-4" aria-hidden="true" /></Button>
          </>
        ) : (
          <>
            {shown && <span className="shrink-0">+{shown}</span>}
            {!r.paid && (
              <Button type="button" size="icon" variant="outline" className="shrink-0" onClick={() => { setValue(shown ? `+${shown}` : ""); setEditing(true); }} aria-label={`${t("cash.reminderEditPhone")} — ${r.name}`} title={t("cash.reminderEditPhone")}>
                <Pencil className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </>
        )}
        {children}
      </div>
      {others && (
        <div className="mt-2 rounded-lg border border-primary/50 bg-primary/10 p-2 text-xs">
          <p>{t("cash.reminderPhoneOthers").replace("{n}", String(others.list.length))}</p>
          <p className="mt-1 text-muted-foreground">{others.list.map((x) => `${x.name} — ${brl(x.amount)}${x.dueDate ? ` (${formatDueDate(x.dueDate)})` : ""}`).join(" · ")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={busy} onClick={() => void applyOthers()}>{t("cash.reminderPhoneOthersYes")}</Button>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setOthers(null)}>{t("cash.reminderPhoneOthersNo")}</Button>
          </div>
        </div>
      )}
    </>
  );
}

function ReminderAmount({ r }: { r: Reminder }) {
  const t = useText();
  const qc = useQueryClient();
  const save = useServerFn(setReminderAmount);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const mutation = useMutation({
    mutationFn: (variables: { data: { id: string; amount: number } }) => save(variables),
    onSuccess: async () => {
      setEditing(false);
      toast.success(t("cash.reminderAmountSaved"));
      await qc.invalidateQueries({ queryKey: ["reminders"] });
    },
    onError: () => toast.error(t("cash.reminderAmountBlocked")),
  });
  if (r.paid || r.fromOrder) return null;
  const label = `${t("cash.reminderEditAmount")} — ${r.name}`;
  return <div className="mt-1 flex flex-wrap items-center gap-2">
    {editing ? <>
      <Input autoFocus inputMode="decimal" aria-label={label} value={value} onChange={(e) => setValue(e.target.value)} className="h-9 w-32" />
      <Button type="button" size="sm" disabled={mutation.isPending} onClick={() => {
        const amount = Number(value.trim().replace(",", "."));
        if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000 || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001) { toast.error(t("cash.reminderAmountInvalid")); return; }
        mutation.mutate({ data: { id: r.id, amount } });
      }}>{t("cash.reminderAmountSave")}</Button>
      <Button type="button" size="icon" variant="outline" disabled={mutation.isPending} aria-label={t("cash.reminderPhoneCancel")} onClick={() => setEditing(false)}><X className="h-4 w-4" /></Button>
    </> : <Button type="button" size="sm" variant="outline" aria-label={label} onClick={() => { setValue(String(r.amount)); setEditing(true); }}><Pencil className="h-4 w-4" />{t("cash.reminderEditAmount")}</Button>}
  </div>;
}

const today = () => new Date().toISOString().slice(0, 10);

type WarrantyInfo = { id: string; name: string; phone: string; months: number; token: string; paidAt: string; sent: boolean; imei: string; manual: boolean };

function ReminderSecondDate({ id, dueDate, installment = 2 }: { id: string; dueDate: string | null; installment?: 2 | 3 }) {
  const t = useText();
  const qc = useQueryClient();
  const save = useServerFn(setSecondChargeDate);
  const [date, setDate] = useState(dueDate ?? "");
  const [busy, setBusy] = useState(false);
  async function saveDate() {
    setBusy(true);
    try {
      await save({ data: { id, date, installment } });
      toast.success(t(installment === 3 ? "admin.thirdDate.saved" : "admin.secondDate.saved"));
      await qc.invalidateQueries();
    } catch (e) { toast.error(e instanceof Error ? e.message : t("cash.invalid")); }
    finally { setBusy(false); }
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <label htmlFor={`date-${id}-${installment}`} className="text-xs text-muted-foreground">{t(installment === 3 ? "admin.thirdDate.label" : "admin.secondDate.label")}</label>
      <Input id={`date-${id}-${installment}`} type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-8 w-40" />
      <Button type="button" size="sm" variant="outline" disabled={busy || !date || date === dueDate} onClick={saveDate}>{t("admin.secondDate.save")}</Button>
    </div>
  );
}

function WarrantyItem({ w }: { w: WarrantyInfo }) {
  const t = useText();
  const saveImei = useServerFn(setWarrantyImei);
  const [imei, setImei] = useState(w.imei);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      await saveImei({ data: { id: w.id, imei } });
      toast.success(t("cash.reminderImeiSaved"));
    } catch (e) { toast.error(e instanceof Error ? e.message : "Erreur"); } finally { setBusy(false); }
  }
  return (
    <li className="flex items-center justify-between gap-3 py-2 text-sm">
      <div className="min-w-0">
        <p className="truncate font-medium">{w.name} — {w.months} MOIS{w.sent && <span className="ml-2 rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold text-primary">ENVOYÉE</span>}{w.manual && <span className="ml-2 rounded-full bg-accent px-2 py-0.5 text-xs font-semibold">{t("cash.warrantyOnlyTag")}</span>}</p>
        <p className="truncate text-xs text-muted-foreground">{w.phone ? `+${w.phone} · ` : ""}{fmtDate(w.paidAt)}</p>
        <div className="mt-1 flex items-center gap-1">
          <Input value={imei} onChange={(e) => setImei(e.target.value)} maxLength={30} placeholder={t("cash.reminderImei")} aria-label={t("cash.reminderImei")} className="h-7 w-44 text-xs uppercase" />
          <button type="button" aria-label={t("cash.reminderImeiSaved")} disabled={busy} onClick={save} className="text-muted-foreground hover:text-primary disabled:opacity-50">
            <Check className="h-4 w-4" />
          </button>
        </div>
      </div>
      <Button asChild size="sm" variant="outline">
        <a href={`/garantie/${w.token}`} download={`garantie-${w.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.pdf`}>
          <Download className="h-4 w-4" /> {t("cash.warrantyDownload")}
        </a>
      </Button>
    </li>
  );
}

function Warranties() {
  const t = useText();
  const fetchW = useServerFn(listWarranties);
  const { data = [] } = useQuery({ queryKey: ["warranties"], queryFn: () => fetchW() });
  if (data.length === 0) return null;
  return (
    <div className="mt-6">
      <h3 className="text-sm font-semibold">{t("cash.warrantiesTitle")}</h3>
      <ul className="mt-2 divide-y divide-border">
        {data.map((w) => <WarrantyItem key={w.id} w={w} />)}
      </ul>
    </div>
  );
}

/** Garantie seule, sans paiement sur le site : pour les ventes en espèces. */
function WarrantyOnlyForm() {
  const t = useText();
  const qc = useQueryClient();
  const addWar = useServerFn(addWarranty);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState("");
  const [months, setMonths] = useState(1);
  const [imei, setImei] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    const value = Number(amount.replace(",", "."));
    const digits = whatsappDigits(phone);
    if (!name.trim() || !(value > 0) || digits.length < 8) { toast.error(t("cash.invalid")); return; }
    setBusy(true);
    try {
      await addWar({ data: { name, phone: digits, amount: value, months, imei } });
      toast.success(t("cash.warrantyOnlySaved"));
      setName(""); setPhone(""); setAmount(""); setMonths(1); setImei("");
      await qc.invalidateQueries({ queryKey: ["warranties"] });
    } catch (e) { toast.error(e instanceof Error ? e.message : t("cash.invalid")); }
    finally { setBusy(false); }
  }
  return (
    <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_120px_130px_1fr_auto]">
      <Input placeholder={t("cash.reminderName")} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
      <Input placeholder={t("cash.reminderPhone")} inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} />
      <Input placeholder={t("cash.amountPlaceholder")} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      <select aria-label={t("cash.reminderWarranty")} value={months} onChange={(e) => setMonths(Number(e.target.value))} className="h-9 rounded-md border bg-background px-2 text-sm">
        {[1, 2, 3, 4, 6, 12].map((n) => <option key={n} value={n}>{n} MOIS</option>)}
      </select>
      <Input placeholder={t("cash.reminderImei")} value={imei} onChange={(e) => setImei(e.target.value)} maxLength={30} className="uppercase" />
      <Button type="button" variant="outline" disabled={busy} onClick={submit}>{t("cash.warrantyOnlyAdd")}</Button>
    </div>
  );
}
const fmtDate = (d: string) => new Date(d).toLocaleDateString("fr-FR");

type Kind = "entree" | "lien" | "sortie" | "achat" | "salaire";

const KINDS: { value: Kind; key: string }[] = [
  { value: "entree", key: "cash.kind.in" },
  { value: "lien", key: "cash.kind.link" },
  { value: "sortie", key: "cash.kind.out" },
  { value: "achat", key: "cash.kind.purchase" },
  { value: "salaire", key: "cash.kind.employee" },
];

function Caisse() {
  const t = useText();
  const qc = useQueryClient();
  const add = useServerFn(addExpense);
  const del = useServerFn(deleteExpense);
  const [kind, setKind] = useState<Kind>("entree");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const [month, setMonth] = useState<string | null>(null);
  const addEmp = useServerFn(addEmployee);
  const delEmp = useServerFn(deleteEmployee);
  const [empName, setEmpName] = useState("");
  const [empId, setEmpId] = useState("");
  const addRem = useServerFn(addReminder);
  const delRem = useServerFn(deleteReminder);
  const cancelSecondFn = useServerFn(cancelSecondPayment);
  const cancelRemFn = useServerFn(cancelReminder);
  const chargeNowFn = useServerFn(chargeSecondPaymentNow);
  const chargeReminderFn = useServerFn(chargeReminderNow);
  const markPaidFn = useServerFn(markReminderPaid);
  const [paidArmed, setPaidArmed] = useState<string | null>(null);
  const [cardArmed, setCardArmed] = useState<string | null>(null);
  const toCardFn = useServerFn(cashReminderToCard);
  const [chargingId, setChargingId] = useState<string | null>(null);
  async function chargeNow(id: string, fromOrder = true, installment?: 2 | 3) {
    if (chargingId) return;
    if (!window.confirm(t("admin.installmentCharge.confirm"))) return;
    setChargingId(id);
    try {
      const r = await (fromOrder ? chargeNowFn({ data: { id, ...(installment ? { installment } : {}) } }) : chargeReminderFn({ data: { id } }));
      if ("error" in r) throw new Error(r.error);
      toast.success(t("admin.installmentCharge.saved"));
    } catch (e) { toast.error(e instanceof Error ? e.message : "Erreur"); }
    await qc.invalidateQueries();
    setChargingId(null);
  }
  async function cancelSecond(id: string, threeTimes = false) {
    if (!window.confirm(t(threeTimes ? "admin.cancelBalance.confirm" : "admin.cancelSecond.confirm"))) return;
    try { await cancelSecondFn({ data: { id } }); toast.success(t(threeTimes ? "admin.cancelBalance.saved" : "admin.cancelSecond.saved")); await qc.invalidateQueries({ queryKey: ["reminders"] }); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Erreur"); }
  }
  // Rappel manuel en échec : l'annuler = le retirer, plus aucun prélèvement automatique.
  async function cancelManual(id: string) {
    if (!window.confirm(t("admin.cancelSecond.confirm"))) return;
    try { await cancelRemFn({ data: { id } }); toast.success(t("admin.cancelSecond.saved")); await qc.invalidateQueries({ queryKey: ["reminders"] }); await qc.invalidateQueries({ queryKey: ["cancelled-reminders"] }); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Erreur"); }
  }
  const [remName, setRemName] = useState("");
  const [remPhone, setRemPhone] = useState("");
  const [remAmount, setRemAmount] = useState("");
  const [remNote, setRemNote] = useState("");
  const { rappels } = Route.useSearch();
  const navigate = Route.useNavigate();
  const remFilter = rappels === "today" || rappels === "overdue" ? rappels : "all";
  const setRemFilter = (value: string) => navigate({ search: (prev) => ({ ...prev, rappels: value }), replace: true, resetScroll: false });
  const [remDate, setRemDate] = useState(today());
  const [remTimes, setRemTimes] = useState(1);
  const [remLang, setRemLang] = useState<"fr" | "pt">("fr");
  const [remWarranty, setRemWarranty] = useState(0);
  const [remImei, setRemImei] = useState("");
  const [remMethod, setRemMethod] = useState<"card" | "cash">("card");
  const [remPaid, setRemPaid] = useState("");
  const [cashDates, setCashDates] = useState<string[]>([]);
  const [cashWa, setCashWa] = useState<string | null>(null);
  const addCashWarranty = useServerFn(addWarranty);
  const sendCashConf = useServerFn(sendCashConfirmationFn);
  const saveDrawer = useServerFn(setCashDrawer);
  const [drawerInput, setDrawerInput] = useState("");
  const fixDrawer = useServerFn(correctCashDrawer);
  const [fixing, setFixing] = useState(false);
  const [onCredit, setOnCredit] = useState(false);
  const pay = useServerFn(payDebt);
  const [payInputs, setPayInputs] = useState<Record<string, string>>({});

  const { data, error, isPending } = useQuery({ queryKey: ["cash-book"], queryFn: () => getCashBook(), retry: false });
  const { data: reminders = [] } = useQuery({ queryKey: ["reminders"], queryFn: () => listReminders(), retry: false });

  if (error)
    return <p className="mx-auto max-w-md px-4 py-24 text-center text-muted-foreground">{t("admin.denied")}</p>;
  if (isPending)
    return <p className="mx-auto max-w-md px-4 py-24 text-center text-muted-foreground">{t("admin.loading")}</p>;

  const current = monthOf(new Date().toISOString());
  const full = normalizeBook(data);
  const months = availableMonths(full, current);
  const selected = month ?? current;
  const book = filterBookByMonth(full, selected);
  const s = summarizeCash(book);
  const staff = full.staff ?? [];
  const empTotals = employeeTotals(book.employees);
  const debts = purchaseDebts(full.purchases, full.repayments ?? []);
  const num = (v: string) => Number(v.replace(",", "."));

  async function submitEmployee(ev: React.FormEvent) {
    ev.preventDefault();
    if (!empName.trim()) { toast.error(t("cash.invalid")); return; }
    try {
      await addEmp({ data: { name: empName, unit_price: 0 } });
      setEmpName("");
      await qc.invalidateQueries({ queryKey: ["cash-book"] });
    } catch (e) { toast.error(e instanceof Error ? e.message : t("cash.invalid")); }
  }

  async function submitDrawer(ev: React.FormEvent) {
    ev.preventDefault();
    const value = num(drawerInput);
    if (drawerInput.trim() === "" || !(value >= 0)) { toast.error(t("cash.invalid")); return; }
    try {
      if (fixing) await fixDrawer({ data: { amount: value } });
      else await saveDrawer({ data: { amount: value } });
      setDrawerInput(""); setFixing(false);
      await qc.invalidateQueries({ queryKey: ["cash-book"] });
    } catch (e) { toast.error(e instanceof Error ? e.message : t("cash.invalid")); }
  }

  async function submitPay(id: string) {
    const value = num(payInputs[id] ?? "");
    if (!(value > 0)) { toast.error(t("cash.invalid")); return; }
    try {
      await pay({ data: { purchaseId: id, amount: value } });
      setPayInputs((p) => ({ ...p, [id]: "" }));
      await qc.invalidateQueries({ queryKey: ["cash-book"] });
    } catch (e) { toast.error(e instanceof Error ? e.message : t("cash.invalid")); }
  }

  async function removeEmployee(id: string) {
    if (!confirm(t("cash.confirmDelete"))) return;
    try { await delEmp({ data: { id } }); await qc.invalidateQueries({ queryKey: ["cash-book"] }); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Erreur"); }
  }

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (kind === "salaire") {
      const value = num(amount);
      if (!empId || !(value > 0)) { toast.error(t("cash.invalid")); return; }
      setBusy(true);
      try {
        await add({ data: { label: "salaire", amount: value, spent_on: date, kind, employee_id: empId } });
        setAmount(""); setDate(today());
        await qc.invalidateQueries({ queryKey: ["cash-book"] });
      } catch (e) { toast.error(e instanceof Error ? e.message : t("cash.invalid")); }
      finally { setBusy(false); }
      return;
    }
    const value = Number(amount.replace(",", "."));
    if (!label.trim() || !(value > 0)) {
      toast.error(t("cash.invalid"));
      return;
    }
    setBusy(true);
    try {
      await add({ data: { label, amount: value, spent_on: date, kind, on_credit: kind === "achat" || kind === "entree" ? onCredit : undefined } });
      setLabel(""); setOnCredit(false); setAmount(""); setDate(today());
      await qc.invalidateQueries({ queryKey: ["cash-book"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("cash.invalid"));
    } finally { setBusy(false); }
  }

  async function remove(id: string) {
    if (!confirm(t("cash.confirmDelete"))) return;
    try { await del({ data: { id } }); await qc.invalidateQueries({ queryKey: ["cash-book"] }); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Erreur"); }
  }

  async function submitReminder(ev: React.FormEvent) {
    ev.preventDefault();
    const value = num(remAmount);
    const digits = whatsappDigits(remPhone);
    if (remMethod === "cash") {
      const paid = num(remPaid);
      if (!remName.trim() || !(value > 0) || paid < 0 || paid > value || digits.length < 8) { toast.error(t("cash.invalid")); return; }
      try {
        if (remWarranty > 0) {
          await addCashWarranty({ data: { name: remName, phone: digits, amount: paid, months: remWarranty, imei: remImei } });
          await qc.invalidateQueries({ queryKey: ["warranties"] });
        }
        const f = (n: number) => n.toFixed(2).replace(".", ",").replace(",00", "");
        const rest = Math.round((value - paid) * 100) / 100;
        let savedReminder: { id: string; payments: { amount: number; dueDate: string | null }[] } | null = null;
        if (rest > 0 && remTimes > 0) {
          // Le reste devient des rappels par carte, une échéance par semaine à partir de dans 7 jours.
          const first = new Date(`${today()}T12:00:00Z`); first.setUTCDate(first.getUTCDate() + 7);
          const dates = Array.from({ length: remTimes }, (_, i) => { const d = new Date(first.getTime() + i * 7 * 86_400_000); return cashDates[i] || d.toISOString().slice(0, 10); });
          savedReminder = await addRem({ data: { name: remName, phone: digits, amount: rest, note: t("cash.remRestNote"), dueDate: dates[0] ?? null, installments: remTimes, contractLang: remLang, warrantyMonths: null, imei: "", cash: true, dueDates: dates, saleTotal: value } });
          await qc.invalidateQueries({ queryKey: ["reminders"] });
        }
        const msg = t("cash.remCashMessage").replaceAll("{nom}", remName.trim()).replaceAll("{montant}", f(value)).replaceAll("{paye}", f(paid))
          .replaceAll("{reste}", rest > 0 ? t("cash.remCashRest").replaceAll("{reste}", f(rest)) : "");
        const schedule = paymentSchedule(savedReminder?.payments ?? []);
        setCashWa(`https://wa.me/${digits}?text=${encodeURIComponent(`${msg}${schedule ? `\n${schedule}` : ""}`)}`);
        const wa = await sendCashConf({ data: { name: remName, phone: digits, total: value, paid, ...(savedReminder ? { reminderId: savedReminder.id } : {}) } }).catch(() => ({ sent: false }));
        if (wa.sent) toast.success(t("cash.reminderWaSent")); else toast.error(t("cash.reminderWaFailed"));
        setCashDates([]);
        setRemName(""); setRemPhone(""); setRemAmount(""); setRemPaid(""); setRemNote(""); setRemWarranty(0); setRemImei(""); setRemTimes(1);
      } catch (e) { toast.error(e instanceof Error ? e.message : t("cash.invalid")); }
      return;
    }
    if (!remName.trim() || !(value > 0) || digits.length < 8 || !remDate) { toast.error(t("cash.invalid")); return; }
    try {
      const res = await addRem({ data: { name: remName, phone: digits, amount: value, note: remNote, dueDate: remDate, installments: remTimes, contractLang: remLang, warrantyMonths: remWarranty > 0 ? remWarranty : null, imei: remWarranty > 0 ? remImei : "" } });
      if (res.whatsapp?.sent) toast.success(t("cash.reminderWaSent"));
      else if (res.whatsapp?.failed) toast.error(t("cash.reminderWaFailed"));
      setRemName(""); setRemPhone(""); setRemAmount(""); setRemNote(""); setRemDate(today()); setRemTimes(1); setRemWarranty(0); setRemImei("");
      await qc.invalidateQueries({ queryKey: ["reminders"] });
    } catch (e) { toast.error(e instanceof Error ? e.message : t("cash.invalid")); }
  }

  async function removeReminder(id: string) {
    if (!confirm(t("cash.confirmDelete"))) return;
    try { await delRem({ data: { id } }); await qc.invalidateQueries({ queryKey: ["reminders"] }); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Erreur"); }
  }

  async function cashToCard(r: { id: string; name: string; phone: string; amount: number; dueDate: string | null; paymentLink: string | null }) {
    if (cardArmed !== r.id) { setCardArmed(r.id); toast(t("cash.reminderToCardConfirm")); return; }
    setCardArmed(null);
    const win = window.open("", "_blank");
    try {
      await toCardFn({ data: { id: r.id } });
      const link = `${window.location.origin}/pagar/${r.id}`;
      const url = `https://wa.me/${whatsappDigits(r.phone)}?text=${encodeURIComponent(reminderMessage(t("cash.reminderMessage"), r, link))}`;
      if (win) win.location.href = url; else window.open(url, "_blank", "noopener");
      await qc.invalidateQueries({ queryKey: ["reminders"] });
    } catch (e) { win?.close(); toast.error(e instanceof Error ? e.message : "Erreur"); }
  }

  async function markPaid(id: string) {
    // Confirmation dans la page (2e clic) : les fenêtres confirm() sont bloquées sur certains téléphones.
    if (paidArmed !== id) { setPaidArmed(id); toast(t("cash.reminderPaidConfirm")); return; }
    setPaidArmed(null);
    try {
      const res = await markPaidFn({ data: { id } });
      toast.success(t("cash.reminderPaidDone"));
      if (res.whatsapp === true) toast.success(t("cash.reminderWaSent")); else if (res.whatsapp === false) toast.error(t("cash.reminderWaFailed"));
      await qc.invalidateQueries({ queryKey: ["reminders"] });
    } catch (e) { toast.error(e instanceof Error ? e.message : "Erreur"); }
  }

  function sendWhatsApp(r: { id: string; name: string; phone: string; amount: number; dueDate: string | null; paymentLink: string | null }) {
    // Toujours le lien court du site (/pagar/...) : jamais l'ancien lien Stripe enregistré.
    const link = `${window.location.origin}/pagar/${r.id}`;
    const msg = reminderMessage(t("cash.reminderMessage"), r, link);
    const url = `https://wa.me/${whatsappDigits(r.phone)}?text=${encodeURIComponent(msg)}`;
    window.open(url, "_blank", "noopener");
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-12">
      <h1 className="text-3xl font-bold">{t("cash.title")}</h1>
      <p className="mt-2 text-muted-foreground">{t("cash.intro")}</p>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <label className="text-sm font-medium" htmlFor="cash-month">{t("cash.month")}</label>
        <select
          id="cash-month"
          value={selected}
          onChange={(e) => setMonth(e.target.value)}
          className="h-10 rounded-md border border-input bg-background px-3 text-sm capitalize"
        >
          {months.map((m) => (
            <option key={m} value={m}>{monthLabel(m)}{m === current ? ` (${t("cash.currentMonth")})` : ""}</option>
          ))}
        </select>
        <Button type="button" variant="outline" onClick={() => exportPdf(book, selected, t)}>
          <Download className="h-4 w-4" /> {t("cash.pdf")}
        </Button>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={t("cash.inCard")} value={brl(s.cardIn)} />
        <Stat label={t("cash.out")} value={brl(s.outTotal)} />
        <Stat label={t("cash.purchases")} value={brl(s.purchaseTotal)} />
        <Stat label={t("cash.net")} value={brl(s.net)} strong />
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-card p-4">
        <span className="text-sm font-semibold">{t("cash.linkTotal")} ({book.entries.filter((e) => e.link).length})</span>
        <span className="text-lg font-bold">{brl(book.entries.filter((e) => e.link).reduce((sum, e) => sum + e.amount, 0))}</span>
      </div>

      <form onSubmit={submit} className="mt-8 rounded-2xl border bg-card p-5">
        <fieldset className="border-0 p-0">
          <legend className="text-sm font-medium">{t("cash.kindLabel")}</legend>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {KINDS.map((k) => (
              <label
                key={k.value}
                className={`relative flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring ${
                  kind === k.value ? "border-primary bg-primary/10" : "border-input hover:border-primary/50"
                }`}
              >
                <input
                  type="radio"
                  name="cash-kind"
                  value={k.value}
                  checked={kind === k.value}
                  onChange={() => setKind(k.value)}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
                <span
                  aria-hidden
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                    kind === k.value ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background"
                  }`}
                >
                  {kind === k.value && <Check className="h-3.5 w-3.5" />}
                </span>
                <span className="font-medium">{t(k.key)}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {kind === "salaire" ? (
          staff.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">{t("cash.staffEmpty")}</p>
          ) : (
            <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_140px_160px_auto]">
              <select
                aria-label={t("cash.staffPick")}
                value={empId}
                onChange={(e) => setEmpId(e.target.value)}
                className="h-10 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">{t("cash.staffPick")}</option>
                {staff.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
              <Input placeholder={t("cash.amountPlaceholder")} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              <Button type="submit" disabled={busy}>
                {t("cash.add")}
              </Button>
            </div>
          )
        ) : (
          <>
          {kind === "achat" && (
            <div className="mt-4 flex flex-wrap gap-2" role="radiogroup">
              {[{ v: false, k: "cash.payNow" }, { v: true, k: "cash.payLater" }].map((o) => (
                <Button key={o.k} type="button" role="radio" aria-checked={onCredit === o.v} variant={onCredit === o.v ? "default" : "outline"} onClick={() => setOnCredit(o.v)}>
                  {onCredit === o.v && <Check className="h-4 w-4" />} {t(o.k)}
                </Button>
              ))}
            </div>
          )}
          <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_140px_160px_auto]">
            <Input placeholder={t("cash.labelPlaceholder")} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={200} />
            <Input placeholder={t("cash.amountPlaceholder")} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            <Button type="submit" disabled={busy}>{t("cash.add")}</Button>
          </div>
          </>
        )}
      </form>

      {debts.length > 0 && (
        <div className="mt-6 rounded-2xl border border-destructive/40 bg-destructive/5 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-semibold">{t("cash.debtsTitle")}</h2>
            <p className="text-sm">{t("cash.debtsTotal")} : <span className="text-lg font-bold text-destructive">−{brl(debts.reduce((x, d) => x + d.remaining, 0))}</span></p>
          </div>
          <ul className="mt-3 divide-y divide-border">
            {debts.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div>
                  <p className="font-medium">{d.label}</p>
                  <p className="text-xs text-muted-foreground">{fmtDate(d.date)} · {brl(d.amount)} · {t("cash.debtPaid")} {brl(d.paid)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-destructive">−{brl(d.remaining)}</span>
                  <Input inputMode="decimal" placeholder="0,00" className="w-24" aria-label={t("cash.debtPay")} value={payInputs[d.id] ?? ""} onChange={(e) => setPayInputs((p) => ({ ...p, [d.id]: e.target.value }))} />
                  <Button type="button" size="sm" onClick={() => submitPay(d.id)}>{t("cash.debtPay")}</Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <form onSubmit={submitEmployee} className="mt-6 rounded-2xl border bg-card p-5">
        <h2 className="font-semibold">{t("cash.staffTitle")}</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto]">
          <Input placeholder={t("cash.staffName")} value={empName} onChange={(e) => setEmpName(e.target.value)} maxLength={100} />
          <Button type="submit" variant="outline">{t("cash.staffAdd")}</Button>
        </div>
        {staff.length > 0 && (
          <ul className="mt-3 divide-y divide-border">
            {staff.map((x) => {
              const paid = empTotals.find((e) => e.name === x.name)?.total ?? 0;
              return (
                <li key={x.id} className="flex items-center justify-between py-2 text-sm">
                  <span className="font-medium">{x.name}</span>
                  <div className="flex items-center gap-3">
                    <span className="font-medium">{brl(paid)}</span>
                    <Button type="button" size="sm" variant="outline" onClick={() => exportPayslip(full.employees.filter((r) => r.label === x.name), x.name, t)}>
                      <Download className="h-4 w-4" /> {t("cash.payslip")}
                    </Button>
                    <button type="button" aria-label="Supprimer" onClick={() => removeEmployee(x.id)} className="text-muted-foreground hover:text-destructive">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </form>

      <form onSubmit={submitReminder} className="mt-6 rounded-2xl border bg-card p-5">
        <h2 className="font-semibold">{t("cash.remindersTitle")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("cash.remindersIntro")}</p>
        <div className="mt-3 flex items-center justify-between rounded-xl border border-primary/40 bg-primary/10 px-4 py-3">
          <span className="text-sm font-semibold">{t("cash.remindersOpenTotal")} ({reminders.filter((r) => !r.paid).length})</span>
          <span className="text-lg font-bold text-primary">{brl(reminders.filter((r) => !r.paid).reduce((s, r) => s + Number(r.amount || 0), 0))}</span>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_140px_160px_90px_auto]">
          <Input placeholder={t("cash.reminderName")} value={remName} onChange={(e) => setRemName(e.target.value)} maxLength={100} />
          <Input placeholder={t("cash.reminderPhone")} inputMode="tel" value={remPhone} onChange={(e) => setRemPhone(e.target.value)} maxLength={20} />
          <Input placeholder={t("cash.amountPlaceholder")} inputMode="decimal" value={remAmount} onChange={(e) => setRemAmount(e.target.value)} />
          <select aria-label={t("cash.remMethodCard")} value={remMethod} onChange={(e) => { setRemMethod(e.target.value === "cash" ? "cash" : "card"); setCashWa(null); }} className="h-9 rounded-md border bg-background px-2 text-sm">
            <option value="card">{t("cash.remMethodCard")}</option>
            <option value="cash">{t("cash.remMethodCash")}</option>
          </select>
          {remMethod === "cash" && (
            <Input placeholder={t("cash.remPaid")} inputMode="decimal" value={remPaid} onChange={(e) => setRemPaid(e.target.value)} />
          )}
          {remMethod === "cash" && num(remAmount) > num(remPaid) && (
            <select aria-label={t("cash.remRestTimes")} value={remTimes} onChange={(e) => setRemTimes(Number(e.target.value))} className="h-9 rounded-md border bg-background px-2 text-sm">
              <option value={0}>{t("cash.remRestNone")}</option>
              {[1, 2, 3].map((n) => <option key={n} value={n}>{t("cash.remRestTimes")} : {n}×</option>)}
            </select>
          )}
          {remMethod === "cash" && num(remAmount) > num(remPaid) && Array.from({ length: remTimes }, (_, i) => (
            <label key={i} className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t("cash.remDueN").replaceAll("{n}", String(i + 1))}
              <Input type="date" value={cashDates[i] ?? ""} onChange={(e) => setCashDates((d) => { const n = [...d]; n[i] = e.target.value; return n; })} />
            </label>
          ))}
          {remMethod === "card" && <>
          <Input type="date" aria-label={t("cash.reminderDate")} value={remDate} onChange={(e) => setRemDate(e.target.value)} />
          <select aria-label={t("cash.reminderTimes")} value={remTimes} onChange={(e) => setRemTimes(Number(e.target.value))} className="h-9 rounded-md border bg-background px-2 text-sm">
            {[1, 2, 3].map((n) => <option key={n} value={n}>{n}× {t("cash.reminderTimes")}</option>)}
          </select>
          {remTimes > 1 && (
            <select aria-label={t("cash.reminderLang")} value={remLang} onChange={(e) => setRemLang(e.target.value === "pt" ? "pt" : "fr")} className="h-9 rounded-md border bg-background px-2 text-sm">
              <option value="fr">{t("cash.reminderLang")} : FRANÇAIS</option>
              <option value="pt">{t("cash.reminderLang")} : PORTUGUÊS</option>
            </select>
          )}
          </>}
          <select aria-label={t("cash.reminderWarranty")} value={remWarranty} onChange={(e) => setRemWarranty(Number(e.target.value))} className="h-9 rounded-md border bg-background px-2 text-sm">
            <option value={0}>{t("cash.reminderWarranty")} : {t("cash.reminderWarrantyNone")}</option>
            {[1, 2, 3, 4, 6, 12].map((n) => <option key={n} value={n}>{t("cash.reminderWarranty")} : {n} MOIS</option>)}
          </select>
          {remWarranty > 0 && (
            <Input placeholder={t("cash.reminderImei")} value={remImei} onChange={(e) => setRemImei(e.target.value)} maxLength={30} className="uppercase" />
          )}
          <Button type="submit" variant="outline">{t("cash.reminderAdd")}</Button>
        </div>
        {cashWa && (
          <Button asChild className="mt-3 w-full"><a href={cashWa} target="_blank" rel="noreferrer" onClick={() => setTimeout(() => setCashWa(null), 500)}><MessageCircle className="h-4 w-4" /> {t("cash.remCashSend")}</a></Button>
        )}
        <Input className="mt-3" placeholder={t("cash.reminderNote")} value={remNote} onChange={(e) => setRemNote(e.target.value)} maxLength={300} />
        {reminders.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" size="sm" variant={remFilter === "all" ? "default" : "outline"} onClick={() => setRemFilter("all")}>{t("cash.remFilterAll")}</Button>
            <Button type="button" size="sm" variant={remFilter === "today" ? "default" : "outline"} onClick={() => setRemFilter("today")}>{t("cash.remFilterToday")}</Button>
            <Button type="button" size="sm" variant={remFilter === "overdue" ? "default" : "outline"} onClick={() => setRemFilter("overdue")}>{t("cash.remFilterOverdue")}</Button>
          </div>
        )}
        {reminders.length > 0 && (
          <ul className="mt-3 divide-y divide-border">
            {filterReminders(reminders, remFilter).map((r) => (
              <li key={r.id} className={`flex flex-wrap items-center justify-between gap-3 py-2 text-sm ${r.failed ? "rounded-lg border border-destructive bg-destructive/15 px-2" : ""}`}>
                <div className="min-w-0">
                  <p className="truncate font-medium">
                    {r.name} — {brl(r.amount)}
                    {r.paid && <span className="ml-2 rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold text-primary">PAYÉ</span>}
                    {r.fromOrder && <span className="ml-2 rounded-full bg-accent px-2 py-0.5 text-xs font-semibold">VENTE DU SITE</span>}
                    {r.cash && <span className="ml-2 rounded-full bg-success/20 px-2 py-0.5 text-xs font-semibold text-success">{t("cash.reminderCashBadge")}</span>}
                    {r.failed && <span className="ml-2 rounded-full bg-destructive px-2 py-0.5 text-xs font-semibold text-destructive-foreground">ÉCHEC</span>}
                  </p>
                  <ReminderAmount r={r} />
                  <ReminderPhone r={r} reminders={reminders}>
                    {whatsappDigits(r.phone) && (
                      <Button asChild type="button" size="icon" variant="outline" className="shrink-0 text-primary">
                        <a href={`https://wa.me/${whatsappDigits(r.phone)}`} target="_blank" rel="noopener noreferrer" aria-label={`${t("cash.reminderOpenChat")} — ${r.name}`} title={t("cash.reminderOpenChat")}>
                          <MessageCircle className="h-4 w-4" aria-hidden="true" />
                        </a>
                      </Button>
                    )}
                    <p className="min-w-0 truncate">{r.dueDate ? `${t("cash.reminderDate")} : ${formatDueDate(r.dueDate)}` : ""}{r.note ? ` · ${r.note}` : ""}</p>
                  </ReminderPhone>
                  {r.fromOrder && !r.paid && <ReminderSecondDate key={`${r.id}-${r.dueDate}`} id={r.orderId ?? r.id} dueDate={r.dueDate} installment={r.installment ?? 2} />}
                </div>
                {canChargeReminder(r) && (
                  <Button type="button" size="sm" className="bg-brand h-auto min-h-9 max-w-full whitespace-normal" disabled={chargingId !== null} onClick={() => chargeNow(r.orderId ?? r.id, Boolean(r.fromOrder), r.installment)}>{t("admin.chargeNow.button")}</Button>
                )}
                {r.failed && (
                  <Button type="button" size="sm" variant="destructive" onClick={() => (r.fromOrder ? cancelSecond(r.orderId ?? r.id, r.threeTimes) : cancelManual(r.id))}>{t(r.threeTimes ? "admin.cancelBalance.button" : "admin.cancelSecond.button")}</Button>
                )}
                {!r.fromOrder && (
                <div className="flex max-w-full flex-wrap items-center gap-2">
                  {r.cash && !r.paid && (
                    <Button type="button" size="sm" className="bg-success text-background hover:bg-success/85" onClick={() => markPaid(r.id)}>{paidArmed === r.id ? `${t("cash.reminderPaidCash")} ✓ ?` : t("cash.reminderPaidCash")}</Button>
                  )}
                  {r.cash && !r.paid && (
                    <Button type="button" size="sm" variant="outline" onClick={() => cashToCard(r)}>{cardArmed === r.id ? `${t("cash.reminderToCard")} ✓ ?` : t("cash.reminderToCard")}</Button>
                  )}
                  {!r.failed && (
                    <Button type="button" size="sm" variant="destructive" onClick={() => cancelManual(r.id)}>ANNULER</Button>
                  )}
                  {!r.cash && (
                  <Button type="button" size="sm" variant="outline" onClick={() => sendWhatsApp(r)}>
                    <MessageCircle className="h-4 w-4" /> {t("cash.reminderSend")}
                  </Button>
                  )}
                  <button type="button" aria-label="Supprimer" onClick={() => removeReminder(r.id)} className="text-muted-foreground hover:text-destructive">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <CancelledReminders />
      </form>

      <div className="mt-6 rounded-2xl border bg-card p-5">
        <h2 className="font-semibold">{t("cash.warrantyOnlyTitle")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("cash.warrantyOnlyIntro")}</p>
        <WarrantyOnlyForm />
        <Warranties />
      </div>


      <div className="mt-8 grid gap-6 md:grid-cols-2">
        <EntriesList title={t("cash.in")} empty={t("cash.emptyIn")} rows={book.entries} onDelete={remove} />
        <List title={t("cash.out")} empty={t("cash.emptyOut")} rows={book.expenses} sign="−" onDelete={remove} />
        <List title={t("cash.purchases")} empty={t("cash.emptyPurchases")} rows={book.purchases} sign="−" onDelete={remove} />
        <List title={t("cash.employees")} empty={t("cash.emptyEmployees")} rows={book.employees} sign="−" onDelete={remove} />
      </div>
    </div>
  );
}

function CancelledReminders() {
  const fetchC = useServerFn(listCancelledReminders);
  const { data = [] } = useQuery({ queryKey: ["cancelled-reminders"], queryFn: () => fetchC(), retry: false });
  if (!data.length) return null;
  return (
    <div className="mt-5">
      <h3 className="text-sm font-semibold">RAPPELS ANNULÉS</h3>
      <ul className="mt-2 divide-y divide-border">
        {data.map((r) => {
          const url = `https://vcampro.shop/annulation/${r.token}`;
          const msg = `Bonjour ${r.name}, votre paiement de ${r.amount.toFixed(2).replace(".", ",")} € a été annulé : aucun prélèvement ne sera effectué. Votre justificatif d'annulation : ${url}`;
          return (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
              <span className="font-medium">{r.name} — {r.amount.toFixed(2).replace(".", ",")} € <span className="ml-2 rounded-full bg-destructive px-2 py-0.5 text-xs font-semibold text-destructive-foreground">ANNULÉ</span></span>
              <div className="flex gap-2">
                <Button asChild size="sm" variant="outline"><a href={url} target="_blank" rel="noreferrer">PDF</a></Button>
                {r.phone && (
                  <Button asChild size="sm" variant="outline"><a href={`https://wa.me/${whatsappDigits(r.phone)}?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer"><MessageCircle className="h-4 w-4" /> WHATSAPP</a></Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function monthLabel(m: string) {
  return new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
}

const eur = (n: number) => n.toFixed(2).replace(".", ",") + " EUR";

async function loadLogoDataUrl(): Promise<{ data: string; width: number; height: number } | null> {
  try {
    const mod = await import("@/assets/vcampro-logo.png");
    const res = await fetch(mod.default);
    const blob = await res.blob();
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = data;
    });
    return { data, width: img.naturalWidth, height: img.naturalHeight };
  } catch {
    return null;
  }
}

async function exportPdf(book: CashBook, month: string, t: (k: string) => string) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF();
  const s = summarizeCash(book);
  const logo = await loadLogoDataUrl();
  let y = 20;
  // Cabeçalho personalizado com a logo
  if (logo) {
    const h = 22;
    const w = (logo.width / logo.height) * h;
    doc.addImage(logo.data, "PNG", (210 - w) / 2, y, w, h);
    y += h + 6;
  }
  doc.setDrawColor(168, 85, 247);
  doc.setLineWidth(0.8);
  doc.line(14, y, 196, y);
  y += 8;
  const line = (txt: string, size = 10, bold = false) => {
    if (y > 280) { doc.addPage(); y = 20; }
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.text(txt, 14, y);
    y += size * 0.55;
  };
  const row = (r: CashEntry, sign: string) => {
    if (y > 280) { doc.addPage(); y = 20; }
    doc.setFont("helvetica", "normal"); doc.setFontSize(10);
    doc.text(fmtDate(r.date), 14, y);
    doc.text((r.units != null && r.unitPrice != null ? `${r.label} (${r.units} x ${eur(r.unitPrice)})` : r.label).slice(0, 70), 40, y);
    doc.text(`${sign} ${eur(r.amount)}`, 196, y, { align: "right" });
    y += 6;
  };
  line(`Vcampro — ${t("cash.title")}`, 18, true); y += 2;
  line(monthLabel(month), 13); y += 4;
  line(`${t("cash.inCard")} : ${eur(s.cardIn)}`, 11);
  line(`${t("cash.out")} : ${eur(s.outTotal)}`, 11);
  line(`${t("cash.purchases")} : ${eur(s.purchaseTotal)}`, 11);
  for (const e of employeeTotals(book.employees)) line(`${e.name} : ${eur(e.total)}`, 11);
  line(`${t("cash.net")} : ${eur(s.net)}`, 12, true); y += 4;
  const section = (title: string, rows: CashEntry[], sign: string, empty: string) => {
    line(title, 12, true); y += 1;
    if (rows.length === 0) line(empty);
    rows.forEach((r) => row(r, sign));
    y += 4;
  };
  section(t("cash.in"), book.entries, "+", t("cash.emptyIn"));
  section(t("cash.out"), book.expenses, "-", t("cash.emptyOut"));
  section(t("cash.purchases"), book.purchases, "-", t("cash.emptyPurchases"));
  section(t("cash.employees"), book.employees, "-", t("cash.emptyEmployees"));
  // Rodapé em todas as páginas
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setDrawColor(168, 85, 247);
    doc.setLineWidth(0.4);
    doc.line(14, 285, 196, 285);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(120, 120, 120);
    doc.text(`VCAMPRO — vcampro.shop — ${i}/${pages}`, 105, 290, { align: "center" });
    doc.setTextColor(0, 0, 0);
  }
  doc.save(`caisse-vcampro-${month}.pdf`);
}

async function exportPayslip(rows: CashEntry[], name: string, t: (k: string) => string) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF();
  const logo = await loadLogoDataUrl();
  let y = 20;
  if (logo) {
    const h = 22;
    const w = (logo.width / logo.height) * h;
    doc.addImage(logo.data, "PNG", (210 - w) / 2, y, w, h);
    y += h + 6;
  }
  doc.setDrawColor(168, 85, 247);
  doc.setLineWidth(0.8);
  doc.line(14, y, 196, y);
  y += 10;
  const brk = () => { if (y > 275) { doc.addPage(); y = 20; } };
  doc.setFont("helvetica", "bold"); doc.setFontSize(18);
  doc.text(t("cash.payslipTitle").toUpperCase(), 14, y); y += 9;
  doc.setFontSize(12);
  doc.text(`EMPLOYÉ : ${name.toUpperCase()}`, 14, y); y += 6;
  doc.setFont("helvetica", "normal"); doc.setFontSize(10);
  doc.text(`ÉMIS LE ${fmtDate(new Date().toISOString().slice(0, 10))}`, 14, y); y += 10;

  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const byMonth = new Map<string, CashEntry[]>();
  for (const r of sorted) {
    const m = monthOf(r.date);
    byMonth.set(m, [...(byMonth.get(m) ?? []), r]);
  }
  let total = 0;
  if (sorted.length === 0) { doc.text("AUCUN PAIEMENT ENREGISTRÉ.", 14, y); y += 8; }
  for (const [m, list] of byMonth) {
    brk();
    doc.setFillColor(243, 232, 255);
    doc.rect(14, y - 5, 182, 8, "F");
    doc.setFont("helvetica", "bold"); doc.setFontSize(11);
    doc.text(monthLabel(m).toUpperCase(), 16, y);
    y += 8;
    doc.setFont("helvetica", "normal"); doc.setFontSize(10);
    let sub = 0;
    for (const r of list) {
      brk();
      doc.text(fmtDate(r.date), 18, y);
      doc.text("PAIEMENT", 50, y);
      doc.text(eur(r.amount), 196, y, { align: "right" });
      sub += r.amount; y += 6;
    }
    doc.setFont("helvetica", "bold");
    doc.text(`SOUS-TOTAL ${monthLabel(m).toUpperCase()}`, 50, y);
    doc.text(eur(sub), 196, y, { align: "right" });
    total += sub; y += 10;
  }
  brk();
  doc.setDrawColor(168, 85, 247); doc.setLineWidth(0.6);
  doc.line(14, y - 4, 196, y - 4);
  doc.setFont("helvetica", "bold"); doc.setFontSize(13);
  doc.text("TOTAL REÇU", 14, y + 2);
  doc.text(eur(total), 196, y + 2, { align: "right" });
  y += 20; brk();
  doc.setFont("helvetica", "normal"); doc.setFontSize(10);
  doc.text("SIGNATURE EMPLOYEUR", 14, y);
  doc.text("SIGNATURE EMPLOYÉ", 120, y);
  doc.line(14, y + 14, 90, y + 14);
  doc.line(120, y + 14, 196, y + 14);
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setDrawColor(168, 85, 247); doc.setLineWidth(0.4);
    doc.line(14, 285, 196, 285);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(120, 120, 120);
    doc.text(`VCAMPRO — vcampro.shop — ${i}/${pages}`, 105, 290, { align: "center" });
    doc.setTextColor(0, 0, 0);
  }
  doc.save(`fiche-paie-${name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.pdf`);
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`rounded-2xl border p-5 ${strong ? "bg-primary/10 border-primary/40" : "bg-card"}`}>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-bold">{value}</p>
    </div>
  );
}

function EntriesList({ title, empty, rows, onDelete }: { title: string; empty: string; rows: CashEntry[]; onDelete: (id: string) => void }) {
  return (
    <section className="rounded-2xl border bg-card p-5">
      <h2 className="font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="truncate">
                  {r.label}
                  {r.manual && <span className="ml-2 text-xs text-muted-foreground">(manuel)</span>}
                </p>
                <p className="text-xs text-muted-foreground">
                  {fmtDate(r.date)} · {r.kind === "especes" ? "ESPÈCES" : `−${brl(stripeFee(r.amount))} Stripe`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-medium">+ {brl(r.amount)}</span>
                {r.manual && (
                  <button type="button" aria-label="Supprimer" onClick={() => onDelete(r.id)} className="text-muted-foreground hover:text-destructive">
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function List({ title, empty, rows, sign, onDelete }: { title: string; empty: string; rows: CashEntry[]; sign: string; onDelete: (id: string) => void }) {
  return (
    <section className="rounded-2xl border bg-card p-5">
      <h2 className="font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="truncate">{r.label}</p>
                <p className="text-xs text-muted-foreground">
                  {fmtDate(r.date)}
                  {r.units != null && r.unitPrice != null && ` · ${r.units} × ${brl(r.unitPrice)}`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-medium">{sign} {brl(r.amount)}</span>
                <button type="button" aria-label="Supprimer" onClick={() => onDelete(r.id)} className="text-muted-foreground hover:text-destructive">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
