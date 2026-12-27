import { notFound, redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/context";
import { getExpense } from "@/modules/expenses/expense.service";
import { expenseFormData } from "@/modules/expenses/expense.formdata";
import { PageHeader, todayISO } from "@/components/ui";
import { ExpenseForm } from "@/components/expenses/ExpenseForm";

export const dynamic = "force-dynamic";

export default async function EditExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor("expense.record");
  const { id } = await params;
  const r = await getExpense(actor, id);
  if (!r) notFound();
  const e = r.expense;
  if (!["DRAFT", "REJECTED"].includes(e.approvalStatus)) redirect(`/expenses/${id}`);
  const data = await expenseFormData(actor);
  const allocs = e.allocations;
  const costTo = allocs.length === 1 && !allocs[0].projectId ? "OVERHEAD" : allocs.length === 1 ? "PROJECT" : "SPLIT";
  const byPct = allocs.every((a) => a.allocationPercentage);
  return (
    <div>
      <PageHeader title={`Edit ${e.expenseNumber ?? "draft expense"}`} back={{ href: `/expenses/${id}`, label: "Back" }} />
      <ExpenseForm
        {...data}
        today={todayISO()}
        initial={{
          id, expenseDate: e.expenseDate.toISOString().slice(0, 10), categoryId: e.categoryId, vendorName: e.vendor?.name ?? "", description: e.description,
          amount: e.amount.toString(), taxAmount: e.taxAmount.isZero() ? "" : e.taxAmount.toString(), billNumber: e.billNumber ?? "", notes: e.notes ?? "",
          costTo, projectId: costTo === "PROJECT" ? allocs[0].projectId ?? "" : "", splitBy: byPct ? "PERCENT" : "AMOUNT",
        }}
        initialSplits={costTo === "SPLIT" ? allocs.map((a) => ({ projectId: a.projectId ?? "", value: byPct ? String(Number(a.allocationPercentage!.toString())) : a.allocationAmount.toString() })) : undefined}
      />
    </div>
  );
}
