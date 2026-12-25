import { MinusIcon, PlusIcon } from "./icons.tsx";

interface StepperProps {
  label: string;
  /** For screen readers, when the visible label is too short to stand alone. */
  name?: string;
  value: number;
  min: number;
  max: number;
  /** How much one press changes. */
  step?: number;
  onChange: (value: number) => void;
  /** Turns the number into words, e.g. `None` for capo 0. */
  format?: (value: number) => string;
  disabled?: boolean;
  testId: string;
}

/** Two buttons big enough to hit without looking. */
export function Stepper(props: StepperProps) {
  const {
    label,
    name = label,
    value,
    min,
    max,
    step = 1,
    onChange,
    format = String,
    disabled,
    testId,
  } = props;
  return (
    <div className="stepper" role="group" aria-label={name} data-testid={testId}>
      <span className="stepper-label" aria-hidden="true">
        {label}
      </span>
      <span className="stepper-control">
        <button
          type="button"
          aria-label={`${name}: less`}
          disabled={disabled || value <= min}
          onClick={() => onChange(Math.max(min, value - step))}
          data-testid={`${testId}-less`}
        >
          <MinusIcon size={18} />
        </button>
        <output aria-live="polite" data-testid={`${testId}-value`}>
          {format(value)}
        </output>
        <button
          type="button"
          aria-label={`${name}: more`}
          disabled={disabled || value >= max}
          onClick={() => onChange(Math.min(max, value + step))}
          data-testid={`${testId}-more`}
        >
          <PlusIcon size={18} />
        </button>
      </span>
    </div>
  );
}
