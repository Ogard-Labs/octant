import type { ArtifactKind } from "@octant/contracts/artifact-library";
import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";
import type { ReactNode } from "react";
import { ARTIFACT_KIND_ICON } from "../artifacts/ArtifactKindMark";
import { absoluteTimeFormatter } from "../lib/relativeTime";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantMenu, type OctantMenuAction } from "../ui/base/OctantMenu";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { Ellipsis, PanelsTopLeft } from "../ui/icons";

export interface ThreadArtifactLineProps {
  readonly card: CanvasThreadReferenceCard;
  /** What the artifact is, once it is read; the plain artifact mark stands in until then. */
  readonly kind: ArtifactKind | undefined;
  /** What it holds and when it changed, most useful first. */
  readonly facts: ReadonlyArray<string>;
  /** The button's full name where "Open" alone would not say where it opens. */
  readonly openLabel: string;
  readonly onOpen?: ((card: CanvasThreadReferenceCard) => void) | undefined;
  /** Controls this artifact needs at hand: a deck's Present, an expanded one's Collapse. */
  readonly children?: ReactNode;
  readonly more: ReadonlyArray<OctantMenuAction>;
}

/**
 * The one line over an artifact in a thread: its mark, its name, what changed,
 * then Open and the rest behind "⋯". An artifact that is only named in the
 * thread is this line alone, and there Open covers the whole line.
 */
export function ThreadArtifactLine(props: ThreadArtifactLineProps) {
  const { card, kind, onOpen } = props;
  return (
    <header className="thread-canvas__header">
      <span aria-hidden="true" className="thread-canvas__icon">
        {kind === undefined ? <PanelsTopLeft size={16} /> : ARTIFACT_KIND_ICON[kind]}
      </span>
      <div className="thread-canvas__words">
        <h3 className="thread-canvas__title" data-testid="canvas-card-title">
          {card.title}
        </h3>
        {card.summary ? (
          <span className="thread-canvas__summary" data-testid="canvas-card-summary">
            {card.summary}
          </span>
        ) : null}
        <span
          className="thread-canvas__facts"
          data-testid="canvas-card-meta"
          title={absoluteTimeFormatter.format(Date.parse(card.createdAt))}
        >
          {props.facts.join(" · ")}
        </span>
      </div>
      <div className="thread-canvas__actions">
        {props.children}
        {onOpen === undefined ? null : (
          <OctantTooltip label={props.openLabel} side="top">
            <OctantButton
              aria-label={props.openLabel}
              className="thread-canvas__open"
              onClick={() => onOpen(card)}
              size="sm"
              type="button"
              variant="ghost"
            >
              Open
            </OctantButton>
          </OctantTooltip>
        )}
        {props.more.length === 0 ? null : (
          <OctantMenu
            actions={props.more}
            align="end"
            items={[]}
            onValueChange={() => undefined}
            selectionMode="action"
            trigger={<Ellipsis aria-hidden="true" size={16} />}
            triggerClassName="thread-canvas__overflow"
            triggerLabel="More artifact actions"
            triggerTooltip="More"
            value=""
          />
        )}
      </div>
    </header>
  );
}
