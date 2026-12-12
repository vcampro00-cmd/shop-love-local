import { fireEvent, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  account: { user: { id: "customer" } as { id: string } | null, isAdmin: false },
  navigate: vi.fn(),
  signOut: vi.fn().mockResolvedValue({ error: null }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, onClick, "aria-label": label }: { children: React.ReactNode; to: string; onClick?: () => void; "aria-label"?: string }) => <a href={to} aria-label={label} onClick={(event) => { event.preventDefault(); onClick?.(); }}>{children}</a>,
  useNavigate: () => mocks.navigate,
}));
vi.mock("@/lib/cart", () => ({ useCart: () => ({ count: 0 }) }));
vi.mock("@/lib/content", () => ({ useText: () => (key: string) => key }));
vi.mock("@/lib/auth", () => ({ useAccount: () => mocks.account }));
vi.mock("@/lib/lang", () => ({ useLang: () => "fr", setLang: vi.fn() }));
vi.mock("@/lib/cash.functions", () => ({ listReminders: vi.fn().mockResolvedValue([]) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { signOut: mocks.signOut } } }));

import { SiteHeader } from "@/components/SiteChrome";

describe("Header sign out", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.account.user = { id: "customer" };
    mocks.account.isAdmin = false;
  });

  it.each([false, true])("ends the session and clears protected cache for admin=%s", async (isAdmin) => {
    mocks.account.isAdmin = isAdmin;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(["private-data"], { owner: "customer" });
    const steps: string[] = [];
    const cancel = vi.spyOn(client, "cancelQueries").mockImplementation(async () => { steps.push("cancel"); });
    const clear = vi.spyOn(client, "clear");
    mocks.signOut.mockImplementationOnce(async () => {
      steps.push("signOut");
      expect(client.getQueryData(["private-data"])).toBeUndefined();
      return { error: null };
    });
    const view = render(<QueryClientProvider client={client}><SiteHeader /></QueryClientProvider>);
    fireEvent.click(view.getByRole("button", { name: "nav.openMenu" }));
    fireEvent.click(view.getByRole("button", { name: "account.signOut" }));
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({ to: "/auth", replace: true }));
    expect(cancel).toHaveBeenCalledOnce();
    expect(clear).toHaveBeenCalledOnce();
    expect(steps).toEqual(["cancel", "signOut"]);
    view.unmount();
    client.clear();
  });

  it("does not offer sign out without a session", () => {
    mocks.account.user = null;
    const client = new QueryClient();
    const view = render(<QueryClientProvider client={client}><SiteHeader /></QueryClientProvider>);
    fireEvent.click(view.getByRole("button", { name: "nav.openMenu" }));
    expect(view.queryByRole("button", { name: "account.signOut" })).toBeNull();
    view.unmount();
    client.clear();
  });
  it.each(["nav.shop", "account.menu", "admin.title", "cash.title", "stock.title", "nav.cart"])("hides the menu after choosing %s and opens it again with the arrow", async (label) => {
    mocks.account.isAdmin = true;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(<QueryClientProvider client={client}><SiteHeader /></QueryClientProvider>);
    expect(view.queryByRole("navigation")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "nav.openMenu" }));
    expect(view.getByRole("navigation")).toBeTruthy();
    fireEvent.click(view.getByRole("link", { name: label }));
    await waitFor(() => expect(view.queryByRole("navigation")).toBeNull());
    fireEvent.click(view.getByRole("button", { name: "nav.openMenu" }));
    expect(view.getByRole("navigation")).toBeTruthy();
    view.unmount();
    client.clear();
  });
});