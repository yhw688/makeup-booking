# Local PostgreSQL and SQLite compatibility

Use Node 24 and an existing Docker installation. These commands create a fresh, disposable development instance on loopback only. The example password is public and for this fixture only. Use a different port and name if occupied. Configure the admin and session fields per README and leave SendGrid blank.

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

Use only synthetic, offline SQLite snapshots on the upgraded schema. Stop writers and workers. Use the README online backup command on the isolated source, verify integrity and keep the original untouched. Save any existing development target with pg_dump before choosing a fresh target. Apply migrations without seed. Run against localhost booking_dev only.

```sh
npm run db:import -- /absolute/path/synthetic-backup.db
npm run db:import -- /absolute/path/synthetic-backup.db --apply
```

The default rolls back real inserts and transactional sequence restarts. The importer rejects schema drift, nonempty targets, broken foreign keys, count differences and constraint failures. Missing pre-PR6 receipts are allowed. Confirm counts, next IDs, time zones, queue states and authentication before considering a cutover. Keep delivery disabled. An older SQLite schema requires upgrading a disposable copy first. Roll back locally by stopping both processes, unsetting DATABASE_URL including in .env and starting with the preserved DB_PATH. Never run both workers on copied queues. New PostgreSQL writes need reconciliation before any real rollback. Production migration is outside this change.

The importer in src/import.ts uses a read-only source snapshot and compares every returned field with the source during insertion. It checks local dates, window boundaries, receipt hashes, session structure and active lease fields. It restarts the appointment sequence above both the largest imported ID and SQLite's historical AUTOINCREMENT counter. Invalid or incompatible data aborts the whole transaction. An explicit --dry-run is equivalent to omitting --apply. The importer requires the current target schema, an offline source and an empty development target. It does not perform live replication.

## Cache generation

Migration 002 adds a singleton calendar_version row. Statement triggers change its UUID in the same transaction as a calendar edit, so rollbacks leave the old namespace valid. Refreshing a calendar cache after a PostgreSQL snapshot restore requires an empty dedicated cache or a new generation. Redis has no sessions, jobs or authoritative records. See [cache consistency](ARCHITECTURE.md#availability-cache).
