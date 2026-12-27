# Crawlers Technologies — Finance OS

Internal finance & project management system: clients → projects → invoices → payments → expenses → profitability → reports.

**Start here:** [`docs/HOW_WE_COUNT_MONEY.md`](docs/HOW_WE_COUNT_MONEY.md) (the rules), then [`docs/DECISIONS.md`](docs/DECISIONS.md) (what changed from the PRD).

---

## Status

| Phase | Scope | Status |
|---|---|---|
| 1 — Foundation | Project setup, full database schema, login (password + Google Authenticator), team invites, roles & permissions, audit log, period locks, app shell & sidebar, dashboard KPIs | ✅ Done |
| — Finance engine | GST, revenue recognition, TDS, payment allocation, expense splits, numbering, cash flow — all with tests | ✅ Done (ahead of schedule) |
| 2 — Clients & Projects | Clients (GST state/GSTIN checks), projects with milestone builder, founder approval, mark-complete → confirm → earned, contract variations, monthly retainers, cancellation, project five-number overview, phone menu | ✅ Done |
| 3 — Invoices & Payments | GST invoices with approval and atomic numbering, advance/final/proforma, credit & debit notes, branded PDF invoices and receipts, email text, payments with TDS, matching to invoices, customer credit, void, receivables aging, approvals inbox, company settings, global search | ✅ Done |
| 4 — Expenses & Transactions | Expenses with GST, bills/receipts upload, overhead / one project / split costs, approval by amount (≥ threshold → founder), mark paid, bank & cash accounts with live balances, money in/out, transfers, refunds from client credit, reversals, salaries & founder withdrawals hidden from accountants | ✅ Done |
| 5 — Dashboard & Reports | Period filter, 8 KPIs incl. estimated vs actual project profit, 4 charts (earned vs received, cash flow, project profitability, expenses by category), recent money movements, 6 reports (monthly, revenue, project profitability with overhead share, receivables aging, expenses, cash flow), CSV / Excel / PDF export, month-end close & reopen | ✅ Done |
| 6 — Testing & Deployment | 214 automated tests + 21-step browser test (engine, database, screens, full lifecycle, real Chrome) — see `docs/TESTING.md`. Hosting kit for the Hostinger VPS ready — see `docs/DEPLOY.md`; CA sign-off next | 🟡 Ready to deploy |

---

## Run it on your Mac

You need **Node.js 20+** and **PostgreSQL** (Postgres.app is easiest: https://postgresapp.com).

```bash
cd ~/Desktop/crawlers-finance-os

# 1. Install packages
npm install

# 2. Settings
cp .env.example .env
#    DATABASE_URL  -> your Postgres
#    AUTH_SECRET   -> output of:  openssl rand -base64 48
#    SETUP_TOKEN   -> output of:  openssl rand -hex 16
cp .env .env.local

# 3. Create the database tables
createdb crawlers_finance
npm run db:migrate

# 4. Start
npm run dev                 # http://localhost:3000
```

5. Open http://localhost:3000. It goes to **First-time setup**: enter the SETUP_TOKEN, your name, email and password.
6. Scan the QR code with **Google Authenticator**, type the 6-digit code, and **save the 8 recovery codes**.
7. Run `npm run db:seed` once to add expense categories and default accounts.
8. Add the team from **Team → Invite someone**. Copy the link and send it on WhatsApp/email; they set a password and scan their own QR code.

## How login works

| Step | What happens |
|---|---|
| Password | Checked against a scrypt hash. 5 wrong tries (password or code) locks the account for 15 minutes. |
| 6-digit code | From Google Authenticator (any TOTP app works). Each code works only once. ±30 seconds of phone clock drift is accepted. |
| Session | Random token in a secure, httpOnly cookie; only its hash is stored. Signs out after 2 hours idle or 12 hours total. |
| Lost phone | Use one of the 8 recovery codes, or the founder sends a **reset link** from the Team page (new password + new QR code). |
| Forgot password | The founder sends a reset link from the Team page. |
| Founder lost phone *and* recovery codes | Server admin runs: `npx prisma studio` → users → clear `totp_secret_enc` and `totp_enabled_at` for the founder, then log in and scan a new QR. |

Authenticator secrets are encrypted in the database (AES-256-GCM, key derived from AUTH_SECRET). **Back up AUTH_SECRET** with the database backups — without it, everyone must set up the Authenticator again.

## How the code is organised

```
prisma/
  schema.prisma          all tables, with comments explaining each rule
  migrations/            init + integrity_guards (DB triggers that block tampering)
  seed.ts                expense categories, default accounts
src/
  lib/financial/         ★ the finance engine — pure functions, fully tested
    money.ts             Decimal maths (never JS numbers for money)
    gst.ts               CGST/SGST/IGST/zero-rated calculation
    revenue.ts           when revenue is earned (milestones, retainers, advances)
    allocation.ts        payments → invoices, TDS, balances, aging
    expense-allocation.ts  split shared costs across projects
    numbering.ts         CT/INV/2026-27/0001, Indian financial year
    cashflow.ts          balances & cash flow (transfers/withdrawals separated)
  lib/permissions/       role matrix + approval rules (PRD §2)
  lib/pdf/documents.ts   branded invoice / receipt PDFs (pdfkit + Inter font in assets/fonts, SIL OFL)
  lib/india/             GST state codes, amount in words (lakh / crore)
  lib/auth/              password hashing, Google Authenticator (TOTP), encryption, cookies,
                         context.ts = who is calling + which company (every request)
  modules/auth/          login, 2FA setup, sessions, invites, password resets
  lib/db/prisma.ts       DB client + financial transaction helper
  modules/               services that write to the DB (audit + period checks inside)
    audit/  periods/  clients/  projects/  invoices/  payments/  settings/
    reports/dashboard.service.ts
  app/login, app/setup, app/invite   sign-in, first-run setup, invite/reset links
  app/(app)/             pages behind login (dashboard, team, projects, invoices…)
  components/            layout (sidebar, header) and shared UI
docs/                    rules and decisions for the team
```

## Phase 2 — how projects work (for the team)

1. **Add the client** — the state decides CGST+SGST (Karnataka) or IGST; clients abroad are Export (LUT).
2. **Create the project** as a draft — enter the contract value and the payment milestones. Tick *Advance* for deposits, mark one row *Final*. The form shows when the milestones add up.
3. **Founder clicks Approve & activate** — only possible when the milestones add up to the contract value.
4. **PM clicks Mark complete** when a stage is done → **founder / finance manager clicks Confirm & earn** → the amount is added to Earned. The advance is earned together with the final milestone.
5. **Scope change?** Request a variation (+ or −). Only the founder can approve; an increase adds a new milestone, a reduction comes off the final milestone.
6. **Monthly retainers** (SEO, ads, maintenance): click *Record finished months* — each finished month is earned once.
7. **Cancel** (founder only): confirmed work stays earned; choose to refund or keep the unearned advance.

## Phase 3 — invoices & payments (for the team)

**First, once:** Settings → fill in GSTIN, PAN, address, bank details and terms. They are printed on every invoice.

**Invoicing**
1. Open the project and click **Create invoice** next to a milestone (or Invoices → New invoice). The advance milestone becomes an *Advance invoice* automatically.
2. GST is decided for you from the client's state: Karnataka → CGST + SGST, other states → IGST, abroad → no GST (LUT).
3. Click **Save & send for approval**. A finance manager or the founder clicks **Approve & issue** — only then does it get its number (CT/INV/2026-27/0001). Nobody approves their own invoice except the founder.
4. Download the PDF, copy the ready-made email text, attach the PDF and send it.
5. Issued invoices can't be edited. To reduce one, issue a **credit note**; to add a charge, raise a **debit note**. An invoice raised by mistake with nothing paid can be **cancelled** (its number is never reused).
6. **Proforma** = quotation (CT/PI/…, no GST, not owed). Click **Convert to tax invoice** when the client confirms.

**Payments**
1. Invoice page → **Record payment** (or Payments → Record payment).
2. Enter what reached the bank, plus any **TDS** the client deducted. Both together settle the invoice.
3. Enter the UTR / UPI reference — the same reference can't be entered twice.
4. **Fill oldest first** spreads the money over unpaid invoices; anything left stays as client credit and can be applied later from the payment page.
5. Every payment gets a numbered receipt PDF (CT/RCPT/…). A wrong payment is **voided** by the founder — never deleted.

## Phase 4 — expenses & money accounts (for the team)

**First, once:** Settings → Bank & cash accounts. Add each bank account, cash box and payment gateway with its opening balance (don't type full account numbers — the last 4 digits are enough).

**Expenses**
1. Expenses → **New expense**. Enter the amount *before GST* and the GST on the bill separately, pick a category, and attach the bill (PDF or photo, up to 10 MB).
2. Choose who it is for: **Company overhead**, **One project**, or **Split across projects** (by % or ₹). Project costs reduce that project's profit.
3. **Save & send for approval.** Below the threshold (default ₹10,000 incl. GST) a finance manager can approve; at or above it, only the founder. Nobody approves their own expense (founder excepted, flagged in the audit log).
4. Once approved, click **Mark … paid** and pick the account the money left from. That creates the bank entry — don't add it again under Transactions.
5. **Salaries** is a restricted category: accountants don't see those expenses unless the founder grants access on the Team page.

**Transactions**
- Client payments and paid expenses appear here automatically. Use **Record money in / out** only for everything else: owner contributions, loans, bank charges, other income, refunds to clients (pick the client payment it comes from) and founder withdrawals (restricted).
- **Transfer between accounts** moves money between our own accounts; it never counts as income or expense.
- A wrong entry is **reversed** by the founder (with a reason), never deleted. Balances are always calculated, never typed.

## Phase 5 — dashboard, reports & month-end (for the team)

- **Dashboard:** pick the period at the top right (this month, last month, this or last financial year, or a custom range). Short periods show the last 6 months in the trend charts. Every chart has **Show as table** under it.
- **Reports:** six tabs — Monthly summary, Revenue, Project profitability, Receivables aging, Expenses, Cash flow. Each exports to **CSV, Excel or PDF** (founder and finance manager). Exports are logged in the audit trail.
- **Project profitability** = earned − direct project costs − a share of company overhead. Overhead is shared out in proportion to each project's earned revenue in the period.
- **Month-end close** (Reports → Month-end close, founder only): when a month is over and its invoices/expenses are approved, close it. Nothing dated in a closed month can be added or changed, so its reports never move. Reopening needs a reason and is logged.

## Agents, commission & signature (for the team)

**Middleman commission**
1. New project → tick **"A middleman (agent) brought this project"**. Pick the agent (or **+ New agent…**), choose **%** or **₹**, and type our price — the contract value fills in as our price + commission (₹10,000 + 30% → ₹13,000).
2. Choose when the agent gets paid: **same % as the client pays** (default), **custom steps**, or **after the client pays in full**.
3. Invoices and receipts show only the client price — the commission never appears on them.
4. As the client pays, the project page shows **Can be paid now**. The founder clicks **Record payout** (paid from the chosen account); a finance manager's request goes to Approvals.
5. **Agents** (sidebar) lists every agent with total commission, paid, payable now and still to come.

**Signature on invoices & receipts:** Settings → *Authorised signature* → upload a PNG/JPG (a stamp with "For Crawlers… / Director" works as is).

**Download & Done:** on an invoice or receipt, click Download, then **Done** to close the tab (or go back to the invoice).

## Rules for developers

1. **No money maths with JavaScript numbers.** Use `D()`, `round2()`, `sum()` from `lib/financial/money.ts`.
2. **Finance logic lives in `lib/financial`** (pure, tested) — never inside React components.
3. **Every server action starts with `requireActor("<permission>")`** and filters by `actor.companyId`.
4. **Every money change runs in `withFinancialTx`** and calls `writeAudit` and `assertPeriodOpen` inside it.
5. **Never edit or delete posted records.** Use credit notes, debit notes, reversals or voids. The database will refuse anyway.
6. **New rule? Write the test first** in `lib/financial/__tests__`.
