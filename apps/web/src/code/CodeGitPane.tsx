import type { CodeClient } from "@octant/client-runtime/code-client";
import type { CodeCheckoutId, CodeGitOperationId, CodeThreadId } from "@octant/contracts/code";
import type { CodeOperationId, CodeOperationResult } from "@octant/contracts/code-operations";
import type { CodeApprovalId } from "@octant/contracts/code";
import type { CheckoutSubmodulesView } from "@octant/contracts/project-repositories";
import type { ProviderExecutionPolicy } from "@octant/contracts/providers";
import { decidesCodeEffectsByApproval } from "@octant/domain";
import { lazy, Suspense, useState } from "react";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantAlert } from "../ui/base/OctantAlert";
import { CodeRepositoryPicker } from "./CodeRepositoryPicker";
import type { CodeRepositoryOption } from "./threadRepositories";

const LazyCodeSubmodulesSection = lazy(() =>
  import("./CodeSubmodulesSection").then((module) => ({ default: module.CodeSubmodulesSection })),
);

type GitObservation = Extract<CodeOperationResult, { readonly kind: "git-observed" }>;
type ApprovalAction = "stage" | "unstage" | "discard" | "commit" | "pull" | "push";

/**
 * Git reports a two-character porcelain code. A person reads a word, so the
 * row shows one beside the code rather than asking the reader to know `??`.
 */
function gitStatusLabel(index: string, worktree: string): string {
  if (index === "?" || worktree === "?") return "Untracked";
  if (index === "U" || worktree === "U") return "Conflict";
  if (index === "R") return "Renamed";
  if (index === "A") return "Added";
  if (index === "D" || worktree === "D") return "Deleted";
  if (index === "M" && worktree === "M") return "Staged and modified";
  if (index === "M") return "Staged";
  if (worktree === "M") return "Modified";
  return "Changed";
}

export interface CodeGitPaneProps {
  readonly client: Pick<CodeClient, "executeOperation">;
  readonly createGitOperationId: () => CodeGitOperationId;
  readonly createOperationId: () => CodeOperationId;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly observation: GitObservation;
  readonly onOpenModeMenu?: () => void;
  readonly onReviewPullRequest?: () => void;
  readonly requestApproval?: (
    command: Parameters<CodeClient["executeOperation"]>[0],
  ) => Promise<CodeApprovalId | undefined>;
  readonly scope: { readonly checkoutId: CodeCheckoutId; readonly threadId: CodeThreadId };
  /**
   * Whether the thread runs under Strict. A pull asks first only under
   * Strict below Full access; absent counts as Strict.
   */
  readonly strict?: boolean;
  /** Reachable Git repositories when this thread spans multiple repositories. */
  readonly repositories?: ReadonlyArray<CodeRepositoryOption>;
  readonly onSelectRepository?: (checkoutId: CodeCheckoutId) => void;
  /** Observed submodules and any initialization failure for the selected checkout. */
  readonly submodules?: CheckoutSubmodulesView;
  readonly onRetrySubmodules?: () => void;
  readonly retryingSubmodules?: boolean;
}

export function CodeGitPane(props: CodeGitPaneProps) {
  const [selected, setSelected] = useState<ReadonlyArray<string>>([]);
  const [commitMessage, setCommitMessage] = useState("");
  const [failure, setFailure] = useState<string>();
  const [lastResult, setLastResult] = useState<string>();
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [busy, setBusy] = useState(false);
  const livePaths = new Set<string>(props.observation.status.map((entry) => String(entry.path)));
  const activeSelected = selected.filter((path) => livePaths.has(path));
  const selectedPaths = new Set(activeSelected);
  const allSelected =
    props.observation.status.length > 0 &&
    activeSelected.length === props.observation.status.length;
  const staged = props.observation.status.filter(
    (entry) => entry.index !== " " && entry.index !== "?",
  );
  const head = props.observation.head;
  const remote = props.observation.upstream?.remote ?? props.observation.remotes[0]?.name;
  // Unstaging and discarding each answer to a different half of the status: one
  // needs the path to be in the index, the other needs it to be tracked at all.
  // A rename occupies two paths, and Git's pathspec applies only to the ones it
  // is given, so both sides travel together or the rename half-applies.
  type StatusEntry = (typeof props.observation.status)[number];
  const withRenameSource = (
    entries: ReadonlyArray<StatusEntry>,
  ): ReadonlyArray<StatusEntry["path"]> => [
    ...new Set(
      entries.flatMap((entry) =>
        entry.originalPath === undefined ? [entry.path] : [entry.path, entry.originalPath],
      ),
    ),
  ];
  const selectedStaged = withRenameSource(staged.filter((entry) => selectedPaths.has(entry.path)));
  const selectedTracked = withRenameSource(
    props.observation.status.filter(
      (entry) => entry.index !== "?" && entry.worktree !== "?" && selectedPaths.has(entry.path),
    ),
  );

  const authorization = async (command: Parameters<CodeClient["executeOperation"]>[0]) => {
    if (props.executionPolicy === "full-access") return { kind: "full-access" } as const;
    // The person's own pull is fast-forward only and needs no card outside
    // Strict (maintainer decision, 2026-12-07); the host checks the same.
    if (command.kind === "pull-git" && props.strict === false && props.executionPolicy !== "plan")
      return { kind: "full-access" } as const;
    if (!decidesCodeEffectsByApproval(props.executionPolicy)) return undefined;
    const approvalId = await props.requestApproval?.(command);
    return approvalId === undefined ? undefined : ({ kind: "approved", approvalId } as const);
  };

  const execute = async (
    action: ApprovalAction,
    exactScope: ReadonlyArray<string>,
    command: Parameters<CodeClient["executeOperation"]>[0],
  ) => {
    if (busy) return;
    setBusy(true);
    setFailure(undefined);
    setLastResult(undefined);
    try {
      const authority = await authorization(command);
      if (authority === undefined) return;
      const authorizedCommand =
        command.kind === "push-git" ? { ...command, authorization: authority } : command;
      const result = await props.client.executeOperation(authorizedCommand);
      const label = `${action.slice(0, 1).toUpperCase()}${action.slice(1)}`;
      if (result.kind === "operation-failed") setFailure(result.failure.message);
      else if (result.kind === "git-mutation-state" && result.state === "completed") {
        setLastResult(`${label} completed.`);
        if (action !== "push") setSelected([]);
        if (action === "commit") setCommitMessage("");
      } else if (result.kind === "git-mutation-state")
        setFailure(
          result.state === "rejected" && result.reason === "not-fast-forward"
            ? "Pull refused: this branch and its remote have both moved on. Merge or rebase it yourself; nothing was changed."
            : result.state === "rejected" && result.reason === "no-remote-branch"
              ? "Pull refused: the remote has no branch with this name."
              : result.state === "rejected" && result.reason === "identity-missing"
                ? `${label} needs an identity: set your name and email in Settings → Your profile, or add user.name and user.email to the checkout.`
                : result.state === "failed" && result.unconfirmed === true
                  ? `${label} may have reached the remote: the connection ended before Git confirmed it. Refresh to check the remote branch before pushing again.`
                  : result.state === "failed" && result.detail !== undefined
                    ? `${label} failed. ${result.detail}`
                    : `${label} ${result.state}. Refresh checkout state before retrying.`,
        );
      else {
        setLastResult(`${label} requested. Waiting for the checkout to refresh.`);
        if (action !== "push") setSelected([]);
      }
    } catch {
      setFailure("Git command failed. Refresh checkout state and retry.");
    } finally {
      setBusy(false);
    }
  };

  /**
   * Ask the thread's provider to describe the change it can already see.
   *
   * Drafting reads and writes nothing, so it needs no approval; the text lands
   * in the field for the user to edit, and the commit itself stays a separate,
   * deliberate action.
   */
  const suggest = async () => {
    setFailure(undefined);
    setLastResult(undefined);
    setSuggesting(true);
    try {
      const result = await props.client.executeOperation({
        kind: "draft-git-text",
        operationId: props.createOperationId(),
        purpose: "commit-message",
        ...props.scope,
      });
      if (result.kind === "operation-failed") setFailure(result.failure.message);
      else if (
        result.kind !== "git-draft-state" ||
        result.state !== "completed" ||
        result.title === undefined
      )
        setFailure("No commit message was drafted. Write one yourself.");
      else {
        const title = result.title;
        setCommitMessage(result.body === undefined ? title : `${title}\n\n${result.body}`);
      }
    } catch {
      setFailure("Drafting a commit message failed. Write one yourself.");
    } finally {
      setSuggesting(false);
    }
  };

  return (
    <section aria-label="Git delivery" className="code-delivery-pane code-git-pane">
      <header className="code-delivery-pane__toolbar">
        <div>
          <span>Git</span>
          <h1>Checkout changes</h1>
        </div>
        <div className="code-git-pane__toolbar-meta">
          {props.repositories !== undefined &&
          props.repositories.length > 1 &&
          props.onSelectRepository !== undefined ? (
            <CodeRepositoryPicker
              label="Repository"
              onSelect={props.onSelectRepository}
              repositories={props.repositories}
              selectedCheckoutId={props.scope.checkoutId}
            />
          ) : null}
          <p>
            {head.kind === "detached"
              ? "Detached HEAD"
              : head.kind === "unborn"
                ? `${head.name} (no commits yet)`
                : head.name}
          </p>
          {props.onReviewPullRequest === undefined ? null : (
            <OctantButton
              onClick={() => props.onReviewPullRequest?.()}
              size="sm"
              type="button"
              variant="ghost"
            >
              Review pull request
            </OctantButton>
          )}
        </div>
      </header>
      <ul className="code-git-pane__status">
        {props.observation.status.map((entry) => (
          <li
            className={
              props.executionPolicy === "plan"
                ? "code-git-pane__status-row"
                : "code-git-pane__status-row code-git-pane__status-row--selectable"
            }
            key={entry.path}
          >
            {props.executionPolicy === "plan" ? null : (
              <OctantCheckbox
                aria-label={`Select ${entry.path}`}
                checked={selectedPaths.has(entry.path)}
                onChange={(event) =>
                  setSelected((current) =>
                    event.target.checked
                      ? [...current, entry.path]
                      : current.filter((path) => path !== entry.path),
                  )
                }
              />
            )}
            <code>
              {entry.index}
              {entry.worktree}
            </code>
            <span className="code-git-pane__status-label">
              {gitStatusLabel(entry.index, entry.worktree)}
            </span>
            <span>{entry.path}</span>
          </li>
        ))}
      </ul>
      {props.executionPolicy === "plan" ? (
        <div className="code-delivery-pane__notice code-delivery-pane__notice--row">
          <p>Plan mode is read-only. Git mutation is unavailable.</p>
          {props.onOpenModeMenu === undefined ? null : (
            <OctantButton onClick={props.onOpenModeMenu} size="sm" type="button" variant="outline">
              Change mode
            </OctantButton>
          )}
        </div>
      ) : (
        <div className="code-git-pane__actions">
          {props.observation.status.length === 0 ? null : (
            <OctantButton
              disabled={busy}
              onClick={() =>
                setSelected(allSelected ? [] : props.observation.status.map((entry) => entry.path))
              }
              size="sm"
              type="button"
              variant="ghost"
            >
              {allSelected ? "Clear selection" : "Select all"}
            </OctantButton>
          )}
          <OctantButton
            disabled={busy || activeSelected.length === 0}
            onClick={() =>
              void execute("stage", activeSelected, {
                kind: "stage-git",
                operationId: props.createOperationId(),
                gitOperationId: props.createGitOperationId(),
                paths: activeSelected as [string, ...string[]] as never,
                expectedStateToken: props.observation.stateToken,
                ...props.scope,
              })
            }
            size="sm"
            type="button"
            variant="secondary"
          >
            Stage {activeSelected.length} {activeSelected.length === 1 ? "file" : "files"}
          </OctantButton>
          <OctantButton
            disabled={busy || selectedStaged.length === 0}
            onClick={() =>
              void execute("unstage", selectedStaged, {
                kind: "unstage-git",
                operationId: props.createOperationId(),
                gitOperationId: props.createGitOperationId(),
                paths: selectedStaged as never,
                expectedStateToken: props.observation.stateToken,
                ...props.scope,
              })
            }
            size="sm"
            type="button"
            variant="secondary"
          >
            Unstage {selectedStaged.length} {selectedStaged.length === 1 ? "file" : "files"}
          </OctantButton>
          {/* Discarding removes work no commit can bring back, so it asks once
              before it runs rather than relying on the approval prompt alone. */}
          <OctantButton
            disabled={busy || selectedTracked.length === 0}
            onClick={() => setConfirmingDiscard(true)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Discard {selectedTracked.length} {selectedTracked.length === 1 ? "file" : "files"}
          </OctantButton>
          <OctantDialogPresence>
            {confirmingDiscard ? (
              <OctantConfirmDialog
                title="Discard changes?"
                confirmLabel="Discard changes"
                cancelLabel="Keep changes"
                destructive
                onCancel={() => setConfirmingDiscard(false)}
                onConfirm={() => {
                  setConfirmingDiscard(false);
                  void execute("discard", selectedTracked, {
                    kind: "discard-git-changes",
                    operationId: props.createOperationId(),
                    gitOperationId: props.createGitOperationId(),
                    paths: selectedTracked as never,
                    expectedStateToken: props.observation.stateToken,
                    ...props.scope,
                  });
                }}
              >
                Discard uncommitted changes to {selectedTracked.length}{" "}
                {selectedTracked.length === 1 ? "file" : "files"}? This cannot be undone.
              </OctantConfirmDialog>
            ) : null}
          </OctantDialogPresence>
          <label className="code-delivery-pane__field">
            Commit message
            <OctantTextarea
              value={commitMessage}
              onChange={(event) => setCommitMessage(event.target.value)}
            />
          </label>
          <OctantButton
            disabled={suggesting || props.observation.status.length === 0}
            onClick={() => void suggest()}
            size="sm"
            type="button"
            variant="ghost"
          >
            {suggesting ? "Drafting…" : "Suggest commit message"}
          </OctantButton>
          <OctantButton
            disabled={busy || commitMessage.trim().length === 0 || staged.length === 0}
            onClick={() =>
              void execute(
                "commit",
                staged.map((entry) => entry.path),
                {
                  kind: "commit-git",
                  operationId: props.createOperationId(),
                  gitOperationId: props.createGitOperationId(),
                  message: commitMessage,
                  stagedSummary: staged as never,
                  expectedStateToken: props.observation.stateToken,
                  ...props.scope,
                },
              )
            }
            size="sm"
            type="button"
            variant="secondary"
          >
            Commit {staged.length} staged {staged.length === 1 ? "file" : "files"}
          </OctantButton>
          <OctantButton
            disabled={busy || head.kind !== "branch" || remote === undefined}
            onClick={() => {
              if (head.kind !== "branch" || remote === undefined) return;
              const localRef = `refs/heads/${head.name}` as const;
              const remoteRef = props.observation.upstream?.mergeRef ?? localRef;
              void execute("push", [`${remote} ${localRef}:${remoteRef}`], {
                kind: "push-git",
                operationId: props.createOperationId(),
                gitOperationId: props.createGitOperationId(),
                remote,
                localRef,
                remoteRef,
                expectedHeadOid: head.oid,
                expectedStateToken: props.observation.stateToken,
                confirmation: { remote, refspec: `${localRef}:${remoteRef}` },
                authorization: { kind: "full-access" },
                ...props.scope,
              } as never);
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            Push exact branch
          </OctantButton>
          <OctantButton
            disabled={busy || head.kind !== "branch"}
            onClick={() => {
              if (head.kind !== "branch") return;
              void execute("pull", [], {
                kind: "pull-git",
                operationId: props.createOperationId(),
                gitOperationId: props.createGitOperationId(),
                expectedHeadOid: head.oid,
                expectedStateToken: props.observation.stateToken,
                ...props.scope,
              });
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            Pull
          </OctantButton>
        </div>
      )}
      {failure === undefined ? null : (
        <OctantAlert layout="row" tone="warning">
          {failure}
        </OctantAlert>
      )}
      {lastResult === undefined ? null : <p role="status">{lastResult}</p>}
      {props.submodules !== undefined &&
      (props.submodules.submodules.length > 0 || props.submodules.initFailure !== undefined) ? (
        <Suspense fallback={null}>
          <LazyCodeSubmodulesSection
            view={props.submodules}
            {...(props.onRetrySubmodules === undefined
              ? {}
              : { onRetryInit: props.onRetrySubmodules })}
            {...(props.retryingSubmodules === undefined
              ? {}
              : { retrying: props.retryingSubmodules })}
          />
        </Suspense>
      ) : null}
    </section>
  );
}
