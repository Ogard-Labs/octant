import {
  decodeThreadId,
  type ThreadId,
  type CheckoutProjectPullRequestLinkedThread,
} from "@octant/contracts";
import { useMemo, useState } from "react";
import { useDiffDisplay } from "./diffDisplayMask";
import { CodeBlock } from "../transcript/CodeBlock";
import { OctantSelectField } from "../ui/base/OctantSelect";
import {
  CodeLineNotes,
  type CodeLineNoteAnchor,
  type CodeLineNoteDraftLine,
  type CodeLineNotesSendResult,
} from "./CodeLineNotes";
import { MAX_PULL_REQUEST_LINE_DRAFTS, type PullRequestLineDraft } from "./pullRequestLineDrafts";
import { parseUnifiedDiff, type ParsedDiffFile } from "./unifiedDiff";
import { UnifiedDiffList } from "./UnifiedDiffList";

/**
 * The last line of the hunk that holds the anchor, on the anchor's side. GitHub
 * refuses a line comment whose range leaves the hunk, and one refused comment
 * fails the whole review, so a range may not run past this line.
 */
function lastLineInHunk(
  files: ReadonlyArray<ParsedDiffFile>,
  anchor: Pick<CodeLineNoteAnchor, "path" | "side"> & { readonly startLine: number },
): number | undefined {
  const file = files.find((entry) => entry.path === anchor.path);
  for (const hunk of file?.hunks ?? []) {
    const numbers = hunk.lines.flatMap((line) => {
      const number = anchor.side === "original" ? line.oldNumber : line.newNumber;
      return number === undefined ? [] : [number];
    });
    if (numbers.includes(anchor.startLine)) return Math.max(...numbers);
  }
  return undefined;
}

export interface PullRequestDiffWithNotesProps {
  readonly diff: string;
  readonly diffTruncated: boolean;
  readonly linkedThreads: ReadonlyArray<CheckoutProjectPullRequestLinkedThread>;
  readonly onSendLineNotes?: (
    threadId: ThreadId,
    message: string,
  ) => Promise<CodeLineNotesSendResult>;
  /**
   * Where a line comment for GitHub is drafted. Absent where the person cannot
   * review (no actions, or the pull request is closed or merged).
   */
  readonly githubDrafts?: {
    /** Set for a GitLab merge request, so the copy names GitLab. */
    readonly forge?: "gitlab";
    readonly headSha: string;
    readonly count: number;
    readonly onAdd: (draft: PullRequestLineDraft) => void;
  };
  readonly noticeClassName: string;
  readonly emptyClassName?: string;
  /** A file to scroll to, such as a guide stop's anchor. */
  readonly requestedFile?: { readonly path: string };
  /**
   * A GitLab merge request. The server refuses line notes from one, and it
   * can link no thread, so neither is offered here.
   */
  readonly forge?: "gitlab";
}

/**
 * Renders a pull request's unified diff with clickable line numbers and
 * window-local line notes that deliver as one ordinary follow-up to a chosen
 * linked checkout thread. A note never reaches GitHub from there; "Comment on
 * GitHub" is a separate, explicit destination that only drafts a review
 * comment, which the person submits from the Review box.
 */
export function PullRequestDiffWithNotes(props: PullRequestDiffWithNotesProps) {
  const display = useDiffDisplay();
  const [noteAnchor, setNoteAnchor] = useState<CodeLineNoteAnchor>();
  const [draftLine, setDraftLine] = useState<CodeLineNoteDraftLine>();
  const [noteHost] = useState(() => document.createElement("div"));
  const [chosenThreadId, setChosenThreadId] = useState<ThreadId>();
  const files = useMemo(
    () => (props.diff.length === 0 ? [] : parseUnifiedDiff(props.diff)),
    [props.diff],
  );
  // A line a newer diff no longer has keeps its note, under the diff instead.
  const draftInDiff =
    draftLine !== undefined &&
    files.some(
      (file) =>
        file.path === draftLine.path &&
        file.hunks.some((hunk) =>
          hunk.lines.some(
            (line) =>
              (draftLine.side === "original" ? line.oldNumber : line.newNumber) === draftLine.line,
          ),
        ),
    );
  const selectedThread =
    props.linkedThreads.find((thread) => String(thread.threadId) === String(chosenThreadId)) ??
    props.linkedThreads[0];
  const sendLineNotes = props.onSendLineNotes;
  const githubDrafts = props.githubDrafts;
  const gitlab = props.forge === "gitlab" || githubDrafts?.forge === "gitlab";
  const sendUnavailable = gitlab
    ? "Line notes from a GitLab merge request are not available yet."
    : props.linkedThreads.length === 0
      ? "Link a thread to send notes"
      : sendLineNotes === undefined
        ? "Open this pull request in its Project to send notes."
        : undefined;

  // Keep CodeLineNotes mounted across empty or raw-fallback refreshes so
  // unsent pending notes and open drafts are never discarded while the review
  // stays open.
  return (
    <div className="code-pr-review__diff-notes">
      {props.diffTruncated ? (
        <p className={props.noticeClassName} role="note">
          This diff is truncated and is not complete.
        </p>
      ) : null}
      {props.diff.length === 0 ? (
        <p className={props.emptyClassName} role="status">
          No diff observed.
        </p>
      ) : files.length === 0 ? (
        <div className="code-pr-review__diff">
          <CodeBlock code={display.patch(props.diff)} language="diff" />
        </div>
      ) : (
        <div className="code-pr-review__diff">
          <UnifiedDiffList
            files={files}
            {...(draftInDiff ? { comment: { ...draftLine, host: noteHost } } : {})}
            {...(props.requestedFile === undefined ? {} : { requestedFile: props.requestedFile })}
            onSelectLine={(selection) =>
              setNoteAnchor({
                path: selection.path,
                side: selection.side,
                line: selection.line,
                text: selection.text,
                ...(githubDrafts === undefined ? {} : { revision: githubDrafts.headSha }),
              })
            }
          />
        </div>
      )}
      <CodeLineNotes
        {...(noteAnchor === undefined ? {} : { anchor: noteAnchor })}
        formHost={draftInDiff ? noteHost : undefined}
        onDraftLine={setDraftLine}
        {...(selectedThread === undefined || sendLineNotes === undefined
          ? {}
          : {
              onSend: (message) => sendLineNotes(selectedThread.threadId, message),
            })}
        {...(sendUnavailable === undefined ? {} : { sendUnavailable })}
        {...(gitlab ? { notesReachThreads: false } : {})}
        {...(githubDrafts === undefined
          ? {}
          : {
              ...(githubDrafts.forge === undefined ? {} : { forgeName: "GitLab" as const }),
              githubThroughLimit: (anchor) => lastLineInHunk(files, anchor),
              onCommentOnGitHub: (note) =>
                githubDrafts.onAdd({
                  id: globalThis.crypto.randomUUID(),
                  // The head the line was picked from, not the newest one: a push
                  // can land while the comment is open, and the same line number
                  // then names other code. A line picked before drafting was
                  // offered has no known head, so its comment stays outdated.
                  headSha: note.revision ?? "",
                  path: note.path,
                  side: note.side === "modified" ? "RIGHT" : "LEFT",
                  line: note.endLine,
                  ...(note.endLine > note.startLine ? { startLine: note.startLine } : {}),
                  excerpt: note.excerpt,
                  body: note.text,
                }),
              ...(githubDrafts.count >= MAX_PULL_REQUEST_LINE_DRAFTS
                ? {
                    commentOnGitHubUnavailable: `A review holds at most ${String(MAX_PULL_REQUEST_LINE_DRAFTS)} line comments. Submit these first.`,
                  }
                : {}),
            })}
        {...(props.linkedThreads.length === 0 || selectedThread === undefined
          ? {}
          : {
              sendFooter: (
                <div className="code-line-notes__thread-picker">
                  <OctantSelectField
                    aria-label="Send notes to thread"
                    className="code-line-notes__thread-select"
                    onValueChange={(value) => setChosenThreadId(decodeThreadId(value))}
                    options={props.linkedThreads.map((thread) => ({
                      id: String(thread.threadId),
                      label: thread.title,
                    }))}
                    value={String(selectedThread.threadId)}
                  />
                </div>
              ),
            })}
      />
    </div>
  );
}
