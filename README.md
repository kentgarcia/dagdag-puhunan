<div align="center">

# 🌱 Dagdag Puhunan

### Zero-interest loans for the small businesses of San Pedro, Laguna

One system for the whole loan, from the first application to the last payment.
Built for the **City Government of San Pedro**, its partner cooperatives, and the
market vendors, tricycle drivers and sari-sari store owners they serve.

![React](https://img.shields.io/badge/React-18-149eca?logo=react&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-build-646cff?logo=vite&logoColor=white)
![Express](https://img.shields.io/badge/Express-API-000000?logo=express&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20Auth-3ecf8e?logo=supabase&logoColor=white)
![Vercel](https://img.shields.io/badge/Deploy-Vercel-000000?logo=vercel&logoColor=white)
![Node](https://img.shields.io/badge/Node-%E2%89%A5%2020-5fa04e?logo=node.js&logoColor=white)
![Tests](https://img.shields.io/badge/API%20tests-509%20passing-2ea44f)

[What it does](#-what-it-does) ·
[Who uses it](#-who-uses-it) ·
[Try it](#-try-it-in-two-minutes) ·
[How it fits together](#-how-it-fits-together) ·
[Deploy](#-deploy) ·
[Security](#-security) ·
[Project map](#-project-map)

</div>

---

## ✨ What it does

A borrower applies. A cooperative officer checks the papers and visits the business. The
LGU decides, releases the money, and follows the repayments until the loan is closed.
Every step is recorded, every person sees only what their role needs, and the borrower can
see exactly where their own loan stands, in English or Filipino.

```mermaid
flowchart LR
    A[Pending] --> B[Under Verification]
    B --> C[Under Credit Investigation]
    C --> D[Approved]
    D --> E[Released]
    E --> F[Active]
    F --> G[Closed]
    F -. late .-> H[Overdue]
    H -. caught up .-> F
    C -. not approved .-> X[Rejected]
```

| | |
|---|---|
| 📝 **Applications** | Taken online, or encoded by an officer from the paper form. Loans run from ₱2,000 to ₱50,000 at **0% interest**. An optional exact pin marks the business on the map. |
| ✅ **Verification & credit investigation** | A checklist for the papers, then a field visit with findings and a recommendation, all kept with the file. |
| 💸 **Release & repayment** | One release dialog (cash, GCash or bank transfer, with a reference number). The system builds the schedule, records payments, adds penalties and keeps each receipt number. |
| 📍 **Borrower map** | Real OpenStreetMap tiles with clustering, a dark mode, a details panel, collection routes and a service-area guard. |
| 🔎 **Search that knows your role** | The top bar finds applications, loans, borrowers, accounts and log entries, but only the ones your menu allows. Borrowers search their own loan and papers. |
| 📊 **Oversight** | Program monitoring, reports with insights and period comparison, and a full activity log of who did what and when. |
| 🤖 **Kausap** | A staff assistant that answers questions about the program in English and Filipino. It says plainly what it can't do, and where to go instead. |
| 📒 **Kuwaderno** | The borrower's sales notebook. After a few months it suggests a repayment plan that fits how their business actually earns. The officer accepts or declines it. |
| 🛎️ **Bantay-Bayad & Lakad-Singil** | An early-warning list of who to visit first, and a collection round built from it. |
| 📱 **Phone first** | Every page is checked at 360 px. Large touch targets, one font family (Inter), light and dark themes. |

---

## 👥 Who uses it

| Role | What they do here |
|---|---|
| **MSME Borrower** | Apply, upload papers, follow the application, see the next payment and balance, keep the Kuwaderno. |
| **Coop Officer** | Take applications, digitize ledgers, verify papers, do credit investigations, collect. |
| **LGU Admin** | Decide, release loans, manage collections and Kuwaderno plans, run reports. |
| **City Councilor** | Read-only oversight of applications, loans, the map, reports and logs. |
| **System Administrator** | Manages accounts and reads the audit log. **Sees no borrower or program data.** |

Each role has its own menu, its own search and its own permissions, enforced twice: in the
screen, and again in the API and the database.

---

## 🚀 Try it in two minutes

You need **Node 20 or newer**. The demo needs no database and no accounts.

```bash
git clone https://github.com/kentgarcia/dagdag-puhunan.git
cd dagdag-puhunan
npm install
npm run dev
```

Open the address Vite prints. The app starts in **demo mode**: the sample data lives in your
browser only, a "Demo mode" banner is shown, and the sign-in page has a one-click list of demo
accounts for every role. "Reset demo data" in the account menu starts over.

### Demo accounts

Sign in with the **email**: staff on the **LGU Staff Portal** tab, borrowers on **MSME Portal**.
Passwords are not written here; the demo sign-in list fills them in. Every account asks for a
6-digit PIN of your choosing on first sign-in.

| Role | Email |
|---|---|
| LGU Admin | `maria.santos.demo@example.com` |
| Coop Officer | `jose.reyes.demo@example.com` |
| City Councilor | `hon.ligaya.demo@example.com` |
| System Administrator | `ramon.castillo.demo@example.com` |
| Borrower, active loan (the usual case) | `imelda.v.demo@example.com` |
| Borrower, **overdue** loan | `evangeline.s.demo@example.com` |
| Borrower, application under investigation, no loan yet | `marlon.d.demo@example.com` |
| Borrower, deactivated (shows the refusal message) | `teresita.v.demo@example.com` |

### Running against a real database

Use a **separate Supabase project** for development, never the live one.

```bash
cp .env.development.example .env.development   # fill in the Supabase URL and keys, keep DP_ENV=dev
npm run migrate:dev                            # tables, policies, storage bucket
npm run seed:dev                               # sample accounts and records (prints the passwords)
npm run dev:api                                # API on :4000      (terminal 1)
npm run dev:live                               # the app, live mode (terminal 2)
```

---

## 🧩 How it fits together

```mermaid
flowchart TB
    subgraph Browser
        UI[React app<br/>src/dagdagpuhunan-system.jsx]
    end
    subgraph Vercel
        API[Express API<br/>api/index.js → backend/src]
    end
    subgraph Supabase
        AUTH[Auth]
        DB[(Postgres<br/>RLS + triggers)]
        FILES[Storage]
    end
    UI -- /api --> API
    API --> AUTH
    API --> DB
    API --> FILES
    API -. optional .-> OCR[Google Vision OCR]
    API -. optional .-> MAIL[SMTP mail]
```

- **One mode switch.** With `VITE_API_BASE` empty the app runs entirely in the browser (demo).
  With `VITE_API_BASE=/api` it talks to the API. A live build leaves every demo password and
  demo account out of the page.
- **The database is the last line of defence.** Row-level security, a status-machine trigger and
  a database audit log keep the rules even if a request skips the API.
- **Self-hosted human check.** Sign-in, registration and recovery use
  [ALTCHA](https://altcha.org): one tick box, no pictures to read, no third-party service.
- **Limits that survive restarts.** Rate limits and used captcha challenges live in a database
  table, so they hold across every serverless instance.

---

## 🧰 Everyday commands

| Command | What it does |
|---|---|
| `npm run dev` | The app in demo mode |
| `npm run dev:api` / `npm run dev:live` | The API and the app against the development database |
| `npm run build` | Production build into `dist/` |
| `npm run test:api` | The API tests |
| `npm run migrate` / `migrate:dev` | Apply database migrations, once each |
| `npm run seed:dev` | Sample data, **development project only** |
| `npm run add-system-admin` | Create the first real System Administrator |
| `npm run set-password -- <email>` | Set an account's password |
| `npm run check:deploy` | Read-only readiness check before going live |

### Settings

`.env.example` lists every setting with placeholders only. The ones that matter:

| Variable | Needed for |
|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_KEY` | The database and sign-in. Server only: the service key never reaches the browser. |
| `DATABASE_URL` | `npm run migrate` from your own computer (never on Vercel) |
| `CAPTCHA_HMAC_KEY` | The human check. 32+ random characters, **required in production** |
| `CORS_ORIGIN`, `TRUST_PROXY_HOPS` | Which site may call the API, and how many proxies sit in front of it |
| `SMTP_*`, `MAIL_FROM` | Optional: password and PIN reset emails |
| `VITE_API_BASE` | `/api` for a live build, empty for demo |

---

## 🚢 Deploy

The app deploys to **Vercel**, with the data on **Supabase**.

1. Create a Supabase project. Put its URL and keys, and a `DATABASE_URL` for your own computer, in
   `.env` (copy `.env.example`). Run `npm run migrate`, then `npm run add-system-admin`.
2. Create the Vercel project from this repository. Add the same variables to Vercel, **except
   `DATABASE_URL`**, plus `VITE_API_BASE=/api`, `CORS_ORIGIN` and `CAPTCHA_HMAC_KEY`.
3. Deploy, run `npm run check:deploy`, and walk through the sign-in flows.

Two limits to know: uploads are capped at 4 MB a file on Vercel, and the ledger digitizer needs a
Google Vision service account. Never run `npm run seed` against a live project.

---

## 🔒 Security

- No password is published in the repository, the docs or a live page. The seed script refuses
  to run on a project not marked `DP_ENV=dev`, and gives every account a random password elsewhere.
- Staff sign in with a password **and** a personal 6-digit PIN. A reset code allows five wrong
  tries, counted atomically.
- Sign-in, reset and PIN limits are shared across servers (migration 023).
- Uploads are checked by type and size and served through the API, never by a public link.
- Privacy consent and loan terms are required before an application is reviewed.
- Every change is written to the activity log, in the app and again in the database.

---

## 🗺️ Project map

```text
src/
  dagdagpuhunan-system.jsx   the app: every page, role and store
  login/                     sign-in screens and the ALTCHA box
  shell/                     sidebar, menu icons, the menu and stages (navMap.js), the role-aware search (searchIndex.js)
  dashboard/                 borrower dashboard art slots
  config.js, main.jsx        start-up: live or demo mode
backend/
  src/routes/                auth, applications, loans, payments, documents, reports, ...
  src/lib/                   loan maths, risk, Kausap, notebook, captcha, rate-limit store, ...
  src/middleware/            auth, validation, errors
  migrations/                001-031, run in order; rollback/ holds the undo files
  scripts/                   migrate, seed, env check
  tests/                     node:test suites
api/index.js                 the whole API as one Vercel Function
scripts/                     deploy check, set password, add system admin
```

---

## ✅ Quality

- **509 API tests** (`npm run test:api`) cover the loan maths, status rules, the captcha, the
  limits, the reset flow, the exact pin, release, and the search rules.
- **Database tests** (opt-in): `backend/tests/db/` applies migrations 001 onward to a throwaway
  Postgres and checks the ones that move money or record what the office told a borrower (so far 029, penalty waivers; 030, requests for help; and 031, no double-posted penalty, with ten real sessions racing; plus the whole series applied in order and 025 to 031 rolled back and reapplied: 30 more tests), as signed-in accounts
  and as the API's service key. They are skipped unless `DP_TEST_DB_URL` names a server you may
  create databases on (see `backend/tests/db/harness.js`).
- Pages were checked in a real browser at desktop and phone widths, in each role.
- Schema changes are plain SQL files, each wrapped in a transaction and recorded once in
  `schema_migrations`.

---

<div align="center">

Capstone thesis prototype · City of San Pedro, Laguna · 2026

</div>
