import "./code-git-pane.css";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { CodeCheckoutId, CodeGitOperationId } from "@octant/contracts/checkout-threads";
import type { CodeOperationId, CodeOperationResult } from "@octant/contracts/code-operations";
import type { CodeApprovalId } from "@octant/contracts/checkout-threads";
import type { CheckoutSubmodulesView } from "@octant/contracts/project-repositories";
import type { ProviderExecutionPolicy } from "@octant/contracts/providers";
import { decidesCodeEffectsByApproval } from "@octant/domain";
import { lazy, Suspense, useId, useState } from "react";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantIconButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { ArrowDown, GitBranch, RefreshCw, RotateCcw, Sparkles } from "../ui/icons";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantAlert } from "../ui/base/OctantAlert";
import { CodeRepositoryPicker } from "./CodeRepositoryPicker";
import { useDiffDisplay } from "./diffDisplayMask";
import { CodeGitFileDiff, useGitDiff } from "./CodeGitFileDiff";
import { FileChangeCounts, FileChangeMark, type FileChangeKind } from "./FileChangeMark";
import { FileGlyph } from "./FileGlyph";
import type { CodeRepositoryOption } from "./threadRepositories";

const LazyCodeSubmodulesSection = lazy(() =>
  import("./CodeSubmodulesSection").then((module) => ({ default: module.CodeSubmodulesSection })),
);

type GitObservation = Extract<CodeOperationResult, { readonly kind: "git-observed" }>;
type ApprovalAction = "stage" | "unstage" | "discard" | "commit" | "pull" | "push";

interface GitStatusCode {
  readonly index: string;
  readonly worktree: string;
}

/** Both sides of a merge changed the file and nobody has settled it yet. */
function isConflict({ index, worktree }: GitStatusCode): boolean {
  if (index === "U" || worktree === "U") return true;
  return index === worktree && (index === "A" || index === "D");
}

/**
 * Git reports a two-character porcelain code. The row draws the change's
 * letter and its name says the plain word; the code itself ("??", " M") is
 * not shown.
 */
function gitChange({ index, worktree }: GitStatusCode): FileChangeKind {
  if (isConflict({ index, worktree })) return "conflict";
  if (index === "?" || worktree === "?" || index === "A") return "created";
  if (index === "R" || index === "C") return "renamed";
  if (index === "D" || worktree === "D") return "deleted";
  return "modified";
}

const CHANGE_WORDS: Readonly<Record<FileChangeKind, string>> = {
  conflict: "conflict",
  created: "new",
  deleted: "deleted",
  modified: "changed",
  renamed: "renamed",
};

/** Git lists the path in the index. The host checks a commit against exactly these. */
function isInIndex(entry: GitStatusCode): boolean {
  return entry.index !== " " && entry.index !== "?";
}

/**
 * Part or all of the file's change goes into the next commit. A conflict does
 * not: Git holds both sides of it in the index and refuses to commit either,
 * until ticking the file says it is settled.
 */
function isStaged(entry: GitStatusCode): boolean {
  return isInIndex(entry) && !isConflict(entry);
}

/** All of the file's change is in the index, none left in the working folder. */
function isFullyStaged(entry: GitStatusCode): boolean {
  return isStaged(entry) && entry.worktree === " ";
}

export interface CodeGitPaneProps {
  /** Reading the observation's diff draws the chosen file's lines under the list. */
  readonly client: Pick<CheckoutThreadClient, "executeOperation"> &
    Partial<Pick<CheckoutThreadClient, "operationContent">>;
  readonly createGitOperationId: () => CodeGitOperationId;
  readonly createOperationId: () => CodeOperationId;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly observation: GitObservation;
  readonly onOpenModeMenu?: () => void;
  readonly onReviewPullRequest?: () => void;
  /** Reads the checkout's status again. */
  readonly onRefresh?: () => void;
  readonly requestApproval?: (
    command: Parameters<CheckoutThreadClient["executeOperation"]>[0],
  ) => Promise<CodeApprovalId | undefined>;
  readonly scope: { readonly checkoutId: CodeCheckoutId; readonly threadId: ThreadId };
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
  const display = useDiffDisplay();
  const messageId = useId();
  const [commitMessage, setCommitMessage] = useState("");
  const [failure, setFailure] = useState<string>();
  const [lastResult, setLastResult] = useState<string>();
  type StatusEntry = (typeof props.observation.status)[number];
  const [discarding, setDiscarding] = useState<StatusEntry>();
  const [suggesting, setSuggesting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shownPath, setShownPath] = useState<string>();
  const diff = useGitDiff({
    evidence: props.observation.diff,
    operationId: props.observation.operationId,
    read: props.client.operationContent,
    threadId: props.scope.threadId,
  });
  const staged = props.observation.status.filter(isStaged);
  const head = props.observation.head;
  const remote = props.observation.upstream?.remote ?? props.observation.remotes[0]?.name;
  // Unstaging and discarding each answer to a different half of the status: one
  // needs the path to be in the index, the other needs it to be tracked at all.
  // A rename occupies two paths, and Git's pathspec applies only to the ones it
  // is given, so both sides travel together or the rename half-applies.
  const withRenameSource = (
    entries: ReadonlyArray<StatusEntry>,
  ): ReadonlyArray<StatusEntry["path"]> => [
    ...new Set(
      entries.flatMap((entry) =>
        entry.originalPath === undefined ? [entry.path] : [entry.path, entry.originalPath],
      ),
    ),
  ];
  const authorization = async (
    command: Parameters<CheckoutThreadClient["executeOperation"]>[0],
  ) => {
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
    command: Parameters<CheckoutThreadClient["executeOperation"]>[0],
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
        if (action === "commit") setCommitMessage("");
      } else if (result.kind === "git-mutation-state")
        setFailure(
          result.state === "rejected" && result.reason === "not-fast-forward"
            ? "Pull refused: this branch and its remote have both moved on. Merge or rebase it yourself; nothing was changed."
            : result.state === "rejected" && result.reason === "no-remote-branch"
              ? "Pull refused: the remote has no branch with this name."
              : result.state === "rejected" && result.reason === "identity-missing"
                ? `${label} needs an identity: set your name and email in Settings → General, or add user.name and user.email to the checkout.`
                : result.state === "failed" && result.unconfirmed === true
                  ? `${label} may have reached the remote: the connection ended before Git confirmed it. Refresh to check the remote branch before pushing again.`
                  : result.state === "failed" && result.detail !== undefined
                    ? `${label} failed. ${result.detail}`
                    : `${label} ${result.state}. Refresh checkout state before retrying.`,
        );
      else {
        setLastResult(`${label} requested. Waiting for the checkout to refresh.`);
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

  const remoteName = remote;
  const pushCommand = (): Parameters<CheckoutThreadClient["executeOperation"]>[0] | undefined => {
    if (head.kind !== "branch" || remoteName === undefined) return undefined;
    const localRef = `refs/heads/${head.name}` as const;
    const remoteRef = props.observation.upstream?.mergeRef ?? localRef;
    return {
      kind: "push-git",
      operationId: props.createOperationId(),
      gitOperationId: props.createGitOperationId(),
      remote: remoteName,
      localRef,
      remoteRef,
      expectedHeadOid: head.oid,
      expectedStateToken: props.observation.stateToken,
      confirmation: { remote: remoteName, refspec: `${localRef}:${remoteRef}` },
      authorization: { kind: "full-access" },
      ...props.scope,
    } as never;
  };
  const pull = () => {
    if (head.kind !== "branch") return;
    void execute("pull", [], {
      kind: "pull-git",
      operationId: props.createOperationId(),
      gitOperationId: props.createGitOperationId(),
      expectedHeadOid: head.oid,
      expectedStateToken: props.observation.stateToken,
      ...props.scope,
    });
  };
  // A checkbox is the file's place in the next commit: ticking it stages the
  // file and clearing it unstages it, through the same operations and
  // approvals the separate Stage and Unstage buttons used. A dash is a file
  // only part of which is staged; pressing it stages the rest.
  const include = (entries: ReadonlyArray<StatusEntry>) => {
    const paths = entries.map((entry) => entry.path);
    if (paths.length === 0) return;
    void execute("stage", paths, {
      kind: "stage-git",
      operationId: props.createOperationId(),
      gitOperationId: props.createGitOperationId(),
      paths: paths as never,
      expectedStateToken: props.observation.stateToken,
      ...props.scope,
    });
  };
  const leaveOut = (entries: ReadonlyArray<StatusEntry>) => {
    const paths = withRenameSource(entries.filter(isStaged));
    if (paths.length === 0) return;
    void execute("unstage", paths, {
      kind: "unstage-git",
      operationId: props.createOperationId(),
      gitOperationId: props.createGitOperationId(),
      paths: paths as never,
      expectedStateToken: props.observation.stateToken,
      ...props.scope,
    });
  };
  const status = props.observation.status;
  const untracked = (entry: StatusEntry) => entry.index === "?" || entry.worktree === "?";
  // The pane shows one file's lines under the list: the one chosen, else the
  // first with lines to show (a file Git does not track has none).
  const shown =
    status.find((entry) => String(entry.path) === shownPath) ??
    status.find((entry) => !untracked(entry)) ??
    status[0];
  const readDiff = props.client.operationContent;
  // At the cut a file's own lines may be cut too, so its count would be low.
  const counted = new Map(
    (diff.cut ? diff.files.slice(0, -1) : diff.files)
      .filter((file) => !file.binary)
      .map((file) => [file.path, file] as const),
  );
  const everyIncluded = status.length > 0 && status.every(isFullyStaged);
  const discardPaths =
    discarding === undefined || discarding.index === "?" || discarding.worktree === "?"
      ? []
      : withRenameSource([discarding]);
  const plan = props.executionPolicy === "plan";
  // What a greyed Commit is waiting for, said under it.
  const commitNeeds =
    staged.length === 0
      ? commitMessage.trim().length === 0
        ? "Include a file and write a message to commit."
        : "Include a file to commit."
      : commitMessage.trim().length === 0
        ? "Write a message to commit."
        : undefined;
  const branchWords =
    head.kind === "detached"
      ? "Detached HEAD"
      : head.kind === "unborn"
        ? `${head.name} (no commits yet)`
        : head.name;

  return (
    <section aria-label="Git delivery" className="code-delivery-pane code-git-pane">
      {/* The pane's tab already says Git: the head is the branch and its
          actions, with no eyebrow or title saying it again. */}
      <header className="code-delivery-pane__toolbar">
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
          <p className="code-git-pane__branch">
            <GitBranch aria-hidden="true" size={16} />
            {branchWords}
          </p>
          {props.onReviewPullRequest === undefined ? null : (
            <OctantButton
              onClick={() => props.onReviewPullRequest?.()}
              type="button"
              variant="ghost"
            >
              Review pull request
            </OctantButton>
          )}
          {plan ? null : (
            <OctantTooltip label={remote === undefined ? "Pull" : `Pull from ${remote}`}>
              {/* A bare down arrow did not say what it would do. */}
              <OctantButton
                aria-label={remote === undefined ? "Pull" : `Pull from ${remote}`}
                disabled={busy || head.kind !== "branch"}
                onClick={pull}
                type="button"
                variant="ghost"
              >
                <ArrowDown aria-hidden="true" size={16} />
                Pull
              </OctantButton>
            </OctantTooltip>
          )}
          {props.onRefresh === undefined ? null : (
            <OctantTooltip label="Refresh changes">
              <OctantIconButton
                disabled={busy}
                label="Refresh changes"
                onClick={props.onRefresh}
                title=""
                type="button"
              >
                <RefreshCw aria-hidden="true" size={16} />
              </OctantIconButton>
            </OctantTooltip>
          )}
        </div>
      </header>
      {plan ? (
        <div className="code-delivery-pane__notice code-delivery-pane__notice--row">
          <p>Plan access is read-only. Git mutation is unavailable.</p>
          {props.onOpenModeMenu === undefined ? null : (
            <OctantButton onClick={props.onOpenModeMenu} type="button" variant="secondary">
              Change access
            </OctantButton>
          )}
        </div>
      ) : status.length === 0 && remote === undefined ? null : (
        <div className="code-git-pane__commit">
          {status.length === 0 ? null : (
            <>
              <div className="code-git-pane__message-head">
                <label htmlFor={messageId}>Commit message</label>
                <OctantButton
                  aria-label="Suggest a commit message"
                  disabled={suggesting}
                  onClick={() => void suggest()}
                  type="button"
                  variant="ghost"
                >
                  <Sparkles aria-hidden="true" size={16} />
                  {suggesting ? "Drafting…" : "Suggest"}
                </OctantButton>
              </div>
              <OctantTextarea
                id={messageId}
                placeholder="Describe the change"
                value={commitMessage}
                onChange={(event) => setCommitMessage(event.target.value)}
              />
            </>
          )}
          <div className="code-git-pane__answers">
            {/* With no remote there is nowhere to push: a greyed Push stood
                under a clean folder with nothing it could ever do.
                One answer leads at a time: Push does once all is committed. */}
            {remote === undefined ? null : (
              <OctantButton
                disabled={busy || head.kind !== "branch"}
                onClick={() => {
                  const command = pushCommand();
                  if (command === undefined) return;
                  void execute("push", [remote], command);
                }}
                type="button"
                variant={status.length === 0 ? "default" : "ghost"}
              >
                {`Push to ${remote}`}
              </OctantButton>
            )}
            {status.length === 0 ? null : (
              <OctantButton
                aria-describedby={commitNeeds === undefined ? undefined : `${messageId}-needs`}
                disabled={busy || commitNeeds !== undefined}
                onClick={() =>
                  void execute(
                    "commit",
                    staged.map((entry) => entry.path),
                    {
                      kind: "commit-git",
                      operationId: props.createOperationId(),
                      gitOperationId: props.createGitOperationId(),
                      message: commitMessage,
                      stagedSummary: props.observation.status.filter(isInIndex) as never,
                      expectedStateToken: props.observation.stateToken,
                      ...props.scope,
                    },
                  )
                }
                type="button"
                variant="default"
              >
                {staged.length === 0
                  ? "Commit"
                  : staged.length === 1
                    ? "Commit 1 file"
                    : `Commit ${staged.length} files`}
              </OctantButton>
            )}
          </div>
          {status.length === 0 || commitNeeds === undefined ? null : (
            <p className="oct-meta code-git-pane__needs" id={`${messageId}-needs`}>
              {commitNeeds}
            </p>
          )}
        </div>
      )}
      {failure === undefined ? null : (
        <OctantAlert layout="row" tone="warning">
          {failure}
        </OctantAlert>
      )}
      {lastResult === undefined ? null : <p role="status">{lastResult}</p>}
      {status.length === 0 ? (
        <OctantEmpty
          detail="The working folder matches the last commit."
          layout="line"
          title="Nothing to commit"
        />
      ) : (
        <div className="code-git-pane__changes">
          <div className="code-git-pane__changes-head">
            {plan ? null : (
              <OctantCheckbox
                aria-label={everyIncluded ? "Leave every file out" : "Include every file"}
                checked={everyIncluded}
                disabled={busy}
                indeterminate={staged.length > 0 && !everyIncluded}
                onChange={() =>
                  everyIncluded
                    ? leaveOut(status)
                    : include(status.filter((entry) => !isFullyStaged(entry)))
                }
              />
            )}
            <span className="oct-section-label">
              {status.length === 1 ? "1 changed file" : `${status.length} changed files`}
            </span>
            {plan ? null : (
              <span className="oct-meta code-git-pane__included">
                {staged.length === 0 ? "None included" : `${staged.length} included`}
              </span>
            )}
          </div>
          <ul aria-label="Changed files" className="code-git-pane__files">
            {status.map((entry) => {
              const change = gitChange(entry);
              const partly = isStaged(entry) && !isFullyStaged(entry);
              const word = `${CHANGE_WORDS[change]}${partly ? ", partly included" : ""}`;
              const lines = counted.get(String(entry.path));
              const path = display.text(entry.path);
              const slash = path.lastIndexOf("/");
              // No trailing slash: the folder is cut from its start (right to
              // left), where a trailing slash was drawn at the front ("/src").
              const folder = slash < 0 ? "" : path.slice(0, slash);
              const name = path.slice(slash + 1);
              return (
                <li className="code-git-pane__file" key={entry.path}>
                  {plan ? null : (
                    <OctantCheckbox
                      aria-label={`Include ${path}`}
                      checked={isFullyStaged(entry)}
                      disabled={busy}
                      indeterminate={partly}
                      onChange={(event) =>
                        event.target.checked ? include([entry]) : leaveOut([entry])
                      }
                    />
                  )}
                  <FileGlyph path={name} />
                  {readDiff === undefined ? (
                    <span className="code-git-pane__path" title={`${path} (${word})`}>
                      <span className="sr-only">{word}: </span>
                      <span className="code-git-pane__name">{name}</span>
                      {folder === "" ? null : (
                        <span className="code-git-pane__folder">{folder}</span>
                      )}
                    </span>
                  ) : (
                    <OctantButton
                      aria-current={entry === shown}
                      aria-label={`Show the changes in ${path} (${word})`}
                      className="code-git-pane__path"
                      onClick={() => setShownPath(String(entry.path))}
                      title={`${path} (${word})`}
                      type="button"
                      variant="bare"
                    >
                      <span className="code-git-pane__name">{name}</span>
                      {folder === "" ? null : (
                        <span className="code-git-pane__folder">{folder}</span>
                      )}
                    </OctantButton>
                  )}
                  {lines === undefined ? null : (
                    <FileChangeCounts additions={lines.additions} deletions={lines.deletions} />
                  )}
                  {plan || entry.index === "?" || entry.worktree === "?" ? null : (
                    <OctantTooltip label={`Discard changes to ${name}`}>
                      <OctantIconButton
                        className="code-git-pane__discard"
                        disabled={busy}
                        label={`Discard changes to ${path}`}
                        onClick={() => setDiscarding(entry)}
                        title=""
                        type="button"
                      >
                        <RotateCcw aria-hidden="true" size={16} />
                      </OctantIconButton>
                    </OctantTooltip>
                  )}
                  <FileChangeMark change={change} word={word} />
                </li>
              );
            })}
          </ul>
          {readDiff === undefined || shown === undefined ? null : (
            <CodeGitFileDiff diff={diff} path={String(shown.path)} untracked={untracked(shown)} />
          )}
        </div>
      )}
      {/* Discarding removes work no commit can bring back, so it asks once
          before it runs rather than relying on the approval prompt alone. */}
      <OctantDialogPresence>
        {discarding !== undefined ? (
          <OctantConfirmDialog
            title="Discard changes?"
            confirmLabel="Discard changes"
            cancelLabel="Keep changes"
            destructive
            onCancel={() => setDiscarding(undefined)}
            onConfirm={() => {
              setDiscarding(undefined);
              void execute("discard", discardPaths, {
                kind: "discard-git-changes",
                operationId: props.createOperationId(),
                gitOperationId: props.createGitOperationId(),
                paths: discardPaths as never,
                expectedStateToken: props.observation.stateToken,
                ...props.scope,
              });
            }}
          >
            Discard the uncommitted changes to {display.text(discarding.path)}? This cannot be
            undone.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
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
