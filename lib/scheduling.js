const {
  ZONE,
  SERVICES,
  validDate,
  fail,
  localInstant,
  computeSlots,
} = require("../dist/domain");
function settings(db) {
  return db.prepare("SELECT * FROM settings WHERE id=1").get();
}
function available(db, date, service, now = Date.now(), exclude = 0) {
  if (!validDate(date) || !SERVICES.includes(service))
    fail("Invalid date or service.");
  const window = db
    .prepare("SELECT * FROM availability WHERE date=?")
    .get(date);
  if (!window || window.blocked) return [];
  const config = settings(db);
  // Untimed confirmed legacy records conservatively reserve the entire business date.
  if (
    db
      .prepare(
        "SELECT 1 FROM appointments WHERE date=? AND status='confirmed' AND starts_at IS NULL AND id<>?",
      )
      .get(date, exclude)
  )
    return [];
  const conflicts = db
    .prepare(
      "SELECT starts_at,ends_at,buffer_minutes FROM appointments WHERE status='confirmed' AND starts_at IS NOT NULL AND id<>?",
    )
    .all(exclude);
  return computeSlots(date, window, config, conflicts, now);
}
function requireSlot(db, date, service, startsAt, now, exclude = 0) {
  if (typeof startsAt !== "string") fail("Choose an available time slot.");
  const slot = available(db, date, service, now, exclude).find(
    (s) => s.starts_at === startsAt,
  );
  if (!slot)
    fail("This slot is no longer available. Please choose another.", 409);
  return {
    starts_at: Date.parse(slot.starts_at),
    ends_at: slot.ends_at,
    buffer_minutes: settings(db).buffer_minutes,
  };
}
module.exports = {
  ZONE,
  SERVICES,
  validDate,
  localInstant,
  available,
  requireSlot,
  settings,
  fail,
};
