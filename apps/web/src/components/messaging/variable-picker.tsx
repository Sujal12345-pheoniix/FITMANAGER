'use client';

import { TEMPLATE_VARIABLES, type TemplateVariable } from '@fitmanager/shared';

/** Buttons that insert a {{placeholder}} into the message text. */
export function VariablePicker({ variables, onPick }: { variables: TemplateVariable[]; onPick: (v: TemplateVariable) => void }) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-ink-muted">Insert a value</p>
      <div className="flex flex-wrap gap-1.5">
        {variables.map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => onPick(v)}
            title={`{{${v}}}, e.g. ${TEMPLATE_VARIABLES[v].sample}`}
            className="rounded-md border border-line-strong bg-surface px-2 py-1 text-xs text-ink hover:border-brand-600 hover:text-brand-700"
          >
            {TEMPLATE_VARIABLES[v].label}
          </button>
        ))}
      </div>
    </div>
  );
}
