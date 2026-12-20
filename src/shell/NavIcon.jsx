// Icons for the sidebar menu. Each one is drawn twice on the same 24×24 grid: an outline for a menu
// item at rest, and a solid one for the page that is open (the highlighted tab shows the solid icon).
// Names match the `icon` field of NAV_ITEMS in dagdagpuhunan-system.jsx. Self-contained, like src/login.
import React from "react";

// Gear: eight teeth, one path, used for both states (the centre is a hole in the solid one).
const GEAR = (() => {
  const pts = [], n = 8, ro = 9.4, ri = 7.1, cx = 12, cy = 12;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2, w = 0.2, v = 0.2;   // half-widths (radians) of a tooth tip and of its base
    const f = (r, ang) => `${(cx + r * Math.cos(ang)).toFixed(2)} ${(cy + r * Math.sin(ang)).toFixed(2)}`;
    pts.push(f(ri, a - Math.PI / n + v * .1), f(ro, a - w), f(ro, a + w), f(ri, a + Math.PI / n - v * .1));
  }
  return `M${pts.join("L")}Z`;
})();

const ICONS = {
  // home
  dashboard: {
    o: <><path d="M3.4 11 12 3.7l8.6 7.3"/><path d="M5.7 9.7v9.5a1.5 1.5 0 0 0 1.5 1.5H10v-5h4v5h2.8a1.5 1.5 0 0 0 1.5-1.5V9.7"/></>,
    s: <path d="M10.9 3a1.6 1.6 0 0 1 2.2 0l7.9 6.8a1 1 0 0 1-.65 1.76H19.2v7.64a2 2 0 0 1-2 2H14v-5.1a1 1 0 0 0-1-1h-2a1 1 0 0 0-1 1v5.1H6.8a2 2 0 0 1-2-2v-7.64H3.65A1 1 0 0 1 3 9.8z"/>,
  },
  // document with lines
  applications: {
    o: <><path d="M14 3H8a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3V8z"/><path d="M14 3v3.6A1.4 1.4 0 0 0 15.4 8H19"/><path d="M9 13h6M9 16.6h4"/></>,
    s: <path fillRule="evenodd" d="M8 2.5h5.5a1 1 0 0 1 .7.3l4.9 4.9a1 1 0 0 1 .4.7V18a3.5 3.5 0 0 1-3.5 3.5H8A3.5 3.5 0 0 1 4.5 18V6A3.5 3.5 0 0 1 8 2.5zM9 12.2a.8.8 0 0 0 0 1.6h6a.8.8 0 0 0 0-1.6zm0 3.6a.8.8 0 0 0 0 1.6h4a.8.8 0 0 0 0-1.6z"/>,
  },
  // clipboard (CI reports)
  file: {
    o: <><rect x="5" y="4.6" width="14" height="16.4" rx="3"/><path d="M9 4.6V4a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 4v.6"/><path d="M9 12.6h6M9 16.2h4"/></>,
    s: <path fillRule="evenodd" d="M10.5 2.5h3A1.5 1.5 0 0 1 15 4h1.5A3.5 3.5 0 0 1 20 7.5v10a3.5 3.5 0 0 1-3.5 3.5h-9A3.5 3.5 0 0 1 4 17.5v-10A3.5 3.5 0 0 1 7.5 4H9a1.5 1.5 0 0 1 1.5-1.5zM9 11.8a.8.8 0 0 0 0 1.6h6a.8.8 0 0 0 0-1.6zm0 3.6a.8.8 0 0 0 0 1.6h4a.8.8 0 0 0 0-1.6z"/>,
  },
  // two people (borrowers)
  users: {
    o: <><circle cx="9.5" cy="8" r="3.3"/><path d="M3.4 19.6a6.1 6.1 0 0 1 12.2 0"/><path d="M16.3 4.9a3.3 3.3 0 0 1 0 6.2"/><path d="M18.6 14.3a6 6 0 0 1 2.4 5.3"/></>,
    s: <><circle cx="9.5" cy="8" r="3.9"/><path d="M2.6 19.5c0-3.6 3-6.1 6.9-6.1s6.9 2.5 6.9 6.1c0 .6-.4 1-1 1H3.6c-.6 0-1-.4-1-1z"/><path d="M15.9 4.3a3.9 3.9 0 0 1 0 7.4 4.9 4.9 0 0 0 0-7.4zM18.5 13.6c1.9.9 3.1 2.6 3.1 4.7 0 .9-.5 2.2-1.6 2.2h-2.6c.3-.6.5-1.3.5-2.1 0-1.9-.5-3.7-1.5-4.9.6-.1 1.3 0 2.1.1z"/></>,
  },
  // banknote (loans and collections)
  accounts: {
    o: <><rect x="2.8" y="5.8" width="18.4" height="12.4" rx="3"/><circle cx="12" cy="12" r="2.9"/><path d="M6.3 12h.01M17.7 12h.01"/></>,
    s: <path fillRule="evenodd" d="M5.8 5h12.4a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H5.8a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zM12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8zM6.3 11.2a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6zm11.4 0a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6z"/>,
  },
  // map pin
  map: {
    o: <><path d="M12 21.2s6.9-5.5 6.9-11A6.9 6.9 0 0 0 5.1 10.2c0 5.5 6.9 11 6.9 11z"/><circle cx="12" cy="10.2" r="2.5"/></>,
    s: <path fillRule="evenodd" d="M12 2.4a7.9 7.9 0 0 0-7.9 7.9c0 5.9 6.6 11 7.3 11.5a1 1 0 0 0 1.2 0c.7-.5 7.3-5.6 7.3-11.5A7.9 7.9 0 0 0 12 2.4zm0 5.3a2.6 2.6 0 1 1 0 5.2 2.6 2.6 0 0 1 0-5.2z"/>,
  },
  // three bars (program monitoring)
  monitoring: {
    o: <><rect x="4" y="12" width="4" height="8" rx="1.3"/><rect x="10" y="4" width="4" height="16" rx="1.3"/><rect x="16" y="8.5" width="4" height="11.5" rx="1.3"/></>,
    s: <><rect x="3.6" y="11.6" width="4.8" height="8.8" rx="1.6"/><rect x="9.6" y="3.6" width="4.8" height="16.8" rx="1.6"/><rect x="15.6" y="8.1" width="4.8" height="12.3" rx="1.6"/></>,
  },
  // pie chart (reports)
  reports: {
    o: <><path d="M10.6 3.4A8.6 8.6 0 1 0 20.6 13.4h-8.4a1.6 1.6 0 0 1-1.6-1.6z"/><path d="M14 3.5a8.6 8.6 0 0 1 6.5 6.5H15.6A1.6 1.6 0 0 1 14 8.4z"/></>,
    s: <><path d="M9.8 2.7a.9.9 0 0 1 .9 1v7.9a1.5 1.5 0 0 0 1.5 1.5h7.9a.9.9 0 0 1 .9 1A9.7 9.7 0 1 1 9.8 2.7z"/><path d="M14.3 2.7a9.7 9.7 0 0 1 7 7 .9.9 0 0 1-.9 1.1H15.6a1.6 1.6 0 0 1-1.6-1.6V3.7a.9.9 0 0 1 .3-1z"/></>,
  },
  // clock (activity logs)
  logs: {
    o: <><circle cx="12" cy="12" r="9"/><path d="M12 7.2V12l3.2 2"/></>,
    s: <path fillRule="evenodd" d="M12 2.4a9.6 9.6 0 1 0 0 19.2 9.6 9.6 0 0 0 0-19.2zm.9 4.7v4.3l2.7 1.8a.9.9 0 1 1-1 1.5l-3.1-2.1a.9.9 0 0 1-.4-.75V7.1a.9.9 0 0 1 1.8 0z"/>,
  },
  // gear (user management)
  settings: {
    o: <><path d={GEAR} strokeLinejoin="round"/><circle cx="12" cy="12" r="2.8"/></>,
    s: <path fillRule="evenodd" d={`${GEAR}M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z`}/>,
  },
  // monitor (ledger digitizer)
  ocr: {
    o: <><rect x="3" y="4" width="18" height="12.4" rx="2.6"/><path d="M8 20.4h8M12 16.4v4"/></>,
    s: <path d="M5.6 3.4h12.8A2.6 2.6 0 0 1 21 6v7.8a2.6 2.6 0 0 1-2.6 2.6H13v2.2h2.9a.9.9 0 0 1 0 1.8H8.1a.9.9 0 0 1 0-1.8H11v-2.2H5.6A2.6 2.6 0 0 1 3 13.8V6a2.6 2.6 0 0 1 2.6-2.6z"/>,
  },
  // checked square (verification)
  verification: {
    o: <><rect x="3.6" y="3.6" width="16.8" height="16.8" rx="4.4"/><path d="m8.2 12.2 2.7 2.7 5-5.3"/></>,
    s: <path fillRule="evenodd" d="M8 3h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5zm7.9 5.6-4.6 4.9-1.9-1.9a.9.9 0 0 0-1.3 1.3l2.6 2.6a.9.9 0 0 0 1.3 0l5.2-5.5a.9.9 0 0 0-1.3-1.4z"/>,
  },
  // magnifier (credit investigation)
  ci: {
    o: <><circle cx="10.6" cy="10.6" r="7"/><path d="m15.8 15.8 4.8 4.8"/></>,
    s: <path fillRule="evenodd" d="M10.6 3a7.6 7.6 0 1 0 4.5 13.7l3.9 3.9a1.2 1.2 0 0 0 1.7-1.7l-3.9-3.9A7.6 7.6 0 0 0 10.6 3zm0 2.6a5 5 0 1 1 0 10 5 5 0 0 1 0-10z"/>,
  },
  // wallet (my loan status)
  myLoan: {
    o: <><path d="M17.6 7.4V6.2a1.7 1.7 0 0 0-1.9-1.7L6.4 5.7A2.7 2.7 0 0 0 4 8.4"/><rect x="3" y="7.4" width="18" height="12.6" rx="2.8"/><path d="M16.2 13.7h2.4"/></>,
    s: <path fillRule="evenodd" d="M15.7 3.6a2.5 2.5 0 0 1 2.8 2.4v.4h.1A3.4 3.4 0 0 1 22 9.8v7.4a3.4 3.4 0 0 1-3.4 3.4H5.4A3.4 3.4 0 0 1 2 17.2V8.9a3.4 3.4 0 0 1 3-3.4zM16.2 12.5a1.2 1.2 0 1 0 0 2.4h2.6v-2.4z"/>,
  },
  // form with a pen (apply)
  apply: {
    o: <><path d="M10.6 4H7.5A3.5 3.5 0 0 0 4 7.5v9A3.5 3.5 0 0 0 7.5 20h9a3.5 3.5 0 0 0 3.5-3.5v-3.2"/><path d="M18.3 3.6a1.9 1.9 0 0 1 2.7 2.7l-7.9 8-3.5.8.8-3.5z"/></>,
    s: <><path d="M10.6 4H7.5A3.5 3.5 0 0 0 4 7.5v9A3.5 3.5 0 0 0 7.5 20h9a3.5 3.5 0 0 0 3.5-3.5v-3.2" fill="none" strokeWidth="2.5" strokeLinecap="round"/><path d="M18.3 2.9a2.3 2.3 0 0 1 3.3 3.3l-8.1 8.2a1.6 1.6 0 0 1-.8.4l-3.1.7a.8.8 0 0 1-1-1l.7-3.1a1.6 1.6 0 0 1 .4-.8z"/></>,
  },
  // folder (my documents)
  upload: {
    o: <path d="M3.6 7.4A2.6 2.6 0 0 1 6.2 4.8h3.3l2.2 2.4h6.1a2.6 2.6 0 0 1 2.6 2.6v7.6a2.6 2.6 0 0 1-2.6 2.6H6.2a2.6 2.6 0 0 1-2.6-2.6z"/>,
    s: <path d="M6.2 4h3.5a1 1 0 0 1 .75.35l1.7 1.95h5.65A3.2 3.2 0 0 1 21 9.5v7.3A3.2 3.2 0 0 1 17.8 20H6.2A3.2 3.2 0 0 1 3 16.8V7.2A3.2 3.2 0 0 1 6.2 4z"/>,
  },
  // star (personal fund)
  fund: {
    o: <path d="m12 3.6 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 17l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z" strokeLinejoin="round"/>,
    s: <path d="M10.8 3.1a1.3 1.3 0 0 1 2.4 0l2.1 4.5 4.9.7a1.3 1.3 0 0 1 .7 2.2l-3.6 3.5.9 4.9a1.3 1.3 0 0 1-1.9 1.4L12 17.9l-4.4 2.4a1.3 1.3 0 0 1-1.9-1.4l.9-4.9-3.6-3.5a1.3 1.3 0 0 1 .7-2.2l4.9-.7z"/>,
  },
};

export const NAV_ICON_NAMES = Object.keys(ICONS);

// `solid` is true for the open page. `fallback` draws a name that is not in this set (kept so a new menu item never renders blank).
export function NavIcon({ name, solid = false, size = 24, fallback = null, className = "" }) {
  const g = ICONS[name];
  if (!g) return fallback;
  return solid ? (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth=".5" strokeLinejoin="round" className={className} aria-hidden="true" focusable="false">{g.s}</svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true" focusable="false">{g.o}</svg>
  );
}
