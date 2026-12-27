"use client";

/**
 * Dashboard charts (Recharts). Colours validated with the dataviz palette checker
 * (CVD-safe, ≥3:1 on white): series 1 brand pink, 2 blue, 3 violet. One y-axis per
 * chart, thin bars with 2px gaps, recessive grid, tooltip on hover, legend for ≥2
 * series, and a "show as table" view under every chart.
 */
import { Bar, BarChart, CartesianGrid, Legend, Line, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export const SERIES = { pink: "#f5016c", blue: "#257de0", violet: "#6a4ce2" };
const GRID = "#e4e7ec";
const AXIS = "#5b6472";

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
export function compactINR(v: number) {
  const a = Math.abs(v);
  const s = v < 0 ? "−" : "";
  const n = (x: number) => String(Number(x.toFixed(1)));
  if (a >= 1e7) return `${s}₹${n(a / 1e7)}Cr`;
  if (a >= 5e4) return `${s}₹${n(a / 1e5)}L`;
  if (a >= 1e3) return `${s}₹${n(a / 1e3)}K`;
  return `${s}₹${Math.round(a)}`;
}

function ChartTooltip({ active, payload, label }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-medium text-ink">{label}</p>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-2 text-ink">
          <span className="inline-block h-2 w-2 rounded-sm" style={{ background: p.color }} />
          <span className="text-ink-muted">{p.name}</span>
          <span className="ml-auto font-medium tabular-nums">{inr.format(p.value)}</span>
        </p>
      ))}
    </div>
  );
}

function TableView<T extends Record<string, string | number>>({ rows, cols }: { rows: T[]; cols: { key: keyof T; label: string; money?: boolean }[] }) {
  return (
    <details className="mt-2 text-xs">
      <summary className="cursor-pointer text-ink-muted">Show as table</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full">
          <thead><tr>{cols.map((c) => <th key={String(c.key)} className={`py-1 font-medium text-ink-muted ${c.money ? "text-right" : "text-left"}`}>{c.label}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-line">
                {cols.map((c) => <td key={String(c.key)} className={`py-1 ${c.money ? "text-right tabular-nums" : ""}`}>{c.money ? inr.format(Number(r[c.key])) : String(r[c.key])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

const axisProps = { tick: { fill: AXIS, fontSize: 11 }, axisLine: false, tickLine: false } as const;

export function RevenueCashChart({ data }: { data: { label: string; earned: number; received: number; outstanding: number }[] }) {
  return (
    <div>
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2} barCategoryGap="28%">
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="label" {...axisProps} />
            <YAxis {...axisProps} tickFormatter={compactINR} width={56} />
            <Tooltip content={<ChartTooltip />} cursor={{ fill: "#f7f8fa" }} />
            <Legend itemSorter={null} iconType="square" iconSize={8} wrapperStyle={{ fontSize: 12, color: AXIS }} />
            <Bar dataKey="earned" name="Revenue earned" fill={SERIES.pink} radius={[4, 4, 0, 0]} maxBarSize={22} />
            <Bar dataKey="received" name="Cash received" fill={SERIES.blue} radius={[4, 4, 0, 0]} maxBarSize={22} />
            <Line dataKey="outstanding" name="Clients owe (month end)" stroke={SERIES.violet} strokeWidth={2} dot={{ r: 3, strokeWidth: 2, fill: "#fff" }} type="monotone" />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <TableView rows={data} cols={[{ key: "label", label: "Month" }, { key: "earned", label: "Earned", money: true }, { key: "received", label: "Received", money: true }, { key: "outstanding", label: "Owed", money: true }]} />
    </div>
  );
}

export function CashFlowChart({ data }: { data: { label: string; cashIn: number; cashOut: number }[] }) {
  return (
    <div>
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2} barCategoryGap="28%">
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="label" {...axisProps} />
            <YAxis {...axisProps} tickFormatter={compactINR} width={56} />
            <Tooltip content={<ChartTooltip />} cursor={{ fill: "#f7f8fa" }} />
            <Legend itemSorter={null} iconType="square" iconSize={8} wrapperStyle={{ fontSize: 12, color: AXIS }} />
            <Bar dataKey="cashIn" name="Money in" fill={SERIES.blue} radius={[4, 4, 0, 0]} maxBarSize={22} />
            <Bar dataKey="cashOut" name="Money out" fill={SERIES.violet} radius={[4, 4, 0, 0]} maxBarSize={22} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <TableView rows={data} cols={[{ key: "label", label: "Month" }, { key: "cashIn", label: "In", money: true }, { key: "cashOut", label: "Out", money: true }]} />
    </div>
  );
}

export function ProfitChart({ data }: { data: { name: string; earned: number; costs: number; profit: number }[] }) {
  const h = Math.max(160, data.length * 56 + 40);
  return (
    <div>
      <div style={{ height: h }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 4, right: 12, left: 0, bottom: 0 }} barGap={2} barCategoryGap="22%">
            <CartesianGrid horizontal={false} stroke={GRID} />
            <XAxis type="number" {...axisProps} tickFormatter={compactINR} />
            <YAxis type="category" dataKey="name" {...axisProps} width={130} />
            <Tooltip content={<ChartTooltip />} cursor={{ fill: "#f7f8fa" }} />
            <Legend itemSorter={null} iconType="square" iconSize={8} wrapperStyle={{ fontSize: 12, color: AXIS }} />
            <Bar dataKey="earned" name="Earned" fill={SERIES.pink} radius={[0, 4, 4, 0]} maxBarSize={14} />
            <Bar dataKey="costs" name="Costs incl. overhead" fill={SERIES.blue} radius={[0, 4, 4, 0]} maxBarSize={14} />
            <Bar dataKey="profit" name="Net profit" fill={SERIES.violet} radius={[0, 4, 4, 0]} maxBarSize={14} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <TableView rows={data} cols={[{ key: "name", label: "Project" }, { key: "earned", label: "Earned", money: true }, { key: "costs", label: "Costs", money: true }, { key: "profit", label: "Profit", money: true }]} />
    </div>
  );
}

export function ExpenseChart({ data }: { data: { category: string; amount: number }[] }) {
  const h = Math.max(120, data.length * 32 + 20);
  return (
    <div>
      <div style={{ height: h }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 4, right: 12, left: 0, bottom: 0 }} barCategoryGap="25%">
            <CartesianGrid horizontal={false} stroke={GRID} />
            <XAxis type="number" {...axisProps} tickFormatter={compactINR} />
            <YAxis type="category" dataKey="category" {...axisProps} width={150} />
            <Tooltip content={<ChartTooltip />} cursor={{ fill: "#f7f8fa" }} />
            <Bar dataKey="amount" name="Spent (before GST)" fill={SERIES.pink} radius={[0, 4, 4, 0]} maxBarSize={16} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <TableView rows={data} cols={[{ key: "category", label: "Category" }, { key: "amount", label: "Amount", money: true }]} />
    </div>
  );
}
