// @vitest-environment jsdom
/**
 * Screen components, tested the way a person uses them: typing, clicking,
 * pressing Escape. Server actions and Next's router are replaced by fakes.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";

const nav = vi.hoisted(() => ({ push: vi.fn(), pathname: "/dashboard" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/(app)/projects/actions", () => ({ projectCommand: vi.fn(async () => ({ ok: true, message: "Done" })) }));
vi.mock("@/app/(app)/payments/actions", () => ({ recordPaymentAction: vi.fn(async () => undefined) }));

import { MoneyInput } from "@/components/ui/MoneyInput";
import { QuickNewMenu } from "@/components/layout/QuickNewMenu";
import { ProjectRowMenu } from "@/components/projects/ProjectRowMenu";
import { DownloadDone } from "@/components/ui/DoneButton";
import { CommissionFields, NO_COMMISSION } from "@/components/projects/CommissionFields";
import { PaymentForm, type OpenInvoiceRow } from "@/components/payments/PaymentForm";

beforeEach(() => nav.push.mockReset());

describe("MoneyInput (amount boxes)", () => {
  it("adds Indian commas while typing and submits them for the server to strip", async () => {
    render(<MoneyInput aria-label="Amount" name="amount" />);
    const box = screen.getByLabelText("Amount") as HTMLInputElement;
    await userEvent.type(box, "250000");
    expect(box.value).toBe("2,50,000");
    await userEvent.clear(box);
    await userEvent.type(box, "1234567.5");
    expect(box.value).toBe("12,34,567.5");
  });
  it("blocks letters and minus unless negatives are allowed; shows defaults with commas", async () => {
    render(<><MoneyInput aria-label="A" /><MoneyInput aria-label="B" allowNegative /><MoneyInput aria-label="C" defaultValue="100000" /></>);
    await userEvent.type(screen.getByLabelText("A"), "-5a0");
    expect((screen.getByLabelText("A") as HTMLInputElement).value).toBe("50");
    await userEvent.type(screen.getByLabelText("B"), "-5000");
    expect((screen.getByLabelText("B") as HTMLInputElement).value).toBe("-5,000");
    expect((screen.getByLabelText("C") as HTMLInputElement).value).toBe("1,00,000");
  });
  it("works controlled (value + onChange) like the payment form uses it", async () => {
    function Box() {
      const [v, setV] = useState("");
      return <><MoneyInput aria-label="Paid" value={v} onChange={(e) => setV(e.target.value)} /><output>{v}</output></>;
    }
    render(<Box />);
    await userEvent.type(screen.getByLabelText("Paid"), "54310");
    expect(screen.getByRole("status").textContent).toBe("54,310");
  });
});

describe("Header “+ New” menu", () => {
  it("opens, closes on outside click, Escape, choosing an item and page change", async () => {
    const { rerender } = render(<div><p>outside</p><QuickNewMenu /></div>);
    const btn = screen.getByRole("button", { name: /new/i });
    await userEvent.click(btn);
    expect(screen.getByRole("menu")).toBeTruthy();
    expect(screen.getAllByRole("menuitem").map((a) => a.getAttribute("href"))).toEqual(["/invoices/new", "/payments/new", "/expenses/new", "/projects/new", "/clients/new"]);
    await userEvent.click(screen.getByText("outside"));
    expect(screen.queryByRole("menu")).toBeNull();

    await userEvent.click(btn);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();

    await userEvent.click(btn);
    fireEvent.click(screen.getByText("Record payment"));
    expect(screen.queryByRole("menu")).toBeNull();

    await userEvent.click(btn);
    nav.pathname = "/payments/new";
    rerender(<div><p>outside</p><QuickNewMenu /></div>);
    expect(screen.queryByRole("menu")).toBeNull();
    nav.pathname = "/dashboard";
  });
});

describe("Project ⋮ quick actions", () => {
  const base = { id: "p1", name: "Website", archived: false, canManage: true, canInvoice: true };
  it("shows actions that fit the project's status and role", async () => {
    render(<ProjectRowMenu {...base} status="ACTIVE" />);
    await userEvent.click(screen.getByLabelText("Actions for Website"));
    const items = screen.getAllByRole("menuitem").map((x) => x.textContent);
    expect(items).toEqual(["Open", "Edit details", "New invoice", "Put on hold", "Archive…"]);
  });
  it("draft: edit draft, no invoice, no hold; viewers only get Open", async () => {
    const { unmount } = render(<ProjectRowMenu {...base} status="DRAFT" />);
    await userEvent.click(screen.getByLabelText("Actions for Website"));
    expect(screen.getAllByRole("menuitem").map((x) => x.textContent)).toEqual(["Open", "Edit draft", "Archive…"]);
    unmount();
    render(<ProjectRowMenu {...base} status="ACTIVE" canManage={false} canInvoice={false} />);
    await userEvent.click(screen.getByLabelText("Actions for Website"));
    expect(screen.getAllByRole("menuitem").map((x) => x.textContent)).toEqual(["Open"]);
  });
  it("archive asks first; Cancel goes back; archived projects offer Restore", async () => {
    const { unmount } = render(<ProjectRowMenu {...base} status="COMPLETED" />);
    await userEvent.click(screen.getByLabelText("Actions for Website"));
    await userEvent.click(screen.getByText("Archive…"));
    expect(screen.getByText(/invoices and reports stay/)).toBeTruthy();
    const form = screen.getByRole("button", { name: "Archive" }).closest("form")!;
    expect(Object.fromEntries(new FormData(form) as unknown as Iterable<[string, string]>)).toEqual({ command: "archive", projectId: "p1", archive: "1" });
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Archive…")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    unmount();
    render(<ProjectRowMenu {...base} status="COMPLETED" archived />);
    await userEvent.click(screen.getByLabelText("Actions for Website"));
    expect(screen.getAllByRole("menuitem").map((x) => x.textContent)).toEqual(["Open", "Restore from archive"]);
  });
});

describe("Download + Done", () => {
  // jsdom's window.close() really tears the page down, so stub it; and pretend we came from the list (history > 1).
  beforeEach(() => {
    vi.spyOn(window, "close").mockImplementation(() => undefined);
    vi.spyOn(window.history, "length", "get").mockReturnValue(3);
  });
  it("Done goes back to the list; after downloading it becomes the main button", async () => {
    render(<DownloadDone href="/api/receipts/r1/pdf" label="Download receipt" backHref="/payments" />);
    const dl = screen.getByText("Download receipt");
    expect(dl.getAttribute("href")).toBe("/api/receipts/r1/pdf");
    dl.addEventListener("click", (e) => e.preventDefault()); // jsdom can't download
    await userEvent.click(dl);
    expect(screen.getByRole("button").textContent).toBe("✓ Done");
    await userEvent.click(screen.getByRole("button"));
    expect(nav.push).toHaveBeenCalledWith("/payments");
    expect(window.close).not.toHaveBeenCalled();
  });
  it("in its own tab, Done closes the tab (falls back to the list if the browser refuses)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    Object.defineProperty(window, "opener", { value: {}, configurable: true });
    const close = vi.mocked(window.close);
    render(<DownloadDone href="/x.pdf" label="Download" backHref="/invoices" />);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(close).toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(nav.push).toHaveBeenCalledWith("/invoices");
    Object.defineProperty(window, "opener", { value: null, configurable: true });
    vi.useRealTimers();
  });
});

describe("Commission fields (project form)", () => {
  const hidden = (c: HTMLElement) => Object.fromEntries([...c.querySelectorAll<HTMLInputElement>("input[type=hidden]")].map((i) => [i.name, i.value]));
  it("off by default: only commissionEnabled=0 is sent", () => {
    const { container } = render(<CommissionFields agents={[]} initial={NO_COMMISSION} clientPrice="13000" />);
    expect(hidden(container)).toEqual({ commissionEnabled: "0" });
  });
  it("our price 10,000 + 30% fills the client price 13,000 and sends the agent split", async () => {
    const onClientPrice = vi.fn();
    function Wrap() {
      const [price, setPrice] = useState("");
      return <CommissionFields agents={[{ id: "a1", name: "Ravi" }]} initial={NO_COMMISSION} clientPrice={price} onClientPrice={(p) => { onClientPrice(p); setPrice(p); }} />;
    }
    const { container } = render(<Wrap />);
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.selectOptions(screen.getByRole("combobox"), "a1");
    await userEvent.type(screen.getByLabelText("Commission value"), "30");
    await userEvent.type(screen.getByPlaceholderText("10,000"), "10000");
    expect(onClientPrice).toHaveBeenLastCalledWith("13000");
    expect(hidden(container)).toMatchObject({ commissionEnabled: "1", agentId: "a1", commissionMode: "PERCENT", commissionValue: "30", payoutRule: "PROPORTIONAL", payoutStepsJson: "[]" });
    expect(container.textContent).toMatch(/₹3,000/); // commission in the preview
    // switch to a fixed ₹ amount: 10,000 + ₹2,000 → 12,000
    await userEvent.click(screen.getByLabelText("Commission as a fixed amount"));
    await userEvent.clear(screen.getByLabelText("Commission value"));
    await userEvent.type(screen.getByLabelText("Commission value"), "2000");
    expect(onClientPrice).toHaveBeenLastCalledWith("12000");
  });
});

describe("Payment form", () => {
  const inv = (id: string, no: string, date: string, bal: string): OpenInvoiceRow => ({ id, invoiceNumber: no, invoiceDate: date, dueDate: null, balanceDue: bal, projectName: null, overdue: false });
  const props = {
    clients: [{ id: "c1", clientName: "Danish" }], accounts: [{ id: "b1", accountName: "Bank" }], methods: [{ value: "BANK_TRANSFER", label: "Bank transfer" }],
    clientId: "c1", today: "2026-12-27",
    openInvoices: [inv("i2", "CT/INV/0002", "2026-12-10", "20000"), inv("i1", "CT/INV/0001", "2026-11-01", "54310")],
  };
  const byName: Record<string, string> = { "Amount received": "amountReceived", "TDS deducted": "tdsAmount" };
  const box = (label: string) => (byName[label] ? document.querySelector(`[name=${byName[label]}]`) : screen.getByLabelText(label)) as HTMLInputElement;
  const val = (label: string) => box(label).value;
  it("defaults to the oldest unpaid invoice and fills in its balance", () => {
    render(<PaymentForm {...props} />);
    expect((screen.getByRole("combobox", { name: /Invoice being paid/i }) as HTMLSelectElement).value).toBe("i1");
    expect(val("Amount received")).toBe("54,310.00");
    expect(val("Apply to CT/INV/0001")).toBe("54,310.00");
    expect(val("Apply to CT/INV/0002")).toBe("");
  });
  it("opens on the invoice you came from; TDS lowers the amount received", async () => {
    render(<PaymentForm {...props} focusInvoiceId="i2" />);
    expect(val("Amount received")).toBe("20,000.00");
    await userEvent.type(box("TDS deducted"), "2000");
    expect(val("Amount received")).toBe("18,000.00");
    expect(val("Apply to CT/INV/0002")).toBe("20,000.00"); // received + TDS settles the invoice
  });
  it("switching invoice moves the amount; manual leaves the table to you", async () => {
    render(<PaymentForm {...props} />);
    const pick = screen.getByRole("combobox", { name: /Invoice being paid/i });
    await userEvent.selectOptions(pick, "i2");
    expect([val("Amount received"), val("Apply to CT/INV/0002"), val("Apply to CT/INV/0001")]).toEqual(["20,000.00", "20,000.00", ""]);
    const manual = [...(pick as HTMLSelectElement).options].find((o) => /several|manual/i.test(o.text))!;
    await userEvent.selectOptions(pick, manual.value);
    await userEvent.type(screen.getByLabelText("Apply to CT/INV/0001"), "1000");
    expect(val("Apply to CT/INV/0001")).toBe("1,000");
  });
});

import { PeriodFilter } from "@/components/charts/PeriodFilter";
import { Toaster, toast } from "@/components/ui/Toaster";
import { CopyButton } from "@/components/ui/CopyButton";

describe("Dashboard period filter", () => {
  it("presets go straight to the URL; custom needs both dates", async () => {
    render(<PeriodFilter value="this_month" />);
    await userEvent.selectOptions(screen.getByLabelText("Period"), "this_fy");
    expect(nav.push).toHaveBeenLastCalledWith("/dashboard?p=this_fy");
    await userEvent.selectOptions(screen.getByLabelText("Period"), "custom");
    expect(nav.push).toHaveBeenCalledTimes(1); // nothing yet
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-04-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-12-31" } });
    await userEvent.click(screen.getByText("Apply"));
    expect(nav.push).toHaveBeenLastCalledWith("/dashboard?p=custom&from=2026-04-01&to=2026-12-31");
  });
});

describe("Toasts and copy button", () => {
  it("shows a toast (errors as alerts) and hides it after a few seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<Toaster />);
    act(() => toast("Payment recorded"));
    act(() => toast("Period is closed", "error"));
    expect(screen.getByRole("status").textContent).toBe("Payment recorded");
    expect(screen.getByRole("alert").textContent).toBe("Period is closed");
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(screen.queryByRole("alert")).toBeNull();
    vi.useRealTimers();
  });
  it("copies text and confirms", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<CopyButton text="CT/INV/2026-27/0007" />);
    await userEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("CT/INV/2026-27/0007");
    expect(screen.getByRole("button").textContent).toBe("Copied ✓");
  });
});
