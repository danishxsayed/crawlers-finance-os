# How we count money

*Read this first. Everyone who touches Finance OS (founder, finance, developers) should be able to explain these rules.*

## The one rule

> **We earn money when we finish work, not when we send a bill or the client pays.**

## The five numbers

| Term | Plain meaning | Changes when… |
|---|---|---|
| **Contract value** | What the client agreed to pay for the whole project | Contract signed, or a variation is approved |
| **Earned** | Value of the work we have actually finished | A milestone is confirmed complete |
| **Invoiced** | What we have billed the client | An invoice is issued |
| **Received** | Money that has reached us (incl. TDS the client deducted) | A payment is recorded |
| **Advance held** | Money paid to us before we did the work | We get paid ahead of the work; drops as work is completed |

## Rules

1. **Fixed-price projects** (websites, apps, software): a milestone's amount is **earned** when the project manager marks it **Completed** *and* the founder or finance manager **Confirms** it.
2. **Advance payments**: Crawlers' advances are **non-refundable**, so an advance is **earned as soon as the client pays it in full** (see "Our advance policy" below). If a company setting is switched off, advances are instead *held* and earned together with the final milestone.
3. **Monthly services** (SEO, performance marketing, maintenance): each month's fee is earned at the **end of that month** of service.
4. **Cancelled projects**: confirmed milestones stay earned. Any unearned advance is either **refunded** or **kept as a cancellation fee**. The founder decides.
5. **Profit = Earned revenue − project costs.** Never use cash received to judge profit.

## Worked example — ₹7,00,000 app project

Milestones: Advance ₹2L (billing only) · Design ₹1.5L · Development ₹2L · Final delivery ₹1.5L

| What happened | Earned | Received | Client owes | Advance held |
|---|---:|---:|---:|---:|
| Contract signed, advance paid | ₹0 | ₹2L | ₹0 | ₹2L |
| Design approved, invoice sent | ₹1.5L | ₹2L | ₹1.5L | ₹2L |
| Design invoice paid | ₹1.5L | ₹3.5L | ₹0 | ₹2L |
| Development done and paid | ₹3.5L | ₹5.5L | ₹0 | ₹2L |
| Final delivery, paid | **₹7L** | **₹7L** | ₹0 | ₹0 |

On day one the bank has ₹2L but we have earned **nothing** — we still owe the client that work. That is why "Revenue Earned" and "Money Received" are separate on the dashboard.

> This exact example is an automated test (`src/lib/financial/__tests__/revenue.test.ts`). If anyone changes the rules in code, the test fails.

## TDS (tax deducted at source)

Business clients often pay ₹98,000 on a ₹1,00,000 invoice and deduct ₹2,000 TDS. Record it as **amount received ₹98,000 + TDS ₹2,000**. The invoice becomes fully paid; the ₹2,000 is claimed from the government later (Form 26AS).

## GST on invoices

| Client | Tax charged |
|---|---|
| Karnataka (same state as us) | CGST 9% + SGST 9% |
| Other Indian state | IGST 18% |
| Outside India (under LUT) / SEZ | No GST (zero-rated) |
| Proforma invoice | No tax — it is not a tax invoice |

The client's **state** and **GST treatment** on the client profile decide this automatically.

## Expenses and profit

- An expense counts **before GST** (we claim the GST back). A ₹10,000 + ₹1,800 GST hosting bill is a ₹10,000 cost; ₹11,800 leaves the bank.
- An expense is a **project cost** (reduces that project's profit) or **company overhead** (rent, internet, software for everyone).
- **Project profit = earned − direct project costs − its share of overhead.** Overhead is shared by earned revenue: a project that earned 75% of the month's revenue carries 75% of the month's overhead.
- Transfers between our own accounts are **not** income or expense.

## Our advance policy: non-refundable

Crawlers does not refund advances. So an advance counts as **earned as soon as the client has paid it in full** (Settings → Advances, on by default). In the ₹7,00,000 example above, the ₹2L advance would be earned on the day it's paid, not at final delivery. If the policy changes, untick the setting and advances are held until final delivery again.

## Middleman (agent) commission

- The quote to the client already includes the agent's share: **our price ₹10,000 + agent 30% = client price ₹13,000** (agent's commission ₹3,000). The client never sees the split.
- The agent is paid **out of what the client pays**, by default in the same proportion: client pays 30% → agent is due 30% of ₹3,000 = ₹900; client reaches 60% → agent due ₹1,800 in total, and so on. GST is left out of this.
- Each payment to the agent is a **project cost** (category *Agent Commission*), so the project's profit is ₹13,000 earned − ₹3,000 commission − other costs.

## Month-end

When a month is over and everything in it is approved, the founder **closes** it. After that nobody can add or change anything dated in that month, so its reports never move. Mistakes found later are fixed in an open month (credit note, reversal), or the founder reopens the month with a reason.

---
*Confirm these rules with our CA so the system matches our audited books.*


## Milestones billed in parts

A milestone can be billed over several invoices (for example ₹55,000 now and the balance later), but never for more than its amount in total. All amounts are before GST.

- **Billed** = what's on live invoices for that milestone, less any credit notes. Drafts count, so the same money can't be billed twice.
- **Paid** = each invoice line's share of what the client has paid on that invoice.
- The project page shows "Paid ₹X of ₹Y", any amount still due on issued invoices, and how much is not billed yet, with a "Bill the remaining" link.
- **"Paid"** appears only when the whole milestone amount is billed and paid.
- Revenue is unchanged: it's still earned when the work is confirmed, whatever was billed.
- A **non-refundable advance** billed in parts is earned when the last part is paid.
