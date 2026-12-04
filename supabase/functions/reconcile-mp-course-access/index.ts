import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { extractPlanSlug, isLegacyQuarterlyPayment, LEGACY_QUARTERLY_PLAN } from "../_shared/mercadopago-payments.ts";
import { applyPaymentToCourses } from "../_shared/course-access.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized.includes("@") ? normalized : null;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "method_not_allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const token = authHeader.slice("Bearer ".length);
  const { data: authData, error: authError } = await admin.auth.getUser(token);
  const user = authData.user;
  if (authError || !user) {
    return new Response(JSON.stringify({ error: "invalid_token" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const emails = new Set<string>();
    const authEmail = normalizeEmail(user.email);
    if (authEmail) emails.add(authEmail);

    const { data: profile } = await admin
      .from("profiles")
      .select("email")
      .eq("user_id", user.id)
      .maybeSingle();
    const profileEmail = normalizeEmail(profile?.email);
    if (profileEmail) emails.add(profileEmail);

    if (emails.size === 0) {
      return new Response(JSON.stringify({ reconciled: false, reason: "no_email" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: events, error: eventsError } = await admin
      .from("payment_events")
      .select("id, email, status, processed_at, payment_id, raw_payload")
      .eq("gateway", "mercadopago")
      .eq("status", "approved")
      .in("email", Array.from(emails))
      .order("processed_at", { ascending: false })
      .limit(20);
    if (eventsError) throw eventsError;

    // Alguns eventos chegam sem a coluna `email` preenchida (ex.: preapproval).
    // Nesses casos o e-mail está embutido no external_reference do pagamento.
    const extraEvents: any[] = [];
    for (const email of emails) {
      const { data: byRef } = await admin
        .from("payment_events")
        .select("id, email, status, processed_at, payment_id, raw_payload")
        .eq("gateway", "mercadopago")
        .eq("status", "approved")
        .is("email", null)
        .ilike("raw_payload->>external_reference", `%${email}%`)
        .order("processed_at", { ascending: false })
        .limit(10);
      if (byRef?.length) extraEvents.push(...byRef);
    }

    // Do mais antigo para o mais recente: cada pagamento soma os dias do
    // pacote ao acesso que ainda estiver válido naquele momento.
    const paidMs = (e: any) => Date.parse(String(e.raw_payload?.date_approved ?? e.raw_payload?.date_created ?? e.processed_at));
    const allEvents = [...(events ?? []), ...extraEvents].sort((a, b) => paidMs(a) - paidMs(b));

    const grants: string[] = [];
    for (const event of allEvents) {
      const raw = event.raw_payload as Record<string, unknown> | null;
      const legacy = isLegacyQuarterlyPayment(raw);
      const planoSlug = extractPlanSlug(raw) ?? (legacy ? LEGACY_QUARTERLY_PLAN.slug : null);
      if (!planoSlug) continue;

      let plano: { slug: string; dias_acesso: number; cursos_slugs: string[] } | null = null;
      if (legacy) {
        plano = LEGACY_QUARTERLY_PLAN;
      } else {
        // O prazo vem do pacote comprado, mesmo que ele não esteja mais à venda.
        const { data } = await admin
          .from("planos")
          .select("slug, dias_acesso, cursos_slugs")
          .eq("slug", planoSlug)
          .maybeSingle();
        plano = data;
      }
      if (!plano?.cursos_slugs?.length) continue;

      // Receiving/replaying a webhook is not a new payment date.
      const paidAtValue = raw?.date_approved ?? raw?.date_created;
      if (!paidAtValue) continue;
      const paidAt = new Date(String(paidAtValue));
      if (!Number.isFinite(paidAt.getTime())) continue;
      const paymentId = String(raw?.id ?? event.payment_id ?? "");
      if (!paymentId) continue;

      const result = await applyPaymentToCourses(admin, {
        userId: user.id,
        paymentId,
        paidAtMs: paidAt.getTime(),
        days: Number(plano.dias_acesso),
        planoSlug: plano.slug,
        cursosSlugs: plano.cursos_slugs,
        origem: "mercadopago_reconciliado",
      });
      grants.push(...result.cursos);
    }

    return new Response(JSON.stringify({ reconciled: grants.length > 0, cursos: [...new Set(grants)] }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("[RECONCILE-MP-COURSE-ACCESS]", error);
    return new Response(JSON.stringify({ error: "reconciliation_failed" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});