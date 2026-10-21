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