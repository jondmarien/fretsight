import { Link } from "@tanstack/react-router";
import { REPOSITORY } from "../lib/demo.ts";
import { useTitle } from "../lib/use-title.ts";
import { DEMO_SONG_ID } from "./song-id.ts";

const TRY = [
  "Play the tab in time with the recording, slow it down, loop a few bars.",
  "Take the guitar or the voice out and play along.",
  "Change a chord or a note, or pick another shape for a chord that is too hard.",
  "Print the tab, or save it as a Guitar Pro file.",
  "Tune your guitar. What the microphone hears stays in your browser.",
];

const OWN_COPY = [
  "Your own songs, from a file, a link or the microphone.",
  "Another tuning or capo, with the whole tab fingered again.",
  "Plucky, the coach that rewrites the bars you name. It needs an AI key of your own.",
];

/** The front page of the demo, in place of the list of songs. */
export function DemoHome() {
  useTitle("Hear a song. See how to play it.");
  return (
    <main className="mx-auto grid w-full max-w-3xl content-start gap-8 px-4 pt-8 pb-16 sm:px-6 sm:pt-14">
      <div className="grid gap-4">
        <h1 className="text-4xl">Hear a song. See how to play it.</h1>
        <p className="max-w-[58ch] text-lg text-soft">
          Plucksight turns a recording into chords and a guitar tab, and plays along with you. This
          demo has one song, which we wrote for it.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            to="/songs/$songId"
            params={{ songId: DEMO_SONG_ID }}
            className="btn btn-main min-h-12"
            data-testid="open-demo-song"
          >
            Open the demo song
          </Link>
          <a className="btn min-h-12" href={REPOSITORY} data-testid="get-plucksight">
            Get Plucksight
          </a>
        </div>
        <p className="text-soft">Free to self-host, source on GitHub.</p>
      </div>
      <Points title="Try here" points={TRY} />
      <Points title="Only in your own copy" points={OWN_COPY} />
    </main>
  );
}

function Points({ title, points }: { title: string; points: string[] }) {
  return (
    <section className="grid gap-3">
      <h2 className="text-xl font-bold">{title}</h2>
      <ul className="grid max-w-[62ch] list-disc gap-1.5 pl-5">
        {points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
    </section>
  );
}
