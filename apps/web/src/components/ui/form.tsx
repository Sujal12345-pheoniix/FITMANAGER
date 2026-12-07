import {
  forwardRef,
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { cn } from '@/lib/utils';

const control =
  'block w-full rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink shadow-sm placeholder:text-ink-faint transition-colors focus:border-brand-600 focus:outline-none focus:ring-3 focus:ring-brand-600/15 disabled:bg-subtle disabled:text-ink-muted aria-invalid:border-danger-600 aria-invalid:focus:ring-danger-600/15';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => <input ref={ref} className={cn(control, 'h-10', className)} {...props} />,
);
Input.displayName = 'Input';

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...props }, ref) => (
    <select ref={ref} className={cn(control, 'h-10 pr-8', className)} {...props}>
      {children}
    </select>
  ),
);
Select.displayName = 'Select';

interface FieldProps {
  label: string;
  error?: string;
  hint?: ReactNode;
  required?: boolean;
  className?: string;
  /** Render prop receives the id and aria props to spread on the control. */
  children: (props: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode;
}

/** Label + control + hint/error, wired for screen readers. */
export function Field({ label, error, hint, required, className, children }: FieldProps) {
  const id = useId();
  const descId = `${id}-desc`;
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
        {required && (
          <span className="text-danger-600" aria-hidden>
            {' '}
            *
          </span>
        )}
      </label>
      {children({
        id,
        ...(error ? { 'aria-invalid': true as const } : {}),
        ...(error || hint ? { 'aria-describedby': descId } : {}),
      })}
      {error ? (
        <p id={descId} className="text-[13px] text-danger-700" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={descId} className="text-[13px] text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function FormError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" className="rounded-lg border border-danger-600/25 bg-danger-50 px-3 py-2.5 text-sm text-danger-700">
      {message}
    </div>
  );
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => <textarea ref={ref} className={cn(control, 'min-h-28 py-2 leading-relaxed', className)} {...props} />,
);
Textarea.displayName = 'Textarea';

/** A labelled checkbox with an optional hint underneath. */
export const Checkbox = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: ReactNode; hint?: ReactNode }
>(({ label, hint, className, ...props }, ref) => (
  <label className={cn('flex cursor-pointer items-start gap-2.5 text-sm', props.disabled && 'cursor-not-allowed opacity-60', className)}>
    <input ref={ref} type="checkbox" className="mt-0.5 size-4 shrink-0 rounded border-line-strong accent-brand-600" {...props} />
    <span>
      <span className="font-medium text-ink">{label}</span>
      {hint && <span className="block text-[13px] text-ink-muted">{hint}</span>}
    </span>
  </label>
));
Checkbox.displayName = 'Checkbox';
