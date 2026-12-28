import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import type { CanvasVideoBlock } from "@octant/contracts/canvas";
import type { CanvasVideoTicketStart } from "@octant/client-runtime/canvas-client";
import { askUntilHere } from "../askUntilHere";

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
 * when the clip is deleted or outside the reader's authority. One that is
 * still to come from the person's other computer is asked for until it is here.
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
  // Whether the clip has played since it loaded, so the poster moment is
  // shown only before the first Play.
  const played = useRef(false);

  useEffect(() => {
    if (runtime === undefined) {
      setState({ kind: "unavailable", reason: "Video unavailable" });
      return;
    }
    setState({ kind: "loading" });
    played.current = false;
    const isOnItsWay = (outcome: CanvasVideoTicketStart) =>
      outcome.kind === "unavailable" && outcome.onItsWay === true;
    return askUntilHere({
      ask: () => runtime.ticket(String(block.blockId)),
      isOnItsWay,
      told: (outcome) => {
        if (outcome.kind === "ready") {
          setState({ kind: "ready", url: outcome.url });
          return;
        }
        const reason = isOnItsWay(outcome) ? "Video not here yet" : "Video unavailable";
        setState({ kind: "unavailable", reason });
      },
      failed: () => setState({ kind: "unavailable", reason: "Video unavailable" }),
    });
  }, [block.blockId, runtime]);

  // A poster moment opens the player on that frame. The clip's address stays
  // plain, as a media fragment would also start playback there: the first
  // Play goes back to the start, unless the person moved the playhead first.
  const posterAt = block.posterAt;
  const posterMoment = (video: HTMLVideoElement) =>
    Number.isFinite(video.duration) ? Math.min(posterAt ?? 0, video.duration) : (posterAt ?? 0);
  const showPoster = (event: SyntheticEvent<HTMLVideoElement>) => {
    if (posterAt === undefined || played.current) return;
    event.currentTarget.currentTime = posterMoment(event.currentTarget);
  };
  const startFromBeginning = (event: SyntheticEvent<HTMLVideoElement>) => {
    if (posterAt === undefined || played.current) return;
    played.current = true;
    const video = event.currentTarget;
    if (Math.abs(video.currentTime - posterMoment(video)) < 0.05) video.currentTime = 0;
  };

  return (
    <figure className="canvas-block__image canvas-block__video">
      {state.kind === "ready" ? (
        <video
          aria-label={block.alt}
          className="canvas-block__video-player"
          controls
          onLoadedMetadata={showPoster}
          onPlay={startFromBeginning}
          preload="metadata"
          src={state.url}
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
