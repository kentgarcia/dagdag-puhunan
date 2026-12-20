"use strict";
/**
 * Loan categories.
 *
 * Archived rather than deleted. A category still names the purpose of every
 * historical loan that used it, so removing the row would leave those records
 * pointing at nothing — and the foreign key would refuse the delete anyway.
 * Archiving withdraws it from new applications while the past stays readable.
 */
const express = require("express");
const { unwrap } = require("../lib/db");
const { authenticate, require: requireCap } = require("../middleware/auth");
const { asyncRoute } = require("../middleware/error");
const audit = require("../lib/audit");

const router = express.Router();
router.use(authenticate);

/** GET /api/categories?active=true */
router.get("/", asyncRoute(async (req, res) => {
  let q = req.db.from("categories").select("*").order("sort_order");
  if (req.query.active === "true") q = q.eq("active", true).eq("archived", false);
  const { data } = await q;
  res.json({ data: data || [] });
}));

/** POST /api/categories */
router.post("/", requireCap("user.manage"), asyncRoute(async (req, res) => {
  const { name, slug } = req.body || {};
  if (!name) return res.status(422).json({ error: "A category name is required." });
  const key = (slug || name).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!key) return res.status(422).json({ error: "That name does not produce a usable slug." });

  const { data: clash } = await req.db.from("categories").select("id").eq("slug", key).maybeSingle();
  if (clash) return res.status(409).json({ error: `A category with the slug "${key}" already exists.` });

  const { data: last } = await req.db.from("categories")
    .select("sort_order").order("sort_order", { ascending: false }).limit(1).maybeSingle();

  const data = unwrap(await req.db.from("categories").insert({
    slug: key, name: name.trim(), active: true, archived: false,
    sort_order: (last?.sort_order ?? 0) + 1,
  }).select().single(), "create category");

  await audit.record(req, { module: "Categories", action: "Created a loan category", record: key,
                            updatedValue: name });
  res.status(201).json({ data });
}));

/** PATCH /api/categories/:slug */
router.patch("/:slug", requireCap("user.manage"), asyncRoute(async (req, res) => {
  const before = unwrap(await req.db.from("categories").select("*").eq("slug", req.params.slug).single(), "read");
  const patch = {};
  if ("name" in req.body)     patch.name = String(req.body.name).trim();
  if ("active" in req.body)   patch.active = Boolean(req.body.active);
  if ("archived" in req.body) patch.archived = Boolean(req.body.archived);
  if ("sort_order" in req.body) patch.sort_order = Number(req.body.sort_order);

  const data = unwrap(await req.db.from("categories")
    .update(patch).eq("slug", req.params.slug).select().single(), "update category");

  await audit.record(req, { module: "Categories", action: "Updated a loan category",
                            record: data.slug,
                            previousValue: `${before.name} · ${before.archived ? "archived" : "active"}`,
                            updatedValue: `${data.name} · ${data.archived ? "archived" : "active"}` });
  res.json({ data });
}));

/** Deleting is refused rather than silently failing on the foreign key. */
router.delete("/:slug", requireCap("user.manage"), asyncRoute(async (req, res) => {
  const { count } = await req.db.from("loan_applications")
    .select("*", { count: "exact", head: true }).eq("category_slug", req.params.slug);
  res.status(409).json({
    error: count
      ? `${count} application(s) use this category. Archive it instead — deleting would leave those records pointing at nothing.`
      : "Categories are archived rather than deleted, so historical records stay readable.",
  });
}));

module.exports = router;
