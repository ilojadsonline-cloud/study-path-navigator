import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { summarizeCourseAccess } from "./access-status.ts";
import { getMercadoPagoSubscriptionsByEmail } from "../_shared/mercadopago-payments.ts";

const NOW = Date.parse("2026-12-04T12:00:00Z");
const row = (o: Record<string, unknown>) => ({ user_id: "u1", ativo: true, starts_at: "2026-01-01T00:00:00Z", expires_at: null, ...o } as any);

Deno.test("acesso vencido não conta como ativo, mesmo marcado ativo", () => {
  const s = summarizeCourseAccess([row({ expires_at: "2026-10-11T14:55:34Z" })], NOW);
  assertEquals(s.valid, false);
  assertEquals(s.expired_at, "2026-10-11T14:55:34Z");
});

Deno.test("acesso dentro do prazo conta como ativo com a data de vencimento", () => {
  const s = summarizeCourseAccess([
    row({ expires_at: "2026-10-11T00:00:00Z" }),
    row({ expires_at: "2026-12-18T00:00:00Z" }),
  ], NOW);
  assertEquals(s.valid, true);
  assertEquals(s.expires_at, "2026-12-18T00:00:00Z");
  assertEquals(s.expired_at, null);
});

Deno.test("liberação manual sem prazo conta como ativa", () => {
  const s = summarizeCourseAccess([row({})], NOW);
  assertEquals([s.valid, s.unlimited, s.expires_at], [true, true, null]);
});

Deno.test("acesso removido pelo admin não conta como ativo", () => {
  assertEquals(summarizeCourseAccess([row({ ativo: false })], NOW).valid, false);
});

Deno.test("pagamento antigo do Mercado Pago já vencido não aparece como assinatura", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (() => Promise.resolve(new Response(JSON.stringify({
    results: [{
      id: 1, status: "approved", transaction_amount: 39.99,
      date_approved: "2026-09-20T12:00:00Z", date_created: "2026-09-20T12:00:00Z",
      payer: { email: "aluno@example.com" }, metadata: { plano_slug: "pmto-mensal" },
    }],
    paging: { total: 1, limit: 100, offset: 0 },
  }), { status: 200 }))) as typeof fetch;
  try {
    const found = await getMercadoPagoSubscriptionsByEmail("token", ["aluno@example.com"], NOW);
    assertEquals(found.has("aluno@example.com"), false);
  } finally {
    globalThis.fetch = original;
  }
});
