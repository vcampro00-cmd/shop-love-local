import { createFileRoute, redirect } from "@tanstack/react-router";

// Page retirée : l'ancien lien renvoie vers la boutique, où les étapes sont affichées.
export const Route = createFileRoute("/como-funciona")({
  staticData: { sitemap: false },
  beforeLoad: () => {
    throw redirect({ to: "/", statusCode: 301 });
  },
});
