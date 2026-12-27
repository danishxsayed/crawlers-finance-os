/** One-time recovery codes, e.g. "K7QM-3XRP". Used if the phone is lost. */
import { randomBytes } from "node:crypto";
import { sha256 } from "./crypto";

const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I

export function generateRecoveryCodes(count = 8): string[] {
  return Array.from({ length: count }, () => {
    const bytes = randomBytes(8);
    const s = Array.from(bytes, (b) => CHARS[b % CHARS.length]).join("");
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
}

export function normaliseRecoveryCode(code: string): string {
  const c = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
}

export function hashRecoveryCode(code: string): string {
  return sha256("recovery:" + normaliseRecoveryCode(code));
}

export function looksLikeRecoveryCode(input: string): boolean {
  return /^[A-Z0-9]{8}$/i.test(input.replace(/[\s-]/g, "")) && !/^\d+$/.test(input.replace(/[\s-]/g, ""));
}
