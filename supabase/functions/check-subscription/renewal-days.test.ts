import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { findApprovedMercadoPagoPayment } from "../_shared/mercadopago-payments.ts";

const NOW = Date.parse("2026-12-04T12:00:00Z");
const PAID = "2026-12-01T12:00:00Z";

async function endFor(payment: Record<string, unknown>) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    results: [{ id: 1, status: "approved", date_approved: PAID, ...payment }],
  }));
  try {
    const match = await findApprovedMercadoPagoPayment("test", ["aluno@example.com"], NOW);
    return match ? Math.round((Date.parse(match.subscription_end) - Date.parse(PAID)) / 86_400_000) : null;
  } finally { globalThis.fetch = originalFetch; }
}

Deno.test("pagamento do plano mensal libera 30 dias a partir do pagamento", async () => {
  assertEquals(await endFor({
    transaction_amount: 39.99, external_reference: "choa-sub-1-pmto-mensal::aluno@example.com",
  }), 30);
});

Deno.test("pagamento do plano anual libera 365 dias a partir do pagamento", async () => {
  assertEquals(await endFor({
    transaction_amount: 549.99, external_reference: "choa-paid-1-cbmto-anual::aluno@example.com",
  }), 365);
});

Deno.test("renovação da assinatura trimestral antiga libera 90 dias", async () => {
  assertEquals(await endFor({
    transaction_amount: 99.99, external_reference: "choa-sub-1-aluno@example.com",
  }), 90);
});

Deno.test("cobrança de validação do cartão não libera acesso", async () => {
  assertEquals(await endFor({
    transaction_amount: 4.99, external_reference: "choa-sub-1-pmto-mensal::aluno@example.com",
  }), null);
});
