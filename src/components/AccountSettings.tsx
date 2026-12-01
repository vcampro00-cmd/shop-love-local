import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { KeyRound, LogOut } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAccount } from "@/lib/auth";
import { useText } from "@/lib/content";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function AccountSettings() {
  const t = useText();
  const { user, isAdmin } = useAccount();
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 8) { toast.error(t("account.pwShort")); return; }
    if (pw !== pw2) { toast.error(t("account.pwMismatch")); return; }
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw, current_password: cur } as Parameters<typeof supabase.auth.updateUser>[0]);
    setBusy(false);
    if (error) { toast.error(t("account.pwError")); return; }
    setCur(""); setPw(""); setPw2("");
    toast.success(t("account.pwDone"));
  }

  return (
    <section className="mx-auto max-w-3xl px-4 pt-12">
      <h1 className="text-3xl font-bold">{t("account.settingsTitle")}</h1>
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border bg-card p-5">
          <p className="text-xs text-muted-foreground">{t("account.email")}</p>
          <p className="mt-1 break-all font-semibold normal-case">{user.email}</p>
          {isAdmin && (
            <>
              <p className="mt-5 text-xs text-muted-foreground">{t("account.shortcuts")}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button asChild size="sm" variant="outline"><Link to="/admin">{t("admin.title")}</Link></Button>
                <Button asChild size="sm" variant="outline"><Link to="/caisse">{t("cash.title")}</Link></Button>
                <Button asChild size="sm" variant="outline"><Link to="/stock">{t("stock.title")}</Link></Button>
              </div>
            </>
          )}
          <Button type="button" variant="outline" className="mt-5 w-full" onClick={() => void supabase.auth.signOut().then(() => (window.location.href = "/"))}>
            <LogOut className="mr-2 h-4 w-4" />{t("account.signOut")}
          </Button>
        </div>
        <form onSubmit={save} className="space-y-3 rounded-2xl border bg-card p-5">
          <p className="flex items-center gap-2 font-semibold"><KeyRound className="h-4 w-4 text-primary" />{t("account.pwTitle")}</p>
          <Input type="password" autoComplete="current-password" aria-label={t("account.pwCurrent")} placeholder={t("account.pwCurrent")} value={cur} onChange={(e) => setCur(e.target.value)} required />
          <Input type="password" autoComplete="new-password" aria-label={t("account.pwNew")} placeholder={t("account.pwNew")} value={pw} onChange={(e) => setPw(e.target.value)} required />
          <Input type="password" autoComplete="new-password" aria-label={t("account.pwConfirm")} placeholder={t("account.pwConfirm")} value={pw2} onChange={(e) => setPw2(e.target.value)} required />
          <Button type="submit" className="w-full bg-brand" disabled={busy}>{t("account.pwSave")}</Button>
        </form>
      </div>
    </section>
  );
}
