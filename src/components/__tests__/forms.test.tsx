// @vitest-environment jsdom
/**
 * The big entry forms: invoice (live GST + totals, milestone billing), project
 * (milestone builder, ₹ / %), client (GST fields by country), expense
 * (approval threshold, split preview) and the role-filtered sidebar.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/invoices/new",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/image", () => ({ default: (p: { alt: string }) => <span>{p.alt}</span> }));
vi.mock("@/app/(app)/invoices/actions", () => ({ saveInvoiceAction: vi.fn() }));
vi.mock("@/app/(app)/projects/actions", () => ({ saveProjectAction: vi.fn(), projectCommand: vi.fn() }));
vi.mock("@/app/(app)/clients/actions", () => ({ saveClientAction: vi.fn() }));
vi.mock("@/app/(app)/expenses/actions", () => ({ saveExpenseAction: vi.fn() }));

import { InvoiceForm, type InvoiceFormData } from "@/components/invoices/InvoiceForm";
import { ProjectForm } from "@/components/projects/ProjectForm";
import { ClientForm } from "@/components/clients/ClientForm";
import { ExpenseForm } from "@/components/expenses/ExpenseForm";
import { NAV } from "@/components/layout/nav";
import { NavLinks } from "@/components/layout/Sidebar";
import { can } from "@/lib/permissions";

const hidden = (name: string) => (document.querySelector(`input[type=hidden][name=${name}]`) as HTMLInputElement).value;
const text = () => document.body.textContent ?? "";

describe("Invoice form", () => {
  const data: InvoiceFormData = {
    company: { stateCode: "29", gstRegistered: true, defaultSac: "998314", defaultGstRate: "18", paymentTermsDays: 15 },
    clients: [
      { id: "ka", clientName: "Danish (Karnataka)", stateCode: "29", country: "IN", gstTreatment: "UNREGISTERED" },
      { id: "mh", clientName: "Pune Co", stateCode: "27", country: "IN", gstTreatment: "REGISTERED" },
      { id: "us", clientName: "US Inc", stateCode: null, country: "US", gstTreatment: "EXPORT_LUT" },
    ],
    projects: [{ id: "p1", clientId: "ka", projectName: "App", milestones: [
      { id: "m1", milestoneName: "Advance", amount: "30000", billed: false, isBillingOnly: true },
      { id: "m2", milestoneName: "Delivery", amount: "70000", billed: true, isBillingOnly: false },
    ] }],
    issuedInvoices: [{ id: "i1", clientId: "ka", invoiceNumber: "CT/INV/2026-27/0001" }],
  };
  const pickClient = (id: string) => userEvent.selectOptions(screen.getByLabelText(/^Client/), id);

  it("same state → CGST + SGST with live totals", async () => {
    render(<InvoiceForm data={data} />);
    expect(text()).toMatch(/pick a client/);
    await pickClient("ka");
    expect(text()).toMatch(/CGST \+ SGST \(same state\)/);
    await userEvent.type(screen.getByLabelText("Description"), "Website");
    await userEvent.type(screen.getByLabelText("Rate"), "10000");
    expect(text()).toMatch(/CGST₹900\.00/);
    expect(text()).toMatch(/SGST₹900\.00/);
    expect(text()).toMatch(/Total₹11,800\.00/);
    await userEvent.type(screen.getByLabelText("Discount"), "1000");
    expect(text()).toMatch(/Taxable value₹9,000\.00/);
    expect(JSON.parse(hidden("linesJson"))[0]).toMatchObject({ description: "Website", unitPrice: "10,000", discountAmount: "1,000", gstRate: "18", sacCode: "998314" });
  });
  it("company without a GSTIN: no GST, and it says how to fix it", async () => {
    render(<InvoiceForm data={{ ...data, company: { ...data.company, gstRegistered: false } }} />);
    await pickClient("ka");
    expect(text()).toMatch(/your company GSTIN isn.t set/);
    expect(screen.getByRole("link", { name: "Add it in Settings" }).getAttribute("href")).toBe("/settings");
  });
  it("other state → IGST; export → no GST", async () => {
    render(<InvoiceForm data={data} />);
    await pickClient("mh");
    await userEvent.type(screen.getByLabelText("Rate"), "10000");
    expect(text()).toMatch(/IGST \(other state\)/);
    expect(text()).toMatch(/IGST₹1,800\.00/);
    await pickClient("us");
    expect(text()).toMatch(/No GST — export under LUT/);
    expect(text()).toMatch(/Total₹10,000\.00/);
  });
  it("bills an unbilled milestone in one click and switches to an advance invoice", async () => {
    render(<InvoiceForm data={data} />);
    await pickClient("ka");
    await userEvent.selectOptions(screen.getByLabelText(/^Project/), "p1");
    expect(screen.queryByText(/\+ Delivery/)).toBeNull(); // already billed
    await userEvent.click(screen.getByText(/\+ Advance/));
    expect((screen.getByLabelText("Description") as HTMLInputElement).value).toBe("App — Advance");
    expect((screen.getByLabelText(/^Document/) as HTMLSelectElement).value).toBe("ADVANCE_INVOICE");
    expect(JSON.parse(hidden("linesJson"))).toHaveLength(1); // replaced the empty line
    expect(screen.queryByText(/\+ Advance/)).toBeNull();
  });
  it("a part-billed milestone offers only what's left, and fills that in", async () => {
    const part = { ...data, projects: [{ ...data.projects[0], milestones: [{ id: "m3", milestoneName: "Design approval", amount: "137500", billed: false, isBillingOnly: false, remaining: "82500.00" }] }] };
    render(<InvoiceForm data={part} />);
    await pickClient("ka");
    await userEvent.selectOptions(screen.getByLabelText(/^Project/), "p1");
    await userEvent.click(screen.getByText(/\+ Design approval \(₹82,500\.00 left of ₹1,37,500\.00\)/));
    expect((screen.getByLabelText("Description") as HTMLInputElement).value).toBe("App — Design approval (balance)");
    expect((screen.getByLabelText("Rate") as HTMLInputElement).value).toBe("82,500.00");
    expect(text()).toMatch(/up to ₹82,500\.00 before GST/);
  });
  it("lines can be added and removed; debit notes pick the invoice they add to", async () => {
    render(<InvoiceForm data={data} />);
    await pickClient("ka");
    await userEvent.click(screen.getByText("+ Add line"));
    expect(screen.getAllByLabelText("Description")).toHaveLength(2);
    await userEvent.click(screen.getAllByLabelText("Remove line")[0]);
    expect(screen.getAllByLabelText("Description")).toHaveLength(1);
    await userEvent.selectOptions(screen.getByLabelText(/^Document/), "DEBIT_NOTE");
    const pick = screen.getByLabelText(/Adds to invoice/);
    expect(within(pick).getAllByRole("option").map((o) => o.textContent)).toEqual(["Select invoice…", "CT/INV/2026-27/0001"]);
    await userEvent.selectOptions(screen.getByLabelText(/^Document/), "PROFORMA_INVOICE");
    expect(screen.getByLabelText("Valid until")).toBeTruthy();
  });
});

describe("Project form — milestone builder", () => {
  const props = { clients: [{ id: "c1", clientName: "Danish" }], members: [], agents: [] };
  const contract = () => document.querySelector("input[name=contractValue]") as HTMLInputElement;
  it("starts from Advance / Design / Development / Final and tracks what's left", async () => {
    render(<ProjectForm {...props} />);
    expect(screen.getAllByLabelText("Milestone name").map((i) => (i as HTMLInputElement).value)).toEqual(["Advance", "Design approval", "Development completion", "Final delivery"]);
    await userEvent.type(contract(), "100000");
    const amounts = screen.getAllByLabelText("Amount");
    await userEvent.type(amounts[0], "30000");
    await userEvent.type(amounts[3], "50000");
    expect(text()).toMatch(/₹20,000\.00 left to assign/);
    expect(text()).toMatch(/= 30% of contract/);
    await userEvent.type(amounts[1], "30000");
    expect(text()).toMatch(/₹10,000\.00 over the contract/);
    await userEvent.click(screen.getAllByLabelText("Remove milestone")[2]);
    await userEvent.clear(screen.getAllByLabelText("Amount")[1]);
    await userEvent.type(screen.getAllByLabelText("Amount")[1], "20000");
    expect(text()).toMatch(/✓ matches contract/);
  });
  it("switching to % converts the amounts; exactly one Final; advance can't be final", async () => {
    render(<ProjectForm {...props} />);
    await userEvent.type(contract(), "200000");
    await userEvent.type(screen.getAllByLabelText("Amount")[0], "60000");
    await userEvent.click(screen.getByLabelText("Percentage of contract for all milestones"));
    expect((screen.getAllByLabelText("Percentage")[0] as HTMLInputElement).value).toBe("30");
    await userEvent.type(screen.getAllByLabelText("Percentage")[3], "70");
    expect(text()).toMatch(/= ₹1,40,000\.00/);
    const radios = screen.getAllByRole("radio") as HTMLInputElement[];
    expect(radios.map((r) => r.checked)).toEqual([false, false, false, true]);
    expect(radios[0].disabled).toBe(true); // Advance row
    await userEvent.click(radios[1]);
    const rows = JSON.parse(hidden("milestonesJson"));
    expect(rows.map((r: { isFinal: boolean }) => r.isFinal)).toEqual([false, true, false, false]);
    expect(rows[0]).toMatchObject({ unit: "PERCENT", percentage: "30", isBillingOnly: true });
  });
  it("monthly projects have a fee and no milestones", async () => {
    render(<ProjectForm {...props} />);
    await userEvent.selectOptions(screen.getByLabelText(/How is it billed/), "MONTHLY");
    expect(screen.getByLabelText(/Monthly fee/)).toBeTruthy();
    expect(screen.queryByLabelText("Milestone name")).toBeNull();
    expect(hidden("milestonesJson")).toBe("[]");
  });
});

describe("Client form", () => {
  it("India: GST treatment, state and GSTIN; abroad: export under LUT only", async () => {
    render(<ClientForm />);
    expect(screen.getByLabelText(/^State/)).toBeTruthy();
    expect(screen.getByLabelText("GSTIN")).toBeTruthy();
    await userEvent.selectOptions(screen.getByLabelText("Country"), "US");
    expect(screen.queryByLabelText(/^State/)).toBeNull();
    expect(within(screen.getByLabelText("GST treatment")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Export of services (LUT)"]);
    expect(text()).toMatch(/No GST is charged on exports/);
  });
});

describe("Expense form", () => {
  const props = { categories: [{ id: "k1", name: "Office Expenses" }], projects: [{ id: "p1", projectName: "App" }, { id: "p2", projectName: "Site" }], vendors: [], threshold: "10000", today: "2026-12-27" };
  it("total includes GST; at the threshold it needs the founder", async () => {
    render(<ExpenseForm {...props} />);
    const amount = document.querySelector("input[name=amount]") as HTMLInputElement;
    await userEvent.type(amount, "8000");
    expect(text()).toMatch(/A finance manager can approve/);
    await userEvent.type(document.querySelector("input[name=taxAmount]") as HTMLInputElement, "2000");
    expect(text()).toMatch(/Total to pay ₹10,000\.00/);
    expect(text()).toMatch(/Needs the founder's approval/);
  });
  it("cost goes to overhead, one project, or a split", async () => {
    render(<ExpenseForm {...props} />);
    expect(hidden("costTo")).toBe("OVERHEAD");
    await userEvent.click(screen.getByText("One project"));
    expect(hidden("costTo")).toBe("PROJECT");
    expect(screen.getByLabelText(/^Project/)).toBeTruthy();
    await userEvent.click(screen.getByText("Split across projects"));
    expect(hidden("costTo")).toBe("SPLIT");
    expect(screen.getAllByLabelText("Share").length).toBeGreaterThan(0);
  });
});

describe("Sidebar", () => {
  const items = (role: "FOUNDER" | "FINANCE_MANAGER" | "ACCOUNTANT") => NAV.filter((i) => can({ userId: "u", role }, i.permission)).map((i) => i.label);
  it("each role sees only what it can use", () => {
    expect(items("FOUNDER")).toEqual(NAV.map((i) => i.label));
    expect(items("FINANCE_MANAGER")).not.toContain("Team");
    expect(items("ACCOUNTANT")).not.toEqual(expect.arrayContaining(["Team", "Agents"]));
  });
  it("highlights the current section, including sub-pages", () => {
    render(<NavLinks items={NAV} />);
    const link = screen.getByText("Invoices").closest("a")!;
    expect(link.getAttribute("aria-current") ?? link.className).toMatch(/page|brand/);
    expect(screen.getByText("Payments").closest("a")!.className).not.toMatch(/bg-brand/);
  });
});
