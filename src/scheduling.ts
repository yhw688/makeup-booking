import { sql, read, resolve, Connection } from "./store";
import {
  Availability,
  Interval,
  Settings,
  SERVICES,
  fail,
  validDate,
  computeSlots,
} from "./domain";
export { localInstant } from "./domain";
const baseQuery =
  "SELECT starts_at,ends_at,buffer_minutes FROM appointments WHERE status='confirmed' AND starts_at IS NOT NULL AND id<>?";
export const rangeQuery =
  baseQuery +
  " AND int8range(starts_at,ends_at+buffer_minutes*60000,'[)') && int8range(?,?,'[)')";
export function settings(db: Connection) {
  return read(db, getSettings(db));
}
function* getSettings(db: Connection) {
  const config = yield* resolve(
    sql<Settings>(db, "SELECT * FROM settings WHERE id=1").get(),
  );
  if (!config) throw Error("Missing settings");
  return config;
}
function* slots(
  db: Connection,
  date: unknown,
  service: unknown,
  now = Date.now(),
  exclude = 0,
) {
  if (
    !validDate(date) ||
    typeof service !== "string" ||
    !SERVICES.includes(service)
  )
    fail("Invalid date or service.");
  const window = yield* resolve(
    sql<Availability>(db, "SELECT * FROM availability WHERE date=?").get(date),
  );
  if (!window || window.blocked) return [];
  const config = yield* getSettings(db);
  // Untimed confirmed legacy records conservatively reserve the entire business date.
  if (
    yield* resolve(
      sql(
        db,
        "SELECT 1 FROM appointments WHERE date=? AND status='confirmed' AND starts_at IS NULL AND id<>?",
      ).get(date, exclude),
    )
  )
    return [];
  // Include adjacent dates for buffers that cross midnight. New York is UTC-4/-5.
  const day = Date.parse(date + "T00:00:00Z");
  const conflicts = yield* resolve(
    "pool" in db
      ? sql<Interval>(db, rangeQuery).all(exclude, day, day + 32 * 3600000)
      : sql<Interval>(db, baseQuery).all(exclude),
  );
  return computeSlots(date, window, config, conflicts, now);
}
export function* requireSlot(
  db: Connection,
  date: string,
  service: string,
  startsAt: unknown,
  now: number,
  exclude = 0,
) {
  if (typeof startsAt !== "string") fail("Choose an available time slot.");
  const slot = (yield* slots(db, date, service, now, exclude)).find(
    (s) => s.starts_at === startsAt,
  );
  if (!slot)
    fail("This slot is no longer available. Please choose another.", 409);
  return {
    starts_at: Date.parse(slot.starts_at),
    ends_at: slot.ends_at,
    buffer_minutes: (yield* getSettings(db)).buffer_minutes,
  };
}
export function available(
  db: Connection,
  date: unknown,
  service: unknown,
  now = Date.now(),
  exclude = 0,
) {
  return read(db, slots(db, date, service, now, exclude));
}
