import type { StatusPresentation } from "@octant/theme/status-presentation";
import type { ReactNode, Ref } from "react";
import { elapsedLabel } from "../lib/relativeTime";
import { ProjectNamed } from "../projects/ProjectMark";
import { StatusMark } from "../ui/StatusMark";
import { OctantButton } from "../ui/base/OctantButton";

/** The longest call a row says in its own line; a longer one keeps a well under it. */
const LINE_COMMAND_LENGTH = 72;

/** Whether a call is short enough to read whole inside the row's line. */
export function fitsWaitingLine(command: string | undefined): command is string {
  return command !== undefined && command.length <= LINE_COMMAND_LENGTH && !command.includes("\n");
}

/**
 * The words with what stands between backticks set as code, as a transcript
 * sets it. For an agent's own words alone: in a call the backticks are part of
 * what runs.
 */
function askWords(text: string): ReactNode {
  const parts = text.split(/`([^`]+)`/u);
  return parts.length === 1
    ? text
    : parts.map((part, index) => (index % 2 === 1 ? <code key={index}>{part}</code> : part));
}

/**
 * One thing that waits, as a row of the Inbox: its mark, its name over what it
 * asks, then its Project, how long it has waited and its answers, each in a
 * column that lines up from row to row. What is asked wraps and is never cut:
 * the row may be answered from.
 */
export function WaitingLine(props: {
  readonly state: Pick<StatusPresentation, "glyph" | "tone">;
  readonly title: string;
  readonly onOpen?: (() => void) | undefined;
  readonly titleRef?: Ref<HTMLButtonElement>;
  readonly headingId?: string;
  /** Short facts after the name: who it came through, Urgent. */
  readonly tags?: ReactNode;
  readonly line?: string | undefined;
  /**
   * The line is an agent's own words. Left out where it may hold a call or what
   * would be saved: each character is then drawn as it is, since the row may
   * allow it.
   */
  readonly prose?: boolean;
  /** The call it asks about, when it is short enough to stand after the words. */
  readonly command?: string | undefined;
  /** Nothing is granted from the row, so a long line keeps to one and its tooltip has the rest. */
  readonly cut?: boolean;
  readonly lineId?: string;
  /** The line says how the ask ended rather than what is asked. */
  readonly lineIsStatus?: boolean;
  readonly projectId?: string | undefined;
  readonly projectName?: string | undefined;
  readonly since?: string | undefined;
  readonly now: number;
  readonly answers?: ReactNode;
}) {
  const waited = props.since === undefined ? undefined : elapsedLabel(props.since, props.now);
  return (
    <div className="waiting-line">
      <StatusMark state={props.state} />
      <div className="waiting-line__words">
        <div className="waiting-line__name" id={props.headingId}>
          {props.onOpen === undefined ? (
            <span className="waiting-line__title">{props.title}</span>
          ) : (
            <OctantButton
              className="waiting-line__title window-no-drag"
              onClick={props.onOpen}
              ref={props.titleRef}
              title={props.title}
              type="button"
              variant="bare"
            >
              {props.title}
            </OctantButton>
          )}
          {props.tags}
        </div>
        {props.line === undefined ? null : (
          <p
            className="oct-meta waiting-line__ask"
            data-cut={props.cut}
            id={props.lineId}
            title={props.cut === true ? props.line : undefined}
            {...(props.lineIsStatus === true ? { role: "status" } : {})}
          >
            {props.prose === true ? askWords(props.line) : props.line}
            {props.command === undefined ? null : (
              <code className="waiting-line__command">{props.command}</code>
            )}
          </p>
        )}
      </div>
      <span className="oct-meta waiting-line__project" title={props.projectName}>
        {props.projectName === undefined ? null : (
          <ProjectNamed name={props.projectName} projectId={props.projectId} />
        )}
      </span>
      <span className="oct-meta waiting-line__age" title={waited && `Waiting ${waited}`}>
        {waited === undefined ? null : (
          <>
            <span className="sr-only">Waiting </span>
            {waited}
          </>
        )}
      </span>
      <div className="waiting-line__answers">{props.answers}</div>
    </div>
  );
}
