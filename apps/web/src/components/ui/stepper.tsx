import { useId } from "react";
import { MinusIcon, PlusIcon } from "./icons.tsx";

interface StepperProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  /** Turns the number into words, e.g. `None` for capo 0. */
  format?: (value: number) => string;
  disabled?: boolean;
  testId: string;
}

/** Two buttons big enough to hit without looking. */
export function Stepper(props: StepperProps) {
  const { label, value, min, max, onChange, format = String, disabled, testId } = props;
  const id = useId();
  return (
    <div className="stepper" role="group" aria-labelledby={id} data-testid={testId}>
      <span id={id} className="stepper-label">
        {label}
      </span>
      <span className="stepper-control">
        <button
          type="button"
          aria-label={`${label}: less`}
          disabled={disabled || value <= min}
          onClick={() => onChange(value - 1)}
          data-testid={`${testId}-less`}
        >
          <MinusIcon size={18} />
        </button>
        <output aria-live="polite" data-testid={`${testId}-value`}>
          {format(value)}
        </output>
        <button
          type="button"
          aria-label={`${label}: more`}
          disabled={disabled || value >= max}
          onClick={() => onChange(value + 1)}
          data-testid={`${testId}-more`}
        >
          <PlusIcon size={18} />
        </button>
      </span>
    </div>
  );
}
