const { sql } = require("../db/store");
const session = require("express-session");
class DatabaseStore extends session.Store {
  constructor(db, now = Date.now) {
    super();
    this.db = db;
    this.now = now;
  }
  async get(sid, cb) {
    try {
      const row = await sql(
        this.db,
        "SELECT * FROM sessions WHERE sid=? AND expires_at>?",
      ).get(sid, this.now());
      cb(null, row ? JSON.parse(row.data) : null);
    } catch (err) {
      cb(err);
    }
  }
  async set(sid, data, cb = () => {}) {
    try {
      await sql(this.db, "DELETE FROM sessions WHERE expires_at<=?").run(
        this.now(),
      );
      await sql(
        this.db,
        "INSERT INTO sessions VALUES(?,?,?) ON CONFLICT(sid) DO UPDATE SET data=excluded.data,expires_at=excluded.expires_at",
      ).run(
        sid,
        JSON.stringify(data),
        data.expiresAt || this.now() + data.cookie.originalMaxAge,
      );
      cb();
    } catch (err) {
      cb(err);
    }
  }
  async destroy(sid, cb = () => {}) {
    try {
      await sql(this.db, "DELETE FROM sessions WHERE sid=?").run(sid);
      cb();
    } catch (err) {
      cb(err);
    }
  }
}
module.exports = DatabaseStore;
