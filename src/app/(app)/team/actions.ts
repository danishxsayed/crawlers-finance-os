"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import type { Role } from "@prisma/client";
import { requireActor } from "@/lib/auth/context";
import { AuthError, createInvitation } from "@/modules/auth/auth.service";

export type InviteState = { error?: string; link?: string; email?: string; purpose?: "INVITE" | "RESET" } | undefined;

async function linkFor(token: string) {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}/invite/${token}`;
}

export async function inviteAction(_: InviteState, form: FormData): Promise<InviteState> {
  const actor = await requireActor("team.manage");
  const purpose = form.get("purpose") === "RESET" ? "RESET" : "INVITE";
  const email = String(form.get("email") ?? "");
  try {
    const { token } = await createInvitation(actor, {
      email,
      name: String(form.get("name") ?? ""),
      role: (String(form.get("role") ?? "ACCOUNTANT") as Role),
      purpose,
    });
    revalidatePath("/team");
    return { link: await linkFor(token), email, purpose };
  } catch (e) {
    if (e instanceof AuthError) return { error: e.message };
    throw e;
  }
}
