# API compatibility

The [route table and request fixture](../README.md#api) remain authoritative. Both stores use the same Express router. Send the exact starts_at ISO value from GET /api/availability. A successful POST /api/appointments returns 201 with pending status. Reuse the same optional Idempotency-Key for network retries of one intent. Use 16–128 letters, digits, underscores or hyphens. A matching replay includes Idempotency-Replayed: true. A changed payload or unavailable slot returns 409. Without a key each valid submission is distinct. Receipts have no automatic expiry.

GET /api/auth/session establishes a cookie and CSRF token. Login rotates both. Include the new token in X-CSRF-Token for PATCH /api/appointments/:id/status and other administrative writes. A conflicting confirmation returns 409. Cancelled appointments cannot be reopened. Authentication, same-origin checks and rate limits also apply during retries.

## Atomic administrator rescheduling

PATCH /api/appointments/:id/reschedule requires an authenticated admin cookie and X-CSRF-Token. Fetch the revision from the appointment detail and an exact UTC slot from the target date's availability. Example JSON for a synthetic appointment follows.

```json
{"date":"2030-06-11","starts_at":"2030-06-11T13:00:00.000Z","revision":1}
```

A successful move returns 200 and the updated appointment with the same ID. Only future, timed, confirmed appointments qualify. The service rechecks the window, current duration and buffer under the calendar lock, excludes the original row, increments revision and replaces confirmation and reminder jobs. Repeating the current slot with the current revision is a no-op. Stale revisions, ineligible bookings or unavailable targets return 409. Reload details after a lost response before retrying. Invalid input returns 400. No new UI or customer permissions are introduced. A provider request already in flight cannot be recalled.

GET /api/ready returns 200 when the database settings row is accessible and 503 otherwise. Redis is optional and does not determine readiness. Availability uses server-side caching in configured PostgreSQL environments. The public response and no-store browser policy are unchanged. Every mutation validates its slot directly against the database.
