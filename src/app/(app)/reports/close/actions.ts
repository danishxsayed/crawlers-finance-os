"use server";

import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/context";
import { formValues, toActionState, type ActionState } from "@/lib/actions/result";
import { closePeriod, reopenPeriod } from "@/modules/periods/periods";

export async function periodCommand(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("report.view");
  const v = formValues(form);
  try {
    if (v.command === "close") await closePeriod(actor, v.month);
    else if (v.command === "reopen") await reopenPeriod(actor, v.month, v.reason ?? "");
    else return { error: "Unknown action" };
  } catch (e) {
    return toActionState(e);
  }
  revalidatePath("/reports/close");
  return { message: v.command === "close" ? "Month closed" : "Month reopened" };
}
