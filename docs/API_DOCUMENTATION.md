# API compatibility

The [route table and request fixture](#route-reference) remain authoritative. Both stores use the same Express router. Send the exact starts_at ISO value from GET /api/availability. A successful POST /api/appointments returns 201 with pending status. Reuse the same optional Idempotency-Key for network retries of one intent. Use 16–128 letters, digits, underscores or hyphens. A matching replay includes Idempotency-Replayed: true. A changed payload or unavailable slot returns 409. Without a key each valid submission is distinct. Receipts have no automatic expiry.

GET /api/auth/session establishes a cookie and CSRF token. Login rotates both. Include the new token in X-CSRF-Token for PATCH /api/appointments/:id/status and other administrative writes. A conflicting confirmation returns 409. Cancelled appointments cannot be reopened. Authentication, same-origin checks and rate limits also apply during retries.

## Atomic administrator rescheduling

PATCH /api/appointments/:id/reschedule requires an authenticated admin cookie and X-CSRF-Token. Fetch the revision from the appointment detail and an exact UTC slot from the target date's availability. Example JSON for a synthetic appointment follows.

```json
{"date":"2030-06-11","starts_at":"2030-06-11T13:00:00.000Z","revision":1}
```

A successful move returns 200 and the updated appointment with the same ID. Only future, timed, confirmed appointments qualify. The service rechecks the window, current duration and buffer under the calendar lock, excludes the original row, increments revision and replaces confirmation and reminder jobs. Repeating the current slot with the current revision is a no-op. Stale revisions, ineligible bookings or unavailable targets return 409. Reload details after a lost response before retrying. Invalid input returns 400. No new UI or customer permissions are introduced. A provider request already in flight cannot be recalled.

GET /api/ready returns 200 when the database settings row is accessible and 503 otherwise. Redis is optional and does not determine readiness. Availability uses server-side caching in configured PostgreSQL environments. The public response and no-store browser policy are unchanged. Every mutation validates its slot directly against the database.

## Route reference

All JSON responses include `success` except health and readiness. Failure responses include a safe `message`. Common errors: 400 invalid input, 401 login required, 403 CSRF/origin failure, 404 missing resource, 409 unavailable slot/invalid transition, 413 oversized request, 429 rate limited. Timestamps for appointment details/jobs are UTC epoch milliseconds; public slot timestamps are ISO UTC strings.

| Method | Path                                              | Access and behavior                                                       |
| ------ | ------------------------------------------------- | ------------------------------------------------------------------------- |
| GET    | `/api/health`                                     | Public database connectivity, no customer details                            |
| GET    | `/api/auth/session`                               | Public session and CSRF bootstrap                                         |
| POST   | `/api/auth/login`                                 | Public + CSRF, rate limited                                               |
| POST   | `/api/auth/logout`                                | Admin + CSRF                                                              |
| GET    | `/api/availability?date=YYYY-MM-DD&service=event` | Public available slots and timezone                                       |
| POST   | `/api/appointments`                               | Public validated booking request                                          |
| GET    | `/api/appointments`                               | Admin list; optional `status=pending\|confirmed\|cancelled`, `upcoming=1` |
| GET    | `/api/appointments/:id`                           | Admin details                                                             |
| PATCH  | `/api/appointments/:id/reschedule`                | Admin + CSRF, [date, starts_at and revision](#atomic-administrator-rescheduling) |
| PATCH  | `/api/appointments/:id/status`                    | Admin + CSRF; `{status:"confirmed"}` or `{status:"cancelled"}`            |
| GET    | `/api/admin/availability`                         | Admin windows and settings                                                |
| PUT    | `/api/admin/availability/:date`                   | Admin + CSRF; `{start_time:"09:00",end_time:"17:00",blocked:false}`       |
| PUT    | `/api/admin/settings`                             | Admin + CSRF; `{duration_minutes:90,buffer_minutes:15}`                   |
| GET    | `/api/admin/jobs`                                 | Admin latest 200 delivery states and worker heartbeat                     |
| POST   | `/api/internal/jobs/run`                          | `Authorization: Bearer WORKER_SECRET`, no admin cookie required           |

Booking body:

```json
{
  "name": "Example Client",
  "email": "client@example.invalid",
  "date": "2030-06-10",
  "service": "event",
  "starts_at": "2030-06-10T13:00:00.000Z",
  "message": "Optional notes"
}
```

Obtain `starts_at` from availability; the example is not a guaranteed slot. Services retain their original IDs: `bridal-makeup`, `bridal-trial`, `event`. **Intentional API changes:** old date-only POSTs now require `starts_at`; administrative endpoints require authentication; transitions back to pending are rejected. The existing public form is updated in the same change.

## Retry-safe appointment requests

POST /api/appointments accepts an optional Idempotency-Key (16–128 ASCII letters, digits, underscores or hyphens). Generate a fresh random key per intended request. The booking page reuses it for unchanged retries on the same page until success. Refreshing or changing the submission can start another request. Unkeyed clients keep the old behavior.

The booking transaction records a hashed key and payload fingerprint with the appointment and both notification jobs. A matching retry returns the original 201 receipt with Idempotency-Replayed: true, even if the appointment has since changed. This is not a live status lookup. Changed valid payloads with the same key return 409. Failed writes roll back together. Keys live as long as their appointment. Rate limits still apply. Different customers can request the same slot pending review.

After building, run `node --test test/retries.test.js` for booking retry cases. Run `node scripts/benchmark-availability.js` for a local HTTP smoke benchmark (5 warmups, 100 reads, concurrency 10, in-memory SQLite, one empty schedule). It checks responses and reports median, p95 and throughput. Do not extrapolate these figures to production or booking writes.
