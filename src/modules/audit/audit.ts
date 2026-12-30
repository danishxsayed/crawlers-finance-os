/**
 * Audit trail (PRD §15.3). Call inside the same DB transaction as the change,
 * so a change and its audit record are saved together or not at all.
 */
import type { Prisma } from "@prisma/client";
import type { Db } from "@/lib/db/prisma";

export type AuditAction =
  | "company.bootstrap"
  | "settings.update"
  | "member.invite"
  | "member.reset"
  | "member.joined"
  | "auth.login"
  | "auth.logout"
  | "auth.totpEnabled"
  | "auth.recoveryCodeUsed"
  | "auth.passwordReset"
  | "member.roleChange"
  | "client.create"
  | "client.update"
  | "project.create"
  | "project.update"
  | "project.approve"
  | "project.valuationChange"
  | "project.cancel"
  | "variation.approve"
  | "milestone.complete"
  | "milestone.confirm"
  | "revenue.post"
  | "invoice.create"
  | "invoice.submit"
  | "invoice.approve"
  | "invoice.issue"
  | "invoice.cancel"
  | "creditNote.create"
  | "payment.create"
  | "payment.allocate"
  | "payment.void"
  | "expense.create"
  | "expense.approve"
  | "expense.reject"
  | "expense.pay"
  | "transaction.post"
  | "transaction.reverse"
  | "period.close"
  | "period.reopen"
  | "report.export"
  | "agent.create"
  | "project.archive"
  | "project.unarchive"
  | "agent.update"
  | "commission.create"
  | "commission.update"
  | "commission.remove"
  | "approval.selfApproved"
  | "document.upload"
  | "document.remove";

export interface AuditInput {
  companyId: string;
  userId: string;
  action: AuditAction;
  entityType: string;
  entityId: string;
  oldValues?: unknown;
  newValues?: unknown;
  ipAddress?: string | null;
}

/** Decimal and Date values are serialised to strings so JSON stays exact. */
function toJson(v: unknown): Prisma.InputJsonValue | undefined {
  if (v === undefined || v === null) return undefined;
  return JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
}

export async function writeAudit(db: Db, input: AuditInput) {
  await db.auditLog.create({
    data: {
      companyId: input.companyId,
      userId: input.userId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      oldValues: toJson(input.oldValues),
      newValues: toJson(input.newValues),
      ipAddress: input.ipAddress ?? null,
    },
  });
}
