# Engineering upgrade checklist

Base main 719d0bb includes PR 5. Open PR 6 (32f22a0) supplies browser retry keys, SQLite receipts and benchmark. No AGENTS.md. Existing Express, WAL, session store, job leases, Playwright, CI and manual Render configuration remain compatibility targets. Baseline 47 tests passed, 859–966 requests/s on the PR 6 fixture.

- [x] 1. Inject outbox failure and verify atomic retry. Keep independent confirmation race test.
- [x] 2. Compile strict domain contracts and validate at HTTP boundaries.
- [x] 3. Add pooled PostgreSQL, constraints, migration rehearsal and query plans.
- [x] 4. Package isolated development stack and verify readiness.
- [x] 5. Cache availability with version fencing and test outages.
- [ ] 6. Prepare private object storage and delivery without deployment.
- [ ] 7. Exercise mixed workloads, update CI and publish evidence.

Each checkpoint requires targeted local checks. Use synthetic data, fake delivery and local services only. No production cutover. Roll back by switching branches and restoring the corresponding isolated database snapshot.

## Checkpoint after phase 3

- [x] Compile all runtime modules and the importer in strict mode. Split configuration, middleware, repositories and calendar transitions.
- [x] Exercise the same booking, session, worker and retry cases on SQLite and PostgreSQL.
- [x] Protect admin rescheduling against concurrent edits and roll back failed notification replacement.
- [x] Verify import fields, sequence high-water marks and invalid local dates.

Production stays on SQLite. No production cutover or real email verification. Phases 6–7 are deferred. See [measurements](PERFORMANCE_REPORT.md) and check the latest pull request workflow for remote validation.

## Phase 4

Compose startup, migration completion, application readiness, worker heartbeat and 101 tests verified on an isolated local project. See [setup and reset](DOCKER_SETUP.md).

## Phase 5

- [x] Version availability keys in PostgreSQL and expire Redis entries after 30 seconds.
- [x] Exercise invalidation, rollback, elapsed slots and real TCP outage recovery in the 103-test container suite.
- [x] Stop Redis in the isolated stack, compare HTTP responses, submit and replay one synthetic request, reconnect and verify exactly two mock deliveries.
- [x] Record [repeated cache trials](PERFORMANCE_REPORT.md) and document the [outbox and rate limit decisions](ARCHITECTURE.md).

The temporary validation project has been stopped. No production deployment. Next planned work is phase 6, pending a separate request.
