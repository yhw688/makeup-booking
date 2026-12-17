// Statements are static SQL. The only question marks are positional parameters.
function sql(db, text) {
  if (!db.pool) return db.prepare(text);
  let n = 0;
  const statement = text.replace(/\?/g, () => "$" + ++n);
  const query = (...params) => db.pool.query(statement, params);
  return {
    get: (...args) => query(...args).then((r) => r.rows[0]),
    all: (...args) => query(...args).then((r) => r.rows),
    run: query,
  };
}
// Drive the same transaction steps synchronously for better-sqlite3 and
// asynchronously on one checked-out PostgreSQL connection.
function atomic(db, steps) {
  if (!db.pool) return db.transaction(() => read(db, steps(db))).immediate();
  return db.transaction((pool) => read({ pool }, steps({ pool })));
}
function connect(config = process.env) {
  if (config.NODE_ENV !== "production" && config.DATABASE_URL)
    return require("../dist/postgres").postgres(config.DATABASE_URL);
  return require("./database").openDatabase(
    config.DB_PATH || "./db/bookings.db",
  );
}
function read(db, it) {
  if (!db.pool) {
    let s = it.next();
    while (!s.done) s = it.next(s.value);
    return s.value;
  }
  return (async () => {
    let s = it.next();
    while (!s.done) s = it.next(await s.value);
    return s.value;
  })();
}
module.exports = { sql, atomic, connect, read };
