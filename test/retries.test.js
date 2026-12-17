const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const request = require("supertest");
const { openDatabase } = require("../dist/database");
const { createApp } = require("../dist/app");

const { sql } = require("../dist/store");
for (const pg of [false, true])
  test.describe(
    pg ? "PostgreSQL retries" : "SQLite retries",
    { skip: pg && !process.env.TEST_DATABASE_URL },
    () => {
      async function fixture(t) {
        const isolated = pg ? await require("./fixture").fixture() : null;
        const db = isolated?.db ?? openDatabase(":memory:");
        t.after(isolated?.cleanup ?? (() => db.close()));
        await sql(db, "INSERT INTO availability VALUES(?,?,?,0)").run(
          "2030-01-10",
          "09:00",
          "16:00",
        );
        const app = createApp({
          db,
          now: () => Date.parse("2030-01-01T12:00:00Z"),
          config: {
            SESSION_SECRET: randomUUID(),
            ADMIN_USERNAME: "fixture",
            ADMIN_PASSWORD_HASH: require("bcrypt").hashSync(randomUUID(), 4),
          },
        });
        const post = (key, changes = {}) => {
          const req = request(app).post("/api/appointments");
          if (key) req.set("Idempotency-Key", key);
          return req.send({
            name: "Test",
            email: "test@example.com",
            date: "2030-01-10",
            service: "event",
            starts_at: "2030-01-10T14:00:00.000Z",
            ...changes,
          });
        };
        return { db, post };
      }

      test("eight concurrent retries create one appointment and one pair of jobs", async (t) => {
        const { db, post } = await fixture(t);
        const key = randomUUID();
        const responses = await Promise.all(
          Array.from({ length: 8 }, () => post(key).expect(201)),
        );
        for (const r of responses) assert.deepEqual(r.body, responses[0].body);
        assert.equal(
          responses.filter((r) => r.headers["idempotency-replayed"] === "true")
            .length,
          7,
        );
        assert.equal(
          (await sql(db, "SELECT count(*) AS n FROM appointments").get()).n,
          1,
        );
        assert.equal(
          (await sql(db, "SELECT count(*) AS n FROM email_jobs").get()).n,
          2,
        );
        await sql(db, "UPDATE appointments SET status='confirmed'").run();
        const replay = await post(key).expect(201);
        assert.deepEqual(replay.body, responses[0].body);
        await post(key, { name: "Changed" }).expect(409);
      });

      test("invalid attempts do not consume a key and distinct customers may request the same slot", async (t) => {
        const { post } = await fixture(t);
        const key = randomUUID();
        await post("short").expect(400);
        await post(key, { starts_at: "unavailable" }).expect(409);
        const first = await post(key).expect(201);
        const second = await post(randomUUID(), {
          email: "other@example.com",
        }).expect(201);
        assert.notEqual(first.body.data.id, second.body.data.id);
        await post().expect(201);
      });

      test("second outbox failure rolls back receipt, booking and first job", async (t) => {
        const { db, post } = await fixture(t),
          key = randomUUID();
        if (pg)
          await db.pool.query(
            "ALTER TABLE email_jobs ADD CONSTRAINT fail_artist CHECK(kind<>'artist')",
          );
        else
          db.exec(
            "CREATE TRIGGER fail_artist BEFORE INSERT ON email_jobs WHEN NEW.kind='artist' BEGIN SELECT RAISE(ABORT,'injected'); END",
          );
        await post(key).expect(500);
        for (const table of ["appointments", "booking_requests", "email_jobs"])
          assert.equal(
            (await sql(db, "SELECT count(*) n FROM " + table).get()).n,
            0,
          );
        if (pg)
          await db.pool.query(
            "ALTER TABLE email_jobs DROP CONSTRAINT fail_artist",
          );
        else db.exec("DROP TRIGGER fail_artist");
        await post(key).expect(201);
        await post(key).expect("Idempotency-Replayed", "true").expect(201);
        assert.equal(
          (await sql(db, "SELECT count(*) n FROM email_jobs").get()).n,
          2,
        );
      });
    },
  );
