import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { readPending } from "@/lib/auth/cookies";
import { formatSecretForDisplay } from "@/lib/auth/totp";
import { startTotpSetup } from "@/modules/auth/auth.service";
import { AuthShell } from "@/components/auth/ui";
import { TotpSetupForm } from "@/components/auth/forms";

export const dynamic = "force-dynamic";

export default async function SetupTwoFactorPage() {
  const pending = await readPending();
  if (!pending || pending.stage !== "setup") redirect("/login");
  const { secret, url } = await startTotpSetup(pending.uid);
  const qr = await QRCode.toDataURL(url, { margin: 1, width: 192, errorCorrectionLevel: "M" });
  return (
    <AuthShell title="Set up Google Authenticator" subtitle="Required for everyone. Takes one minute.">
      <TotpSetupForm qrDataUrl={qr} secret={formatSecretForDisplay(secret)} />
    </AuthShell>
  );
}
