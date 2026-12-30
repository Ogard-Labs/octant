import type {
  CodeProjectPullRequestActionContext,
  CodeProjectPullRequestActionOutcome,
  CodeProjectPullRequestForge,
  CodeProjectPullRequestReviewLineComment,
} from "@octant/contracts";
import { hasGitlabQuickActionLine } from "@octant/domain/gitlab-quick-actions";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLiveComposerDraft } from "../composer/liveComposerDrafts";
import { OctantButton } from "../ui/base/OctantButton";
import { X } from "../ui/icons";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { reviewLineComments, type PullRequestLineDraft } from "./pullRequestLineDrafts";

/** The person's own actions on a pull request, before the pane names its target. */
export type ProjectPullRequestPersonAction =
  | {
      readonly kind: "edit";
      readonly body: string;
      readonly expectedBodySha256?: string;
      readonly expectedUpdatedAt?: string;
    }
  | {
      readonly kind: "labels";
      readonly add: ReadonlyArray<string>;
      readonly remove: ReadonlyArray<string>;
    }
  | { readonly kind: "comment"; readonly body: string }
  | { readonly kind: "reply"; readonly reviewThreadId: string; readonly body: string }
  | {
      readonly kind: "approve";
      readonly headSha: string;
      readonly body?: string;
      readonly comments?: ReadonlyArray<CodeProjectPullRequestReviewLineComment>;
    }
  | {
      readonly kind: "request-changes";
      readonly headSha: string;
      readonly body?: string;
      readonly comments?: ReadonlyArray<CodeProjectPullRequestReviewLineComment>;
    }
  | {
      readonly kind: "review-comment";
      readonly headSha: string;
      readonly body?: string;
      readonly comments: ReadonlyArray<CodeProjectPullRequestReviewLineComment>;
    }
  | { readonly kind: "close" }
  | { readonly kind: "reopen" };

export interface ProjectPullRequestActionsProps {
  /** Set for a GitLab merge request; absent means a GitHub pull request. */
  readonly forge?: CodeProjectPullRequestForge;
  readonly pullRequestState: "open" | "draft" | "merged" | "closed";
  /** The head the person is reading; a review is recorded on it and refused if it moves. */
  readonly headSha: string;
  readonly loadContext: () => Promise<CodeProjectPullRequestActionContext>;
  readonly onAct: (
    action: ProjectPullRequestPersonAction,
  ) => Promise<CodeProjectPullRequestActionOutcome>;
  /** Called after an action the forge accepted, so the review can re-read. */
  readonly onChanged?: () => void;
  /**
   * "timeline" is the page's Timeline tab: the forms only. Closing and
   * reopening sit in the page's own menu, so the tab does not repeat them.
   */
  readonly layout?: "dock" | "timeline";
  /**
   * Told when the forge refuses the person's actions for this Project, with
   * the sentence the pane shows, and told again (undefined) once they read.
   * The page holds its merge button back with the same reason.
   */
  readonly onActionsOff?: (reason: string | undefined) => void;
  /**
   * Line comments the person drafted for GitHub in the diff. Those on the head
   * being read go out with the review; those on an older head are listed as
   * outdated and never sent.
   */
  readonly lineDrafts?: {
    readonly drafts: ReadonlyArray<PullRequestLineDraft>;
    readonly onRemove: (id: string) => void;
    /** Called once the forge accepted a review, with the drafts it carried. */
    readonly onSent: (draftIds: ReadonlyArray<string>) => void;
  };
}

type ReadContext = Extract<CodeProjectPullRequestActionContext, { status: "read" }>;

type Notice =
  | { readonly tone: "done"; readonly text: string }
  | { readonly tone: "refused"; readonly text: string };

/**
 * Labels, a comment, a reply in one review thread, approving or requesting
 * changes, close, and reopen: the person's own controls. The click is the approval, so there is no second
 * confirmation; a comment or reply posts under the person's name, which the
 * copy says next to the button. A paired phone or web client is refused by the
 * host, and the pane says so instead of failing silently.
 */
export function ProjectPullRequestActions(props: ProjectPullRequestActionsProps) {
  const [context, setContext] = useState<ReadContext>();
  const [loadFailure, setLoadFailure] = useState<string>();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [comment, setComment] = useState("");
  const [replyThread, setReplyThread] = useState<string>();
  const [reply, setReply] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  useLiveComposerDraft(comment.trim() !== "" || reply.trim() !== "" || reviewNote.trim() !== "");
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const readSequence = useRef(0);
  const { loadContext, onActionsOff } = props;
  const closed = props.pullRequestState === "closed";
  const merged = props.pullRequestState === "merged";
  const gitlab = props.forge === "gitlab";
  const noun = gitlab ? "merge request" : "pull request";
  const forgeName = gitlab ? "GitLab" : "GitHub";

  const reload = useCallback(async () => {
    // Only the newest read may land, so a slow older answer never replaces it.
    const sequence = ++readSequence.current;
    try {
      const next = await loadContext();
      if (sequence !== readSequence.current) return;
      if (next.status === "read") {
        setContext(next);
        setLoadFailure(undefined);
        onActionsOff?.(undefined);
      } else {
        setContext(undefined);
        const reason = contextFailureCopy(next, props.forge);
        setLoadFailure(reason);
        onActionsOff?.(next.status === "refused" ? reason : undefined);
      }
    } catch (error) {
      setContext(undefined);
      setLoadFailure(
        isUnauthorized(error) ? DESKTOP_ONLY : "Labels and review threads could not be read.",
      );
    }
  }, [loadContext, onActionsOff, props.forge]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function run(
    action: ProjectPullRequestPersonAction,
    done: string,
    after?: () => void,
  ): Promise<void> {
    // GitLab runs such a line as the person's own command (a merge or an
    // approval), so it is never sent; the person's text stays for rewording.
    if (gitlab && actionTexts(action).some(hasGitlabQuickActionLine)) {
      setNotice({ tone: "refused", text: GITLAB_QUICK_ACTION });
      queueMicrotask(() => noticeRef.current?.focus());
      return;
    }
    setPending(true);
    setNotice(undefined);
    try {
      const outcome = await props.onAct(action);
      if (outcome.status === "done") {
        setNotice({ tone: "done", text: done });
        after?.();
        await reload();
        props.onChanged?.();
      } else {
        setNotice({ tone: "refused", text: actionRefusalCopy(outcome, props.forge) });
      }
    } catch (error) {
      setNotice({
        tone: "refused",
        text: isUnauthorized(error) ? DESKTOP_ONLY : "That did not go through. Try again.",
      });
    } finally {
      setPending(false);
      queueMicrotask(() => noticeRef.current?.focus());
    }
  }

  const applied = new Set(context?.labels ?? []);
  const available = (context?.repositoryLabels ?? []).filter((label) => !applied.has(label));
  const openThreads = (context?.reviewThreads ?? []).filter((thread) => !thread.resolved);
  const lineDrafts = props.lineDrafts;
  const currentDrafts = (lineDrafts?.drafts ?? []).filter(
    (draft) => draft.headSha === props.headSha,
  );
  const outdatedDrafts = (lineDrafts?.drafts ?? []).filter(
    (draft) => draft.headSha !== props.headSha,
  );
  const lineComments = reviewLineComments(currentDrafts, props.headSha);
  const carried = lineComments.length === 0 ? {} : { comments: lineComments };
  // Clears only what this review carried: the Changes tab and this box stay
  // editable while it is on its way, and what the person wrote then is kept.
  const reviewSent = () => {
    setReviewNote((current) => (current === reviewNote ? "" : current));
    lineDrafts?.onSent(currentDrafts.map((draft) => draft.id));
  };

  return (
    <section
      aria-label="Your actions"
      className="code-pr-review__section code-pr-actions"
      data-layout={props.layout ?? "dock"}
    >
      {props.layout === "timeline" ? null : (
        <header className="code-pr-review__section-header">
          <h2>Your actions</h2>
        </header>
      )}
      {loadFailure === undefined ? null : (
        <p className="code-pr-actions__note" role="status">
          {loadFailure}
        </p>
      )}

      {/* GitLab declares no labels here, so the host would refuse every change. */}
      {gitlab ? null : (
        <div className="code-pr-actions__group" role="group" aria-label="Labels">
          <strong>Labels</strong>
          {context === undefined ? (
            loadFailure === undefined ? (
              // The row of chips keeps its place until the read lands, so the
              // comment box under it does not move.
              <div aria-busy="true" className="code-pr-actions__labels-skeleton" role="status">
                <span className="sr-only">Loading labels</span>
                <span
                  aria-hidden="true"
                  className="skeleton code-pr-actions__labels-skeleton-chip"
                />
              </div>
            ) : null
          ) : context.labels.length === 0 && available.length === 0 ? (
            <p className="code-pr-actions__note">This repository has no labels yet.</p>
          ) : (
            <>
              {context.labels.length === 0 ? (
                <p className="code-pr-actions__note">No labels on this pull request.</p>
              ) : (
                <ul className="code-pr-actions__labels">
                  {context.labels.map((label) => (
                    <li key={`on-${label}`}>
                      <OctantButton
                        aria-label={`Remove label ${label}`}
                        aria-pressed="true"
                        disabled={pending || merged}
                        onClick={() =>
                          void run(
                            { kind: "labels", add: [], remove: [label] },
                            `Removed label ${label}.`,
                          )
                        }
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        {label}
                        <X aria-hidden="true" size={16} />
                      </OctantButton>
                    </li>
                  ))}
                </ul>
              )}
              {available.length === 0 ? null : (
                <OctantCollapsible
                  className="code-pr-actions__more-labels"
                  summary={`Add a label (${available.length})`}
                >
                  <ul className="code-pr-actions__labels">
                    {available.map((label) => (
                      <li key={`off-${label}`}>
                        <OctantButton
                          aria-label={`Add label ${label}`}
                          aria-pressed="false"
                          disabled={pending || merged}
                          onClick={() =>
                            void run(
                              { kind: "labels", add: [label], remove: [] },
                              `Added label ${label}.`,
                            )
                          }
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          + {label}
                        </OctantButton>
                      </li>
                    ))}
                  </ul>
                </OctantCollapsible>
              )}
            </>
          )}
        </div>
      )}

      <form
        aria-label={`Comment on this ${noun}`}
        noValidate
        className="code-pr-actions__group"
        onSubmit={(event) => {
          event.preventDefault();
          if (comment.trim() === "") return;
          void run({ kind: "comment", body: comment }, "Posted your comment.", () =>
            setComment((current) => (current === comment ? "" : current)),
          );
        }}
      >
        <label htmlFor="code-pr-actions-comment">
          <strong>Comment</strong>
        </label>
        <OctantTextarea
          id="code-pr-actions-comment"
          onChange={(event) => setComment(event.target.value)}
          placeholder="Write a comment"
          rows={3}
          value={comment}
        />
        <div className="code-pr-actions__row">
          <span className="code-pr-actions__note">Posts under your name.</span>
          <OctantButton
            disabled={pending || comment.trim() === ""}
            size="sm"
            type="submit"
            variant="secondary"
          >
            Post comment
          </OctantButton>
        </div>
      </form>

      {openThreads.length === 0 ? null : (
        <div className="code-pr-actions__group" role="group" aria-label="Review threads">
          <strong>Open review threads</strong>
          <ul className="code-pr-actions__threads">
            {openThreads.map((thread) => (
              <li key={thread.id}>
                <p className="code-pr-actions__thread-text">
                  <span className="code-pr-actions__note">
                    {thread.path === "" ? "General" : thread.path}
                    {thread.outdated ? " · outdated" : ""}
                    {thread.author === "" ? "" : ` · ${thread.author}`}
                  </span>
                  {thread.excerpt === "" ? null : <span>{thread.excerpt}</span>}
                </p>
                {replyThread === thread.id ? (
                  <form
                    noValidate
                    aria-label={`Reply in the thread on ${thread.path === "" ? `the ${noun}` : thread.path}`}
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (reply.trim() === "") return;
                      void run(
                        { kind: "reply", reviewThreadId: thread.id, body: reply },
                        "Posted your reply.",
                        () => {
                          setReply("");
                          setReplyThread(undefined);
                        },
                      );
                    }}
                  >
                    <OctantTextarea
                      aria-label="Your reply"
                      autoFocus
                      onChange={(event) => setReply(event.target.value)}
                      rows={2}
                      value={reply}
                    />
                    <div className="code-pr-actions__row">
                      <span className="code-pr-actions__note">Posts under your name.</span>
                      <OctantButton
                        disabled={pending}
                        onClick={() => {
                          setReplyThread(undefined);
                          setReply("");
                        }}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Cancel
                      </OctantButton>
                      <OctantButton
                        disabled={pending || reply.trim() === ""}
                        size="sm"
                        type="submit"
                        variant="secondary"
                      >
                        Post reply
                      </OctantButton>
                    </div>
                  </form>
                ) : (
                  <OctantButton
                    disabled={pending}
                    onClick={() => {
                      setReplyThread(thread.id);
                      setReply("");
                    }}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Reply
                  </OctantButton>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {merged || closed || props.headSha === "" ? null : (
        <form
          aria-label={`Review this ${noun}`}
          noValidate
          className="code-pr-actions__group"
          onSubmit={(event) => event.preventDefault()}
        >
          <label htmlFor="code-pr-actions-review">
            <strong>Review</strong>
          </label>
          <OctantTextarea
            id="code-pr-actions-review"
            onChange={(event) => setReviewNote(event.target.value)}
            placeholder="Add a note (needed to request changes)"
            rows={3}
            value={reviewNote}
          />
          {currentDrafts.length === 0 && outdatedDrafts.length === 0 ? null : (
            <div className="code-pr-actions__drafts">
              {currentDrafts.length === 0 ? null : (
                <div className="code-pr-actions__draft-group">
                  <p className="code-pr-actions__note">
                    {currentDrafts.length === 1
                      ? `1 line comment for ${forgeName}`
                      : `${currentDrafts.length} line comments for ${forgeName}`}
                  </p>
                  <ul className="code-pr-actions__threads">
                    {currentDrafts.map((draft) => (
                      <DraftRow
                        draft={draft}
                        key={draft.id}
                        onRemove={() => lineDrafts?.onRemove(draft.id)}
                      />
                    ))}
                  </ul>
                </div>
              )}
              {outdatedDrafts.length === 0 ? null : (
                <div className="code-pr-actions__draft-group">
                  <p className="code-pr-actions__note">
                    {`Outdated, not sent: written on an older commit than ${props.headSha.slice(0, 7)}.`}
                  </p>
                  <ul className="code-pr-actions__threads">
                    {outdatedDrafts.map((draft) => (
                      <DraftRow
                        draft={draft}
                        key={draft.id}
                        onRemove={() => lineDrafts?.onRemove(draft.id)}
                      />
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
          <div className="code-pr-actions__row">
            <span className="code-pr-actions__note">
              {gitlab
                ? `Recorded under your name on ${props.headSha.slice(0, 7)}. GitLab's approval rules decide who may approve.`
                : `Recorded under your name on ${props.headSha.slice(0, 7)}. GitHub does not let you approve your own pull request.`}
            </span>
            <div className="code-pr-actions__buttons">
              {lineComments.length === 0 ? null : (
                <OctantButton
                  disabled={pending}
                  onClick={() =>
                    void run(
                      {
                        kind: "review-comment",
                        headSha: props.headSha,
                        ...(reviewNote.trim() === "" ? {} : { body: reviewNote }),
                        comments: lineComments,
                      },
                      "Submitted your review comments.",
                      reviewSent,
                    )
                  }
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Submit review comments
                </OctantButton>
              )}
              <OctantButton
                disabled={pending}
                onClick={() =>
                  void run(
                    {
                      kind: "approve",
                      headSha: props.headSha,
                      ...(reviewNote.trim() === "" ? {} : { body: reviewNote }),
                      ...carried,
                    },
                    `Approved the ${noun}.`,
                    reviewSent,
                  )
                }
                size="sm"
                type="button"
                variant="secondary"
              >
                Approve
              </OctantButton>
              <OctantButton
                disabled={pending || (reviewNote.trim() === "" && lineComments.length === 0)}
                onClick={() =>
                  void run(
                    {
                      kind: "request-changes",
                      headSha: props.headSha,
                      ...(reviewNote.trim() === "" ? {} : { body: reviewNote }),
                      ...carried,
                    },
                    "Requested changes.",
                    reviewSent,
                  )
                }
                size="sm"
                type="button"
                variant="secondary"
              >
                Request changes
              </OctantButton>
            </div>
          </div>
        </form>
      )}

      {merged || props.layout === "timeline" ? null : (
        <div className="code-pr-actions__group code-pr-actions__row">
          <span className="code-pr-actions__note">
            {closed
              ? "Reopening keeps the same branch and history."
              : "Closing keeps the branch; you can reopen it."}
          </span>
          <OctantButton
            disabled={pending}
            onClick={() =>
              void run(
                closed ? { kind: "reopen" } : { kind: "close" },
                closed ? `Reopened the ${noun}.` : `Closed the ${noun}.`,
              )
            }
            size="sm"
            type="button"
            variant="secondary"
          >
            {closed ? `Reopen ${noun}` : `Close ${noun}`}
          </OctantButton>
        </div>
      )}

      {notice === undefined ? null : (
        /* ui-boundary-exception: compact-status */
        <p
          ref={noticeRef}
          tabIndex={-1}
          className={`code-pr-review__merge-result code-pr-review__merge-result--${notice.tone === "done" ? "merged" : "refused"}`}
          role={notice.tone === "done" ? "status" : "alert"}
        >
          {notice.text}
        </p>
      )}
    </section>
  );
}

function DraftRow(props: { readonly draft: PullRequestLineDraft; readonly onRemove: () => void }) {
  const { draft } = props;
  const where = `${draft.path}, ${draft.side === "RIGHT" ? "new" : "old"} line${
    draft.startLine === undefined ? ` ${draft.line}` : `s ${draft.startLine}–${draft.line}`
  }`;
  return (
    <li>
      <p className="code-pr-actions__thread-text">
        <span className="code-pr-actions__note">{where}</span>
        <span>{draft.body}</span>
      </p>
      <OctantButton
        aria-label={`Remove the line comment on ${where}`}
        onClick={props.onRemove}
        size="sm"
        type="button"
        variant="ghost"
      >
        Remove
      </OctantButton>
    </li>
  );
}

export const DESKTOP_ONLY = "Only the desktop window can do this.";

export function isUnauthorized(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "category" in error &&
    error.category === "unauthorized"
  );
}

/** What the window says instead of sending text GitLab would run as a quick action. */
export const GITLAB_QUICK_ACTION =
  "That was not sent: a line that starts with / would run a GitLab quick action. Reword that line.";

/** Every text an action would send, for the quick-action check. */
export function actionTexts(action: ProjectPullRequestPersonAction): ReadonlyArray<string> {
  switch (action.kind) {
    case "edit":
    case "comment":
    case "reply":
      return [action.body];
    case "approve":
    case "request-changes":
    case "review-comment":
      return [action.body ?? "", ...(action.comments ?? []).map((comment) => comment.body)];
    case "labels":
    case "close":
    case "reopen":
      return [];
  }
}

function contextFailureCopy(
  context: Exclude<CodeProjectPullRequestActionContext, { status: "read" }>,
  forge: CodeProjectPullRequestForge | undefined,
): string {
  if (context.status === "refused") {
    return "This Project is not connected to that repository, so these actions are off.";
  }
  if (forge === "gitlab") {
    return context.reason === "unauthenticated"
      ? "GitLab sign-in is unavailable, so discussions could not be read."
      : context.reason === "disconnected"
        ? "GitLab could not be reached, so discussions could not be read."
        : "Discussions could not be read.";
  }
  return context.reason === "unauthenticated"
    ? "GitHub authentication is unavailable, so labels and review threads could not be read."
    : context.reason === "disconnected"
      ? "GitHub could not be reached, so labels and review threads could not be read."
      : "Labels and review threads could not be read.";
}

export function actionRefusalCopy(
  outcome: Exclude<CodeProjectPullRequestActionOutcome, { status: "done" }>,
  forge?: CodeProjectPullRequestForge,
): string {
  if (forge === "gitlab") return gitlabRefusalCopy(outcome);
  if (outcome.status === "unavailable") {
    return outcome.reason === "unauthenticated"
      ? "That did not go through: GitHub authentication is unavailable."
      : outcome.reason === "disconnected"
        ? "That did not go through: GitHub could not be reached."
        : "That did not go through: the GitHub command is unavailable.";
  }
  const reason =
    outcome.reason === "not-authorized"
      ? "only the desktop window with this Project connected can do this"
      : outcome.reason === "not-open"
        ? "the pull request is not open"
        : outcome.reason === "not-closed"
          ? "the pull request is not closed"
          : outcome.reason === "merged"
            ? "the pull request is already merged"
            : outcome.reason === "stale"
              ? "the pull request has a newer commit than the one you read (a review already sent stays on the older commit); refresh and check it"
              : outcome.reason === "own-pull-request"
                ? "GitHub does not let you review your own pull request"
                : outcome.reason === "label-not-found"
                  ? "the repository does not have that label"
                  : outcome.reason === "invalid"
                    ? "GitHub did not accept that text or thread"
                    : "GitHub rejected it";
  return `That did not go through: ${reason}.`;
}

/**
 * The same refusals in GitLab's words. The outcome carries no message, so
 * "invalid" covers every text, line or discussion GitLab would not take,
 * pending GitLab comments included, and "failed" covers a refusal and a
 * review GitLab did not record in full.
 */
function gitlabRefusalCopy(
  outcome: Exclude<CodeProjectPullRequestActionOutcome, { status: "done" }>,
): string {
  if (outcome.status === "unavailable") {
    return outcome.reason === "unauthenticated"
      ? "That did not go through: GitLab sign-in is unavailable."
      : outcome.reason === "disconnected"
        ? "That did not go through: GitLab could not be reached."
        : "That did not go through: Octant does not offer this on GitLab merge requests yet.";
  }
  const reason =
    outcome.reason === "not-authorized"
      ? "only the desktop window with this Project connected can do this"
      : outcome.reason === "not-open"
        ? "the merge request is not open"
        : outcome.reason === "not-closed"
          ? "the merge request is not closed"
          : outcome.reason === "merged"
            ? "the merge request is already merged"
            : outcome.reason === "stale"
              ? "the merge request has a newer commit than the one you read (a review already sent stays on the older commit); refresh and check it"
              : outcome.reason === "own-pull-request"
                ? "GitLab does not let you review your own merge request"
                : outcome.reason === "invalid"
                  ? "GitLab did not accept that text, line or discussion. If you have pending GitLab comments on this merge request, submit or discard them first"
                  : outcome.reason === "label-not-found" || outcome.reason === "reviewer-not-found"
                    ? "GitLab does not know that name"
                    : "GitLab refused it or did not record all of it; refresh to see what was posted";
  return `That did not go through: ${reason}.`;
}
