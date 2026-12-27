"use server";

import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/context";
import { formValues, toActionState, type ActionState } from "@/lib/actions/result";
import { removeSignature, saveSignature, updateCompanyProfile } from "@/modules/settings/settings.service";
import { earnHeldPaidAdvances } from "@/modules/projects/advance.service";
import { can } from "@/lib/permissions";

export async function saveSettingsAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("settings.manage");
  const values = formValues(form);
  values.nonRefundableAdvance = values.nonRefundableAdvance === "1" ? "1" : "0";
  try {
    await updateCompanyProfile(actor, values);
  } catch (e) {
    return toActionState(e, values);
  }
  let earned = 0;
  if (values.nonRefundableAdvance === "1" && can(actor, "milestone.confirm")) {
    try {
      earned = await earnHeldPaidAdvances(actor);
    } catch {
      earned = 0;
    }
  }
  revalidatePath("/settings");
  revalidatePath("/projects", "layout");
  return { ok: true, message: earned ? `Settings saved — ${earned} paid advance${earned > 1 ? "s" : ""} now counted as earned` : "Settings saved", values };
}

export async function signatureCommand(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("settings.manage");
  const v = formValues(form);
  try {
    if (v.command === "remove") await removeSignature(actor);
    else {
      const f = form.get("file");
      const file = f instanceof File && f.size > 0 ? { bytes: Buffer.from(await f.arrayBuffer()) } : null;
      await saveSignature(actor, file, v.hasText === "1");
    }
  } catch (e) {
    return toActionState(e);
  }
  revalidatePath("/settings");
  return { ok: true, message: v.command === "remove" ? "Signature removed" : "Signature saved" };
}
