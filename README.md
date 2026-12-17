# OrlandoYHMakeup · Makeup Appointment Platform

A booking platform I built for my independent makeup business in Orlando. Clients choose a service and request a time online. I review requests, manage availability, and confirm appointments from an admin dashboard.

**Business impact** · The studio handles **50+ appointments a year**. Based on my experience running the business, average booking time fell from **15 minutes to under 2 minutes**.

[Run locally](#run-locally) · [Architecture](#architecture) · [Engineering decisions](#engineering-decisions) · [Tests and performance](#tests-and-performance) · [Documentation](#documentation)

> **Deployment status** · This branch contains the [engineering upgrades in PR #7](https://github.com/yhw688/makeup-booking/pull/7). The local stack uses PostgreSQL and Redis. Production remains on SQLite.

## Run locally

Install Docker with Compose v2 and start Docker Desktop if you use a Mac. No cloud account, email credentials, or environment file is required.

```sh
git clone --branch codex/platform-upgrade https://github.com/yhw688/makeup-booking.git
cd makeup-booking
docker compose up --build -d --wait
docker compose exec web node dist/import.js seed
```

The seed command opens the next 14 days. Use fictional client details. The local worker simulates email delivery.

### Try a booking

1. Open the [customer website](http://localhost:3000), choose a service and time, and submit a request.
2. Open the [admin dashboard](http://localhost:3000/admin.html). The local demo username is `studio` and the password is `local-studio-only`.
3. Confirm the pending request. Reload the customer calendar to see the reserved slot disappear.
4. Cancel the appointment in the dashboard and check that the slot becomes available again.

To stop the stack and keep your local data, run `docker compose --profile test down`. For port changes, logs, or a fresh database, see the [Docker guide](docs/DOCKER_SETUP.md).

## Architecture

The local stack runs the web server and email worker as separate processes. Both use PostgreSQL. Only the web server reads Redis.

```mermaid
flowchart LR
    Client[Customer website] --> API[Express API]
    Admin[Admin dashboard] --> API
    API -->|Bookings and sessions| DB[(PostgreSQL)]
    API -->|Availability reads| Cache[(Redis)]
    Worker[Email worker] -->|Claim and update jobs| DB
    Worker --> Mock[Simulated email]
```

| Layer | Technology |
| --- | --- |
| Customer and admin interfaces | HTML, CSS, JavaScript |
| API and validation | Node.js, TypeScript, Express, Zod |
| Data and caching | PostgreSQL 16, node-postgres, SQLite, better-sqlite3, Redis 7 |
| Authentication | Express Session, bcrypt, CSRF tokens |
| Notifications | Database-backed job queue, SendGrid adapter |
| Development and CI | Docker Compose, Node.js test runner, Supertest, Playwright, GitHub Actions |

## Engineering decisions

**Two clients can request the same time. Only one can be confirmed.** The artist can review overlapping pending requests. Confirmation rechecks the calendar inside a transaction. PostgreSQL also enforces a GiST exclusion constraint that includes the service duration and cleanup buffer. [Scheduling rules and schema](docs/DATABASE_DESIGN.md)

| What could go wrong? | How the platform handles it |
| --- | --- |
| A client retries after losing the response | An idempotency key returns the original receipt without creating another appointment or email job. [Booking transaction](src/appointments.ts) |
| Two admin sessions edit the same appointment | The rescheduling API checks the current revision. The time change and replacement reminders commit together. [API example](docs/API_DOCUMENTATION.md#atomic-administrator-rescheduling) |
| A calendar edit makes cached slots stale | A database trigger changes the cache version. If Redis is offline, the API reads PostgreSQL directly. [Cache design](docs/ARCHITECTURE.md#availability-cache) |
| The worker stops during delivery | Expiring leases let another run recover unfinished jobs. A crash after provider acceptance can still cause duplicate delivery. [Worker implementation](src/jobs.ts) |

## Tests and performance

Run the backend suite and the optional cache benchmark against isolated test services.

```sh
docker compose run --rm --build tests
docker compose run --rm --build tests node scripts/benchmark-cache.js
```

The [verified CI run](https://github.com/yhw688/makeup-booking/actions/runs/50139367954) passed on Node.js 22 and 24. Local checks passed **103 backend tests** and **one Playwright browser workflow** covering customer booking and administration.

### Local availability benchmark

Ten concurrent clients repeatedly queried the same date and service. Each value below is the median of three runs, with 100 timed requests per run.

| Metric | PostgreSQL alone | PostgreSQL with Redis |
| --- | ---: | ---: |
| Requests per second | 920 | 2,058 |
| Median latency | 8.77 ms | 3.61 ms |
| 95th percentile latency | 18.54 ms | 15.98 ms |

Throughput reached **2.24×** the uncached result in this warm-cache test. Real clients may browse different dates or return after entries expire. The [performance report](docs/PERFORMANCE_REPORT.md) includes individual runs, tail latency, and database query plans.

## Documentation

| I want to… | Start here |
| --- | --- |
| Run or troubleshoot the project | [Docker Compose](docs/DOCKER_SETUP.md) · [Native setup and operations](docs/OPERATIONS.md) |
| Explore requests and scheduling rules | [API reference](docs/API_DOCUMENTATION.md) · [Database design](docs/DATABASE_DESIGN.md) |
| Understand reliability and trade-offs | [System architecture](docs/ARCHITECTURE.md) · [Performance report](docs/PERFORMANCE_REPORT.md) |
| Review security or restore a backup | [Security](docs/SECURITY.md) · [Historical data exposure](docs/SECURITY.md#previously-committed-customer-data-and-secrets) · [Backup and rollback](docs/OPERATIONS.md#backup-restore-and-rollback) |
| Follow the engineering work | [Upgrade checklist](docs/UPGRADE_PLAN.md) · [Learning guide](docs/LEARNING_GUIDE.md) |
