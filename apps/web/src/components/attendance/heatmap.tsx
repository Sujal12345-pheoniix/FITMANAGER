'use client';

import { WEEKDAYS } from '@fitmanager/shared';
import { useState } from 'react';

/**
 * Weekday × hour heatmap (dataviz: sequential, one hue light→dark, zero in neutral gray so
 * "none" never reads as "a few"). Five binned steps of the brand emerald; every cell has a
 * hover/focus readout and the full grid is repeated in a visually-hidden table.
 */
const STEPS = ['#d1fae5', '#6ee7b7', '#10b981', '#047857', '#064e3b'];
const EMPTY = '#f0f2f5';

function hourLabel(h: number): string {
  const suffix = h < 12 ? 'am' : 'pm';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12} ${suffix}`;
}

export function hourRange(h: number): string {
  return `${hourLabel(h)}–${hourLabel((h + 1) % 24)}`;
}

function colorFor(value: number, max: number): string {
  if (value <= 0 || max <= 0) return EMPTY;
  const step = Math.min(STEPS.length - 1, Math.ceil((value / max) * STEPS.length) - 1);
  return STEPS[step]!;
}

export function VisitHeatmap({ heatmap, title }: { heatmap: number[][]; title: string }) {
  const max = Math.max(0, ...heatmap.flat());
  // Show the gym's open hours: from the first to the last hour with any visit (at least 6 am–10 pm).
  const used = Array.from({ length: 24 }, (_, h) => heatmap.some((row) => (row[h] ?? 0) > 0));
  const first = Math.min(6, used.indexOf(true) === -1 ? 6 : used.indexOf(true));
  const last = Math.max(21, used.lastIndexOf(true));
  const hours = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const [active, setActive] = useState<{ d: number; h: number } | null>(null);
  const activeValue = active ? (heatmap[active.d]?.[active.h] ?? 0) : null;

  return (
    <figure className="m-0">
      <p className="mb-3 min-h-5 text-sm text-ink-muted" aria-live="polite">
        {active ? (
          <>
            <span className="font-medium text-ink tabular-nums">
              {activeValue} {activeValue === 1 ? 'visit' : 'visits'}
            </span>{' '}
            on {WEEKDAYS[active.d]!.long}s, {hourRange(active.h)}
          </>
        ) : max === 0 ? (
          'No visits in this period.'
        ) : (
          'Point at a square to see the number of check-ins.'
        )}
      </p>
      <div className="overflow-x-auto pb-1" aria-hidden>
        <div className="grid min-w-[34rem] gap-[2px]" style={{ gridTemplateColumns: `2.5rem repeat(${hours.length}, minmax(1.25rem, 1fr))` }}>
          <span />
          {hours.map((h) => (
            <span key={h} className="text-center text-[11px] text-ink-muted">
              {h % 3 === 0 ? hourLabel(h).replace(' ', '') : ''}
            </span>
          ))}
          {WEEKDAYS.map((w, d) => (
            <div key={w.value} className="contents">
              <span className="pr-1 text-xs leading-5 text-ink-muted">{w.short}</span>
              {hours.map((h) => {
                const v = heatmap[d]?.[h] ?? 0;
                const isActive = active?.d === d && active.h === h;
                return (
                  <span
                    key={h}
                    className="h-5 rounded-[3px] outline-offset-1 outline-ink"
                    style={{ backgroundColor: colorFor(v, max), outline: isActive ? '2px solid' : undefined }}
                    onMouseEnter={() => setActive({ d, h })}
                    onMouseLeave={() => setActive(null)}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="mt-3 flex items-center gap-2 text-xs text-ink-muted" aria-hidden>
        <span>None</span>
        <span className="h-3 w-4 rounded-[3px]" style={{ backgroundColor: EMPTY }} />
        <span className="ml-2">Fewer</span>
        {STEPS.map((c) => (
          <span key={c} className="h-3 w-4 rounded-[3px]" style={{ backgroundColor: c }} />
        ))}
        <span>More{max > 0 ? ` (up to ${max})` : ''}</span>
      </div>
      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Hour</th>
            {WEEKDAYS.map((w) => (
              <th key={w.value} scope="col">
                {w.long}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {hours.map((h) => (
            <tr key={h}>
              <th scope="row">{hourRange(h)}</th>
              {WEEKDAYS.map((w, d) => (
                <td key={w.value}>{heatmap[d]?.[h] ?? 0}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
