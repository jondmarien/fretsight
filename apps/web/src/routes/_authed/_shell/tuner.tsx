import { customTuning, TUNING_PRESETS } from "@fretsight/score";
import type { Tuning } from "@fretsight/schema";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { TunerPanel } from "../../../components/tuner/tuner-panel.tsx";
import { useTitle } from "../../../lib/use-title.ts";

/** `notes` is the tuning of a song, string 6 first: `D2 A2 D3 G3 B3 E4`. */
export const Route = createFileRoute("/_authed/_shell/tuner")({
  component: TunerPage,
  validateSearch: ({ notes }): { notes?: string } => (typeof notes === "string" ? { notes } : {}),
});

const STANDARD = TUNING_PRESETS[0] as Tuning;

function tuningFrom(notes: string | undefined): Tuning {
  try {
    return notes ? customTuning(notes.split(" ")) : STANDARD;
  } catch {
    return STANDARD;
  }
}

function TunerPage() {
  useTitle("Tuner");
  const { notes } = Route.useSearch();
  const [tuning, setTuning] = useState(() => tuningFrom(notes));
  return (
    <main className="mx-auto w-full max-w-xl px-4 pt-6 pb-16 sm:px-6 sm:pt-10">
      <h1 className="mb-6 text-3xl">Tuner</h1>
      <TunerPanel tuning={tuning} onTuning={setTuning} />
    </main>
  );
}
