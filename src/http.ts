import type {
  ErrorRequestHandler,
  Request,
  Response,
  NextFunction,
  RequestHandler,
} from "express";
import crypto from "node:crypto";
import { HttpError } from "./domain";
export const wrap =
  (
    fn: (
      req: Request<Record<string, string>, unknown, unknown>,
      res: Response,
      next: NextFunction,
    ) => Promise<unknown>,
  ): RequestHandler =>
  (req, res, next) => {
    Promise.resolve()
      .then(() => fn(req, res, next))
      .catch(next);
  };
export const errors: ErrorRequestHandler = (err: unknown, req, res, next) => {
  if (res.headersSent) return next(err);
  const type = err instanceof Error && "type" in err ? err.type : undefined;
  const status =
    err instanceof HttpError
      ? err.status
      : type === "entity.parse.failed"
        ? 400
        : type === "entity.too.large"
          ? 413
          : 500;
  if (status >= 500)
    console.error(
      JSON.stringify({ event: "request_failed", method: req.method }),
    );
  res.status(status).json({
    success: false,
    message:
      err instanceof HttpError
        ? err.message
        : status === 400
          ? "Invalid JSON."
          : status === 413
            ? "Request entity too large."
            : "Server error. Please try again.",
  });
};
export function guards(now: () => number) {
  const auth: RequestHandler = (req, res, next) =>
    req.session.admin && (req.session.expiresAt ?? 0) > now()
      ? next()
      : res.status(401).json({ success: false, message: "Please log in." });
  const csrf: RequestHandler = (req, res, next) => {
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
    return next();
  };
  return { auth, csrf };
}
