import { describe, expect, it } from "vitest";
import { isCourseAccessValid, isPaidCacheValid } from "../lib/access-validity";

const now = Date.parse("2026-10-21T11:13:00Z");
describe("course access expiration", () => {
  it("denies an expired paid course even when ativo remains true", () => {
    expect(isCourseAccessValid({ curso_id: "pmto", ativo: true, expires_at: "2026-10-21T11:12:59Z" }, now)).toBe(false);
  });
  it("denies access at the exact expiration instant", () => {
    expect(isCourseAccessValid({ curso_id: "cbmto", ativo: true, expires_at: "2026-10-21T11:13:00Z" }, now)).toBe(false);
  });
  it("preserves unexpired paid access", () => {
    expect(isCourseAccessValid({ curso_id: "pmto", ativo: true, expires_at: "2026-10-22T11:13:00Z" }, now)).toBe(true);
  });
  it("preserves explicit indefinite grants", () => {
    expect(isCourseAccessValid({ curso_id: "pmto", ativo: true, expires_at: null }, now)).toBe(true);
  });
  it("denies revoked or not-yet-started access", () => {
    expect(isCourseAccessValid({ curso_id: "cbmto", ativo: false, expires_at: null }, now)).toBe(false);
    expect(isCourseAccessValid({ curso_id: "cbmto", ativo: true, starts_at: "2026-10-22T00:00:00Z", expires_at: null }, now)).toBe(false);
  });
  it("does not revive an expired subscription from a fresh cache", () => {
    expect(isPaidCacheValid({ subscribed: true, subscriptionEnd: "2026-10-21T11:12:59Z" }, now)).toBe(false);
    expect(isPaidCacheValid({ subscribed: true, subscriptionEnd: "2026-10-22T11:13:00Z" }, now)).toBe(true);
    expect(isPaidCacheValid({ subscribed: true, subscriptionEnd: null }, now)).toBe(false);
  });
});