/**
 * Indian digit grouping while typing: 2000000 → 20,00,000; 1234567.5 → 12,34,567.5
 * Keeps at most 2 decimals. Servers strip the commas before saving.
 */
export function formatIndian(input: string, allowNegative = false): string {
  let s = String(input ?? "").replace(/[^\d.\-]/g, "");
  const neg = allowNegative && s.startsWith("-");
  s = s.replace(/-/g, "");
  const dot = s.indexOf(".");
  let int = dot === -1 ? s : s.slice(0, dot);
  const dec = dot === -1 ? null : s.slice(dot + 1).replace(/\./g, "").slice(0, 2);
  int = int.replace(/^0+(?=\d)/, "");
  if (int.length > 3) {
    const last3 = int.slice(-3);
    const rest = int.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
    int = `${rest},${last3}`;
  }
  return (neg ? "-" : "") + int + (dec === null ? "" : `.${dec}`);
}

export const unformatIndian = (s: string) => s.replace(/,/g, "");
