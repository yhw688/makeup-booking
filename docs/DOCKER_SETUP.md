# Isolated studio development

Use Docker Engine with Compose v2. From the repository root, start the default development project. No .env file or cloud account is needed.

```sh
docker compose up --build -d --wait
docker compose exec web node dist/import.js seed
docker compose ps
```

Open http://localhost:3000 and http://localhost:3000/admin.html using localhost for the same-origin check. The local fixture login is `studio` with password `local-studio-only`. Set STUDIO_PASSWORD before startup to override it. Change STUDIO_PORT if 3000 is occupied. Use synthetic data only. The host binding is loopback. Never publish this development stack or reuse its public fixture credentials.

The application and worker run as the Node image's non-root user. The runtime contains compiled code, migrations, public assets and runtime dependencies. The separate test target keeps development tools. Compose passes only selected variables. The development server generates a signing secret on first boot in the identity volume, preserving sessions across restarts. The local worker uses a mock transport and records simulated acceptance in its isolated outbox. No SendGrid configuration enters the stack.

```mermaid
flowchart LR
  Browser -->|loopback| Web
  Web --> PG[(PostgreSQL)]
  Web --> Redis[(Disposable slots)]
  Worker --> PG
  Worker --> Mock[Mock delivery]
  PG --> Calendar[(calendar volume)]
  Web --> Identity[(identity volume)]
  Tests --> TestDB[(Temporary PostgreSQL)]
```

PostgreSQL must pass pg_isready before the one-shot migrate service runs. Web and worker start after migration succeeds. A completed migrate container with exit code zero is expected. GET /api/health probes the connection and GET /api/ready requires initialized settings. Worker health checks the last database heartbeat. SIGTERM stops admission of new work and allows active requests and deliveries to finish before closing connections.

## Operations

```sh
docker compose logs --tail=50 web worker migrate
docker compose run --rm migrate
docker compose exec web node dist/import.js seed
docker compose run --rm --build tests
docker compose stop worker
docker compose start worker
docker compose --profile test down
```

Tests run in a separate database on tmpfs with a new schema per PostgreSQL test. To reset safely, stop this project and start with a fresh project name, for example `docker compose -p makeup-studio-clean01 up --build -d --wait`. Use that same -p option for subsequent commands. Old volumes remain untouched. To deliberately discard only that disposable project's data after checking its name and volume list, run `docker compose -p makeup-studio-clean01 --profile test down --volumes`. Do not use global prune. No production directories or volumes are mounted.

For production SQLite, the existing deployment path remains separate. The runtime image requires explicit production configuration, persistent writable DB_PATH and an HTTPS reverse proxy. The development Compose file is not a production manifest.

## Redis and tests

Redis 7 stays on the internal network. Only web connects to it. Cache data is disposable with a 32 MB eviction budget, allkeys-lru and persistence disabled. The worker never needs Redis. The test profile uses its own test-cache and test-db. It cannot send mail through the application transport in these tests.

```sh
docker compose run --rm --build tests
docker compose run --rm --build tests node scripts/benchmark-cache.js
docker compose logs --tail=30 web redis
docker compose stop redis
curl -fsS http://localhost:3000/api/ready
docker compose start redis
docker compose logs --tail=30 web
```

During the outage, reload the booking calendar for a seeded date. The API continues to read PostgreSQL. Look for cache_offline followed by cache_ready after restarting. The automated disconnection test cuts only a test TCP proxy and leaves unrelated Redis connections alone. To disable caching in native local development leave REDIS_URL blank. When upgrading an existing local database, run npm run db:migrate before enabling REDIS_URL. Compose performs this step at startup.
