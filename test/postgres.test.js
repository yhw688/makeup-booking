const test = require("node:test"),
  assert = require("node:assert/strict");
const { fixture } = require("./fixture");
const { randomUUID } = require("node:crypto");
const request = require("supertest");
const { createApp } = require("../dist/app");
const { processJobs } = require("../dist/jobs");
test(
  "PostgreSQL receipts, session, conflict, cancellation and leased jobs",
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const { db, cleanup } = await fixture();
    t.after(cleanup);
    await db.migrate();
    const now = () => Date.parse("2030-01-01");
    const config = {
      SESSION_SECRET: randomUUID(),
      ADMIN_USERNAME: "fixture",
      ADMIN_PASSWORD_HASH: require("bcrypt").hashSync("fixture", 4),
    };
    const app = createApp({ db, config, now });
    const agent = request.agent(app);
    const csrf = "X-CSRF-Token";
    const initial = (await agent.get("/api/auth/session")).body.csrfToken;
    const login = await agent
      .post("/api/auth/login")
      .set(csrf, initial)
      .send({ username: "fixture", password: "fixture" })
      .expect(200);
    const token = login.body.csrfToken;
    await agent
      .put("/api/admin/availability/2030-01-10")
      .set(csrf, token)
      .send({})
      .expect(200);
    const post = (key, name = "fixture") =>
      request(app).post("/api/appointments").set("Idempotency-Key", key).send({
        name,
        email: "fixture@example.invalid",
        date: "2030-01-10",
        service: "event",
        starts_at: "2030-01-10T14:00:00.000Z",
      });
    const key = randomUUID();
    await db.pool.query(
      "ALTER TABLE email_jobs ADD CONSTRAINT simulated_failure CHECK(kind <> 'artist')",
    );
    await post(key).expect(500);
    for (const table of ["appointments", "booking_requests", "email_jobs"])
      assert.equal((await db.pool.query("SELECT * FROM " + table)).rowCount, 0);
    await db.pool.query(
      "ALTER TABLE email_jobs DROP CONSTRAINT simulated_failure",
    );
    const rows = await Promise.all([post(key), post(key), post(randomUUID())]);
    assert.deepEqual(
      rows.map((r) => r.status),
      [201, 201, 201],
    );
    assert.equal(rows[0].body.data.id, rows[1].body.data.id);
    await post(key, "changed").expect(409);
    const patch = (r, status) =>
      agent
        .patch("/api/appointments/" + r.body.data.id + "/status")
        .set(csrf, token)
        .send({ status });
    const pair = rows.slice(1);
    const results = await Promise.all(pair.map((r) => patch(r, "confirmed")));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    await assert.rejects(
      db.pool.query("UPDATE appointments SET status='confirmed'"),
      { code: "23P01" },
    );
    const winner = results.findIndex((r) => r.status === 200);
    await patch(pair[winner], "cancelled").expect(200);
    await patch(pair[1 - winner], "confirmed").expect(200);
    const sent = [];
    await Promise.all(
      [1, 2].map(() => processJobs(db, async (k, a, id) => sent.push(id), now)),
    );
    assert.equal(sent.length, 6);
    assert.equal(new Set(sent).size, 6);
  },
);
test(
  "synthetic SQLite import rolls back by default and restores sequences",
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const { db, cleanup } = await fixture();
    t.after(cleanup);
    const fs = require("node:fs"),
      path = require("node:path");
    const dir = fs.mkdtempSync(
      path.join(require("node:os").tmpdir(), "yh-import-"),
    );
    t.after(() => fs.rmSync(dir, { recursive: true }));
    const file = path.join(dir, "source.db");
    const src = require("../dist/database").openDatabase(file);
    src.exec(
      "INSERT INTO appointments(id,name,email,date,service) VALUES(9,'Fixture','a@example.invalid','2030-01-01','event'); INSERT INTO email_jobs(appointment_id,kind,revision,due_at) VALUES(9,'artist',0,1)",
    );
    src.close();
    const { transfer } = require("../dist/import");
    assert.equal((await transfer(db, file)).email_jobs, 1);
    assert.equal(
      (await db.pool.query("SELECT * FROM appointments")).rowCount,
      0,
    );
    await transfer(db, file, true);
    assert.equal(
      (
        await db.pool.query(
          "INSERT INTO appointments(name,email,date,service) SELECT name,email,date,service FROM appointments RETURNING id",
        )
      ).rows[0].id,
      10,
    );
    await assert.rejects(transfer(db, file, true));
  },
);
test(
  "import rejects mismatched local dates atomically and preserves deleted high IDs",
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const { db, cleanup } = await fixture();
    t.after(cleanup);
    const fs = require("node:fs"),
      path = require("node:path");
    const dir = fs.mkdtempSync(
      path.join(require("node:os").tmpdir(), "studio-sequence-"),
    );
    t.after(() => fs.rmSync(dir, { recursive: true }));
    const file = path.join(dir, "test.db");
    const source = require("../dist/database").openDatabase(file);
    t.after(() => source.close());
    source.exec(
      "INSERT INTO appointments(id,name,email,date,service,starts_at,ends_at,buffer_minutes) VALUES(40,'Fixture','fixture@example.invalid','2030-06-10','event',1,5000000,15)",
    );
    const { transfer } = require("../dist/import");
    await assert.rejects(transfer(db, file, true), /Invalid appointment time/);
    assert.equal((await db.pool.query("SELECT * FROM settings")).rowCount, 1);
    source.exec("DELETE FROM appointments");
    await transfer(db, file, true);
    assert.equal(
      (
        await db.pool.query(
          "INSERT INTO appointments(name,email,date,service) VALUES('Fixture','f@example.invalid','2030-01-01','event') RETURNING id",
        )
      ).rows[0].id,
      41,
    );
  },
);
