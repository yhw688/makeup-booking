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
