import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { logger } from "./logger.js";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const badRequest = (message: string, details?: unknown) => new HttpError(400, "bad_request", message, details);
export const unauthorized = (message = "Sign in to continue") => new HttpError(401, "unauthorized", message);
export const forbidden = (message = "You can't do that") => new HttpError(403, "forbidden", message);
export const notFound = (message = "Not found") => new HttpError(404, "not_found", message);
export const conflict = (message: string, details?: unknown) => new HttpError(409, "conflict", message, details);
export const unprocessable = (message: string, details?: unknown) => new HttpError(422, "invalid_profile", message, details);
export const tooMany = (message: string) => new HttpError(429, "rate_limited", message);
export const unavailable = (message: string) => new HttpError(503, "unavailable", message);

export const notFoundHandler: RequestHandler = (_req, _res, next) => next(notFound("No such endpoint"));

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) } });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({
      error: { code: "validation_failed", message: "The request is invalid", details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
    });
    return;
  }
  const status = typeof err?.status === "number" ? err.status : typeof err?.statusCode === "number" ? err.statusCode : 500;
  if (err?.type === "entity.parse.failed") {
    res.status(400).json({ error: { code: "invalid_json", message: "The request body isn't valid JSON" } });
    return;
  }
  if (err?.type === "entity.too.large") {
    res.status(413).json({ error: { code: "too_large", message: "The request body is too large" } });
    return;
  }
  if (status >= 400 && status < 500) {
    res.status(status).json({ error: { code: "bad_request", message: String(err?.message ?? "Bad request") } });
    return;
  }
  logger.error("Unhandled error", { method: req.method, path: req.route?.path ?? req.path, error: String(err?.stack ?? err) });
  res.status(500).json({ error: { code: "internal", message: "Something went wrong" } });
};
