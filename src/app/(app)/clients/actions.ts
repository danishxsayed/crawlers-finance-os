"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/context";
import { formValues, toActionState, type ActionState } from "@/lib/actions/result";
import { createClient, updateClient } from "@/modules/clients/client.service";

export async function saveClientAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("client.manage");
  const values = formValues(form);
  const id = values.id;
  let savedId: string;
  try {
    savedId = id ? (await updateClient(actor, id, values)).id : (await createClient(actor, values)).id;
  } catch (e) {
    return toActionState(e, values);
  }
  revalidatePath("/clients");
  redirect(`/clients/${savedId}`);
}
