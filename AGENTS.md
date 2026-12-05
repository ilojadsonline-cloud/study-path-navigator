# Access control
- Use the shared access-validity helpers for client expiry checks; retain full course grants and recompute validity while sessions remain open so a previously valid course cannot stay accessible after its deadline.
- Treat finite, unexpired paid access as resilient to gateway outages; a cached subscription never extends its expiration and authorization remains enforced by server policies.
- Require the course-access server function before service-role weekly-exam operations; resolve the course from the actual exam rather than caller-provided labels to prevent access bypasses.
- Payment webhook delivery and recurring authorization never count as paid renewal dates; use approved payment timestamps and preserve longer existing course grants.
- Derive access days and course from the purchased plan carried by the payment itself (shared plan helpers in `_shared/mercadopago-payments.ts`); never gate real payments on a hard-coded plan price, because prices change.
- Grant paid course access only through `applyPaymentToCourses` (`_shared/course-access.ts`): it stacks plan days on still-valid access and records each payment once in `pagamentos_aplicados`, so replays never add days twice.
- Every course grant carries a finite `expires_at` derived from a plan's days, manual admin grants included (`stackAccessDays` in `src/lib/access-validity.ts`); the owner does not allow open-ended access.
- Build Mercado Pago return URLs only with `resolveReturnOrigin` (`_shared/return-origin.ts`); Mercado Pago rejects preview hosts containing `--`, so unknown origins fall back to the official domain.
- Card checkout uses a one-time Checkout Pro preference (`create-mp-checkout`), not `/preapproval`: Mercado Pago blocks plan-less preapprovals for this app ("This app can't create preapprovals without a plan").
