# Local performance, phases 1–3

On the same Apple Silicon Mac with Node 24.16.0, run `node scripts/benchmark-availability.js` three times after installing dependencies and building. Each process warms up five times, then issues 100 loopback requests with 10 concurrent clients, one synthetic open day, no appointments and in-memory SQLite. The fixture asserts HTTP 200 and nonempty slots. No external destinations or real email.

| Revision | Requests/s | p50 ms | p95 ms |
|---|---|---|---|
| PR 6 at 32f22a0 | 966, 859, 916 | 7.95, 7.30, 8.79 | 22.95, 28.96, 26.12 |
| Phase 3 | 940, 963, 943 | 7.71, 7.50, 8.19 | 24.72, 25.64, 23.61 |

Median throughput was 916 vs 943 requests/s. The ranges overlap. Short runs are sensitive to scheduling, JIT and background processes. No statistically reliable speedup is established. PostgreSQL ran separately during the later measurements. This benchmark does not measure PostgreSQL HTTP throughput.

## PostgreSQL 16 conflict lookup

Follow [database setup](DATABASE_DESIGN.md) and run `npm run db:plans`. The script uses a temporary relation with 20,000 synthetic confirmed intervals spaced a day apart. It analyzes the table and runs EXPLAIN ANALYZE with buffers on the same parameterized range query before and after adding the same exclusion constraint as migration 001. Both plans returned two candidates. The first run per plan is warm-up.

| Plan | Warm-up ms | Execution time ms |
|---|---|---|
| Sequential scan | 4.392 | 4.220, 4.126, 3.930 |
| Bitmap heap scan with GiST | 0.037 | 0.020, 0.018, 0.018 |

The index reduces work for a narrow interval. These are warm database execution times excluding network and planning. Index construction warms pages and adds storage and write costs. Small calendars may favor sequential scans. The sample is synthetic and far larger than this studio's actual volume. No production or distributed load claims follow.

## Follow-up after strict runtime migration

The same PostgreSQL plan script returned two candidates in both cases. After warm-up, sequential scans took 3.614, 3.465 and 3.682 ms. Indexed bitmap heap scans took 0.020, 0.025 and 0.018 ms. The HTTP numbers above describe the earlier phase 3 checkpoint.

## Phase 5 · PostgreSQL with and without Redis

Run `docker compose run --rm --build tests node scripts/benchmark-cache.js`. The manual script uses a local Node 24 container with PostgreSQL 16, Redis 7 and synthetic test schemas. Each trial creates the same calendar with one open date, four available slots, no bookings and a fixed clock. The same Express endpoint and rate limits apply. Each trial warms up with 10 sequential HTTP requests, then times 100 requests with 1 or 10 clients. Three pairs per concurrency alternate cache order. Times include HTTP and JSON parsing over loopback. Each response must be HTTP 200 with four slots and the expected first start.

| Clients | Cache | Requests/s | Mean ms | p50 ms | p95 ms | p99 ms | Timed hits |
|---:|---|---:|---:|---:|---:|---:|---:|
| 1 | Off | 327 | 3.059 | 2.724 | 4.8 | 7.419 | N/A |
| 1 | Redis | 941 | 1.061 | 0.96 | 1.594 | 1.934 | 100 |
| 1 | Redis | 1281 | 0.779 | 0.722 | 1.033 | 1.443 | 100 |
| 1 | Off | 558 | 1.791 | 1.699 | 2.289 | 2.603 | N/A |
| 1 | Off | 605 | 1.652 | 1.523 | 2.065 | 2.625 | N/A |
| 1 | Redis | 1351 | 0.739 | 0.604 | 0.981 | 3.63 | 100 |
| 10 | Off | 944 | 10.066 | 8.624 | 21.46 | 25.889 | N/A |
| 10 | Redis | 2058 | 4.578 | 3.61 | 13.796 | 15.373 | 100 |
| 10 | Redis | 1420 | 6.783 | 4.613 | 15.976 | 19.076 | 100 |
| 10 | Off | 896 | 10.732 | 9.965 | 18.279 | 21.741 | N/A |
| 10 | Off | 920 | 10.342 | 8.766 | 18.538 | 21.997 | N/A |
| 10 | Redis | 2191 | 4.365 | 2.722 | 17.236 | 23.029 | 100 |

At 10 clients, median throughput across three trials rose from 920 to 2,058 requests/s. Median trial p50 changed from 8.766 to 3.610 ms and median trial p95 from 18.538 to 15.976 ms. In the third pair, p99 increased from 21.997 to 23.029 ms. Each run has only 100 samples, making tails sensitive to scheduling. Warm-up and JIT effects are visible in the sequential trials. No cache errors or bypasses occurred during these trials.

All 600 timed cache reads hit. Including warm-up there were 654 hits in 660 lookups (99.1%). This deliberately repeated hot-key scenario shows an upper bound for hit rate. Cold requests pay extra SQL and Redis calls. Real traffic spread over dates, calendar edits, idle periods exceeding 30 seconds and network distance could erase the benefit. At the studio's volume, leaving caching off in production remains reasonable. Do not compare this PostgreSQL fixture to the earlier SQLite benchmark as a database speed test.
