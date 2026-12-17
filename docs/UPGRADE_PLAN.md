# Engineering upgrade checklist

Base main 719d0bb includes PR 5. Open PR 6 (32f22a0) supplies browser retry keys, SQLite receipts and benchmark. No AGENTS.md. Existing Express, WAL, session store, job leases, Playwright, CI and manual Render configuration remain compatibility targets. Baseline 47 tests passed, 859–966 requests/s on the PR 6 fixture.

- [x] 1. Inject outbox failure and verify atomic retry. Keep independent confirmation race test.
- [x] 2. Compile strict domain contracts and validate at HTTP boundaries.
- [ ] 3. Add pooled PostgreSQL, constraints, migration rehearsal and query plans.
- [ ] 4. Package isolated development stack and verify readiness.
- [ ] 5. Cache availability with version fencing and test outages.
- [ ] 6. Prepare private object storage and delivery without deployment.
- [ ] 7. Exercise mixed workloads, update CI and publish evidence.

Each checkpoint requires targeted local checks. Use synthetic data, fake delivery and local services only. No production cutover. Roll back by switching branches and restoring the corresponding isolated database snapshot.
