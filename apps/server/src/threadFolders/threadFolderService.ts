import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  ActorId,
  AggregateVersion,
  CorrelationId,
  EventId,
  UtcTimestamp,
  type CodeCheckoutIdentity,
  type EventActor,
  type ThreadRoute,
  type ShellSettings,
  type WindowId,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import {
  decodeThreadFolderId,
  decodeThreadFolderProposalId,
  decodeThreadFolderUndoToken,
  MAX_THREAD_FOLDER_PROPOSAL_GROUPS,
  type ThreadFolderColour,
  type ThreadFolderCommand,
  type ThreadFolderIcon,
  type ThreadFolderId,
  type ThreadFolderProposal,
  type ThreadFolderProposalDecisionRequest,
  type ThreadFolderProposalDecisionResponse,
  type ThreadFolderProposalGroup,
  type ThreadFolderProposalId,
  type ThreadFolderRelatedSuggestionsRequest,
  type ThreadFolderRelatedSuggestionsResponse,
  type ThreadFolderRulePreviewRequest,
  type ThreadFolderRulePreviewResponse,
  type ThreadFolderState,
  type ThreadFolderUndoRequest,
  type ThreadFolderUndoResponse,
  type ThreadFolderUndoSnapshot,
} from "@octant/contracts/thread-folders";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import type { SidebarThreadStatusInput } from "@octant/domain/sidebar-thread-status-policy";
import { threadWoke } from "@octant/domain/thread-completion-policy";
import {
  applyFolderProposal,
  applyFolderRules,
  assignThread,
  assignThreads,
  createThreadFolder,
  deleteFolder,
  moveFolder,
  previewFolderRuleMatches,
  removeThread,
  reorderFolders,
  restoreFolderUndoSnapshot,
  saveFolderRule,
  suggestRelatedThreads,
  togglePinFolder,
  updateThreadFolder,
  type ThreadFolderCandidateThread,
} from "@octant/domain/thread-folder-policy";
import { Schema } from "effect";
import {
  ConcurrencyConflict,
  JournalWriteFailed,
  persistenceFailureMessage,
} from "../persistence/journalErrors";
import type { PersistenceService } from "../persistence/persistenceService";
import { ProjectionApplicationFailed } from "../persistence/projection";
import {
  THREAD_FOLDER_AGGREGATE_TYPE,
  THREAD_FOLDER_STATE_REPLACED_EVENT,
  threadFolderAggregateId,
} from "../persistence/threadFolderProjection";

const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

const LOCAL_ACTOR: EventActor = {
  kind: "local-user",
  actorId: decodeActorId("00000000-0000-4000-8000-000000000002"),
};
const MAX_PENDING_PROPOSALS_PER_WINDOW = 12;
const MAX_UNDO_SNAPSHOTS_PER_MODE = 20;

export type ThreadFolderFailureCategory =
  | "disabled"
  | "invalid"
  | "not-found"
  | "conflict"
  | "unavailable";

export class ThreadFolderServiceError extends Error {
  override readonly name = "ThreadFolderServiceError";

  constructor(
    readonly category: ThreadFolderFailureCategory,
    message: string,
  ) {
    super(message);
  }
}

export interface OpenThreadFolderSummary {
  readonly threadId: string;
  readonly title: string;
  readonly mode: ThreadRoute;
  readonly projectId?: string;
  readonly projectName?: string;
  readonly branch?: string;
  readonly pinned: boolean;
  readonly updatedAt: string;
  readonly folderId?: ThreadFolderId;
  readonly folderName?: string;
}

export interface ThreadFolderServicePersistence extends Pick<
  PersistenceService,
  | "journal"
  | "readShellSettings"
  | "readThreadFolderState"
  | "readProjects"
  | "readThreadsWithoutFolder"
  | "readThreadsWithCheckout"
  | "readCodeCheckouts"
> {}

export type ThreadFolderStatusReader = (
  mode: ThreadRoute,
  threadIds: ReadonlyArray<string>,
  nowIso: string,
) => ReadonlyMap<string, Partial<SidebarThreadStatusInput>>;

export interface ThreadFolderServiceOptions {
  readonly persistence: ThreadFolderServicePersistence;
  readonly readThreadsWithFolderGrant: () => ReadonlyArray<ThreadWithFolderGrant>;
  readonly readThreadStatus?: ThreadFolderStatusReader;
  readonly uuid: () => string;
  readonly clock: () => string;
  readonly onChanged?: () => void;
}

export interface CreateFolderProposalInput {
  readonly mode: ThreadRoute;
  readonly sourceThreadId?: string;
  readonly summary: string;
  readonly groups: ReadonlyArray<{
    readonly folderId?: ThreadFolderId;
    readonly folderName: string;
    readonly icon?: ThreadFolderIcon;
    readonly colour?: ThreadFolderColour;
    readonly rationale?: string;
    readonly threadIds: ReadonlyArray<string>;
  }>;
}

export interface ThreadFolderServiceApi {
  readonly isEnabled: () => boolean;
  readonly isAgentProposalsEnabled: () => boolean;
  readonly isAutoFileEnabled: () => boolean;
  readonly readState: (mode: ThreadRoute) => ThreadFolderState;
  /** `actor` is who asked: a paired device's change names the device. Absent is the local person. */
  readonly execute: (command: ThreadFolderCommand, actor?: EventActor) => ThreadFolderState;
  readonly previewRule: (
    request: ThreadFolderRulePreviewRequest,
  ) => ThreadFolderRulePreviewResponse;
  readonly suggestRelated: (
    request: ThreadFolderRelatedSuggestionsRequest,
  ) => ThreadFolderRelatedSuggestionsResponse;
  readonly listOpenThreads: (mode: ThreadRoute) => ReadonlyArray<OpenThreadFolderSummary>;
  readonly createProposal: (
    windowId: WindowId,
    input: CreateFolderProposalInput,
  ) => ThreadFolderProposal;
  readonly listProposals: (
    windowId: WindowId,
    mode?: ThreadRoute,
  ) => ReadonlyArray<ThreadFolderProposal>;
  readonly decideProposal: (
    windowId: WindowId,
    decision: ThreadFolderProposalDecisionRequest,
  ) => ThreadFolderProposalDecisionResponse;
  readonly undo: (request: ThreadFolderUndoRequest) => ThreadFolderUndoResponse;
  readonly autoFileNewThreads: (
    mode: ThreadRoute,
    threadIds?: ReadonlyArray<string>,
  ) => ReadonlyArray<string>;
  readonly revokeWindow: (windowId: WindowId) => void;
}

function checkoutBranchName(checkout: CodeCheckoutIdentity | undefined): string | undefined {
  if (checkout === undefined) return undefined;
  if ("head" in checkout && checkout.head.kind === "branch") {
    return String(checkout.head.name);
  }
  return undefined;
}

export class ThreadFolderService implements ThreadFolderServiceApi {
  readonly #persistence: ThreadFolderServicePersistence;
  readonly #readThreadsWithFolderGrant: () => ReadonlyArray<ThreadWithFolderGrant>;
  readonly #readThreadStatus?: ThreadFolderStatusReader;
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #onChanged?: () => void;
  readonly #proposalsByWindow = new Map<string, Array<ThreadFolderProposal>>();
  readonly #undoByMode = new Map<ThreadRoute, Array<ThreadFolderUndoSnapshot>>();

  constructor(options: ThreadFolderServiceOptions) {
    this.#persistence = options.persistence;
    this.#readThreadsWithFolderGrant = options.readThreadsWithFolderGrant;
    if (options.readThreadStatus !== undefined) {
      this.#readThreadStatus = options.readThreadStatus;
    }
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    if (options.onChanged !== undefined) {
      this.#onChanged = options.onChanged;
    }
  }

  #settings(): ShellSettings {
    return this.#persistence.readShellSettings()?.settings ?? defaultShellSettings();
  }

  isEnabled(): boolean {
    return this.#settings().threadFoldersEnabled;
  }

  isAgentProposalsEnabled(): boolean {
    const settings = this.#settings();
    return settings.threadFoldersEnabled && settings.threadFoldersAgentProposalsEnabled;
  }

  isAutoFileEnabled(): boolean {
    const settings = this.#settings();
    return settings.threadFoldersEnabled && settings.threadFoldersAutoFileEnabled;
  }

  #assertEnabled(): void {
    if (!this.isEnabled()) {
      throw new ThreadFolderServiceError(
        "disabled",
        "Thread groups are turned off in Settings › Sidebar.",
      );
    }
  }

  readState(mode: ThreadRoute): ThreadFolderState {
    this.#assertEnabled();
    return this.#persistence.readThreadFolderState(mode);
  }

  execute(command: ThreadFolderCommand, actor: EventActor = LOCAL_ACTOR): ThreadFolderState {
    this.#assertEnabled();
    const current = this.#persistence.readThreadFolderState(command.mode);
    const now = decodeTimestamp(this.#clock());

    switch (command.kind) {
      case "create-folder": {
        const result = createThreadFolder(current, {
          id: decodeThreadFolderId(this.#uuid()),
          name: command.name,
          ...(command.icon === undefined ? {} : { icon: command.icon }),
          ...(command.colour === undefined ? {} : { colour: command.colour }),
          ...(command.pinned === undefined ? {} : { pinned: command.pinned }),
          ...(command.rule === undefined ? {} : { rule: command.rule }),
          now,
        });
        if (!result.ok) throw this.#policyError(result.reason);
        return this.#commitState(current, result.state, now, actor);
      }
      case "update-folder": {
        const result = updateThreadFolder(current, {
          folderId: command.folderId,
          ...(command.name === undefined ? {} : { name: command.name }),
          ...(command.icon === undefined ? {} : { icon: command.icon }),
          ...(command.colour === undefined ? {} : { colour: command.colour }),
          ...(command.pinned === undefined ? {} : { pinned: command.pinned }),
          now,
        });
        if (!result.ok) throw this.#policyError(result.reason);
        return this.#commitState(current, result.state, now, actor);
      }
      case "delete-folder": {
        const result = deleteFolder(current, command.folderId);
        if (!result.ok) throw this.#policyError(result.reason);
        return this.#commitState(current, result.state, now, actor);
      }
      case "reorder-folders": {
        const next = reorderFolders(current, {
          orderedFolderIds: command.orderedFolderIds,
          now,
        });
        return this.#commitState(current, next, now, actor);
      }
      case "move-folder": {
        const result = moveFolder(current, {
          folderId: command.folderId,
          direction: command.direction,
          now,
        });
        if (!result.ok) throw this.#policyError(result.reason);
        if (!result.moved) return current;
        return this.#commitState(current, result.state, now, actor);
      }
      case "set-folder-pinned": {
        const result = togglePinFolder(current, {
          folderId: command.folderId,
          pinned: command.pinned,
          now,
        });
        if (!result.ok) throw this.#policyError(result.reason);
        return this.#commitState(current, result.state, now, actor);
      }
      case "assign-thread": {
        const result = assignThread(current, {
          threadId: command.threadId,
          folderId: command.folderId,
          assignedBy: "manual",
          now,
        });
        if (!result.ok) throw this.#policyError(result.reason);
        return this.#commitState(current, result.state, now, actor);
      }
      case "assign-threads": {
        const result = assignThreads(current, {
          threadIds: command.threadIds,
          folderId: command.folderId,
          assignedBy: "manual",
          now,
        });
        if (!result.ok) throw this.#policyError(result.reason);
        return this.#commitState(current, result.state, now, actor);
      }
      case "unassign-thread": {
        const next = removeThread(current, command.threadId);
        if (next === current) return current;
        return this.#commitState(current, next, now, actor);
      }
      case "save-folder-rule": {
        const saved = saveFolderRule(current, {
          folderId: command.folderId,
          rule: command.rule,
          now,
        });
        if (!saved.ok) throw this.#policyError(saved.reason);
        let next = saved.state;
        if (command.applyToExisting === true && command.rule !== null && command.rule.enabled) {
          const candidates = this.#candidateThreads(command.mode);
          next = applyFolderRules(next, candidates, {
            now,
            onlyFolderId: command.folderId,
          }).state;
        }
        return this.#commitState(current, next, now, actor);
      }
    }
  }

  previewRule(request: ThreadFolderRulePreviewRequest): ThreadFolderRulePreviewResponse {
    this.#assertEnabled();
    const state = this.#persistence.readThreadFolderState(request.mode);
    const candidates = this.#candidateThreads(request.mode);
    return previewFolderRuleMatches(state, {
      ...(request.folderId === undefined ? {} : { folderId: request.folderId }),
      rule: request.rule,
      threads: candidates,
      now: new Date(Date.parse(this.#clock())),
    });
  }

  suggestRelated(
    request: ThreadFolderRelatedSuggestionsRequest,
  ): ThreadFolderRelatedSuggestionsResponse {
    this.#assertEnabled();
    const state = this.#persistence.readThreadFolderState(request.mode);
    const candidates = this.#candidateThreads(request.mode);
    const result = suggestRelatedThreads(state, {
      folderId: request.folderId,
      threads: candidates,
    });
    if (!result.ok) throw this.#policyError(result.reason);
    return {
      folderId: request.folderId,
      suggestions: [...result.suggestions],
    };
  }

  listOpenThreads(mode: ThreadRoute): ReadonlyArray<OpenThreadFolderSummary> {
    this.#assertEnabled();
    const state = this.#persistence.readThreadFolderState(mode);
    const folderById = new Map(state.folders.map((folder) => [String(folder.id), folder]));
    const membershipByThread = new Map(state.memberships.map((entry) => [entry.threadId, entry]));
    const candidates = this.#candidateThreadsWithMode(mode);

    return candidates.map((candidate) => {
      const membership = membershipByThread.get(candidate.threadId);
      const folder =
        membership === undefined ? undefined : folderById.get(String(membership.folderId));
      return {
        threadId: candidate.threadId,
        title: candidate.title,
        mode: candidate.threadMode,
        ...(candidate.projectId === undefined ? {} : { projectId: candidate.projectId }),
        ...(candidate.projectName === undefined ? {} : { projectName: candidate.projectName }),
        ...(candidate.branch === undefined ? {} : { branch: candidate.branch }),
        pinned: candidate.pinned === true,
        updatedAt: candidate.updatedAt ?? this.#clock(),
        ...(folder === undefined ? {} : { folderId: folder.id, folderName: folder.name }),
      };
    });
  }

  createProposal(windowId: WindowId, input: CreateFolderProposalInput): ThreadFolderProposal {
    if (!this.isAgentProposalsEnabled()) {
      throw new ThreadFolderServiceError(
        "disabled",
        "Agents may not suggest groups; that is turned off in Settings › Sidebar.",
      );
    }
    const openThreads = new Set(
      this.#candidateThreads(input.mode).map((thread) => thread.threadId),
    );
    const claimedThreads = new Set<string>();
    const normalizedGroups: Array<ThreadFolderProposalGroup> = [];

    for (const rawGroup of input.groups.slice(0, MAX_THREAD_FOLDER_PROPOSAL_GROUPS)) {
      const folderName = rawGroup.folderName.trim();
      if (folderName.length === 0) continue;
      const validThreadIds: string[] = [];
      for (const threadId of rawGroup.threadIds) {
        if (!openThreads.has(threadId) || claimedThreads.has(threadId)) continue;
        claimedThreads.add(threadId);
        validThreadIds.push(threadId);
      }
      if (validThreadIds.length === 0) continue;
      normalizedGroups.push({
        groupId: this.#uuid(),
        ...(rawGroup.folderId === undefined ? {} : { folderId: rawGroup.folderId }),
        folderName,
        ...(rawGroup.icon === undefined ? {} : { icon: rawGroup.icon }),
        ...(rawGroup.colour === undefined ? {} : { colour: rawGroup.colour }),
        ...(rawGroup.rationale === undefined || rawGroup.rationale.trim().length === 0
          ? {}
          : { rationale: rawGroup.rationale.trim() }),
        threadIds: validThreadIds,
      });
    }

    if (normalizedGroups.length === 0) {
      throw new ThreadFolderServiceError(
        "invalid",
        "The proposed groups must hold at least one open thread.",
      );
    }

    const summary = input.summary.trim();
    if (summary.length === 0) {
      throw new ThreadFolderServiceError(
        "invalid",
        "The summary of the proposed groups cannot be empty.",
      );
    }

    const proposal: ThreadFolderProposal = {
      proposalId: decodeThreadFolderProposalId(this.#uuid()),
      mode: input.mode,
      ...(input.sourceThreadId === undefined ? {} : { sourceThreadId: input.sourceThreadId }),
      summary,
      groups: normalizedGroups,
      createdAt: decodeTimestamp(this.#clock()),
    };

    const windowKey = String(windowId);
    const existing = this.#proposalsByWindow.get(windowKey) ?? [];
    const next = [...existing, proposal].slice(-MAX_PENDING_PROPOSALS_PER_WINDOW);
    this.#proposalsByWindow.set(windowKey, next);
    this.#onChanged?.();
    return proposal;
  }

  listProposals(windowId: WindowId, mode?: ThreadRoute): ReadonlyArray<ThreadFolderProposal> {
    if (!this.isEnabled()) return [];
    const proposals = this.#proposalsByWindow.get(String(windowId)) ?? [];
    return mode === undefined
      ? [...proposals]
      : proposals.filter((proposal) => proposal.mode === mode);
  }

  decideProposal(
    windowId: WindowId,
    decision: ThreadFolderProposalDecisionRequest,
  ): ThreadFolderProposalDecisionResponse {
    this.#assertEnabled();
    const windowKey = String(windowId);
    const proposals = this.#proposalsByWindow.get(windowKey) ?? [];
    const index = proposals.findIndex(
      (candidate) => String(candidate.proposalId) === String(decision.proposalId),
    );
    if (index === -1) {
      throw new ThreadFolderServiceError(
        "not-found",
        "That folder organization proposal is no longer waiting.",
      );
    }
    const proposal = proposals[index];
    if (proposal === undefined) {
      throw new ThreadFolderServiceError(
        "not-found",
        "That folder organization proposal is no longer waiting.",
      );
    }

    const remaining = proposals.filter((_, candidateIndex) => candidateIndex !== index);
    if (remaining.length === 0) {
      this.#proposalsByWindow.delete(windowKey);
    } else {
      this.#proposalsByWindow.set(windowKey, remaining);
    }

    if (decision.kind === "dismiss") {
      this.#onChanged?.();
      return { status: "dismissed", proposalId: proposal.proposalId };
    }

    const current = this.#persistence.readThreadFolderState(proposal.mode);
    const now = decodeTimestamp(this.#clock());
    const undoToken = decodeThreadFolderUndoToken(this.#uuid());
    const applied = applyFolderProposal(current, {
      proposal,
      groups: decision.groups,
      allocateFolderId: () => decodeThreadFolderId(this.#uuid()),
      undoToken,
      now,
    });
    if (!applied.ok) {
      // Restore the proposal in case applying failed (e.g. folder limit reached).
      this.#proposalsByWindow.set(windowKey, proposals);
      throw this.#policyError(applied.reason);
    }

    const committed = this.#commitState(current, applied.state, now);
    const snapshots = this.#undoByMode.get(proposal.mode) ?? [];
    this.#undoByMode.set(
      proposal.mode,
      [...snapshots, applied.undoSnapshot].slice(-MAX_UNDO_SNAPSHOTS_PER_MODE),
    );
    return {
      status: "approved",
      proposalId: proposal.proposalId,
      state: committed,
      undoToken,
      summary: proposal.summary,
    };
  }

  undo(request: ThreadFolderUndoRequest): ThreadFolderUndoResponse {
    this.#assertEnabled();
    const snapshots = this.#undoByMode.get(request.mode) ?? [];
    const index = snapshots.findIndex(
      (candidate) => String(candidate.undoToken) === String(request.undoToken),
    );
    if (index === -1) {
      throw new ThreadFolderServiceError(
        "not-found",
        "That folder organization change can no longer be undone.",
      );
    }
    const snapshot = snapshots[index];
    if (snapshot === undefined) {
      throw new ThreadFolderServiceError(
        "not-found",
        "That folder organization change can no longer be undone.",
      );
    }
    const current = this.#persistence.readThreadFolderState(request.mode);
    const restored = restoreFolderUndoSnapshot(current, snapshot);
    if (!restored.ok) throw this.#policyError(restored.reason);

    const now = decodeTimestamp(this.#clock());
    const committed = this.#commitState(current, restored.state, now);
    const remaining = snapshots.filter((_, candidateIndex) => candidateIndex !== index);
    if (remaining.length === 0) {
      this.#undoByMode.delete(request.mode);
    } else {
      this.#undoByMode.set(request.mode, remaining);
    }
    return { state: committed };
  }

  autoFileNewThreads(mode: ThreadRoute, threadIds?: ReadonlyArray<string>): ReadonlyArray<string> {
    if (!this.isAutoFileEnabled()) return [];
    const current = this.#persistence.readThreadFolderState(mode);
    const hasEnabledRule = current.folders.some((folder) => folder.rule?.enabled === true);
    if (!hasEnabledRule) return [];

    const candidates = this.#candidateThreads(mode);
    const targetThreads =
      threadIds === undefined
        ? candidates
        : candidates.filter((thread) => threadIds.includes(thread.threadId));
    if (targetThreads.length === 0) return [];

    const now = decodeTimestamp(this.#clock());
    const result = applyFolderRules(current, targetThreads, { now });
    if (result.filedThreadIds.length === 0) return [];

    this.#commitState(current, result.state, now);
    return result.filedThreadIds;
  }

  revokeWindow(windowId: WindowId): void {
    const windowKey = String(windowId);
    if (this.#proposalsByWindow.delete(windowKey)) {
      this.#onChanged?.();
    }
  }

  #commitState(
    current: ThreadFolderState,
    next: ThreadFolderState,
    now: UtcTimestamp,
    actor: EventActor = LOCAL_ACTOR,
  ): ThreadFolderState {
    const nextVersion = decodeAggregateVersion(current.version + 1);
    try {
      this.#persistence.journal.append({
        aggregate: {
          aggregateType: THREAD_FOLDER_AGGREGATE_TYPE,
          aggregateId: threadFolderAggregateId(current.mode),
        },
        expectedVersion: current.version,
        events: [
          {
            eventId: decodeEventId(this.#uuid()),
            eventName: THREAD_FOLDER_STATE_REPLACED_EVENT,
            eventVersion: 1,
            correlationId: decodeCorrelationId(this.#uuid()),
            actor,
            occurredAt: now,
            payload: {
              mode: next.mode,
              folders: next.folders,
              memberships: next.memberships,
            },
          },
        ],
      });
    } catch (error) {
      if (error instanceof ConcurrencyConflict) {
        throw new ThreadFolderServiceError(
          "conflict",
          "The groups changed somewhere else at the same time. Try again.",
        );
      }
      if (error instanceof JournalWriteFailed || error instanceof ProjectionApplicationFailed) {
        throw new ThreadFolderServiceError(
          "unavailable",
          persistenceFailureMessage(error, "Octant could not save the groups."),
        );
      }
      throw new ThreadFolderServiceError("unavailable", "Octant could not save the groups.");
    }
    this.#onChanged?.();
    return {
      mode: next.mode,
      folders: next.folders,
      memberships: next.memberships,
      version: nextVersion,
    };
  }

  #policyError(
    reason: "folder-not-found" | "folder-limit-reached" | "empty-folder-name" | "mode-mismatch",
  ): ThreadFolderServiceError {
    switch (reason) {
      case "folder-not-found":
        return new ThreadFolderServiceError("not-found", "That group is no longer there.");
      case "folder-limit-reached":
        return new ThreadFolderServiceError("invalid", "There is no room for more groups.");
      case "empty-folder-name":
        return new ThreadFolderServiceError("invalid", "A group needs a name.");
      case "mode-mismatch":
        return new ThreadFolderServiceError("invalid", "The group holds another kind of thread.");
    }
  }

  #candidateThreads(mode: ThreadRoute): ReadonlyArray<ThreadFolderCandidateThread> {
    return this.#candidateThreadsWithMode(mode);
  }

  #candidateThreadsWithMode(
    mode: ThreadRoute,
  ): ReadonlyArray<ThreadFolderCandidateThread & { readonly threadMode: ThreadRoute }> {
    const projects = new Map(
      this.#persistence.readProjects().map((project) => [String(project.id), project.name]),
    );
    const nowIso = this.#clock();
    const items: Array<ThreadFolderCandidateThread & { readonly threadMode: ThreadRoute }> = [];

    if (mode === THREAD_ROUTE.checkout) {
      const openThreads = this.#persistence
        .readThreadsWithCheckout()
        .filter((thread) => thread.lifecycle !== "archived" && thread.completedAt === undefined);
      const runtimeStatuses = this.#readThreadStatus?.(
        THREAD_ROUTE.checkout,
        openThreads.map((thread) => String(thread.id)),
        nowIso,
      );
      const checkoutsById = new Map(
        this.#persistence.readCodeCheckouts().map((checkout) => [String(checkout.id), checkout]),
      );
      for (const thread of openThreads) {
        const threadId = String(thread.id);
        const projectId = String(thread.projectId);
        const projectName = projects.get(projectId);
        const branch = checkoutBranchName(checkoutsById.get(String(thread.checkoutId)));
        const runtime = runtimeStatuses?.get(threadId);
        const working = runtime?.working === true;
        const attention =
          runtime?.attention === true ||
          thread.lifecycle === "waiting" ||
          thread.lifecycle === "interrupted";
        const woke =
          runtime?.woke ??
          threadWoke(thread, {
            now: nowIso,
            executing: working,
            awaitingInput: runtime?.attention === true,
          });
        items.push({
          threadId,
          threadMode: THREAD_ROUTE.checkout,
          title: thread.title,
          projectId,
          ...(projectName === undefined ? {} : { projectName }),
          environmentId: "local",
          ...(branch === undefined ? {} : { branch }),
          pinned: thread.pinned === true,
          updatedAt: thread.updatedAt,
          status: {
            working,
            attention,
            limited: runtime?.limited === true,
            waiting: runtime?.waiting === true,
            woke,
            unread: runtime?.unread === true,
          },
        });
      }
      return items;
    }

    const openFolderThreads =
      mode === THREAD_ROUTE.folder
        ? this.#readThreadsWithFolderGrant().filter(
            (thread) => thread.lifecycle === "active" && thread.completedAt === undefined,
          )
        : [];
    const openFolderlessThreads =
      mode === THREAD_ROUTE.text || mode === THREAD_ROUTE.folder
        ? this.#persistence
            .readThreadsWithoutFolder()
            .filter(
              (thread) =>
                thread.toolsOff !== true &&
                thread.lifecycle === "active" &&
                thread.completedAt === undefined,
            )
        : [];
    const runtimeStatuses = this.#readThreadStatus?.(
      mode,
      [
        ...openFolderThreads.map((thread) => String(thread.id)),
        ...openFolderlessThreads.map((thread) => String(thread.id)),
      ],
      nowIso,
    );

    for (const thread of openFolderThreads) {
      const threadId = String(thread.id);
      const projectId = String(thread.projectId);
      const projectName = projects.get(projectId);
      const runtime = runtimeStatuses?.get(threadId);
      const working = runtime?.working === true;
      const attention = runtime?.attention === true;
      const woke =
        runtime?.woke ??
        threadWoke(thread, {
          now: nowIso,
          executing: working,
          awaitingInput: attention,
        });
      items.push({
        threadId,
        threadMode: THREAD_ROUTE.folder,
        title: thread.title,
        projectId,
        ...(projectName === undefined ? {} : { projectName }),
        environmentId: "local",
        pinned: thread.pinned === true,
        updatedAt: thread.updatedAt,
        status: {
          working,
          attention,
          limited: runtime?.limited === true,
          waiting: runtime?.waiting === true,
          woke,
          unread: runtime?.unread === true,
        },
      });
    }

    for (const thread of openFolderlessThreads) {
      const threadId = String(thread.id);
      const projectId = thread.projectId === undefined ? undefined : String(thread.projectId);
      const projectName = projectId === undefined ? undefined : projects.get(projectId);
      const runtime = runtimeStatuses?.get(threadId);
      const working = runtime?.working === true;
      const attention = runtime?.attention === true;
      const woke =
        runtime?.woke ??
        threadWoke(thread, {
          now: nowIso,
          executing: working,
          awaitingInput: attention,
        });
      items.push({
        threadId,
        threadMode: THREAD_ROUTE.text,
        title: thread.title,
        ...(projectId === undefined ? {} : { projectId }),
        ...(projectName === undefined ? {} : { projectName }),
        environmentId: "local",
        pinned: thread.pinned === true,
        updatedAt: thread.updatedAt,
        status: {
          working,
          attention,
          limited: runtime?.limited === true,
          waiting: runtime?.waiting === true,
          woke,
          unread: runtime?.unread === true,
        },
      });
    }

    return items;
  }
}

export type { ThreadFolderProposalId };
