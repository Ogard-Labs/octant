import { useState, type ReactNode } from "react";
import type { ZenLiveCardFrozenReason } from "@octant/domain";
import type { ZenSourceContext, ZenThreadCatalogEntry } from "@octant/contracts/zen";
import { ThreadAsksContext } from "../transcript/threadAsks";
import type { ZenRequestRoom } from "./zenGeometry";
import { useZenRequest } from "./zenRequest";

/**
 * What a pinned card is doing with its thread right now.
 *
 * Omitted means this card was never a live one — a mode the window does not
 * host in the focus zone, or a window with no thread surfaces to lend — and the
 * card stays the metadata reading it has always been. A live card renders the
 * surface the shell built for *this* card's source context; the focus zone lends it
 * nothing and cannot reach into it.
 */
export type ZenLiveThreadCard =
  | { readonly status: "streaming"; readonly surface: ReactNode }
  | { readonly status: "paused"; readonly reason: ZenLiveCardFrozenReason };

export interface ZenThreadElementProps {
  readonly entry?: ZenThreadCatalogEntry;
  readonly live?: ZenLiveThreadCard;
  /** Opens the thread itself, where a request the card has no room for is answered. */
  readonly onOpenThread?: ((entry: ZenThreadCatalogEntry) => void) | undefined;
  /** Hears what room the request this thread waits with takes; undefined once none does. */
  readonly onRequestRoom?: ((room: ZenRequestRoom | undefined) => void) | undefined;
  readonly sourceContext: ZenSourceContext;
}

export function ZenThreadElement(props: ZenThreadElementProps) {
  const { entry, onOpenThread } = props;
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  const requestLine = useZenRequest(surface, {
    onOpenThread:
      entry === undefined || onOpenThread === undefined ? undefined : () => onOpenThread(entry),
    onRoom: props.onRequestRoom,
  });
  if (entry === undefined) {
    return (
      <div className="zen-thread-element zen-thread-element--unavailable">
        <strong>Source unavailable</strong>
        <p>{`${capitalize(props.sourceContext.mode)} · ${props.sourceContext.projectId ?? "unfiled"}`}</p>
        <code>{String(props.sourceContext.threadId)}</code>
        <p>Octant kept this exact thread and did not swap in another with the same name.</p>
      </div>
    );
  }
  const live = props.live;
  // Where the card acts. The card's head shows the Project's mark, the name and
  // the model, so a live card says the rest to a screen reader alone and gives
  // the conversation the whole window.
  const identity = `${entry.hostLabel} · ${capitalize(entry.mode)} · ${entry.projectLabel}`;
  if (live?.status === "streaming") {
    return (
      <div className="zen-thread-element zen-thread-element--live">
        <p className="visually-hidden">{identity}</p>
        <div className="zen-thread-element__surface" ref={setSurface}>
          <ThreadAsksContext value={requestLine}>{live.surface}</ThreadAsksContext>
        </div>
      </div>
    );
  }
  return (
    <div className="zen-thread-element">
      <p className="zen-thread-element__identity">{identity}</p>
      {live === undefined ? null : (
        <p className="zen-thread-element__paused" role="status">
          {pausedExplanation(live.reason)}
        </p>
      )}
    </div>
  );
}

/**
 * Why the card is not streaming, in terms of what the reader can do about it.
 *
 * A paused card shows the reading it already had rather than a blank frame, so
 * the notice has to be explicit that this is not the live conversation.
 */
function pausedExplanation(reason: ZenLiveCardFrozenReason): string {
  switch (reason) {
    case "minimized":
      return "Paused while minimized. Restore the card to follow this thread again.";
    case "off-screen":
      return "Paused while out of view. Move this card back into view to follow the thread again.";
    case "budget":
      return "Paused while other cards are streaming. Select this card to follow it instead.";
  }
}

function capitalize(value: string): string {
  return `${value.slice(0, 1).toUpperCase()}${value.slice(1)}`;
}
