export interface CourseAccess {
  curso_id: string;
  ativo: boolean;
  starts_at?: string | null;
  expires_at: string | null;
}

export function isCourseAccessValid(access: CourseAccess, nowMs = Date.now()): boolean {
  if (!access.ativo) return false;
  if (access.starts_at && !(Date.parse(access.starts_at) <= nowMs)) return false;
  return access.expires_at === null || Date.parse(access.expires_at) > nowMs;
}

export function isPaidCacheValid(cache: {
  subscribed?: boolean;
  isTrial?: boolean;
  trialExpired?: boolean;
  subscriptionEnd?: string | null;
} | null, nowMs = Date.now()): boolean {
  return Boolean(cache?.subscribed && cache.isTrial !== true && cache.trialExpired !== true
    && cache.subscriptionEnd && Date.parse(cache.subscriptionEnd) > nowMs);
}

const DAY_MS = 86_400_000;

/**
 * Vencimento de uma liberação por pacote de dias. Todo acesso tem prazo:
 * se ainda há acesso válido, os dias somam ao que resta; senão contam de `fromMs`.
 */
export function stackAccessDays(
  existing: { ativo: boolean; expires_at: string | null } | null | undefined,
  fromMs: number,
  days: number,
): string {
  const currentEnd = existing?.ativo && existing.expires_at ? Date.parse(existing.expires_at) : NaN;
  const base = Number.isFinite(currentEnd) && currentEnd > fromMs ? currentEnd : fromMs;
  return new Date(base + days * DAY_MS).toISOString();
}
