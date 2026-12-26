import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { astraQuery } from "../../lib/api/queries.ts";

/** Says that new recordings leave this server, to everyone whose songs Wren checks. */
export function RecordingNotice() {
  const { data: status } = useQuery(astraQuery);
  if (!status?.sendsAudio || status.source === "none") return null;
  return (
    <p className="max-w-[62ch] text-soft" data-testid="recording-notice">
      Wren checks every new song, so its recording goes to OpenAI.{" "}
      <Link to="/settings" hash="facts" className="link">
        What is sent
      </Link>
    </p>
  );
}
