"use strict";
/**
 * System settings: the borrower online accounts switch (R1).
 *
 * The switch is one setting for ALL borrower accounts. It never changes an
 * account's own status, so turning it back on restores each borrower exactly as
 * they were. Only the System Administrator (settings.manage) can change it, and
 * the database enforces that again (008: settings_super_update) and writes the
 * audit entry itself, with who, the old and new values, and the time.
 */
const express = require("express");
const { unwrap } = require("../lib/db");
const { authenticate, require: requireCap } = require("../middleware/auth");
const { validate, schemas } = require("../middleware/validate");
const { asyncRoute } = require("../middleware/error");
const settings = require("../lib/settings");

const router = express.Router();

/** GET /api/settings/public — what the sign-in page needs before anyone signs in. */
router.get("/public", asyncRoute(async (_req, res) => {
  const s = await settings.get();
  res.json({ borrower_accounts_enabled: s.borrower_accounts_enabled, borrower_accounts_message: s.borrower_accounts_message,
             first_time_message: s.first_time_message });
}));

router.use(authenticate);

/** GET /api/settings — current state, with who last changed it. Account managers only. */
router.get("/", requireCap("settings.manage", "user.manage"), asyncRoute(async (_req, res) => {
  res.json({ data: await settings.get({ fresh: true }) });
}));

/** PATCH /api/settings/borrower-accounts — { enabled?: boolean, message?: string } */
router.patch("/borrower-accounts", requireCap("settings.manage"), validate(schemas.borrowerAccounts),
  asyncRoute(async (req, res) => {
    const { enabled, message, first_time_message } = req.body;
    // Through the caller's own client, so row level security decides again and
    // the audit trigger records the caller, not the server.
    if (typeof enabled === "boolean") {
      unwrap(await req.db.from("system_settings").update({ value: enabled })
        .eq("key", "borrower_accounts_enabled").select().single(), "update setting");
    }
    if (typeof message === "string") {
      unwrap(await req.db.from("system_settings").update({ value: message })
        .eq("key", "borrower_accounts_message").select().single(), "update setting");
    }
    if (typeof first_time_message === "string") {
      unwrap(await req.db.from("system_settings").update({ value: first_time_message })
        .eq("key", "first_time_message").select().single(), "update setting");
    }
    settings.invalidate();
    res.json({ data: await settings.get({ fresh: true }) });
  }));

module.exports = router;
