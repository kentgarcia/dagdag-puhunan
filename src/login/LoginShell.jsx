// Presentation for the sign-in page: the split layout, the card and its parts.
// It knows nothing about accounts, PINs or the API. Those stay in LoginScreen
// (dagdagpuhunan-system.jsx), which fills the card. Self-contained on purpose: it
// has its own icons and CSS variables, so it does not import from the big file.
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import "./login.css";
import { LOGIN_ART, LOGIN_ART_ALT, LOGIN_COPY } from "./loginConfig.js";
import { PillGlyph } from "./pillGlyphs.jsx";

// ── Icons (24×24, stroke) ────────────────────────────────────────────────────
const PATHS = {
  store:      <><path d="M3.5 9.5 5 4h14l1.5 5.5"/><path d="M3.5 9.5a2.8 2.8 0 0 0 5.5 0 2.8 2.8 0 0 0 6 0 2.8 2.8 0 0 0 5.5 0"/><path d="M5 12.5V20h14v-7.5"/><path d="M10 20v-4.5h4V20"/></>,
  shield:     <><path d="M12 3 4.5 6v5.5c0 4.5 3.1 7.7 7.5 9.5 4.4-1.8 7.5-5 7.5-9.5V6z"/><path d="m9 12 2.2 2.2L15.5 10"/></>,
  // mail and lock are solid (see FILLED): an envelope in two pieces with the fold between them, and a padlock with a keyhole cut out
  mail:       <><path d="M2.5 7.4V7a3 3 0 0 1 3-3h13a3 3 0 0 1 3 3v.4L12 13.1z"/><path d="M2.5 9.8V17a3 3 0 0 0 3 3h13a3 3 0 0 0 3-3V9.8L12 15.5z"/></>,
  lock:       <><path fillRule="evenodd" d="M7.5 10h9a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3zM12 12.9a1.8 1.8 0 0 1 .95 3.33V18a.95.95 0 0 1-1.9 0v-1.77A1.8 1.8 0 0 1 12 12.9z"/><path d="M8 10.2V8a4 4 0 0 1 8 0v2.2" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round"/></>,
  eye:        <><path d="M1.5 12S5.5 4.5 12 4.5 22.5 12 22.5 12 18.5 19.5 12 19.5 1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3"/></>,
  eyeOff:     <><path d="M17.9 17.9A10.4 10.4 0 0 1 12 19.5C5.5 19.5 1.5 12 1.5 12a18.5 18.5 0 0 1 4.6-5.6"/><path d="M9.9 4.7A9.7 9.7 0 0 1 12 4.5c6.5 0 10.5 7.5 10.5 7.5a18.6 18.6 0 0 1-2.1 3"/><path d="M14.1 14.1a3 3 0 1 1-4.2-4.2"/><path d="m3 3 18 18"/></>,
  // Drawn on a 22×22 grid (see ICON_GRID): a rounded door frame open on the left, with a chunky arrow entering it.
  login:      <><path d="M6.5 5.5v-.9a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v12.6a3 3 0 0 1-3 3h-8a3 3 0 0 1-3-3"/><path d="M1.6 11h12.6"/><path d="M10.2 7.9l4.1 3.1-4.1 3.1"/></>,
  arrowRight: <><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></>,
  arrowLeft:  <><path d="M19 12H5"/><path d="m11 6-6 6 6 6"/></>,
  user:       <><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.8-3.6 3.8-5.5 7.5-5.5s6.7 1.9 7.5 5.5"/></>,
  id:         <><rect x="4" y="3" width="16" height="18" rx="2.5"/><path d="M8 8h8M8 12h8M8 16h5"/></>,
  key:        <><circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3 21 2"/><path d="m16 7 3 3"/></>,
  info:       <><circle cx="12" cy="12" r="9.5"/><path d="M12 11v5.5"/><path d="M12 7.5h.01"/></>,
  alert:      <><path d="M10.3 3.9 2.3 18a2 2 0 0 0 1.7 3h16a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4"/><path d="M12 17h.01"/></>,
  check:      <><path d="m5 12.5 4.5 4.5L19 7.5"/></>,
  refresh:    <><path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/></>,
  chevron:    <><path d="m6 9 6 6 6-6"/></>,
  monitor:    <><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></>,
  sun:        <><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/></>,
  moon:       <><path d="M20 14.5A8 8 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></>,
  x:          <><path d="M6 6l12 12M18 6 6 18"/></>,
};

// Icons not drawn on the default 24×24 grid: [grid size, stroke width].
const ICON_GRID = { login: [22, 2.5] };
// Solid icons: filled with the text colour instead of outlined.
const FILLED = new Set(["mail", "lock"]);

export function LgIcon({ name, size = 20, className = "", strokeWidth }) {
  const [grid, stroke] = ICON_GRID[name] || [24, 2];
  const solid = FILLED.has(name);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${grid} ${grid}`} fill={solid ? "currentColor" : "none"} stroke={solid ? "none" : "currentColor"} strokeWidth={strokeWidth ?? stroke}
         strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true" focusable="false">
      {PATHS[name] || null}
    </svg>
  );
}

export function GoogleG({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" style={{ flexShrink: 0 }}>
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/>
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
    </svg>
  );
}

// The card is as tall as its contents, so it used to jump when they changed (another portal, another step,
// an error appearing). This watches the contents and glides the card from its old height to the new one.
// At rest the height stays "auto", so nothing is pinned. A resize of the window is not animated, and neither
// is anything when the visitor asks for reduced motion.
function useSmoothHeight(cardRef, innerRef) {
  useEffect(() => {
    const card = cardRef.current, inner = innerRef.current;
    if (!card || !inner || typeof ResizeObserver === "undefined" || typeof card.animate !== "function") return undefined;
    const reduce = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
    const natural = () => {
      const cs = getComputedStyle(card);
      return inner.getBoundingClientRect().height + (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    };
    let last = natural(), resizedAt = -1e9, anim = null;
    const onResize = () => { resizedAt = performance.now(); };
    window.addEventListener("resize", onResize);
    const ro = new ResizeObserver(() => {
      const to = natural();
      const from = anim && anim.playState === "running" ? card.getBoundingClientRect().height : last;
      last = to;
      if (reduce.matches || performance.now() - resizedAt < 250 || Math.abs(to - from) < 1.5) {
        if (anim) { anim.cancel(); anim = null; card.style.overflow = ""; }
        return;
      }
      if (anim) anim.cancel();
      card.style.overflow = "hidden";   // only while moving, so focus rings are never clipped at rest
      const mine = card.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 200, easing: "cubic-bezier(.3, .7, .2, 1)" });
      anim = mine;
      mine.onfinish = () => { if (anim === mine) { anim = null; card.style.overflow = ""; } };
    });
    ro.observe(inner);
    return () => { ro.disconnect(); window.removeEventListener("resize", onResize); if (anim) anim.cancel(); card.style.overflow = ""; };
  }, [cardRef, innerRef]);
}

// ── Page layout ──────────────────────────────────────────────────────────────
// On a desktop window the page is exactly the window tall and nothing scrolls:
// brand panel on the left (with the light/dark switch and the footer line), the card
// on the right with the whole height to itself.
//   children  the card's contents
//   cardClass "lg-card--long" for the steps with many fields: tighter spacing, so they still fit
//   banner    a strip above everything (the demo-mode notice)
//   corner    the light/dark switch, on the right of the brand row
//   footLeft / footRight   the footer line, at the foot of the brand panel
//   overlay   dialogs; rendered last, outside the card, so they are never clipped by it
export function LoginLayout({ children, cardClass = "", banner = null, corner = null, footLeft = null, footRight = null, overlay = null,
                              art = LOGIN_ART, alt = LOGIN_ART_ALT, copy = LOGIN_COPY }) {
  const cardRef = useRef(null), cardInRef = useRef(null);
  useSmoothHeight(cardRef, cardInRef);
  const at = copy.tagline.indexOf(copy.taglineEm);
  const tagPre  = at >= 0 ? copy.tagline.slice(0, at) : copy.tagline;
  const tagEm   = at >= 0 ? copy.taglineEm : "";
  const tagPost = at >= 0 ? copy.tagline.slice(at + copy.taglineEm.length) : "";
  const hasScene = !!(art.background || art.waves);   // full-page photo and/or waves; otherwise the plain two-panel look
  return (
    <div className={`lg-page lg-in${hasScene ? " lg-page--scene" : ""}`}>
      <div className="lg-bg" aria-hidden="true">
        {hasScene ? (
          <>
            {art.background && <div className="lg-bg-photo" style={{ backgroundImage: `url(${art.background})` }} />}
            <div className="lg-bg-wash" />
            {art.waves && <div className="lg-bg-waves" style={{ backgroundImage: `url(${art.waves})` }} />}
          </>
        ) : (
          <>
            <div className="lg-bg-left" /><div className="lg-bg-band" />
            <div className="lg-bg-corner lg-bg-corner--tr" /><div className="lg-bg-corner lg-bg-corner--br" />
          </>
        )}
      </div>
      {banner && <div className="lg-banner">{banner}</div>}
      <main className="lg-main">
        <div className="lg-left">
          <header className="lg-brand">
            <div className="lg-lockup">
              {art.crest
                ? <img className="lg-crest" src={art.crest} alt={alt.crest || ""} />
                : <div className="lg-crest lg-crest--empty" data-art-slot="crest" aria-hidden="true" />}
              <div className="lg-lockup-rule" aria-hidden="true" />
              <div className="lg-city" aria-label={copy.cityLines.join(" ")}>
                {copy.cityLines.map(l => <span key={l} aria-hidden="true">{l}</span>)}
              </div>
            </div>
            {corner && <div className="lg-corner">{corner}</div>}
          </header>

          <div className="lg-copy">
            <h1 className="lg-h1">
              <span className="lg-h1-a">{copy.headlineA}</span>{" "}<span className="lg-h1-b">{copy.headlineB}</span>
            </h1>
            <p className="lg-subtitle">{copy.subtitle}</p>
            <p className="lg-tagline">{tagPre}{tagEm && <span className="lg-tagline-em">{tagEm}</span>}{tagPost}</p>
          </div>

          <section className="lg-pills" aria-label="Programme highlights">
            <ul>
              {copy.pills.map(p => (
                <li key={p.lines.join(" ")} className="lg-pill">
                  <span className="lg-pill-ic"><PillGlyph name={p.icon} /></span>
                  <span className="lg-pill-tx">{p.lines.map(l => <span key={l}>{l}</span>)}</span>
                </li>
              ))}
            </ul>
          </section>

          <div className="lg-art" data-art-slot="scene">
            {art.hero   && <img className="lg-hero"   src={art.hero}   alt={alt.hero || ""} />}
            {art.mascot && <img className="lg-mascot" src={art.mascot} alt={alt.mascot || ""} />}
          </div>

          <footer className="lg-foot">{footLeft}{footRight}</footer>
        </div>

        <div className="lg-cardcol">
          <div ref={cardRef} className={`lg-card ${cardClass}`.trim()}><div ref={cardInRef} className="lg-card-in">{children}</div></div>
        </div>
      </main>
      {overlay}
    </div>
  );
}

// Light / dark / match-the-device, top right. The page owns no state: the caller says
// which is chosen and what to do when another is picked.
const THEME_OPTS = [
  { id: "system", icon: "monitor", label: "Match my device" },
  { id: "light",  icon: "sun",     label: "Light" },
  { id: "dark",   icon: "moon",    label: "Dark" },
];
// Changing the theme repaints the whole page, so it is cross-faded (the browser's View Transitions, where
// available; elsewhere it just switches). The switch itself is kept out of the fade so its own slide stays crisp.
let themeFades = 0;
function withThemeFade(update) {
  const doc = document, root = doc.documentElement;
  const still = typeof doc.startViewTransition !== "function"
    || (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    || root.classList.contains("dp-motion-off");
  if (still) { update(); return; }
  themeFades++;
  root.classList.add("lg-theming");
  const done = () => { if (--themeFades <= 0) { themeFades = 0; root.classList.remove("lg-theming"); } };
  try {
    const t = doc.startViewTransition(() => { flushSync(update); });
    t.ready.catch(() => {});   // a fade cut short by the next click is not an error
    t.finished.then(done, done);
  } catch { done(); update(); }
}

export function LoginThemeSwitch({ value: chosen, onChange }) {
  const refs = useRef({}), rootRef = useRef(null), thumbRef = useRef(null), placed = useRef(false);
  const [moved, setMoved] = useState(false);   // true once someone has picked: only then does the chosen icon pop
  // The switch answers the click at once; the page follows with its fade a moment later (the browser needs a beat to prepare it).
  const [pick, setPick] = useState(null);
  const value = pick ?? chosen;
  useEffect(() => { setPick(null); }, [chosen]);
  const change = id => { if (id !== value) { setMoved(true); setPick(id); withThemeFade(() => onChange(id)); } };
  const onKey = (e, i) => {
    const n = THEME_OPTS.length;
    let to = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") to = (i + 1) % n;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") to = (i - 1 + n) % n;
    if (to === null) return;
    e.preventDefault();
    change(THEME_OPTS[to].id);
    refs.current[THEME_OPTS[to].id]?.focus();
  };
  // The highlight is one shared dot that slides under the chosen button. It is measured rather than calculated, because
  // the buttons change size and the switch changes direction (vertical on a desktop window, horizontal on a phone).
  const valueRef = useRef(value); valueRef.current = value;
  const place = animate => {
    const th = thumbRef.current, b = refs.current[valueRef.current];
    if (!th || !b) return;
    if (!animate) th.style.transition = "none";
    th.style.width = `${b.offsetWidth}px`; th.style.height = `${b.offsetHeight}px`;
    th.style.transform = `translate(${b.offsetLeft}px, ${b.offsetTop}px)`;
    if (!animate) { th.getBoundingClientRect(); th.style.transition = ""; }
  };
  useLayoutEffect(() => { place(placed.current); placed.current = true; }, [value]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (typeof ResizeObserver === "undefined" || !rootRef.current) return undefined;
    const ro = new ResizeObserver(() => place(false));   // runs once on start, then only when the switch itself changes size
    ro.observe(rootRef.current);
    return () => ro.disconnect();
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={rootRef} className={`lg-theme${moved ? " lg-theme--moved" : ""}`} role="radiogroup" aria-label="Light or dark mode">
      <span ref={thumbRef} className="lg-theme-thumb" aria-hidden="true" />
      {THEME_OPTS.map((o, i) => (
        <button key={o.id} type="button" role="radio" className="lg-theme-btn" title={o.label} aria-label={o.label}
          ref={el => { refs.current[o.id] = el; }}
          aria-checked={value === o.id} tabIndex={value === o.id ? 0 : -1}
          onClick={() => change(o.id)} onKeyDown={e => onKey(e, i)}>
          <LgIcon name={o.icon} size={17} />
        </button>
      ))}
    </div>
  );
}

// ── Card parts ───────────────────────────────────────────────────────────────
export function CardTitle({ id, title, sub = null, subClass = "", as: Tag = "h2" }) {
  return (
    <div>
      <Tag id={id} className="lg-title">{title}</Tag>
      {sub && <p className={`lg-sub ${subClass}`.trim()}>{sub}</p>}
    </div>
  );
}

// Two-way switch between the two ways in. Arrow keys move and select, as a tablist should.
// The highlighted pill is one shared element (.lg-tabs-thumb) that slides to the chosen tab.
export function PortalTabs({ value, onChange, tabs, panelId, label = "Choose where you are signing in" }) {
  const refs = useRef({});
  const onKey = (e, i) => {
    const n = tabs.length;
    let to = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") to = (i + 1) % n;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") to = (i - 1 + n) % n;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = n - 1;
    if (to === null) return;
    e.preventDefault();
    onChange(tabs[to].id);
    refs.current[tabs[to].id]?.focus();
  };
  const active = tabs.findIndex(t => t.id === value);
  return (
    <div role="tablist" aria-label={label} className="lg-tabs" style={{ "--i": Math.max(active, 0), "--n": tabs.length }}>
      {active >= 0 && <span className="lg-tabs-thumb" aria-hidden="true" />}
      {tabs.map((t, i) => (
        <button key={t.id} type="button" role="tab" id={`lg-tab-${t.id}`} className="lg-tab"
          ref={el => { refs.current[t.id] = el; }}
          aria-selected={value === t.id} aria-controls={panelId} tabIndex={value === t.id ? 0 : -1}
          onClick={() => onChange(t.id)} onKeyDown={e => onKey(e, i)}>
          <LgIcon name={t.icon} size={18} /><span>{t.label}</span>
        </button>
      ))}
    </div>
  );
}

// A labelled pill input. `end` is an optional control placed inside the right edge.
export function Field({ id, label, icon = null, hint = null, invalid = false, end = null, describedBy, inputRef, inputClassName = "", ...rest }) {
  const hintId = hint ? `${id}-hint` : undefined;
  const desc = [describedBy, hintId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="lg-field">
      <label className="lg-label" htmlFor={id}>{icon && <LgIcon name={icon} size={18} />}<span>{label}</span></label>
      <div className={`lg-inputwrap${end ? " lg-inputwrap--end" : ""}`}>
        <input id={id} ref={inputRef} className={`lg-input ${inputClassName}`.trim()}
          aria-invalid={invalid || undefined} aria-describedby={desc} {...rest} />
        {end}
      </div>
      {hint && <p id={hintId} className={`lg-hint${invalid ? " lg-hint--bad" : ""}`}>{hint}</p>}
    </div>
  );
}

export function PasswordField({ id, label = "Password", ...props }) {
  const [show, setShow] = useState(false);
  return (
    <Field id={id} label={label} icon="lock" type={show ? "text" : "password"}
      end={
        <button type="button" className="lg-end" onClick={() => setShow(v => !v)}
          aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}>
          <LgIcon name={show ? "eyeOff" : "eye"} size={20} />
        </button>
      }
      {...props} />
  );
}

// The rules a new password must meet, shown up front with a bar that fills as they are met.
//   rules  [{ id, label, test(value) }]. The caller owns the rules, so this stays presentation only.
export function PasswordRules({ value = "", rules }) {
  const met = rules.filter(r => r.test(value)).length;
  const pct = rules.length ? (met / rules.length) * 100 : 0;
  const tone = !value ? "idle" : pct === 100 ? "ok" : pct >= 60 ? "warn" : "bad";
  return (
    <div className="lg-rules" data-tone={tone}>
      <div className="lg-rules-bar" role="progressbar" aria-label="Password rules met" aria-valuemin={0} aria-valuemax={rules.length} aria-valuenow={met}>
        <i style={{ width: `${pct}%` }} />
      </div>
      <ul className="lg-rules-list">
        {rules.map(r => {
          const ok = r.test(value);
          return (
            <li key={r.id} className={ok ? "is-ok" : ""}>
              {ok ? <LgIcon name="check" size={12} strokeWidth={3} /> : <span className="lg-rule-dot" aria-hidden="true" />}
              <span>{r.label}</span><span className="lg-sr">{ok ? " (done)" : " (not yet)"}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Btn({ variant = "primary", icon = null, busy = false, children, className = "", ...rest }) {
  return (
    <button type="button" className={`lg-btn lg-btn--${variant} ${className}`.trim()} aria-busy={busy || undefined} {...rest}>
      {busy ? <LgIcon name="refresh" size={18} className="lg-spin" /> : icon && <LgIcon name={icon} size={icon === "login" ? 22 : 19} />}
      {children}
    </button>
  );
}

export function LinkBtn({ strong = false, children, className = "", ...rest }) {
  return <button type="button" className={`lg-link${strong ? " lg-link--strong" : ""} ${className}`.trim()} {...rest}>{children}</button>;
}

const NOTE_ICON = { info: "info", ok: "check", warn: "alert", bad: "alert" };
export function Notice({ tone = "info", icon, role, children, ...rest }) {
  return (
    <div className={`lg-note lg-note--${tone}`} role={role || (tone === "bad" ? "alert" : "status")} {...rest}>
      <LgIcon name={icon || NOTE_ICON[tone]} size={18} /><div>{children}</div>
    </div>
  );
}

export const OrDivider = ({ children = "or" }) => <div className="lg-or"><span>{children}</span></div>;

// ── Dialog and account rows ──────────────────────────────────────────────────
// A small modal: Escape or the X closes it, Tab stays inside it, and focus goes back
// to whatever opened it. Used for the demo accounts and the Google picker.
export function Dialog({ id, title, onClose, children }) {
  const box = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement;
    const focusables = () => Array.from(box.current?.querySelectorAll("button:not(:disabled), [href], input, select, textarea, [tabindex]:not([tabindex='-1'])") || []);
    (focusables()[1] || focusables()[0])?.focus();   // the first account, not the close button
    const onKey = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); closeRef.current?.(); return; }
      if (e.key !== "Tab") return;
      const f = focusables(); if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); try { opener?.focus?.(); } catch {} };
  }, []);
  return (
    <div className="lg-overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="lg-dialog" role="dialog" aria-modal="true" aria-labelledby={id} ref={box}>
        <div className="lg-dialog-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="lg-x" aria-label="Close" onClick={onClose}><LgIcon name="x" size={20} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function DemoItem({ role, mail, pressed, onClick }) {
  return (
    <button type="button" className="lg-demo-btn" aria-pressed={pressed} onClick={onClick}>
      <span className="lg-demo-role">{role}</span><span className="lg-demo-mail">{mail}</span>
    </button>
  );
}

export function LoginFoot({ note, onPrivacy }) {
  return (
    <p className="lg-fine">
      {note}{" · "}
      <button type="button" className="lg-link" onClick={onPrivacy}>Data privacy notice</button>
    </p>
  );
}
