const { fixture } = require("./fixture");
const { redisCache } = require("../dist/cache");
const { setTimeout: pause } = require("node:timers/promises");
const date = "2030-06-10",
  now = Date.parse("2030-06-01T12:00:00Z");
function endpoint() {
  const url = new URL(process.env.TEST_REDIS_URL);
  if (
    url.protocol !== "redis:" ||
    !["127.0.0.1", "localhost", "test-cache"].includes(url.hostname) ||
    url.search ||
    url.username ||
    url.password
  )
    throw Error("Only local test caches supported");
  return url;
}
async function waitUntil(check) {
  for (let n = 0; n < 200; n++) {
    if (check()) return;
    await pause(50);
  }
  throw Error("Timed out waiting for cache state");
}
async function calendar(url = endpoint().href) {
  const { db, cleanup } = await fixture();
  const cache = redisCache(url);
  const close = async () => {
    cache.close();
    await cleanup();
  };
  try {
    await db.pool.query(
      "INSERT INTO availability VALUES($1,'09:00','17:00',0)",
      [date],
    );
    await waitUntil(cache.ready);
    return { db, cache, close };
  } catch (err) {
    await close();
    throw err;
  }
}
module.exports = { date, now, calendar, waitUntil, endpoint };
