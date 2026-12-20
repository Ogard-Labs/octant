import { useEffect, useState } from "react";
import type { CanvasVideoBlock } from "@octant/contracts/canvas";
import type { CanvasVideoTicketStart } from "@octant/client-runtime/canvas-client";
import { videoAtMoment } from "./videoMoment";

export interface CanvasVideoRuntime {
  readonly ticket: (blockId: string) => Promise<CanvasVideoTicketStart>;
}

type PlaybackState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly url: string }
  | { readonly kind: "unavailable"; readonly reason: string };

/**
 * A video block backed by a completed generated video job. Playback streams
 * over a short-lived ranged clip ticket authorized by the host under this
 * Canvas version's own provenance; it never autoplays and degrades cleanly
 * when the clip is deleted or outside the reader's authority.
 */
export function GeneratedVideoBlock({
  block,
  runtime,
}: {
  readonly block: Pick<CanvasVideoBlock, "blockId" | "alt" | "caption"> &
    Partial<Pick<CanvasVideoBlock, "posterAt">>;
  readonly runtime: CanvasVideoRuntime | undefined;
}) {
  const [state, setState] = useState<PlaybackState>(
    runtime === undefined
      ? { kind: "unavailable", reason: "Video unavailable" }
      : { kind: "loading" },
  );

  useEffect(() => {
    if (runtime === undefined) {
      setState({ kind: "unavailable", reason: "Video unavailable" });
      return;
    }
    setState({ kind: "loading" });
    let active = true;
    runtime
      .ticket(String(block.blockId))
      .then((outcome) => {
        if (!active) return;
        if (outcome.kind === "ready") {
          setState({ kind: "ready", url: outcome.url });
        } else {
          setState({ kind: "unavailable", reason: "Video unavailable" });
        }
      })
      .catch(() => {
        if (active) setState({ kind: "unavailable", reason: "Video unavailable" });
      });
    return () => {
      active = false;
    };
  }, [block.blockId, runtime]);

  return (
    <figure className="canvas-block__image canvas-block__video">
      {state.kind === "ready" ? (
        <video
          aria-label={block.alt}
          className="canvas-block__video-player"
          controls
          preload="metadata"
          // A poster moment opens the player on that frame rather than the first.
          src={block.posterAt === undefined ? state.url : videoAtMoment(state.url, block.posterAt)}
        />
      ) : (
        <div role="img" aria-label={block.alt} className="canvas-block__image-frame">
          <span>{state.kind === "loading" ? "Loading video" : state.reason}</span>
        </div>
      )}
      <figcaption>{block.caption ?? block.alt}</figcaption>
    </figure>
  );
}
