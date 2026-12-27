"use server";

import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/context";
import { formValues, toActionState, type ActionState } from "@/lib/actions/result";
import { recordTransaction, reverseTransaction, saveAccount, setAccountArchived, transferBetweenAccounts } from "@/modules/transactions/transaction.service";

const refresh = () => {
  for (const p of ["/transactions", "/dashboard", "/settings", "/reports", "/payments"]) revalidatePath(p, "layout");
};

export async function transactionCommand(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("transaction.view");
  const v = formValues(form);
  let message = "Saved";
  try {
    switch (v.command) {
      case "record":
        await recordTransaction(actor, v);
        message = "Transaction recorded";
        break;
      case "transfer":
        await transferBetweenAccounts(actor, v);
        message = "Transfer recorded";
        break;
      case "reverse":
        await reverseTransaction(actor, v.transactionId, v.reason ?? "");
        message = "Reversed";
        break;
      case "saveAccount":
        await saveAccount(actor, v, v.accountId || undefined);
        message = "Account saved";
        break;
      case "archiveAccount":
        await setAccountArchived(actor, v.accountId, v.archived === "1");
        message = v.archived === "1" ? "Account archived" : "Account restored";
        break;
      default:
        return { error: "Unknown action" };
    }
  } catch (e) {
    return toActionState(e, v);
  }
  refresh();
  return { ok: true, message };
}
