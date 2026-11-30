import type { InputHTMLAttributes } from 'react';

export type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  /** Marks the control invalid for assistive technology and styling. */
  invalid?: boolean;
};

export function Input({ invalid = false, type = 'text', className = '', ...props }: InputProps) {
  return (
    <input
      type={type}
      aria-invalid={invalid || undefined}
      className={`w-full rounded-md border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-600 disabled:cursor-not-allowed disabled:bg-slate-100 ${
        invalid ? 'border-red-600' : 'border-slate-300'
      } ${className}`}
      {...props}
    />
  );
}
