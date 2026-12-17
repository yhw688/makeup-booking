# Booking architecture

Previously the Express handlers used better-sqlite3 directly. The browser, authentication, rate limits, manual Render deployment and email provider remain unchanged.

```mermaid
flowchart LR
 Browser --> Express
 Express --> Session
 Express --> Zod --> Calendar
 Calendar --> Store
 Session --> Store
 Worker --> Store
 Store --> SQLite
 Store --> PostgreSQL
 Worker --> SendGrid
```

The two database arrows represent mutually exclusive choices. Production always selects SQLite. Development selects PostgreSQL when DATABASE_URL is set. The pool and validators compile from strict TypeScript into dist. Express, job orchestration and SQLite remain JavaScript. Run npm run typecheck and npm run build after source changes. The browser requires no bundler.

```mermaid
sequenceDiagram
 participant Client
 participant API
 participant DB
 Client->>API: Submit key and booking
 API->>DB: Lock and check digest
 alt Same intent
 DB-->>API: Replay receipt
 else Changed payload
 API-->>Client: 409
 else New booking
 API->>DB: Validate slot and insert pending, receipt and jobs
 DB-->>API: Commit or roll back all
 end
```

```mermaid
sequenceDiagram
 participant A
 participant DB
 participant B
 A->>DB: Lock calendar
 B->>DB: Wait for calendar
 A->>DB: Confirm and commit
 DB-->>B: Grant lock
 B->>DB: Recompute slots
 DB-->>B: Conflict, rollback
```

db/store.js drives generator steps synchronously within SQLite BEGIN IMMEDIATE and awaits each PostgreSQL statement on its checked-out client. Yield database calls only. Awaiting network delivery inside the lock would stall all confirmations. Failures unwind the enclosing transaction. Retry with the original key after uncertain commits.

```mermaid
flowchart LR
 Commit --> Queued --> Lease --> Delivery
 Delivery --> Sent
 Delivery --> Backoff --> Queued
 Delivery --> Failed
 Lease --> Expired --> Queued
```

Unique appointment, kind and revision prevent duplicate job creation. Lease tokens fence updates. A crash after provider acceptance and before recording success can still duplicate delivery. There is no exactly-once email guarantee.
