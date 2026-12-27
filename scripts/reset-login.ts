/**
 * Forgot your login? Run on the computer where the app and database live:
 *
 *   npm run reset-login                 → shows every account's email and role
 *   npm run reset-login -- you@x.com    → sets a new password for that account
 *   npm run reset-login -- you@x.com --reset-2fa
 *                                       → also clears Google Authenticator, so you scan a new QR code at next login
 *
 * Needs direct access to the database (.env DATABASE_URL), so only someone with the server can use it.
 */
import "dotenv/config";
import { createInterface } from "node:readline";
import { PrismaClient } from "@prisma/client";
import { checkPasswordStrength, hashPassword } from "../src/lib/auth/password";

const db = new PrismaClient();

function ask(q: string, hidden = false): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) {
    const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    out._writeToOutput = (s: string) => { if (s.includes(q)) out.output.write(s); else out.output.write("*".repeat(s.length ? 1 : 0)); };
  }
  return new Promise((res) => rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write("\n"); res(a); }));
}

async function main() {
  const [emailArg, ...flags] = process.argv.slice(2);
  if (!emailArg) {
    const users = await db.user.findMany({ include: { memberships: { include: { company: { select: { name: true } } } } }, orderBy: { createdAt: "asc" } });
    if (!users.length) return console.log("No accounts yet. Open /setup in the browser to create the founder account.");
    console.log("\nAccounts:\n");
    for (const u of users) {
      const m = u.memberships.map((x) => `${x.role.toLowerCase()} @ ${x.company.name}`).join(", ") || "no company";
      console.log(`  ${u.email.padEnd(36)} ${u.name.padEnd(20)} ${m}${u.passwordHash ? "" : "  (invite not accepted)"}${u.lockedUntil && u.lockedUntil > new Date() ? "  (locked)" : ""}`);
    }
    console.log("\nTo set a new password:  npm run reset-login -- <email>\n");
    return;
  }
  const email = emailArg.trim().toLowerCase();
  const user = await db.user.findUnique({ where: { email } });
  if (!user) return console.log(`No account with the email ${email}. Run "npm run reset-login" to see all emails.`);

  let pw = "";
  for (;;) {
    pw = await ask("New password: ", true);
    const problems = checkPasswordStrength(pw, email);
    if (problems.length) { console.log("  " + problems.join("; ")); continue; }
    if ((await ask("Type it again: ", true)) !== pw) { console.log("  The two passwords don't match."); continue; }
    break;
  }
  const reset2fa = flags.includes("--reset-2fa");
  await db.$transaction([
    db.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await hashPassword(pw), passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null,
        ...(reset2fa ? { totpSecretEnc: null, totpPendingEnc: null, totpEnabledAt: null, totpLastStep: null } : {}),
      },
    }),
    db.session.deleteMany({ where: { userId: user.id } }),
    ...(reset2fa ? [db.recoveryCode.deleteMany({ where: { userId: user.id } })] : []),
  ]);
  console.log(`\nDone. ${email} can log in with the new password${reset2fa ? " and will scan a new Google Authenticator QR code" : " and their existing Google Authenticator code"}.\n`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => db.$disconnect());
