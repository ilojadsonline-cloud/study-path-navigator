// Pagamento com CARTÃO (crédito/débito) via Checkout Pro do Mercado Pago — pagamento único.
// Desde out/2026 o Mercado Pago recusa, para esta aplicação, assinaturas recorrentes sem plano
// ("This app can't create preapprovals without a plan"), então o cartão usa Preference, como o Pix.
// O acesso é liberado pelo webhook/reconciliação pelos dias do plano comprado (metadata + external_reference).
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { resolveReturnOrigin } from "../_shared/return-origin.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const DEFAULT_PLAN = "pmto-mensal";
const FALLBACK_AMOUNT = 39.99;
const FALLBACK_DAYS = 30;
const log = (s: string, d?: unknown) => console.log(`[MP-CARD] ${s}${d ? " - " + JSON.stringify(d) : ""}`);

const json = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const accessToken = Deno.env.get("MERCADOPAGO_ACCESS_TOKEN");
    if (!accessToken) throw new Error("MERCADOPAGO_ACCESS_TOKEN não configurado");

    let body: any = {};
    try { body = await req.json(); } catch { /* corpo vazio */ }

    const email = String(body?.email || "").trim().toLowerCase();
    const userId = typeof body?.userId === "string" && body.userId.length <= 64 ? body.userId : null;
    const planoSlug = String(body?.planoSlug || DEFAULT_PLAN).trim();

    if (!email) return json({ error: "Informe o email para iniciar o pagamento." }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return json({ error: "Email inválido." }, 400);
    if (!/^[a-z0-9-]{1,60}$/i.test(planoSlug)) return json({ error: "Plano indisponível." }, 400);

    const admin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      { auth: { persistSession: false } },
    );
    const { data: plano } = await admin
      .from("planos")
      .select("slug, nome, preco_centavos, dias_acesso, ativo")
      .eq("slug", planoSlug)
      .maybeSingle();

    if (planoSlug !== DEFAULT_PLAN && (!plano || !plano.ativo)) return json({ error: "Plano indisponível." }, 400);

    // Preço e dias sempre do banco, nunca do navegador.
    const amount = plano ? Number(plano.preco_centavos) / 100 : FALLBACK_AMOUNT;
    const days = plano ? Number(plano.dias_acesso) : FALLBACK_DAYS;
    const title = plano ? `Método CHOA — ${plano.nome}` : "Método CHOA — Acesso Mensal (30 dias)";
    const installments = days >= 360 ? 12 : 1;

    const origin = resolveReturnOrigin(req.headers.get("origin"));
    // Mesmo formato do Pix/Boleto: o webhook lê plano e email daqui.
    const externalReference = `choa-paid-${Date.now()}-${planoSlug}::${email}`;
    const webhookUrl = `${Deno.env.get("SUPABASE_URL") ?? ""}/functions/v1/mercadopago-webhook`;

    const preferencePayload = {
      items: [{ title, quantity: 1, unit_price: amount, currency_id: "BRL" }],
      payer: { email },
      payment_methods: {
        excluded_payment_types: [{ id: "ticket" }, { id: "bank_transfer" }, { id: "atm" }],
        installments,
      },
      back_urls: {
        success: `${origin}/pagamento/sucesso`,
        failure: `${origin}/pagamento/falha`,
        pending: `${origin}/pagamento/pendente`,
      },
      auto_return: "approved",
      notification_url: webhookUrl,
      external_reference: externalReference,
      metadata: {
        email,
        userId,
        plan: planoSlug,
        plano_slug: planoSlug,
        days,
        payment_type: "avulso",
        metodo: "cartao",
      },
      statement_descriptor: "METODOCHOA",
      expires: false,
    };

    log("Criando preference cartão", { email, planoSlug, amount, days, installments });

    const r = await fetch("https://api.mercadopago.com/checkout/preferences", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(preferencePayload),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) {
      log("Erro MP preference cartão", { status: r.status, data });
      return json({
        error: "O Mercado Pago não aceitou o pagamento com cartão. Tente novamente ou use Pix/Boleto.",
        mp_status: r.status,
        mp_message: data?.message ?? null,
        details: data,
      }, 502);
    }

    const checkoutUrl = data?.init_point || data?.sandbox_init_point;
    if (!checkoutUrl) throw new Error("init_point não retornado pelo Mercado Pago");

    log("Preference cartão criada", { preference_id: data?.id });
    return json({ url: checkoutUrl, checkoutUrl, preference_id: data?.id });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log("ERROR", { message: msg });
    return json({ error: msg }, 500);
  }
});
