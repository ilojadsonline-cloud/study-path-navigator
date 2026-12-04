import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { applyPaymentToCourses, stackedExpiryMs } from "../_shared/course-access.ts";

const DAY = 86_400_000;
const PAID = Date.parse("2026-12-04T12:00:00Z");

Deno.test("pagou antes de vencer: os dias do pacote somam ao que ainda resta", () => {
  const existing = { ativo: true, expires_at: new Date(PAID + 10 * DAY).toISOString() };
  assertEquals(stackedExpiryMs(existing, PAID, 30), PAID + 40 * DAY);
});

Deno.test("pagou depois de vencer: os dias contam a partir do pagamento", () => {
  const existing = { ativo: true, expires_at: new Date(PAID - 5 * DAY).toISOString() };
  assertEquals(stackedExpiryMs(existing, PAID, 30), PAID + 30 * DAY);
  assertEquals(stackedExpiryMs(null, PAID, 365), PAID + 365 * DAY);
});

Deno.test("acesso revogado não soma dias antigos; não existe acesso sem prazo", () => {
  const revoked = { ativo: false, expires_at: new Date(PAID + 10 * DAY).toISOString() };
  assertEquals(stackedExpiryMs(revoked, PAID, 30), PAID + 30 * DAY);
  assertEquals(stackedExpiryMs({ ativo: true, expires_at: null }, PAID, 30), PAID + 30 * DAY);
});

// Banco em memória mínimo para exercitar a regra de ponta a ponta.
function fakeAdmin(access: Record<string, unknown> | null) {
  const state = { access, ledger: new Set<string>() };
  const admin = {
    state,
    from(table: string) {
      if (table === "cursos") {
        return { select: () => ({ in: async () => ({ data: [{ id: "c1", slug: "pmto" }], error: null }) }) };
      }
      if (table === "acessos_curso") {
        return {
          select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.access, error: null }) }) }) }),
          upsert: async (row: Record<string, unknown>) => { state.access = row; return { error: null }; },
        };
      }
      return {
        insert: async (row: { payment_id: string; curso_id: string }) => {
          const key = `${row.payment_id}:${row.curso_id}`;
          if (state.ledger.has(key)) return { error: { code: "23505" } };
          state.ledger.add(key);
          return { error: null };
        },
      };
    },
  };
  return admin;
}

Deno.test("o mesmo pagamento nunca soma dias duas vezes", async () => {
  const admin = fakeAdmin({ ativo: true, starts_at: "2026-11-14T12:00:00Z", expires_at: new Date(PAID + 10 * DAY).toISOString() });
  const input = {
    userId: "u1", paymentId: "p1", paidAtMs: PAID, days: 30, planoSlug: "pmto-mensal",
    cursosSlugs: ["pmto"], origem: "mercadopago", nowMs: PAID,
  };
  const first = await applyPaymentToCourses(admin, input);
  assertEquals(first.maxExpiresMs, PAID + 40 * DAY);
  const replay = await applyPaymentToCourses(admin, input);
  assertEquals(replay.maxExpiresMs, PAID + 40 * DAY);
  assertEquals(Date.parse(String(admin.state.access?.expires_at)), PAID + 40 * DAY);

  const second = await applyPaymentToCourses(admin, { ...input, paymentId: "p2" });
  assertEquals(second.maxExpiresMs, PAID + 70 * DAY);
});
