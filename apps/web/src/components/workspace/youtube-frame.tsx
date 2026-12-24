import { useEffect, useRef, useState } from "react";
import { loadYouTubeApi } from "../../lib/player/youtube-api.ts";
import { YouTubeTransport } from "../../lib/player/youtube-transport.ts";
import { Problem } from "../ui/screens.tsx";
import { useWorkspace } from "./context.ts";

/** YouTube's own player, at least as large as its rules ask and with nothing on top of it. */
export function YouTubeFrame({ videoId, title }: { videoId: string; title: string }) {
  const { player } = useWorkspace();
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let unmount: (() => void) | undefined;
    // YouTube replaces the element it is given, so give it one that React does not track.
    const target = document.createElement("div");
    host.current?.replaceChildren(target);

    loadYouTubeApi()
      .then((api) => {
        if (cancelled) return;
        let transport: YouTubeTransport | null = null;
        const frame = new api.Player(target, {
          videoId,
          width: "100%",
          height: "100%",
          playerVars: { playsinline: 1, rel: 0, disablekb: 1, origin: window.location.origin },
          events: {
            onReady: () => {
              if (cancelled) return;
              transport = new YouTubeTransport(frame);
              unmount = player.mountYouTube(transport);
            },
            onStateChange: ({ data }) => transport?.onStateChange(data),
            onError: () => {
              transport?.onError();
              setFailed(true);
            },
          },
        });
        unmount = () => frame.destroy();
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      unmount?.();
    };
  }, [player, videoId]);

  return (
    <div className="youtube" data-testid="youtube-frame">
      <div ref={host} className="youtube-host" aria-label={`YouTube: ${title}`} role="group" />
      {failed ? (
        <Problem>YouTube does not play this video here. Pick another track to go on.</Problem>
      ) : null}
    </div>
  );
}
