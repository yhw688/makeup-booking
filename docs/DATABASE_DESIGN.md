# Local PostgreSQL and SQLite compatibility

Use Node 24 and an existing Docker installation. These commands create a fresh, disposable development instance on loopback only. The example password is public and for this fixture only. Use a different port and name if occupied. Configure the admin and session fields using the [native setup guide](OPERATIONS.md) and leave SendGrid blank.

```sh
npm ci
npm run build
docker run --rm -d --name studio-dev -p 127.0.0.1:55468:5432 -e POSTGRES_PASSWORD=fixture -e POSTGRES_DB=booking_dev postgres:16-alpine
until docker exec studio-dev pg_isready -U postgres -d booking_dev; do sleep 1; done
docker exec studio-dev createdb -U postgres booking_test
export DATABASE_URL=postgres://postgres:fixture@127.0.0.1:55468/booking_dev
export TEST_DATABASE_URL=postgres://postgres:fixture@127.0.0.1:55468/booking_test
npm run db:migrate
npm run db:seed
npm test
npm run db:plans
npm run dev
```

Seed opens the next 14 dates, preserving existing windows. Tests use a fresh random schema in booking_test per fixture and drop only that schema. Without TEST_DATABASE_URL PostgreSQL tests skip. Use the same development URL for the worker in another terminal. Stop only this disposable fixture with `docker stop studio-dev` after saving any work. Its anonymous storage is ephemeral. No production volume is involved.

## Integrity

```mermaid
erDiagram
  appointments ||--o| booking_requests : identifies
  appointments ||--o{ email_jobs : emits
  appointments { int id PK
    bigint starts_at
    bigint ends_at
    int buffer_minutes
    int revision }
  booking_requests { text key_hash PK
    int appointment_id FK
    text payload_hash }
  email_jobs { int id PK
    int appointment_id FK
    text kind
    int revision }
  sessions { text sid PK
    bigint expires_at }
  settings { int id PK }
  availability { text date PK }
  worker_state { int id PK }
```

Dates remain local strings to preserve legacy records. UTC epoch milliseconds keep the wire contract and SQLite comparisons. The int8 parser rejects unsafe integers. America/New_York wall times reject DST gaps and ambiguous offsets. Candidate slots fit inside the window, with buffer permitted past closing. The query retrieves intervals intersecting a conservative 32-hour UTC envelope including next-day buffer. The exact overlap test runs in computeSlots. Untimed confirmed records block their whole local day in application logic.

The partial GiST exclusion constraint protects confirmed timed intervals even from direct SQL writes. The half-open interval includes the stored buffer. Adjacent endpoints can touch. Pending requests can overlap. Cancellation releases capacity. Administrators can move a future timed confirmation in one transaction using the [reschedule endpoint](API_DOCUMENTATION.md). The original row remains reserved until the move commits. A failed move rolls back its job changes. A direct uncoordinated SQL writer could bypass untimed legacy and opening-hour rules.

The pg pool caps each process at ten connections. A transaction owns one client and takes a transaction-scoped advisory lock before calendar writes or short job claims. This coarse lock fits one artist. At larger scale split by artist and lock affected calendars in stable order. Reads can change between statements. Confirmation recomputes under lock. SQL stays explicit so both adapters can share static statements and PostgreSQL can use range operators. A builder improves dynamic filtering but adds dialect abstraction. An ORM would still require custom migrations and locking SQL. Never concatenate request input. The adapter reserves question marks for parameters.

## Import rehearsal and rollback

Use only synthetic, offline SQLite snapshots on the upgraded schema. Stop writers and workers. Use the [online backup command](OPERATIONS.md#backup-restore-and-rollback) on the isolated source, verify integrity and keep the original untouched. Save any existing development target with pg_dump before choosing a fresh target. Apply migrations without seed. Run against localhost booking_dev only.

```sh
npm run db:import -- /absolute/path/synthetic-backup.db
npm run db:import -- /absolute/path/synthetic-backup.db --apply
```

The default rolls back real inserts and transactional sequence restarts. The importer rejects schema drift, nonempty targets, broken foreign keys, count differences and constraint failures. Missing pre-PR6 receipts are allowed. Confirm counts, next IDs, time zones, queue states and authentication before considering a cutover. Keep delivery disabled. An older SQLite schema requires upgrading a disposable copy first. Roll back locally by stopping both processes, unsetting DATABASE_URL including in .env and starting with the preserved DB_PATH. Never run both workers on copied queues. New PostgreSQL writes need reconciliation before any real rollback. Production migration is outside this change.

The importer in src/import.ts uses a read-only source snapshot and compares every returned field with the source during insertion. It checks local dates, window boundaries, receipt hashes, session structure and active lease fields. It restarts the appointment sequence above both the largest imported ID and SQLite's historical AUTOINCREMENT counter. Invalid or incompatible data aborts the whole transaction. An explicit --dry-run is equivalent to omitting --apply. The importer requires the current target schema, an offline source and an empty development target. It does not perform live replication.

## Cache generation

Migration 002 adds a singleton calendar_version row. Statement triggers change its UUID in the same transaction as a calendar edit, so rollbacks leave the old namespace valid. Refreshing a calendar cache after a PostgreSQL snapshot restore requires an empty dedicated cache or a new generation. Redis has no sessions, jobs or authoritative records. See [cache consistency](ARCHITECTURE.md#availability-cache).

## Scheduling rules and legacy records

Business timezone is **America/New_York**, regardless of server timezone. Admin windows use local dates and wall times; API booking choices use explicit ISO UTC instants. Luxon rejects nonexistent spring-forward times and ambiguous fall-back times. Appointments and buffers use elapsed minutes, even across DST transitions. One same-day window per date is supported; overnight windows and recurring weekly rules are not supported.

Duration is 15–480 minutes (default 90); buffer 0–120 minutes (default 15). The last appointment must finish within the configured window. Buffer can extend beyond closing. Slots start at opening and advance by duration + buffer. All services currently share these settings. Past starts are rejected. Changing settings or blocking a date does not move/cancel existing confirmed appointments; pending requests are revalidated at confirmation using current settings.

Pending requests **do not reserve slots**. Multiple customers may request the same time; only one overlapping request can be confirmed. Submission, confirmation and email-job creation run inside SQLite `BEGIN IMMEDIATE` or a PostgreSQL transaction holding the studio advisory lock. Confirmation checks current availability and every confirmed interval, including saved buffers, excluding itself. A conflict rolls back all changes with 409. Cancellation releases the reservation. Allowed transitions are pending → confirmed/cancelled and confirmed → cancelled; repeat identical status is idempotent. Cancelled appointments cannot reopen.

Legacy `date` values retain their exact meaning and remain untouched. Old records gain **NULL** `starts_at`, `ends_at` and `buffer_minutes`; no midnight conversion or inferred time is performed. Legacy pending records can be assigned a returned slot explicitly in the admin detail view before confirmation. Legacy confirmed date-only records conservatively block their entire date and receive no timed reminder. Contact the customer and agree on a time before cancelling/replacing such a confirmed record; automatic time assignment is intentionally unavailable.

## SQLite schema and startup migration

Migration 1 runs atomically on startup and records its version in `schema_migrations`. It creates a new database when needed, or adds columns to the existing appointments table, preserving IDs, statuses, date, creation timestamps, and every original field. A failed transaction rolls back. It does not delete rows, rewrite history, or open/migrate files during builds.

- `appointments`: original fields plus nullable UTC-millisecond start/end, buffer snapshot, and integer revision.
- `availability`: dated local window and blocked flag.
- `settings`: single duration/buffer configuration.
- `sessions`: server session JSON and expiry milliseconds.
- `email_jobs`: appointment FK, kind, revision, due time, state, attempts, lease ownership token, safe error code and sent time. `(appointment_id,kind,revision)` is unique.
- `worker_state`: latest processor heartbeat.

Existing `created_at` strings remain in their original SQLite UTC format; new scheduling/job/session timestamps are UTC milliseconds. There is no destructive down migration. Before a production upgrade, take and verify a consistent backup and rehearse the migration on a securely held copy outside this repository. Tests use synthetic legacy fixtures, never real customer data.
