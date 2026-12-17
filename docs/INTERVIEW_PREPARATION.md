# Interview walkthrough

1. Trace the optional key from public/booking.js to src/requests.ts and the transaction in src/appointments.ts. Explain why comparing slot and email alone would incorrectly merge distinct requests.
2. Show test/retries.test.js. Predict the row counts if the second job insert fails. Explain why the original receipt remains pending even after confirmation.
3. Draw the race between two administrators. Compare SQLite immediate locking with PostgreSQL advisory locking and a partial exclusion constraint. Explain why a unique start time misses two overlapping intervals.
4. Trace test/postgres.test.js from authenticated session through cancellation and two concurrent workers. Distinguish outbox deduplication from provider delivery guarantees.
5. Present the two measurements separately. Explain why a 20,000-row indexed lookup says little about a 100-request local HTTP sample.

6. Explain the difference between optimistic revision checking and the database range constraint. A revision protects one appointment from stale edits. The range constraint protects different appointments from overlapping. Demonstrate both in test/platform.test.js and test/postgres.test.js.
