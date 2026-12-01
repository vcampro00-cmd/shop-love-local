import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

export type CatalogRow = Database["public"]["Tables"]["catalog_products"]["Row"] & { stock: number };

/** Catalogue lu côté serveur avec la clé publique (lecture seule), quantité en stock incluse. */
export async function readCatalog(): Promise<CatalogRow[]> {
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"]!;
  const sb = createClient<Database>(process.env["SUPABASE_URL"]!, key, {
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) h.delete("Authorization");
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
  const [cat, stock] = await Promise.all([
    sb.from("catalog_products").select("*").order("sort").order("created_at"),
    (await import("@/integrations/supabase/client.server")).supabaseAdmin.from("product_stock").select("product_id, quantity"),
  ]);
  if (cat.error) throw new Error(`Lecture du catalogue impossible : ${cat.error.message}`);
  if (stock.error) throw new Error(`Lecture du stock impossible : ${stock.error.message}`);
  const quantities = new Map((stock.data ?? []).map((r) => [r.product_id, r.quantity]));
  return (cat.data ?? []).map((r) => ({ ...r, stock: quantities.get(r.id) ?? 0 }));
}
