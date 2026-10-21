import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { findActiveMercadoPagoPreapproval } from "../_shared/mercadopago-payments.ts";

Deno.test("authorized agreement without a charge never grants paid access", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ results: [{
    id: "unpaid", status: "authorized", next_payment_date: new Date(Date.now() + 86400000).toISOString(),
    summarized: { charged_quantity: 0 },
  }] }));
  try {
    assertEquals(await findActiveMercadoPagoPreapproval("test", ["expiry@example.com"]), null);
  } finally { globalThis.fetch = originalFetch; }
});

Deno.test("an old charge with overdue next payment does not renew access", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ results: [{
    id: "overdue", status: "authorized", next_payment_date: new Date(Date.now() - 86400000).toISOString(),
    summarized: { charged_quantity: 1 },
  }] }));
  try {
    assertEquals(await findActiveMercadoPagoPreapproval("test", ["expiry@example.com"]), null);
  } finally { globalThis.fetch = originalFetch; }
});