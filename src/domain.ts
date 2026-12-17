import { z } from "zod";
import { DateTime } from "luxon";
export const SERVICES = ["bridal-makeup", "bridal-trial", "event"];
export const ZONE = "America/New_York";
export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export function fail(message: string, status = 400): never {
  throw new HttpError(message, status);
}
export function validDate(date: unknown): date is string {
  return (
    typeof date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    DateTime.fromISO(date, { zone: ZONE }).isValid
  );
}
const booking = z.object({
  name: z.string().max(100).trim().min(1),
  email: z
    .string()
    .max(254)
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/),
  date: z.string().refine(validDate),
  service: z.string().refine((s) => SERVICES.includes(s)),
  starts_at: z.string().optional(),
  message: z.string().max(2000).default(""),
});
export function parseBooking(input: unknown) {
  const result = booking.safeParse(input);
  if (!result.success)
    fail("Please provide a valid name, email, date, service and notes.");
  return result.data;
}
export type BookingRequest = z.infer<typeof booking>;
export interface User {
  username: string;
  admin: boolean;
  expiresAt: number;
}
export type ResponseBody<T> =
  { success: true; data: T } | { success: false; message: string };
export interface Availability {
  date: string;
  start_time: string;
  end_time: string;
  blocked: number;
}
export interface Settings {
  duration_minutes: number;
  buffer_minutes: number;
}
export interface Interval {
  starts_at: number;
  ends_at: number;
  buffer_minutes: number | null;
}
export interface Appointment extends Omit<
  BookingRequest,
  "starts_at" | "message"
> {
  id: number;
  revision: number;
  message: string | null;
  starts_at: number | null;
  ends_at: number | null;
  buffer_minutes: number | null;
  status: "pending" | "confirmed" | "cancelled";
  created_at: string;
}
export interface EmailJob {
  id: number;
  appointment_id: number;
  revision: number;
  due_at: number;
  kind: "received" | "artist" | "confirmed" | "cancelled" | "reminder";
  attempts: number;
  state: "queued" | "processing" | "sent" | "failed" | "cancelled";
}
export function localInstant(date: string, time: string) {
  if (
    !validDate(date) ||
    typeof time !== "string" ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
  )
    fail("Invalid local date or time.");
  const dt = DateTime.fromISO(`${date}T${time}`, { zone: ZONE });
  // Reject spring-forward gaps and fall-back ambiguous wall times rather than guess.
  if (
    !dt.isValid ||
    dt.toFormat("HH:mm") !== time ||
    dt.getPossibleOffsets().length !== 1
  )
    fail("This time is invalid or ambiguous due to daylight saving time.");
  return dt.toMillis();
}
export function computeSlots(
  date: string,
  window: Availability,
  config: Settings,
  conflicts: Interval[],
  now: number,
) {
  const slots = [];
  let start, end;
  try {
    start = localInstant(date, window.start_time);
    end = localInstant(date, window.end_time);
  } catch {
    return [];
  }
  for (
    let t = start;
    t + config.duration_minutes * 60000 <= end;
    t += (config.duration_minutes + config.buffer_minutes) * 60000
  ) {
    const finish = t + config.duration_minutes * 60000;
    if (t <= now) continue;
    if (
      conflicts.some(
        (a) =>
          t < a.ends_at + (a.buffer_minutes ?? config.buffer_minutes) * 60000 &&
          finish + config.buffer_minutes * 60000 > a.starts_at,
      )
    )
      continue;
    slots.push({
      starts_at: new Date(t).toISOString(),
      label: DateTime.fromMillis(t, { zone: ZONE }).toFormat("h:mm a ZZZZ"),
      ends_at: finish,
    });
  }
  return slots;
}
