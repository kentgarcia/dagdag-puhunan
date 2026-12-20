// The "I am not a robot" check, as the rest of the app sees it.
//
// The widget (HumanCheck.jsx) puts its answer here when the box is ticked. The
// API layer reads it from here and adds it to the four requests that need it
// (sign-in, register, forgot password, forgot PIN), so the forms themselves only
// have to ask "has the box been ticked?" before they send.
//
// An answer works once. After every request the box is reset and checks itself
// again in the background, so a second try after a wrong password does not ask
// an older person to tick it again.
//
// A staff sign-in is two requests (password, then PIN). The server answers a
// correct password with a short "pass" for that username, kept here and sent
// with the PIN step, so one tick covers both.

const NEED_TICK = new Set(["/auth/register", "/auth/forgot", "/auth/pin/forgot"]);
const SIGN_IN = "/auth/sign-in";

export const HUMAN_MESSAGE = "Please tick the box “I am not a robot” first.";

const S = { token: "", pass: "", passFor: "", state: "idle", el: null, mounted: 0 };
const norm = (id) => String(id || "").trim().toLowerCase();
const subs = new Set();
const emit = () => subs.forEach((f) => { try { f(S.state); } catch {} });

export const humanCheck = {
  /** Does this request carry the check? */
  guards: (path) => path === SIGN_IN || NEED_TICK.has(path),

  /** May the form send now? For sign-in, a pass for this username also counts. */
  ready(path, identifier) {
    if (path === SIGN_IN && S.pass && S.passFor === norm(identifier)) return true;
    return !!S.token;
  },

  /** Fields to add to the request body. */
  fields(path, body) {
    if (path === SIGN_IN && S.pass && S.passFor === norm(body && body.identifier)) return { human_pass: S.pass };
    return S.token ? { captcha: S.token } : {};
  },

  /** Called with every reply to a guarded request. */
  settle(path, reply, body) {
    const usedPass = path === SIGN_IN && !!(S.pass && S.passFor === norm(body && body.identifier));
    if (path === SIGN_IN && reply && reply.data && reply.data.human_pass) {
      S.pass = reply.data.human_pass; S.passFor = norm(body && body.identifier);
    }
    const code = reply && reply.data && reply.data.code;
    // A 200 that asks for the PIN is not a finished sign-in: the pass must outlive it.
    if (reply && reply.ok && path === SIGN_IN && !(reply.data && reply.data.pin_required)) { S.pass = ""; S.passFor = ""; }
    if (typeof code === "string" && code.startsWith("captcha_")) { S.pass = ""; S.passFor = ""; }
    // A pass does not spend the tick; anything else does.
    if (!usedPass) { S.token = ""; humanCheck.recheck(); }
  },

  /** Forget everything. */
  clear() { S.token = ""; S.pass = ""; S.passFor = ""; S.state = "idle"; emit(); },
  /** A form opened or closed: forget the tick, keep the pass (the PIN step is a new screen). */
  reset() { S.token = ""; S.state = "idle"; emit(); },

  // ── widget side ──
  attach(el) { S.el = el; },
  detach(el) { if (S.el === el) S.el = null; },
  onState(state, payload) {
    S.state = state;
    if (state === "verified" && payload) S.token = payload;
    else if (state !== "verifying") S.token = "";
    emit();
  },
  /** Reset the box and let it check itself again, quietly. */
  recheck() {
    const el = S.el;
    if (!el) return;
    try { el.reset && el.reset(); setTimeout(() => { try { el.verify && el.verify(); } catch {} }, 60); } catch {}
  },
  state: () => S.state,
  subscribe(f) { subs.add(f); return () => subs.delete(f); },
};
