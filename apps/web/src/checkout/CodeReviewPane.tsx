import "./code-review-pane.css";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type {
  CodeCheckoutId,
  CodeFileId,
  CodeRelativePath,
  CodeReviewFindingId,
} from "@octant/contracts/checkout-threads";
import type {
  CodeOperationId,
  CodePullRequestReviewComment,
  CodePullRequestReviewOpinion,
  CodeReviewFinding,
} from "@octant/contracts/code-operations";
import type { ProviderExecutionPolicy } from "@octant/contracts/providers";
import { MAX_REPO_LESSON_CORRECTION } from "@octant/contracts";
import {
  CodeDigest,
  type CodeReviewDiffAnchor,
  type CodeReviewFindingAssessment,
  type PullRequestReviewEffectiveConfig,
  type PullRequestReviewRunRecord,
} from "@octant/contracts";
import { Schema } from "effect";
const decodeCodeDigest = Schema.decodeUnknownSync(CodeDigest);
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { ClipboardCheck, MessageCircle } from "../ui/icons";
import { PullRequestMarkdown, ReviewFindingBadge, firstPlainLine } from "./pullRequestMarkdown";
import "./project-pull-request-review.css";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { StatusTone } from "@octant/theme/status-presentation";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantAlert } from "../ui/base/OctantAlert";
import { PullRequestReviewStatusBanner } from "./PullRequestReviewerSettings";

const REVIEW_STATE_LABELS: Record<CodePullRequestReviewOpinion["state"], string> = {
  approved: "Approved",
  "changes-requested": "Changes requested",
  commented: "Commented",
  dismissed: "Dismissed",
  pending: "Pending",
  unknown: "Unknown state",
};

const REVIEW_STATE_TONES: Record<CodePullRequestReviewOpinion["state"], StatusTone> = {
  approved: "positive",
  "changes-requested": "negative",
  commented: "neutral",
  dismissed: "neutral",
  pending: "neutral",
  unknown: "neutral",
};

export interface PullRequestConversationProps {
  readonly reviews: ReadonlyArray<CodePullRequestReviewOpinion>;
  readonly comments: ReadonlyArray<CodePullRequestReviewComment>;
  readonly staleReviews?: boolean;
  readonly staleComments?: boolean;
}

/**
 * The read-only reviews and comments observed from the linked pull request.
 * Reviewing, approving, requesting changes, and commenting stay on GitHub in
 * v1; this surface never mutates the pull request. Sections GitHub could not
 * refresh are labeled stale.
 */
export function PullRequestConversation(props: PullRequestConversationProps) {
  return (
    <div className="code-pr-review__conversation">
      <section aria-label="Pull request reviews" className="code-pr-review__section">
        <header className="code-pr-review__section-header">
          <span className="code-pr-review__section-heading">
            <ClipboardCheck aria-hidden="true" size={16} />
            <h2>
              Reviews <span className="code-pr-review__section-count">{props.reviews.length}</span>
            </h2>
          </span>
          {props.staleReviews ? <StaleTag section="reviews" /> : null}
        </header>
        <p className="code-pr-review__readonly-note">
          Read-only · approving, requesting changes, and commenting stay on GitHub.
        </p>
        {props.reviews.length === 0 ? (
          <p role="status">No reviews observed.</p>
        ) : (
          <ul className="code-pr-review__reviews">
            {props.reviews.map((review, index) => (
              <ConversationItem
                author={review.author.length === 0 ? "Unknown reviewer" : review.author}
                badge={
                  <OctantStatusChip tone={REVIEW_STATE_TONES[review.state]}>
                    {REVIEW_STATE_LABELS[review.state]}
                  </OctantStatusChip>
                }
                body={review.body}
                defaultOpen={props.reviews.length <= 4 || index >= props.reviews.length - 2}
                key={`${review.author}-${index}`}
              />
            ))}
          </ul>
        )}
      </section>
      <section aria-label="Pull request comments" className="code-pr-review__section">
        <header className="code-pr-review__section-header">
          <span className="code-pr-review__section-heading">
            <MessageCircle aria-hidden="true" size={16} />
            <h2>
              Comments{" "}
              <span className="code-pr-review__section-count">{props.comments.length}</span>
            </h2>
          </span>
          {props.staleComments ? <StaleTag section="comments" /> : null}
        </header>
        {props.comments.length === 0 ? (
          <p role="status">No comments observed.</p>
        ) : (
          <ul className="code-pr-review__comments">
            {props.comments.map((comment, index) => (
              <ConversationItem
                author={comment.author.length === 0 ? "Unknown author" : comment.author}
                body={comment.body}
                defaultOpen={props.comments.length <= 4 || index >= props.comments.length - 2}
                key={`${comment.author}-${index}`}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ConversationItem(props: {
  readonly author: string;
  readonly badge?: React.ReactNode;
  readonly body: string;
  readonly defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(props.defaultOpen);
  const initial = [...props.author][0]?.toUpperCase() ?? "?";
  const hasBody = props.body.trim().length > 0;
  const preview = !open && hasBody ? firstPlainLine(props.body) : "";
  if (!hasBody) {
    return (
      <li>
        <div className="pr-comment__head">
          <span aria-hidden="true" className="pr-comment__avatar">
            {initial}
          </span>
          <strong className="pr-comment__author">{props.author}</strong>
          {props.badge}
        </div>
      </li>
    );
  }
  return (
    <li>
      <OctantCollapsible
        chevron="end"
        chevronSize={12}
        className="pr-comment"
        onToggle={(event) => setOpen(event.currentTarget.open)}
        open={open}
        summary={
          <span className="pr-comment__head">
            <span aria-hidden="true" className="pr-comment__avatar">
              {initial}
            </span>
            <strong className="pr-comment__author">{props.author}</strong>
            {props.badge}
            <ReviewFindingBadge body={props.body} />
            {preview.length === 0 ? null : <span className="pr-comment__preview">{preview}</span>}
          </span>
        }
        summaryClassName="pr-comment__trigger"
      >
        <div className="pr-comment__body">
          <PullRequestMarkdown body={props.body} className="code-pr-review__prose" />
        </div>
      </OctantCollapsible>
    </li>
  );
}

function StaleTag(props: { readonly section: string }) {
  return (
    <span className="code-pr-review__stale" role="note">
      Stale · {props.section} could not be refreshed from GitHub
    </span>
  );
}

export interface CodeReviewTarget {
  readonly fileDigest: string;
  readonly fileId: CodeFileId;
  readonly line: number;
  readonly path: CodeRelativePath;
  readonly anchor?: CodeReviewDiffAnchor;
}

export interface CodeReviewPaneProps {
  readonly client: Pick<CheckoutThreadClient, "executeOperation">;
  readonly repoLessonNotes?: true;
  readonly createFindingId: () => CodeReviewFindingId;
  readonly createOperationId: () => CodeOperationId;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly findings: ReadonlyArray<CodeReviewFinding>;
  readonly requestApproval?: (input: {
    readonly command: Parameters<CheckoutThreadClient["executeOperation"]>[0];
  }) => Promise<boolean>;
  readonly scope: { readonly checkoutId: CodeCheckoutId; readonly threadId: ThreadId };
  readonly target?: CodeReviewTarget;
  /**
   * The line a person picked to comment on. The form opens on it at once;
   * adding waits for `target`, the host's own record of that line.
   */
  readonly comment?: {
    readonly path: string;
    readonly side?: "original" | "modified" | undefined;
    readonly line: number;
  };
  /** An element under that line: the form opens there and takes the keyboard. */
  readonly commentHost?: HTMLElement;
  readonly onCloseComment?: () => void;
  readonly assessments?: ReadonlyArray<CodeReviewFindingAssessment>;
  readonly onFindingChanged?: () => void;
  readonly onPrepareCorrection?: (
    findings: ReadonlyArray<{ findingId: CodeReviewFindingId; expectedVersion: number }>,
  ) => Promise<void>;
  readonly preparingCorrection?: boolean;
  readonly latestPullRequestReview?: PullRequestReviewRunRecord | undefined;
  readonly effectivePullRequestReview?: PullRequestReviewEffectiveConfig | undefined;
}

const FINDING_SEVERITY_LABELS: Readonly<Record<CodeReviewFinding["severity"], string>> = {
  error: "Blocking",
  warning: "Warning",
  note: "Note",
};

const FINDING_SEVERITY_TONES: Readonly<Record<CodeReviewFinding["severity"], StatusTone>> = {
  error: "negative",
  warning: "neutral",
  note: "neutral",
};

/** The file and its lines, saying so when they are the lines before the change. */
function findingPlace(finding: CodeReviewFinding): string {
  const { location } = finding;
  const lines =
    location.kind === "line"
      ? `line ${location.line}`
      : `lines ${location.startLine}–${location.endLine}`;
  return `${finding.path}, ${finding.anchor?.side === "original" ? "old " : ""}${lines}`;
}

function findingProvenanceText(finding: CodeReviewFinding): string | undefined {
  if (finding.provenance.kind === "pull-request-reviewer") {
    const effort =
      finding.provenance.effort === undefined ? "" : ` (${finding.provenance.effort} effort)`;
    const run =
      finding.provenance.runId === undefined
        ? ""
        : ` · run ${finding.provenance.runId.slice(0, 8)}`;
    return `Second-model reviewer · ${String(finding.provenance.modelId)}${effort} · head ${finding.provenance.headSha.slice(0, 7)}${run}`;
  }
  if (finding.author.kind === "agent") {
    return `Agent finding · session ${finding.author.sessionId}`;
  }
  return undefined;
}

export function CodeReviewPane(props: CodeReviewPaneProps) {
  const [summary, setSummary] = useState("");
  const [lessonNote, setLessonNote] = useState<{
    readonly findingId: CodeReviewFindingId;
    readonly text: string;
  }>();
  const [selected, setSelected] = useState<ReadonlySet<CodeReviewFindingId>>(new Set());
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [localFindings, setLocalFindings] = useState<ReadonlyArray<CodeReviewFinding>>([]);
  const findingMap = new Map(props.findings.map((finding) => [finding.id, finding]));
  for (const finding of localFindings) {
    const authoritative = findingMap.get(finding.id);
    if (authoritative === undefined || finding.version >= authoritative.version)
      findingMap.set(finding.id, finding);
  }
  const findings = [...findingMap.values()];
  const openCount = findings.filter((finding) => finding.state === "open").length;

  const commentAt =
    props.comment ??
    (props.target === undefined
      ? undefined
      : {
          path: props.target.path,
          side: props.target.anchor?.side,
          line: props.target.line,
        });
  const commentForm = useRef<HTMLDivElement>(null);
  const openedFrom = useRef<Element | null>(null);
  useEffect(() => {
    if (props.comment === undefined || props.commentHost === undefined) return;
    const field = commentForm.current?.querySelector("textarea");
    if (field === undefined || field === null) return;
    if (!commentForm.current?.contains(document.activeElement))
      openedFrom.current = document.activeElement;
    field.focus();
    // The whole form, not only the field the keyboard is in.
    commentForm.current?.scrollIntoView?.({ block: "nearest" });
  }, [props.comment, props.commentHost]);
  const closeComment = () => {
    props.onCloseComment?.();
    const opener = openedFrom.current;
    openedFrom.current = null;
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  };
  const cancelComment = () => {
    setSummary("");
    setFailure(undefined);
    closeComment();
  };

  const adoptFinding = (finding: CodeReviewFinding) =>
    setLocalFindings((current) => [
      ...current.filter((candidate) => candidate.id !== finding.id),
      finding,
    ]);

  const add = async () => {
    if (saving) return;
    try {
      const operationId = props.createOperationId();
      if (props.target === undefined) return;
      setSaving(true);
      setFailure(undefined);
      const command = {
        kind: "create-review-finding",
        operationId,
        findingId: props.createFindingId(),
        fileId: props.target.fileId,
        path: props.target.path,
        fileDigest: decodeCodeDigest(props.target.fileDigest),
        ...(props.target.anchor === undefined ? {} : { anchor: props.target.anchor }),
        location: { kind: "line", line: props.target.line },
        severity: "warning",
        summary,
        ...props.scope,
      } as const;
      const result = await props.client.executeOperation(command);
      if (result.kind === "review-finding-state") {
        adoptFinding(result.finding);
        setSummary("");
        props.onFindingChanged?.();
        closeComment();
      }
      if (result.kind === "operation-failed") setFailure(result.failure.message);
    } catch {
      setFailure("That did not save. Refresh Review and try again.");
    } finally {
      setSaving(false);
    }
  };

  const changeState = async (finding: CodeReviewFinding, state: "resolved" | "dismissed") => {
    if (saving) return;
    setSaving(true);
    try {
      const operationId = props.createOperationId();
      const command = {
        kind: "update-review-finding",
        operationId,
        findingId: finding.id,
        expectedVersion: finding.version,
        state,
        ...(state === "resolved" &&
        props.repoLessonNotes &&
        lessonNote?.findingId === finding.id &&
        lessonNote.text.trim() !== ""
          ? { note: lessonNote.text.trim() }
          : {}),
        ...props.scope,
      } as const;
      const result = await props.client.executeOperation(command);
      if (result.kind === "review-finding-state") {
        adoptFinding(result.finding);
        setLessonNote(undefined);
        setFailure(result.lessonRefusal);
        props.onFindingChanged?.();
      }
      if (result.kind === "operation-failed") setFailure(result.failure.message);
    } catch {
      setFailure("That did not save. Refresh Review and try again.");
    } finally {
      setSaving(false);
    }
  };

  const form =
    commentAt === undefined ? null : (
      <div
        className="code-review-pane__form"
        onKeyDown={(event) => {
          // Escape closes an empty comment; typed words are never dropped by a key.
          if (event.key !== "Escape" || summary.trim().length > 0) return;
          event.stopPropagation();
          cancelComment();
        }}
        ref={commentForm}
      >
        <label className="code-delivery-pane__field">
          {`Comment on ${commentAt.path}, ${commentAt.side === "original" ? "old " : ""}line ${commentAt.line}`}
          <OctantTextarea value={summary} onChange={(event) => setSummary(event.target.value)} />
        </label>
        {failure === undefined ? null : (
          <OctantAlert layout="row" tone="warning">
            {failure}
          </OctantAlert>
        )}
        <div className="code-review-pane__form-actions">
          <OctantButton
            disabled={saving || props.target === undefined || summary.trim().length === 0}
            onClick={() => void add()}
            size="sm"
            type="button"
            variant="secondary"
          >
            Add comment
          </OctantButton>
          {props.onCloseComment === undefined ? null : (
            <OctantButton onClick={cancelComment} size="sm" type="button" variant="ghost">
              Cancel
            </OctantButton>
          )}
        </div>
      </div>
    );

  return (
    <section aria-label="Local review" className="code-delivery-pane code-review-pane">
      <PullRequestReviewStatusBanner
        effective={props.effectivePullRequestReview}
        latestReview={props.latestPullRequestReview}
      />
      {findings.length === 0 ? null : (
        <header className="code-review-pane__header">
          <h2>Findings</h2>
          <span>{openCount === 0 ? "None open" : `${openCount.toLocaleString("en")} open`}</span>
        </header>
      )}
      {findings.length === 0 ? null : (
        <ul className="code-review-pane__findings">
          {findings.map((finding) => {
            const assessment = props.assessments?.find((item) => item.finding.id === finding.id);
            const open = finding.state === "open";
            // Only an open finding is still weighed against the code.
            const staleAnchor = open && assessment?.anchorState === "outdated";
            const provenanceText = findingProvenanceText(finding);
            return (
              <li key={finding.id} data-open={open ? "" : undefined}>
                <div className="code-review-pane__finding-head">
                  {props.onPrepareCorrection !== undefined && open ? (
                    <OctantCheckbox
                      aria-label={`Select finding: ${finding.summary}`}
                      checked={selected.has(finding.id)}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        setSelected((current) => {
                          const next = new Set(current);
                          if (checked) next.add(finding.id);
                          else next.delete(finding.id);
                          return next;
                        });
                      }}
                      title="Select for correction request"
                    />
                  ) : null}
                  <strong>{finding.summary}</strong>
                </div>
                <p className="code-review-pane__facts">
                  <span data-tone={FINDING_SEVERITY_TONES[finding.severity]}>
                    {FINDING_SEVERITY_LABELS[finding.severity]}
                  </span>
                  <span>{findingPlace(finding)}</span>
                  {open ? null : (
                    <span>{finding.state === "resolved" ? "Resolved" : "Dismissed"}</span>
                  )}
                  {finding.author.kind === "agent" ? <span>Agent review</span> : null}
                  {staleAnchor ? <span>Code changed since</span> : null}
                  {finding.anchor?.revision.kind === "turn-capture" ? (
                    <span>{`Turn capture ${finding.anchor.revision.version}`}</span>
                  ) : null}
                </p>
                {provenanceText === undefined ? null : (
                  <p className="code-review-pane__provenance">{provenanceText}</p>
                )}
                {open ? (
                  <p>
                    {assessment?.explanation ??
                      (finding.anchor === undefined
                        ? "Legacy finding: original comparison revision unrecorded."
                        : null)}
                  </p>
                ) : null}
                {finding.state === "open" &&
                props.repoLessonNotes === true &&
                lessonNote?.findingId === finding.id ? (
                  <label>
                    Note for a repository lesson (optional)
                    <OctantTextarea
                      value={lessonNote.text}
                      maxLength={MAX_REPO_LESSON_CORRECTION}
                      onChange={(event) =>
                        setLessonNote({ findingId: finding.id, text: event.target.value })
                      }
                    />
                  </label>
                ) : null}
                {finding.state !== "open" ? null : (
                  <div>
                    <OctantButton
                      disabled={saving}
                      onClick={() => void changeState(finding, "resolved")}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Resolve
                    </OctantButton>
                    {props.repoLessonNotes === true && lessonNote?.findingId !== finding.id ? (
                      <OctantButton
                        disabled={saving}
                        onClick={() => setLessonNote({ findingId: finding.id, text: "" })}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Add lesson note…
                      </OctantButton>
                    ) : null}
                    <OctantButton
                      disabled={saving}
                      onClick={() => void changeState(finding, "dismissed")}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Dismiss
                    </OctantButton>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {props.onPrepareCorrection === undefined || openCount === 0 ? null : (
        <OctantButton
          type="button"
          size="sm"
          variant="secondary"
          disabled={
            props.preparingCorrection ||
            !findings.some((finding) => finding.state === "open" && selected.has(finding.id))
          }
          onClick={() =>
            void props.onPrepareCorrection?.(
              findings
                .filter((finding) => finding.state === "open" && selected.has(finding.id))
                .map((finding) => ({ findingId: finding.id, expectedVersion: finding.version })),
            )
          }
        >
          Prepare correction draft
        </OctantButton>
      )}
      {openCount === 0 ? null : (
        <p>
          Findings stay open until you review the resulting changes and resolve or dismiss them
          yourself.
        </p>
      )}
      {form === null || props.commentHost === undefined
        ? form
        : createPortal(form, props.commentHost)}
      {failure === undefined || form !== null ? null : (
        <OctantAlert layout="row" tone="warning">
          {failure}
        </OctantAlert>
      )}
    </section>
  );
}
