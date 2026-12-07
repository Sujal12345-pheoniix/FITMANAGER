import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { ApiError, errorMessage } from './api';

/**
 * Maps API field errors onto react-hook-form fields. Returns a message for a form-level
 * banner when the error is not tied to a field.
 */
export function applyApiError<T extends FieldValues>(err: unknown, setError: UseFormSetError<T>): string | null {
  if (err instanceof ApiError && err.fields) {
    let mapped = false;
    for (const [field, messages] of Object.entries(err.fields)) {
      if (field && field !== '_' && messages[0]) {
        setError(field as Path<T>, { type: 'server', message: messages[0] });
        mapped = true;
      }
    }
    if (mapped) return err.code === 'VALIDATION_ERROR' ? null : err.message;
  }
  return errorMessage(err);
}
