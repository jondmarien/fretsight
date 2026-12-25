import type { PracticeSession } from "../../lib/practice/session.ts";
import { placeText } from "../../lib/practice/place.ts";
import { useStore } from "../../lib/use-store.ts";
import { CloseIcon } from "../ui/icons.tsx";
import { useWorkspace } from "../workspace/context.ts";

/** Says why the song does not begin at the beginning. Gone as soon as somebody plays. */
export function ResumeNotice({ session }: { session: PracticeSession }) {
  const { timeline } = useWorkspace();
  const place = useStore(session.resumed, (state) => state.place);
  if (!place) return null;
  return (
    <div className="notice resume-notice" role="status" data-testid="resume-notice">
      <p className="min-w-0 flex-1 basis-56">
        You are back at {placeText(place, timeline.bars)}, where you stopped.
      </p>
      <button
        type="button"
        className="btn"
        onClick={() => session.startOver()}
        data-testid="start-over"
      >
        Start over
      </button>
      <button
        type="button"
        className="btn btn-quiet btn-square"
        aria-label="Close"
        onClick={() => session.dismiss()}
      >
        <CloseIcon />
      </button>
    </div>
  );
}
