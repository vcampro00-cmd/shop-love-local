import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { useCart } from "@/lib/cart";

// Lien direct vers un téléphone (ex. vcampro.shop/comprar/<id>) : le panier ne contient
// que ce téléphone et le client arrive directement au paiement.
export const Route = createFileRoute("/comprar/$id")({
  staticData: { sitemap: false },
  head: () => ({ meta: [{ title: "Commander — Vcampro" }, { name: "robots", content: "noindex" }] }),
  component: BuyNow,
});

function BuyNow() {
  const { id } = Route.useParams();
  const { only, ready } = useCart();
  const navigate = useNavigate();
  useEffect(() => {
    if (!ready) return;
    only(id);
    navigate({ to: "/carrinho", replace: true });
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  return <p className="py-24 text-center text-muted-foreground">…</p>;
}
