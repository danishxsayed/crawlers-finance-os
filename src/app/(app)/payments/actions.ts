"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/context";
import { formValues, toActionState, type ActionState } from "@/lib/actions/result";
import { allocateCredit, recordPayment, voidPayment } from "@/modules/payments/payment.service";

const refresh = () => {
  for (const p of ["/payments", "/invoices", "/dashboard", "/projects", "/clients"]) revalidatePath(p, "layout");
};

function readAllocations(values: Record<string, string>) {
  return Object.entries(values)
    .filter(([k, v]) => k.startsWith("alloc_") && v.trim() !== "" && v.trim() !== "0")
    .map(([k, v]) => ({ invoiceId: k.slice(6), amount: v.replace(/[,₹\s]/g, "") }));
}

export async function recordPaymentAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("payment.record");
  const values = formValues(form);
  let id: string;
  try {
    id = (await recordPayment(actor, { ...values, allocations: readAllocations(values) })).id;
  } catch (e) {
    return toActionState(e, values);
  }
  refresh();
  redirect(`/payments/${id}`);
}

export async function paymentCommand(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("payment.view");
  const v = formValues(form);
  let message = "Done";
  try {
    if (v.command === "allocate") {
      await allocateCredit(actor, v.paymentId, readAllocations(v));
      message = "Credit applied";
    } else if (v.command === "void") {
      await voidPayment(actor, v.paymentId, v.reason ?? "");
      message = "Payment voided";
    } else return { error: "Unknown action" };
  } catch (e) {
    return toActionState(e, v);
  }
  refresh();
  return { ok: true, message };
}
