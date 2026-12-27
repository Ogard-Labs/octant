import type { ThreadBoardFinishedMark } from "@octant/contracts";
import { absoluteTimeFormatter } from "../lib/relativeTime";
import { ProjectMark } from "../projects/ProjectMark";
import { SCRATCH_PROJECT_GROUP_LABEL } from "../projects/scratchProject";
import { threadRowShortAge } from "../projects/threadRowShortAge";
import { THREAD_STATUS_PRESENTATION } from "@octant/theme/status-presentation";
import { Check, GitBranch } from "../ui/icons";
import { StatusMark } from "../ui/StatusMark";
import { ProviderGlyph } from "../providers/ProviderGlyph";

export function ThreadBoardCardEyebrow(props: {
  readonly projectId: string;
  readonly projectName: string | undefined;
  readonly activity: string | null;
}) {
  if (props.projectName === undefined && props.activity === null) return null;
  // A thread started with no Project says so, as its sidebar row does: the age
  // alone at the end of the line read as an empty first line.
  const place = props.projectName ?? SCRATCH_PROJECT_GROUP_LABEL;
  return (
    <span className="board-card-eyebrow">
      <ProjectMark
        name={place}
        {...(props.projectName === undefined ? {} : { projectId: props.projectId })}
      />
      <span className="board-card-project" title={place}>
        {place}
      </span>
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
 * and the latest sub-agent line. Its column already says it works, so a thread
 * nobody has reported on yet says nothing here. Only an executing card carries
 * it; a card that is not running says nothing live.
 */
export function ThreadBoardCardLive(props: { readonly summary: string | undefined }) {
  if (props.summary === undefined) return null;
  return (
    <span className="board-card-live">
      <StatusMark state={THREAD_STATUS_PRESENTATION.working} />
      <span className="board-card-live__text" title={props.summary}>
        {props.summary}
      </span>
    </span>
  );
}

/**
 * How many of its claims a thread's fresh finished-with-proof receipt proves.
 * That the thread is finished is its lane's word, so a receipt with nothing
 * proven adds nothing. It never changes the card's lane, and goes when later
 * file changes mark the receipt stale.
 */
export function ThreadBoardCardFinishedMark(props: {
  readonly mark: ThreadBoardFinishedMark | undefined;
}) {
  if (props.mark === undefined || props.mark.provenCount === 0) return null;
  return (
    <span className="board-card-finished" data-board-finished-mark="true">
      <Check aria-hidden="true" size={12} />
      <span>{`${props.mark.provenCount.toLocaleString("en")} proven`}</span>
    </span>
  );
}
