"use strict";
const { phToday } = require("../lib/phdate");
/**
 * Reports and analytics.
 *
 * Each report is defined once — its rows, columns and date key — so the JSON a
 * dashboard renders and the CSV an officer downloads are the same query. They
 * were written separately once, and drifted.
 */
const express = require("express");
const { authenticate, require: requireCap } = require("../middleware/auth");
const { asyncRoute } = require("../middleware/error");
const audit = require("../lib/audit");

const router = express.Router();
router.use(authenticate);

const REPORTS = {
  applications: {
    table: "loan_applications",
    select: "ref, full_name, business, category_slug, barangay, address, amount, term_months, status, officer, submitted_on, fund_source",
    dateKey: "submitted_on",
    searchable: ["ref", "full_name", "business", "barangay"],
  },
  collections: {
    table: "repayments",
    select: "ref, loaned, paid, balance, instalment_due, due_date, status, collector, borrowers(full_name, barangay, address)",
    dateKey: "due_date",
    searchable: ["ref"],
  },
  delinquency: {
    table: "v_arrears",
    select: "*",
    dateKey: "oldest_due",
    searchable: ["ref", "full_name", "barangay"],
  },
  disbursement: {
    table: "repayments",
    select: "ref, loaned, released_on, maturity_date, term_months, status, collector, borrowers(full_name, barangay)",
    dateKey: "released_on",
    searchable: ["ref"],
  },
};

function buildQuery(db, name, q) {
  const def = REPORTS[name];
  let query = db.from(def.table).select(def.select, { count: "exact" });
  if (q.status) query = query.eq("status", q.status);
  if (q.barangay) query = query.eq("barangay", q.barangay);
  if (q.from) query = query.gte(def.dateKey, q.from);
  if (q.to) query = query.lte(def.dateKey, q.to);
  if (q.search) query = query.or(def.searchable.map((c) => `${c}.ilike.%${q.search}%`).join(","));
  return query;
}

/** GET /api/reports/:name */
router.get("/:name", requireCap("view.program"), asyncRoute(async (req, res) => {
  const name = req.params.name;
  if (!REPORTS[name]) return res.status(404).json({ error: `No report named "${name}".` });
  const { limit = 100, offset = 0, sort, dir = "asc" } = req.query;

  let query = buildQuery(req.db, name, req.query);
  if (sort) query = query.order(sort, { ascending: dir !== "desc" });
  const { data, count } = await query.range(Number(offset), Number(offset) + Number(limit) - 1);

  res.json({ report: name, data: data || [], total: count ?? 0,
             limit: Number(limit), offset: Number(offset) });
}));

/** GET /api/reports/:name/export — the same query, as CSV. */
router.get("/:name/export", requireCap("view.program"), asyncRoute(async (req, res) => {
  const name = req.params.name;
  if (!REPORTS[name]) return res.status(404).json({ error: `No report named "${name}".` });

  const { data } = await buildQuery(req.db, name, req.query).limit(10000);
  const rows = data || [];
  if (!rows.length) return res.status(204).end();

  const flatten = (row, prefix = "") => Object.entries(row).reduce((acc, [k, v]) => {
    if (v && typeof v === "object" && !Array.isArray(v)) Object.assign(acc, flatten(v, `${prefix}${k}_`));
    else acc[`${prefix}${k}`] = v;
    return acc;
  }, {});
  const flat = rows.map((r) => flatten(r));
  const headers = Object.keys(flat[0]);
  const escape = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.join(","), ...flat.map((r) => headers.map((h) => escape(r[h])).join(","))].join("\n");

  await audit.record(req, { module: "Reports", action: `Exported ${name} report`,
                            record: `${rows.length} rows` });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition",
    `attachment; filename="${name}_${phToday()}.csv"`);
  res.send(csv);
}));

/** GET /api/reports/dashboard/summary */
router.get("/dashboard/summary", requireCap("view.program"), asyncRoute(async (req, res) => {
  const [apps, loans, arrears] = await Promise.all([
    req.db.from("loan_applications").select("status, amount, barangay, submitted_on"),
    req.db.from("repayments").select("loaned, paid, balance, status"),
    req.db.from("v_arrears").select("overdue_amount"),
  ]);

  const a = apps.data || [], l = loans.data || [];
  const sum = (rows, k) => rows.reduce((t, r) => t + Number(r[k] || 0), 0);
  const disbursed = sum(l, "loaned"), collected = sum(l, "paid");

  res.json({
    applications: {
      total: a.length,
      by_status: a.reduce((m, x) => ({ ...m, [x.status]: (m[x.status] || 0) + 1 }), {}),
      pipeline: a.filter((x) => ["Pending", "Under Verification", "Under CI"].includes(x.status)).length,
    },
    portfolio: {
      disbursed, collected, outstanding: sum(l, "balance"),
      collection_rate: disbursed ? +((collected / disbursed) * 100).toFixed(1) : 0,
      active: l.filter((x) => x.status === "Active").length,
      closed: l.filter((x) => x.status === "Closed").length,
    },
    arrears: {
      accounts: (arrears.data || []).length,
      amount: sum(arrears.data || [], "overdue_amount"),
    },
  });
}));

/**
 * GET /api/reports/analytics/summary?from=YYYY-MM-DD&to=YYYY-MM-DD&barangay=&category=&months=6
 * REP-11: the figures the Reports and Monitoring screens show, worked out by the
 * shared reporting layer from dated records (releases, payments, due dates).
 */
const REPORTING = require("../lib/reporting");
router.get("/analytics/summary", requireCap("view.program"), asyncRoute(async (req, res) => {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);   // Philippine date
  const to = re.test(req.query.to || "") ? req.query.to : today;
  const from = re.test(req.query.from || "") ? req.query.from : `${to.slice(0, 7)}-01`;
  if (from > to) return res.status(422).json({ error: "The start date is after the end date." });
  const months = Math.max(1, Math.min(24, parseInt(req.query.months || "6", 10) || 6));
  const [loansQ, appsQ, catsQ] = await Promise.all([
    req.db.from("repayments").select("ref, loaned, released_on, status, payments(paid_on, amount), payment_schedules(due_date, amount)"),
    req.db.from("loan_applications").select("ref, full_name, barangay, category_slug, category_other, status, amount, submitted_on"),
    req.db.from("categories").select("slug, name"),
  ]);
  if (loansQ.error || appsQ.error) return res.status(400).json({ error: "The records could not be read." });
  const cats = Object.fromEntries((catsQ.data || []).map((c) => [c.slug, c.name]));
  const catOf = (a) => a.category_slug === "other" ? (a.category_other || "Other") : (cats[a.category_slug] || a.category_slug || "Not recorded");
  const appByRef = Object.fromEntries((appsQ.data || []).map((a) => [a.ref, a]));
  const keep = (x) => (!req.query.barangay || x.barangay === req.query.barangay) && (!req.query.category || x.category === req.query.category);
  const apps = (appsQ.data || []).map((a) => ({ ref: a.ref, name: a.full_name, barangay: a.barangay, category: catOf(a), status: a.status,
    amount: Number(a.amount), submitted: a.submitted_on })).filter(keep);
  const loans = (loansQ.data || []).map((l) => { const a = appByRef[l.ref] || {};
    return { ref: l.ref, name: a.full_name || "", barangay: a.barangay || "", category: catOf(a), status: l.status, loaned: Number(l.loaned),
      releasedOn: l.released_on, payments: (l.payments || []).map((p) => ({ date: p.paid_on, amount: Number(p.amount) })),
      schedule: (l.payment_schedules || []).map((x) => ({ dueDate: x.due_date, amount: Number(x.amount) })) }; }).filter(keep);
  // The previous period: the same number of days, ending the day before `from`.
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  const prevTo = new Date(Date.parse(from) - 86400000).toISOString().slice(0, 10);
  const prevFrom = new Date(Date.parse(prevTo) - (days - 1) * 86400000).toISOString().slice(0, 10);
  res.json({ data: {
    period: { from, to }, previous: { from: prevFrom, to: prevTo },
    flows: REPORTING.flows(loans, apps, from, to), previousFlows: REPORTING.flows(loans, apps, prevFrom, prevTo),
    snapshot: REPORTING.snapshot(loans, to), previousSnapshot: REPORTING.snapshot(loans, prevTo),
    monthly: REPORTING.monthly(loans, apps, to, months),
    byBarangay: REPORTING.groups(loans, apps, "barangay", to, from, to),
    byCategory: REPORTING.groups(loans, apps, "category", to, from, to),
    status: REPORTING.statusBreakdown(apps),
    definitions: REPORTING.DEFINITIONS,
  } });
}));

module.exports = router;
