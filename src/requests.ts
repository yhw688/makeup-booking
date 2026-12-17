import { createHash } from "node:crypto";
import { z } from "zod";
import { fail, parseBooking, validDate, localInstant } from "./domain";

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export function bookingIntent(body: unknown, key?: string) {
  const request = parseBooking(body);
  if (key === undefined)
    return { ...request, keyHash: undefined, fingerprint: undefined };
  if (!/^[a-zA-Z0-9_-]{16,128}$/.test(key)) fail("Invalid Idempotency-Key.");
  const { name, email, date, service, starts_at, message } = request;
  // Preserve PR 6 field order for receipts issued before this migration.
  return {
    ...request,
    keyHash: digest(key),
    fingerprint: digest(
      JSON.stringify([name, email, date, service, starts_at, message]),
    ),
  };
}
const settings = z.object({
  duration_minutes: z.number().int().min(15).max(480),
  buffer_minutes: z.number().int().min(0).max(120),
});
export function parseSettings(body: unknown) {
  const parsed = settings.safeParse(body);
  if (!parsed.success) fail("Duration must be 15–480 minutes; buffer 0–120.");
  return parsed.data;
}
const windowSchema = z.object({
  start_time: z.string().default("09:00"),
  end_time: z.string().default("17:00"),
  blocked: z.boolean().default(false),
});
export function parseWindow(date: unknown, body: unknown) {
  const parsed = windowSchema.safeParse(body);
  if (!validDate(date) || !parsed.success) fail("Invalid availability.");
  const { start_time, end_time } = parsed.data;
  if (localInstant(date, start_time) >= localInstant(date, end_time))
    fail("End must be after start on the same date.");
  return { ...parsed.data, date };
}
export function parseStatus(body: unknown) {
  const result = z
    .object({ status: z.enum(["confirmed", "cancelled"]) })
    .safeParse(body);
  if (!result.success) fail("Choose confirmed or cancelled.");
  return result.data.status;
}
export function loginCredentials(body: unknown) {
  const result = z
    .object({
      username: z.string(),
      password: z.string().refine((p) => Buffer.byteLength(p) <= 72),
    })
    .safeParse(body);
  if (!result.success) fail("Invalid credentials.", 401);
  return result.data;
}
export function filters(query: unknown) {
  const result = z
    .object({
      status: z.enum(["pending", "confirmed", "cancelled", ""]).optional(),
      upcoming: z.string().optional(),
    })
    .safeParse(query);
  if (!result.success) fail("Invalid status.");
  return result.data;
}
export function parseMove(body: unknown) {
  const result = z
    .object({
      date: z.string().refine(validDate),
      starts_at: z.string().datetime(),
      revision: z.number().int().nonnegative(),
    })
    .safeParse(body);
  if (!result.success) fail("Provide a date, UTC start and current revision.");
  return result.data;
}
