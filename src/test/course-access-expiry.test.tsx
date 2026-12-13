import { act, render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CursoProvider, useCurso } from "../contexts/CursoContext";

vi.mock("@/contexts/AuthContext", () => {
  const auth = { user: { id: "student" }, isAdmin: false, subscribed: true,
    subscriptionEnd: "2026-10-22T11:13:00Z" };
  return { useAuth: () => auth };
});
const presence = vi.hoisted(() => ({ updates: 0 }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  functions: { invoke: async () => ({ error: null }) },
  from: (table: string) => ({
    update: () => { presence.updates += 1; return { eq: async () => ({ error: null }) }; },
    select: () => ({
    order: async () => ({ data: [{ id: "pmto", slug: "pmto", ativo: true }] }),
    eq: async () => ({ data: table === "acessos_curso" ? [{
      curso_id: "pmto", ativo: true, starts_at: "2026-09-21T11:13:00Z", expires_at: "2026-10-21T11:13:00Z",
    }] : [], error: null }),
  }) }),
} }));

function AccessProbe() {
  const { cursos, loading } = useCurso();
  return <div>{loading ? "loading" : cursos.length ? "allowed" : "denied"}</div>;
}
afterEach(() => { cleanup(); vi.useRealTimers(); });
describe("open course session", () => {
  it("removes course access at expiry without logging out or reloading", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-21T11:12:59Z"));
    await act(async () => { render(<CursoProvider><AccessProbe /></CursoProvider>); });
    expect(screen.getByText("allowed")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(1001); });
    expect(screen.getByText("denied")).toBeInTheDocument();
  });

  it("stops marking the student as online once the access has expired", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-21T11:12:59Z"));
    presence.updates = 0;
    await act(async () => { render(<CursoProvider><AccessProbe /></CursoProvider>); });
    expect(presence.updates).toBe(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1001); });
    expect(screen.getByText("denied")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
    expect(presence.updates).toBe(1);
  });
});