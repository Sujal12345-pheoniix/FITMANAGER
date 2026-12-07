'use client';

import type { CalendarDate } from '@fitmanager/shared';
import { Input, Select } from '@/components/ui/form';
import { presetRange, RANGE_PRESETS, type RangePreset } from '@/lib/date-ranges';

export interface RangeValue {
  preset: RangePreset;
  from: CalendarDate;
  to: CalendarDate;
}

export function initialRange(preset: Exclude<RangePreset, 'custom'>, today: CalendarDate): RangeValue {
  return { preset, ...presetRange(preset, today) };
}

/** Preset selector plus from/to inputs for a custom range. */
export function RangePicker({ value, onChange, today }: { value: RangeValue; onChange: (v: RangeValue) => void; today: CalendarDate }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        aria-label="Date range"
        className="w-auto"
        value={value.preset}
        onChange={(e) => {
          const preset = e.target.value as RangePreset;
          onChange(preset === 'custom' ? { ...value, preset } : { preset, ...presetRange(preset, today) });
        }}
      >
        {RANGE_PRESETS.map((p) => (
          <option key={p.value} value={p.value}>
            {p.label}
          </option>
        ))}
      </Select>
      {value.preset === 'custom' && (
        <>
          <Input
            aria-label="From"
            type="date"
            className="w-auto"
            max={value.to}
            value={value.from}
            onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value as CalendarDate })}
          />
          <span className="text-sm text-ink-muted">to</span>
          <Input
            aria-label="To"
            type="date"
            className="w-auto"
            min={value.from}
            max={today}
            value={value.to}
            onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value as CalendarDate })}
          />
        </>
      )}
    </div>
  );
}
