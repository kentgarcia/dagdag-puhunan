// The whole Express API (backend/src/server.js) as one Vercel Function.
// vercel.json sends every /api/... request here. Vercel normally keeps the
// original path in req.url; if a rewrite hands over "/api?__dp=auth/login"
// instead, the original path is put back, so Express routes match either way.
// A plain import (not createRequire) so Vercel's file tracing bundles the API and
// its packages. backend/package.json marks the backend as CommonJS; Node hands its
// module.exports (the Express app) over as the default export.
import app from "../backend/src/server.js";

export default function handler(req, res) {
  const url = new URL(req.url || "/", "http://local");
  const rest = url.searchParams.get("__dp");
  if (rest !== null) {
    url.searchParams.delete("__dp");
    const qs = url.searchParams.toString();
    req.url = `/api/${rest.replace(/^\/+/, "")}${qs ? `?${qs}` : ""}`;
  }
  // GET /api/health answers from the API's /health check.
  if (req.url === "/api/health" || req.url.startsWith("/api/health?")) req.url = "/health";
  return app(req, res);
}
