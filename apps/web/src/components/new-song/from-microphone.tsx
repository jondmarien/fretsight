import { useEffect, useRef, useState } from "react";
import { formatTime } from "../../lib/format.ts";
import { hintFor, type LevelHint } from "../../lib/record/level.ts";
import { MicRecorder } from "../../lib/record/mic-recorder.ts";
import type { MicProblem } from "../../lib/record/microphone.ts";
import { useStore } from "../../lib/use-store.ts";
import { MicIcon, StopIcon } from "../ui/icons.tsx";
import { Progress } from "../ui/progress.tsx";
import { Problem } from "../ui/screens.tsx";
import type { NewSongProps } from "./from-youtube.tsx";
import { useUpload } from "./use-upload.ts";

const DEFAULT_MAX_MS = 15 * 60_000;

const PROBLEMS: Record<MicProblem, string> = {
  insecure:
    "Browsers only allow the microphone on https pages or on localhost. Open Plucksight that way, or record on your phone and add the file.",
  unsupported: "This browser cannot record. Record with another app and add the file.",
  denied:
    "The microphone is blocked for this page. Allow it in the browser's site settings and try again.",
  missing: "No microphone was found. Plug one in and try again.",
  failed: "The recording stopped unexpectedly. Try again.",
};

const HINTS: Record<LevelHint, string> = {
  quiet: "Quiet. Move closer or play louder.",
  good: "Good level.",
  loud: "Too loud. Move back a little.",
};

const STOP_EARLY_MS = 1000;

export function FromMicrophone({ config, askPromise, onCreated }: NewSongProps) {
  // The recorder stops a moment after its limit, and the server refuses anything over its own.
  const maxMs = (config?.maxDurationMs ?? DEFAULT_MAX_MS) - STOP_EARLY_MS;
  const [recorder, setRecorder] = useState<MicRecorder | null>(null);

  useEffect(() => {
    const created = new MicRecorder(maxMs);
    setRecorder(created);
    return () => created.dispose();
  }, [maxMs]);

  return (
    <section className="grid gap-3" aria-labelledby="from-mic">
      <h2 id="from-mic" className="font-semibold">
        Play it yourself
      </h2>
      {recorder ? (
        <Take recorder={recorder} config={config} askPromise={askPromise} onCreated={onCreated} />
      ) : null}
    </section>
  );
}

function Take({
  recorder,
  config,
  askPromise,
  onCreated,
}: NewSongProps & { recorder: MicRecorder }) {
  const mic = useStore(recorder.state, (state) => state.mic);
  const upload = useUpload(config, onCreated);
  const [title, setTitle] = useState("");

  if (mic.status === "recording")
    return <Recording recorder={recorder} startedAt={mic.startedAt} />;

  if (mic.status === "done")
    return (
      <div className="grid max-w-xl gap-4" data-testid="recording-preview">
        {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- it is the user's own guitar take */}
        <audio src={mic.url} controls className="w-full" />
        <div className="field">
          <label htmlFor="take-title">Name</label>
          <input
            id="take-title"
            className="input"
            value={title}
            maxLength={200}
            placeholder="Untitled recording"
            onChange={(event) => setTitle(event.target.value)}
            data-testid="recording-title"
          />
        </div>
        {upload.sending ? (
          <Progress value={upload.progress} label="Uploading the recording" />
        ) : (
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              className="btn btn-main"
              onClick={() => {
                const promise = askPromise();
                if (promise)
                  upload.send({
                    file: mic.blob,
                    title: title.trim(),
                    source: "recording",
                    promise,
                  });
              }}
              data-testid="recording-use"
            >
              Use this take
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void recorder.start()}
              data-testid="recording-retake"
            >
              Record again
            </button>
          </div>
        )}
        {upload.problem ? <Problem>{upload.problem}</Problem> : null}
      </div>
    );

  return (
    <div className="grid justify-items-start gap-3">
      <button
        type="button"
        className="btn min-h-12"
        disabled={mic.status === "asking"}
        onClick={() => void recorder.start()}
        data-testid="record-start"
      >
        <MicIcon />
        {mic.status === "asking" ? "Waiting for permission…" : "Record with the microphone"}
      </button>
      {mic.status === "problem" ? <Problem>{PROBLEMS[mic.problem]}</Problem> : null}
      <p className="text-soft">
        A quiet room and one guitar work best. You can listen before you send it.
      </p>
    </div>
  );
}

function Recording({ recorder, startedAt }: { recorder: MicRecorder; startedAt: number }) {
  const meter = useRef<HTMLSpanElement>(null);
  const [seconds, setSeconds] = useState(0);
  const [hint, setHint] = useState<LevelHint>("quiet");

  useEffect(() => {
    let frame = 0;
    let shown = 0;
    let loudest = 0;
    let hintAt = 0;
    const draw = (now: number): void => {
      const level = recorder.level;
      // Rises at once and falls slowly, like the needle on a desk.
      shown = Math.max(level, shown * 0.94);
      loudest = Math.max(loudest, level);
      if (meter.current) meter.current.style.transform = `scaleX(${shown.toFixed(3)})`;
      setSeconds(Math.floor((performance.now() - startedAt) / 1000));
      if (now - hintAt > 1200) {
        setHint(hintFor(loudest));
        loudest = 0;
        hintAt = now;
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [recorder, startedAt]);

  return (
    <div className="grid max-w-xl gap-4" data-testid="recording">
      <div className="flex items-center gap-4">
        <button
          type="button"
          className="btn btn-main min-h-14 px-6 text-lg"
          onClick={() => recorder.stop()}
          data-testid="record-stop"
        >
          <StopIcon />
          Stop
        </button>
        <span className="text-3xl font-semibold tabular-nums" role="timer">
          {formatTime(seconds * 1000)}
        </span>
      </div>
      <div className="level-meter" aria-hidden="true">
        <span ref={meter} />
      </div>
      <p className="text-soft" aria-live="polite">
        {HINTS[hint]}
      </p>
    </div>
  );
}
