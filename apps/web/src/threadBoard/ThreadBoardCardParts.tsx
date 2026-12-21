import type { ThreadBoardFinishedMark } from "@octant/contracts";
import { absoluteTimeFormatter } from "../lib/relativeTime";
import { ProjectMark } from "../projects/ProjectMark";
import { threadRowShortAge } from "../projects/threadRowShortAge";
import { Check, CircleCheck, CircleHelp, Clock, GitBranch } from "../ui/icons";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { OctantSpinner } from "../ui/base/OctantSpinner";

/** Each status has a distinct shape even when colour is off. */
export function ThreadBoardStatusMark(props: {
  readonly status: string;
  readonly executing: boolean;
}) {
  const turning = props.status === "in-progress" && props.executing;
  return (
    <span
      aria-hidden="true"
      className="board-status-mark"
      data-executing={turning ? "true" : "false"}
      data-status={props.status}
    >
      {turning ? (
        <OctantSpinner size={16} />
      ) : props.status === "done" ? (
        <CircleCheck size={16} />
      ) : props.status === "waiting" ? (
        <CircleHelp size={16} />
      ) : props.status === "in-progress" ? (
        <Clock size={16} />
      ) : (
        <span className="board-status-mark__dot" data-fill="hollow" />
      )}
    </span>
  );
}

export function ThreadBoardCardEyebrow(props: {
  readonly projectId: string;
  readonly projectName: string | undefined;
  readonly activity: string | null;
}) {
  if (props.projectName === undefined && props.activity === null) return null;
  return (
    <span className="board-card-eyebrow">
      {props.projectName === undefined ? null : (
        <>
          <ProjectMark name={props.projectName} projectId={props.projectId} />
          <span className="board-card-project" title={props.projectName}>
            {props.projectName}
          </span>
        </>
      )}
      {props.activity === null ? null : (
        <time
          dateTime={props.activity}
          title={absoluteTimeFormatter.format(new Date(props.activity))}
        >
          {threadRowShortAge(props.activity)}
        </time>
      )}
    </span>
  );
}

export interface ThreadBoardCardMetaProps {
  /** The provider that runs the thread; the glyph is decoration, the name is read aloud. */
  readonly provider?: { readonly label: string; readonly driverKind: string };
  readonly branch?: string;
  readonly diff?: { readonly insertions: number; readonly deletions: number };
}

/**
 * The footer of a card: who runs it, where it is checked out, how much it
 * changed. Each part is optional and the row renders
 * nothing when none is known, so a card never carries an empty strip.
 */
export function ThreadBoardCardMeta(props: ThreadBoardCardMetaProps) {
  if (props.provider === undefined && props.branch === undefined && props.diff === undefined) {
    return null;
  }
  return (
    <span className="board-card-meta">
      {props.provider === undefined ? null : (
        <span className="board-card-meta__provider" title={props.provider.label}>
          <ProviderGlyph
            displayName={props.provider.label}
            driverKind={props.provider.driverKind}
            size={16}
          />
          <span className="sr-only">{props.provider.label}</span>
        </span>
      )}
      {props.branch === undefined ? null : (
        <span className="board-card-meta__branch" title={props.branch}>
          <GitBranch aria-hidden="true" className="icon" size={16} />
          <span className="board-card-meta__branch-name">{props.branch}</span>
        </span>
      )}
      {props.diff === undefined ? null : (
        <ThreadBoardDiff insertions={props.diff.insertions} deletions={props.diff.deletions} />
      )}
    </span>
  );
}

export function ThreadBoardDiff(props: {
  readonly insertions: number;
  readonly deletions: number;
}) {
  return (
    <span className="board-card-meta__diff">
      <span className="board-card-meta__added" data-diff-kind="addition">
        +{props.insertions.toLocaleString("en")}
      </span>
      <span className="board-card-meta__removed" data-diff-kind="deletion">
        {"−"}
        {props.deletions.toLocaleString("en")}
      </span>
    </span>
  );
}

/**
 * What an executing thread is doing right now, under its title: a turning mark
 * and the latest sub-agent line, or "Working…" when none has reported. Only an
 * executing card carries it; a card that is not running says nothing live.
 */
export function ThreadBoardCardLive(props: { readonly summary: string | undefined }) {
  return (
    <span className="board-card-live">
      <OctantSpinner size={16} />
      <span className="board-card-live__text" title={props.summary}>
        {props.summary ?? "Working…"}
      </span>
    </span>
  );
}

/**
 * Compact mark shown on a Work or Code board card when the thread holds a
 * fresh finished-with-proof receipt. Never changes the card's board column,
 * and disappears automatically when later file changes mark the receipt stale.
 */
export function ThreadBoardCardFinishedMark(props: {
  readonly mark: ThreadBoardFinishedMark | undefined;
}) {
  if (props.mark === undefined) return null;
  const label =
    props.mark.provenCount > 0
      ? `Finished · ${props.mark.provenCount.toLocaleString("en")} proven`
      : "Finished";
  return (
    <span className="board-card-finished" data-board-finished-mark="true">
      <Check aria-hidden="true" size={12} />
      <span>{label}</span>
    </span>
  );
}
