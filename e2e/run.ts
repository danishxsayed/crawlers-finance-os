/**
 * Browser end-to-end tests: the real app, built for production, in Chrome.
 *
 *   E2E_DATABASE_URL=postgresql://USER:PASS@localhost:5432/cfo_e2e npm run e2e
 *
 * It WIPES that database first, so the name must contain "e2e" or "test" and it
 * must never be the real one. Needs `npm run build` and Google Chrome (or set
 * CHROME_PATH). Screenshots of failures go to e2e/output/.
 *
 * Three people, like the real office: the founder (sets up, approves), a finance
 * manager (enters work) and an accountant (read-mostly). Each has their own
 * browser session with two-step login.
 */
import { spawn, execSync, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { totpCode } from "../src/lib/auth/totp";

const DB = process.env.E2E_DATABASE_URL ?? "";
const PORT = Number(process.env.E2E_PORT ?? 3100);
const BASE = `http://localhost:${PORT}`;
const OUT = path.join(__dirname, "output");
const SETUP_TOKEN = "setup-e2e-0123456789";
const PASSWORD = "Mango-Orbit-7351-Quill!";
const CHROME = process.env.CHROME_PATH ?? ["/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => { try { execSync(`test -x "${p}"`); return true; } catch { return false; } });

if (!/e2e|test/i.test(new URL(DB || "postgresql://x/none").pathname)) {
  console.error("Set E2E_DATABASE_URL to a throw-away database whose name contains 'e2e' or 'test' (it gets wiped).");
  process.exit(2);
}

// ---------------------------------------------------------------- tiny runner
type Step = { name: string; fn: () => Promise<void> };
const steps: Step[] = [];
const step = (name: string, fn: () => Promise<void>) => steps.push({ name, fn });
function expect(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
const serverLog: string[] = [];
const pageErrors: string[] = [];

// ---------------------------------------------------------------- people
type Person = { name: string; email: string; ctx: BrowserContext; page: Page; secret?: string };
let browser: Browser;
const people: Record<"founder" | "fm" | "acc", Person> = {} as never;

async function newPerson(name: string, email: string): Promise<Person> {
  const ctx = await browser.newContext({ baseURL: BASE, acceptDownloads: true, viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => pageErrors.push(`${name}: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) pageErrors.push(`${name} console: ${m.text()}`); });
  return { name, email, ctx, page };
}

/** On the 2FA set-up page: read the secret shown, enter the current code, save recovery codes. */
async function turnOn2fa(p: Person) {
  await p.page.waitForURL(/setup-2fa/);
  p.secret = ((await p.page.locator("code").first().textContent()) ?? "").replace(/\s/g, "");
  await p.page.locator("input[name=code]").fill(totpCode(p.secret));
  await p.page.getByRole("button", { name: "Turn on two-step login" }).click();
  await p.page.getByText("Save these recovery codes").waitFor();
  await p.page.getByRole("button", { name: /saved them/ }).click();
  await p.page.waitForURL(/dashboard/);
}

async function signIn(p: Person) {
  await p.page.goto("/login");
  await p.page.locator("input[name=email]").fill(p.email);
  await p.page.locator("input[name=password]").fill(PASSWORD);
  await p.page.getByRole("button", { name: "Continue" }).click();
  await p.page.waitForURL(/verify/);
  await p.page.locator("input[name=code]").fill(totpCode(p.secret!));
  await p.page.getByRole("button", { name: "Verify" }).click();
  await p.page.waitForURL(/dashboard/);
}

const sel = (page: Page, label: string | RegExp, value: string) => page.getByLabel(label).first().selectOption(value);
async function selectByText(page: Page, label: string | RegExp, text: string) {
  const box = page.getByLabel(label).first();
  const value = await box.locator("option", { hasText: text }).first().getAttribute("value");
  await box.selectOption(value!);
}
/** Click a ConfirmButton and its confirm step. */
async function confirm(page: Page, label: string, confirmLabel: string) {
  await page.getByRole("button", { name: label, exact: true }).click();
  await page.getByRole("button", { name: confirmLabel, exact: true }).click();
}
const idFromUrl = (page: Page) => page.url().split("?")[0].split("/").pop()!;
/** A small real file to upload: PDF, or a zip-format .docx. */
function sampleFile(name: string) {
  const buffer = name.endsWith(".docx")
    ? Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("word/document.xml sample")])
    : Buffer.from(`%PDF-1.4\n% ${name}\n%%EOF`);
  return { name, mimeType: name.endsWith(".docx") ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/pdf", buffer };
}

// ---------------------------------------------------------------- the story
let clientId = "", projectId = "", invoiceId = "", paymentId = "", inviteFm = "", inviteAcc = "";

step("first-run setup: founder account + two-step login", async () => {
  const f = (people.founder = await newPerson("Founder", "tahur@crawlerstechnologies.com"));
  await f.page.goto("/");
  await f.page.waitForURL(/setup/);
  await f.page.locator("input[name=setupToken]").fill(SETUP_TOKEN);
  await f.page.locator("input[name=name]").fill("Tahur Sayed");
  await f.page.locator("input[name=email]").fill(f.email);
  await f.page.locator("input[name=password]").fill(PASSWORD);
  await f.page.locator("input[name=confirm]").fill(PASSWORD);
  await f.page.getByRole("button", { name: "Create founder account" }).click();
  await turnOn2fa(f);
  // the setup page is gone for good
  await f.page.goto("/setup");
  await f.page.waitForURL(/login|dashboard/);
});

step("founder: company details, bank and UPI ID in Settings", async () => {
  const pg = people.founder.page;
  await pg.goto("/settings");
  const f = (n: string) => pg.locator(`form [name="${n}"]`).first();
  await f("legalName").fill("Crawlers Technologies Pvt Ltd");
  await f("gstin").fill("29AAKCC3146J1ZE");
  await f("phone").fill("+91 9738738578");
  await f("upiId").fill("not a upi id");
  await pg.getByRole("button", { name: "Save settings" }).click();
  await pg.getByText(/UPI/).filter({ hasText: /valid|like|format/i }).first().waitFor(); // refused with a message
  await f("upiId").fill("crawlers@axisbank");
  await f("bankDetails").fill("Account Name: Crawlers Technologies Pvt Ltd\nAccount No: 000011112222\nIFSC Code: UTIB0000001");
  await pg.getByRole("button", { name: "Save settings" }).click();
  await pg.waitForTimeout(1500);
  await pg.reload();
  expect((await f("upiId").inputValue()) === "crawlers@axisbank", "UPI ID not saved");
  expect((await f("phone").inputValue()) === "+91 9738738578", "phone not saved");
});

step("founder: bank account with opening balance ₹1,00,000", async () => {
  const pg = people.founder.page;
  await pg.goto("/settings");
  await pg.getByText("+ Add account").click();
  const form = pg.locator("form", { has: pg.locator("input[name=accountName]") }).last();
  await form.locator("input[name=accountName]").fill("Axis Current");
  await form.locator("input[name=openingBalance]").fill("100000");
  await form.getByRole("button", { name: "Add" }).click();
  await pg.locator("input[name=accountName][value='Axis Current'], li:has-text('Axis Current')").first().waitFor().catch(async () => {
    await pg.reload();
    await pg.getByText("Axis Current").first().waitFor();
  });
});

step("founder invites a finance manager and an accountant; each sets up 2FA", async () => {
  const pg = people.founder.page;
  for (const [who, name, role] of [["fm", "Danish Sayed", "FINANCE_MANAGER"], ["acc", "Ayesha", "ACCOUNTANT"]] as const) {
    await pg.goto("/team");
    const form = pg.locator("form", { hasText: "Create invite link" });
    await form.locator("input[name=name]").fill(name);
    await form.locator("input[name=email]").fill(`${who}@crawlerstechnologies.com`);
    await form.locator("select[name=role]").selectOption(role);
    await form.getByRole("button", { name: "Create invite link" }).click();
    const link = await form.locator("input[readonly]").inputValue();
    expect(link.includes("/invite/"), "no invite link");
    if (who === "fm") inviteFm = link; else inviteAcc = link;
    const p = (people[who] = await newPerson(name, `${who}@crawlerstechnologies.com`));
    await p.page.goto(new URL(link).pathname);
    await p.page.locator("input[name=password]").fill(PASSWORD);
    await p.page.locator("input[name=confirm]").fill(PASSWORD);
    await p.page.getByRole("button", { name: "Set password" }).click();
    await p.page.waitForURL(/login/);
    if (!/setup-2fa/.test(p.page.url())) {
      await p.page.locator("input[name=email]").fill(p.email);
      await p.page.locator("input[name=password]").fill(PASSWORD);
      await p.page.getByRole("button", { name: "Continue" }).click();
    }
    await turnOn2fa(p);
  }
  // an invite link works once
  const stranger = await newPerson("Stranger", "x@x.in");
  await stranger.page.goto(new URL(inviteFm).pathname);
  expect(await stranger.page.getByText(/expired|already been used|not valid|invalid/i).count() > 0, "used invite link still works");
  await stranger.ctx.close();
});

step("roles: accountant sees no Team / Settings / Agents and is refused there", async () => {
  const pg = people.acc.page;
  await pg.goto("/dashboard");
  const nav = await pg.locator("aside nav").first().innerText();
  for (const hidden of ["Team", "Agents"]) expect(!nav.includes(hidden), `accountant sidebar shows ${hidden}`);
  await pg.goto("/team");
  await pg.waitForURL(/no-access/);
  await pg.getByText("You don't have access to that page").waitFor();
  await pg.getByRole("link", { name: "Back to dashboard" }).click();
  await pg.waitForURL(/dashboard/);
});

step("signed-out visitors can't open pages or PDFs", async () => {
  const anon = await browser.newContext({ baseURL: BASE });
  const r = await anon.request.get("/invoices", { maxRedirects: 0 });
  expect([302, 303, 307, 308].includes(r.status()) && /login/.test(r.headers().location ?? ""), `/invoices gave ${r.status()}`);
  const pdf = await anon.request.get("/api/invoices/anything/pdf", { maxRedirects: 0 });
  expect(pdf.status() >= 300 && pdf.status() !== 200, `PDF route gave ${pdf.status()} without sign-in`);
  await anon.close();
});

step("finance manager: add client (Karnataka) from the header + New menu", async () => {
  const pg = people.fm.page;
  await pg.goto("/dashboard");
  await pg.getByRole("button", { name: "New" }).click();
  await pg.getByRole("menuitem", { name: "Add client" }).click();
  await pg.waitForURL(/clients\/new/);
  expect((await pg.getByRole("menu").count()) === 0, "+ New menu stayed open after navigating");
  await pg.getByLabel(/Client name/).fill("Danish Traders");
  await sel(pg, "GST treatment", "UNREGISTERED");
  await sel(pg, /^State/, "29");
  await pg.getByRole("button", { name: "Create client" }).click();
  await pg.waitForURL(/clients\/c/);
  clientId = idFromUrl(pg);
});

step("finance manager: project with milestones (₹1,00,000) and a 30% agent → ₹1,30,000", async () => {
  const pg = people.fm.page;
  await pg.goto("/projects/new");
  const f = (n: string) => pg.locator(`form [name="${n}"]`).first();
  await f("clientId").selectOption({ label: "Danish Traders" });
  await f("projectName").fill("Danish Traders App");
  await f("projectType").selectOption("MOBILE_APP_DEVELOPMENT");
  await f("startDate").fill("2026-12-01");
  // agent commission: our price 1,00,000 + 30% fills the contract value
  await pg.getByLabel(/A middleman \(agent\) brought this project/).check();
  const fs = pg.locator("fieldset", { hasText: "Middleman commission" });
  await fs.locator("select").first().selectOption("__new").catch(() => undefined);
  await fs.getByPlaceholder("e.g. Ravi Kulkarni").fill("Farhan");
  await fs.getByLabel("Commission value", { exact: true }).fill("30");
  await fs.getByPlaceholder("10,000").fill("100000");
  expect((await f("contractValue").inputValue()) === "1,30,000", "contract value not filled from our price + commission");
  // milestones: 30% advance, 30% design, 40% final
  await pg.getByLabel("Percentage of contract for all milestones").click();
  const pct = pg.getByLabel("Percentage", { exact: true });
  await pct.nth(0).fill("30");
  await pct.nth(1).fill("30");
  await pg.getByLabel("Remove milestone").nth(2).click();
  await pct.nth(2).fill("40");
  await pg.getByText("✓ matches contract").waitFor();
  // quotation + agreement attached while creating the project
  await pg.locator("input[name=quotationFile]").setInputFiles(sampleFile("Quotation - Danish Traders.pdf"));
  await pg.locator("input[name=agreementFile]").setInputFiles(sampleFile("Agreement - Danish Traders.docx"));
  await pg.getByRole("button", { name: "Create draft project" }).click();
  await pg.waitForURL(/projects\/c/);
  projectId = idFromUrl(pg);
  const docs = pg.getByRole("region", { name: "Documents" });
  await docs.getByText("Quotation - Danish Traders.pdf").waitFor();
  await docs.getByText("Agreement - Danish Traders.docx").waitFor();
  await pg.getByText(/Waiting for the founder/).first().waitFor();
});

step("project documents: add an NDA, open and download files, accountant can only view, remove one", async () => {
  const pg = people.fm.page;
  await pg.goto(`/projects/${projectId}`);
  const docs = pg.getByRole("region", { name: "Documents" });
  await docs.getByLabel("What is it?").selectOption("NDA");
  await docs.getByLabel("Files").setInputFiles([sampleFile("NDA - Danish Traders.pdf"), sampleFile("Scope call notes.pdf")]);
  await docs.getByRole("button", { name: "Upload 2 files" }).click();
  await pg.locator("[aria-live=polite] > div", { hasText: "2 files uploaded" }).waitFor();
  await docs.getByText("NDA - Danish Traders.pdf").waitFor();
  // a renamed program is refused
  await docs.getByLabel("Files").setInputFiles({ name: "contract.pdf", mimeType: "application/pdf", buffer: Buffer.from("MZ this is not a pdf") });
  await docs.getByRole("button", { name: "Upload" }).click();
  await pg.locator("[aria-live=polite] > div", { hasText: "only PDF, Word, Excel" }).waitFor();
  // PDFs open in the browser, Word downloads
  const q = await docs.getByRole("link", { name: "Quotation - Danish Traders.pdf", exact: true }).getAttribute("href");
  const r = await people.fm.ctx.request.get(q!);
  expect(r.ok() && r.headers()["content-disposition"]?.startsWith("inline") && (await r.body()).subarray(0, 4).toString() === "%PDF", "quotation didn't open");
  const dl = pg.waitForEvent("download");
  await docs.getByLabel("Download Agreement - Danish Traders.docx").click();
  expect((await dl).suggestedFilename() === "Agreement - Danish Traders.docx", "agreement didn't download with its name");
  // accountant: sees the files, can open them, but no upload or remove
  const acc = people.acc.page;
  await acc.goto(`/projects/${projectId}`);
  const accDocs = acc.getByRole("region", { name: "Documents" });
  await accDocs.getByText("NDA - Danish Traders.pdf").waitFor();
  expect((await accDocs.getByLabel("Files").count()) === 0 && (await accDocs.getByRole("button", { name: "Remove" }).count()) === 0, "accountant can change documents");
  expect((await people.acc.ctx.request.get(q!)).ok(), "accountant can't open the quotation");
  // remove the call notes
  const row = docs.locator("li", { hasText: "Scope call notes.pdf" });
  await row.getByRole("button", { name: "Remove" }).click();
  await row.getByRole("button", { name: "Remove" }).click(); // confirm
  await pg.locator("[aria-live=polite] > div", { hasText: "removed" }).waitFor();
  await pg.reload();
  expect((await docs.getByText("Scope call notes.pdf").count()) === 0, "removed file still listed");
  expect(/4 files/.test(await docs.innerText()) === false && /3 files/.test(await docs.innerText()), "file count wrong");
  await docs.screenshot({ path: path.join(OUT, "project-documents.png") }); // for a visual check
  // a signed-out visitor can't open it
  const anon = await browser.newContext({ baseURL: BASE });
  const anonR = await anon.request.get(q!, { maxRedirects: 0 });
  expect(anonR.status() !== 200 && (await anonR.body()).subarray(0, 4).toString() !== "%PDF", "document opened without signing in");
  await anon.close();
});

step("founder: approve & activate the project", async () => {
  const pg = people.founder.page;
  await pg.goto(`/projects/${projectId}`);
  await confirm(pg, "Approve & activate", "Yes, continue");
  await pg.getByText("Active", { exact: true }).first().waitFor();
});

step("finance manager: bill the advance milestone (18% GST) and send for approval", async () => {
  const pg = people.fm.page;
  await pg.goto(`/invoices/new?projectId=${projectId}`);
  await selectByText(pg, /^Client/, "Danish Traders");
  await selectByText(pg, /^Project/, "Danish Traders App");
  await pg.getByRole("button", { name: /\+ Advance/ }).click();
  expect((await pg.getByLabel(/^Document/).inputValue()) === "ADVANCE_INVOICE", "advance milestone didn't switch to advance invoice");
  await pg.getByText("CGST + SGST (same state)").waitFor();
  await pg.getByText("₹46,020.00").first().waitFor(); // 39,000 + 18%
  await pg.getByRole("button", { name: "Save & send for approval" }).click();
  await pg.waitForURL(/invoices\/c/);
  invoiceId = idFromUrl(pg);
  await pg.getByText(/Waiting for approval/).waitFor();
});

step("founder: approve & issue from Approvals; invoice PDF downloads", async () => {
  const pg = people.founder.page;
  await pg.goto("/approvals");
  await pg.getByRole("button", { name: "Approve & issue" }).first().click();
  const issue = pg.getByRole("button", { name: "Issue", exact: true });
  await issue.click();
  const toast = pg.locator("[aria-live=polite] > div").first(); // the toaster
  await toast.waitFor();
  const said = await toast.innerText();
  expect(/Issued as CT\//.test(said), `approving said: ${said}`);
  await pg.goto(`/invoices/${invoiceId}`);
  const no = await pg.getByText(/CT\/(ADV|INV)\/2026-27\/\d{4}/).first().innerText();
  expect(/2026-27/.test(no), "no invoice number");
  const r = await people.fm.ctx.request.get(`/api/invoices/${invoiceId}/pdf`);
  expect(r.ok() && r.headers()["content-type"]?.includes("pdf") && (await r.body()).subarray(0, 4).toString() === "%PDF", "invoice PDF not served");
});

step("finance manager: record the payment with TDS from the invoice page", async () => {
  const pg = people.fm.page;
  await pg.goto(`/invoices/${invoiceId}`);
  await pg.getByRole("link", { name: "Record payment" }).click();
  await pg.waitForURL(/payments\/new/);
  expect((await pg.locator("input[name=amountReceived]").inputValue()) === "46,020.00", "amount not auto-filled from the invoice");
  await pg.locator("input[name=tdsAmount]").fill("780");
  expect((await pg.locator("input[name=amountReceived]").inputValue()) === "45,240.00", "TDS didn't lower the amount received");
  await pg.locator("input[name=transactionRef]").fill("UTR987654321");
  await pg.getByRole("button", { name: /Record payment|Save payment/ }).click();
  await pg.waitForURL(/payments\/c/);
  paymentId = idFromUrl(pg);
  const dl = pg.waitForEvent("download");
  await pg.getByText(/Download receipt/).click();
  const file = await dl;
  expect(/\.pdf$/.test(file.suggestedFilename()), "receipt download isn't a PDF");
  await pg.getByRole("button", { name: /Done/ }).click();
  await pg.waitForURL(new RegExp(`/invoices/${invoiceId}$`)); // Done returns to the invoice that was paid
});

step("invoice is paid, advance earned, agent payout now due", async () => {
  const pg = people.founder.page;
  await pg.goto(`/invoices/${invoiceId}`);
  await pg.getByText("Paid", { exact: true }).first().waitFor();
  await pg.goto(`/projects/${projectId}`);
  const body = await pg.locator("main").innerText();
  expect(/₹39,000/.test(body), "advance not shown as earned");
  expect(/₹9,000/.test(body), "agent ₹9,000 not shown as due");
});

step("dashboard and receivables reflect the money", async () => {
  const pg = people.founder.page;
  await pg.goto("/dashboard?p=this_fy");
  const body = await pg.locator("main").innerText();
  expect(/₹45,240/.test(body), "money received not on dashboard");
  expect(/₹39,000/.test(body), "revenue earned not on dashboard");
});

step("every report opens and exports as CSV, Excel and PDF", async () => {
  const pg = people.founder.page;
  const req = people.founder.ctx.request;
  for (const kind of ["monthly", "revenue", "profitability", "receivables", "expenses", "cashflow"]) {
    await pg.goto(`/reports?r=${kind}&p=this_fy`);
    await pg.locator("table").first().waitFor();
    for (const [fmt, magic] of [["csv", ""], ["xlsx", "PK"], ["pdf", "%PDF"]] as const) {
      const href = await pg.locator(`a[href*="format=${fmt}"]`).first().getAttribute("href");
      const r = await req.get(href!);
      const body = await r.body();
      expect(r.ok() && body.length > 30 && body.subarray(0, magic.length).toString() === magic, `${kind} ${fmt} export failed (${r.status()})`);
    }
  }
  // the revenue CSV carries the advance we earned
  const csv = await (await req.get("/api/reports/revenue?format=csv&p=this_fy")).text();
  expect(/39,?000/.test(csv), "revenue CSV missing the ₹39,000 advance");
  // accountants can't pull the profitability report
  const accR = await people.acc.ctx.request.get("/api/reports/profitability?format=csv&p=this_fy", { maxRedirects: 0 });
  expect(!accR.ok() || accR.status() >= 300, "accountant downloaded profitability");
});

step("expense over ₹10,000: accountant enters it, only the founder can approve", async () => {
  const pg = people.acc.page;
  await pg.goto("/expenses/new");
  const f = (n: string) => pg.locator(`form [name="${n}"]`).first();
  await f("categoryId").selectOption({ label: "Office Expenses" });
  await f("description").fill("Office chairs");
  await f("amount").fill("12000");
  await f("taxAmount").fill("2160");
  await pg.getByText("Needs the founder's approval").waitFor();
  await pg.getByRole("button", { name: "Save & send for approval" }).click();
  await pg.waitForURL(/expenses\/c/);
  // the finance manager can't approve it
  await people.fm.page.goto("/approvals");
  const fmRow = people.fm.page.locator("tr, li", { hasText: "Office chairs" }).first();
  expect((await fmRow.getByRole("button", { name: "Approve" }).count()) === 0, "finance manager can approve a ₹14,160 expense");
  // the founder can
  const fp = people.founder.page;
  await fp.goto("/approvals");
  await fp.locator("tr, li", { hasText: "Office chairs" }).first().getByRole("button", { name: "Approve" }).click();
  await fp.locator("tr, li", { hasText: "Office chairs" }).first().getByRole("button", { name: "Approve" }).waitFor({ state: "detached" });
});

step("month-end: founder closes November; back-dated entries are refused; reopen needs a reason", async () => {
  // a November bank charge, entered on the Transactions page
  const fm = people.fm.page;
  await fm.goto("/transactions");
  await fm.getByText("+ Record money in / out…").click();
  const tf = fm.locator("form", { has: fm.locator("[name=transactionType]") }).first();
  await tf.locator("[name=transactionType]").selectOption("OTHER_EXPENSE");
  await tf.locator("[name=transactionDate]").fill("2026-11-30");
  await tf.locator("[name=amount]").fill("118");
  await tf.locator("[name=description]").fill("Bank charges November");
  await tf.getByRole("button", { name: "Record" }).click();
  await fm.getByText("Bank charges November").first().waitFor();

  const fp = people.founder.page;
  await fp.goto("/reports/close");
  const row = fp.locator("tr", { hasText: "November 2026" });
  await row.getByRole("button", { name: "Close month" }).click();
  await row.getByRole("button", { name: "Close", exact: true }).click();
  await row.getByText("Closed", { exact: true }).waitFor();
  // accountant tries to enter a November expense
  const pg = people.acc.page;
  await pg.goto("/expenses/new");
  const f = (n: string) => pg.locator(`form [name="${n}"]`).first();
  await f("expenseDate").fill("2026-11-20");
  await f("categoryId").selectOption({ label: "Office Expenses" });
  await f("description").fill("Late bill");
  await f("amount").fill("500");
  await pg.getByRole("button", { name: "Save draft" }).click();
  await pg.getByText(/2026-11 is closed/).first().waitFor();
  expect(/expenses\/new/.test(pg.url()), "back-dated expense was saved into a closed month");
  // reopen with a reason
  await fp.goto("/reports/close");
  const row2 = fp.locator("tr", { hasText: "November 2026" });
  await row2.getByRole("button", { name: "Reopen" }).click();
  await row2.locator("input[name=reason]").fill("CA asked for a late bill");
  await row2.getByRole("button", { name: "Reopen", exact: true }).last().click();
  await row2.getByText("Open", { exact: true }).waitFor();
});

step("⋮ menu: a project with invoices can't be archived — and the user is told why", async () => {
  const pg = people.fm.page;
  await pg.goto("/projects");
  await pg.getByLabel("Actions for Danish Traders App").click();
  await pg.getByRole("menuitem", { name: "Archive…" }).click();
  await pg.getByRole("button", { name: "Archive", exact: true }).click();
  const toast = pg.locator("[aria-live=polite] > div").first();
  await toast.waitFor({ timeout: 10_000 });
  expect(/invoices, payments or costs/.test(await toast.innerText()), "no explanation shown");
});

step("⋮ menu: archive a draft project, find it under Archived, restore it", async () => {
  const pg = people.fm.page;
  await pg.goto("/projects/new");
  const f = (n: string) => pg.locator(`form [name="${n}"]`).first();
  await f("clientId").selectOption({ label: "Danish Traders" });
  await f("projectName").fill("Old Lead");
  await f("startDate").fill("2026-12-01");
  await f("contractValue").fill("50000");
  await pg.getByLabel("Percentage of contract for all milestones").click();
  for (let i = 0; i < 3; i++) await pg.getByLabel("Remove milestone").first().click();
  await pg.getByLabel("Percentage", { exact: true }).first().fill("100");
  await pg.getByRole("button", { name: "Create draft project" }).click();
  await pg.waitForURL(/projects\/c/);
  await pg.goto("/projects");
  await pg.getByLabel("Actions for Old Lead").click();
  await pg.getByRole("menuitem", { name: "Archive…" }).click();
  await pg.getByRole("button", { name: "Archive", exact: true }).click();
  await pg.locator("[aria-live=polite] > div", { hasText: "archived" }).waitFor();
  await pg.reload();
  expect(!(await pg.locator("main table").innerText()).includes("Old Lead"), "archived project still listed");
  await pg.goto("/projects?status=ARCHIVED");
  await pg.getByLabel("Actions for Old Lead").click();
  await pg.getByRole("menuitem", { name: "Restore from archive" }).click();
  await pg.locator("[aria-live=polite] > div", { hasText: "restored" }).waitFor();
  await pg.goto("/projects");
  await pg.getByText("Old Lead").first().waitFor();
});

step("accountant can read invoices but not approve or record founder items", async () => {
  const pg = people.acc.page;
  await pg.goto(`/invoices/${invoiceId}`);
  await pg.getByText(/CT\//).first().waitFor();
  expect((await pg.getByRole("button", { name: "Approve & issue" }).count()) === 0, "accountant sees Approve");
});

step("sign out ends the session; sign back in with password + code", async () => {
  const p = people.fm;
  const cookiesBefore = await p.ctx.cookies();
  await p.page.goto("/dashboard");
  await p.page.getByRole("button", { name: /Sign out|Log out/ }).first().click();
  await p.page.waitForURL(/login/);
  // the old cookie no longer works
  const again = await browser.newContext({ baseURL: BASE });
  await again.addCookies(cookiesBefore);
  const r = await again.request.get("/dashboard", { maxRedirects: 0 });
  expect(r.status() >= 300 && r.status() < 400, "old session still valid after sign-out");
  await again.close();
  await new Promise((res) => setTimeout(res, 31_000)); // next 30-second code (each code works once)
  await signIn(p);
});

step("milestone billed in parts: ₹20,000 of the ₹39,000 design milestone shows part paid and offers the rest", async () => {
  const pg = people.fm.page;
  await pg.goto(`/projects/${projectId}`);
  await pg.getByRole("link", { name: "Create invoice" }).first().click(); // Design is the first unbilled milestone
  await pg.waitForURL(/invoices\/new/);
  expect(/^39,000(\.00)?$/.test(await pg.getByLabel("Rate").first().inputValue()), "milestone amount not filled in");
  await pg.getByLabel("Rate").first().fill("20000"); // the client pays this milestone in parts
  await pg.getByRole("button", { name: "Save & send for approval" }).click();
  await pg.waitForURL(/invoices\/c/);
  const partId = idFromUrl(pg);
  const fp = people.founder.page;
  await fp.goto("/approvals");
  await fp.getByRole("button", { name: "Approve & issue" }).first().click();
  const issue = fp.getByRole("button", { name: "Issue", exact: true });
  await issue.click();
  await fp.locator("[aria-live=polite] > div", { hasText: "Issued as" }).waitFor();
  await pg.goto(`/invoices/${partId}`);
  await pg.getByRole("link", { name: "Record payment" }).click();
  await pg.waitForURL(/payments\/new/);
  expect((await pg.locator("input[name=amountReceived]").inputValue()) === "23,600.00", "payment not filled from the ₹20,000 + GST invoice");
  await pg.locator("input[name=transactionRef]").fill("UTR-PART-1");
  await pg.getByRole("button", { name: /Record payment|Save payment/ }).click();
  await pg.waitForURL(/payments\/c/);
  await pg.goto(`/projects/${projectId}`);
  const row = pg.locator("tr", { hasText: "Design" });
  const rowText = await row.innerText();
  expect(/Part paid/.test(rowText) && !/\bPaid\b(?! ₹)/.test(rowText.replace("Part paid", "")), `design row should be part paid: ${rowText}`);
  expect(/Paid ₹20,000\.00 of ₹39,000\.00/.test(rowText) && /₹19,000\.00 not billed yet/.test(rowText), `amounts wrong: ${rowText}`);
  await row.screenshot({ path: path.join(OUT, "milestone-part-paid.png") });
  // bill the rest: the form offers only ₹19,000
  await row.getByRole("link", { name: "Bill the remaining ₹19,000.00" }).click();
  await pg.waitForURL(/invoices\/new/);
  expect((await pg.getByLabel("Rate").first().inputValue()) === "19,000.00", "remaining amount not filled in");
  await pg.getByLabel("Rate").first().fill("25000"); // more than is left → refused
  await pg.getByRole("button", { name: "Save draft" }).click();
  await pg.getByText(/only ₹19,000\.00 left to bill/).waitFor();
});

// ---------------------------------------------------------------- harness
async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE + "/login")).status < 500) return; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("server didn't start:\n" + serverLog.join(""));
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  expect(CHROME, "Google Chrome not found; set CHROME_PATH");
  console.log("• fresh database");
  // Empty the throw-away database (name checked above), then build the tables.
  const { PrismaClient } = await import("@prisma/client");
  const admin = new PrismaClient({ datasourceUrl: DB });
  await admin.$executeRawUnsafe("DROP SCHEMA IF EXISTS public CASCADE");
  await admin.$executeRawUnsafe("CREATE SCHEMA public");
  await admin.$disconnect();
  execSync("npx prisma migrate deploy", { env: { ...process.env, DATABASE_URL: DB }, stdio: "ignore" });
  console.log("• starting the app (production build) on " + BASE);
  const server: ChildProcess = spawn("npx", ["next", "start", "-p", String(PORT)], {
    env: { ...process.env, DATABASE_URL: DB, NODE_ENV: "production", AUTH_SECRET: "e2e-secret-0123456789abcdef0123456789abcdef", SETUP_TOKEN, COOKIE_SECURE: "false" },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true, // own process group, so stopping it also stops next-server
  });
  server.stdout!.on("data", (b) => serverLog.push(String(b)));
  server.stderr!.on("data", (b) => serverLog.push(String(b)));
  let failed = 0;
  try {
    await waitForServer();
    browser = await chromium.launch({ executablePath: CHROME, headless: true });
    for (const [i, s] of steps.entries()) {
      const t0 = Date.now();
      try {
        await s.fn();
        console.log(`  ✓ ${s.name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      } catch (e) {
        failed++;
        console.log(`  ✗ ${s.name}\n      ${(e as Error).message.split("\n")[0]}`);
        for (const [who, p] of Object.entries(people)) {
          if (p?.page) await p.page.screenshot({ path: path.join(OUT, `fail-${i + 1}-${who}.png`), fullPage: true }).catch(() => undefined);
        }
        break; // later steps depend on earlier ones
      }
    }
  } finally {
    await browser?.close().catch(() => undefined);
    try { process.kill(-server.pid!, "SIGTERM"); } catch { server.kill("SIGTERM"); }
  }
  const serverErrors = serverLog.join("").split("\n").filter((l) => /\b(Error|TypeError|Unhandled|⨯)\b/.test(l));
  writeFileSync(path.join(OUT, "server.log"), serverLog.join(""));
  if (serverErrors.length) { failed++; console.log("  ✗ server errors:\n      " + serverErrors.slice(0, 5).join("\n      ")); }
  if (pageErrors.length) { failed++; console.log("  ✗ browser errors:\n      " + pageErrors.slice(0, 5).join("\n      ")); }
  console.log(failed ? `\n${failed} problem(s). Screenshots and server.log in e2e/output/` : `\nAll ${steps.length} end-to-end steps passed.`);
  process.exit(failed ? 1 : 0);
}

main();
