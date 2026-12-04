// Situação real de acesso do aluno, calculada a partir de acessos_curso
// (fonte da verdade). O painel admin nunca deve mostrar "ativo" para quem
// só tem acessos vencidos.
export interface CourseAccessRow {
  user_id: string;
  ativo: boolean;
  starts_at?: string | null;
  expires_at: string | null;
  origem?: string | null;
}

export interface CourseAccessSummary {
  has_rows: boolean;
  valid: boolean;
  /** Acesso válido sem data de vencimento (liberação manual). */
  unlimited: boolean;
  /** Maior vencimento entre os acessos válidos (null quando sem prazo). */
  expires_at: string | null;
  starts_at: string | null;
  /** Vencimento mais recente quando não há nenhum acesso válido. */
  expired_at: string | null;
  origem: string | null;
}

export function isCourseRowValid(row: CourseAccessRow, nowMs: number): boolean {
  if (!row.ativo) return false;
  if (row.starts_at && Date.parse(row.starts_at) > nowMs) return false;
  if (row.expires_at === null || row.expires_at === undefined) return true;
  const end = Date.parse(row.expires_at);
  return Number.isFinite(end) && end > nowMs;
}

export function summarizeCourseAccess(rows: CourseAccessRow[], nowMs: number): CourseAccessSummary {
  const summary: CourseAccessSummary = {
    has_rows: rows.length > 0, valid: false, unlimited: false,
    expires_at: null, starts_at: null, expired_at: null, origem: null,
  };
  let bestEnd = -Infinity;
  let lastExpired = -Infinity;
  for (const row of rows) {
    if (isCourseRowValid(row, nowMs)) {
      summary.valid = true;
      const end = row.expires_at ? Date.parse(row.expires_at) : Infinity;
      if (end > bestEnd) {
        bestEnd = end;
        summary.unlimited = end === Infinity;
        summary.expires_at = row.expires_at ?? null;
        summary.starts_at = row.starts_at ?? null;
        summary.origem = row.origem ?? null;
      }
    } else if (row.expires_at) {
      const end = Date.parse(row.expires_at);
      if (Number.isFinite(end) && end > lastExpired) {
        lastExpired = end;
        summary.expired_at = row.expires_at;
      }
    }
  }
  if (summary.valid) summary.expired_at = null;
  return summary;
}

export function groupCourseAccess(rows: CourseAccessRow[], nowMs: number): Map<string, CourseAccessSummary> {
  const byUser = new Map<string, CourseAccessRow[]>();
  for (const row of rows) {
    const list = byUser.get(row.user_id) ?? [];
    list.push(row);
    byUser.set(row.user_id, list);
  }
  const out = new Map<string, CourseAccessSummary>();
  for (const [userId, list] of byUser) out.set(userId, summarizeCourseAccess(list, nowMs));
  return out;
}
