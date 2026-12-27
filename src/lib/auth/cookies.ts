import "server-only";
import { cookies, headers } from "next/headers";
import { signToken, verifyToken } from "./crypto";

export const SESSION_COOKIE = "cfo_session";
export const PENDING_COOKIE = "cfo_pending";
const PENDING_TTL_SECONDS = 10 * 60;

// Secure cookies need HTTPS. COOKIE_SECURE=false only for testing over plain http on the office Wi-Fi
// (e.g. http://192.168.1.20:3000); never set it on the real server.
const secure = process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "false";

export async function setSessionCookie(token: string, expiresAt: Date) {
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, secure, sameSite: "lax", path: "/", expires: expiresAt });
}

export async function readSessionCookie() {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

export async function clearAuthCookies() {
  const c = await cookies();
  c.delete(SESSION_COOKIE);
  c.delete(PENDING_COOKIE);
}

/** Proof that the password step passed. Lives 10 minutes; says which step is next. */
export type PendingStage = "verify" | "setup";

export async function setPending(userId: string, stage: PendingStage) {
  (await cookies()).set(PENDING_COOKIE, signToken({ uid: userId, stage }, PENDING_TTL_SECONDS), {
    httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: PENDING_TTL_SECONDS,
  });
}

export async function readPending(): Promise<{ uid: string; stage: PendingStage } | null> {
  return verifyToken<{ uid: string; stage: PendingStage }>((await cookies()).get(PENDING_COOKIE)?.value);
}

export async function requestMeta() {
  const h = await headers();
  return {
    ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip"),
    userAgent: h.get("user-agent"),
  };
}
