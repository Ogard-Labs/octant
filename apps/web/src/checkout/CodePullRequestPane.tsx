import { NewTestSkipNotice } from "./NewTestSkipNotice";
import { useDiffDisplay } from "./diffDisplayMask";
import { FileGlyph } from "./FileGlyph";
import { CodeBlock } from "../transcript/CodeBlock";
import { DiffStat } from "../ui/DiffStat";
import {
  BrowserAutomationClientFailure,
  type BrowserAutomationClient,
} from "@octant/client-runtime/browser-automation-client";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type {
  BrowserCapture,
  BrowserStep,
  BrowserThreadId,
  CodeProjectPullRequestView,
  ProjectId,
} from "@octant/contracts";
import type { ThreadId } from "@octant/contracts/thread-id";
import type {
  CodeCheckoutId,
  CodeEvidenceContentId,
  CodeGitOperationId,
} from "@octant/contracts/checkout-threads";
import type {
  CodeOperationId,
  CodeOperationResult,
  CodePullRequestReview,
  CodePullRequestReviewObserved,
  CodePullRequestReviewSection,
} from "@octant/contracts/code-operations";
import type { CodeApprovalId } from "@octant/contracts/checkout-threads";
import type { ProviderExecutionPolicy } from "@octant/contracts/providers";
import {
  bodyWithBrowserProof,
  browserProofCaptureOrder,
  browserProofPullRequestSection,
  decidesCodeEffectsByApproval,
} from "@octant/domain";
import { useEffect, useRef, useState } from "react";
import { PullRequestStatePill } from "./PullRequestStatePill";
import type { StatusTone } from "@octant/theme/status-presentation";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import {
  browserProofSaveLabel,
  browserProofSaveMessage,
  canSaveBrowserProofScreenshots,
  saveBrowserProofScreenshots,
} from "../browser/browserProofSave";
import { getInjectedHostBridge, type OctantHostBridge } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { PullRequestConversation } from "./CodeReviewPane";
import { PullRequestCheckDetailsLink } from "./PullRequestChecksPopover";
import { OctantAlert } from "../ui/base/OctantAlert";

type ProofState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | {
      readonly kind: "ready";
      readonly steps: ReadonlyArray<BrowserStep>;
      readonly captures: ReadonlyArray<BrowserCapture>;
    }
  | { readonly kind: "unavailable"; readonly message: string };

type PullRequestResult = Extract<CodeOperationResult, { readonly kind: "pull-request-state" }>;
type GitObservation = Extract<CodeOperationResult, { readonly kind: "git-observed" }>;

const CHECK_STATE_LABELS: Record<CodePullRequestReviewObserved["checks"][number]["state"], string> =
  {
    success: "Passing",
    failure: "Failing",
    pending: "Pending",
    neutral: "Neutral",
    unknown: "Unknown",
  };

const CHECK_STATE_TONES: Record<
  CodePullRequestReviewObserved["checks"][number]["state"],
  StatusTone
> = {
  success: "positive",
  failure: "negative",
  pending: "progress",
  neutral: "neutral",
  unknown: "neutral",
};

export interface CodePullRequestPaneProps {
  readonly client: Pick<CheckoutThreadClient, "executeOperation" | "operationContent"> &
    Partial<Pick<CheckoutThreadClient, "queryProjectPullRequests">>;
  /**
   * The thread's Project. Its pull-request connection says whether the form
   * opens a GitLab merge request, so a failure names GitLab and glab before
   * any result has said which forge answered. Absent, the form reads as
   * GitHub's.
   */
  readonly projectId?: ProjectId;
  readonly createOperationId: () => CodeOperationId;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly requestApproval?: (
    command: Parameters<CheckoutThreadClient["executeOperation"]>[0],
  ) => Promise<CodeApprovalId | undefined>;
  readonly scope: { readonly checkoutId: CodeCheckoutId; readonly threadId: ThreadId };
  readonly review?: CodePullRequestReview;
  readonly onNavigateThread?: () => void;
  readonly onNavigateWorktree?: () => void;
  readonly onOpenModeMenu?: () => void;
  readonly onRefresh?: () => void;
  /**
   * The checkout's Git state and where its branch goes, so creating the pull
   * request also commits what is staged and pushes the branch first. Absent,
   * the form only opens the pull request. Commit and push each keep the
   * person's approval the Git pane asks for.
   */
  readonly git?: {
    readonly observation: GitObservation;
    readonly deliveryBranch: string;
    readonly baseBranch: string;
    readonly remote: string;
    readonly createGitOperationId: () => CodeGitOperationId;
    /** Reads the checkout again, so the form's label follows what already ran. */
    readonly refresh?: () => Promise<void>;
    readonly requestApproval?: (
      command: Parameters<CheckoutThreadClient["executeOperation"]>[0],
    ) => Promise<CodeApprovalId | undefined>;
  };
  /**
   * Where this thread's Browser proof can be read. Absent on a host that keeps
   * none; the pull request form then offers no choice about it.
   */
  readonly browserProof?: {
    readonly client: BrowserAutomationClient;
    readonly threadId: BrowserThreadId;
    readonly hostBridge?: OctantHostBridge | undefined;
  };
}

export function CodePullRequestPane(props: CodePullRequestPaneProps) {
  if (props.review?.state === "observed") {
    return <ReviewWindow key={props.review.operationId} {...props} review={props.review} />;
  }
  if (props.review?.state === "unavailable") {
    return (
      <section aria-label="Pull request" className="code-delivery-pane code-pr-pane">
        <ReviewHeader {...(props.onRefresh === undefined ? {} : { onRefresh: props.onRefresh })} />
        <OctantAlert layout="row" tone="warning">
          {props.review.failureCode === "no-remote"
            ? "This checkout has no GitHub remote, so there is no pull request to observe or open. Add a GitHub remote to the repository, then retry."
            : "The linked pull request could not be observed from GitHub. Check GitHub authentication and retry."}
        </OctantAlert>
      </section>
    );
  }
  return <CreatePullRequest {...props} noLinkedPullRequest={props.review?.state === "none"} />;
}

function ReviewHeader(props: { readonly onRefresh?: () => void }) {
  return (
    <header className="code-delivery-pane__toolbar">
      <div>
        <span>Pull request</span>
        <h1>Review</h1>
      </div>
      {props.onRefresh === undefined ? null : (
        <OctantButton onClick={() => props.onRefresh?.()} size="sm" type="button" variant="ghost">
          Refresh observation
        </OctantButton>
      )}
    </header>
  );
}

function ReviewWindow(
  props: CodePullRequestPaneProps & { readonly review: CodePullRequestReviewObserved },
) {
  const display = useDiffDisplay();
  const { review } = props;
  const stale = (section: CodePullRequestReviewSection) => review.staleSections.includes(section);
  const waiting = review.ambiguous || review.freshness === "stale";
  const description = useEvidenceText(
    props.client,
    props.scope.threadId,
    review.operationId,
    review.description.contentId,
  );
  const diff = useEvidenceText(
    props.client,
    props.scope.threadId,
    review.operationId,
    review.diff.contentId,
  );

  return (
    <section aria-label="Pull request review" className="code-delivery-pane code-pr-review">
      <header className="code-delivery-pane__toolbar">
        <div>
          <span>
            Pull request <span data-forge-state={review.pullRequestState}>#{review.number}</span>
          </span>
          <h1>{review.title.length === 0 ? `Pull request #${review.number}` : review.title}</h1>
          <p className="code-pr-review__meta">
            <PullRequestStatePill state={review.pullRequestState} />
            <span>
              {review.headBranch} → {review.baseRepository}:{review.baseBranch}
            </span>
            {review.author.length === 0 ? null : <span>by {review.author}</span>}
          </p>
        </div>
        <div className="code-pr-review__actions">
          <a
            className="code-pr-review__github-link"
            href={review.url}
            rel="noreferrer"
            target="_blank"
          >
            Open on GitHub
          </a>
          {props.onNavigateThread === undefined ? null : (
            <OctantButton
              onClick={() => props.onNavigateThread?.()}
              size="sm"
              type="button"
              variant="ghost"
            >
              Open thread
            </OctantButton>
          )}
          {props.onNavigateWorktree === undefined ? null : (
            <OctantButton
              onClick={() => props.onNavigateWorktree?.()}
              size="sm"
              type="button"
              variant="ghost"
            >
              Go to worktree
            </OctantButton>
          )}
          {props.onRefresh === undefined ? null : (
            <OctantButton
              onClick={() => props.onRefresh?.()}
              size="sm"
              type="button"
              variant="ghost"
            >
              Refresh observation
            </OctantButton>
          )}
        </div>
      </header>

      <p className="code-pr-review__guardrail">
        Read-only review · merging, commenting, approving, requesting changes, and closing stay on
        GitHub.
      </p>

      {waiting ? (
        <OctantAlert layout="row" className="code-pr-review__waiting" tone="warning">
          <strong>Waiting on a fresh GitHub observation.</strong>
          <p>
            {review.freshness === "stale"
              ? "This is the last known GitHub metadata and may be out of date."
              : "Some sections could not be fully observed."}{" "}
            Stale GitHub metadata never marks delivery Done.
          </p>
        </OctantAlert>
      ) : null}

      {!waiting && !stale("diff") && diff.kind === "ready" ? (
        <NewTestSkipNotice diff={diff.text} truncated={review.diff.truncated === true} />
      ) : null}

      {review.matchesDeliveryBranch ? null : (
        <p className="code-pr-review__notice" role="note">
          This pull request does not match the thread’s branch.
        </p>
      )}

      <section aria-label="Pull request description" className="code-pr-review__section">
        <header className="code-pr-review__section-header">
          <h2>Description</h2>
          {stale("description") ? <StaleTag section="description" /> : null}
        </header>
        <EvidenceBlock label="description" state={description} empty="No description provided." />
      </section>

      <section aria-label="Pull request commits" className="code-pr-review__section">
        <header className="code-pr-review__section-header">
          <h2>Commits ({review.commits.length})</h2>
          {stale("commits") ? <StaleTag section="commits" /> : null}
        </header>
        {review.commits.length === 0 ? (
          <p role="status">No commits observed.</p>
        ) : (
          <ul className="code-pr-review__commits">
            {review.commits.map((commit) => (
              <li key={commit.oid}>
                <code>{commit.oid.slice(0, 12)}</code>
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
          <h2>Changed files ({review.files.length})</h2>
          {stale("files") ? <StaleTag section="files" /> : null}
        </header>
        {review.files.length === 0 ? (
          <p role="status">No changed files observed.</p>
        ) : (
          <ul className="code-pr-review__files">
            {review.files.map((file) => (
              <li key={file.path}>
                <FileGlyph path={display.text(file.path)} />
                <span className="code-pr-review__path">{display.text(file.path)}</span>
                <span className="code-pr-review__muted">
                  <DiffStat additions={file.additions} deletions={file.deletions} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Pull request checks" className="code-pr-review__section">
        <header className="code-pr-review__section-header">
          <h2>Checks ({review.checks.length})</h2>
          {stale("checks") ? <StaleTag section="checks" /> : null}
        </header>
        {review.checks.length === 0 ? (
          <p role="status">No checks observed.</p>
        ) : (
          <ul className="code-pr-review__checks">
            {review.checks.map((check, index) => (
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
        {review.diff.truncated === true ? (
          <p className="code-pr-review__notice" role="note">
            This diff is truncated and is not complete.
          </p>
        ) : null}
        <EvidenceBlock label="diff" state={diff} empty="No diff observed." pre />
      </section>

      <PullRequestConversation
        comments={review.comments}
        reviews={review.reviews}
        staleComments={stale("comments")}
        staleReviews={stale("reviews")}
      />
    </section>
  );
}

type EvidenceState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly text: string }
  | { readonly kind: "unavailable"; readonly message: string };

function EvidenceBlock(props: {
  readonly label: string;
  readonly state: EvidenceState;
  readonly empty: string;
  readonly pre?: boolean;
}) {
  const display = useDiffDisplay();
  if (props.state.kind === "loading") return <p role="status">Loading {props.label} evidence…</p>;
  if (props.state.kind === "unavailable")
    return (
      <OctantAlert layout="row" tone="warning">
        {props.state.message}
      </OctantAlert>
    );
  if (props.state.text.trim().length === 0) return <p role="status">{props.empty}</p>;
  return props.pre === true ? (
    <div className="code-pr-review__diff">
      <CodeBlock code={display.patch(props.state.text)} language="diff" />
    </div>
  ) : (
    <p className="code-pr-review__description">{props.state.text}</p>
  );
}

function useEvidenceText(
  client: Pick<CheckoutThreadClient, "operationContent">,
  threadId: ThreadId,
  operationId: CodeOperationId,
  contentId: CodeEvidenceContentId,
): EvidenceState {
  const [state, setState] = useState<EvidenceState>({ kind: "loading" });
  const generation = useRef(0);
  useEffect(() => {
    const request = ++generation.current;
    let active = true;
    setState({ kind: "loading" });
    void client
      .operationContent(threadId, operationId, contentId)
      .then((bytes) => {
        let text: string;
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          throw new Error("Evidence is not valid UTF-8.");
        }
        if (active && request === generation.current) setState({ kind: "ready", text });
      })
      .catch((error: unknown) => {
        if (!active || request !== generation.current) return;
        setState({
          kind: "unavailable",
          message:
            error instanceof Error && error.message.trim().length > 0
              ? error.message
              : "Evidence is unavailable.",
        });
      });
    return () => {
      active = false;
      generation.current += 1;
    };
  }, [client, contentId, operationId, threadId]);
  return state;
}

function StaleTag(props: { readonly section: string }) {
  return (
    <span className="code-pr-review__stale" role="note">
      Stale · {props.section} could not be refreshed from GitHub
    </span>
  );
}

function CreatePullRequest(
  props: CodePullRequestPaneProps & { readonly noLinkedPullRequest: boolean },
) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [result, setResult] = useState<PullRequestResult>();
  const [failure, setFailure] = useState<string>();
  const [suggesting, setSuggesting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [includeProof, setIncludeProof] = useState(false);
  const [proof, setProof] = useState<ProofState>({ kind: "idle" });
  const [proofSaved, setProofSaved] = useState<string>();
  // The captures, oldest first, as they were when the files were saved. The
  // section names files by position, so a changed list would name the wrong ones.
  const [savedCaptureIds, setSavedCaptureIds] = useState<ReadonlyArray<string>>();
  const proofSource = props.browserProof;
  const proofBridge = proofSource?.hostBridge ?? getInjectedHostBridge();
  const [projectOnGitlab, setProjectOnGitlab] = useState(false);
  const queryPullRequests = props.client.queryProjectPullRequests;
  const projectId = props.projectId;
  const threadId = props.scope.threadId;
  useEffect(() => {
    setProjectOnGitlab(false);
    if (queryPullRequests === undefined || projectId === undefined) return;
    let live = true;
    queryPullRequests
      .call(props.client, { version: 1, threadId, forges: ["gitlab"] })
      .then((view) => {
        if (live) setProjectOnGitlab(onGitlab(view, projectId));
      })
      // An unread connection leaves GitHub's words, as before.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [props.client, queryPullRequests, projectId, threadId]);
  const gitlab =
    projectOnGitlab || (result !== undefined && "forge" in result && result.forge === "gitlab");

  /**
   * Read the thread's Browser proof. It runs only after the person turned the
   * choice on, and again when they create the pull request, so the section
   * carries the steps as they stand then.
   */
  const readProof = async (): Promise<ProofState> => {
    const listSteps = proofSource?.client.listSteps;
    const listCaptures = proofSource?.client.listCaptures;
    if (proofSource === undefined || listSteps === undefined || listCaptures === undefined) {
      return { kind: "unavailable", message: "Browser proof is not available on this computer." };
    }
    try {
      const [steps, captures] = await Promise.all([
        listSteps.call(proofSource.client, { threadId: proofSource.threadId }),
        listCaptures.call(proofSource.client, { threadId: proofSource.threadId }),
      ]);
      return { kind: "ready", steps: steps.steps, captures: captures.captures };
    } catch (error) {
      return {
        kind: "unavailable",
        message:
          error instanceof BrowserAutomationClientFailure && error.category === "unauthorized"
            ? "Browser proof can be attached only from a window on this computer."
            : "Browser proof could not be read. Try again, or create the pull request without it.",
      };
    }
  };

  const chooseProof = async (checked: boolean) => {
    setIncludeProof(checked);
    setProofSaved(undefined);
    if (!checked) {
      setProof({ kind: "idle" });
      return;
    }
    setProof({ kind: "loading" });
    setProof(await readProof());
  };

  const saveProofScreenshots = async () => {
    if (proofSource === undefined || proof.kind !== "ready") return;
    setProofSaved(undefined);
    try {
      const result = await saveBrowserProofScreenshots({
        client: proofSource.client,
        threadId: proofSource.threadId,
        captures: proof.captures,
        bridge: proofBridge,
      });
      setProofSaved(browserProofSaveMessage(result, proof.captures));
      setSavedCaptureIds(
        result.kind === "saved"
          ? browserProofCaptureOrder(proof.captures).map((capture) => String(capture.captureId))
          : undefined,
      );
    } catch (error) {
      setFailure(
        error instanceof Error && error.message.length > 0
          ? error.message
          : "The screenshots could not be saved.",
      );
    }
  };

  /**
   * Ask the thread's provider to describe the branch's change. Reading a diff
   * and writing prose changes nothing, so this needs no approval; opening the
   * pull request stays a separate, deliberate action on edited text.
   */
  const suggest = async () => {
    setFailure(undefined);
    setSuggesting(true);
    try {
      const draft = await props.client.executeOperation({
        kind: "draft-git-text",
        operationId: props.createOperationId(),
        purpose: "pull-request",
        ...props.scope,
      });
      if (draft.kind === "operation-failed") setFailure(draft.failure.message);
      else if (
        draft.kind !== "git-draft-state" ||
        draft.state !== "completed" ||
        draft.title === undefined
      )
        setFailure("No pull request text was drafted. Write it yourself.");
      else {
        setTitle(draft.title);
        if (draft.body !== undefined) setBody(draft.body);
      }
    } catch {
      setFailure("Drafting pull request text failed. Write it yourself.");
    } finally {
      setSuggesting(false);
    }
  };

  const git = props.git;
  const staged =
    git?.observation.status.filter((entry) => entry.index !== " " && entry.index !== "?") ?? [];
  const leftOut = git?.observation.status.some((entry) => entry.worktree !== " ") === true;
  const pushes = (head: GitObservation["head"] | undefined) =>
    git !== undefined &&
    head?.kind === "branch" &&
    head.name === git.deliveryBranch &&
    head.name !== git.baseBranch;
  const willCommit = staged.length > 0;
  const willPush = pushes(git?.observation.head);
  const createLabel =
    willCommit && willPush
      ? "Commit, push and create pull request"
      : willCommit
        ? "Commit and create pull request"
        : willPush
          ? "Push and create pull request"
          : "Create pull request";

  /**
   * Commit what is staged and push the thread's branch, stopping at the first
   * step that does not complete and saying which steps already ran. Never
   * stages anything: the person chose what is staged in the Git pane. Each
   * step asks for the person's approval as the Git pane does. It reads the
   * checkout afresh first, because a retry after a commit that landed must not
   * send that commit again with the token it already used up.
   */
  const commitAndPush = async (finalBody: string): Promise<"ready" | "declined" | string> => {
    if (git === undefined) return "ready";
    const done: Array<string> = [];
    const stopped = (reason: string) => [...done, reason].join(" ");
    const approved = async (
      command: Parameters<CheckoutThreadClient["executeOperation"]>[0],
    ): Promise<
      | { readonly kind: "full-access" }
      | { readonly kind: "approved"; readonly approvalId: CodeApprovalId }
      | "declined"
      | "plan"
      | "unavailable"
    > => {
      if (props.executionPolicy === "full-access") return { kind: "full-access" };
      if (props.executionPolicy === "plan") return "plan";
      if (git.requestApproval === undefined) return "unavailable";
      const approvalId = await git.requestApproval(command);
      return approvalId === undefined ? "declined" : { kind: "approved", approvalId };
    };
    const notAuthorized = (answer: "declined" | "plan" | "unavailable", nothing: string) =>
      answer === "plan"
        ? stopped(`Plan access is read-only. ${nothing}`)
        : answer === "unavailable"
          ? stopped(`Approval is unavailable here, so ${nothing.toLowerCase()}`)
          : done.length === 0
            ? "declined"
            : stopped(nothing);
    const mutated = (result: CodeOperationResult, step: string) =>
      result.kind === "git-mutation-state" && result.state === "completed"
        ? undefined
        : result.kind === "operation-failed"
          ? `${step} failed: ${result.failure.message}`
          : result.kind === "git-mutation-state" &&
              result.state === "failed" &&
              result.detail !== undefined
            ? `${step} failed: ${result.detail}`
            : `${step} did not complete. Refresh the Git pane and retry.`;
    const observe = () =>
      props.client.executeOperation({
        kind: "observe-git",
        operationId: props.createOperationId(),
        gitOperationId: git.createGitOperationId(),
        maxDiffBytes: 1,
        ...props.scope,
      });
    const current = await observe();
    if (current.kind !== "git-observed") {
      return "The checkout's Git state could not be read, so nothing was committed or pushed.";
    }
    const nowStaged = current.status.filter((entry) => entry.index !== " " && entry.index !== "?");
    // The commit is the one the form named: if what is staged changed since
    // it was shown (an agent staged another file), nothing is committed.
    const named = (entries: ReadonlyArray<{ readonly path: string; readonly index: string }>) =>
      entries
        .map((entry) => `${entry.index}\0${entry.path}`)
        .sort()
        .join("\n");
    if (nowStaged.length > 0 && named(nowStaged) !== named(staged)) {
      return stopped(
        "What is staged changed since this form was shown, so nothing more was committed or pushed. Check the Git pane and try again.",
      );
    }
    if (nowStaged.length > 0) {
      const commit = {
        kind: "commit-git",
        operationId: props.createOperationId(),
        gitOperationId: git.createGitOperationId(),
        message: finalBody.trim().length === 0 ? title : `${title}\n\n${finalBody}`,
        stagedSummary: nowStaged as never,
        expectedStateToken: current.stateToken,
        ...props.scope,
      } as const;
      const authorization = await approved(commit);
      if (typeof authorization === "string") {
        return notAuthorized(authorization, "Nothing was committed or pushed.");
      }
      const failed = mutated(await props.client.executeOperation(commit), "The commit");
      if (failed !== undefined) return stopped(failed);
      done.push("Committed the staged files.");
    }
    const observed = nowStaged.length > 0 ? await observe() : current;
    if (observed.kind !== "git-observed") {
      return stopped("The checkout's Git state could not be read, so nothing was pushed.");
    }
    if (!pushes(observed.head) || observed.head.kind !== "branch") return "ready";
    const ref = `refs/heads/${observed.head.name}` as const;
    const push = {
      kind: "push-git",
      operationId: props.createOperationId(),
      gitOperationId: git.createGitOperationId(),
      remote: git.remote,
      localRef: ref,
      remoteRef: ref,
      expectedHeadOid: observed.head.oid,
      expectedStateToken: observed.stateToken,
      confirmation: { remote: git.remote, refspec: `${ref}:${ref}` },
      authorization: { kind: "full-access" },
      ...props.scope,
    } as const;
    const authorization = await approved(push);
    if (typeof authorization === "string") {
      return notAuthorized(authorization, "Nothing was pushed.");
    }
    const failed = mutated(
      await props.client.executeOperation({ ...push, authorization } as never),
      "The push",
    );
    if (failed !== undefined) return stopped(`${failed} No pull request was opened.`);
    done.push("Pushed the branch.");
    pushedBeforeOpen.current = done.join(" ");
    return "ready";
  };

  // What already ran before the pull request was opened, so a failed open
  // still says the branch is on the remote and a retry will not push it again.
  const pushedBeforeOpen = useRef<string | undefined>(undefined);
  const withPushedSteps = (message: string) =>
    pushedBeforeOpen.current === undefined ? message : `${pushedBeforeOpen.current} ${message}`;

  const create = async () => {
    if (creating) return;
    setCreating(true);
    setFailure(undefined);
    try {
      let finalBody = body;
      if (includeProof) {
        const current = await readProof();
        // Asked for and not readable: say so rather than open a pull request
        // that quietly lacks what the person chose to include.
        if (current.kind !== "ready") {
          setProof(current);
          if (current.kind === "unavailable") setFailure(current.message);
          return;
        }
        setProof(current);
        if (savedCaptureIds !== undefined) {
          const now = browserProofCaptureOrder(current.captures).map((capture) =>
            String(capture.captureId),
          );
          if (
            now.length !== savedCaptureIds.length ||
            now.some((id, i) => id !== savedCaptureIds[i])
          ) {
            setProofSaved(undefined);
            setSavedCaptureIds(undefined);
            setFailure(
              "The screenshots changed since you saved them. Save screenshots again, then create the pull request.",
            );
            return;
          }
        }
        finalBody = bodyWithBrowserProof(
          body,
          browserProofPullRequestSection(current.steps, current.captures),
        );
      }
      pushedBeforeOpen.current = undefined;
      const prepared = await commitAndPush(finalBody);
      if (prepared !== "ready") {
        if (prepared !== "declined") setFailure(prepared);
        return;
      }
      const operationId = props.createOperationId();
      const command = {
        kind: "create-pull-request",
        operationId,
        title,
        body: finalBody,
        authorization: { kind: "full-access" },
        ...props.scope,
      } as const;
      const asks = decidesCodeEffectsByApproval(props.executionPolicy);
      if (asks && props.requestApproval === undefined) {
        setFailure(withPushedSteps("Approval is unavailable here, so no pull request was opened."));
        return;
      }
      const approvalId = asks ? await props.requestApproval?.(command) : undefined;
      if (asks && approvalId === undefined) return;
      const next = await props.client.executeOperation({
        ...command,
        authorization:
          approvalId === undefined ? { kind: "full-access" } : { kind: "approved", approvalId },
      });
      if (next.kind === "pull-request-state") setResult(next);
      if (next.kind === "operation-failed") {
        setFailure(withPushedSteps(next.failure.message));
      }
    } catch {
      setFailure(
        withPushedSteps(
          gitlab
            ? "Merge request command failed. Retry, and confirm glab is installed and signed in to this Project's GitLab."
            : "Pull request command failed. Retry, and confirm the GitHub CLI is installed and signed in.",
        ),
      );
    } finally {
      setCreating(false);
      // The commit or push may have run; the button and its label read the
      // checkout as it is now.
      void git?.refresh?.();
    }
  };

  return (
    <section aria-label="Pull request" className="code-delivery-pane code-pr-pane">
      <header className="code-delivery-pane__toolbar">
        <div>
          <span>Pull request</span>
          <h1>New pull request</h1>
        </div>
        <p>Creates the pull request · merge from its review on this computer, after you confirm</p>
      </header>
      {props.noLinkedPullRequest ? (
        <p className="code-delivery-pane__notice" role="status">
          No linked pull request yet.
        </p>
      ) : null}
      {result !== undefined && (result.state === "created" || result.state === "existing") ? (
        <div className="code-pr-pane__result">
          <strong>
            {result.forge === "gitlab"
              ? result.state === "existing"
                ? "Existing merge request"
                : "Merge request created"
              : result.state === "existing"
                ? "Existing pull request"
                : "Pull request created"}
          </strong>
          <span>
            {result.headBranch} → {result.baseBranch}
          </span>
          <a href={result.url} rel="noreferrer" target="_blank">
            {result.forge === "gitlab"
              ? `Open merge request !${String(result.number)}`
              : `Open pull request #${String(result.number)}`}
          </a>
        </div>
      ) : null}
      {props.executionPolicy === "plan" ? (
        <div className="code-delivery-pane__notice code-delivery-pane__notice--row">
          <p>Plan access is read-only. Pull request creation is unavailable.</p>
          {props.onOpenModeMenu === undefined ? null : (
            <OctantButton
              onClick={props.onOpenModeMenu}
              size="sm"
              type="button"
              variant="secondary"
            >
              Change access
            </OctantButton>
          )}
        </div>
      ) : (
        <div className="code-pr-pane__form">
          <label className="code-delivery-pane__field">
            Pull request title
            <OctantInput value={title} onChange={(event) => setTitle(event.target.value)} />
          </label>
          <label className="code-delivery-pane__field">
            Pull request body
            <OctantTextarea value={body} onChange={(event) => setBody(event.target.value)} />
          </label>
          {proofSource === undefined ? null : (
            <div className="code-pr-pane__proof">
              <label className="code-pr-pane__proof-choice">
                <OctantCheckbox
                  checked={includeProof}
                  onChange={(event) => void chooseProof(event.currentTarget.checked)}
                />
                Include Browser proof
              </label>
              {proof.kind === "loading" ? <p role="status">Reading the Browser proof…</p> : null}
              {proof.kind === "unavailable" ? (
                <OctantAlert layout="row" tone="warning">
                  {proof.message}
                </OctantAlert>
              ) : null}
              {proof.kind === "ready" ? (
                <p className="code-delivery-pane__notice" role="status">
                  {proof.steps.length === 0
                    ? "This thread has no Browser steps to include."
                    : `Adds a “Browser check” section with ${proof.steps.length} ${proof.steps.length === 1 ? "step" : "steps"} to the description. Screenshots are not uploaded: save them to a folder and drag them in.`}
                </p>
              ) : null}
              {proof.kind === "ready" &&
              proof.captures.length > 0 &&
              canSaveBrowserProofScreenshots(proofBridge) ? (
                <OctantButton
                  onClick={() => void saveProofScreenshots()}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {browserProofSaveLabel(proof.captures)}
                </OctantButton>
              ) : null}
              {proofSaved === undefined ? null : <p role="status">{proofSaved}</p>}
            </div>
          )}
          <OctantButton
            disabled={suggesting}
            onClick={() => void suggest()}
            size="sm"
            type="button"
            variant="ghost"
          >
            {suggesting ? "Drafting…" : "Suggest title and description"}
          </OctantButton>
          <OctantButton
            disabled={creating || title.trim().length === 0}
            onClick={() => void create()}
            size="sm"
            type="button"
            variant="secondary"
          >
            {creating ? "Creating pull request…" : createLabel}
          </OctantButton>
          {leftOut ? (
            <p className="code-delivery-pane__notice" role="status">
              Only staged files are committed. Unstaged and untracked files are left out.
            </p>
          ) : null}
        </div>
      )}
      {result?.state === "unavailable" || result?.state === "failed" ? (
        <OctantAlert layout="row" tone="warning">
          {gitlab
            ? `Merge request creation is ${result.state}. Confirm glab is installed and signed in to this Project's GitLab, then retry.`
            : result.state === "unavailable" && result.failureCode === "no-remote"
              ? "This checkout has no GitHub remote, so there is nowhere to open a pull request. Add a GitHub remote to the repository, then retry."
              : `Pull request creation is ${result.state}. Confirm the GitHub CLI is installed and signed in and that this thread uses a GitHub repository.`}
        </OctantAlert>
      ) : null}
      {failure === undefined ? null : (
        <OctantAlert layout="row" tone="warning">
          {failure}
        </OctantAlert>
      )}
    </section>
  );
}

/** Whether the view names the Project's repository as GitLab's, signed in or not. */
function onGitlab(view: CodeProjectPullRequestView, projectId: ProjectId): boolean {
  const project = view.projects.find((entry) => String(entry.projectId) === String(projectId));
  if (project === undefined) return false;
  return project.kind === "connected"
    ? project.forge === "gitlab"
    : project.signedOut?.forge === "gitlab";
}
