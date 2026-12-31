import { CanvasRestoreQuestion } from "./CanvasRestoreQuestion";
import "../styles/canvas-inline.css";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type {
  CanvasCardStatus,
  CanvasThreadReferenceCard as Card,
} from "@octant/contracts/canvas-cards";
import { artifactKindForBlocks } from "@octant/domain/artifact-library-policy";
import type { RefObject } from "react";
import { relativeTimeLabel } from "../lib/relativeTime";
import type { OctantMenuAction } from "../ui/base/OctantMenu";
import { CanvasView } from "./CanvasView";
import { ThreadArtifactLine } from "./ThreadArtifactLine";
import { DeckPresent } from "./blocks/DeckPresent";
import { type CanvasDigest, canvasDigest } from "./canvasDigest";
import { useCanvasDefinition } from "./useCanvasDefinition";

export interface CanvasThreadReferenceCardProps {
  readonly card: Card;
  /**
   * Reads the Canvas for its kind, a digest of what it holds and a preview.
   * Without it the line shows the document's mark and its card facts only.
   */
  readonly client?: CanvasClient;
  /** Opens the Canvas; without it the line only names the document. */
  readonly onOpen?: (card: Card) => void;
  /** Draws the whole Canvas in place of the line; offered only inside a thread. */
  readonly onExpand?: () => void;
  /**
   * Restores the Canvas to the version immediately before this turn's version,
   * backed by the server's conflict-previewed restore-point command.
   */
  readonly onRestoreBeforeTurn?: (card: Card) => void;
  /** True while a turn-card restore request is in flight. */
  readonly restoreBusy?: boolean;
  /** Short status line shown beneath the card after a restore attempt. */
  readonly restoreNotice?: string;
  /** Conflict preview returned by the server when manual/newer edits would be overwritten. */
  readonly restoreConflict?: {
    readonly message: string;
    readonly onConfirm: () => void;
    readonly onCancel: () => void;
  };
  /**
   * Inside a thread, a Canvas whose author asked for it inline but which holds
   * a block worked on in the sidebar (a plan, a mockup, or a device-size
   * design) shows a read-only picture of itself under its line.
   */
  readonly previewWhenAskedInline?: boolean;
  /** The frame, for a caller that moves focus back here. */
  readonly frameRef?: RefObject<HTMLElement | null>;
}

/** What a person reads for a card that is not simply ready to open. */
const STATUS_WORDS: Record<Exclude<CanvasCardStatus, "ready">, string> = {
  creating: "Creating",
  limited: "Limited",
  stale: "Out of date",
  offline: "Offline",
  unauthorized: "Not available here",
  invalid: "Can't be shown",
  interrupted: "Interrupted",
  oversized: "Too large to show",
  incompatible: "Needs a newer Octant",
  failed: "Failed",
};

/** What the line over an artifact says beside its name: what it holds, and when it changed. */
export function threadArtifactFacts(
  card: Card,
  digest: CanvasDigest | undefined,
): ReadonlyArray<string> {
  const progress = digest?.progress;
  return [
    card.status === "ready" ? (digest?.label ?? "Artifact") : STATUS_WORDS[card.status],
    ...(progress === undefined || progress.total === 0
      ? []
      : [`${String(progress.done)} of ${String(progress.total)} done`]),
    ...(digest?.facts ?? []),
    ...(card.actionCount > 0
      ? [`${String(card.actionCount)} ${card.actionCount === 1 ? "action" : "actions"}`]
      : []),
    `Updated ${relativeTimeLabel(card.createdAt)}`,
  ];
}

/**
 * A Canvas the thread wrote and does not draw: the line that names it, and
 * says one thing read off its content (a plan's next task, a chart's series).
 * The whole line opens it, the way a sidebar row opens what it names.
 */
export function CanvasThreadReferenceCard({
  card,
  client,
  onOpen,
  onExpand,
  onRestoreBeforeTurn,
  restoreBusy = false,
  restoreNotice,
  restoreConflict,
  previewWhenAskedInline,
  frameRef,
}: CanvasThreadReferenceCardProps) {
  const loaded = useCanvasDefinition(client, card, client !== undefined);
  const definition = loaded.kind === "ready" ? loaded.definition : undefined;
  const digest = definition === undefined ? undefined : canvasDigest(definition);
  const pictured =
    previewWhenAskedInline === true && definition?.presentation === "inline"
      ? definition
      : undefined;
  const deck = definition?.blocks.find(
    (block): block is Extract<typeof block, { readonly kind: "deck" }> => block.kind === "deck",
  );
  const more: ReadonlyArray<OctantMenuAction> = [
    ...(onExpand === undefined ? [] : [{ label: "Expand in thread", onSelect: onExpand }]),
    ...(onRestoreBeforeTurn === undefined || card.status !== "ready"
      ? []
      : [
          {
            label: "Restore before this turn",
            disabled: restoreBusy,
            onSelect: () => onRestoreBeforeTurn(card),
          },
        ]),
  ];
  return (
    <>
      <section
        aria-label={`Artifact: ${card.title}`}
        className="thread-canvas"
        data-kind={digest?.kind}
        data-shown-as={pictured === undefined ? "row" : "preview"}
        data-testid="canvas-card"
        ref={frameRef}
      >
        <ThreadArtifactLine
          card={card}
          facts={threadArtifactFacts(card, digest)}
          kind={definition === undefined ? undefined : artifactKindForBlocks(definition.blocks)}
          more={more}
          onOpen={onOpen}
          openLabel={`Open ${card.title}`}
        >
          {deck === undefined || definition === undefined ? null : (
            // A deck's line says what it is for: Present, in words.
            <DeckPresent
              block={deck}
              blocks={definition.blocks}
              className="thread-canvas__present"
              presentTitle={card.title}
            />
          )}
        </ThreadArtifactLine>
        {pictured === undefined ? null : (
          // The real renderer at half size, not a picture of it. It is
          // decorative and inert, so nothing inside it can take focus or a click.
          <div aria-hidden="true" className="thread-canvas__picture" inert>
            <div className="thread-canvas__picture-page">
              <CanvasView input={pictured} placement="thread" />
            </div>
          </div>
        )}
        {restoreNotice === undefined ? null : (
          <p
            className="thread-canvas__restore-note"
            data-testid="canvas-card-restore-status"
            role="status"
          >
            {restoreNotice}
          </p>
        )}
      </section>
      <CanvasRestoreQuestion busy={restoreBusy} conflict={restoreConflict} />
    </>
  );
}
