const { postgres } = require("../dist/postgres");
const { randomBytes } = require("node:crypto");
async function fixture() {
  const url = new URL(process.env.TEST_DATABASE_URL);
  if (
    !["localhost", "127.0.0.1", "postgres", "test-db"].includes(url.hostname) ||
    url.pathname != "/booking_test" ||
    url.search
  )
    throw Error("Local booking_test required");
  const schema = "run_" + randomBytes(10).toString("hex");
  const root = postgres(url.href);
  await root.pool.query("CREATE SCHEMA " + schema);
  url.searchParams.set("options", "-c search_path=" + schema);
  const db = postgres(url.href);
  const cleanup = async () => {
    await db.close();
    await root.pool.query("DROP SCHEMA " + schema + " CASCADE");
    await root.close();
  };
  try {
    await db.migrate();
    return { db, cleanup, reopen: () => postgres(url.href) };
  } catch (e) {
    await cleanup();
    throw e;
  }
}
module.exports = { fixture };
