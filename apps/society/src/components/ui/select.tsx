import type { SelectHTMLAttributes } from 'react';

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  invalid?: boolean;
};

/** Native select: keyboard, touch and screen-reader behaviour without extra JS. */
export function Select({ invalid = false, className = '', ...props }: SelectProps) {
  return (
    <select
      aria-invalid={invalid || undefined}
      className={`w-full rounded-md border bg-white px-3 py-2 text-sm text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-100 ${
        invalid ? 'border-red-600' : 'border-slate-300'
      } ${className}`}
      {...props}
    />
  );
}
