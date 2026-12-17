# Booking architecture

Previously the Express handlers used better-sqlite3 directly. The browser, authentication, rate limits, manual Render deployment and email provider remain unchanged.

```mermaid
flowchart LR
 Browser --> Express
 Express --> Session
 Express --> Zod --> Calendar
 Calendar --> Store
 Session --> Store
 Worker --> Store
 Store --> SQLite
 Store --> PostgreSQL
 Worker --> SendGrid
```

The two database arrows represent mutually exclusive choices. Production always selects SQLite. Development selects PostgreSQL when DATABASE_URL is set. The pool and validators compile from strict TypeScript into dist. HTTP routing, session storage, SQLite migrations, transaction handling, delivery and both process entry points also compile under strict mode. Browser code, test drivers and maintenance helpers stay in JavaScript. Run npm run typecheck and npm run build after source changes. The browser requires no bundler.

```mermaid
sequenceDiagram
 participant Client
 participant API
 participant DB
 Client->>API: Submit key and booking
 API->>DB: Lock and check digest
 alt Same intent
 DB-->>API: Replay receipt
 else Changed payload
 API-->>Client: 409
 else New booking
 API->>DB: Validate slot and insert pending, receipt and jobs
 DB-->>API: Commit or roll back all
 end
```

```mermaid
sequenceDiagram
 participant A
 participant DB
 participant B
 A->>DB: Lock calendar
 B->>DB: Wait for calendar
 A->>DB: Confirm and commit
 DB-->>B: Grant lock
 B->>DB: Recompute slots
 DB-->>B: Conflict, rollback
```

src/store.ts drives generator steps synchronously within SQLite BEGIN IMMEDIATE and awaits each PostgreSQL statement on its checked-out client. Yield database calls only. Awaiting network delivery inside the lock would stall all confirmations. Failures unwind the enclosing transaction. Retry with the original key after uncertain commits.

```mermaid
flowchart LR
 Commit --> Queued --> Lease --> Delivery
 Delivery --> Sent
 Delivery --> Backoff --> Queued
 Delivery --> Failed
 Lease --> Expired --> Queued
```

Unique appointment, kind and revision prevent duplicate job creation. Lease tokens fence updates. A crash after provider acceptance and before recording success can still duplicate delivery. There is no exactly-once email guarantee.

## Runtime boundaries

The migration started with src/domain.ts and src/requests.ts. Next, database connections and the synchronous and asynchronous statement driver moved behind src/store.ts. Finally src/app.ts, src/server.ts and src/worker.ts switched to the same compiled modules. CommonJS output preserves the test and maintenance entry points. Run npm run build before npm start and rebuild after editing TypeScript. No compiler is needed at runtime.

- src/config.ts checks startup prerequisites. src/http.ts owns authorization, CSRF and error mapping. Body values enter handlers as unknown.
- src/repository.ts binds query filters and calendar settings. src/appointments.ts coordinates booking, status and rescheduling transactions. src/scheduling.ts reads candidate conflicts and src/domain.ts computes slots.
- src/jobs.ts checks the current revision before sending confirmations or reminders. src/mailer.ts accepts an injectable HTTP transport.
- The statement driver has a typed row contract. TypeScript cannot prove that a SQL projection matches that contract. Both database test suites run the real statements.

## Availability cache

Only the public availability GET can use Redis. Keys have the form `studio:slots:v1:<calendar UUID>:<date>:<service>`. Values contain slot times and labels only. A 30-second TTL bounds unused keys. A cache hit still reads one PostgreSQL row, validates the payload and removes elapsed slots using the application clock.

```mermaid
flowchart TD
  Get[GET availability] --> Online{Redis ready?}
  Online -->|No| Compute[Compute from PostgreSQL]
  Online -->|Yes| Version[Read committed calendar UUID]
  Version --> Lookup{Valid cache hit?}
  Lookup -->|Yes| Filter[Remove elapsed slots]
  Lookup -->|Miss| Compute
  Lookup -->|Error| Compute
  Compute -->|Healthy miss| Set[SET under original UUID for 30 seconds]
  Write[Calendar mutation] --> Lock[Lock and validate against DB]
  Lock --> Trigger[Trigger changes UUID in same transaction]
  Trigger --> Commit[Commit data and UUID together]
  Commit --> Version
```

Migration 002 assigns a new random generation on each statement changing appointments, availability or settings. This covers cancellations, reschedules, cross-day buffers, pending inserts, imports and direct SQL edits. Rollback restores the previous UUID. A delayed cache fill writes under the generation it read, so later readers cannot select it after a commit. A read already in progress can still return an old view. Booking, confirmation and moves always recompute without Redis inside the calendar transaction. The GiST constraint remains the final check for timed confirmations.

The generation row serializes writes and invalidates all days, including on pending submissions. This sacrifices hit rate for simple cross-day consistency on one calendar. A larger service could partition by artist and coordinate both dates. Redis has no offline queue, a bounded command queue, 100 ms command deadlines and reconnect backoff. A missing or malformed entry cannot authorize a booking. Database failures remain visible. PostgreSQL is mandatory. Redis is optional. Without REDIS_URL, or on production SQLite, reads use the existing path.

## Background jobs and rate limits

Keep the database outbox. There are two immediate jobs per request and revision-specific confirmations and reminders. The existing unique key, claims, expiry, exponential retry, failed state and cancellation share a database transaction with booking changes. BullMQ would need a relay and consumer deduplication to preserve atomic handoff. No queue bottleneck has been established. Reconsider if queue age or database contention grows. Delivery remains at least once. Provider acceptance just before a crash can still cause duplicates.

The existing per-process IP limits suit the single web process and remain active during cache outages. Multiple replicas would multiply those limits. Before scaling out, evaluate a shared counter with atomic expiry, a separately protected Redis instance and an explicit login failure policy. Do not share authentication counters with an evictable cache.

## Durable email processing

Request submission enqueues a customer receipt and artist alert atomically. Confirmation enqueues confirmation and a reminder due at `starts_at - 24h`. A confirmation less than 24 hours before start schedules an immediate reminder. Cancellation cancels unsent reminders/obsolete confirmations and enqueues a cancellation email. All templates escape user content and include plain text.

A processor claims each due job inside a short database transaction, records a unique claim token and a two-minute lease, then calls SendGrid outside the transaction. It records success only if it still owns that claim. A restart recovers expired leases. Temporary failures, network errors and 429 responses retry after 1, 2, 4 and 8 minutes, with at most five delivery attempts. Other 4xx errors fail immediately. Exhausted jobs remain visible for operator investigation. Each run processes up to 50 jobs with a 30-second admission budget (an in-flight send can add up to 10 seconds).

Confirmed appointment revisions plus unique job keys prevent duplicate scheduling. Repeated normal worker execution does not resend completed jobs; overlapping workers cannot claim the same unexpired job. **SendGrid has no transactional exactly-once delivery with SQLite**: a crash after provider acceptance but before marking sent can cause a duplicate on lease recovery. `custom_args.job_key` aids investigation; it is not a provider idempotency guarantee. Cancellation cannot recall an already in-flight send. `sent` means accepted (202), not inbox delivery. Webhook bounce tracking is outside this change.

After downtime, overdue reminders run when processing resumes, unless the appointment has already begun (then cancelled). Exact 24-hour delivery depends on uptime, scheduler frequency, provider availability and backlog. Monitor `/api/admin/jobs`, heartbeat freshness, failures, and scheduler exit status. For a terminal failed job, resolve configuration/provider errors and reconcile provider activity before an operator-approved manual retry; no automatic endless retry is performed.

## Remaining limits

One administrator, one availability window per date, one shared service duration, no self-service customer cancellation/rescheduling, no MFA/password recovery, no queue retry UI, no delivery webhook, and no distributed rate limiter. The admin list is appropriate for a small business, without pagination. Email transport and Render provisioning must be verified in the owner's environment; mocked tests cannot demonstrate live provider delivery. See the reminder section for crash-window duplicate and cancellation-in-flight limits.
