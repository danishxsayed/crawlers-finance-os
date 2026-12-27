"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/context";
import { formValues, toActionState, type ActionState } from "@/lib/actions/result";
import { decideExpense, deleteDraftExpense, markExpensePaid, saveDraftExpense, submitExpense } from "@/modules/expenses/expense.service";
import { uploadDocument } from "@/modules/documents/document.service";

const refresh = () => {
  for (const p of ["/expenses", "/approvals", "/dashboard", "/projects", "/transactions", "/reports"]) revalidatePath(p, "layout");
};

export async function saveExpenseAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("expense.record");
  const values = formValues(form);
  let splits: unknown[] = [];
  try {
    splits = JSON.parse(values.splitsJson || "[]");
  } catch {
    return { error: "Could not read the split", values };
  }
  let id: string;
  try {
    id = (await saveDraftExpense(actor, { ...values, splits }, values.id || undefined)).id;
    if (values.intent === "submit") await submitExpense(actor, id);
    const file = form.get("attachment");
    if (file instanceof File && file.size > 0) await uploadDocument(actor, "Expense", id, file);
  } catch (e) {
    return toActionState(e, values);
  }
  refresh();
  redirect(`/expenses/${id}`);
}

export async function expenseCommand(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("expense.view");
  const v = formValues(form);
  let message = "Done";
  try {
    switch (v.command) {
      case "submit": {
        const r = await submitExpense(actor, v.expenseId);
        message = `${r.number} sent to ${r.requiredRole === "FOUNDER" ? "the founder" : "a finance manager"} for approval`;
        break;
      }
      case "approve":
        await decideExpense(actor, v.expenseId, true, v.comment ?? "");
        message = "Expense approved";
        break;
      case "reject":
        await decideExpense(actor, v.expenseId, false, v.comment ?? "");
        message = "Expense rejected";
        break;
      case "pay":
        await markExpensePaid(actor, v.expenseId, v);
        message = "Payment recorded";
        break;
      case "upload": {
        const file = form.get("file");
        if (!(file instanceof File)) return { error: "Choose a file" };
        await uploadDocument(actor, "Expense", v.expenseId, file);
        message = "File attached";
        break;
      }
      case "delete":
        await deleteDraftExpense(actor, v.expenseId);
        refresh();
        redirect("/expenses");
      default:
        return { error: "Unknown action" };
    }
  } catch (e) {
    if ((e as { digest?: string }).digest?.startsWith("NEXT_REDIRECT")) throw e;
    return toActionState(e, v);
  }
  refresh();
  return { ok: true, message };
}
