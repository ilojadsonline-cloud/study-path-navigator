# Access control
- Use the shared access-validity helpers for client expiry checks; retain full course grants and recompute validity while sessions remain open so a previously valid course cannot stay accessible after its deadline.
- Treat finite, unexpired paid access as resilient to gateway outages; a cached subscription never extends its expiration and authorization remains enforced by server policies.
- Require the course-access server function before service-role weekly-exam operations; resolve the course from the actual exam rather than caller-provided labels to prevent access bypasses.
- Payment webhook delivery and recurring authorization never count as paid renewal dates; use approved payment timestamps and preserve longer existing course grants.