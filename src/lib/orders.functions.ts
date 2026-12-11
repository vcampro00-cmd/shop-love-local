import { isVisionxCode } from "./phone";
import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { DEFAULTS } from "./content.defaults";
import { numFromText } from "./content";
import { computeTotals, makeOrderRef, secondPaymentSchedule, splitPayment, orderPaymentAmounts, paymentCount, type PaymentPlan, type CartItem } from "./pricing";
import { createStripeClient, getStripeErrorMessage } from "./stripe.server";

const ORDER_STATUSES = ["nouveau", "prepare", "envoye", "livre", "annule"] as const;

type OrderRow = Database["public"]["Tables"]["orders"]["Row"];

export type Order = {
  id: string;
  ref: string;
  status: OrderRow["status"];
  created_at: string;
  name: string;
  phone: string;
  address: string;
  postal_code: string;
  notes: string | null;
  customer_email: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  discount: number;
  promo_code: string | null;
  payment_plan: PaymentPlan;
  delivery_method: "livraison" | "retrait";
  payment_method: "carte" | "especes";
  payment_status: "en_attente" | "paye" | "acompte_paye" | "echec_solde" | "solde_annule";
  amount_paid: number;
  second_amount: number;
  second_charge_due_at: string | null;
  second_paid_at: string | null;
  third_amount: number;
  third_charge_due_at: string | null;
  third_paid_at: string | null;
  seller_id: string | null;
  visionx_code: string | null;
  cancel_token: string;
};

function toOrder(r: OrderRow): Order {
  return {
    id: r.id,
    ref: r.ref,
    status: r.status,
    created_at: r.created_at,
    name: r.name,
    phone: r.phone,
    address: r.address,
    postal_code: r.postal_code,
    notes: r.notes,
    customer_email: r.customer_email,
    items: (r.items as CartItem[] | null) ?? [],
    subtotal: Number(r.subtotal),
    delivery_fee: Number(r.delivery_fee),
    total: Number(r.total),
    discount: Number(r.discount ?? 0),
    promo_code: r.promo_code ?? null,
    payment_plan: r.payment_plan === "split3" ? "split3" : r.payment_plan === "split" ? "split" : "full",
    delivery_method: r.delivery_method === "retrait" ? "retrait" : "livraison",
    payment_method: r.payment_method === "especes" ? "especes" : "carte",
    payment_status: r.payment_status as Order["payment_status"],
    amount_paid: Number(r.amount_paid),
    second_amount: Number(r.second_amount),
    second_charge_due_at: r.second_charge_due_at,
    second_paid_at: r.second_paid_at,
    third_amount: Number(r.third_amount),
    third_charge_due_at: r.third_charge_due_at,
    third_paid_at: r.third_paid_at,
    seller_id: r.seller_id ?? null,
    visionx_code: r.visionx_code ?? null,
    cancel_token: r.cancel_token,
  };
}

function emailOf(claims: unknown): string {
  return (claims as { email?: string }).email ?? "";
}

async function isAdmin(client: SupabaseClient<Database>, userId: string) {
  const { data } = await client.rpc("has_role", { _user_id: userId, _role: "admin" });
  return data === true;
}

/** Compte du visiteur connecté : e-mail + rôle administrateur. */
export const getAccount = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ email: string; isAdmin: boolean }> => ({
    email: emailOf(context.claims),
    isAdmin: await isAdmin(context.supabase, context.userId),
  }));

/** Code secret (variable SPLIT_PAYMENT_CODE) que le propriétaire donne au client pour ouvrir le paiement en 2 fois. */
function isSplitCode(code: string): boolean {
  const expected = (process.env["SPLIT_PAYMENT_CODE"] ?? "").trim().toUpperCase();
  return expected.length > 0 && code.trim().toUpperCase().replace(/\s+/g, "") === expected;
}

export const checkSplitCode = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ code: z.string().max(30) }).parse(input))
  .handler(async ({ data }) => ({ valid: isSplitCode(data.code) }));

const orderPayload = z
  .object({
    name: z.string().trim().min(2, "Indiquez votre nom").max(100),
    phone: z.string().trim().min(8, "Téléphone invalide").max(25),
    address: z.string().trim().max(300).default(""),
    postal_code: z.string().trim().max(9).default(""),
    notes: z.string().trim().max(500).optional(),
    items: z
      .array(z.object({ id: z.string().max(64), qty: z.number().int().min(1).max(20) }))
      .min(1, "Votre panier est vide")
      .max(20),
    plan: z.enum(["full", "split", "split3"]).default("full"),
    delivery_method: z.enum(["livraison", "retrait"]).default("livraison"),
    payment_method: z.enum(["carte", "especes"]).default("carte"),
    promo_code: z.string().max(30).optional(),
    split_code: z.string().max(30).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.payment_method === "especes" && v.delivery_method !== "retrait")
      ctx.addIssue({ code: "custom", path: ["payment_method"], message: "Le paiement en espèces se fait uniquement au retrait sur place." });
    if (v.delivery_method !== "livraison") return;
    if (v.address.length < 8) ctx.addIssue({ code: "custom", path: ["address"], message: "Indiquez l'adresse complète" });
    if (v.postal_code.length < 4) ctx.addIssue({ code: "custom", path: ["postal_code"], message: "Code postal invalide" });
  });

/** Enregistre une commande. Les prix sont relus et recalculés ici, pas dans le navigateur. */
// Sans compte : le client donne seulement son nom, son WhatsApp et, pour la livraison, son adresse.
export const createOrder = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => orderPayload.parse(input))
  .handler(async ({ data }) => {
    // Prix, disponibilité et règle « une seule fois » relus dans le catalogue du propriétaire.
    const { readCatalog } = await import("./catalog.server");
    const catalog = new Map((await readCatalog()).filter((p) => p.active).map((p) => [p.id, p]));
    for (const item of data.items) {
      if (!catalog.has(item.id)) throw new Error("Cet article n'est plus en vente.");
    }
    if (data.plan !== "full") {
      // Le 2 fois n'est ouvert qu'avec le code donné par le propriétaire, et jamais pour un téléphone « une seule fois ».
      if (!isSplitCode(data.split_code ?? "")) throw new Error("Code de paiement en plusieurs fois invalide.");
      const fullOnly = data.items.some((i) => (catalog.get(i.id) as { fullPaymentOnly?: boolean } | undefined)?.fullPaymentOnly);
      if (fullOnly) throw new Error("Un article du panier se paie uniquement en une fois.");
    }

    const { readSiteTexts } = await import("./site-texts.server");
    const texts = await readSiteTexts();
    const priceOf = (id: string) => Number(catalog.get(id)?.price ?? 0);
    const fee = numFromText(texts["delivery.fee"] ?? DEFAULTS["delivery.fee"] ?? "", 0);
    const { promoInfo } = await import("./inventory.functions");
    const { normalizePromoCode } = await import("./pricing");
    const promo = data.promo_code ? normalizePromoCode(data.promo_code) : "";
    const info = promo ? await promoInfo(promo) : { valid: false, amount: 0, sellerId: null };
    if (promo && !info.valid) throw new Error("Code promo invalide.");
    const promoValue = info.amount;
    const totals = computeTotals(data.items, priceOf, fee, data.delivery_method, promoValue);
    if (totals.total <= 0) throw new Error("Commande impossible : vérifiez les articles du panier.");

    const cash = data.payment_method === "especes";
    const amounts = orderPaymentAmounts(totals.total, cash ? "full" : data.plan);
    if (amounts.some((amount) => amount < 0.5)) throw new Error("Montant insuffisant pour ce paiement.");
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    const ref = makeOrderRef(Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""));

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: order, error } = await supabaseAdmin
      .from("orders")
      .insert({
        ref,
        customer_id: null,
        customer_email: "",
        name: data.name,
        phone: data.phone,
        address: data.address,
        postal_code: data.postal_code,
        notes: data.notes || null,
        items: data.items,
        subtotal: totals.subtotal,
        delivery_fee: totals.deliveryFee,
        total: totals.total,
        discount: totals.discount,
        promo_code: promo || null,
        seller_id: info.sellerId,
        payment_plan: cash ? "full" : data.plan,
        delivery_method: data.delivery_method,
        payment_method: data.payment_method,
        second_amount: amounts[1] ?? 0,
        third_amount: amounts[2] ?? 0,
      })
      .select("id, ref")
      .single();

    if (error) throw new Error("La commande n'a pas pu être enregistrée. Réessayez.");

    return { id: order.id, ref: order.ref, total: totals.total };
  });

/** Commandes du visiteur connecté (la politique de la table ne laisse voir que les siennes). */
export const listMyOrders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Order[]> => {
    const { data, error } = await context.supabase
      .from("orders")
      .select("*")
      .eq("customer_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error("Impossible d'afficher vos commandes.");
    return (data ?? []).map(toOrder);
  });

/** Une commande précise : la sienne, ou n'importe laquelle pour le propriétaire. */
export const getOrder = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string }) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<Order> => {
    const { data: row, error } = await context.supabase.from("orders").select("*").eq("id", data.id).maybeSingle();
    if (error || !row) throw new Error("Commande introuvable.");
    return toOrder(row);
  });

/** Toutes les commandes — réservé au propriétaire. */
export const listAllOrders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Order[]> => {
    if (!(await isAdmin(context.supabase, context.userId))) throw new Error("Accès réservé au propriétaire.");
    const { data, error } = await context.supabase
      .from("orders")
      .select("*")
      // Les commandes « en_attente » n'ont pas été payées : le client n'a pas terminé le paiement.
      // Elles n'apparaissent pas au propriétaire pour éviter de préparer un téléphone non payé.
      .in("payment_status", ["paye", "acompte_paye", "echec_solde", "solde_annule"])
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error("Impossible d'afficher les commandes.");
    return (data ?? []).map(toOrder);
  });

const statusPayload = z.object({ id: z.string().uuid(), status: z.enum(ORDER_STATUSES) });

/** Change la situation d'une commande — réservé au propriétaire. */
export const setOrderStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => statusPayload.parse(input))
  .handler(async ({ data, context }) => {
    if (!(await isAdmin(context.supabase, context.userId))) throw new Error("Accès réservé au propriétaire.");
    const { error } = await context.supabase.from("orders").update({ status: data.status }).eq("id", data.id);
    if (error) throw new Error("La situation n'a pas pu être enregistrée.");
    return { ok: true };
  });

const secondDatePayload = z.object({ id: z.string().uuid(), date: z.string().max(10), installment: z.union([z.literal(2), z.literal(3)]).default(2) });

/** Choisit la date du 2e prélèvement d'une commande en 2 fois — réservé au propriétaire. */
export const setSecondChargeDate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => secondDatePayload.parse(input))
  .handler(async ({ data, context }) => {
    if (!(await isAdmin(context.supabase, context.userId))) throw new Error("Accès réservé au propriétaire.");
    const { data: order } = await context.supabase.from("orders").select("*").eq("id", data.id).maybeSingle();
    if (!order || order.payment_plan === "full" || (data.installment === 3 && order.payment_plan !== "split3")) throw new Error("Commande introuvable.");
    if (data.installment === 2 ? order.second_paid_at : order.third_paid_at) throw new Error("Ce paiement est déjà réglé.");
    const schedule = secondPaymentSchedule(order.payment_status, data.date.trim());
    if (!schedule) throw new Error("Date invalide ou 2e paiement déjà réglé ou annulé.");
    const { data: updated, error } = await context.supabase
      .from("orders")
      .update(data.installment === 3 ? { third_charge_due_at: schedule.second_charge_due_at, payment_status: order.second_paid_at ? schedule.payment_status : order.payment_status } : schedule)
      .eq("id", data.id)
      .in("payment_plan", ["split", "split3"])
      .eq("payment_status", order.payment_status)
      .is(data.installment === 3 ? "third_paid_at" : "second_paid_at", null)
      .select("id");
    if (error || !updated?.length) throw new Error("La date n'a pas pu être enregistrée. Actualisez la page.");
    return { ok: true, due: schedule.second_charge_due_at };
  });

/** Le propriétaire renonce au 2e prélèvement : il ne sera plus tenté ni montré comme dû. */
export const cancelSecondPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    if (!(await isAdmin(context.supabase, context.userId))) throw new Error("Accès réservé au propriétaire.");
    const { data: rows, error } = await context.supabase
      .from("orders")
      .update({ payment_status: "solde_annule", second_charge_due_at: null, third_charge_due_at: null, second_cancelled_at: new Date().toISOString() })
      .eq("id", data.id)
      .in("payment_plan", ["split", "split3"])
      .in("payment_status", ["acompte_paye", "echec_solde"])
      .select("id, ref, name, customer_email, cancel_token");
    if (error) throw new Error("Le 2e paiement n'a pas pu être annulé.");
    const row = rows?.[0];
    const emailed = row ? await emailCancelReceipt(row, `order-update-second-cancelled-${row.id}`) : false;
    return { ok: true, emailed };
  });

async function emailCancelReceipt(row: { id: string; ref: string; name: string; customer_email: string | null; cancel_token: string }, key: string) {
  if (!row.customer_email) return false;
  try {
    const { sendTemplateEmail } = await import("./email-templates/send-email");
    if (!row.customer_email) return { ok: true, emailed: false };
      const r = await sendTemplateEmail("order-update", row.customer_email, {
      idempotencyKey: key,
      templateData: { kind: "secondCancelled", ref: row.ref, name: row.name, receiptUrl: `https://vcampro.shop/annulation/${row.cancel_token}` },
    });
    return r.sent;
  } catch (e) {
    console.error("second-cancelled email failed", e);
    return false;
  }
}

/** Renvoie au client, par e-mail, le justificatif d'annulation du 2e paiement. */
export const resendCancelReceipt = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    if (!(await isAdmin(context.supabase, context.userId))) throw new Error("Accès réservé au propriétaire.");
    const { data: row } = await context.supabase.from("orders").select("id, ref, name, customer_email, cancel_token").eq("id", data.id).eq("payment_status", "solde_annule").maybeSingle();
    if (!row) throw new Error("Commande introuvable.");
    const emailed = await emailCancelReceipt(row, `cancel-receipt-${row.id}-${Date.now()}`);
    if (!emailed) throw new Error("L'e-mail n'a pas pu être envoyé.");
    return { ok: true };
  });

/** Le propriétaire prélève le 2e paiement tout de suite ; le prélèvement auto ne se refait pas ensuite. */
export const chargeSecondPaymentNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid(), installment: z.union([z.literal(2), z.literal(3)]).optional() }).parse(input))
  .handler(async ({ data, context }) => {
    if (!(await isAdmin(context.supabase, context.userId))) throw new Error("Accès réservé au propriétaire.");
    const { chargeSecondNow } = await import("./payments.server");
    const r = await chargeSecondNow(data.id, data.installment);
    return r.ok ? { ok: true as const } : { error: r.reason };
  });

const phonePayload = z.object({ id: z.string().uuid(), phone: z.string().trim().min(8, "Téléphone invalide").max(25) });

/** Le propriétaire corrige le téléphone d'un client après la commande. */
export const setOrderPhone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => phonePayload.parse(input))
  .handler(async ({ data, context }) => {
    if (!(await isAdmin(context.supabase, context.userId))) throw new Error("Accès réservé au propriétaire.");
    const { error } = await context.supabase.from("orders").update({ phone: data.phone }).eq("id", data.id);
    if (error) throw new Error("Le téléphone n'a pas pu être enregistré.");
    return { ok: true };
  });


const visionxPayload = z.object({
  id: z.string().uuid(),
  // Les tirets d'affichage (ABCD-1234-5678) ne comptent pas dans la validation.
  code: z.string().trim().toUpperCase().refine((v) => isVisionxCode(v.replace(/-/g, "")), "Le code VISIONX est invalide."),
});

/** Le propriétaire enregistre le code VISIONX d'une commande payée en 2 fois. */
export const setOrderVisionx = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => visionxPayload.parse(input))
  .handler(async ({ data, context }) => {
    if (!(await isAdmin(context.supabase, context.userId))) throw new Error("Accès réservé au propriétaire.");
    const { error } = await context.supabase.from("orders").update({ visionx_code: data.code }).eq("id", data.id).in("payment_plan", ["split", "split3"]);
    if (error) throw new Error("Le code n'a pas pu être enregistré.");
    return { ok: true };
  });

const actionPayload = z.object({
  id: z.string().uuid(),
  action: z.enum(["accept", "refuse", "ready", "delete"]),
  message: z.string().trim().max(3000).optional(),
});

/** Actions du propriétaire sur une commande, avec e-mail au client. */
export const orderAction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => actionPayload.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; emailed: boolean }> => {
    if (!(await isAdmin(context.supabase, context.userId))) throw new Error("Accès réservé au propriétaire.");
    const { data: row } = await context.supabase.from("orders").select("*").eq("id", data.id).maybeSingle();
    if (!row) throw new Error("Commande introuvable.");

    if (data.action === "delete") {
      const { error } = await context.supabase.from("orders").delete().eq("id", data.id);
      if (error) throw new Error("La commande n'a pas pu être supprimée.");
      return { ok: true, emailed: false };
    }

    const status = data.action === "accept" ? "prepare" : data.action === "refuse" ? "annule" : null;
    if (status) {
      const { error } = await context.supabase.from("orders").update({ status }).eq("id", data.id);
      if (error) throw new Error("La situation n'a pas pu être enregistrée.");
    }

    const kind = data.action === "accept" ? "accepted" : data.action === "refuse" ? "refused" : "ready";
    try {
      const { sendTemplateEmail } = await import("./email-templates/send-email");
      if (!row.customer_email) return { ok: true, emailed: false };
      const r = await sendTemplateEmail("order-update", row.customer_email, {
        idempotencyKey: `order-update-${kind}-${row.id}-${Date.now()}`,
        templateData: { kind, ref: row.ref, name: row.name, message: data.message ?? "" },
      });
      return { ok: true, emailed: r.sent };
    } catch (e) {
      console.error("order-update email failed", e);
      return { ok: true, emailed: false };
    }
  });

const envSchema = z.enum(["sandbox", "live"]);

/** Ouvre le paiement par carte d'une commande du client (montant relu en base). */
export const startPayment = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), environment: envSchema, origin: z.string().url() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ clientSecret: string } | { error: string }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // L'identifiant de commande (aléatoire) sert de clé : la commande n'est payable qu'en attente.
    const { data: row } = await supabaseAdmin.from("orders").select("*").eq("id", data.id).maybeSingle();
    if (!row) return { error: "Commande introuvable." };
    if (row.payment_status !== "en_attente") return { error: "Cette commande est déjà payée." };
    const order = toOrder(row);
    if (order.payment_method === "especes") return { error: "Cette commande se paie en espèces au retrait." };
    const { now } = splitPayment(order.total, order.payment_plan);
    const origin = new URL(data.origin).origin;
    try {
      const stripe = createStripeClient(data.environment);
      const customerId =
        row.stripe_customer_id ??
        (await stripe.customers.create({ name: order.name, phone: order.phone, metadata: { orderId: order.id } })).id;
      const split = order.payment_plan !== "full";
      const label = split ? `Commande ${order.ref} — 1er paiement sur ${paymentCount(order.payment_plan)}` : `Commande ${order.ref}`;
      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        ui_mode: "embedded_page",
        customer: customerId,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "eur",
              unit_amount: Math.round(now * 100),
              product_data: { name: label },
            },
          },
        ],
        payment_method_types: ["card"],
        payment_intent_data: {
          description: label,
          metadata: { orderId: order.id },
          ...(split && { setup_future_usage: "off_session" as const }),
        },
        metadata: { orderId: order.id, plan: order.payment_plan },
        return_url: `${origin}/paiement-recu?paiement=ok&commande=${order.id}&session_id={CHECKOUT_SESSION_ID}`,
      });
      return { clientSecret: session.client_secret ?? "" };
    } catch (e) {
      return { error: getStripeErrorMessage(e) };
    }
  });

/** Au retour du paiement : enregistre le paiement si le webhook n'est pas encore passé. */
export const confirmPayment = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), sessionId: z.string().regex(/^cs_[A-Za-z0-9_]+$/), environment: envSchema }).parse(input),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin.from("orders").select("id").eq("id", data.id).maybeSingle();
    if (!row) return { ok: false };
    try {
      const { applyPaidSession } = await import("./payments.server");
      await applyPaidSession(data.sessionId, data.environment);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: getStripeErrorMessage(e) };
    }
  });
