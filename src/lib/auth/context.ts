/**
 * Resolves who is making a request: session cookie -> sessions row -> user ->
 * company membership. Every page and server action starts with requireActor().
 * Company scoping: all queries must use actor.companyId.
 */
import "server-only";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db/prisma";
import { can, type Action, type Actor } from "@/lib/permissions";
import { getSessionUserId } from "@/modules/auth/auth.service";
import { readSessionCookie } from "./cookies";

export interface RequestActor extends Actor {
  companyId: string;
  name: string;
  email: string;
}

export async function getActor(): Promise<RequestActor | null> {
  const userId = await getSessionUserId(await readSessionCookie());
  if (!userId) return null;
  const membership = await prisma.companyUser.findFirst({
    where: { userId, status: "ACTIVE" },
    include: { user: true },
    orderBy: { createdAt: "asc" },
  });
  if (!membership || !membership.user.totpEnabledAt) return null;
  return {
    userId,
    companyId: membership.companyId,
    role: membership.role,
    canViewRestricted: membership.canViewRestricted,
    name: membership.user.name,
    email: membership.user.email,
  };
}

/** For pages and actions: sends signed-out users to /login. */
export async function requireActor(action?: Action): Promise<RequestActor> {
  const actor = await getActor();
  if (!actor) redirect("/login");
  // A page or action this role can't use: a polite page instead of a crash.
  if (action && !can(actor, action)) redirect("/no-access");
  return actor;
}
