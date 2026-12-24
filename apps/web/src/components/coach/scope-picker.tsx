import type { CoachScope } from "../../lib/coach/scope.ts";

interface ScopePickerProps {
  scope: CoachScope;
  choices: CoachScope[];
  onChange: (scope: CoachScope) => void;
}

/** Which bars the next question is about. */
export function ScopePicker({ scope, choices, onChange }: ScopePickerProps) {
  return (
    <label className="coach-scope">
      <span>About</span>
      <select
        className="input"
        value={scope.id}
        onChange={(event) => {
          const picked = choices.find((choice) => choice.id === event.target.value);
          if (picked) onChange(picked);
        }}
        data-testid="coach-scope"
      >
        {choices.map((choice) => (
          <option key={choice.id} value={choice.id}>
            {choice.label}
          </option>
        ))}
      </select>
    </label>
  );
}
