# API compatibility

The [route table and request fixture](../README.md#api) remain authoritative. Both stores use the same Express router. Send the exact starts_at ISO value from GET /api/availability. A successful POST /api/appointments returns 201 with pending status. Reuse the same optional Idempotency-Key for network retries of one intent. Use 16–128 letters, digits, underscores or hyphens. A matching replay includes Idempotency-Replayed: true. A changed payload or unavailable slot returns 409. Without a key each valid submission is distinct. Receipts have no automatic expiry.

GET /api/auth/session establishes a cookie and CSRF token. Login rotates both. Include the new token in X-CSRF-Token for PATCH /api/appointments/:id/status and other administrative writes. A conflicting confirmation returns 409. Cancelled appointments cannot be reopened. Authentication, same-origin checks and rate limits also apply during retries.
