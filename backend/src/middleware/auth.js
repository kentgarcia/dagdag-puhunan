"use strict";
/**
 * Authentication and authorisation.
 *
 * `authenticate` resolves the bearer token to a user row. Every downstream
 * query then runs through a client carrying that token, so row level security
 * applies — the checks below are defence in depth, not the enforcement.
 *
 * That ordering is deliberate. Middleware can be bypassed by a route that
 * forgets it; a policy cannot. The frontend capability table, this middleware
 * and 002_rls.sql all express the same rules, and verify-rls.js exists to catch
 * them drifting apart.
 */
const { forUser, admin, actorStore } = require("../lib/db");
const audit = require("../lib/audit");
const settings = require("../lib/settings");

const CAPABILITIES = {
  lgu_admin: ["view.program", "app.approve", "app.reject", "app.release",
              "user.manage", "location.confirm", "ci.report.view",
              "payment.record", "payment.penalty",
              // R8: only the LGU Admin may waive a penalty already posted, with a reason (the owner's default for D-I,
              // pending the City's confirmation). The Coop Officer posts penalties and cannot take one back.
              "payment.waive",
              "app.encode"],   // R1: encodes for borrowers (team decision)
  coop_officer: ["view.program", "app.verify", "app.ci", "app.forward",
                 "payment.record", "payment.penalty", "ocr.digitize",
                 "location.confirm", "ci.report.view",
                 // R1: encodes an application on a borrower's behalf (assisted mode).
                 "app.encode"],
  // R1: the councilor may encode an application for a borrower (team decision);
  // it still holds no verifying, investigating, approving or releasing capability.
  city_councilor: ["view.program", "user.manage", "ci.report.view", "app.encode"],
  msme_borrower: ["view.own", "app.submit", "ocr.upload"],
  // REV-P14: accounts and the audit trail only; no lending, no program data.
  super_admin: ["user.manage", "user.approve", "settings.manage"],   // R1: the borrower accounts switch
};

const can = (role, capability) => (CAPABILITIES[role] || []).includes(capability);

async function authenticate(req, res, next) {
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Authentication required." });

  try {
    const { data, error } = await forUser(token).auth.getUser();
    if (error || !data?.user) return res.status(401).json({ error: "Session is not valid." });

    // The application user row, not the auth subject: role, status and identity
    // live here. Service client because the caller cannot read users before we
    // know who they are.
    const { data: profile } = await admin()
      .from("users").select("*").eq("auth_uid", data.user.id).single();

    if (!profile) return res.status(401).json({ error: "No account is linked to this session." });
    if (profile.status !== "Active") {
      await audit.refused(req, { module: "Authentication", action: "Sign-in by a deactivated account",
                                 record: profile.username, actorName: profile.full_name });
      return res.status(403).json({ error: profile.status === "Pending"
        ? "This account is waiting for the System Administrator's approval."
        : "This account is deactivated. Please contact the LGU office." });
    }

    // R1: every borrower-facing endpoint passes through here, so this one check
    // closes all of them while borrower online accounts are off. The account's
    // own status is untouched; a still-valid token simply stops working.
    const blocked = await settings.borrowerBlocked(profile);
    if (blocked) return res.status(403).json({ error: blocked, code: "borrower_accounts_off" });

    // A temporary password must be replaced before the account is used. Checked
    // here, on the server, so it holds for every route and not just the screen:
    // the only thing such a session can do is change its password.
    if (profile.must_change_password && !(req.baseUrl === "/api/auth" && req.path === "/change-password")) {
      return res.status(403).json({ error: "Set a new password before continuing.", code: "must_change_password" });
    }

    req.user = profile;
    req.token = token;
    req.db = forUser(token);      // every route query goes through this
    // IMP-03: the rest of the request runs as this user for the database's log.
    actorStore.run({ actorId: profile.id }, next);
  } catch (err) {
    next(err);
  }
}

/** Requires one of the listed capabilities. Refusals are logged, not silent. */
const require_ = (...capabilities) => async (req, res, next) => {
  const role = req.user?.role;
  if (capabilities.some((c) => can(role, c))) return next();
  await audit.refused(req, {
    module: "Authorisation",
    action: `Attempted an action requiring ${capabilities.join(" or ")}`,
    record: req.originalUrl,
  });
  res.status(403).json({ error: "Your role does not permit this action." });
};

/** A borrower may only reach their own records. */
const ownRecordOnly = (getOwnerId) => async (req, res, next) => {
  if (req.user.role !== "msme_borrower") return next();
  const ownerId = await getOwnerId(req);
  if (ownerId === req.user.id) return next();
  await audit.refused(req, { module: "Authorisation", action: "Attempted to read another borrower's record",
                             record: req.originalUrl });
  res.status(403).json({ error: "You may only view your own records." });
};

module.exports = { authenticate, require: require_, ownRecordOnly, can, CAPABILITIES };
