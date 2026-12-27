"use server";

import { redirect } from "next/navigation";
import { prisma } from "@/lib/db/prisma";
import { clearAuthCookies, readPending, readSessionCookie, requestMeta, setPending, setSessionCookie } from "@/lib/auth/cookies";
import {
  acceptInvitation, AuthError, beginLogin, bootstrapFounder, confirmTotpSetup, createSession, revokeSession, verifySecondFactor,
} from "@/modules/auth/auth.service";

export type FormState = { error?: string; codes?: string[]; email?: string; name?: string } | undefined;

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

function lockedMessage(until: Date) {
  const mins = Math.max(1, Math.ceil((until.getTime() - Date.now()) / 60_000));
  return `Too many attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`;
}

export async function loginAction(_: FormState, form: FormData): Promise<FormState> {
  const r = await beginLogin(str(form, "email"), str(form, "password"));
  const email = str(form, "email");
  if (r.status === "INVALID") return { error: "Email or password is incorrect.", email };
  if (r.status === "LOCKED") return { error: lockedMessage(r.until), email };
  await setPending(r.userId, r.status === "NEEDS_TOTP" ? "verify" : "setup");
  redirect(r.status === "NEEDS_TOTP" ? "/login/verify" : "/login/setup-2fa");
}

export async function verifyAction(_: FormState, form: FormData): Promise<FormState> {
  const pending = await readPending();
  if (!pending || pending.stage !== "verify") redirect("/login");
  const r = await verifySecondFactor(pending.uid, str(form, "code").trim());
  if (!r.ok) {
    if (r.locked) {
      await clearAuthCookies();
      return { error: lockedMessage(r.locked) };
    }
    return { error: "That code didn't work. Enter the newest 6-digit code from Google Authenticator." };
  }
  await startSession(pending.uid);
  redirect("/dashboard");
}

export async function confirmSetupAction(_: FormState, form: FormData): Promise<FormState> {
  const pending = await readPending();
  if (!pending || pending.stage !== "setup") redirect("/login");
  try {
    const codes = await confirmTotpSetup(pending.uid, str(form, "code").trim());
    return { codes };
  } catch (e) {
    if (e instanceof AuthError) return { error: e.message };
    throw e;
  }
}

/** After the recovery codes were shown and the person clicked Continue. */
export async function finishSetupAction() {
  const pending = await readPending();
  if (!pending || pending.stage !== "setup") redirect("/login");
  const user = await prisma.user.findUnique({ where: { id: pending.uid } });
  if (!user?.totpEnabledAt) redirect("/login/setup-2fa");
  await startSession(pending.uid);
  redirect("/dashboard");
}

async function startSession(userId: string) {
  const { token, expiresAt } = await createSession(userId, await requestMeta());
  await clearAuthCookies();
  await setSessionCookie(token, expiresAt);
}

export async function logoutAction() {
  await revokeSession(await readSessionCookie());
  await clearAuthCookies();
  redirect("/login");
}

export async function setupAction(_: FormState, form: FormData): Promise<FormState> {
  const keep = { email: str(form, "email"), name: str(form, "name") };
  if (str(form, "password") !== str(form, "confirm")) return { error: "Passwords don't match.", ...keep };
  try {
    const { userId } = await bootstrapFounder({
      setupToken: str(form, "setupToken"),
      name: str(form, "name"),
      email: str(form, "email"),
      password: str(form, "password"),
    });
    await setPending(userId, "setup");
  } catch (e) {
    if (e instanceof AuthError) return { error: e.message, ...keep };
    throw e;
  }
  redirect("/login/setup-2fa");
}

export async function acceptInviteAction(_: FormState, form: FormData): Promise<FormState> {
  if (str(form, "password") !== str(form, "confirm")) return { error: "Passwords don't match." };
  try {
    const { userId } = await acceptInvitation(str(form, "token"), str(form, "password"));
    await clearAuthCookies();
    await setPending(userId, "setup");
  } catch (e) {
    if (e instanceof AuthError) return { error: e.message };
    throw e;
  }
  redirect("/login/setup-2fa");
}
