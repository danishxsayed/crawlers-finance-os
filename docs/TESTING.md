# Testing — Crawlers Finance OS

**232 automated tests in 26 files + 23 browser end-to-end steps. All passing (27 Dec 2026).**
Coverage of `src/lib`, `src/modules` and `src/components`: **89% of lines** and **84% of statements**. The money engine (`lib/financial`) and permissions are at 100%.

## Running the tests

```bash
npm install                 # once, to get the test libraries
npm test                    # everything; database tests are skipped without a test DB
npm run test:coverage       # same, plus a coverage table (coverage/index.html)
```

The database tests need an **empty** PostgreSQL database. It must not be the real one, because the tests create and delete data:

```bash
createdb cfo_test
DATABASE_URL=postgresql://USER:PASS@localhost:5432/cfo_test npx prisma migrate deploy
TEST_DATABASE_URL=postgresql://USER:PASS@localhost:5432/cfo_test npm test
```

Each database test file builds its own company (founder, finance manager, accountant, client "Danish", Bank ₹1,00,000 and Cash accounts) with `makeCompany()` in `src/test/fixtures.ts`. Tests never touch each other's data.

## Running the browser end-to-end tests

```bash
createdb cfo_e2e                       # a throw-away database — it is WIPED each run
npm run build
E2E_DATABASE_URL=postgresql://USER:PASS@localhost:5432/cfo_e2e npm run e2e
```

This starts the real production app on port 3100 and drives Google Chrome like three people in the office. It refuses to run unless the database name contains "e2e" or "test". If a step fails, screenshots of every person's screen and the server log go to `e2e/output/`. It takes about 1 minute; one step waits 30 seconds for a fresh Google Authenticator code.

## The four kinds of test

| Kind | Where | What it checks |
|---|---|---|
| **Engine** (pure) | `src/lib/**/__tests__` | GST, revenue, allocation, commission, numbering, words, money, Indian commas, passwords, 2FA, permissions. No database. |
| **Service** (database) | `src/modules/__tests__/*.integration.test.ts` | Every business rule end to end against real PostgreSQL: who may do what, which numbers change, what is refused. |
| **Screen** (jsdom) | `src/components/__tests__/*.test.tsx` | Forms and menus as a person uses them: typing, clicking, Escape. Server actions and the router are fakes. |
| **Integration: lifecycle** | `src/modules/__tests__/lifecycle.integration.test.ts` | One project's whole month across every module. The books must tie out at each step (see below). |
| **Integration: browser** | `e2e/run.ts` | The real built app in Chrome with a fresh database: setup, invites, 2FA, roles, every main flow, downloads and permissions over HTTP. |

### The lifecycle test: one month, every module

Client Danish · our price ₹1,00,000 + 30% agent (Farhan) = ₹1,30,000 · milestones 30 / 30 / 40 · GST 18%.

1. Project set up with the agent; client price splits into ₹1,00,000 ours and ₹30,000 agent.
2. Advance invoice ₹46,020 (CGST ₹3,510 + SGST ₹3,510). Nothing is earned yet.
3. Client pays ₹45,240 + ₹780 TDS. The invoice is paid, the advance is earned (non-refundable), and the bank only sees ₹45,240.
4. Agent ₹9,000 becomes due (30% of 30,000) and the founder pays it. Asking for ₹9,001 is refused. The payout is counted as a project cost.
5. ₹5,900 office expense goes to overhead, not to the project.
6. Design milestone confirmed → ₹78,000 earned → invoiced → ₹20,000 part payment.
7. The month-end report, cash flow, receivables (₹26,020), profitability (₹69,000 gross), dashboard and agent totals all agree. Bank shows ₹1,50,340.
8. November closed. Payments, transactions, milestone confirmations and even drafts dated in November are refused, while December still works. Reopening needs a reason.
9. Every step left an audit-log entry.

### The browser test, step by step

First-run setup with 2FA → company details and UPI (a bad UPI ID is refused) → bank account → invite a finance manager and an accountant, each sets up 2FA (an invite link works once) → the accountant is kept out of Team and Settings → signed-out visitors can't open pages or PDFs → client from the "+ New" menu (the menu closes) → project with our price + 30% agent and milestones in % → founder activates → advance invoice with 18% GST → founder approves from Approvals → PDF downloads → payment with TDS auto-fills from the invoice → receipt downloads, Done goes back to the invoice → invoice paid, advance earned, ₹9,000 agent payout due → dashboard figures → all 6 reports open and export CSV/Excel/PDF (accountants can't pull profitability) → ₹14,160 expense needs the founder, not the finance manager → close November, a November expense is refused, reopen with a reason → archiving an active project with invoices is refused with an explanation → archive and restore a draft project from the ⋮ menu → the accountant can't approve → sign out kills the old session → sign back in with password + code.

The run also fails if the server logs an error or the browser shows a page error.

### Bugs the integration tests found (fixed)

| Found | Problem | Fix |
|---|---|---|
| Browser test | An accountant opening a page their role can't use (e.g. `/team`) got a crash page | They now see "You don't have access to that page" with a link back to the dashboard (`/no-access`) |
| Browser test | A draft expense or invoice could be saved with a date in a closed month. It could never be sent on, and it blocked closing the month again | Saving is refused at once: "2026-11 is closed. Ask the founder to reopen it, or date this entry in an open month." |

## Feature → tests

| Feature | What is tested | File(s) |
|---|---|---|
| **Sign-in & 2FA** | password rules, lockout, TOTP setup/verify, recovery codes, invites, sessions expire/revoke, cookies (httpOnly, tamper-proof pending step), signed-out → /login, 2FA required, role checks | `auth-lib`, `auth.integration`, `session-formdata.integration` |
| **Roles & permissions** | founder / finance manager / accountant matrix; restricted (founder) items hidden from accountants; sidebar per role | `permissions`, `features.integration`, `forms` |
| **Clients** | GSTIN required when registered, GSTIN state must match, foreign = export under LUT, accountants can't add, search, edit, client totals (invoiced / received / pending); client form fields by country | `features.integration`, `forms` |
| **Projects & milestones** | milestone plan must add up, one final milestone, activation, status changes, completion & confirmation → revenue, archive/restore, ⋮ quick actions per status & role, milestone builder (₹ / %, left to assign, over contract), monthly projects | `projects.integration`, `milestones`, `revenue`, `components`, `forms` |
| **Non-refundable advance** | earned when the advance invoice is fully paid, reversed if the payment is voided, settings toggle and the sweep, "Earn advance now" | `advance.integration` |
| **Agent commission** | % or ₹ on top of our price, hidden from client, payout in line with client payments / custom steps / full payment only, payouts as project expenses, unique agent names, PAN check, per-agent totals, remove commission; commission fields in the project form (10,000 + 30% → 13,000) | `commission`, `commission.integration`, `features.integration`, `components` |
| **Invoices** | GST same-state / other-state / export / unregistered, numbering per FY, approval flow (submit, approve, reject back to draft), delete draft, cancel only unpaid, credit notes capped at the balance, proforma → tax invoice, overdue + ageing buckets, lists & filters, email text; invoice form live totals, milestone one-click billing, debit note picker | `invoices.integration`, `features.integration`, `money-gst`, `forms` |
| **Invoice PDF** | company details, bank box, UPI QR only while money is due, single page, signature | `features.integration`, `invoices.integration` |
| **Payments & receipts** | allocation to invoices, TDS, duplicate UTR blocked, over-allocation blocked, unapplied credit applied later, void (founder only) reopens invoices; payment form: defaults to oldest invoice / the one you came from, TDS lowers the received amount, switching invoice, manual split | `invoices.integration`, `features.integration`, `allocation`, `components` |
| **Expenses** | draft → submit → approve, founder approval at/above threshold, project / overhead / split costs, bills attached; expense form threshold message & cost choice | `expenses.integration`, `features.integration`, `forms` |
| **Accounts & transactions** | no full account numbers in notes, unique names, can't archive with a balance, transfers keep the total, reversals (founder only, once), founder withdrawals restricted, refunds need a client, nothing before the opening date | `features.integration` |
| **Bills & attachments** | PDF/PNG/JPG checked by content (not file name), empty file refused, other companies can't read or attach | `features.integration` |
| **Milestones billed in parts** | a ₹1,37,500 milestone billed ₹55,000 then the balance; can't bill more than what's left (drafts hold their share); "Paid" only when the whole milestone is billed and paid; a client paying ₹10,000 of a full invoice shows part paid with the amount still due; a non-refundable advance billed in parts is earned only when the last part is paid; in the browser: bill ₹20,000 of ₹39,000, pay it, see "Part paid" and "Bill the remaining ₹19,000", over-billing refused | `milestone-billing`, `milestone-billing.integration`, `forms`, `e2e/run.ts` |
| **Project documents** | quotation / agreement / NDA / PO / other labels, Word & Excel accepted for projects only, renamed programs refused, 15 MB limit, accountants view-only, other companies blocked, remove hides but keeps audit trail; in the browser: attach on the New project form, upload more on the project page, PDF opens / Word downloads, signed-out visitors refused | `project-documents.integration`, `e2e/run.ts` |
| **Settings** | company details, UPI ID format, advance policy toggle, signature PNG/JPG under 1 MB + remove, accountants can't change | `features.integration`, `commission.integration` |
| **Dashboard & reports** | KPIs, cash flow, every report (monthly, revenue, profitability, receivables, expenses, cash flow) builds with matching columns, accountants see only theirs, CSV/Excel/PDF export, period filter (presets + custom range) | `reports.integration`, `features.integration`, `components` |
| **Month-end close** | checklist blocks on drafts, close/reopen, closed months refuse changes, month list | `reports.integration`, `features.integration` |
| **Amount boxes** | Indian commas while typing (2,50,000 / 12,34,567.5), no letters, minus only where allowed | `indian-number`, `components` |
| **Header & small UI** | "+ New" menu closes on outside click, Escape, choosing an item, page change; Download + Done (back to list / closes own tab); toasts; copy button | `components` |

## Not covered by automated tests (checked by hand)

- Pages that only display data, with no logic of their own: charts, KPI cards, the header bar, mobile nav, the settings and sign-in page layouts.
- How the PDFs look. The tests check the content, the QR code and that it fits on one page, not the visual layout.
- Safari and phones. The browser test runs in Chrome only. Before each release, do a quick manual pass on Safari and a phone.

## Adding a test

1. Start from `makeCompany(db)` in `src/test/fixtures.ts`. Use `t.project("100000")` and `t.invoice("5000", { projectId })` to set up quickly.
2. For a business rule, write the test that should fail first, then change the code.
3. For a screen, put `// @vitest-environment jsdom` at the top of the file and mock `next/navigation` and the page's `actions` module (see `components.test.tsx`).
