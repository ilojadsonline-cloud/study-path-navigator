// Regra de renovação: pagamento aprovado libera os dias do pacote comprado.
// Se o aluno ainda tem acesso válido, os dias são somados ao que resta;
// se já venceu, contam a partir da data do pagamento.

const DAY_MS = 86_400_000;

export interface ExistingAccess {
  ativo: boolean;
  expires_at: string | null;
  starts_at?: string | null;
}

/** Novo vencimento em ms; null significa acesso sem prazo (liberação manual), que é mantido. */
export function stackedExpiryMs(
  existing: ExistingAccess | null | undefined, paidAtMs: number, days: number,
): number | null {
  if (existing?.ativo && existing.expires_at === null) return null;
  const currentEnd = existing?.ativo && existing.expires_at ? Date.parse(existing.expires_at) : NaN;
  const base = Number.isFinite(currentEnd) && currentEnd > paidAtMs ? currentEnd : paidAtMs;
  return base + days * DAY_MS;
}

export interface ApplyPaymentInput {
  userId: string;
  paymentId: string;
  paidAtMs: number;
  days: number;
  planoSlug: string;
  cursosSlugs: string[];
  origem: string;
  nowMs?: number;
}

/**
 * Aplica um pagamento aprovado aos cursos do pacote, uma única vez por
 * pagamento (pagamentos_aplicados), somando os dias ao acesso ainda válido.
 * Retorna os cursos com acesso válido e o maior vencimento resultante.
 */
export async function applyPaymentToCourses(
  admin: any, input: ApplyPaymentInput,
): Promise<{ cursos: string[]; maxExpiresMs: number | null }> {
  const nowMs = input.nowMs ?? Date.now();
  const granted: string[] = [];
  let maxExpiresMs: number | null = null;
  if (!input.cursosSlugs.length || !Number.isFinite(input.paidAtMs) || !(input.days > 0)) {
    return { cursos: granted, maxExpiresMs };
  }

  const { data: cursos, error: cursosError } = await admin
    .from("cursos").select("id, slug").in("slug", input.cursosSlugs);
  if (cursosError) throw cursosError;

  for (const curso of cursos ?? []) {
    const { data: existing, error: existingError } = await admin
      .from("acessos_curso").select("ativo, expires_at, starts_at")
      .eq("user_id", input.userId).eq("curso_id", curso.id).maybeSingle();
    if (existingError) throw existingError;

    const track = (expiresAt: string | null | undefined, ativo: boolean | undefined) => {
      if (!ativo) return;
      if (expiresAt === null) { granted.push(curso.slug); return; }
      const ms = expiresAt ? Date.parse(expiresAt) : NaN;
      if (Number.isFinite(ms) && ms > nowMs) {
        granted.push(curso.slug);
        maxExpiresMs = Math.max(maxExpiresMs ?? 0, ms);
      }
    };

    const newEndMs = stackedExpiryMs(existing, input.paidAtMs, input.days);
    const newEndIso = newEndMs === null ? null : new Date(newEndMs).toISOString();

    // Trava de idempotência: o mesmo pagamento nunca soma dias duas vezes.
    const { error: ledgerError } = await admin.from("pagamentos_aplicados").insert({
      payment_id: input.paymentId, curso_id: curso.id, user_id: input.userId,
      plano_slug: input.planoSlug, dias: input.days,
      paid_at: new Date(input.paidAtMs).toISOString(), expires_at_resultante: newEndIso,
    });
    if (ledgerError) {
      if (ledgerError.code === "23505") { track(existing?.expires_at, existing?.ativo); continue; }
      throw ledgerError;
    }

    // Acesso sem prazo é mantido; pagamento cujo prazo já passou não libera nada.
    if (newEndMs === null || newEndMs <= nowMs) { track(existing?.expires_at, existing?.ativo); continue; }

    const stillValid = Boolean(existing?.ativo && existing.expires_at && Date.parse(existing.expires_at) > input.paidAtMs);
    const { error: accessError } = await admin.from("acessos_curso").upsert({
      user_id: input.userId,
      curso_id: curso.id,
      plano_slug: input.planoSlug,
      origem: input.origem,
      starts_at: stillValid && existing?.starts_at ? existing.starts_at : new Date(input.paidAtMs).toISOString(),
      expires_at: newEndIso,
      ativo: true,
    }, { onConflict: "user_id,curso_id" });
    if (accessError) {
      await admin.from("pagamentos_aplicados").delete()
        .eq("payment_id", input.paymentId).eq("curso_id", curso.id);
      throw accessError;
    }
    track(newEndIso, true);
  }
  return { cursos: granted, maxExpiresMs };
}
