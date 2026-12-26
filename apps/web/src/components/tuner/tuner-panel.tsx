import type { Tuning } from "@fretsight/schema";
import { noteName, TUNING_PRESETS } from "@fretsight/score";
import { type CSSProperties, useEffect, useState } from "react";
import type { MicProblem } from "../../lib/record/microphone.ts";
import { sameTuning } from "../../lib/tuning.ts";
import { IN_TUNE_CENTS, type Reading } from "../../lib/tuner/tuner.ts";
import { useTuner } from "../../lib/tuner/use-tuner.ts";
import { CheckIcon } from "../ui/icons.tsx";
import { Problem } from "../ui/screens.tsx";

const PROBLEMS: Record<MicProblem, string> = {
  insecure:
    "Browsers only allow the microphone on https pages or on localhost. Open Plucksight that way to tune.",
  unsupported: "This browser cannot use the microphone.",
  denied:
    "The microphone is blocked for this page. Allow it in the browser's site settings, then reload.",
  missing: "No microphone was found. Plug one in, then reload.",
  failed: "The microphone could not be opened. Reload to try again.",
};

/** The needle stops here, half a semitone away. */
const WIDEST_CENTS = 50;

export function TunerPanel({
  tuning,
  onTuning,
}: {
  tuning: Tuning;
  onTuning: (t: Tuning) => void;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const [done, setDone] = useState<ReadonlySet<number>>(new Set());
  const state = useTuner(tuning.strings, picked);
  const reading = state.status === "listening" ? state.reading : null;
  const tunedString = reading?.tuned ? reading.string : null;

  useEffect(() => {
    if (tunedString !== null) setDone((before) => new Set(before).add(tunedString));
  }, [tunedString]);

  if (state.status === "problem") return <Problem>{PROBLEMS[state.problem]}</Problem>;
  const presets = TUNING_PRESETS.some((preset) => sameTuning(preset, tuning))
    ? TUNING_PRESETS
    : [tuning, ...TUNING_PRESETS];
  const shown = reading?.string ?? picked;
  return (
    <div className="tuner" data-testid="tuner">
      <label className="field">
        <span>Tuning</span>
        <select
          className="input"
          value={presets.findIndex((preset) => sameTuning(preset, tuning))}
          onChange={(event) => {
            const chosen = presets[Number(event.target.value)];
            if (!chosen) return;
            setPicked(null);
            setDone(new Set());
            onTuning(chosen);
          }}
          data-testid="tuner-tuning"
        >
          {presets.map((preset, i) => (
            <option key={preset.id} value={i}>
              {preset.name}
            </option>
          ))}
        </select>
      </label>

      <div className="tuner-reading" data-tuned={reading?.tuned || undefined}>
        <p className="tuner-note" data-testid="tuner-note">
          {shown === null ? "–" : noteName(tuning.strings[shown] ?? 0)}
        </p>
        <Meter cents={reading?.cents ?? null} />
        <p className="tuner-advice" role="status" data-testid="tuner-advice">
          {state.status === "asking" ? "Allow the microphone to start." : adviceFor(reading)}
        </p>
      </div>

      <div className="tuner-strings" role="group" aria-label="String to tune">
        {tuning.strings
          .map((midi, string) => (
            <button
              key={string}
              type="button"
              className="btn"
              aria-pressed={picked === string}
              data-heard={reading?.string === string || undefined}
              onClick={() => setPicked(picked === string ? null : string)}
              data-testid="tuner-string"
            >
              <span className="tuner-string-note">{noteName(midi)}</span>
              {done.has(string) ? (
                <>
                  <CheckIcon size={18} />
                  <span className="sr-only">tuned</span>
                </>
              ) : null}
            </button>
          ))
          .reverse()}
      </div>
      <p className="text-sm text-soft">
        {picked === null
          ? "Pluck one string at a time. The tuner finds out which one it is. If a string is far off, press its button first."
          : "Listening for this string only. Press it again to go back to finding the string by itself."}
      </p>
    </div>
  );
}

function adviceFor(reading: Reading | null): string {
  if (!reading) return "Pluck a string.";
  if (Math.abs(reading.cents) <= IN_TUNE_CENTS) return reading.tuned ? "In tune" : "Almost there";
  return reading.cents < 0 ? "Too low. Tighten the string." : "Too high. Loosen the string.";
}

function Meter({ cents }: { cents: number | null }) {
  const at = Math.min(WIDEST_CENTS, Math.max(-WIDEST_CENTS, cents ?? 0));
  const whole = Math.round(cents ?? 0);
  return (
    <div
      className="tuner-meter"
      data-idle={cents === null || undefined}
      style={{ "--at": `${50 + (at / WIDEST_CENTS) * 50}%` } as CSSProperties}
    >
      <span className="tuner-needle" />
      <span className="tuner-cents" data-testid="tuner-cents">
        {cents === null ? "" : `${whole > 0 ? "+" : ""}${whole} cents`}
      </span>
    </div>
  );
}
