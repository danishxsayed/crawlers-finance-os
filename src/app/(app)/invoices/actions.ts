"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/context";
import { formValues, toActionState, type ActionState } from "@/lib/actions/result";
import {
  approveAndIssueInvoice, cancelInvoice, convertProforma, createCreditNote, deleteDraftInvoice, rejectInvoice, saveDraftInvoice, submitInvoice,
} from "@/modules/invoices/invoice.service";

const refresh = () => {
  for (const p of ["/invoices", "/dashboard", "/approvals", "/projects", "/clients", "/payments"]) revalidatePath(p, "layout");
};

export async function saveInvoiceAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("invoice.createDraft");
  const values = formValues(form);
  let lines: unknown[] = [];
  try {
    lines = JSON.parse(values.linesJson || "[]");
  } catch {
    return { error: "Could not read the lines", values };
  }
  let id: string;
  try {
    const inv = await saveDraftInvoice(actor, { ...values, lines }, values.id || undefined);
    id = inv.id;
    if (values.$intent === "submit" || values.intent === "submit") await submitInvoice(actor, id);
  } catch (e) {
    return toActionState(e, values);
  }
  refresh();
  redirect(`/invoices/${id}`);
}

export async function invoiceCommand(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("invoice.view");
  const v = formValues(form);
  let message = "Done";
  let goTo: string | null = null;
  try {
    switch (v.command) {
      case "submit":
        await submitInvoice(actor, v.invoiceId);
        message = "Sent for approval";
        break;
      case "approve": {
        const n = await approveAndIssueInvoice(actor, v.invoiceId);
        message = `Issued as ${n}`;
        break;
      }
      case "reject":
        await rejectInvoice(actor, v.invoiceId, v.comment ?? "");
        message = "Sent back to draft";
        break;
      case "cancel":
        await cancelInvoice(actor, v.invoiceId, v.reason ?? "");
        message = "Invoice cancelled";
        break;
      case "delete":
        await deleteDraftInvoice(actor, v.invoiceId);
        goTo = "/invoices";
        break;
      case "creditNote": {
        const cn = await createCreditNote(actor, v.invoiceId, { amount: v.amount ?? "", reason: v.reason ?? "", date: v.date ?? "", gstRate: v.gstRate || undefined });
        message = `Credit note ${cn.invoiceNumber} issued`;
        break;
      }
      case "convert": {
        const d = await convertProforma(actor, v.invoiceId);
        goTo = `/invoices/${d.id}/edit`;
        break;
      }
      default:
        return { error: "Unknown action" };
    }
  } catch (e) {
    return toActionState(e);
  }
  refresh();
  if (goTo) redirect(goTo);
  return { ok: true, message };
}
