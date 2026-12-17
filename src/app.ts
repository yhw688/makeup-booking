import type { AvailabilityCache } from "./cache";
import * as repo from "./repository";
import {
  parseSettings,
  parseWindow,
  loginCredentials,
  filters,
} from "./requests";
import { Store, sql } from "./store";
import express from "express";
import session from "express-session";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import bcrypt from "bcrypt";
import crypto from "node:crypto";
import path from "node:path";
import DatabaseStore from "./session-store";
import { available } from "./scheduling";
import { fail } from "./domain";
import { processJobs } from "./jobs";
import { deliver, Send } from "./mailer";
import { guards, errors, wrap } from "./http";
import { validate } from "./config";
import { submit, changeStatus, reschedule } from "./appointments";
export function createApp({
  db,
  config = process.env,
  now = Date.now,
  send = deliver,
  cache,
}: {
  db: Store;
  config?: NodeJS.ProcessEnv;
  now?: () => number;
  send?: Send;
  cache?: AvailabilityCache;
}) {
  const { production, hash, secret } = validate(config);
  const { auth, csrf } = guards(now);
  const app = express();
  app.disable("x-powered-by");
  if (config.TRUST_PROXY === "1") app.set("trust proxy", 1);
  // Existing public HTML uses inline scripts/styles and remote portfolio embeds.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: [
            "'self'",
            "'unsafe-inline'",
            "https://fonts.googleapis.com",
          ],
          fontSrc: ["'self'", "https://fonts.gstatic.com"],
          imgSrc: ["'self'", "data:", "https:"],
          frameSrc: [
            "https://www.youtube.com",
            "https://www.youtube-nocookie.com",
            "https://drive.google.com",
          ],
          upgradeInsecureRequests: production ? [] : null,
        },
      },
      strictTransportSecurity: production ? undefined : false,
    }),
  );
  app.use(express.json({ limit: "16kb" }));
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    // Same-origin deployment: no cross-origin credential sharing.
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.get("origin") &&
      req.get("origin") !== (config.APP_ORIGIN || "http://localhost:3000")
    )
      return res
        .status(403)
        .json({ success: false, message: "Origin not allowed." });
    return next();
  });
  app.use(
    session({
      name: "yh.sid",
      secret,
      store: new DatabaseStore(db, now),
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        secure: production,
        sameSite: "strict",
        maxAge: 8 * 3600000,
      },
    }),
  );
  const limit = (max: number, windowMs: number) =>
    rateLimit({
      windowMs,
      limit: max,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: {
        success: false,
        message: "Too many requests. Please try later.",
      },
    });
  app.get("/api/auth/session", (req, res) => {
    req.session.csrf ||= crypto.randomBytes(32).toString("hex");
    res.json({
      success: true,
      authenticated:
        !!req.session.admin && (req.session.expiresAt ?? 0) > now(),
      csrfToken: req.session.csrf,
    });
  });
  app.post(
    "/api/auth/login",
    limit(10, 15 * 60000),
    csrf,
    wrap(async (req, res) => {
      const { username, password } = loginCredentials(req.body);
      if (
        !(await bcrypt.compare(password, hash)) ||
        username !== config.ADMIN_USERNAME
      )
        return res
          .status(401)
          .json({ success: false, message: "Invalid credentials." });
      await new Promise<void>((resolve, reject) =>
        req.session.regenerate((e) => (e ? reject(e) : resolve())),
      );
      req.session.admin = true;
      req.session.expiresAt = now() + 8 * 3600000;
      req.session.csrf = crypto.randomBytes(32).toString("hex");
      return res.json({ success: true, csrfToken: req.session.csrf });
    }),
  );
  app.post(
    "/api/auth/logout",
    auth,
    csrf,
    wrap(async (req, res) => {
      await new Promise<void>((resolve, reject) =>
        req.session.destroy((e) => (e ? reject(e) : resolve())),
      );
      res
        .clearCookie("yh.sid", {
          httpOnly: true,
          secure: production,
          sameSite: "strict",
        })
        .json({ success: true });
    }),
  );
  app.get("/api/availability", limit(120, 60000), async (req, res, next) => {
    try {
      res.json({
        success: true,
        timezone: "America/New_York",
        data: await (cache?.lookup ?? available)(
          db,
          req.query.date,
          req.query.service,
          now(),
        ),
      });
    } catch (e) {
      next(e);
    }
  });
  app.post(
    "/api/appointments",
    limit(10, 3600000),
    wrap(async (req, res) => {
      const a = await submit(db, now, req.body, req.get("Idempotency-Key"));
      if (a.replay) res.set("Idempotency-Replayed", "true");
      res.status(201).json({
        success: true,
        message:
          "Request received. Email is queued; your appointment is pending review.",
        data: {
          id: a.id,
          status: a.status,
          starts_at: new Date(a.starts_at).toISOString(),
        },
      });
    }),
  );
  app.use("/api/admin", auth);
  app.get(
    "/api/admin/availability",
    wrap(async (req, res) =>
      res.json({
        success: true,
        ...(await repo.calendar(db)),
      }),
    ),
  );
  app.put(
    "/api/admin/settings",
    csrf,
    wrap(async (req, res) => {
      await repo.updateSettings(db, parseSettings(req.body));
      res.json({ success: true });
    }),
  );
  app.put(
    "/api/admin/availability/:date",
    csrf,
    wrap(async (req, res) => {
      await repo.updateWindow(db, parseWindow(req.params.date, req.body));
      res.json({
        success: true,
        message:
          "Availability updated. Existing confirmed bookings are retained.",
      });
    }),
  );
  app.get(
    "/api/admin/jobs",
    wrap(async (req, res) =>
      res.json({
        success: true,
        ...(await repo.queue(db)),
      }),
    ),
  );
  app.get(
    "/api/appointments",
    auth,
    wrap(async (req, res) => {
      const rows = await repo.list(db, filters(req.query), now());
      res.json({ success: true, data: rows, count: rows.length });
    }),
  );
  app.use("/api/appointments/:id", (req, res, next) =>
    /^\d+$/.test(req.params.id) &&
    Number.isSafeInteger(Number(req.params.id)) &&
    Number(req.params.id) <= 2147483647 &&
    Number(req.params.id) > 0
      ? next()
      : res.status(400).json({ success: false, message: "Invalid ID." }),
  );
  app.get(
    "/api/appointments/:id",
    auth,
    wrap(async (req, res) => {
      const a = await repo.detail(db, Number(req.params.id));
      if (!a) fail("Appointment not found.", 404);
      res.json({ success: true, data: a });
    }),
  );
  app.patch(
    "/api/appointments/:id/reschedule",
    auth,
    csrf,
    wrap(async (req, res) => {
      const data = await reschedule(db, now, Number(req.params.id), req.body);
      res.json({ success: true, data });
    }),
  );
  app.patch(
    "/api/appointments/:id/status",
    auth,
    csrf,
    wrap(async (req, res) => {
      const a = await changeStatus(db, now, Number(req.params.id), req.body);
      res.json({ success: true, data: a });
    }),
  );
  app.post(
    "/api/internal/jobs/run",
    limit(5, 60000),
    wrap(async (req, res) => {
      const expected = config.WORKER_SECRET,
        actual = req.get("authorization");
      const wanted = expected ? `Bearer ${expected}` : "";
      if (
        !wanted ||
        !actual ||
        Buffer.byteLength(actual) !== Buffer.byteLength(wanted) ||
        !crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(wanted))
      )
        fail("Unauthorized.", 401);
      await processJobs(db, send, now);
      res.json({ success: true });
    }),
  );
  app.get("/api/ready", async (_req, res) => {
    try {
      const row = await sql(db, "SELECT id FROM settings WHERE id=1").get();
      if (!row) throw Error("Missing settings");
      res.json({ status: "ready" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });
  app.get("/api/health", async (req, res) => {
    try {
      await sql(db, "SELECT 1").get();
      res.json({ status: "ok" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });
  app.use("/api", (_req, res) =>
    res.status(404).json({ success: false, message: "Endpoint not found." }),
  );
  app.use(express.static(path.join(__dirname, "../public")));
  app.get("/", (_req, res) =>
    res.sendFile(path.join(__dirname, "../public/index.html")),
  );
  app.use(errors);
  return app;
}
