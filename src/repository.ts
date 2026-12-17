import { Store, sql, atomic } from "./store";
import { Availability, Appointment, Settings, EmailJob } from "./domain";
import { settings } from "./scheduling";
import type { filters } from "./requests";

export async function calendar(db: Store) {
  return {
    data: await sql<Availability>(
      db,
      "SELECT * FROM availability ORDER BY date",
    ).all(),
    settings: await settings(db),
  };
}
export function updateSettings(db: Store, value: Settings) {
  return atomic(db, function* (tx) {
    yield sql(
      tx,
      "UPDATE settings SET duration_minutes=?,buffer_minutes=? WHERE id=1",
    ).run(value.duration_minutes, value.buffer_minutes);
  });
}
export function updateWindow(
  db: Store,
  value: Omit<Availability, "blocked"> & { blocked: boolean },
) {
  return atomic(db, function* (tx) {
    yield sql(
      tx,
      "INSERT INTO availability VALUES(?,?,?,?) ON CONFLICT(date) DO UPDATE SET start_time=excluded.start_time,end_time=excluded.end_time,blocked=excluded.blocked",
    ).run(value.date, value.start_time, value.end_time, Number(value.blocked));
  });
}
type JobSummary = Omit<EmailJob, "revision"> & { last_error: string | null };
export async function queue(db: Store) {
  return {
    data: await sql<JobSummary>(
      db,
      "SELECT id,appointment_id,kind,state,attempts,due_at,last_error FROM email_jobs ORDER BY id DESC LIMIT 200",
    ).all(),
    worker:
      (await sql<{ id: number; last_run: number }>(
        db,
        "SELECT * FROM worker_state WHERE id=1",
      ).get()) ?? null,
  };
}
export function list(
  db: Store,
  { status, upcoming }: ReturnType<typeof filters>,
  now: number,
) {
  const clauses: string[] = [],
    args: (string | number)[] = [];
  if (status) {
    clauses.push("status=?");
    args.push(status);
  }
  if (upcoming) {
    clauses.push("starts_at>? AND status<>'cancelled'");
    args.push(now);
  }
  const where = clauses.length ? " WHERE " + clauses.join(" AND ") : "";
  return sql<Appointment>(
    db,
    "SELECT * FROM appointments" +
      where +
      " ORDER BY date,starts_at NULLS FIRST,id",
  ).all(...args);
}
export function detail(db: Store, id: number) {
  return sql<Appointment>(db, "SELECT * FROM appointments WHERE id=?").get(id);
}
