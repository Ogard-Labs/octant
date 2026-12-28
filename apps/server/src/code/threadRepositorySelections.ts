import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeThreadRepositoriesSelected,
  decodeThreadRepositoryResult,
  MAX_CHECKOUT_THREAD_LINKED_CHECKOUTS,
  type CheckoutThreadCommand,
  type CheckoutThreadFailure,
  type CodeSelectedRepository,
  type ThreadWithCheckout,
  type ThreadRepositoriesSelected,
  type ThreadRepositoryCommand,
  type ThreadRepositoryResult,
  type Project,
  type WindowId,
} from "@octant/contracts";
import { authorizeCodeOperation } from "@octant/domain/checkout-thread-policy";
import type { CodeFileOperationPort } from "./codeFileService";
import type { GitScopedDiffResult } from "./gitObservationPort";
import {
  threadRepositoryDiffDigest,
  type updateThreadRepositoryIndex,
} from "./threadRepositoryDiff";
import type { ThreadRepositoryActivity } from "./threadRepositoryActivity";
import { executeSelectedFile, type SaveSelectedFile } from "./threadRepositoryFiles";
import { extraFolderRefusal, projectExtraFolderRoots } from "@octant/domain";
import { BindingReceiptError, type BindingReceiptStorePort } from "../bindingReceiptStore";
import type { Journal } from "../persistence/journal";
import {
  observeThreadFolder,
  selectedRootCurrent,
  threadRepositoryIdentityMatches,
  type ThreadRepositoryIdentity,
} from "./threadRepositoryIdentity";

export const REPOSITORY_SELECTION_STREAM = "checkout-repositories";
export const REPOSITORIES_SELECTED = "thread.repositories-selected@1";

export function isThreadRepositoryCommand(
  command: CheckoutThreadCommand,
): command is ThreadRepositoryCommand {
  return (
    command.kind === THREAD_COMMAND.checkout.readRepositories ||
    command.kind === THREAD_COMMAND.checkout.selectFolder ||
    command.kind === THREAD_COMMAND.checkout.selectRepository ||
    command.kind === THREAD_COMMAND.checkout.removeRepository ||
    command.kind === THREAD_COMMAND.checkout.setRepositoryAccess ||
    command.kind === THREAD_COMMAND.checkout.setRepositoryAgentAccess ||
    command.kind === THREAD_COMMAND.checkout.updateRepositoryIndex ||
    command.kind === THREAD_COMMAND.checkout.openRepositoryFile ||
    command.kind === THREAD_COMMAND.checkout.saveRepositoryFile ||
    command.kind === THREAD_COMMAND.checkout.readRepositoryDiff
  );
}

export interface ThreadRepositoryPorts {
  readonly files?: CodeFileOperationPort;
  readonly updateIndex?: typeof updateThreadRepositoryIndex;
  readonly diff?: (
    root: string,
    scope: "staged" | "unstaged",
    signal: AbortSignal,
    current: () => boolean,
  ) => Promise<GitScopedDiffResult>;
  readonly canAccess: (windowId: WindowId, projectId: ThreadWithCheckout["projectId"]) => boolean;
  readonly receipts: Pick<BindingReceiptStorePort, "consume">;
  readonly homeDirectory: string;
  readonly latest: Journal["latestAggregateEvent"];
  readonly observe: (
    thread: ThreadWithCheckout,
    canonicalRoot: string,
    signal: AbortSignal,
    expected?: CodeSelectedRepository,
    candidates?: ReadonlyArray<CodeSelectedRepository>,
  ) => Promise<ThreadRepositoryIdentity | undefined>;
}

/** Pure journal read. A binding change cannot carry a selection to another checkout. */
export function selectedThreadRepositories(
  thread: ThreadWithCheckout,
  latest: ThreadRepositoryPorts["latest"],
) {
  const event = latest({ aggregateType: REPOSITORY_SELECTION_STREAM, aggregateId: thread.id });
  if (event === undefined) return { version: 0, repositories: [] };
  if (event.eventName !== REPOSITORIES_SELECTED || String(event.aggregateId) !== thread.id)
    throw new Error("Unexpected repository selection event.");
  const stored = decodeThreadRepositoriesSelected(event.payload);
  if (stored.threadId !== thread.id || stored.threadVersion > thread.version)
    throw new Error("Repository selection does not match the thread.");
  const ids = new Set(stored.repositories.map((entry) => entry.checkoutId));
  if (
    ids.size !== stored.repositories.length ||
    stored.repositories.some(
      (entry) =>
        !grantAllowed(entry.fileAccess, entry.agentAccess) ||
        (entry.plainFolder && entry.worktreeOf !== undefined) ||
        (entry.worktreeOf !== undefined &&
          !stored.repositories.some(
            (parent) =>
              !parent.plainFolder &&
              parent.checkoutId === entry.worktreeOf &&
              parent.repositoryId === entry.repositoryId &&
              parent.worktreeOf === undefined,
          )),
    )
  )
    throw new Error("Invalid repository access snapshot.");
  const matches =
    stored.projectId === thread.projectId &&
    stored.bindingRevisionId === thread.bindingRevisionId &&
    stored.primaryCheckoutId === thread.checkoutId;
  return { version: event.aggregateVersion, repositories: matches ? stored.repositories : [] };
}

type CheckoutProject = Extract<Project, { type: typeof THREAD_ROUTE.checkout }>;

function grantAllowed(
  files: CodeSelectedRepository["fileAccess"],
  agent: CodeSelectedRepository["agentAccess"],
) {
  return !agent || agent === "off" || files === "edit" || (files === "read" && agent === "read");
}

/** Agent actions are host-created and pinned to the grant at turn start. */
export async function executeThreadRepositoryCommand(input: {
  readonly thread: ThreadWithCheckout;
  readonly windowId: WindowId;
  readonly command: ThreadRepositoryCommand;
  readonly ports: ThreadRepositoryPorts;
  readonly signal: AbortSignal;
  readonly now: () => number;
  readonly activity: ThreadRepositoryActivity;
  readonly localOwner: boolean;
  readonly agentRevision?: number;
  readonly save: SaveSelectedFile;
  readonly current: () => {
    readonly project: CheckoutProject;
    readonly strict: boolean;
    readonly posture: ThreadWithCheckout["executionPolicy"];
  };
  readonly commit: (version: number, snapshot: ThreadRepositoriesSelected) => void;
  readonly failure: (category: CheckoutThreadFailure["category"], message: string) => Error;
}): Promise<ThreadRepositoryResult> {
  const { thread, command, ports, failure, signal } = input;
  const { project, strict, posture } = input.current();
  const { activity } = input;
  const stopping = () => activity.stopping(thread.id);
  const run = <T>(work: (signal: AbortSignal) => Promise<T>) => {
    if (stopping()) throw failure("waiting", "Previous repository access is still stopping.");
    return activity.run(thread.id, input.windowId, signal, work);
  };
  const { version, repositories } = selectedThreadRepositories(thread, ports.latest);
  const agent = input.agentRevision !== undefined;
  if (
    !input.localOwner &&
    !agent &&
    (command.kind === THREAD_COMMAND.checkout.selectFolder ||
      ("checkoutId" in command &&
        repositories.some((entry) => entry.checkoutId === command.checkoutId && entry.plainFolder)))
  )
    throw failure("unauthorized", "Only the desktop owner can manage attached folders.");
  if (
    agent &&
    (input.agentRevision !== version ||
      (command.kind !== THREAD_COMMAND.checkout.saveRepositoryFile &&
        command.kind !== THREAD_COMMAND.checkout.openRepositoryFile &&
        command.kind !== THREAD_COMMAND.checkout.readRepositoryDiff))
  )
    throw failure("unauthorized", "The agent's repository access has changed.");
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
  const refused = (entry: CodeSelectedRepository) =>
    refusal(
      entry.canonicalRoot,
      repositories.filter((other) => other !== entry),
    );
  const refusalFor = (entry: CodeSelectedRepository) => {
    const parent = repositories.find((other) => other.checkoutId === entry.worktreeOf);
    return refused(entry) ?? (parent && refused(parent));
  };
  const observe = async (selected: CodeSelectedRepository, active: AbortSignal) => {
    active.throwIfAborted();
    return selected.plainFolder
      ? observeThreadFolder(thread, selected.canonicalRoot)
      : ports.observe(thread, selected.canonicalRoot, active, selected, repositories);
  };
  if (command.kind === THREAD_COMMAND.checkout.readRepositories) {
    const entries = [];
    for (const selected of repositories) {
      if (selected.plainFolder && !input.localOwner) continue;
      const { canonicalRoot, checkoutId, repositoryId } = selected;
      const permitted = refusalFor(selected) === undefined;
      const observed =
        permitted && !stopping() ? await run((active) => observe(selected, active)) : undefined;
      assertCurrent();
      entries.push({
        canonicalRoot,
        checkoutId,
        repositoryId,
        ...(selected.plainFolder ? { plainFolder: true } : {}),
        fileAccess: selected.fileAccess ?? "inspect",
        ...(selected.agentAccess === undefined ? {} : { agentAccess: selected.agentAccess }),
        ...(selected.worktreeOf === undefined ? {} : { worktreeOf: selected.worktreeOf }),
        ...(observed !== undefined && threadRepositoryIdentityMatches(selected, observed)
          ? { head: observed.head }
          : {}),
      });
    }
    return decodeThreadRepositoryResult({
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
  if (command.kind === THREAD_COMMAND.checkout.removeRepository) {
    // Never reopen the folder being removed. It can already be missing or replaced.
    next = repositories.filter(
      (entry) => entry.checkoutId !== command.checkoutId && entry.worktreeOf !== command.checkoutId,
    );
    if (next.length === repositories.length)
      throw failure("invalid", "This repository is not selected on the thread.");
  } else if (
    command.kind !== THREAD_COMMAND.checkout.selectRepository &&
    command.kind !== THREAD_COMMAND.checkout.selectFolder
  ) {
    const selected = repositories.find((repo) => repo.checkoutId === command.checkoutId);
    if (selected === undefined)
      throw failure("invalid", "This repository is not selected on the thread.");
    const access = selected.fileAccess ?? "inspect";
    const grant = selected.agentAccess ?? "off";
    const change = command.kind === THREAD_COMMAND.checkout.setRepositoryAccess;
    const changeAgent = command.kind === THREAD_COMMAND.checkout.setRepositoryAgentAccess;
    const updateIndex = command.kind === THREAD_COMMAND.checkout.updateRepositoryIndex;
    if (
      selected.plainFolder &&
      (command.kind === THREAD_COMMAND.checkout.readRepositoryDiff || updateIndex)
    )
      throw failure("unavailable", "Git actions require a repository.");
    if (
      changeAgent &&
      (!grantAllowed(access, command.agentAccess) || grant === command.agentAccess)
    )
      throw failure("invalid", "Choose a different agent grant within your file access.");
    if (change && access === command.fileAccess)
      throw failure("invalid", "This repository already has that access.");
    const downgrade =
      (change &&
        (command.fileAccess === "inspect" ||
          (access === "edit" && command.fileAccess === "read"))) ||
      (changeAgent &&
        (command.agentAccess === "off" || (grant === "edit" && command.agentAccess === "read")));
    if (!downgrade) {
      const edit = change
        ? command.fileAccess === "edit"
        : changeAgent
          ? command.agentAccess === "edit"
          : updateIndex || command.kind === THREAD_COMMAND.checkout.saveRepositoryFile;
      const policy = authorizeCodeOperation({
        actor: "local-user",
        posture,
        operation: updateIndex
          ? command.scope === "staged"
            ? "unstage"
            : "stage"
          : edit
            ? "edit"
            : "read",
        initiator: agent ? "agent" : "user",
      }).decision;
      // A person confirms a reviewed diff in a second command. The tool adapter
      // handles per-call agent prompts before it can dispatch a save.
      if (
        (!change && (access === "inspect" || (edit && access !== "edit"))) ||
        (agent && (grant === "off" || (edit && grant !== "edit"))) ||
        (updateIndex && !input.localOwner) ||
        (policy !== "allow" && !(policy === "prompt" && (agent || updateIndex)))
      )
        throw failure("unauthorized", "This action exceeds the thread or repository access.");
      const reason = refusalFor(selected);
      if (reason !== undefined) throw failure("unauthorized", reason);
      const result = await run(async (active) => {
        const observed = await observe(selected, active);
        assertCurrent();
        if (active.aborted || !threadRepositoryIdentityMatches(selected, observed))
          throw failure("stale", "The selected checkout changed. Select it again.");
        if (change || changeAgent) return undefined;
        const current = () => {
          try {
            assertCurrent();
            return !active.aborted && selectedRootCurrent(selected, repositories);
          } catch {
            return false;
          }
        };
        if (command.kind === THREAD_COMMAND.checkout.readRepositoryDiff || updateIndex) {
          if (selected.worktreeOf !== undefined)
            throw failure("unavailable", "Linked worktrees support file access only.");
          const review = {
            windowId: input.windowId,
            threadId: thread.id,
            checkoutId: selected.checkoutId,
            threadVersion: thread.version,
            selectionVersion: version,
            scope: command.scope,
          };
          if (updateIndex) {
            const digest = activity.consumeReview(command.indexReceipt, review, input.now());
            if (
              !digest ||
              !ports.updateIndex ||
              !current() ||
              !(await ports.updateIndex(
                selected.canonicalRoot,
                command.scope,
                digest,
                active,
                current,
              ))
            )
              throw failure(
                "stale",
                "The review expired or the changes are unavailable. Review the diff again.",
              );
            return decodeThreadRepositoryResult({
              kind: "thread-repository-index-updated",
              threadId: thread.id,
              checkoutId: selected.checkoutId,
              selectionVersion: version,
              scope: command.scope,
            });
          }
          if (!ports.diff || !current())
            throw failure("unavailable", "Repository diff is unavailable.");
          const changes = await ports.diff(selected.canonicalRoot, command.scope, active, current);
          if (!current() || changes.status !== "ready" || changes.paths.length > 4096)
            throw failure("unavailable", "Repository diff is unavailable.");
          return decodeThreadRepositoryResult({
            kind: "thread-repository-diff",
            threadId: thread.id,
            checkoutId: selected.checkoutId,
            selectionVersion: version,
            scope: command.scope,
            ...(input.localOwner &&
            !agent &&
            access === "edit" &&
            posture !== "plan" &&
            ports.updateIndex &&
            !changes.diff.truncated &&
            changes.paths.length &&
            changes.diff.text &&
            !/^(?:Binary files |GIT binary patch)/m.test(changes.diff.text)
              ? {
                  indexReceipt: activity.issueReview(
                    review,
                    threadRepositoryDiffDigest(command.scope, changes),
                    input.now(),
                  ),
                }
              : {}),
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
      if (result !== undefined) return decodeThreadRepositoryResult(result);
    }
    if (changeAgent) {
      next = repositories.map((entry) =>
        entry === selected ? { ...entry, agentAccess: command.agentAccess } : entry,
      );
    } else if (change) {
      next = repositories.map((entry) =>
        entry === selected
          ? {
              ...entry,
              fileAccess: command.fileAccess,
              ...(!grantAllowed(command.fileAccess, grant) ? { agentAccess: "off" as const } : {}),
            }
          : entry,
      );
    } else throw failure("unavailable", "Repository access is unavailable.");
  } else {
    if (stopping()) throw failure("waiting", "Previous repository access is still stopping.");
    const linked = thread.linkedCheckouts ?? [];
    if (repositories.length + linked.length >= MAX_CHECKOUT_THREAD_LINKED_CHECKOUTS)
      throw failure("invalid", "This thread has reached its folder and repository limit.");
    let canonicalRoot: string;
    try {
      canonicalRoot = ports.receipts.consume({
        receiptId: command.receiptId,
        authenticatedWindowId: input.windowId,
        projectType: THREAD_ROUTE.checkout,
        now: input.now(),
      }).canonicalRoot;
    } catch (error) {
      if (error instanceof BindingReceiptError) throw failure(error.category, error.message);
      throw error;
    }
    const reason = refusal(canonicalRoot, repositories);
    if (reason !== undefined) throw failure("invalid", reason);
    // A linked registration may read its main root during observation. Apply
    // today's folder policy to each possible parent before that first read.
    const candidates = repositories.filter(
      (entry) =>
        !entry.plainFolder && entry.worktreeOf === undefined && refused(entry) === undefined,
    );
    const plainFolder = command.kind === THREAD_COMMAND.checkout.selectFolder;
    const observed = await run(async (active) => {
      active.throwIfAborted();
      return plainFolder
        ? observeThreadFolder(thread, canonicalRoot)
        : ports.observe(thread, canonicalRoot, active, undefined, candidates);
    });
    assertCurrent();
    if (
      observed === undefined ||
      observed.canonicalRoot !== canonicalRoot ||
      !!observed.plainFolder !== plainFolder
    )
      throw failure(
        "unavailable",
        plainFolder
          ? "Choose an available folder outside a Git repository."
          : "Choose the root of an available Git repository.",
      );
    const { checkoutId, repositoryId, device, inode, worktreeOf } = observed;
    if (
      worktreeOf !== undefined &&
      !candidates.some(
        (parent) => parent.checkoutId === worktreeOf && parent.repositoryId === repositoryId,
      )
    )
      throw failure("invalid", "Select the main repository before adding a linked worktree.");
    if (
      checkoutId === thread.checkoutId ||
      repositoryId === thread.repositoryId ||
      repositories.some(
        (entry) =>
          entry.checkoutId === checkoutId ||
          (entry.repositoryId === repositoryId &&
            (worktreeOf === undefined || (entry.worktreeOf ?? entry.checkoutId) !== worktreeOf)),
      ) ||
      linked.some(
        (entry) => entry.checkoutId === checkoutId || entry.repositoryId === repositoryId,
      ) ||
      repositories.some((entry) => entry.device === device && entry.inode === inode)
    )
      throw failure("invalid", "This folder or repository is already on the thread.");
    next = [
      ...repositories,
      {
        canonicalRoot,
        checkoutId,
        repositoryId,
        device,
        inode,
        ...(plainFolder ? { plainFolder: true as const } : {}),
        ...(worktreeOf === undefined ? {} : { worktreeOf }),
      },
    ];
  }
  const snapshot = decodeThreadRepositoriesSelected({
    threadId: thread.id,
    threadVersion: thread.version,
    projectId: thread.projectId,
    bindingRevisionId: thread.bindingRevisionId,
    primaryCheckoutId: thread.checkoutId,
    repositories: next,
  });
  input.commit(version, snapshot);
  await activity.stop(thread.id);
  return decodeThreadRepositoryResult({
    kind: "thread-repositories-updated",
    threadId: thread.id,
    selectionVersion: version + 1,
    ...(stopping() ? { stopping: true } : {}),
  });
}
