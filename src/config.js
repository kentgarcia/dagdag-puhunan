// Runs before the app (main.jsx imports it first), so the app sees these values
// when it starts. Both come from Vercel environment variables at build time.
//
// VITE_API_BASE      "/api" → live mode: the app talks to the API on this domain,
//                    and the data is on Supabase. Leave it empty → demo mode: the
//                    data stays in the browser and a "Demo mode" banner is shown.
// VITE_SHOW_DEMO_ACCOUNTS "1" lists the demo accounts on the sign-in page in live mode.
//                    Off by default: the live accounts are seeded with those same
//                    passwords, so never turn it on for a public address.
// VITE_UPLOAD_MAX_MB "4" on Vercel: Vercel Functions accept request bodies up to
//                    4.5 MB, so files are capped at 4 MB (same as UPLOAD_MAX_MB).
const apiBase = String(import.meta.env.VITE_API_BASE || "").trim();
if (apiBase) window.__API_BASE__ = apiBase;

const maxMb = Number(import.meta.env.VITE_UPLOAD_MAX_MB);
if (maxMb >= 1 && maxMb <= 8) window.__UPLOAD_MAX_MB__ = maxMb;

if (String(import.meta.env.VITE_SHOW_DEMO_ACCOUNTS || "") === "1") window.__SHOW_DEMO_ACCOUNTS__ = true;

// VITE_SHOW_DEMO_UI  "1" brings the demo labels and shortcuts back while running `npm run dev`.
//                    By default the dev server hides them (the "Demo mode" banners, the demo
//                    account list, the sample Google picker), so the sign-in page looks the way
//                    it does in production. Builds and deployments are not affected.
// VITE_CARTO_KEY     optional. A free CARTO basemaps key (carto.com/basemaps/apikey).
//                    Set → the street map uses CARTO Voyager. Unset → OpenStreetMap
//                    (no key needed). It is visible in the browser, so restrict the
//                    key to your site's address in CARTO's settings.
const cartoKey = String(import.meta.env.VITE_CARTO_KEY || "").trim();
if (cartoKey) window.__CARTO_KEY__ = cartoKey;

// Dev server only: hide the demo labels and shortcuts unless asked for (see VITE_SHOW_DEMO_UI above).
// This checks MODE, not DEV: the shared .env has a NODE_ENV line (meant for the backend) that Vite
// also reads, which makes import.meta.env.DEV true even in `vite build`. MODE is only "development"
// for `vite` / `npm run dev`, so builds and deployments always keep the demo UI.
if (import.meta.env.MODE === "development" && String(import.meta.env.VITE_SHOW_DEMO_UI || "") !== "1") window.__HIDE_DEMO_UI__ = true;
