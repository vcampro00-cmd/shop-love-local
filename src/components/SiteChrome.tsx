import { Link, useNavigate } from "@tanstack/react-router";
import { LogOut, ShoppingBag } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import logo from "@/assets/vcampro-logo.png";
import { useCart } from "@/lib/cart";
import { useText } from "@/lib/content";
import { useAccount } from "@/lib/auth";
import { useLang, setLang } from "@/lib/lang";
import { supabase } from "@/integrations/supabase/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listReminders } from "@/lib/cash.functions";

function CashLink({ label }: { label: string }) {
  const { data = [] } = useQuery({ queryKey: ["reminders"], queryFn: () => listReminders(), retry: false });
  const failed = data.filter((r) => r.failed).length;
  return (
    <Link to="/caisse" className={failed ? "relative font-semibold text-destructive" : "text-muted-foreground hover:text-foreground"} activeProps={failed ? {} : { className: "text-foreground" }}>
      {label}
      {failed > 0 && <span className="ml-1 rounded-full bg-destructive px-1.5 py-0.5 text-xs text-destructive-foreground">{failed}</span>}
    </Link>
  );
}

export function SiteHeader() {
  const { count } = useCart();
  const t = useText();
  const lang = useLang();
  const { user, isAdmin } = useAccount();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await queryClient.cancelQueries();
      queryClient.clear();
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      await navigate({ to: "/auth", replace: true });
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <header className="sticky top-0 z-30 border-b bg-background/80 backdrop-blur">
      <div className="mx-auto grid min-h-16 max-w-6xl grid-cols-[auto_minmax(0,1fr)] items-start gap-3 px-4 py-3 lg:flex lg:items-center lg:justify-between">
        <Link to="/" className="flex shrink-0 items-center">
          <img src={logo} alt="Vcampro" className="h-9 w-auto" />
        </Link>
        <nav className="flex min-w-0 flex-col items-stretch gap-3 text-sm font-medium lg:flex-row lg:items-center lg:gap-5">
          <div className="flex min-w-0 flex-col gap-1.5 [&>a]:rounded-lg [&>a]:border [&>a]:border-border [&>a]:px-3 [&>a]:py-2 lg:flex-row lg:items-center lg:gap-5 lg:[&>a]:border-0 lg:[&>a]:p-0">
          <Link to="/" className="text-muted-foreground hover:text-foreground" activeProps={{ className: "text-foreground" }} activeOptions={{ exact: true }}>{t("nav.shop")}</Link>

          {user ? (
            <>
              <Link to="/mes-commandes" className="text-muted-foreground hover:text-foreground" activeProps={{ className: "text-foreground" }}>{t("account.menu")}</Link>
              {isAdmin && <Link to="/admin" className="text-muted-foreground hover:text-foreground" activeProps={{ className: "text-foreground" }}>{t("admin.title")}</Link>}
              {isAdmin && <CashLink label={t("cash.title")} />}
              {isAdmin && <Link to="/stock" className="text-muted-foreground hover:text-foreground" activeProps={{ className: "text-foreground" }}>{t("stock.title")}</Link>}
            </>
          ) : (
            <Link to="/auth" className="text-muted-foreground hover:text-foreground" activeProps={{ className: "text-foreground" }}>{t("account.signIn")}</Link>
          )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 lg:flex-nowrap lg:gap-5">
          <div className="flex items-center rounded-full border px-1 py-0.5 text-[11px] font-semibold">
            <button type="button" onClick={() => setLang("fr")} className={`rounded-full px-2 py-1 ${lang === "fr" ? "bg-brand text-primary-foreground" : "text-muted-foreground"}`}>FR</button>
            <button type="button" onClick={() => setLang("pt")} className={`rounded-full px-2 py-1 ${lang === "pt" ? "bg-brand text-primary-foreground" : "text-muted-foreground"}`}>PT-BR</button>
          </div>

          <Link to="/carrinho" className="relative flex items-center gap-2 rounded-full bg-brand px-4 py-2 text-primary-foreground shadow-glow">
            <ShoppingBag className="h-4 w-4" />
            <span className="hidden sm:inline">{t("nav.cart")}</span>
            <span className="rounded-full bg-background/30 px-2 text-xs">{count}</span>
          </Link>
          {user && (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button type="button" variant="outline" size="icon" aria-label={t("account.signOut")} disabled={signingOut} onClick={() => void signOut()} className="shrink-0">
                    <LogOut />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t("account.signOut")}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
          </div>
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  const t = useText();
  const lang = useLang();
  return (
    <footer className="border-t py-8 text-center text-sm text-muted-foreground">
      <p>{t("footer.line1")}</p>
      <p className="mt-2">{t("footer.line2")}</p>
      <p className="mt-4">
        <Link to="/editar" className="text-xs underline decoration-dotted underline-offset-4 hover:text-foreground">{lang === "pt" ? "Área do proprietário" : "Espace propriétaire"}</Link>
      </p>
    </footer>
  );
}
