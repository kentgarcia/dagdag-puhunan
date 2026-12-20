"use strict";
/**
 * Dagdag Puhunan API
 * City of San Pedro, Laguna
 *
 * Security posture in one paragraph: authentication resolves a bearer token to
 * a user row; every query then runs through a Supabase client carrying that
 * token, so row level security is what actually enforces the role model. The
 * capability checks in middleware are defence in depth and produce readable
 * refusals — they are not the enforcement, because middleware can be bypassed
 * by a route that forgets it and a policy cannot.
 */
require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const pinoHttp = require("pino-http");

const { notFound, errorHandler } = require("./middleware/error");

const app = express();

// Behind a reverse proxy, req.ip must come from the forwarded header or every
// audit entry records the proxy's address and rate limiting keys on one client.
app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS || 1));

app.use(helmet({
  crossOriginResourcePolicy: { policy: "same-site" },
  contentSecurityPolicy: process.env.NODE_ENV === "production" ? undefined : false,
}));
app.use(cors({
  origin: (process.env.CORS_ORIGIN || "").split(",").filter(Boolean),
  credentials: true,
}));
app.use(express.json({ limit: "1mb" }));
app.use(pinoHttp({
  // Never log a credential, a token, or a reset code.
  redact: ["req.headers.authorization", "req.body.password", "req.body.new_password", "req.body.token", "req.body.captcha"],
}));

app.use("/api", rateLimit({ windowMs: 60_000, max: 300, standardHeaders: true, legacyHeaders: false }));
// P6: response times for the ISO/IEC 25010 evaluation, in memory only (lib/timings.js).
app.use(require("./lib/timings").middleware);

app.get("/health", (_req, res) => res.json({ ok: true, service: "dagdag-puhunan-api", time: new Date().toISOString() }));

app.use("/api/captcha", require("./routes/captcha"));   // the "I am not a robot" challenge
app.use("/api/auth", require("./routes/auth"));
app.use("/api/applications", require("./routes/applications"));
app.use("/api/investigations", require("./routes/investigations"));
app.use("/api/borrowers", require("./routes/borrowers"));
app.use("/api/payments", require("./routes/payments"));
app.use("/api/documents", require("./routes/documents"));
app.use("/api/users", require("./routes/users"));
app.use("/api/categories", require("./routes/categories"));
app.use("/api/notifications", require("./routes/notifications"));
app.use("/api/geocode", require("./routes/geocode"));
app.use("/api/reports", require("./routes/reports"));
app.use("/api/settings", require("./routes/settings"));     // R1: borrower online accounts switch
app.use("/api/barangays", require("./routes/barangays"));   // R3: barangay reference list
app.use("/api/edit-requests", require("./routes/editRequests"));   // items 5.1, 5.2: locked files
app.use("/api/loans", require("./routes/loans"));                 // IMP-03: loan accounts, penalties, due-date check
app.use("/api/audit-logs", require("./routes/auditLogs"));        // IMP-03: activity log read and chain check
app.use("/api/evaluation", require("./routes/evaluation"));       // P6: ISO/IEC 25010 evaluation kit
app.use("/api/kausap", require("./routes/kausap"));   // Kausap: optional local model only

app.use(notFound);
app.use(errorHandler);

const port = Number(process.env.PORT || 4000);
if (require.main === module) {
  app.listen(port, () => {
    console.log(`Dagdag Puhunan API listening on :${port}`);
    // Say at start-up, not at the first staff sign-in, when a migration is missing.
    (async () => {
      try {
        const { admin } = require("./lib/db");
        const PIN = require("./lib/pin");
        const { error } = await admin().from("user_pins").select("user_id", { head: true, count: "exact" }).limit(1);
        if (error && PIN.isMissingTable(error)) console.warn("WARNING: migration 020 (user_pins) is not applied, so staff cannot sign in. Run `npm run migrate`.");
      } catch { /* no database configured yet: check-env reports that */ }
    })();
  });
}

module.exports = app;
