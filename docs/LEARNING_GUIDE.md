# Guided exercises

Start with the [local setup](DATABASE_DESIGN.md). Run npm test with TEST_DATABASE_URL configured and check for skipped cases.

1. In test/retries.test.js inspect the SQLite trigger. Trace where the receipt and first job disappear when the second job fails.
2. In src/requests.ts reorder a field only in a disposable experiment. Explain why previously issued fingerprints would stop matching. Compare runtime Zod validation with compile-time types in src/domain.ts.
3. Read src/store.ts and src/postgres.ts together. Identify which calls must share a checked-out client. Then trace the direct SQL rejection in test/postgres.test.js and compare plans using npm run db:plans.

Use the [interview prompts](INTERVIEW_PREPARATION.md) to rehearse a concise explanation.

4. Follow src/app.ts → src/appointments.ts → src/jobs.ts. In test/platform.test.js, find the replacement reminder failure. Predict the appointment revision and the state of its original reminder before running the test on both stores.

## Container and cache lab

Start with [Docker setup](DOCKER_SETUP.md). Compare the build and runtime stages, then inspect the dependency conditions in compose.yaml. Stop Redis and read a seeded date. Follow test/cache.test.js to see how a calendar change during an outage is handled. Read db/migrations/002.sql alongside src/cache.ts. Run the [benchmark](PERFORMANCE_REPORT.md) and explain which database call remains on every hit.
