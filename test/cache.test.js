const test = require("node:test"),
  assert = require("node:assert/strict");
const { once } = require("node:events");
const net = require("node:net");
const { calendar, date, now, waitUntil, endpoint } = require("./cache-fixture");
const { submit, changeStatus, reschedule } = require("../dist/appointments");
const { available } = require("../dist/scheduling");
const opts = {
  skip: !process.env.TEST_DATABASE_URL || !process.env.TEST_REDIS_URL,
};
const intent = {
  date,
  name: "Fixture",
  email: "fixture@example.invalid",
  service: "event",
  starts_at: "2030-06-10T13:00:00.000Z",
};
test(
  "cache fencing covers edits, elapsed slots, rollback, confirmation, move and cancellation",
  opts,
  async (t) => {
    const { db, cache, close } = await calendar();
    t.after(close);
    const get = (time = now, service = "event") =>
      cache.lookup(db, date, service, time);
    const original = await get();
    assert.equal(JSON.stringify(await get()), JSON.stringify(original));
    assert.equal(cache.stats.hits, 1);
    assert.equal(
      (await get(Date.parse(intent.starts_at))).length,
      original.length - 1,
    );
    await get(now, "bridal-trial");
    assert.equal(cache.stats.misses, 2);
    await assert.rejects(
      db.transaction(async (c) => {
        await c.query("UPDATE availability SET blocked=1");
        throw Error("rollback");
      }),
      /rollback/,
    );
    assert.deepEqual(await get(), original);
    assert.equal(cache.stats.misses, 2);
    const a = await submit(db, () => now, intent);
    const b = await submit(db, () => now, intent);
    assert.deepEqual(await get(), original);
    assert.equal(cache.stats.misses, 3);
    await changeStatus(db, () => now, a.id, { status: "confirmed" });
    assert.deepEqual(await get(), original.slice(1));
    await assert.rejects(
      changeStatus(db, () => now, b.id, { status: "confirmed" }),
      { status: 409 },
    );
    await reschedule(db, () => now, a.id, {
      date,
      starts_at: original[1].starts_at,
      revision: 1,
    });
    assert.equal((await get())[0].starts_at, intent.starts_at);
    await changeStatus(db, () => now, a.id, { status: "cancelled" });
    assert.deepEqual(await get(), original);
    await db.pool.query(
      "UPDATE settings SET duration_minutes=30, buffer_minutes=0",
    );
    assert.equal((await get()).length, 16);
    await db.pool.query("UPDATE availability SET blocked=1");
    assert.deepEqual(await get(), []);
    assert.equal(cache.stats.errors, 0);
  },
);
test(
  "real Redis link loss bypasses cache and reconnects without serving pre-outage entries",
  opts,
  async (t) => {
    const url = endpoint(),
      links = new Set();
    let offline = false;
    const proxy = net
      .createServer((socket) => {
        if (offline) return socket.destroy();
        const upstream = net.connect(Number(url.port || 6379), url.hostname);
        links.add(socket);
        socket
          .on("error", () => socket.destroy())
          .on("close", () => {
            links.delete(socket);
            upstream.destroy();
          });
        upstream
          .on("error", () => socket.destroy())
          .on("close", () => socket.destroy());
        socket.pipe(upstream).pipe(socket);
      })
      .listen(0, "127.0.0.1");
    await once(proxy, "listening");
    t.after(() => {
      for (const s of links) s.destroy();
      proxy.close();
    });
    const { db, cache, close } = await calendar(
      "redis://127.0.0.1:" + proxy.address().port,
    );
    t.after(close);
    const read = () => cache.lookup(db, date, "event", now);
    const first = await read();
    assert.ok(first.length);
    await read();
    assert.equal(cache.stats.hits, 1);
    offline = true;
    for (const s of links) s.destroy();
    await waitUntil(() => !cache.ready());
    await db.pool.query("UPDATE availability SET blocked=1");
    assert.deepEqual(await read(), await available(db, date, "event", now));
    assert.equal(cache.stats.bypasses, 1);
    offline = false;
    await waitUntil(cache.ready);
    assert.deepEqual(await read(), []);
    assert.deepEqual(await read(), []);
    assert.equal(cache.stats.hits, 2);
  },
);
