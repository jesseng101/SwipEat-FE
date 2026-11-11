import type { CriteriaInput, OptionDto } from '../api/types';

interface Props<T extends string | number> {
  field: keyof CriteriaInput;
  title: string;
  hint: string;
  options: OptionDto<T>[];
  selected: readonly T[];
  multiple?: boolean;
  required?: boolean;
  disabled: boolean;
  error?: string;
  onSelect: (value: T) => void;
}

/** Native radios/checkboxes keep keyboard and screen-reader behavior without extra libraries. */
export function CriteriaChoiceGroup<T extends string | number>({
  field,
  title,
  hint,
  options,
  selected,
  multiple = false,
  required = false,
  disabled,
  error,
  onSelect,
}: Props<T>) {
  return (
    <fieldset
      disabled={disabled}
      aria-describedby={`${field}-hint${error ? ` ${field}-error` : ''}`}
      aria-invalid={Boolean(error)}
      className="min-w-0 space-y-3 rounded-2xl border border-line p-4"
      data-testid={`criteria-${field}`}
    >
      <legend className="px-1 text-base font-bold">
        {title}{' '}
        <span className="text-xs font-normal text-muted">{required ? 'Required' : 'Optional'}</span>
      </legend>
      <p id={`${field}-hint`} className="text-sm text-muted">
        {hint}
      </p>
      <div className="grid min-w-0 grid-cols-2 gap-2">
        {options.map(({ value, label }) => (
          <label key={value} className="relative flex min-w-0 cursor-pointer">
            <input
              type={multiple ? 'checkbox' : 'radio'}
              name={field}
              value={value}
              checked={selected.includes(value)}
              onChange={() => onSelect(value)}
              aria-describedby={error ? `${field}-error` : undefined}
              aria-invalid={Boolean(error)}
              className="peer sr-only"
            />
            <span className="flex min-h-12 w-full items-center gap-2 rounded-xl border border-line bg-field px-3 py-2 text-sm font-medium break-words peer-checked:border-brand-700 peer-checked:bg-brand-100 peer-checked:text-brand-800 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-800 peer-disabled:cursor-not-allowed peer-disabled:opacity-60">
              <span aria-hidden="true" className="shrink-0">
                {selected.includes(value) ? '✓' : '○'}
              </span>
              <span className="min-w-0">{label}</span>
            </span>
          </label>
        ))}
      </div>
      {error && (
        <p id={`${field}-error`} role="alert" className="text-sm text-danger-600">
          {error}
        </p>
      )}
    </fieldset>
  );
}
