# Native setup and operations

For a local demo with simulated email, follow the [Docker guide](DOCKER_SETUP.md). These instructions cover native development and the separate SQLite deployment path.

## Native setup and administrator credentials

Use Node 22 or 24. Node 24 is the deployment reference.

```sh
npm ci
npm run build
cp -n .env.example .env
```

Edit `.env`. Use a **new local database**, never a production database or a database copied from repository history. Ignored database files already on disk are retained; a nonempty legacy database is migrated on first startup. The original repository included customer database files: see the [historical exposure notes](SECURITY.md#previously-committed-customer-data-and-secrets) before handling them.

Generate `SESSION_SECRET` and a separate `WORKER_SECRET` using `openssl rand -hex 32`. Generate a bcrypt password hash (cost 12) using stdin, so the password stays out of arguments and shell history:

```sh
read -s -r password
printf '%s' "$password" | node scripts/hash-password.js
unset password
```

Use a unique password of 12–72 UTF-8 bytes. Put the result in `ADMIN_PASSWORD_HASH` **inside single quotes** in `.env` (bcrypt contains `$`). Put your username in `ADMIN_USERNAME`. Invalid authentication configuration prevents startup. Rotation of `SESSION_SECRET` invalidates every session; do this when changing administrator access. Restart after environment changes.

```sh
npm run dev
# Separate terminal, with the same DB_PATH:
npm run worker
```

Visit `http://localhost:3000/admin.html`, log in and add dated availability. No availability is open by default. Leave SENDGRID_API_KEY blank during development. Local booking saves even without email credentials; delivery attempts fail visibly in the job dashboard. Never use real customer addresses in development.

## Environment

| Variable              | Purpose                                                                   |
| --------------------- | ------------------------------------------------------------------------- |
| `NODE_ENV`            | `development` locally, `production` on Render                             |
| `PORT`                | HTTP port, defaults to 3000; Render supplies it                           |
| `APP_ORIGIN`          | Exact public origin, no trailing slash; HTTPS required in production      |
| `DATABASE_URL` | Optional PostgreSQL connection for development only |
| `REDIS_URL` | Optional availability cache for PostgreSQL development |
| `DB_PATH`             | SQLite filename; use `/var/data/bookings.db` on a mounted Render disk     |
| `ADMIN_USERNAME`      | Single administrator login                                                |
| `ADMIN_PASSWORD_HASH` | bcrypt hash, never a plaintext password                                   |
| `SESSION_SECRET`      | Random secret, at least 32 characters                                     |
| `WORKER_SECRET`       | Separate random secret, at least 32 characters; identical on web and cron |
| `SENDGRID_API_KEY`    | SendGrid Mail Send key                                                    |
| `FROM_EMAIL`          | Verified sender                                                           |
| `ARTIST_EMAIL`        | Internal notification recipient; defaults to sender                       |
| `TRUST_PROXY`         | `1` only behind the trusted Render proxy, `0` locally                     |

Production requires authentication, HTTPS origin, DB path, worker secret and email configuration. There are no embedded production credentials. `.env.example` contains placeholders only.

## Manual Render deployment

Reference configuration is `render.yaml`, with automatic deployments disabled. It uses new review service names so importing it does not silently reconfigure the existing production service. Review values and costs before applying. Do not import a second empty service and assume it contains existing bookings.

1. Freeze booking writes during the cutover. Back up the **live** database, verify integrity, and secure the backup off-service. Capture the current running revision and environment securely. Repository database files are not a source of truth.
2. Use a paid, always-on web service with a persistent disk mounted at `/var/data`. The free sleeping/ephemeral filesystem configuration cannot provide durable SQLite or timely reminders. Do not scale horizontally.
3. Transfer a verified SQLite backup to `/var/data/bookings.db` using secure operator access, with correct ownership. Keep the old database untouched until validation. Setting a new empty DB_PATH without moving the data would hide existing appointments.
4. Set the variables above; use the exact public HTTPS origin, `TRUST_PROXY=1` behind Render, and a verified sender. Keep production auto-deploy off. Build `npm ci && npm run build && npm prune --omit=dev`, start `npm start`, health check `/api/health`.
5. Startup applies the additive migration on the mounted disk. Do not run migration in a pre-deploy job with a different ephemeral filesystem. Verify record counts privately, health, admin login, legacy dates and availability before reopening booking writes.
6. Configure a Render cron service to run `node scripts/trigger-jobs.js` every minute (`* * * * *`), with the web service's `APP_ORIGIN` and the same `WORKER_SECRET`. Its HTTP request invokes processing where the SQLite disk is mounted. Do **not** run `src/worker.ts` against a cron-local database.
7. Exercise email and cancellation with an operator-owned test address before relying on reminders. Alert on failed cron runs, no heartbeat for several minutes, pending backlog and failed jobs. Keep both services' automatic deployment disabled.

Render persistent disks belong to one service; cron jobs cannot mount/access them. A separate Render background worker cannot share the web service disk. That is why the scheduled trigger uses authenticated HTTPS. Outside Render, `npm run worker` or `npm run worker:once` works with the same SQLite file or development PostgreSQL database. A standalone timer is not the production reliability mechanism.

Sources: [Render disks](https://render.com/docs/disks), [cron limitations](https://render.com/docs/cronjobs), [Blueprint configuration](https://render.com/docs/blueprint-spec), [SendGrid Mail Send API](https://www.twilio.com/docs/sendgrid/api-reference/mail-send/mail-send).

## Backup, restore and rollback

Create a consistent SQLite online backup instead of copying only a live WAL-mode `.db` file:

```sh
DB_PATH=/var/data/bookings.db node scripts/backup.js /var/data/backups/booking-backup.db
```

Create the destination directory first; the script refuses to overwrite existing files. Store encrypted copies off the Render disk with restricted access and a retention policy. Check `PRAGMA integrity_check` on a backup and rehearse restore privately. Do not print rows or attach backups to issues/PRs. Backups contain customer data and active sessions; protect them accordingly.

Restore during maintenance with all web/worker processes stopped. Preserve the current database and matching `-wal`/`-shm` files as a secured rollback set. Place a verified standalone backup at a **new** path, update DB_PATH manually, and start the service. Never mix an old backup with current WAL/SHM files. Verify health and counts privately before resuming traffic. Rotating SESSION_SECRET revokes sessions in backups. Restoring an older backup loses later writes and may replay already sent emails; reconcile SendGrid activity/job state before restarting processors. Application rollback alone does not undo new confirmed reservations; prefer a forward fix or maintenance mode over running the old unsecured API against migrated data.

## Validation and CI

```sh
npm ci
npm run build
npm test
npx playwright install chromium
npm run test:e2e
npm run format:check
npm run security:check
npm audit --audit-level=low
```

Tests use temporary databases, synthetic records, fake clocks and mocked email calls. Browser tests use an in-memory database and disabled real transport. They exercise customer booking and administrator confirmation, cancellation, availability, logout and mobile layout. `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` optionally selects an installed Chromium for local testing.

GitHub Actions runs on PRs and pushes to main, on Node 22 and 24. It installs the lockfile, checks formatting/current tracked secrets/data, audits dependencies, runs the backend tests and Chromium workflow. There is no deploy step. The lightweight credential scan checks common key formats and forbidden tracked files, not customer text or full historical secrets. Add organization-level secret scanning/history audit separately as needed.
