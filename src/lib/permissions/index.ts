import { BusinessError } from "@/lib/errors";
/**
 * Role-based permissions (PRD §2). Enforced on the server for every action —
 * the UI only hides buttons, it never decides access.
 */
import { D, type MoneyInput } from "@/lib/financial/money";

export type Role = "FOUNDER" | "FINANCE_MANAGER" | "ACCOUNTANT";

export const ACTIONS = [
  "dashboard.view",
  "dashboard.viewFull",
  "project.view",
  "project.manage",
  "project.approve",
  "milestone.markComplete",
  "milestone.confirm",
  "client.view",
  "client.manage",
  "invoice.view",
  "invoice.createDraft",
  "invoice.submit",
  "invoice.approve",
  "invoice.cancel",
  "creditNote.create",
  "payment.view",
  "payment.record",
  "payment.allocate",
  "payment.void",
  "expense.view",
  "expense.record",
  "expense.approve",
  "transaction.view",
  "transaction.record",
  "report.view",
  "report.viewAll",
  "report.export",
  "approval.view",
  "settings.view",
  "settings.manage",
  "team.manage",
  "period.close",
  "period.reopen",
  "audit.view",
  "restricted.view",
] as const;
export type Action = (typeof ACTIONS)[number];

const FINANCE_MANAGER: Action[] = [
  "dashboard.view",
  "dashboard.viewFull",
  "project.view",
  "project.manage",
  "milestone.markComplete",
  "milestone.confirm",
  "client.view",
  "client.manage",
  "invoice.view",
  "invoice.createDraft",
  "invoice.submit",
  "invoice.approve",
  "creditNote.create",
  "payment.view",
  "payment.record",
  "payment.allocate",
  "expense.view",
  "expense.record",
  "expense.approve",
  "transaction.view",
  "transaction.record",
  "report.view",
  "report.viewAll",
  "report.export",
  "approval.view",
  "settings.view",
  "audit.view",
  "restricted.view",
];

const ACCOUNTANT: Action[] = [
  "dashboard.view",
  "project.view",
  "milestone.markComplete",
  "client.view",
  "invoice.view",
  "invoice.createDraft",
  "invoice.submit",
  "payment.view",
  "payment.record",
  "payment.allocate",
  "expense.view",
  "expense.record",
  "transaction.view",
  "transaction.record",
  "report.view",
];

const MATRIX: Record<Role, ReadonlySet<Action>> = {
  FOUNDER: new Set(ACTIONS),
  FINANCE_MANAGER: new Set(FINANCE_MANAGER),
  ACCOUNTANT: new Set(ACCOUNTANT),
};

export interface Actor {
  userId: string;
  role: Role;
  /** Accountant explicitly granted access to salaries / founder withdrawals. */
  canViewRestricted?: boolean;
}

export function can(actor: Actor, action: Action): boolean {
  if (action === "restricted.view" && actor.role === "ACCOUNTANT") return !!actor.canViewRestricted;
  return MATRIX[actor.role].has(action);
}

export class ForbiddenError extends BusinessError {
  constructor(message = "You do not have permission to do this") {
    super(message);
  }
}

export function assertCan(actor: Actor, action: Action) {
  if (!can(actor, action)) throw new ForbiddenError(`Permission denied: ${action}`);
}

const RANK: Record<Role, number> = { ACCOUNTANT: 1, FINANCE_MANAGER: 2, FOUNDER: 3 };

/** PRD §9.4: below the threshold a finance manager approves; at or above it, the founder. */
export function requiredRoleForExpense(amount: MoneyInput, threshold: MoneyInput): Role {
  return D(amount).gte(D(threshold)) ? "FOUNDER" : "FINANCE_MANAGER";
}

/**
 * Who may decide an approval.
 *  - Must hold at least the required role.
 *  - Nobody approves their own request — except the founder, who is the final
 *    authority (decision v1.1). Founder self-approvals are flagged in the audit log.
 */
export function canDecideApproval(input: {
  approver: Actor;
  requestedById: string;
  requiredRole: Role;
}): { allowed: boolean; selfApproval: boolean; reason?: string } {
  const { approver, requestedById, requiredRole } = input;
  if (RANK[approver.role] < RANK[requiredRole]) {
    return { allowed: false, selfApproval: false, reason: `Needs ${requiredRole} approval` };
  }
  const self = approver.userId === requestedById;
  if (self && approver.role !== "FOUNDER") {
    return { allowed: false, selfApproval: true, reason: "You cannot approve your own request" };
  }
  return { allowed: true, selfApproval: self };
}
