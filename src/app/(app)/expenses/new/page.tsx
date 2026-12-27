import { requireActor } from "@/lib/auth/context";
import { expenseFormData } from "@/modules/expenses/expense.formdata";
import { PageHeader, todayISO } from "@/components/ui";
import { ExpenseForm } from "@/components/expenses/ExpenseForm";

export const dynamic = "force-dynamic";

export default async function NewExpensePage({ searchParams }: { searchParams: Promise<{ projectId?: string }> }) {
  const actor = await requireActor("expense.record");
  const { projectId } = await searchParams;
  const data = await expenseFormData(actor);
  return (
    <div>
      <PageHeader title="Add expense" subtitle={`Up to ₹${Number(data.threshold).toLocaleString("en-IN")} a finance manager approves; above that, the founder.`} back={{ href: "/expenses", label: "Expenses" }} />
      <ExpenseForm {...data} today={todayISO()} initial={projectId ? { costTo: "PROJECT", projectId } : undefined} />
    </div>
  );
}
