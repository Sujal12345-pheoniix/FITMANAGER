'use client';

/**
 * Dashboard charts (dataviz method): one series per chart in the brand emerald (#059669,
 * validated: lightness band, chroma, ≥3:1 on white). Thin columns (≤24px) with 4px rounded
 * data-ends, hairline solid gridlines, selective labels (latest value only), a hover/focus
 * tooltip on every column, and a visually-hidden table with every value.
 */
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

const SERIES = '#059669';
const SERIES_HOVER = '#10b981';
const GRID = '#e3e6ea';
const TEXT_MUTED = '#59626d';

export interface ColumnDatum {
  key: string;
  label: string;
  value: number;
  /** Formatted value for labels, tooltip and table. */
  display: string;
}

function compact(n: number): string {
  if (Math.abs(n) >= 10_000) {
    return new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  }
  return new Intl.NumberFormat('en-IN').format(n);
}

function ChartTooltip({ active, payload }: { active?: boolean; payload?: { payload: ColumnDatum }[] }) {
  const d = payload?.[0]?.payload;
  if (!active || !d) return null;
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2 shadow-[var(--shadow-pop)]">
      <p className="text-sm font-semibold text-ink tabular-nums">{d.display}</p>
      <p className="text-xs text-ink-muted">{d.label}</p>
    </div>
  );
}

export function ColumnChart({
  data,
  title,
  valueHeader,
  height = 220,
  tickInterval = 0,
  periodHeader = 'Period',
  labelAt = 'last',
}: {
  data: ColumnDatum[];
  /** Accessible name; the card title says the same visually. */
  title: string;
  valueHeader: string;
  height?: number;
  /** Axis labels to skip between shown ones (0 = label every column). */
  tickInterval?: number;
  periodHeader?: string;
  /** Which single column carries its value: the latest one, or the peak. */
  labelAt?: 'last' | 'max';
}) {
  const maxValue = Math.max(...data.map((d) => d.value));
  const lastIndex = labelAt === 'last' ? data.length - 1 : data.findIndex((d) => d.value === maxValue && d.value > 0);
  const allZero = data.every((d) => d.value === 0);
  return (
    <figure className="m-0">
      <div role="img" aria-label={`${title}: ${data.map((d) => `${d.label} ${d.display}`).join(', ')}`} style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 22, right: 8, bottom: 0, left: 0 }} barCategoryGap="30%">
            <CartesianGrid vertical={false} stroke={GRID} strokeWidth={1} />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={{ stroke: GRID }}
              tick={{ fill: TEXT_MUTED, fontSize: 12 }}
              interval={tickInterval}
            />
            <YAxis
              width={48}
              tickLine={false}
              axisLine={false}
              tick={{ fill: TEXT_MUTED, fontSize: 12 }}
              tickFormatter={compact}
              allowDecimals={false}
              domain={allZero ? [0, 1] : [0, 'auto']}
            />
            <Tooltip content={<ChartTooltip />} cursor={{ fill: '#f0f2f5' }} isAnimationActive={false} />
            <Bar
              dataKey="value"
              fill={SERIES}
              maxBarSize={24}
              radius={[4, 4, 0, 0]}
              activeBar={{ fill: SERIES_HOVER }}
              isAnimationActive={false}
            >
              {/* Selective label: only the latest (or the peak) column carries its value. */}
              <LabelList
                dataKey="display"
                position="top"
                content={({ x, y, width, value, index }) =>
                  index === lastIndex && typeof x === 'number' && typeof y === 'number' && typeof width === 'number' ? (
                    <text x={x + width / 2} y={y - 6} textAnchor="middle" fontSize={12} fontWeight={600} fill="#161a1f">
                      {String(value)}
                    </text>
                  ) : null
                }
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">{periodHeader}</th>
            <th scope="col">{valueHeader}</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.key}>
              <td>{d.label}</td>
              <td>{d.display}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** Ranked horizontal bars (parts of a whole with few categories); value printed at each tip. */
export function RankedBars({ data, title, unit }: { data: { label: string; value: number }[]; title: string; unit: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const total = data.reduce((a, d) => a + d.value, 0);
  return (
    <ul className="space-y-3" aria-label={title}>
      {data.map((d) => {
        const share = total ? Math.round((d.value / total) * 100) : 0;
        return (
          <li key={d.label} className="group" title={`${d.label}: ${d.value} ${unit} (${share}%)`}>
            <div className="mb-1 flex justify-between gap-3 text-sm">
              <span className="truncate text-ink">{d.label}</span>
              <span className="shrink-0 text-ink-muted tabular-nums">
                <span className="font-medium text-ink">{d.value}</span> · {share}%
              </span>
            </div>
            <div className="h-2 rounded-full bg-subtle">
              <div
                className="h-2 rounded-full bg-brand-600 transition-colors group-hover:bg-brand-500"
                style={{ width: `${(d.value / max) * 100}%` }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
