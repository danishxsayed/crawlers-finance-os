import { StatusBadge } from "@/components/ui";

export function expenseBadge(e: { approvalStatus: string; paymentStatus: string }) {
  if (e.approvalStatus === "APPROVED") return e.paymentStatus === "PAID" ? <StatusBadge status="ACTIVE" label="Paid" /> : <StatusBadge status="ON_HOLD" label="To pay" />;
  if (e.approvalStatus === "PENDING_APPROVAL") return <StatusBadge status="PENDING_APPROVAL" />;
  if (e.approvalStatus === "REJECTED") return <StatusBadge status="REJECTED" />;
  return <StatusBadge status="DRAFT" />;
}

