/**
 * One-time: fill in Crawlers' details printed on every invoice and receipt.
 *   npm run set-company-details
 * Everything here can be changed later in Settings.
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const DETAILS = {
  legalName: "Crawlers Technologies Pvt Ltd",
  address: "Apollo Pharmacy, FF - Shop, Patel Arcade, Sanman Colony, Opp: RN Shetty Rd, Hubballi, Karnataka 580030",
  gstin: "29AAKCC3146J1ZE",
  stateCode: "29",
  phone: "+91 9738738578",
  email: "accounts@crawlerstechnologies.com",
};
const SETTINGS = {
  bankDetails: ["Account Name: Crawlers Technologies Pvt Ltd", "Account No: 922020027977326", "Bank Name: AXIS BANK", "IFSC Code: UTIB0002869"].join("\n"),
  // From the UPI QR on Crawlers' payment block
  upiId: "MAB.037244028690173@AXISBANK",
};

const db = new PrismaClient();
async function main() {
  const companies = await db.company.findMany({ select: { id: true, legalName: true } });
  if (companies.length === 0) return console.log("No company yet — finish /setup in the browser first, then run this again.");
  for (const c of companies) {
    await db.company.update({ where: { id: c.id }, data: DETAILS });
    await db.companySettings.upsert({ where: { companyId: c.id }, update: SETTINGS, create: { companyId: c.id, ...SETTINGS } });
    console.log(`Updated ${c.legalName} → ${DETAILS.legalName}: address, GSTIN, phone, email, bank details and UPI ID.`);
  }
  console.log("Download any invoice again to see the new layout. You can edit these anytime in Settings.");
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => db.$disconnect());
