import { Suspense } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

const { rows } = vi.hoisted(() => ({
  rows: [
    { id: "plein", name: "Plein", tag: "", description: "", descriptionPt: "", price: 300, commission: 50, fullPaymentOnly: false, imageUrl: null, active: true, stock: 3 },
    { id: "vide", name: "Vide", tag: "", description: "", descriptionPt: "", price: 300, commission: 50, fullPaymentOnly: false, imageUrl: null, active: true, stock: 0 },
    { id: "retire", name: "Retire", tag: "", description: "", descriptionPt: "", price: 300, commission: 50, fullPaymentOnly: false, imageUrl: null, active: false, stock: 5 },
  ],
}));

vi.mock("@/lib/catalog.functions", () => ({
  getCatalog: vi.fn().mockResolvedValue(rows),
}));

import { useCatalog } from "@/lib/catalog";

function Probe() {
  const { list, shopList } = useCatalog();
  return (
    <div>
      <span data-testid="list">{list.map((p) => p.id).join(",")}</span>
      <span data-testid="shop">{shopList.map((p) => p.id).join(",")}</span>
    </div>
  );
}

describe("Téléphones de la page d'accueil", () => {
  it("n'affiche pas le téléphone à 0 en stock, mais le garde dans la liste du propriétaire", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <Suspense fallback={null}>
          <Probe />
        </Suspense>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("shop").textContent).toBe("plein"));
    expect(screen.getByTestId("list").textContent).toBe("plein,vide");
  });
});
