"use strict";
/**
 * Error handling.
 *
 * Upstream messages are logged, never returned. Postgres and Google both echo
 * request content in their errors, and this response goes to a browser — a
 * constraint violation quoting a row is a small data leak, repeated.
 */
function notFound(req, res) {
  res.status(404).json({ error: `No route for ${req.method} ${req.originalUrl}` });
}

function errorHandler(err, req, res, _next) {
  const status = err.status || err.statusCode || 500;
  req.log?.error({ err, status, url: req.originalUrl }, "request failed");

  // 4xx come from our own validation and are safe to relay. 5xx are not.
  const message = status < 500
    ? err.message
    : "Something went wrong on our side. Please try again, or contact the LGU office if it persists.";

  res.status(status).json({
    error: message,
    ...(process.env.NODE_ENV === "development" && status >= 500 ? { detail: err.message } : {}),
  });
}

/** Wraps an async handler so a rejected promise reaches the error handler. */
const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = { notFound, errorHandler, asyncRoute };
