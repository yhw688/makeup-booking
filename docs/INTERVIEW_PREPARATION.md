# Interview walkthrough

1. Trace the optional key from public/booking.js to src/requests.ts and the transaction in lib/app.js. Explain why comparing slot and email alone would incorrectly merge distinct requests.
2. Show test/retries.test.js. Predict the row counts if the second job insert fails. Explain why the original receipt remains pending even after confirmation.
3. Draw the race between two administrators. Compare SQLite immediate locking with PostgreSQL advisory locking and a partial exclusion constraint. Explain why a unique start time misses two overlapping intervals.
4. Trace test/postgres.test.js from authenticated session through cancellation and two concurrent workers. Distinguish outbox deduplication from provider delivery guarantees.
5. Present the two measurements separately. Explain why a 20,000-row indexed lookup says little about a 100-request local HTTP sample.
