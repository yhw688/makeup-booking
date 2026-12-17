const { sql, read } = require("../db/store");
const {
  ZONE,
  SERVICES,
  validDate,
  fail,
  localInstant,
  computeSlots,
} = require("../dist/domain");
const baseQuery =
  "SELECT starts_at,ends_at,buffer_minutes FROM appointments WHERE status='confirmed' AND starts_at IS NOT NULL AND id<>?";
const rangeQuery =
  baseQuery +
  " AND int8range(starts_at,ends_at+buffer_minutes*60000,'[)') && int8range(?,?,'[)')";
function settings(db) {
  return sql(db, "SELECT * FROM settings WHERE id=1").get();
}
function* slots(db, date, service, now = Date.now(), exclude = 0) {
  if (!validDate(date) || !SERVICES.includes(service))
    fail("Invalid date or service.");
  const window = yield sql(db, "SELECT * FROM availability WHERE date=?").get(
    date,
  );
  if (!window || window.blocked) return [];
  const config = yield settings(db);
  // Untimed confirmed legacy records conservatively reserve the entire business date.
  if (
    yield sql(
      db,
      "SELECT 1 FROM appointments WHERE date=? AND status='confirmed' AND starts_at IS NULL AND id<>?",
    ).get(date, exclude)
  )
    return [];
  // Include adjacent dates for buffers that cross midnight. New York is UTC-4/-5.
  const day = Date.parse(date + "T00:00:00Z");
  const conflicts = yield db.pool
    ? sql(db, rangeQuery).all(exclude, day, day + 32 * 3600000)
    : sql(db, baseQuery).all(exclude);
  return computeSlots(date, window, config, conflicts, now);
}
function* requireSlot(db, date, service, startsAt, now, exclude = 0) {
  if (typeof startsAt !== "string") fail("Choose an available time slot.");
  const slot = (yield* slots(db, date, service, now, exclude)).find(
    (s) => s.starts_at === startsAt,
  );
  if (!slot)
    fail("This slot is no longer available. Please choose another.", 409);
  return {
    starts_at: Date.parse(slot.starts_at),
    ends_at: slot.ends_at,
    buffer_minutes: (yield settings(db)).buffer_minutes,
  };
}
function available(db, ...args) {
  return read(db, slots(db, ...args));
}
module.exports = {
  rangeQuery,
  ZONE,
  SERVICES,
  validDate,
  localInstant,
  available,
  requireSlot,
  settings,
  fail,
};
