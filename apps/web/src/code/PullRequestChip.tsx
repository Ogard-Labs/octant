import type {
  CodeThreadId,
  ThreadBoardPullRequestChecksSummary,
  ThreadBoardPullRequestIdentity,
  ThreadBoardPullRequestState,
} from "@octant/contracts";
import { GitPullRequest } from "../ui/icons";
import { pullRequestStateMark } from "./pullRequestState";
import { OctantButton } from "../ui/base/OctantButton";
import { PullRequestContextMenu, usePullRequestActions } from "./PullRequestActionsMenu";

export interface PullRequestChipProps {
  readonly number: number;
  readonly state: ThreadBoardPullRequestState;
  readonly checks?: ThreadBoardPullRequestChecksSummary;
  /** Spell the state after the number; a tight rail shows the number alone. */
  readonly showState?: boolean;
  readonly className?: string;
  /**
   * Present when this mention has somewhere to open. Without it the chip is a
   * mark inside whatever row already owns the click.
   */
  readonly onOpen?: () => void;
  /** Full pull request identity, enabling the shared right-click and keyboard context menu. */
  readonly pullRequest?: ThreadBoardPullRequestIdentity;
  readonly title?: string;
  readonly threadId?: CodeThreadId;
  readonly linkedToThread?: boolean;
  /** Stops contextmenu from opening an outer surface menu (such as the pane header). */
  readonly stopContextMenuPropagation?: boolean;
}

/**
 * One pull-request mark for every surface that names one — the pane title,
 * the home list, the board — so a request reads the same wherever it shows:
 * the glyph, its number, its state as the chip's tone, and an open request's
 * failing or pending checks as a dot before the words.
 */
function checksNote(
  state: ThreadBoardPullRequestState,
  checks: ThreadBoardPullRequestChecksSummary | undefined,
): string | undefined {
  if (state !== "open") return undefined;
  if (checks === "failing") return "checks failing";
  if (checks === "pending") return "checks pending";
  return undefined;
}

export function PullRequestChip(props: PullRequestChipProps) {
  const pullRequestActions = usePullRequestActions();
  const { label } = pullRequestStateMark(props.state);
  const note = props.showState === true ? checksNote(props.state, props.checks) : undefined;
  const chip = (
    <span
      className={`pull-request-chip${props.className === undefined ? "" : ` ${props.className}`}`}
      data-checks={props.state === "open" ? props.checks : undefined}
      data-pr-state={props.state}
      title={`Pull request #${props.number} · ${label}`}
    >
      <GitPullRequest aria-hidden="true" size={16} />#{props.number}
      {props.showState === true ? ` ${label}` : null}
      {note === undefined ? null : <span className="pull-request-chip__checks">{note}</span>}
    </span>
  );
  const pullRequest = props.pullRequest;
  const handleOpen =
    pullRequest !== undefined && pullRequestActions !== undefined
      ? () => pullRequestActions.openInSidePanel(pullRequest, props.title)
      : props.onOpen;
  const element =
    handleOpen === undefined ? (
      chip
    ) : (
      <OctantButton
        aria-label={`Pull request #${props.number} · ${label}`}
        className="pull-request-chip-button"
        onClick={handleOpen}
        onKeyDown={(event) => {
          if (
            props.pullRequest !== undefined &&
            pullRequestActions !== undefined &&
            (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
          ) {
            event.preventDefault();
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            event.currentTarget.dispatchEvent(
              new MouseEvent("contextmenu", {
                bubbles: true,
                cancelable: true,
                clientX: rect.left + rect.width / 2,
                clientY: rect.bottom,
              }),
            );
          }
        }}
        // The pane header's grip starts a surface drag on pointerdown. A press
        // that begins on this control must not become that drag, or the capture
        // retargets the release and the click never reaches the chip.
        onPointerDown={(event) => event.stopPropagation()}
        size="sm"
        type="button"
        variant="ghost"
      >
        {chip}
      </OctantButton>
    );
  if (props.pullRequest === undefined || pullRequestActions === undefined) return element;
  return (
    <PullRequestContextMenu
      linkedToThread={props.linkedToThread}
      pullRequest={props.pullRequest}
      render={<span className="inline-flex" />}
      stopPropagation={props.stopContextMenuPropagation}
      {...(props.threadId === undefined ? {} : { threadId: props.threadId })}
      {...(props.title === undefined ? {} : { title: props.title })}
    >
      {element}
    </PullRequestContextMenu>
  );
}
