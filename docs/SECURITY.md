# Development boundaries

Use synthetic data, blank SendGrid credentials and loopback database ports. Keep local .env files and SQLite snapshots out of Git. Imported session JSON, job metadata and receipts are sensitive. A hashed idempotency key is not authentication. Use high-entropy random keys. Never log bodies, cookies or database URLs.

The disposable PostgreSQL fixture owns its schema for DDL tests. Before any future deployment separate migration privileges from runtime DML, require verified TLS, rotate exposed secrets and rehearse restore with delivery disabled. See the [historical exposure notes](#previously-committed-customer-data-and-secrets). The tracked-file scan does not clean history.

## Local containers

The Compose database credentials and fixture administrator password are public development values. Only the web port is bound to host loopback. Keep the front network local. The Docker context excludes .env files, SQLite databases and Git history. Do not add private files to public/. The signing key is generated in a dedicated volume. Use a fresh project name when isolating experiments. Redis values contain public slots only. Give the cache a private network and a separate instance from durable systems. No production configuration or external mail credentials are needed.

## Authentication and security

1. `GET /api/auth/session` creates a CSRF token in the server session and returns `{authenticated, csrfToken}`.
2. `POST /api/auth/login` takes `{username,password}` and the `X-CSRF-Token` header. Successful login rotates the session ID and token.
3. Send the returned CSRF token with every cookie-authenticated state-changing request, including logout.
4. `POST /api/auth/logout` destroys the database session and clears the cookie.

Sessions expire absolutely after eight hours. Cookies are HttpOnly, SameSite Strict, and Secure in production; local HTTP development needs Secure disabled. No JWT or credential is stored in localStorage. Session payloads contain no password. Login is limited to 10 requests per 15 minutes per IP; booking to 10 per hour; availability to 120 per minute. Limits are per process and reset on restart, suitable for the single-instance deployment. TLS/proxy IP handling must be configured correctly.

All admin APIs require authentication. CSRF is required for admin writes. Exact-origin checks reject cross-origin writes; CORS credential sharing is disabled. Requests are JSON with a 16 KB limit. Names, email addresses, IDs, services, dates, times and notes are validated; SQL parameters are bound. Logs omit request bodies, customer data, session IDs and provider response bodies. Public responses contain only the submitted booking's ID, status and time.

Helmet applies security headers. CSP preserves the existing inline public page scripts/styles and Google Fonts. The new admin scripts use external files and textContent. A future nonce-based CSP can tighten the public page without changing its design. Avoid inserting unescaped HTML into the public page.

## Previously committed customer data and secrets

This branch removes `db/bookings.db`, `db/bookings.db-wal` and `db/bookings.db-shm` **from Git tracking only**. `git rm --cached` retains local files. `.gitignore` excludes SQLite files/sidecars and environment secrets. No customer rows were inspected, printed, migrated or committed during implementation. Production files/settings were not accessed or changed.

Existing public Git history, forks and caches can still contain the old files. Removing current tracking does not erase them. The current source credential-pattern scan is not proof that history or arbitrary credential formats are clean. Separately, the owner should restrict exposure, assess affected data with appropriate privacy advice, rotate any historically exposed credentials, revoke sessions as needed, and decide on customer notifications. If approved later, coordinate a history-cleaning operation and GitHub cached-object removal with collaborators. **No history rewrite is performed or authorized by this PR.** Never paste customer records into an issue or CI log.
