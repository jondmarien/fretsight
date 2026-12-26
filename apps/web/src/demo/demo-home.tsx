import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import song from "../../../../fixtures/demo-song.json";
import { ChordDiagram } from "../components/ui/chord-diagram.tsx";
import { PlayIcon, PauseIcon, LoopIcon, TuningIcon, CoachIcon } from "../components/ui/icons.tsx";
import { shownSymbol } from "../lib/chords.ts";
import { REPOSITORY } from "../lib/demo.ts";
import { useTitle } from "../lib/use-title.ts";
import original from "./audio/original.m4a";
import { DEMO_SONG_ID } from "./song-id.ts";
import { PorchLight } from "./porch-light.tsx";
import "./demo-home.css";

const verse = song.chords.slice(0, 4).map((chord) => ({
  label: shownSymbol(song, chord.symbol),
  shape: chord.shape,
  start: song.bars[chord.bar]!.startMs / 1000,
  end: song.bars[chord.bar]!.endMs / 1000,
}));
const start = verse[0]!.start;
const end = verse[verse.length - 1]!.end;

function SongPreview() {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(start);
  const [failed, setFailed] = useState(false);

  function listen(at: number) {
    const track = audio.current;
    if (!track) return;
    setFailed(false);
    track.currentTime = at;
    setTime(at);
    void track.play().catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === "AbortError")) setFailed(true);
    });
  }

  return (
    <section className="song-preview" aria-label="Porch Light preview">
      <audio
        ref={audio}
        src={original}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={({ currentTarget: track }) => {
          if (track.currentTime >= end) {
            track.pause();
            track.currentTime = start;
          }
          setTime(Math.max(start, track.currentTime));
        }}
      />
      <div className="preview-art">
        <PorchLight />
        <div>
          <h2>{song.title}</h2>
          <p>
            Verse · {song.tempoBpm} BPM · Capo {song.capo}
          </p>
        </div>
        <button
          type="button"
          aria-label={playing ? "Pause preview" : "Play preview"}
          onClick={() => (playing ? audio.current?.pause() : listen(time))}
        >
          {playing ? <PauseIcon size={32} /> : <PlayIcon size={32} />}
        </button>
      </div>
      <div className="preview-chords">
        {verse.map(({ label, shape, start: at, end: until }) => (
          <button
            key={at}
            type="button"
            aria-label={`Play from ${label}`}
            aria-current={time >= at && time < until ? "true" : undefined}
            onClick={() => listen(at)}
          >
            <span>{label}</span>
            <ChordDiagram shape={shape} className="preview-diagram" />
          </button>
        ))}
      </div>
      <div className="preview-time">
        <span>0:{String(Math.floor(time - start)).padStart(2, "0")}</span>
        <progress aria-label="Verse playback" max={end - start} value={time - start} />
        <span>0:10</span>
      </div>
      {failed && <p role="alert">Couldn’t play the preview. Try opening the song.</p>}
    </section>
  );
}

export function DemoHome() {
  useTitle("Hear a song. See how to play it.");
  return (
    <main className="demo-home">
      <div className="demo-hero">
        <div className="demo-copy">
          <h1>
            Hear a song.
            <br />
            <em>See how to play it.</em>
          </h1>
          <p>
            Turn a recording into chords and guitar tab. Follow along with{" "}
            <strong>Porch Light</strong>, a song we wrote for this demo.
          </p>
          <div className="demo-actions">
            <Link
              to="/songs/$songId"
              params={{ songId: DEMO_SONG_ID }}
              hash="tour"
              className="btn btn-main"
              data-testid="start-tour"
            >
              Take the tour <span aria-hidden="true">→</span>
            </Link>
            <Link
              to="/songs/$songId"
              params={{ songId: DEMO_SONG_ID }}
              className="btn"
              data-testid="open-demo-song"
            >
              Open the demo song
            </Link>
          </div>
          <p className="demo-note">One song. No accounts or uploads.</p>
        </div>
        <SongPreview />
      </div>
      <div className="demo-details">
        <section>
          <LoopIcon size={28} />
          <h2>Play at your pace</h2>
          <p>Slow down a tricky change, loop a few bars or mute the guitar and take its place.</p>
        </section>
        <section>
          <TuningIcon size={28} />
          <h2>Find a better grip</h2>
          <p>
            Try another chord shape or edit a note. Use the{" "}
            <Link to="/tuner" className="link">
              tuner
            </Link>{" "}
            to check your strings in this browser.
          </p>
        </section>
        <section>
          <CoachIcon size={28} />
          <h2>In your own copy</h2>
          <p>
            Bring your recordings, change the tuning or capo, and ask Plucky to rewrite a part with
            your own AI key.
          </p>
        </section>
      </div>
      <a href={REPOSITORY} className="demo-repo link" data-testid="get-plucksight">
        Free to self-host, source on GitHub <span aria-hidden="true">↗</span>
      </a>
    </main>
  );
}
