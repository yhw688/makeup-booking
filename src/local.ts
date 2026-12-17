import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import bcrypt from "bcrypt";
import { deliver, Send } from "./mailer";

// Compose supplies a fixed, private development database and no provider secrets.
export function localMode(env: NodeJS.ProcessEnv) {
  if (env.STUDIO_LOCAL !== "1") return false;
  if (
    env.NODE_ENV !== "development" ||
    env.SENDGRID_API_KEY ||
    !env.DATABASE_URL ||
    new URL(env.DATABASE_URL).host !== "postgres:5432" ||
    new URL(env.DATABASE_URL).pathname !== "/booking_dev"
  )
    throw Error("Invalid local configuration");
  return true;
}
export function webConfig(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (!localMode(env)) return env;
  const file = "/app/local/session";
  try {
    writeFileSync(file, randomBytes(32).toString("hex"), {
      flag: "wx",
      mode: 0o600,
    });
  } catch (e) {
    if (!(e instanceof Error && "code" in e && e.code === "EEXIST")) throw e;
  }
  return {
    ...env,
    SESSION_SECRET: readFileSync(file, "utf8"),
    ADMIN_USERNAME: "studio",
    ADMIN_PASSWORD_HASH: bcrypt.hashSync(
      env.STUDIO_PASSWORD || "local-studio-only",
      12,
    ),
  };
}
export function transport(env: NodeJS.ProcessEnv): Send {
  if (!localMode(env)) return deliver;
  return async (kind) => {
    console.info(JSON.stringify({ event: "mock_delivery", kind }));
  };
}
