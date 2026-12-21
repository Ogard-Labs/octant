import {
  decodeCodeThreadRepositoriesSelected,
  decodeCodeThreadRepositoryResult,
  MAX_CODE_THREAD_LINKED_CHECKOUTS,
  type CodeCommand,
  type CodeFailure,
  type CodeSelectedRepository,
  type CodeThread,
  type CodeThreadRepositoriesSelected,
  type CodeThreadRepositoryCommand,
  type CodeThreadRepositoryResult,
  type Project,
  type WindowId,
} from "@octant/contracts";
import { authorizeCodeOperation } from "@octant/domain/code-policy";
import type { CodeFileOperationPort } from "./codeFileService";
import type { GitScopedDiffResult } from "./gitObservationPort";
import type { ThreadRepositoryActivity } from "./threadRepositoryActivity";
import { executeSelectedFile, type SaveSelectedFile } from "./threadRepositoryFiles";
import { extraFolderRefusal, projectExtraFolderRoots } from "@octant/domain";
import { BindingReceiptError, type BindingReceiptStorePort } from "../bindingReceiptStore";
import type { Journal } from "../persistence/journal";
import {
  selectedRootCurrent,
  threadRepositoryIdentityMatches,
  type ThreadRepositoryIdentity,
} from "./threadRepositoryIdentity";

export const REPOSITORY_SELECTION_STREAM = "code-thread-repositories";
export const REPOSITORIES_SELECTED = "code.thread-repositories-selected@1";

export function isThreadRepositoryCommand(
  command: CodeCommand,
): command is CodeThreadRepositoryCommand {
  return (
    command.kind === "read-code-thread-repositories" ||
    command.kind === "select-code-thread-repository" ||
    command.kind === "remove-code-thread-repository" ||
    command.kind === "set-code-thread-repository-access" ||
    command.kind === "open-code-thread-repository-file" ||
    command.kind === "save-code-thread-repository-file" ||
    command.kind === "read-code-thread-repository-diff"
  );
}

export interface ThreadRepositoryPorts {
  readonly files?: CodeFileOperationPort;
  readonly diff?: (
    root: string,
    scope: "staged" | "unstaged",
    signal: AbortSignal,
    current: () => boolean,
  ) => Promise<GitScopedDiffResult>;
  readonly canAccess: (windowId: WindowId, projectId: CodeThread["projectId"]) => boolean;
  readonly receipts: Pick<BindingReceiptStorePort, "consume">;
  readonly homeDirectory: string;
  readonly latest: Journal["latestAggregateEvent"];
  readonly observe: (
    thread: CodeThread,
    canonicalRoot: string,
    signal: AbortSignal,
    expected?: CodeSelectedRepository,
  ) => Promise<ThreadRepositoryIdentity | undefined>;
}

/** Pure journal read. A binding change cannot carry a selection to another checkout. */
export function selectedThreadRepositories(
  thread: CodeThread,
  latest: ThreadRepositoryPorts["latest"],
) {
  const event = latest({ aggregateType: REPOSITORY_SELECTION_STREAM, aggregateId: thread.id });
  if (event === undefined) return { version: 0, repositories: [] };
  if (event.eventName !== REPOSITORIES_SELECTED || String(event.aggregateId) !== thread.id)
    throw new Error("Unexpected repository selection event.");
  const stored = decodeCodeThreadRepositoriesSelected(event.payload);
  if (stored.threadId !== thread.id || stored.threadVersion > thread.version)
    throw new Error("Repository selection does not match the thread.");
  const matches =
    stored.projectId === thread.projectId &&
    stored.bindingRevisionId === thread.bindingRevisionId &&
    stored.primaryCheckoutId === thread.checkoutId;
  return { version: event.aggregateVersion, repositories: matches ? stored.repositories : [] };
}

type CodeProject = Extract<Project, { type: "code" }>;

/**
 * Only the person can inspect selections. These pins never become Project
 * folders, linked checkouts, provider roots or permissions on replay.
 */
export async function executeThreadRepositoryCommand(input: {
  readonly thread: CodeThread;
  readonly windowId: WindowId;
  readonly command: CodeThreadRepositoryCommand;
  readonly ports: ThreadRepositoryPorts;
  readonly signal: AbortSignal;
  readonly now: () => number;
  readonly activity: ThreadRepositoryActivity;
  readonly save: SaveSelectedFile;
  readonly current: () => {
    readonly project: CodeProject;
    readonly strict: boolean;
    readonly posture: CodeThread["executionPolicy"];
  };
  readonly commit: (version: number, snapshot: CodeThreadRepositoriesSelected) => void;
  readonly failure: (category: CodeFailure["category"], message: string) => Error;
}): Promise<CodeThreadRepositoryResult> {
  const { thread, command, ports, failure, signal } = input;
  const { project, strict, posture } = input.current();
  const { activity } = input;
  const stopping = () => activity.stopping(thread.id);
  const run = <T>(work: (signal: AbortSignal) => Promise<T>) => {
    if (stopping()) throw failure("waiting", "Previous repository access is still stopping.");
    return activity.run(thread.id, input.windowId, signal, work);
  };
  const { version, repositories } = selectedThreadRepositories(thread, ports.latest);
  const assertCurrent = () => {
    const live = input.current();
    if (
      project.version !== live.project.version ||
      strict !== live.strict ||
      posture !== live.posture ||
      selectedThreadRepositories(thread, ports.latest).version !== version
    )
      throw failure("stale", "The repository selection changed. Reload this thread.");
  };
  const refusal = (candidate: string, others: ReadonlyArray<CodeSelectedRepository>) =>
    extraFolderRefusal({
      mainRoot: project.binding.canonicalRoot,
      extraFolders: [
        ...projectExtraFolderRoots(project),
        ...others.map((entry) => entry.canonicalRoot),
      ],
      candidate,
      homeDirectory: ports.homeDirectory,
      strict,
    });
  if (command.kind === "read-code-thread-repositories") {
    const entries = [];
    for (const selected of repositories) {
      const { canonicalRoot, checkoutId, repositoryId } = selected;
      const permitted =
        refusal(
          canonicalRoot,
          repositories.filter((other) => other !== selected),
        ) === undefined;
      const observed =
        permitted && !stopping()
          ? await run((active) => ports.observe(thread, canonicalRoot, active, selected))
          : undefined;
      assertCurrent();
      entries.push({
        canonicalRoot,
        checkoutId,
        repositoryId,
        fileAccess: selected.fileAccess ?? "inspect",
        ...(observed !== undefined && threadRepositoryIdentityMatches(selected, observed)
          ? { head: observed.head }
          : {}),
      });
    }
    return decodeCodeThreadRepositoryResult({
      kind: "thread-repositories",
      threadId: thread.id,
      selectionVersion: version,
      repositories: entries,
      ...(stopping() ? { stopping: true } : {}),
    });
  }
  if (command.expectedSelectionVersion !== version)
    throw failure("stale", "The repository selection changed. Reload this thread.");
  let next: ReadonlyArray<CodeSelectedRepository>;
  if (command.kind === "remove-code-thread-repository") {
    // Never reopen the folder being removed. It can already be missing or replaced.
    next = repositories.filter((entry) => entry.checkoutId !== command.checkoutId);
    if (next.length === repositories.length)
      throw failure("invalid", "This repository is not selected on the thread.");
  } else if (command.kind !== "select-code-thread-repository") {
    const selected = repositories.find((repo) => repo.checkoutId === command.checkoutId);
    if (selected === undefined)
      throw failure("invalid", "This repository is not selected on the thread.");
    const access = selected.fileAccess ?? "inspect";
    const change = command.kind === "set-code-thread-repository-access";
    const downgrade =
      change &&
      (command.fileAccess === "inspect" || (access === "edit" && command.fileAccess === "read"));
    if (change && access === command.fileAccess)
      throw failure("invalid", "This repository already has that access.");
    if (!downgrade) {
      const edit = change
        ? command.fileAccess === "edit"
        : command.kind === "save-code-thread-repository-file";
      if (
        (!change && (access === "inspect" || (edit && access !== "edit"))) ||
        authorizeCodeOperation({
          actor: "local-user",
          posture,
          operation: edit ? "edit" : "read",
          initiator: "user",
        }).decision !== "allow"
      )
        throw failure("unauthorized", "This action exceeds the thread or repository access.");
      const reason = refusal(
        selected.canonicalRoot,
        repositories.filter((other) => other !== selected),
      );
      if (reason !== undefined) throw failure("unauthorized", reason);
      const result = await run(async (active) => {
        const observed = await ports.observe(thread, selected.canonicalRoot, active, selected);
        assertCurrent();
        if (active.aborted || !threadRepositoryIdentityMatches(selected, observed))
          throw failure("stale", "The selected checkout changed. Select it again.");
        if (command.kind === "set-code-thread-repository-access") return undefined;
        const current = () => {
          try {
            assertCurrent();
            return !active.aborted && selectedRootCurrent(selected);
          } catch {
            return false;
          }
        };
        if (command.kind === "read-code-thread-repository-diff") {
          if (!ports.diff || !current())
            throw failure("unavailable", "Repository diff is unavailable.");
          const changes = await ports.diff(selected.canonicalRoot, command.scope, active, current);
          if (!current() || changes.status !== "ready" || changes.paths.length > 4096)
            throw failure("unavailable", "Repository diff is unavailable.");
          return decodeCodeThreadRepositoryResult({
            kind: "thread-repository-diff",
            threadId: thread.id,
            checkoutId: selected.checkoutId,
            selectionVersion: version,
            scope: command.scope,
            paths: changes.paths,
            diff: changes.diff,
          });
        }
        if (!ports.files) throw failure("unavailable", "Repository file editing is unavailable.");
        return executeSelectedFile({
          command,
          selected,
          port: ports.files,
          current,
          failure,
          save: input.save,
        });
      });
      assertCurrent();
      if (result !== undefined) return decodeCodeThreadRepositoryResult(result);
    }
    if (command.kind !== "set-code-thread-repository-access")
      throw failure("unavailable", "Repository access is unavailable.");
    next = repositories.map((entry) =>
      entry === selected ? { ...entry, fileAccess: command.fileAccess } : entry,
    );
  } else {
    if (stopping()) throw failure("waiting", "Previous repository access is still stopping.");
    const linked = thread.linkedCheckouts ?? [];
    if (repositories.length + linked.length >= MAX_CODE_THREAD_LINKED_CHECKOUTS)
      throw failure("invalid", "This thread has reached its repository limit.");
    let canonicalRoot: string;
    try {
      canonicalRoot = ports.receipts.consume({
        receiptId: command.receiptId,
        authenticatedWindowId: input.windowId,
        projectType: "code",
        now: input.now(),
      }).canonicalRoot;
    } catch (error) {
      if (error instanceof BindingReceiptError) throw failure(error.category, error.message);
      throw error;
    }
    const reason = refusal(canonicalRoot, repositories);
    if (reason !== undefined) throw failure("invalid", reason);
    const observed = await run((active) => ports.observe(thread, canonicalRoot, active));
    assertCurrent();
    if (observed === undefined || observed.canonicalRoot !== canonicalRoot)
      throw failure("unavailable", "Choose the root of an available Git repository.");
    const { checkoutId, repositoryId, device, inode } = observed;
    if (
      checkoutId === thread.checkoutId ||
      repositoryId === thread.repositoryId ||
      [...linked, ...repositories].some(
        (entry) => entry.checkoutId === checkoutId || entry.repositoryId === repositoryId,
      ) ||
      repositories.some((entry) => entry.device === device && entry.inode === inode)
    )
      throw failure("invalid", "This repository is already on the thread.");
    next = [...repositories, { canonicalRoot, checkoutId, repositoryId, device, inode }];
  }
  const snapshot = decodeCodeThreadRepositoriesSelected({
    threadId: thread.id,
    threadVersion: thread.version,
    projectId: thread.projectId,
    bindingRevisionId: thread.bindingRevisionId,
    primaryCheckoutId: thread.checkoutId,
    repositories: next,
  });
  input.commit(version, snapshot);
  await activity.stop(thread.id);
  return decodeCodeThreadRepositoryResult({
    kind: "thread-repositories-updated",
    threadId: thread.id,
    selectionVersion: version + 1,
    ...(stopping() ? { stopping: true } : {}),
  });
}
