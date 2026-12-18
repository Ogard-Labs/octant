import "../styles/canvas-inline.css";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type {
  CanvasCardStatus,
  CanvasThreadReferenceCard as Card,
} from "@octant/contracts/canvas-cards";
import { FileStack, Maximize2, RotateCcw } from "../ui/icons";
import { absoluteTimeFormatter, relativeTimeLabel } from "../lib/relativeTime";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { CanvasView } from "./CanvasView";
import { DeckPresent } from "./blocks/DeckBlock";
import { canvasDigest } from "./canvasDigest";
import { useCanvasDefinition } from "./useCanvasDefinition";

export interface CanvasThreadReferenceCardProps {
  readonly card: Card;
  /**
   * Reads the Canvas for a live preview and a digest of what it holds.
   * Without it the row shows the document's mark and its card facts only.
   */
  readonly client?: CanvasClient;
  /** Opens the Canvas; without it the row only names the document. */
  readonly onOpen?: (card: Card) => void;
  /** Draws the whole Canvas in place of the row; offered only inside a thread. */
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
   * design) is shown as a preview card: the same read-only miniature, drawn
   * across the column instead of in a tile, and still the control that opens it.
   */
  readonly previewWhenAskedInline?: boolean;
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

/**
 * A Canvas the thread wrote, as one row: a live miniature of the document,
 * its title, and one line read off its content (a plan's next task, a
 * chart's series), with a plan's progress under it. The whole row opens it,
 * the way a sidebar row or a board card opens what it names.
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
}: CanvasThreadReferenceCardProps) {
  const loaded = useCanvasDefinition(client, card, client !== undefined);
  const digest = loaded.kind === "ready" ? canvasDigest(loaded.definition) : undefined;
  const shownAs =
    previewWhenAskedInline === true &&
    loaded.kind === "ready" &&
    loaded.definition.presentation === "inline"
      ? "preview"
      : "row";
  const facts = [
    card.status === "ready" ? (digest?.label ?? "Canvas") : STATUS_WORDS[card.status],
    ...(digest?.facts ?? []),
    card.actionCount > 0
      ? `${String(card.actionCount)} ${card.actionCount === 1 ? "action" : "actions"}`
      : undefined,
    `Updated ${relativeTimeLabel(card.createdAt)}`,
  ].filter((fact): fact is string => fact !== undefined);
  const progress = digest?.progress;
  const deck =
    loaded.kind === "ready"
      ? loaded.definition.blocks.find(
          (block): block is Extract<typeof block, { readonly kind: "deck" }> =>
            block.kind === "deck",
        )
      : undefined;
  const face = (
    <>
      {loaded.kind === "ready" ? (
        // A miniature of the real renderer, not a picture of it. It is
        // decorative and inert, so nothing inside it can take focus or a click.
        <span aria-hidden="true" className="canvas-ref__preview" inert>
          <span className="canvas-ref__preview-page">
            <CanvasView input={loaded.definition} placement="thread" />
          </span>
        </span>
      ) : (
        <span aria-hidden="true" className="canvas-ref__icon">
          <FileStack size={16} />
        </span>
      )}
      <span className="canvas-ref__text">
        <span className="canvas-ref__title" data-testid="canvas-card-title">
          {card.title}
        </span>
        {card.summary ? (
          <span className="canvas-ref__summary" data-testid="canvas-card-summary">
            {card.summary}
          </span>
        ) : null}
        <span
          className="canvas-ref__meta"
          data-testid="canvas-card-meta"
          title={absoluteTimeFormatter.format(Date.parse(card.createdAt))}
        >
          {facts.join(" · ")}
        </span>
        {progress === undefined || progress.total === 0 ? null : (
          <span className="canvas-ref__progress">
            <span className="canvas-ref__progress-track" aria-hidden="true">
              <span
                className="canvas-ref__progress-fill"
                style={{ width: `${String(Math.round((progress.done / progress.total) * 100))}%` }}
              />
            </span>
            <span className="canvas-ref__progress-label">
              {`${String(progress.done)} of ${String(progress.total)} done`}
            </span>
          </span>
        )}
      </span>
      {deck === undefined || loaded.kind !== "ready" ? null : (
        // A deck's card says what it is for: Present, in words, beside the
        // icons, rather than only as a picture of the button in the miniature.
        <DeckPresent
          block={deck}
          blocks={loaded.definition.blocks}
          className="canvas-ref__present"
          presentTitle={card.title}
          variant="ghost"
        />
      )}
      {onRestoreBeforeTurn === undefined || card.status !== "ready" ? null : (
        <OctantTooltip label="Restore before this turn" side="top">
          <OctantButton
            aria-label="Restore before this turn"
            className="canvas-ref__expand"
            data-testid="canvas-card-restore"
            disabled={restoreBusy}
            onClick={() => onRestoreBeforeTurn(card)}
            size="icon"
            type="button"
            variant="ghost"
          >
            <RotateCcw aria-hidden="true" size={16} />
          </OctantButton>
        </OctantTooltip>
      )}
      {onExpand === undefined ? null : (
        // Above the row's open control, so this one press expands rather than opens.
        <OctantTooltip label="Expand in thread" side="top">
          <OctantButton
            aria-label="Expand in thread"
            className="canvas-ref__expand"
            onClick={onExpand}
            size="icon"
            type="button"
            variant="ghost"
          >
            <Maximize2 aria-hidden="true" size={16} />
          </OctantButton>
        </OctantTooltip>
      )}
    </>
  );
  // The open control lies over the whole row rather than wrapping it: the
  // miniature is a real document with its own controls, and a button may not
  // hold other interactive content.
  const cardNode = (
    <div
      className="canvas-ref"
      data-kind={digest?.kind}
      data-shown-as={shownAs}
      data-testid="canvas-card"
    >
      {onOpen === undefined ? null : (
        <OctantButton
          aria-label={`Open ${card.title}`}
          className="canvas-ref__hit"
          onClick={() => onOpen(card)}
          type="button"
          variant="bare"
        />
      )}
      {face}
    </div>
  );
  if (restoreConflict === undefined && restoreNotice === undefined) {
    return cardNode;
  }
  return (
    <div className="canvas-ref-wrap">
      {cardNode}
      {restoreConflict !== undefined ? (
        <div
          className="canvas-ref__restore-bar"
          data-testid="canvas-card-restore-conflict"
          role="status"
        >
          <span>{restoreConflict.message}</span>
          <span className="canvas-ref__restore-actions">
            <OctantButton
              disabled={restoreBusy}
              onClick={restoreConflict.onConfirm}
              size="sm"
              type="button"
              variant="secondary"
            >
              Restore anyway
            </OctantButton>
            <OctantButton
              disabled={restoreBusy}
              onClick={restoreConflict.onCancel}
              size="sm"
              type="button"
              variant="ghost"
            >
              Cancel
            </OctantButton>
          </span>
        </div>
      ) : (
        <p
          className="canvas-ref__restore-note"
          data-testid="canvas-card-restore-status"
          role="status"
        >
          {restoreNotice}
        </p>
      )}
    </div>
  );
}
