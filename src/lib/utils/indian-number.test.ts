import { expect, it } from "vitest";
import { formatIndian } from "@/lib/utils/indian-number";
it("indian grouping", () => {
  expect(["0","20000","200000","2000000","123","1234","1234567.5","1234567.567","00012","12.","-20000","abc12,34,5"].map((s) => formatIndian(s))).toEqual(
    ["0","20,000","2,00,000","20,00,000","123","1,234","12,34,567.5","12,34,567.56","12","12.","20,000","12,345"]);
  expect(formatIndian("-200000", true)).toBe("-2,00,000");
  expect(formatIndian("1000000000")).toBe("1,00,00,00,000");
});
