const {
  bookingIntent,
  parseSettings,
  parseWindow,
  parseStatus,
} = require("../dist/requests");
const { sql, atomic } = require("../db/store");
const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const bcrypt = require("bcrypt");
const crypto = require("node:crypto");
const path = require("node:path");
const DatabaseStore = require("./session-store");
const {
  available,
  requireSlot,
  settings,

  fail,
} = require("./scheduling");
const { enqueue, cancelJobs, processJobs } = require("./jobs");
const { deliver } = require("../utils/mailer");
const wrap = (fn) => (req, res, next) =>
  Promise.resolve()
    .then(() => fn(req, res, next))
    .catch(next);
function createApp({
  db,
  config = process.env,
  now = Date.now,
  send = deliver,
}) {
  const production = config.NODE_ENV === "production";
  if (
    !config.SESSION_SECRET ||
    config.SESSION_SECRET.length < 32 ||
    !config.ADMIN_USERNAME ||
    !/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(
      config.ADMIN_PASSWORD_HASH || "",
    )
  )
    throw new Error(
      "Set SESSION_SECRET (32+ characters), ADMIN_USERNAME, and a bcrypt ADMIN_PASSWORD_HASH.",
    );
  if (
    production &&
    (!config.APP_ORIGIN ||
      !config.APP_ORIGIN.startsWith("https://") ||
      !config.DB_PATH ||
      !config.SENDGRID_API_KEY ||
      !config.FROM_EMAIL ||
      !config.WORKER_SECRET ||
      config.WORKER_SECRET.length < 32)
  )
    throw new Error(
      "Production requires HTTPS APP_ORIGIN, persistent DB_PATH, email configuration and WORKER_SECRET (32+ characters).",
    );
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
    next();
  });
  app.use(
    session({
      name: "yh.sid",
      secret: config.SESSION_SECRET,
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
  const limit = (max, windowMs) =>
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
  const auth = (req, res, next) =>
    req.session.admin && req.session.expiresAt > now()
      ? next()
      : res.status(401).json({ success: false, message: "Please log in." });
  const csrf = (req, res, next) => {
    const expected = req.session.csrf,
      actual = req.get("x-csrf-token");
    if (
      !expected ||
      !actual ||
      Buffer.byteLength(actual) !== Buffer.byteLength(expected) ||
      !crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
    )
      return res
        .status(403)
        .json({ success: false, message: "Invalid CSRF token." });
    next();
  };
  app.get("/api/auth/session", (req, res) => {
    req.session.csrf ||= crypto.randomBytes(32).toString("hex");
    res.json({
      success: true,
      authenticated: !!req.session.admin && req.session.expiresAt > now(),
      csrfToken: req.session.csrf,
    });
  });
  app.post(
    "/api/auth/login",
    limit(10, 15 * 60000),
    csrf,
    wrap(async (req, res) => {
      const { username, password } = req.body;
      if (
        typeof username !== "string" ||
        typeof password !== "string" ||
        Buffer.byteLength(password) > 72 ||
        !(await bcrypt.compare(password, config.ADMIN_PASSWORD_HASH)) ||
        username !== config.ADMIN_USERNAME
      )
        return res
          .status(401)
          .json({ success: false, message: "Invalid credentials." });
      await new Promise((resolve, reject) =>
        req.session.regenerate((e) => (e ? reject(e) : resolve())),
      );
      req.session.admin = true;
      req.session.expiresAt = now() + 8 * 3600000;
      req.session.csrf = crypto.randomBytes(32).toString("hex");
      res.json({ success: true, csrfToken: req.session.csrf });
    }),
  );
  app.post(
    "/api/auth/logout",
    auth,
    csrf,
    wrap(async (req, res) => {
      await new Promise((resolve, reject) =>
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
        data: await available(db, req.query.date, req.query.service, now()),
      });
    } catch (e) {
      next(e);
    }
  });
  app.post(
    "/api/appointments",
    limit(10, 3600000),
    wrap(async (req, res) => {
      const {
        name,
        email,
        date,
        service,
        starts_at,
        message,
        keyHash,
        fingerprint,
      } = bookingIntent(req.body, req.get("Idempotency-Key"));
      const a = await atomic(db, function* (db) {
        if (keyHash) {
          const prior = yield sql(
            db,
            "SELECT payload_hash, appointment_id FROM booking_requests WHERE key_hash=?",
          ).get(keyHash);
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
        const result = yield sql(
          db,
          "INSERT INTO appointments(name,email,date,service,message,starts_at,ends_at,buffer_minutes) VALUES(?,?,?,?,?,?,?,?) RETURNING id",
        ).get(
          name.trim(),
          email.trim(),
          date,
          service,
          message,
          slot.starts_at,
          slot.ends_at,
          slot.buffer_minutes,
        );
        const a = yield sql(db, "SELECT * FROM appointments WHERE id=?").get(
          result.id,
        );
        if (keyHash)
          yield sql(
            db,
            "INSERT INTO booking_requests(key_hash,payload_hash,appointment_id) VALUES(?,?,?)",
          ).run(keyHash, fingerprint, a.id);
        yield enqueue(db, a, "received", now());
        yield enqueue(db, a, "artist", now());
        return a;
      });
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
        data: await sql(db, "SELECT * FROM availability ORDER BY date").all(),
        settings: await settings(db),
      }),
    ),
  );
  app.put(
    "/api/admin/settings",
    csrf,
    wrap(async (req, res) => {
      const { duration_minutes: d, buffer_minutes: b } = parseSettings(
        req.body,
      );
      await atomic(db, function* (db) {
        yield sql(
          db,
          "UPDATE settings SET duration_minutes=?,buffer_minutes=? WHERE id=1",
        ).run(d, b);
      });
      res.json({ success: true });
    }),
  );
  app.put(
    "/api/admin/availability/:date",
    csrf,
    wrap(async (req, res) => {
      const { date, start_time, end_time, blocked } = parseWindow(
        req.params.date,
        req.body,
      );
      await atomic(db, function* (db) {
        yield sql(
          db,
          "INSERT INTO availability VALUES(?,?,?,?) ON CONFLICT(date) DO UPDATE SET start_time=excluded.start_time,end_time=excluded.end_time,blocked=excluded.blocked",
        ).run(date, start_time, end_time, Number(blocked));
      });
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
        data: await sql(
          db,
          "SELECT id,appointment_id,kind,state,attempts,due_at,last_error FROM email_jobs ORDER BY id DESC LIMIT 200",
        ).all(),
        worker:
          (await sql(db, "SELECT * FROM worker_state WHERE id=1").get()) ||
          null,
      }),
    ),
  );
  app.get(
    "/api/appointments",
    auth,
    wrap(async (req, res) => {
      const { status, upcoming } = req.query;
      if (status && !["pending", "confirmed", "cancelled"].includes(status))
        fail("Invalid status.");
      const rows = (
        await sql(
          db,
          "SELECT * FROM appointments ORDER BY date,starts_at,id",
        ).all()
      ).filter(
        (a) =>
          (!status || a.status === status) &&
          (!upcoming ||
            (a.starts_at !== null &&
              a.starts_at > now() &&
              a.status !== "cancelled")),
      );
      res.json({ success: true, data: rows, count: rows.length });
    }),
  );
  app.use("/api/appointments/:id", (req, res, next) =>
    /^\d+$/.test(req.params.id) &&
    Number.isSafeInteger(Number(req.params.id)) &&
    Number(req.params.id) > 0
      ? next()
      : res.status(400).json({ success: false, message: "Invalid ID." }),
  );
  app.get(
    "/api/appointments/:id",
    auth,
    wrap(async (req, res) => {
      const a = await sql(db, "SELECT * FROM appointments WHERE id=?").get(
        req.params.id,
      );
      if (!a) fail("Appointment not found.", 404);
      res.json({ success: true, data: a });
    }),
  );
  app.patch(
    "/api/appointments/:id/status",
    auth,
    csrf,
    wrap(async (req, res) => {
      const status = parseStatus(req.body);
      const a = await atomic(db, function* (db) {
        let a = yield sql(db, "SELECT * FROM appointments WHERE id=?").get(
          req.params.id,
        );
        if (!a) fail("Appointment not found.", 404);
        if (a.status === status) return a;
        if (a.status === "cancelled")
          fail(
            "Cancelled appointments cannot be reopened. Create a new request.",
            409,
          );
        if (status === "confirmed") {
          const iso =
            a.starts_at === null
              ? req.body.starts_at
              : new Date(a.starts_at).toISOString();
          const slot = yield* requireSlot(
            db,
            a.date,
            a.service,
            iso,
            now(),
            a.id,
          );
          yield sql(
            db,
            "UPDATE appointments SET starts_at=?,ends_at=?,buffer_minutes=? WHERE id=?",
          ).run(slot.starts_at, slot.ends_at, slot.buffer_minutes, a.id);
        }
        yield cancelJobs(db, a.id);
        yield sql(
          db,
          "UPDATE appointments SET status=?,revision=revision+1 WHERE id=?",
        ).run(status, a.id);
        a = yield sql(db, "SELECT * FROM appointments WHERE id=?").get(a.id);
        yield enqueue(db, a, status, now());
        if (status === "confirmed")
          yield enqueue(
            db,
            a,
            "reminder",
            Math.max(now(), a.starts_at - 86400000),
          );
        return a;
      });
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
  app.use((err, req, res, _next) => {
    const status = err.status || 500;
    if (status >= 500)
      console.error(
        JSON.stringify({
          event: "request_failed",
          method: req.method,
          code: err.code || "INTERNAL",
        }),
      );
    res.status(status).json({
      success: false,
      message:
        status >= 500
          ? "Server error. Please try again."
          : err.type === "entity.parse.failed"
            ? "Invalid JSON."
            : err.message,
    });
  });
  return app;
}
module.exports = { createApp };
