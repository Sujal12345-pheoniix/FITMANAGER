import { ApiError, errorMessage } from './api';

export interface ActionErrors {
  /** API error code, e.g. POSSIBLE_DUPLICATE_SALE. */
  code?: string;
  /** Banner message for the form, if any. */
  form: string | null;
  /** Field messages keyed by field path ("amount", "sale.planId", …). */
  fields: Record<string, string>;
}

export const NO_ERRORS: ActionErrors = { form: null, fields: {} };

/** Splits an API error into a banner and per-field messages for hand-built forms. */
export function toActionErrors(err: unknown): ActionErrors {
  if (err instanceof ApiError && err.fields) {
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(err.fields)) if (v[0]) fields[k] = v[0];
    return { code: err.code, form: err.code === 'VALIDATION_ERROR' ? 'Please check the highlighted fields' : err.message, fields };
  }
  return { code: err instanceof ApiError ? err.code : undefined, form: errorMessage(err), fields: {} };
}

/** Field errors under a prefix ("sale.") with the prefix removed. */
export function nested(fields: Record<string, string>, prefix: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(fields)) if (k.startsWith(prefix)) out[k.slice(prefix.length)] = v;
  return out;
}
