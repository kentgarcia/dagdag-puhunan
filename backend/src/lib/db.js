"use strict";
/**
 * Supabase clients.
 *
 * Two of them, and the distinction matters more than anything else in this file.
 *
 *   forUser(token)  acts as the signed-in user. Row level security applies, so
 *                   the policies in 002_rls.sql are what actually enforce the
 *                   role model. This is the default for every request.
 *
 *   admin()         bypasses RLS entirely. Used only where the server must act
 *                   with no user context: issuing a password reset for someone
 *                   who by definition cannot sign in, or writing an audit entry
 *                   the actor must not be able to suppress.
 *
 * Reaching for admin() because a query is failing is how a permission model
 * quietly stops being enforced. If a user-scoped call is denied, the policy is
 * either correct or wrong — neither is fixed by escalating.
 */
const { createClient } = require("@supabase/supabase-js");

const URL = process.env.SUPABASE_URL;
const ANON = process.env.SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_KEY;

if (!URL || !ANON) throw new Error("SUPABASE_URL and SUPABASE_ANON_KEY are required.");

const forUser = (accessToken) =>
  createClient(URL, ANON, {
    global: { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {} },
    auth: { persistSession: false, autoRefreshToken: false },
  });

// IMP-03: who the service connection is acting for. authenticate() runs each
// request inside this store, and every admin() call sends that user's id as the
// x-dp-actor header, so the database's own activity log (migration 013) names
// the person even when the API writes with the service key. The database
// honours the header only from the service connection, never from a browser.
const { AsyncLocalStorage } = require("async_hooks");
const actorStore = new AsyncLocalStorage();
const actorFetch = (url, init = {}) => {
  const id = actorStore.getStore()?.actorId;
  if (id == null) return fetch(url, init);
  const headers = new Headers(init.headers || {});
  headers.set("x-dp-actor", String(id));
  return fetch(url, { ...init, headers });
};

let _admin = null;
const admin = () => {
  if (!SERVICE) throw new Error("SUPABASE_SERVICE_KEY is not configured.");
  if (!_admin) _admin = createClient(URL, SERVICE, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: actorFetch },
  });
  return _admin;
};

/** Unwraps a PostgREST result, turning an RLS denial into 403 rather than 500. */
function unwrap(result, context = "query") {
  const { data, error } = result;
  if (!error) return data;
  const err = new Error(error.message || `Database ${context} failed`);
  err.status = error.code === "42501" ? 403 : error.code === "23505" ? 409 : 400;
  err.code = error.code;
  err.detail = error.details;
  throw err;
}

module.exports = { forUser, admin, unwrap, actorStore, actorFetch };
