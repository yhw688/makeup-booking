# Guided exercises

Start with the [local setup](DATABASE_DESIGN.md). Run npm test with TEST_DATABASE_URL configured and check for skipped cases.

1. In test/retries.test.js inspect the SQLite trigger. Trace where the receipt and first job disappear when the second job fails.
2. In src/requests.ts reorder a field only in a disposable experiment. Explain why previously issued fingerprints would stop matching. Compare runtime Zod validation with compile-time types in src/domain.ts.
3. Read db/store.js and src/postgres.ts together. Identify which calls must share a checked-out client. Then trace the direct SQL rejection in test/postgres.test.js and compare plans using npm run db:plans.

Use the [interview prompts](INTERVIEW_PREPARATION.md) to rehearse a concise explanation.
