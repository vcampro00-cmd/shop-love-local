import { createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";
import { Plus, CreditCard, MousePointerClick, UserRound } from "lucide-react";
import { brl } from "@/lib/products";
import tutorial from "@/assets/comment_acheter_complet.mp4.asset.json";
import { useCatalog } from "@/lib/catalog";
import { useCart } from "@/lib/cart";
import { useText } from "@/lib/content";
import { useLang, useX } from "@/lib/lang";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: "Vcampro — Boutique en ligne" },
      { name: "description", content: "Achetez chez Vcampro, payez en ligne et faites-vous livrer à votre adresse." },
      { property: "og:title", content: "Vcampro — Boutique en ligne" },
      { property: "og:description", content: "Payez en ligne et recevez votre commande à votre adresse." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Shop,
});

function Shop() {
  const { add } = useCart();
  const t = useText();
  const x = useX();
  const lang = useLang();
  const { list: products } = useCatalog();

  const steps = [
    { i: MousePointerClick, t: t("home.step1Title"), d: t("home.step1Text") },
    { i: UserRound, t: t("home.step2Title"), d: t("home.step2Text") },
    { i: CreditCard, t: t("home.step3Title"), d: t("home.step3Text") },
  ];

  return (
    <div>
      <section className="mx-auto max-w-6xl px-4 pt-10">
        <h1 className="mb-4 text-2xl font-bold">{t("home.howTitle")}</h1>
        <ol className="grid gap-3 sm:grid-cols-3">
          {steps.map(({ i: I, t: title, d }, n) => (
            <li key={n} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 rounded-2xl border bg-card p-4">
              <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-primary-foreground shadow-glow">
                <I className="h-5 w-5" />
                <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-background text-xs font-bold text-foreground">{n + 1}</span>
              </span>
              <div className="min-w-0"><p className="font-bold">{title}</p><p className="text-sm text-muted-foreground">{d}</p></div>
            </li>
          ))}
        </ol>
      </section>

      {/* Vidéo du propriétaire si envoyée dans /editar, sinon le tutoriel fait à partir des vraies pages du site. */}
      {(
        <section className="mx-auto max-w-4xl px-4 pt-6">
          <video src={t("home.video") || tutorial.url} controls playsInline preload="metadata" className="aspect-video w-full rounded-3xl border bg-card shadow-glow" />
        </section>
      )}

      <section id="produtos" className="mx-auto max-w-6xl px-4 pb-20 pt-10">
        <h2 className="mb-6 text-2xl font-bold">{t("home.productsTitle")}</h2>
        <div className="grid gap-5 sm:grid-cols-2">
          {products.map((p) => {
            const name = p.name;
            const price = p.price;
            const description = lang === "pt" && p.descriptionPt ? p.descriptionPt : p.description;
            return (
              <article key={p.id} className="flex flex-col rounded-3xl border bg-card p-6 transition hover:border-primary">
                <span className="w-fit rounded-full bg-secondary px-3 py-1 text-xs text-secondary-foreground">{p.tag}</span>
                <div className="mt-4 flex flex-1 items-center gap-4">
                  <img src={p.image} alt={name} loading="lazy" width={p.imageW} height={p.imageH} className="h-32 w-auto shrink-0 object-contain drop-shadow-[0_10px_28px_rgba(0,0,0,0.65)]" />
                  <div>
                    <h3 className="text-lg font-bold">{name}</h3>
                    {description && (
                      <p className="mt-1 text-sm text-muted-foreground">{description}</p>
                    )}
                  </div>
                </div>
                <div className="mt-6 flex items-center justify-between">
                  <span className="text-xl font-bold">{brl(price)}</span>
                  <Button size="sm" onClick={() => { add(p.id); toast.success(x(`${name} ajouté au panier`, `${name} adicionado ao carrinho`)); }}>
                    <Plus className="h-4 w-4" /> {x("Ajouter", "Adicionar")}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
        <p className="mt-6 rounded-2xl border bg-secondary p-4 text-sm text-muted-foreground">{x("Remarque : ", "Observação: ")}{t("home.planNote")}.</p>
      </section>
    </div>
  );
}
