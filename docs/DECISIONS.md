# PRD v1.1 — decisions made while building

These close the gaps found in the PRD v1.0 review. Each one is already reflected in the code and schema.

| # | Topic | Decision | Where in code |
|---|---|---|---|
| 1 | Revenue recognition | Milestone confirmation (fixed price) / end of month (retainers). Advance earned with final delivery. See HOW_WE_COUNT_MONEY.md | `src/lib/financial/revenue.ts`, `revenue_entries` table |
| 2 | Earned revenue storage | Separate append-only ledger (`revenue_entries`), so every rupee of revenue traces to a confirmed milestone | `prisma/schema.prisma`, DB trigger |
| 3 | TDS | Payment stores `amount_received` + `tds_amount`; `gross_amount` settles invoices | `src/lib/financial/allocation.ts` |
| 4 | GST | CGST+SGST / IGST / zero-rated from client state + GST treatment; SAC code per line; LUT number in settings | `src/lib/financial/gst.ts` |
| 5 | Credit & debit notes | Stored in the `invoices` table (`document_type`) linked to the original invoice — one numbering, PDF and receivables engine | schema `Invoice.originalInvoiceId` |
| 6 | Account balances | Never stored. Opening balance + posted transactions | `src/lib/financial/cashflow.ts` |
| 7 | Financial periods | `financial_periods` table; closed months reject entries; founder reopens | `src/modules/periods/periods.ts` |
| 8 | Founder approvals | Nobody approves their own request, except the founder (final authority) — flagged in the audit log | `src/lib/permissions/index.ts` |
| 9 | Restricted data | Salary category + founder withdrawals flagged `is_restricted`; accountants need an explicit grant | `CompanyUser.canViewRestricted` |
| 10 | Multi-currency (MVP) | Record currency + manually entered exchange rate on each document; all reports in INR. Automatic rates in V2 | `exchange_rate`, `*_base` columns |
| 11 | Immutability | DB triggers: audit log and revenue ledger append-only; issued invoices, payments, transactions cannot be deleted | `prisma/migrations/*_integrity_guards` |
| 12 | Duplicate payments | Unique (account, UTR/reference) | schema `Payment` |
| 13 | Missing tables added | `vendors`, `financial_periods`, `notifications`, `company_settings`, `revenue_entries` | schema |
| 14 | Login (replaces Clerk, 26 Nov 2026) | Built in-house: email + password (scrypt), then a mandatory Google Authenticator code (TOTP, RFC 6238). 8 one-time recovery codes. Lockout after 5 failures for 15 min. Sessions 2 h idle / 12 h max. No outside auth service, no monthly cost | `src/lib/auth`, `src/modules/auth` |
| 15 | Adding people | Founder creates an invite link on the Team page and shares it (no email provider yet). Same for password/phone resets. Links work once and expire in 72 h | `Invitation` table, Team page |
| 16 | First-run setup | `/setup` creates the founder account, protected by the `SETUP_TOKEN` from the server `.env`; disappears after first use | `src/app/setup` |

## Phase 3 decisions (invoices & payments)

| # | Topic | Decision |
|---|---|---|
| 17 | Invoice approval | Every invoice and debit note goes Draft → Pending approval → Issued. Finance manager or founder approves; the creator can't approve their own (founder excepted, flagged in the audit log). |
| 18 | Numbering | Number given at issue, atomically, per series and financial year: CT/INV (tax & final), CT/ADV (advance), CT/PI (proforma), CT/CN (credit note), CT/DN (debit note), CT/RCPT (receipts). Cancelled numbers are never reused. |
| 19 | One bill per milestone | A milestone can sit on only one live invoice (proformas excepted), so nothing is billed twice. |
| 20 | Credit notes | Issued by finance manager / founder straight away (numbered), at the original invoice's GST rate, and never more than the unpaid balance. Refunds of money already paid come with Phase 4. |
| 21 | Cancelling | Only issued invoices with nothing paid or credited. Otherwise use a credit note. |
| 22 | Payments | Gross (received + TDS) settles invoices; the bank account records only what was received. Unapplied money stays as client credit. Duplicate guard: same account + same UTR. Void (founder) reverses the bank entry and frees the UTR. |
| 23 | Overdue | An invoice past its due date with a balance shows as Overdue automatically. |
| 24 | Email | The app prepares the email text (subject, body, bank details) for copying; automatic sending waits for an email provider. |

## Phase 4 decisions (expenses & transactions)

| # | Topic | Decision |
|---|---|---|
| 25 | Expense amount | Entered before GST, with the bill's GST separately. Reports and project costs use the amount before GST (GST is claimed back as input credit); the bank entry is the full amount paid. |
| 26 | Expense approval | Draft → Pending → Approved/Rejected. Total incl. GST ≥ company threshold (default ₹10,000) needs the founder; below it a finance manager can approve. No self-approval except the founder (flagged). |
| 27 | Expense numbering | CT/EXP/2026-27/0001, given when the expense is sent for approval. Drafts have no number. |
| 28 | Cost allocation | Overhead, one project, or split by % / ₹. Splits must add up exactly; rounding paisa go to the last line. |
| 29 | Paying an expense | "Mark paid" creates the bank entry (Expense payment, OUT) in one step, so it can't be entered twice. |
| 30 | Accounts | Balance = opening balance + posted entries, always calculated. Only the founder adds or archives accounts. Full bank account numbers are refused in notes. |
| 31 | Transfers | Two linked entries (out + in) with one transfer id; excluded from income, expense and net cash movement. |
| 32 | Refunds | A refund to a client can be tied to a client payment's unused credit, which it reduces. |
| 33 | Corrections | Posted entries are reversed by the founder with a reason (a mirror entry), never edited or deleted. |
| 34 | Restricted | Salaries category and founder withdrawals are restricted: hidden from accountants unless granted; in reports they are grouped as "Restricted". |
| 35 | Attachments | Stored on the server disk (`STORAGE_DIR`, default `./storage`), PDF/PNG/JPG/WebP only (checked by file content), 10 MB max, downloadable only by signed-in users. Move to S3/R2 at deployment. |

## Phase 5 decisions (dashboard, reports, month-end)

| # | Topic | Decision |
|---|---|---|
| 36 | Periods | This month, previous month, this FY, previous FY, custom — all in IST, FY from the company's start month (April). |
| 37 | KPI definitions | Earned = revenue ledger by date earned. Received = cash that reached the bank (TDS excluded). Pending = open invoice balances today. Expenses = approved, before GST. Net cash = money in − money out, transfers excluded. Estimated profit = revised contract − estimated costs (only projects with estimates). Actual profit = earned − direct project costs. |
| 38 | Overhead in project profit | Overhead for the period is shared in proportion to each project's earned revenue in that period; paisa rounding goes to the largest project so totals tie out. If nothing was earned, overhead is shown but not shared. |
| 39 | One source for reports | Screen, CSV, Excel and PDF are built from the same table, so they always match. CSV/Excel cells starting with = + − @ are escaped (formula injection). |
| 40 | Who sees what | Accountants: revenue, receivables, expenses, cash flow; no profitability or monthly summary, no exports. Finance manager: everything, can't close months. Founder: everything plus close/reopen. |
| 41 | Month-end close | Founder only, after the month ends. Blocked while invoices or expenses in that month are still draft/pending; warnings (unconfirmed milestones, unpaid expenses, unmatched payments) don't block. Reopen needs a reason; both are audit-logged. |
| 42 | Chart colours | Brand pink, blue, violet — checked for colour-blind safety and contrast. Green/red/amber are kept for good/bad/pending only. One y-axis per chart; every chart has a table view. |

## Commission, signature & receipts (20 Dec 2026)

| # | Topic | Decision |
|---|---|---|
| 43 | Middleman commission | An agent's commission is set per project as % on top of our price or a fixed ₹ amount. The contract value is the client price and already includes it (₹10,000 + 30% = ₹13,000, commission ₹3,000). Percentage commission follows approved variations; a fixed amount doesn't. |
| 44 | Hidden from clients | Commission never appears on quotations, invoices, credit notes or receipts. Only the founder and finance manager see the commission section and the Agents page. |
| 45 | When agents are paid | Default: same % as the client has paid (excluding GST; TDS deducted by the client counts as paid). Per project it can be custom steps ("client paid ≥ X% → agent due Y%") or only after full payment. Nothing is due before the client pays. |
| 46 | Payouts are project expenses | Each payout is an expense in the "Agent Commission" category charged to the project, so it reduces project profit and follows the normal approval/payment rules. The founder can approve and pay in one step (logged as a founder self-approval); a finance manager's payout waits in Approvals. A rejected payout frees the amount again. |
| 47 | Changing / removing | Commission can be changed but never below what has already been paid or requested, and can't be removed once anything has been paid or requested. |
| 48 | Authorised signature | One signature image (PNG/JPG, under 1 MB) in Settings is printed on invoices, credit/debit notes and receipts. If the image already shows "For … / Director" (a stamp), the PDF doesn't repeat that text. Without an image, a line is left to sign by hand. |
| 50 | Non-refundable advances (21 Dec 2026) | Crawlers doesn't refund advances, so by default (Settings → Advances) an advance is earned as soon as its invoice is fully paid, dated the payment date. Final delivery then earns only its own amount. A part-paid advance stays held until fully paid. If the payment is voided, the advance goes back to held (a reversal entry). Unticking the setting restores "earned with final delivery". |
| 49 | Download & Done | Invoice and receipt pages have Download + Done. Done closes the tab if it was opened as its own tab, otherwise goes back to the invoice / project. |

## Open questions for the founder / CA
- Confirm the revenue recognition rules with the CA.
- GST registration state and LUT number for export invoices.
- Expense approval threshold (default ₹10,000).
- Is sharing overhead by earned revenue the right basis, or should it be by hours/headcount?
- Should expenses count with or without GST in profit (currently without, as input credit is claimed)?
- Agent commission: does TDS under section 194H apply to our agents (it depends on the yearly amount paid per agent)? Today the app pays the full commission with no TDS deduction.
- Should commission be counted as a cost when it's paid (current) or when the related revenue is earned?
- Invoice series needed besides the default (e.g. separate series for SaaS products Waptrix / Clerix?).
