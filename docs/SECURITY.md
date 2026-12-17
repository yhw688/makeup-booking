# Development boundaries

Use synthetic data, blank SendGrid credentials and loopback database ports. Keep local .env files and SQLite snapshots out of Git. Imported session JSON, job metadata and receipts are sensitive. A hashed idempotency key is not authentication. Use high-entropy random keys. Never log bodies, cookies or database URLs.

The disposable PostgreSQL fixture owns its schema for DDL tests. Before any future deployment separate migration privileges from runtime DML, require verified TLS, rotate exposed secrets and rehearse restore with delivery disabled. See the [historical exposure notes](../README.md#previously-committed-customer-data-and-secrets). The tracked-file scan does not clean history.

## Local containers

The Compose database credentials and fixture administrator password are public development values. Only the web port is bound to host loopback. Keep the front network local. The Docker context excludes .env files, SQLite databases and Git history. Do not add private files to public/. The signing key is generated in a dedicated volume. Use a fresh project name when isolating experiments. Redis values contain public slots only. Give the cache a private network and a separate instance from durable systems. No production configuration or external mail credentials are needed.
