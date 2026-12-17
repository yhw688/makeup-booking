import { sql, atomic, resolve, Store, Connection } from "./store";
import { Appointment, EmailJob } from "./domain";
import type { Send } from "./mailer";
import crypto from "node:crypto";
export function enqueue(
  db: Connection,
  a: Appointment,
  kind: EmailJob["kind"],
  due: number,
) {
  return sql(
    db,
    "INSERT INTO email_jobs(appointment_id,kind,revision,due_at) VALUES(?,?,?,?) ON CONFLICT(appointment_id,kind,revision) DO NOTHING",
  ).run(a.id, kind, a.revision, due);
}
export function cancelJobs(db: Connection, id: number) {
  return sql(
    db,
    "UPDATE email_jobs SET state='cancelled',token=NULL WHERE appointment_id=? AND kind IN ('confirmed','reminder') AND state IN ('queued','processing')",
  ).run(id);
}
export async function processJobs(
  db: Store,
  send: Send,
  now = Date.now,
  shouldStop = () => false,
) {
  const time = now();
  await sql(
    db,
    "INSERT INTO worker_state VALUES(1,?) ON CONFLICT(id) DO UPDATE SET last_run=excluded.last_run",
  ).run(time);
  await sql(
    db,
    "UPDATE email_jobs SET state='failed',last_error='LEASE_EXHAUSTED' WHERE state='processing' AND lease_until<=? AND attempts>=5",
  ).run(time);
  // Expire old reminders; do not send a reminder after the appointment begins.
  await sql(
    db,
    "UPDATE email_jobs SET state='cancelled',token=NULL WHERE kind='reminder' AND state IN ('queued','processing') AND appointment_id IN (SELECT id FROM appointments WHERE status<>'confirmed' OR starts_at<=? OR starts_at IS NULL)",
  ).run(time);
  const deadline = Date.now() + 30000;
  for (let n = 0; !shouldStop() && n < 50 && Date.now() < deadline; n++) {
    const job = await atomic(db, function* (db) {
      const row = yield* resolve(
        sql<EmailJob>(
          db,
          "SELECT * FROM email_jobs WHERE (state='queued' AND due_at<=?) OR (state='processing' AND lease_until<=? AND attempts<5) ORDER BY due_at,id LIMIT 1" +
            ("pool" in db ? " FOR UPDATE" : ""),
        ).get(now(), now()),
      );
      if (!row) return null;
      const token = crypto.randomUUID();
      yield sql(
        db,
        "UPDATE email_jobs SET state='processing', attempts=attempts+1, lease_until=?,token=? WHERE id=?",
      ).run(now() + 120000, token, row.id);
      return { ...row, attempts: row.attempts + 1, token };
    });
    if (!job) break;
    const a = await sql<Appointment>(
      db,
      "SELECT * FROM appointments WHERE id=?",
    ).get(job.appointment_id);
    if (
      !a ||
      ((job.kind === "confirmed" || job.kind === "reminder") &&
        (a.status !== "confirmed" || a.revision !== job.revision)) ||
      (job.kind === "reminder" &&
        (a.starts_at === null || a.starts_at <= now()))
    ) {
      await sql(
        db,
        "UPDATE email_jobs SET state='cancelled',token=NULL WHERE id=? AND token=?",
      ).run(job.id, job.token);
      continue;
    }
    try {
      await send(
        job.kind,
        a,
        `${job.appointment_id}:${job.kind}:${job.revision}`,
      );
      await sql(
        db,
        "UPDATE email_jobs SET state='sent',sent_at=?,lease_until=NULL,token=NULL WHERE id=? AND token=? AND state='processing'",
      ).run(now(), job.id, job.token);
      console.info(JSON.stringify({ event: "email_sent", job_id: job.id }));
    } catch (err) {
      const code =
        Number(err instanceof Error && "code" in err ? err.code : 0) || 0;
      const permanent = code >= 400 && code < 500 && code !== 429;
      await sql(
        db,
        "UPDATE email_jobs SET state=?,due_at=?,last_error=?,lease_until=NULL,token=NULL WHERE id=? AND token=? AND state='processing'",
      ).run(
        permanent || job.attempts >= 5 ? "failed" : "queued",
        now() + 60000 * 2 ** (job.attempts - 1),
        code ? `HTTP_${code}` : "DELIVERY_FAILED",
        job.id,
        job.token,
      );
      console.error(
        JSON.stringify({
          event: "email_failed",
          job_id: job.id,
          attempt: job.attempts,
        }),
      );
    }
  }
}
