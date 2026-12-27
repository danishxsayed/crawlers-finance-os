/**
 * Atomic document numbering (PRD §7.5, §15.5).
 * One UPDATE ... RETURNING statement: two people issuing at the same moment
 * can never get the same number, and an issued number is never reused.
 */
import type { DocumentType } from "@prisma/client";
import type { Tx } from "@/lib/db/prisma";
import { DEFAULT_PREFIXES, financialYearLabel, formatDocumentNumber } from "@/lib/financial/numbering";

export async function nextDocumentNumber(
  tx: Tx,
  input: { companyId: string; documentType: DocumentType; date: Date; series?: string; fyStartMonth?: number },
): Promise<{ number: string; financialYear: string }> {
  const series = input.series ?? "DEFAULT";
  const financialYear = financialYearLabel(input.date, input.fyStartMonth ?? 4);
  const prefix = DEFAULT_PREFIXES[input.documentType];

  await tx.$executeRaw`
    INSERT INTO invoice_sequences (id, company_id, document_type, series, financial_year, prefix, next_number, created_at, updated_at)
    VALUES (gen_random_uuid()::text, ${input.companyId}, ${input.documentType}::"DocumentType", ${series}, ${financialYear}, ${prefix}, 1, now(), now())
    ON CONFLICT (company_id, document_type, series, financial_year) DO NOTHING`;

  const rows = await tx.$queryRaw<{ n: number; prefix: string }[]>`
    UPDATE invoice_sequences
       SET next_number = next_number + 1, updated_at = now()
     WHERE company_id = ${input.companyId}
       AND document_type = ${input.documentType}::"DocumentType"
       AND series = ${series}
       AND financial_year = ${financialYear}
    RETURNING next_number - 1 AS n, prefix`;

  const row = rows[0];
  if (!row) throw new Error("Could not allocate a document number");
  return { number: formatDocumentNumber(row.prefix, financialYear, Number(row.n)), financialYear };
}

/** Receipts and expenses: CT/RCPT/2026-27/0001, CT/EXP/2026-27/0001. */
export async function nextSequenceNumber(
  tx: Tx,
  input: { companyId: string; key: "RECEIPT" | "EXPENSE"; date: Date; fyStartMonth?: number },
): Promise<string> {
  const financialYear = financialYearLabel(input.date, input.fyStartMonth ?? 4);
  const prefix = DEFAULT_PREFIXES[input.key];
  await tx.$executeRaw`
    INSERT INTO document_sequences (id, company_id, key, financial_year, prefix, next_number, updated_at)
    VALUES (gen_random_uuid()::text, ${input.companyId}, ${input.key}, ${financialYear}, ${prefix}, 1, now())
    ON CONFLICT (company_id, key, financial_year) DO NOTHING`;
  const rows = await tx.$queryRaw<{ n: number; prefix: string }[]>`
    UPDATE document_sequences SET next_number = next_number + 1, updated_at = now()
     WHERE company_id = ${input.companyId} AND key = ${input.key} AND financial_year = ${financialYear}
    RETURNING next_number - 1 AS n, prefix`;
  if (!rows[0]) throw new Error("Could not allocate a document number");
  return formatDocumentNumber(rows[0].prefix, financialYear, Number(rows[0].n));
}
