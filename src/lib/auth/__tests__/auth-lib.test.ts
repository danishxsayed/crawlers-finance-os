import { beforeAll, describe, expect, it } from "vitest";
import { base32Decode, base32Encode, generateTotpSecret, hotp, otpauthUrl, totpCode, verifyTotp } from "../totp";
import { checkPasswordStrength, hashPassword, verifyPassword } from "../password";
import { decryptSecret, encryptSecret, signToken, verifyToken } from "../crypto";
import { generateRecoveryCodes, hashRecoveryCode, looksLikeRecoveryCode } from "../recovery";

beforeAll(() => {
  process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-0123";
});

const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));

describe("TOTP — RFC 6238 test vectors (what Google Authenticator computes)", () => {
  it.each([
    [59, "287082"],
    [1111111109, "081804"],
    [1234567890, "005924"],
    [2000000000, "279037"],
  ])("t=%i -> %s", (t, code) => {
    expect(totpCode(RFC_SECRET, t * 1000)).toBe(code);
  });
  it("HOTP RFC 4226 counter 0", () => {
    expect(hotp(Buffer.from("12345678901234567890"), 0)).toBe("755224");
  });
  it("base32 round-trips", () => {
    const s = generateTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Encode(base32Decode(s))).toBe(s);
  });
});

describe("TOTP verification", () => {
  const now = 1_800_000_000_000;
  const secret = generateTotpSecret();
  it("accepts the current code and ±30 s drift", () => {
    expect(verifyTotp({ secretBase32: secret, code: totpCode(secret, now), now })).not.toBeNull();
    expect(verifyTotp({ secretBase32: secret, code: totpCode(secret, now - 30_000), now })).not.toBeNull();
    expect(verifyTotp({ secretBase32: secret, code: totpCode(secret, now + 30_000), now })).not.toBeNull();
  });
  it("rejects codes older than 1 minute", () => {
    expect(verifyTotp({ secretBase32: secret, code: totpCode(secret, now - 90_000), now })).toBeNull();
  });
  it("refuses a code that was already used (replay)", () => {
    const step = verifyTotp({ secretBase32: secret, code: totpCode(secret, now), now })!;
    expect(verifyTotp({ secretBase32: secret, code: totpCode(secret, now), now, lastUsedStep: step })).toBeNull();
  });
  it("ignores garbage", () => {
    expect(verifyTotp({ secretBase32: secret, code: "12ab56", now })).toBeNull();
    expect(verifyTotp({ secretBase32: secret, code: "12345", now })).toBeNull();
  });
  it("builds the QR link", () => {
    const url = otpauthUrl({ issuer: "Crawlers Finance OS", account: "a@b.in", secretBase32: "ABCD" });
    expect(url).toMatch(/^otpauth:\/\/totp\/Crawlers%20Finance%20OS%3Aa%40b\.in\?secret=ABCD&issuer=/);
  });
});

describe("passwords", () => {
  it("hashes with scrypt and verifies", async () => {
    const h = await hashPassword("Ledger#2026-ok");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("Ledger#2026-ok", h)).toBe(true);
    expect(await verifyPassword("ledger#2026-ok", h)).toBe(false);
    expect(await verifyPassword("anything", null)).toBe(false);
  });
  it("two hashes of the same password differ (salted)", async () => {
    expect(await hashPassword("Ledger#2026-ok")).not.toBe(await hashPassword("Ledger#2026-ok"));
  });
  it("enforces strength", () => {
    expect(checkPasswordStrength("short1A")).not.toHaveLength(0);
    expect(checkPasswordStrength("alllowercaseletters")).not.toHaveLength(0);
    expect(checkPasswordStrength("Tahur-Invoices-77", "tahur@crawlers.in")).toContain("Don't include your email name");
    expect(checkPasswordStrength("Blue-Mango-Ledger-42")).toHaveLength(0);
  });
});

describe("secret encryption & signed tokens", () => {
  it("encrypts TOTP secrets (AES-GCM) and detects tampering", () => {
    const enc = encryptSecret("JBSWY3DPEHPK3PXP");
    expect(enc.startsWith("v1:")).toBe(true);
    expect(enc).not.toContain("JBSWY3DP");
    expect(decryptSecret(enc)).toBe("JBSWY3DPEHPK3PXP");
    const parts = enc.split(":");
    parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith("A") ? "BB" : "AA");
    expect(() => decryptSecret(parts.join(":"))).toThrow();
  });
  it("signed tokens expire and reject forgery", () => {
    const now = Date.now();
    const t = signToken({ uid: "u1", stage: "verify" }, 600, now);
    expect(verifyToken<{ uid: string }>(t, now)?.uid).toBe("u1");
    expect(verifyToken(t, now + 601_000)).toBeNull();
    const [body] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ uid: "admin", exp: 9e9 })).toString("base64url") + "." + t.split(".")[1];
    expect(verifyToken(forged, now)).toBeNull();
    expect(verifyToken(body + ".x", now)).toBeNull();
  });
  it("refuses to run without a strong AUTH_SECRET", () => {
    const saved = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = "short";
    expect(() => encryptSecret("x")).toThrow(/AUTH_SECRET/);
    process.env.AUTH_SECRET = saved;
  });
});

describe("recovery codes", () => {
  it("are 8 unique readable codes", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    codes.forEach((c) => expect(c).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/));
  });
  it("match regardless of case and dash", () => {
    expect(hashRecoveryCode("k7qm3xrp")).toBe(hashRecoveryCode("K7QM-3XRP"));
  });
  it("are told apart from 6-digit codes", () => {
    expect(looksLikeRecoveryCode("K7QM-3XRP")).toBe(true);
    expect(looksLikeRecoveryCode("123456")).toBe(false);
  });
});
