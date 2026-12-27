import { describe, expect, it } from "vitest";
import { can, canDecideApproval, requiredRoleForExpense } from "./index";

const founder = { userId: "f", role: "FOUNDER" as const };
const fm = { userId: "m", role: "FINANCE_MANAGER" as const };
const acc = { userId: "a", role: "ACCOUNTANT" as const };

describe("permission matrix (PRD §2.4)", () => {
  it("accountant drafts but cannot approve", () => {
    expect(can(acc, "invoice.createDraft")).toBe(true);
    expect(can(acc, "invoice.approve")).toBe(false);
    expect(can(acc, "settings.view")).toBe(false);
    expect(can(acc, "audit.view")).toBe(false);
  });
  it("finance manager cannot reopen periods or manage settings", () => {
    expect(can(fm, "period.reopen")).toBe(false);
    expect(can(fm, "settings.manage")).toBe(false);
    expect(can(fm, "invoice.approve")).toBe(true);
  });
  it("founder can do everything", () => {
    expect(can(founder, "period.reopen")).toBe(true);
  });
  it("restricted data needs an explicit grant for accountants", () => {
    expect(can(acc, "restricted.view")).toBe(false);
    expect(can({ ...acc, canViewRestricted: true }, "restricted.view")).toBe(true);
  });
});

describe("approvals (PRD §9.4)", () => {
  it("threshold decides the approver", () => {
    expect(requiredRoleForExpense(9999, 10000)).toBe("FINANCE_MANAGER");
    expect(requiredRoleForExpense(10000, 10000)).toBe("FOUNDER");
  });
  it("finance manager cannot approve own request", () => {
    expect(canDecideApproval({ approver: fm, requestedById: "m", requiredRole: "FINANCE_MANAGER" }).allowed).toBe(false);
  });
  it("finance manager cannot approve above threshold", () => {
    expect(canDecideApproval({ approver: fm, requestedById: "a", requiredRole: "FOUNDER" }).allowed).toBe(false);
  });
  it("founder self-approval allowed but flagged", () => {
    expect(canDecideApproval({ approver: founder, requestedById: "f", requiredRole: "FOUNDER" })).toEqual({ allowed: true, selfApproval: true });
  });
});
