import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, LogOut, ShoppingBag } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import logo from "@/assets/vcampro-logo.png";
import { useCart } from "@/lib/cart";
import { useText } from "@/lib/content";
import { useAccount } from "@/lib/auth";
import { useLang, setLang } from "@/lib/lang";
import { supabase } from "@/integrations/supabase/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listReminders } from "@/lib/cash.functions";

function CashLink({ label, onNavigate }: { label: string; onNavigate: () => void }) {
  const { data = [] } = useQuery({ queryKey: ["reminders"], queryFn: () => listReminders(), retry: false });
  const failed = data.filter((r) => r.failed).length;
  return (
    <Link to="/caisse" onClick={onNavigate} className={failed ? "relative font-semibold text-destructive" : "text-muted-foreground hover:text-foreground"} activeProps={failed ? {} : { className: "text-foreground" }}>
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
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => setMenuOpen(false);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await queryClient.cancelQueries();
      queryClient.clear();
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      closeMenu();
      await navigate({ to: "/auth", replace: true });
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
      <SheetTrigger asChild>
        <Button type="button" variant="outline" aria-label={t("nav.openMenu")} className="fixed left-0 top-4 z-40 h-12 w-9 rounded-l-none border-primary bg-background text-primary shadow-glow">
          <ChevronRight className="size-5" />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" aria-describedby={undefined} className="flex w-[min(20rem,calc(100vw-2.5rem))] flex-col gap-6 overflow-y-auto border-border p-5 [&>button]:hidden motion-reduce:animate-none motion-reduce:transition-none">
        <SheetTitle className="sr-only">{t("nav.menu")}</SheetTitle>
        <div className="flex items-center justify-between gap-3">
        <Link to="/" onClick={closeMenu} className="flex min-w-0 items-center">
          <img src={logo} alt="Vcampro" className="h-9 w-auto" />
        </Link>
        <SheetClose asChild>
          <Button type="button" variant="outline" size="icon" aria-label={t("nav.closeMenu")} className="shrink-0 text-primary"><ChevronLeft /></Button>
        </SheetClose>
        </div>
        <nav aria-label={t("nav.menu")} className="flex min-w-0 flex-col items-stretch gap-6 text-sm font-medium">
          <div className="flex min-w-0 flex-col gap-2 [&>a]:rounded-lg [&>a]:border [&>a]:border-border [&>a]:px-3 [&>a]:py-3">
          <Link to="/" onClick={closeMenu} className="text-muted-foreground hover:text-foreground" activeProps={{ className: "text-foreground" }} activeOptions={{ exact: true }}>{t("nav.shop")}</Link>

          {user ? (
            <>
              <Link to="/mes-commandes" onClick={closeMenu} className="text-muted-foreground hover:text-foreground" activeProps={{ className: "text-foreground" }}>{t("account.menu")}</Link>
              {isAdmin && <Link to="/admin" onClick={closeMenu} className="text-muted-foreground hover:text-foreground" activeProps={{ className: "text-foreground" }}>{t("admin.title")}</Link>}
              {isAdmin && <CashLink label={t("cash.title")} onNavigate={closeMenu} />}
              {isAdmin && <Link to="/stock" onClick={closeMenu} className="text-muted-foreground hover:text-foreground" activeProps={{ className: "text-foreground" }}>{t("stock.title")}</Link>}
            </>
          ) : (
            <Link to="/auth" onClick={closeMenu} className="text-muted-foreground hover:text-foreground" activeProps={{ className: "text-foreground" }}>{t("account.signIn")}</Link>
          )}
          </div>

          <div className="flex flex-wrap items-center justify-start gap-2">
          <div className="flex items-center rounded-full border px-1 py-0.5 text-[11px] font-semibold">
            <button type="button" onClick={() => setLang("fr")} className={`rounded-full px-2 py-1 ${lang === "fr" ? "bg-brand text-primary-foreground" : "text-muted-foreground"}`}>FR</button>
            <button type="button" onClick={() => setLang("pt")} className={`rounded-full px-2 py-1 ${lang === "pt" ? "bg-brand text-primary-foreground" : "text-muted-foreground"}`}>PT-BR</button>
          </div>

          <Link to="/carrinho" onClick={closeMenu} aria-label={t("nav.cart")} className="relative flex items-center gap-2 rounded-full bg-brand px-4 py-2 text-primary-foreground shadow-glow">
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
      </SheetContent>
    </Sheet>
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
