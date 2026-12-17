import { sql, Store } from "./store";
import session from "express-session";
declare module "express-session" {
  interface SessionData {
    csrf?: string;
    admin?: boolean;
    expiresAt?: number;
  }
}
type Done = (err?: unknown) => void;
export default class DatabaseStore extends session.Store {
  constructor(
    private db: Store,
    private now = Date.now,
  ) {
    super();
  }
  async get(
    sid: string,
    cb: (err: unknown, data?: session.SessionData | null) => void,
  ) {
    try {
      const row = await sql<{ data: string }>(
        this.db,
        "SELECT * FROM sessions WHERE sid=? AND expires_at>?",
      ).get(sid, this.now());
      cb(null, row ? JSON.parse(row.data) : null);
    } catch (err) {
      cb(err);
    }
  }
  async set(sid: string, data: session.SessionData, cb: Done = () => {}) {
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
        data.expiresAt || this.now() + (data.cookie.originalMaxAge ?? 28800000),
      );
      cb();
    } catch (err) {
      cb(err);
    }
  }
  async destroy(sid: string, cb: Done = () => {}) {
    try {
      await sql(this.db, "DELETE FROM sessions WHERE sid=?").run(sid);
      cb();
    } catch (err) {
      cb(err);
    }
  }
}
