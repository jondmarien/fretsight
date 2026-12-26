import type { ArrangementId } from "@fretsight/schema";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { BackIcon, CloseIcon } from "../components/ui/icons.tsx";
import { useWorkspace } from "../components/workspace/context.ts";
import { useStore } from "../lib/use-store.ts";
import { DEMO_SONG_ID } from "./song-id.ts";
import "./demo-tour.css";

const steps = [
  { tip: "Follow the orange chord as the verse plays.", action: "Play verse" },
  { tip: "Listen for the picking without the band.", action: "Solo guitar" },
  { tip: "Repeat G to D at three-quarter speed.", action: "Slow loop" },
  { tip: "Try the strumming tab over the backing track.", action: "Play along" },
  { tip: "Keep practising, or go back to the full mix.", action: "Reset & finish" },
];

type Props = { onArrangement: (id: ArrangementId) => void };

export default function DemoTour(props: Props) {
  const active = useLocation({ select: (location) => location.hash === "tour" });
  return active ? <Guide {...props} /> : null;
}

function Guide({ onArrangement }: Props) {
  const { player, timeline } = useWorkspace();
  const [index, setIndex] = useState(0);
  const navigate = useNavigate();
  const busy = useStore(player.state, (s) => s.switchingTo !== null);
  const step = steps[index]!;
  function exit() {
    void navigate({
      to: "/songs/$songId",
      params: { songId: DEMO_SONG_ID },
      hash: "",
      replace: true,
    });
  }
  // Each stop sets a complete practice setup so Back also works after manual changes.
  function visit(next: number) {
    // Keep the focused button in the tab order while the next track loads.
    if (busy) return;
    const finish = next === steps.length;
    const stage = finish ? 0 : next;
    const loop = stage >= 3;
    player.setLoop(loop ? { startBar: 1, endBar: 3 } : null);
    player.setRate(loop ? 0.75 : 1);
    onArrangement(stage === 4 ? "simple-strumming" : "original");
    if (stage === 0) player.pause();
    player.seek(timeline.bars[1]!.startMs);
    void player.setSource(stage === 4 ? "guitarless" : stage >= 2 ? "guitar" : "original");
    if (stage !== 0) void player.play();
    if (finish) exit();
    else setIndex(stage);
  }
  return (
    <section aria-label="Guided tour" className="demo-guide" data-testid="demo-guide">
      <p aria-live="polite" aria-atomic="true">
        <strong>
          Tour {index + 1}/{steps.length}
        </strong>{" "}
        {step.tip}
      </p>
      <div>
        <button
          type="button"
          aria-label="Previous step"
          disabled={!index}
          aria-disabled={busy || !index}
          onClick={() => visit(index - 1)}
        >
          <BackIcon size={19} />
        </button>
        <button
          type="button"
          className="guide-action"
          aria-disabled={busy}
          onClick={() => visit(index + 1)}
          data-testid="tour-action"
        >
          {step.action}
        </button>
        <button
          type="button"
          aria-label="Exit tour"
          title="Exit tour and keep these settings"
          onClick={exit}
        >
          <CloseIcon size={19} />
        </button>
      </div>
    </section>
  );
}
