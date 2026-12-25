import { useEffect, useState } from "react";
import { levelOf } from "../record/level.ts";
import { type MicProblem, openMicrophone, problemFrom } from "../record/microphone.ts";
import { pitchOf } from "./pitch.ts";
import { type Reading, Tuner } from "./tuner.ts";

const EVERY_MS = 50;
/** At least seven waves of the lowest string, for a pitch that does not wobble. */
const SAMPLES = 4096;
/** Quieter than this it is the room, not a string. */
const QUIETEST = 0.15;
/** The last reading stays for a moment, because looking from the peg to the screen takes time. */
const LINGER_MS = 2000;

export type TunerState =
  | { status: "asking" }
  | { status: "listening"; reading: Reading | null }
  | { status: "problem"; problem: MicProblem };

/** Listens for as long as the component that uses it is on the page. */
export function useTuner(strings: readonly number[], picked: number | null): TunerState {
  const [mic, setMic] = useState<MediaStream | MicProblem | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let gone = false;
    const stop = (): void => {
      for (const track of stream?.getTracks() ?? []) track.stop();
    };
    openMicrophone().then(
      (opened) => {
        stream = opened;
        if (gone) stop();
        else setMic(opened);
      },
      (error: unknown) => {
        if (!gone) setMic(problemFrom(error));
      },
    );
    return () => {
      gone = true;
      stop();
    };
  }, []);

  const stream = mic instanceof MediaStream ? mic : null;
  useEffect(() => {
    if (!stream) return;
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = SAMPLES;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(SAMPLES);
    const tuner = new Tuner(strings, picked);
    let heardAt = 0;
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      const hz = levelOf(samples) < QUIETEST ? null : pitchOf(samples, context.sampleRate);
      if (hz !== null) {
        heardAt = performance.now();
        setReading(tuner.hear(hz));
        return;
      }
      tuner.rest();
      if (performance.now() - heardAt > LINGER_MS) setReading(null);
    }, EVERY_MS);
    return () => {
      clearInterval(timer);
      setReading(null);
      void context.close();
    };
  }, [stream, strings, picked]);

  if (typeof mic === "string") return { status: "problem", problem: mic };
  return stream ? { status: "listening", reading } : { status: "asking" };
}
