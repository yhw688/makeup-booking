import { Connection, Store, atomic, sql, resolve } from "./store";
import { bookingIntent, parseStatus, parseMove } from "./requests";
import { fail, Appointment } from "./domain";
import { requireSlot } from "./scheduling";
import { enqueue, cancelJobs } from "./jobs";
export function submit(
  db: Store,
  now: () => number,
  body: unknown,
  key?: string,
) {
  const {
    name,
    email,
    date,
    service,
    starts_at,
    message,
    keyHash,
    fingerprint,
  } = bookingIntent(body, key);
  return atomic(db, function* (db) {
    if (keyHash && fingerprint) {
      const prior = yield* resolve(
        sql<{ payload_hash: string; appointment_id: number }>(
          db,
          "SELECT payload_hash, appointment_id FROM booking_requests WHERE key_hash=?",
        ).get(keyHash),
      );
      if (prior) {
        if (prior.payload_hash !== fingerprint)
          fail("This key was used for a different request.", 409);
        // Replay the original receipt even after administrative changes.
        return {
          id: prior.appointment_id,
          status: "pending",
          starts_at,
          replay: true,
        };
      }
    }
    const slot = yield* requireSlot(db, date, service, starts_at, now());
    const result = yield* resolve(
      sql<Appointment>(
        db,
        "INSERT INTO appointments(name,email,date,service,message,starts_at,ends_at,buffer_minutes) VALUES(?,?,?,?,?,?,?,?) RETURNING *",
      ).get(
        name.trim(),
        email.trim(),
        date,
        service,
        message,
        slot.starts_at,
        slot.ends_at,
        slot.buffer_minutes,
      ),
    );
    if (!result) throw Error("Missing inserted row");
    const a = result;
    if (keyHash && fingerprint)
      yield sql(
        db,
        "INSERT INTO booking_requests(key_hash,payload_hash,appointment_id) VALUES(?,?,?)",
      ).run(keyHash, fingerprint, a.id);
    yield enqueue(db, a, "received", now());
    yield enqueue(db, a, "artist", now());
    return {
      id: a.id,
      status: a.status,
      starts_at: slot.starts_at,
      replay: false,
    };
  });
}
export function* find(db: Connection, id: number) {
  const row = yield* resolve(
    sql<Appointment>(db, "SELECT * FROM appointments WHERE id=?").get(id),
  );
  if (!row) fail("Appointment not found.", 404);
  return row;
}
function* transition(
  db: Connection,
  id: number,
  status: "confirmed" | "cancelled",
  now: () => number,
) {
  yield cancelJobs(db, id);
  yield sql(
    db,
    "UPDATE appointments SET status=?,revision=revision+1 WHERE id=?",
  ).run(status, id);
  const a = yield* find(db, id);
  yield enqueue(db, a, status, now());
  if (status === "confirmed") {
    if (a.starts_at === null) throw Error("Timed confirmation required");
    yield enqueue(db, a, "reminder", Math.max(now(), a.starts_at - 86400000));
  }
  return a;
}
export function changeStatus(
  db: Store,
  now: () => number,
  id: number,
  body: unknown,
) {
  const status = parseStatus(body);
  return atomic(db, function* (tx) {
    const a = yield* find(tx, id);
    if (a.status === status) return a;
    if (a.status === "cancelled")
      fail(
        "Cancelled appointments cannot be reopened. Create a new request.",
        409,
      );
    if (status === "confirmed") {
      const iso =
        a.starts_at === null
          ? body && typeof body === "object" && "starts_at" in body
            ? body.starts_at
            : undefined
          : new Date(a.starts_at).toISOString();
      const slot = yield* requireSlot(tx, a.date, a.service, iso, now(), id);
      yield sql(
        tx,
        "UPDATE appointments SET starts_at=?,ends_at=?,buffer_minutes=? WHERE id=?",
      ).run(slot.starts_at, slot.ends_at, slot.buffer_minutes, id);
    }
    return yield* transition(tx, id, status, now);
  });
}

export function reschedule(
  db: Store,
  now: () => number,
  id: number,
  body: unknown,
) {
  const move = parseMove(body);
  return atomic(db, function* (tx) {
    const a = yield* find(tx, id);
    if (
      a.status !== "confirmed" ||
      a.starts_at === null ||
      a.starts_at <= now()
    )
      fail("Only future timed confirmations can be moved.", 409);
    if (a.revision !== move.revision)
      fail("Appointment changed. Refresh before moving.", 409);
    if (
      a.date === move.date &&
      new Date(a.starts_at).toISOString() === move.starts_at
    )
      return a;
    const slot = yield* requireSlot(
      tx,
      move.date,
      a.service,
      move.starts_at,
      now(),
      id,
    );
    yield sql(
      tx,
      "UPDATE appointments SET date=?,starts_at=?,ends_at=?,buffer_minutes=? WHERE id=?",
    ).run(move.date, slot.starts_at, slot.ends_at, slot.buffer_minutes, id);
    return yield* transition(tx, id, "confirmed", now);
  });
}
