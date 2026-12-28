import { ReviewTestSkips } from "./NewTestSkipNotice";
import type { OwnerUnlockNotGiven, PullRequestReviewClient } from "@octant/client-runtime";
import {
  type CodeCheckoutId,
  type CodeOperationResult,
  type CodeProjectPullRequestActionContext,
  type CodeProjectPullRequestActionOutcome,
  type CodeProjectPullRequestDetailObserved,
  type CodeProjectPullRequestDetailSection,
  type CodeProjectPullRequestForge,
  type CodeProjectPullRequestFreshness,
  type CheckoutProjectPullRequestLinkedThread,
  type CodeProjectPullRequestMergeMethod,
  type CodeProjectPullRequestMergeOutcome,
  type CodeProjectPullRequestSwitchOutcome,
  type CodeProjectPullRequestSwitchesView,
  type ThreadId,
  type PullRequestReviewTarget,
} from "@octant/contracts";
import type { CodeGitDraftReview } from "@octant/contracts/code-operations";
import { Activity, GitBranch, MessageSquare, RefreshCw } from "../ui/icons";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { PullRequestStatePill } from "./PullRequestStatePill";
import { pullRequestReference } from "./pullRequestListView";
import type { CheckoutThreadRestOutcome } from "./useCheckoutThreadController";
import { PullRequestDescriptionRedraft } from "./PullRequestDescriptionRedraft";
import { PullRequestMarkdown } from "./pullRequestMarkdown";
import { CodeBlock } from "../transcript/CodeBlock";
import "./project-pull-request-review.css";
import { PullRequestConversation } from "./CodeReviewPane";
import { OctantAlert } from "../ui/base/OctantAlert";
import {
  CHECK_STATE_LABELS,
  CHECK_STATE_TONES,
  MERGE_METHODS,
  PullRequestSwitches,
  StaleTag,
  freshnessCopy,
  isMergeMethod,
  mergeCaution,
  mergeOutcomeCopy,
} from "./ProjectPullRequestSupport";
import { safeGithubUrl } from "./safeGithubUrl";
import { ProjectPullRequestPage } from "./ProjectPullRequestPage";
import {
  ProjectPullRequestStack,
  type ProjectPullRequestStackProps,
  type StackMergeResult,
} from "./ProjectPullRequestStack";
import { useDiffDisplay } from "./diffDisplayMask";
import { PullRequestDiffWithNotes } from "./ProjectPullRequestDiff";
import { PullRequestCheckDetailsLink } from "./PullRequestChecksPopover";
import type { CodeLineNotesSendResult } from "./CodeLineNotes";
import {
  ProjectPullRequestActions,
  type ProjectPullRequestPersonAction,
} from "./ProjectPullRequestActions";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";

export interface ProjectPullRequestReviewPaneProps {
  readonly detail: CodeProjectPullRequestDetailObserved;
  readonly freshness: CodeProjectPullRequestFreshness;
  readonly linkedThreads: ReadonlyArray<CheckoutProjectPullRequestLinkedThread>;
  readonly onOpenLinkedThread?: (thread: CheckoutProjectPullRequestLinkedThread) => void;
  readonly onOpenReviewThread?: (
    detail: CodeProjectPullRequestDetailObserved,
    question?: string,
  ) => void;
  readonly onMerge?: (
    method: CodeProjectPullRequestMergeMethod,
    headSha: string,
  ) => Promise<CodeProjectPullRequestMergeOutcome | OwnerUnlockNotGiven>;
  readonly onRefresh?: () => void;
  readonly onRedraftDescription?: (scope: {
    readonly threadId: ThreadId;
    readonly checkoutId: CodeCheckoutId;
    readonly reviewedPullRequest: CodeGitDraftReview;
  }) => Promise<CodeOperationResult>;
  /**
   * The person's own labels, comment, review reply, close, and reopen; absent
   * where the host has no such actions.
   */
  readonly onLoadActionContext?: () => Promise<CodeProjectPullRequestActionContext>;
  readonly onAct?: (
    action: ProjectPullRequestPersonAction,
  ) => Promise<CodeProjectPullRequestActionOutcome>;
  /** Merge when ready and Auto-fix; absent where the host has no switches. */
  readonly switches?: CodeProjectPullRequestSwitchesView;
  readonly onMergeWhenReady?: (
    enabled: boolean,
    method: CodeProjectPullRequestMergeMethod,
    headSha: string,
  ) => Promise<CodeProjectPullRequestSwitchOutcome | OwnerUnlockNotGiven>;
  readonly onAutoFix?: (
    enabled: boolean,
    threadId: ThreadId,
  ) => Promise<CodeProjectPullRequestSwitchOutcome | OwnerUnlockNotGiven>;
  readonly onSendLineNotes?: (
    threadId: ThreadId,
    message: string,
  ) => Promise<CodeLineNotesSendResult>;
  readonly pullRequestReviewClient?: PullRequestReviewClient;
  readonly pullRequestTarget?: PullRequestReviewTarget;
  /**
   * Set for a GitLab merge request: it is written `!12`, opens on GitLab, and
   * offers only the person's comment, review, close and reopen.
   */
  readonly forge?: CodeProjectPullRequestForge;
  /**
   * Shown when the pull request is open inside a thread: its More actions
   * menu then ends with Unlink from thread, which stops the thread listing
   * it until the thread touches it again.
   */
  readonly onUnlinkFromThread?: () => Promise<CheckoutThreadRestOutcome>;
  /**
   * The destination and side panel share the responsive reading pane.
   * The compact dock keeps its own layout and the same actions and refusals.
   */
  readonly layout?: "dock" | "page" | "side-panel";
  /** When the list last saw the pull request change; the page's meta line says it. */
  readonly updatedAt?: string;
  /** True while full GitHub detail is arriving behind held header/status facts. */
  readonly loadingDetails?: boolean;
  /** Queue and auto-merge state is only present in the list snapshot. */
  readonly mergeInProgress?: boolean;
  /** The stack this pull request is a layer of, when the snapshot holds one. */
  readonly stack?: Pick<
    ProjectPullRequestStackProps,
    "layers" | "onMergeStack" | "onRebaseStack" | "outsideChildren" | "partial" | "readLayer"
  >;
}

/**
 * What merging this layer alone does, said before it is confirmed: its base is
 * the branch of the layer below, so nothing reaches where the stack lands.
 */
function mergesIntoLayerNote(
  stack: ProjectPullRequestReviewPaneProps["stack"],
  detail: CodeProjectPullRequestDetailObserved,
  forge: CodeProjectPullRequestForge | undefined,
): string | undefined {
  const index = stack?.layers.findIndex((layer) => layer.number === detail.number) ?? -1;
  const below = stack?.layers[index - 1];
  const destination = stack?.layers[0]?.baseBranch;
  if (below === undefined || destination === undefined) return undefined;
  return `This merges into ${detail.baseBranch}, the branch of ${pullRequestReference({ forge, number: below.number })}, not into ${destination}.`;
}

const ALL_MERGE_METHODS: ReadonlyArray<CodeProjectPullRequestMergeMethod> = [
  "squash",
  "merge",
  "rebase",
];

export function ProjectPullRequestReviewPane(props: ProjectPullRequestReviewPaneProps) {
  const display = useDiffDisplay();
  const { detail } = props;
  const mergeOpener = useRef<HTMLButtonElement>(null);
  const cancelMerge = useRef<HTMLButtonElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const mergeResult = useRef<HTMLParagraphElement>(null);
  const focusResultAfterAttempt = useRef(false);
  const [mergeMethod, setMergeMethod] = useState<CodeProjectPullRequestMergeMethod>("squash");
  const [mergeConfirmationOpen, setMergeConfirmationOpen] = useState(false);
  const [mergePending, setMergePending] = useState(false);
  const [mergeOutcome, setMergeOutcome] = useState<
    CodeProjectPullRequestMergeOutcome | OwnerUnlockNotGiven
  >();
  const [stackResult, setStackResult] = useState<StackMergeResult>();
  const stackResultLine = useRef<HTMLParagraphElement>(null);
  const stale = (section: CodeProjectPullRequestDetailSection) =>
    detail.staleSections.includes(section);
  const waiting = detail.ambiguous || detail.freshness === "stale";
  const gitlab = props.forge === "gitlab";
  // A GitLab merge request offers only the methods its project allows, and
  // nothing to merge with until a refresh read them or when GitLab will not
  // let this viewer merge it.
  const mergeMethods: ReadonlyArray<CodeProjectPullRequestMergeMethod> = gitlab
    ? (detail.mergeOptions?.methods ?? [])
    : ALL_MERGE_METHODS;
  const method = mergeMethods.includes(mergeMethod)
    ? mergeMethod
    : (mergeMethods[0] ?? mergeMethod);
  const mergeOffered =
    props.onMerge !== undefined &&
    (!gitlab || (mergeMethods.length > 0 && detail.mergeOptions?.viewerMayMerge !== false));
  const gitlabNumber = gitlab ? { number: detail.number } : undefined;
  // Both need_rebase and checking map to unknown. The host distinguishes
  // the former only after checking the reviewed head.
  const rebaseNeeded = gitlab && detail.mergeOptions?.rebaseNeeded === true;
  const mergeAvailable =
    mergeOffered &&
    detail.headSha !== "" &&
    detail.pullRequestState === "open" &&
    (rebaseNeeded
      ? detail.mergeability === "unknown" &&
        detail.mergeOptions?.train === false &&
        detail.headRepository !== "" &&
        detail.headRepository === detail.baseRepository
      : detail.mergeability === "mergeable") &&
    props.freshness.status === "fresh" &&
    !waiting;
  const noun = gitlab ? "merge request" : "pull request";
  const reference = pullRequestReference({ forge: props.forge, number: detail.number });
  const reviewedHead = detail.headSha.slice(0, 7);
  const confirmationText = !mergeAvailable
    ? `This ${noun} changed or is no longer mergeable. Refresh the detail before merging.`
    : rebaseNeeded
      ? `Confirm the merge of the head you reviewed (${reviewedHead}). If GitLab still requires a rebase, Octant rebases the branch and stops for review.`
      : `This merges the head you reviewed (${reviewedHead}). Octant refuses if the ${noun} changed since then.`;
  const mergeBlockedReason =
    detail.pullRequestState !== "open"
      ? `Cannot merge because this pull request is ${detail.pullRequestState}.`
      : detail.headSha === ""
        ? "Cannot merge until the pull request head commit is observed."
        : waiting || props.freshness.status !== "fresh"
          ? "Refresh to get a fresh pull-request observation before merging."
          : detail.mergeability !== "mergeable"
            ? "This pull request has merge conflicts or is not mergeable yet."
            : "Merge is unavailable for this pull request.";
  const mergeReasonId = useId();
  const caution = mergeCaution({
    detail,
    freshness: props.freshness,
    gitlab,
    mergeInProgress: props.mergeInProgress,
    switches: props.switches,
  });
  const githubUrl = safeGithubUrl(detail.url);
  const additions = detail.files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = detail.files.reduce((sum, file) => sum + file.deletions, 0);

  useEffect(() => {
    if (mergePending) return;
    if (mergeConfirmationOpen) cancelMerge.current?.focus();
    else if (focusResultAfterAttempt.current) {
      focusResultAfterAttempt.current = false;
      mergeResult.current?.focus();
    }
  }, [mergeConfirmationOpen, mergePending]);

  useEffect(() => {
    if (stackResult !== undefined) stackResultLine.current?.focus();
  }, [stackResult]);

  function cancelConfirmation() {
    if (mergePending) return;
    setMergeConfirmationOpen(false);
    const target = mergeOpener.current;
    if (target !== null && !target.disabled) target.focus();
    else reviewHeading.current?.focus();
  }

  async function confirmMerge(): Promise<void> {
    if (props.onMerge === undefined || !mergeAvailable) return;
    setMergePending(true);
    setMergeOutcome(undefined);
    try {
      const outcome = await props.onMerge(method, detail.headSha);
      focusResultAfterAttempt.current = true;
      setMergeOutcome(outcome);
      setMergeConfirmationOpen(false);
      if (outcome.status === "merged" || outcome.status === "queued") props.onRefresh?.();
    } catch {
      setMergeOutcome({ status: "unavailable", reason: "unavailable" });
    } finally {
      setMergePending(false);
    }
  }

  const mergeNote = mergesIntoLayerNote(props.stack, detail, props.forge);
  const stackSection: ReactNode = (
    <>
      {props.stack === undefined ? null : (
        <ProjectPullRequestStack
          {...props.stack}
          {...(gitlab
            ? {
                forge: "gitlab" as const,
                // GitLab merges no stack for a viewer it will not let merge,
                // and Octant does not rebase a GitLab stack.
                onMergeStack: mergeOffered ? props.stack.onMergeStack : undefined,
                onRebaseStack: undefined,
              }
            : {})}
          // A layer that lands changes the stack under an open confirmation.
          key={props.stack.layers.map((layer) => layer.number).join("-")}
          method={method}
          number={detail.number}
          onSettled={(result) => {
            setStackResult(result);
            props.onRefresh?.();
          }}
        />
      )}
      {stackResult === undefined ? null : (
        /* ui-boundary-exception: compact-status */
        <p
          className={`code-pr-review__merge-result code-pr-review__merge-result--${stackResult.merged ? "merged" : "refused"}`}
          ref={stackResultLine}
          role={stackResult.merged ? "status" : "alert"}
          tabIndex={-1}
        >
          {stackResult.text}
        </p>
      )}
    </>
  );

  if (props.layout === "page" || props.layout === "side-panel") {
    return (
      <ProjectPullRequestPage
        {...props}
        mergeNote={mergeNote}
        stackSection={stackSection}
        merge={{
          offered: mergeOffered,
          methods: mergeMethods,
          available: mergeAvailable,
          cancel: cancelConfirmation,
          cancelRef: cancelMerge,
          confirm: () => void confirmMerge(),
          confirmationOpen: mergeConfirmationOpen,
          confirmationText,
          method,
          open: () => {
            setMergeOutcome(undefined);
            setMergeConfirmationOpen(true);
          },
          openerRef: mergeOpener,
          outcome: mergeOutcome,
          pending: mergePending,
          resultRef: mergeResult,
          setMethod: setMergeMethod,
          headingRef: reviewHeading,
        }}
      />
    );
  }

  return (
    <section aria-label="Pull request review" className="code-pr-review">
      <header className="code-pr-review__header">
        <div>
          <h1 ref={reviewHeading} tabIndex={-1}>
            {detail.title.length === 0
              ? props.forge === undefined
                ? "Pull request"
                : "Merge request"
              : detail.title}{" "}
            <span className="code-pr-review__number" data-forge-state={detail.pullRequestState}>
              {reference}
            </span>
          </h1>
          <p className="code-pr-review__meta">
            <PullRequestStatePill state={detail.pullRequestState} />
            <span className="code-pr-review__meta-item">
              <GitBranch aria-hidden="true" size={16} />
              <code className="code-pr-review__branch">{detail.headBranch}</code>
              <span aria-hidden="true">→</span>
              <span className="sr-only">into</span>
              <code className="code-pr-review__branch">
                {detail.baseRepository}:{detail.baseBranch}
              </code>
            </span>
            {detail.author.length === 0 ? null : (
              <span className="code-pr-review__meta-item">by {detail.author}</span>
            )}
            <span className="code-pr-review__meta-item code-pr-review__tally">
              <span className="code-pr-review__added">+{additions}</span>
              <span className="code-pr-review__removed">−{deletions}</span>
              <span>
                {detail.files.length} {detail.files.length === 1 ? "file" : "files"}
              </span>
            </span>
          </p>
          <p className="code-project-pull-requests__status code-pr-review__freshness" role="status">
            <Activity aria-hidden="true" size={16} />
            {freshnessCopy(props.freshness)}
          </p>
        </div>
        <div className="code-pr-review__actions">
          {props.onOpenReviewThread === undefined ? null : (
            <OctantButton
              onClick={() => props.onOpenReviewThread?.(detail)}
              size="sm"
              type="button"
              variant="secondary"
            >
              <MessageSquare aria-hidden="true" size={16} />
              Open thread
            </OctantButton>
          )}
          {!mergeOffered ? null : (
            <div className="code-pr-review__merge-actions">
              <OctantSelectField
                aria-label="Merge method"
                className="code-pr-review__merge-method"
                disabled={!mergeAvailable || mergePending}
                onValueChange={(value) => {
                  if (isMergeMethod(value)) {
                    setMergeMethod(value);
                  }
                }}
                options={mergeMethods.map((id) => ({ id, label: MERGE_METHODS[id] }))}
                value={method}
              />
              {caution === undefined ? null : (
                <p className="pr-detail__merge-reason" id={mergeReasonId}>
                  {caution}
                </p>
              )}
              <OctantButton
                {...(caution === undefined ? {} : { "aria-describedby": mergeReasonId })}
                disabled={!mergeAvailable || mergePending}
                ref={mergeOpener}
                onClick={() => {
                  setMergeOutcome(undefined);
                  setMergeConfirmationOpen(true);
                }}
                size="sm"
                title={
                  mergeAvailable
                    ? "Merge this pull request after confirming the selected method."
                    : mergeBlockedReason
                }
                type="button"
                variant={
                  caution === undefined && detail.mergeability === "mergeable"
                    ? "default"
                    : "secondary"
                }
              >
                {mergePending ? "Merging…" : "Merge"}
              </OctantButton>
            </div>
          )}
          {githubUrl === undefined ? null : (
            <a
              className="code-pr-review__github-link"
              href={githubUrl}
              rel="noreferrer"
              target="_blank"
            >
              {props.forge === undefined ? "Open on GitHub" : "Open on GitLab"}
            </a>
          )}
          {props.onRefresh === undefined ? null : (
            <OctantButton
              onClick={() => props.onRefresh?.()}
              size="sm"
              type="button"
              variant="ghost"
            >
              <RefreshCw aria-hidden="true" size={16} />
              Refresh detail
            </OctantButton>
          )}
        </div>
      </header>

      {mergeConfirmationOpen ? (
        <div
          aria-label={gitlab ? "Confirm merge request merge" : "Confirm pull-request merge"}
          className="code-pr-review__merge-confirmation octant-card"
          role="region"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !mergePending) {
              event.preventDefault();
              event.stopPropagation();
              cancelConfirmation();
            }
          }}
        >
          <strong>
            {gitlab ? `Merge merge request ${reference}?` : `Merge pull request ${reference}?`}
          </strong>
          <p>{confirmationText}</p>
          {props.freshness.status === "fresh" && !props.loadingDetails ? (
            <ReviewTestSkips detail={detail} />
          ) : null}
          {mergeNote === undefined ? null : <p>{mergeNote}</p>}
          <div className="code-pr-review__actions">
            <OctantButton
              disabled={mergePending}
              ref={cancelMerge}
              onClick={cancelConfirmation}
              size="sm"
              type="button"
              variant="ghost"
            >
              Cancel
            </OctantButton>
            <OctantButton
              disabled={mergePending || !mergeAvailable}
              onClick={() => void confirmMerge()}
              size="sm"
              type="button"
              variant="destructive"
            >
              Merge {reference}
            </OctantButton>
          </div>
        </div>
      ) : props.freshness.status === "fresh" && !props.loadingDetails ? (
        <ReviewTestSkips detail={detail} />
      ) : null}
      {mergeOutcome === undefined ? null : (
        /* ui-boundary-exception: compact-status */
        <p
          ref={mergeResult}
          tabIndex={-1}
          className={`code-pr-review__merge-result code-pr-review__merge-result--${mergeOutcome.status === "queued" ? "merged" : mergeOutcome.status}`}
          role={
            mergeOutcome.status === "merged" || mergeOutcome.status === "queued"
              ? "status"
              : "alert"
          }
        >
          {mergeOutcomeCopy(mergeOutcome, gitlabNumber)}
        </p>
      )}

      {stackSection}

      {props.switches === undefined ? null : (
        <PullRequestSwitches
          detail={detail}
          freshness={props.freshness}
          {...(gitlab ? { forge: "gitlab" as const } : {})}
          linkedThreads={props.linkedThreads}
          mergeMethod={method}
          switches={props.switches}
          {...(props.onMergeWhenReady === undefined
            ? {}
            : { onMergeWhenReady: props.onMergeWhenReady })}
          {...(props.onAutoFix === undefined ? {} : { onAutoFix: props.onAutoFix })}
          {...(props.pullRequestReviewClient === undefined
            ? {}
            : { pullRequestReviewClient: props.pullRequestReviewClient })}
          {...(props.pullRequestTarget === undefined
            ? {}
            : { pullRequestTarget: props.pullRequestTarget })}
        />
      )}

      {waiting ? (
        <OctantAlert className="code-pr-review__waiting" tone="warning">
          <strong>Waiting on a fresh GitHub observation.</strong>
          <p>
            {detail.freshness === "stale"
              ? "This is the last known GitHub metadata and may be out of date."
              : "Some sections could not be fully observed."}
          </p>
        </OctantAlert>
      ) : null}

      {props.linkedThreads.length === 0 ? null : (
        <section aria-label="Linked threads" className="code-pr-review__section">
          <header className="code-pr-review__section-header">
            <h2>Linked threads</h2>
          </header>
          <ul className="code-pr-review__commits">
            {props.linkedThreads.map((thread) => (
              <li key={String(thread.threadId)}>
                <span>{thread.title}</span>
                {props.onOpenLinkedThread === undefined ? null : (
                  <OctantButton
                    onClick={() => props.onOpenLinkedThread?.(thread)}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Open linked thread
                  </OctantButton>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="Pull request description" className="code-pr-review__section">
        <header className="code-pr-review__section-header">
          <h2>Description</h2>
          {stale("description") ? <StaleTag section="description" /> : null}
        </header>
        <PullRequestDescriptionRedraft review={props}>
          {detail.description.length === 0 ? (
            <p role="status">No description provided.</p>
          ) : (
            <>
              <PullRequestMarkdown body={detail.description} className="code-pr-review__prose" />
              <OctantCollapsible className="code-pr-review__source" summary="Original description">
                <div className="code-pr-review__diff">
                  <CodeBlock code={detail.description} language="markdown" />
                </div>
              </OctantCollapsible>
            </>
          )}
        </PullRequestDescriptionRedraft>
      </section>

      <section aria-label="Pull request commits" className="code-pr-review__section">
        <header className="code-pr-review__section-header">
          <h2>Commits ({detail.commits.length})</h2>
          {stale("commits") ? <StaleTag section="commits" /> : null}
        </header>
        {detail.commits.length === 0 ? (
          <p role="status">No commits observed.</p>
        ) : (
          <ul className="code-pr-review__commits">
            {detail.commits.map((commit) => (
              <li key={commit.oid}>
                <code className="code-pr-review__sha">{commit.oid.slice(0, 7)}</code>
                <span>{commit.messageHeadline}</span>
                {commit.author.length === 0 ? null : (
                  <span className="code-pr-review__muted">{commit.author}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Pull request changed files" className="code-pr-review__section">
        <header className="code-pr-review__section-header">
          <h2>Changed files ({detail.files.length})</h2>
          {stale("files") ? <StaleTag section="files" /> : null}
        </header>
        {detail.files.length === 0 ? (
          <p role="status">No changed files observed.</p>
        ) : (
          <ul className="code-pr-review__files">
            {detail.files.map((file) => (
              <li key={file.path}>
                <span className="code-pr-review__path">{display.text(file.path)}</span>
                <span className="code-pr-review__tally">
                  <span className="code-pr-review__added">+{file.additions}</span>
                  <span className="code-pr-review__removed">−{file.deletions}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Pull request checks" className="code-pr-review__section">
        <header className="code-pr-review__section-header">
          <h2>Checks ({detail.checks.length})</h2>
          {stale("checks") ? <StaleTag section="checks" /> : null}
        </header>
        {detail.checks.length === 0 ? (
          <p role="status">No checks observed.</p>
        ) : (
          <ul className="code-pr-review__checks">
            {detail.checks.map((check, index) => (
              <li key={`${check.name}-${index}`}>
                <span className="code-pr-review__check-name">{check.name}</span>
                <span className="code-pr-review__check-trailing">
                  <OctantStatusChip tone={CHECK_STATE_TONES[check.state]}>
                    {CHECK_STATE_LABELS[check.state]}
                  </OctantStatusChip>
                  <PullRequestCheckDetailsLink check={check} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Pull request diff" className="code-pr-review__section">
        <header className="code-pr-review__section-header">
          <h2>Diff</h2>
          {stale("diff") ? <StaleTag section="diff" /> : null}
        </header>
        <PullRequestDiffWithNotes
          diff={detail.diff}
          diffTruncated={detail.diffTruncated}
          linkedThreads={props.linkedThreads}
          noticeClassName="code-pr-review__notice"
          {...(props.onSendLineNotes === undefined
            ? {}
            : { onSendLineNotes: props.onSendLineNotes })}
        />
      </section>

      <PullRequestConversation
        comments={detail.comments}
        reviews={detail.reviews}
        staleComments={stale("comments")}
        staleReviews={stale("reviews")}
      />

      {props.onLoadActionContext === undefined || props.onAct === undefined ? null : (
        <ProjectPullRequestActions
          {...(props.forge === undefined ? {} : { forge: props.forge })}
          loadContext={props.onLoadActionContext}
          onAct={props.onAct}
          pullRequestState={detail.pullRequestState}
          headSha={detail.headSha}
          {...(props.onRefresh === undefined ? {} : { onChanged: props.onRefresh })}
        />
      )}

      <p className="code-pr-review__guardrail">
        Review data is read-only; merging and your own actions are explicit.
      </p>
    </section>
  );
}
