// Unified same-host and asked-host thread readers for `octant_threads` and
// `/api/computers/threads{,/read,/state}`. Both reuse the shared `activeWorkRow`
// builder so status rows stay in lockstep with Active work and never carry
// pull-request or issue titles.

import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  UtcTimestamp,
  decodeThreadId,
  decodeMentionableThreadId,
  decodeProjectId,
  decodeSiblingThreadId,
  type ThreadWithCheckout,
  type PeerThreadsCapabilitiesResponse,
  type Project,
  type ProjectId,
  type ProviderInstance,
  type ProviderModel,
  type SiblingThreadId,
  type SiblingThreadKind,
  type SiblingThreadState,
  type WindowId,
  type FolderThreadAccess,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import type { ActiveWorkRow } from "@octant/contracts/active-work";
import {
  type CoordinatorReach,
  crossProjectThreadsOpen,
  directorOf,
  permissionModeOf,
  folderAccessOfMode,
} from "@octant/domain";
import { Schema } from "effect";
import { activeWorkRow, type ActiveWorkFacts } from "../activeWork/activeWorkRow";

const decodeUtcTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
import type {
  PeerThreadsHostPort,
  PeerThreadsOpenRow,
  PeerThreadsStateSummary,
} from "../hub/peerThreadsService";
import type { LinkedWorkerPort } from "../coordinator/linkedWorkers";
import type { PeerThreadActionsJournal } from "../hub/peerThreadActionsJournal";
import type { RemoteThreadsPort } from "../hub/remoteThreadsClient";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import {
  checkoutSiblingThreadState,
  type CheckoutSiblingThreadEvidence,
} from "./checkoutSiblingThreadSource";
import type { SiblingThreadSnapshot, SiblingThreadSource } from "./siblingThreadTools";
import {
  folderSiblingThreadState,
  type FolderSiblingThreadEvidence,
} from "./folderSiblingThreadSource";

export interface HostSiblingThreadsDependencies {
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  readonly canSharePeerTranscript: (threadId: SiblingThreadId) => boolean;
  readonly isProjectPolicyTargetAllowed: (
    project: Exclude<Project, { readonly type: typeof THREAD_ROUTE.text }>,
    providerInstanceId: ProviderInstance["id"],
    modelId: ProviderModel["id"],
  ) => boolean;
  readonly windowCanReachProject: (windowId: WindowId, project: Project) => boolean;
  readonly [THREAD_ROUTE.checkout]: CheckoutSiblingThreadEvidence;
  readonly [THREAD_ROUTE.folder]: FolderSiblingThreadEvidence;
  readonly codeActiveWork: (windowId: WindowId) => Promise<ReadonlyArray<ActiveWorkFacts>>;
  readonly workActiveWork: (windowId: WindowId) => Promise<ReadonlyArray<ActiveWorkFacts>>;
  readonly routineThreadIds: () => ReadonlySet<string>;
  /** True while a queued user message waits to run on the thread. */
  readonly hasQueuedMessage?: (mode: FolderBoundRoute, threadId: string) => boolean;
  /** Live provider profiles, models, per-model options, and unavailable reasons on this host. */
  readonly readCapabilities?: (input: {
    readonly projectId?: ProjectId;
    readonly search?: string;
    readonly ceiling?: FolderThreadAccess;
    readonly forComposer?: true;
  }) => {
    readonly targets: PeerThreadsCapabilitiesResponse["targets"];
    readonly unavailableTargets: PeerThreadsCapabilitiesResponse["unavailableTargets"];
  };
}

/**
 * Late-binding slot wired in `server.ts` once Code, Work, Active work, and the
 * linked computers all exist. Turns only execute after startup completes.
 */
export interface HostSiblingThreadsSlot {
  readonly bindHost: (deps: HostSiblingThreadsDependencies) => void;
  readonly bindRemote: (remote: RemoteThreadsPort, actions?: PeerActionsRecord) => void;
  readonly currentHost: () => HostSiblingThreadsDependencies | undefined;
  readonly currentRemote: () => RemoteThreadsPort | undefined;
  readonly currentRemoteActions: () => PeerActionsRecord | undefined;
  /** Runs when `bindRemote` attaches the remote-threads client (or immediately if already bound). */
  readonly onRemoteBound: (listener: () => void) => () => void;
}

/** The journal side of thread actions between computers, and whether a computer's link still covers a Project. */
export type PeerActionsRecord = Pick<PeerThreadActionsJournal, "recordSent" | "startedBy"> & {
  readonly requestMove?: SiblingThreadSource["requestMove"];
  readonly linkedWorkers?: LinkedWorkerPort;
  readonly threadActionsLevel: (
    memberId: string,
    projectId: ProjectId,
  ) => FolderThreadAccess | undefined;
};

export function createHostSiblingThreadsSlot(): HostSiblingThreadsSlot {
  let host: HostSiblingThreadsDependencies | undefined;
  let remote: RemoteThreadsPort | undefined;
  let remoteActions: PeerActionsRecord | undefined;
  const remoteListeners = new Set<() => void>();
  return {
    bindHost: (deps) => {
      host = deps;
    },
    bindRemote: (port, actions) => {
      remote = port;
      remoteActions = actions;
      for (const listener of remoteListeners) listener();
    },
    currentHost: () => host,
    currentRemote: () => remote,
    currentRemoteActions: () => remoteActions,
    onRemoteBound: (listener) => {
      remoteListeners.add(listener);
      if (remote !== undefined) listener();
      return () => {
        remoteListeners.delete(listener);
      };
    },
  };
}

export interface HostSiblingThreadSourceInput {
  readonly slot: HostSiblingThreadsSlot;
  readonly callerMode: FolderBoundRoute;
  readonly windowId: WindowId;
  /**
   * True for every running turn on this host but an outside agent's: the turn
   * reads folder and checkout threads in the other Projects its window reaches.
   */
  readonly widerView: boolean;
  /**
   * True only for person-started turns and a coordinator's own turns: the turn
   * also reads the threads of linked computers.
   */
  readonly hubReads: boolean;
  readonly callerProviderInstanceId: ProviderInstance["id"];
  readonly callerModelId: ProviderModel["id"];
  /** What joins the calling thread to this one as coordinator and worker now. */
  readonly coordinatorReach?: (threadId: string) => CoordinatorReach | undefined;
  /** Whether this turn acts with its coordinator's scope; absent, it does not. */
  readonly holdsCoordinatorScope?: () => boolean;
  /** Fallback same-mode source if the unified slot is not bound (e.g. unit tests). */
  readonly fallback: SiblingThreadSource;
}

/**
 * Builds the `SiblingThreadSource` for one checkout or folder turn.
 *
 * When `widerView` is true, `list` reads every open folder and checkout thread the
 * turn's window can reach on this host (through `activeWorkRow` for rich row
 * facts), and with `hubReads` exposes connected linked computers; `wait` and
 * `read` look up across Work and Code on this host, enforcing the target
 * Project's provider rule and per-Project cross-Project read switch. When
 * `widerView` is false, the turn stays strictly on its own Project and mode.
 */
export function hostSiblingThreadSource(input: HostSiblingThreadSourceInput): SiblingThreadSource {
  const host = input.slot.currentHost();
  if (host === undefined) return input.fallback;
  const remote = input.hubReads ? input.slot.currentRemote() : undefined;
  // Acting on another member's threads is open to every turn with the wider
  // view; the member's grant, its level and its fence decide there.
  const actingRemote = input.widerView ? input.slot.currentRemote() : undefined;
  const actionsRecord = input.slot.currentRemoteActions();
  const remoteActions =
    actingRemote === undefined || actionsRecord === undefined
      ? undefined
      : {
          members: actingRemote.members,
          captureLink: actingRemote.captureLink,
          grant: actingRemote.grant,
          ...(actingRemote.capabilities === undefined
            ? {}
            : { capabilities: actingRemote.capabilities }),
          act: actingRemote.act,
          recordSent: actionsRecord.recordSent,
        };

  const projectAdmission = (projectId: ProjectId) => {
    const project = host.readProject(projectId);
    if (
      project === undefined ||
      project.type === THREAD_ROUTE.text ||
      project.lifecycle !== "active"
    ) {
      return {
        windowCanReachProject: false,
        providerRuleAdmitsCaller: false,
        crossProjectThreadReadsEnabled: false,
      };
    }
    return {
      windowCanReachProject: host.windowCanReachProject(input.windowId, project),
      providerRuleAdmitsCaller: host.isProjectPolicyTargetAllowed(
        project,
        input.callerProviderInstanceId,
        input.callerModelId,
      ),
      crossProjectThreadReadsEnabled: crossProjectThreadsOpen(project),
    };
  };

  // A turn that is not the person's gains nothing from the scope they recorded.
  // What the scope shuts stays shut for it.
  const reachOf = (threadId: string): CoordinatorReach | undefined => {
    const reach = input.coordinatorReach?.(threadId);
    return reach === "closed" || input.holdsCoordinatorScope?.() === true ? reach : undefined;
  };

  const scopeWithheldFrom = (threadId: SiblingThreadId): boolean => {
    if (input.holdsCoordinatorScope?.() === true) return false;
    // One answer for all three, so the turn does not learn which is closed.
    return input.coordinatorReach?.(String(threadId)) !== undefined;
  };

  const codeSnapshot = (thread: ThreadWithCheckout, row?: ActiveWorkRow): SiblingThreadSnapshot => {
    const coordinatorReach = reachOf(String(thread.id));
    return {
      threadId: decodeSiblingThreadId(String(thread.id)),
      projectId: thread.projectId,
      mode: THREAD_ROUTE.checkout,
      closed: thread.lifecycle === "archived" || thread.completedAt !== undefined,
      title: thread.title,
      ...checkoutSiblingThreadState(thread, host[THREAD_ROUTE.checkout]),
      ...projectAdmission(thread.projectId),
      ...(coordinatorReach === undefined ? {} : { coordinatorReach }),
      ...(row === undefined ? {} : rowFactsFromActiveWork(row, directorOf(thread) !== undefined)),
    };
  };

  const workSnapshot = (
    thread: ThreadWithFolderGrant,
    row?: ActiveWorkRow,
  ): SiblingThreadSnapshot => ({
    threadId: decodeSiblingThreadId(String(thread.id)),
    projectId: thread.projectId,
    mode: THREAD_ROUTE.folder,
    closed:
      thread.lifecycle !== "active" ||
      thread.completedAt !== undefined ||
      thread.completionConfirmed === true,
    title: thread.title,
    ...folderSiblingThreadState(thread, host[THREAD_ROUTE.folder]),
    ...projectAdmission(thread.projectId),
    ...(row === undefined ? {} : rowFactsFromActiveWork(row, false)),
  });

  const lookupThread = (threadId: SiblingThreadId): SiblingThreadSnapshot | undefined => {
    const code = host[THREAD_ROUTE.checkout].thread(decodeThreadId(String(threadId)));
    if (code !== undefined) return codeSnapshot(code);
    const work = host[THREAD_ROUTE.folder].thread(decodeThreadId(String(threadId)));
    if (work !== undefined) return workSnapshot(work);
    return undefined;
  };

  return {
    widerView: input.widerView,
    ...(host.readCapabilities === undefined ? {} : { readCapabilities: host.readCapabilities }),
    ...(remote === undefined ? {} : { remote }),
    ...(remoteActions === undefined ? {} : { remoteActions }),
    // Held for every turn, wider view or not: a thread another member's agent
    // started works for that member alone.
    ...(actionsRecord === undefined
      ? {}
      : {
          ...(actionsRecord.requestMove ? { requestMove: actionsRecord.requestMove } : {}),
          memberStart: actionsRecord.startedBy,
          memberActs: actionsRecord.threadActionsLevel,
        }),
    thread: lookupThread,
    scopeWithheldFrom,
    threadLevel: (threadId) => {
      const code = host[THREAD_ROUTE.checkout].thread(decodeThreadId(String(threadId)));
      if (code !== undefined) return folderAccessOfMode(permissionModeOf(code));
      return host[THREAD_ROUTE.folder].thread(decodeThreadId(String(threadId)))?.access;
    },
    project: (projectId) => {
      const project = host.readProject(projectId);
      return project === undefined || project.type === THREAD_ROUTE.text
        ? undefined
        : { projectId, mode: project.type, ...projectAdmission(projectId) };
    },
    projectThreads: (projectId) =>
      input.callerMode === THREAD_ROUTE.checkout
        ? host[THREAD_ROUTE.checkout]
            .threads()
            .filter((thread) => String(thread.projectId) === String(projectId))
            .map((thread) => codeSnapshot(thread))
        : host[THREAD_ROUTE.folder]
            .threads()
            .filter((thread) => String(thread.projectId) === String(projectId))
            .map((thread) => workSnapshot(thread)),
    allThreads: async () => {
      const [codeFacts, workFacts] = await Promise.all([
        host.codeActiveWork(input.windowId),
        host.workActiveWork(input.windowId),
      ]);
      const routineIds = host.routineThreadIds();
      const rowByThreadId = new Map<string, ActiveWorkRow>();
      for (const facts of [...codeFacts, ...workFacts]) {
        const enriched = routineIds.has(facts.threadId) ? { ...facts, routineRun: true } : facts;
        rowByThreadId.set(facts.threadId, activeWorkRow(enriched));
      }
      const codeRows = host[THREAD_ROUTE.checkout]
        .threads()
        .filter((thread) => thread.lifecycle === "active" && thread.completedAt === undefined)
        .map((thread) => codeSnapshot(thread, rowByThreadId.get(String(thread.id))));
      const workRows = host[THREAD_ROUTE.folder]
        .threads()
        .filter(
          (thread) =>
            thread.lifecycle === "active" &&
            thread.completedAt === undefined &&
            thread.completionConfirmed !== true,
        )
        .map((thread) => workSnapshot(thread, rowByThreadId.get(String(thread.id))));
      return [...codeRows, ...workRows];
    },
    readTranscript: async (threadId, options) => {
      const id = decodeMentionableThreadId(String(threadId));
      if (host[THREAD_ROUTE.checkout].thread(decodeThreadId(String(threadId))) !== undefined) {
        return await host[THREAD_ROUTE.checkout].mentions.readTranscript(
          reachOf(String(threadId)) === "directs" ? ROUTINE_HOST_SCOPE_ID : input.windowId,
          id,
          options,
        );
      }
      if (host[THREAD_ROUTE.folder].thread(decodeThreadId(String(threadId))) !== undefined) {
        return await host[THREAD_ROUTE.folder].mentions.readTranscript(input.windowId, id, options);
      }
      return undefined;
    },
  };
}

/**
 * Asked-host port for `PeerThreadsService`, reading open folder and checkout threads,
 * transcripts, and closed state summaries using the same `activeWorkRow`
 * builder as Active work.
 */
export function createPeerThreadsHostPort(
  deps: HostSiblingThreadsDependencies,
): PeerThreadsHostPort {
  return {
    ...(deps.readCapabilities === undefined ? {} : { capabilities: deps.readCapabilities }),
    readProject: (projectId) => {
      const project = deps.readProject(projectId);
      if (project === undefined) return undefined;
      return {
        id: project.id,
        type: project.type,
        lifecycle: project.lifecycle,
        ...(project.type === THREAD_ROUTE.text ? {} : { providerPolicy: project.providerPolicy }),
      };
    },
    listOpenThreads: async (admits) => {
      const [codeFacts, workFacts] = await Promise.all([
        deps.codeActiveWork(ROUTINE_HOST_SCOPE_ID),
        deps.workActiveWork(ROUTINE_HOST_SCOPE_ID),
      ]);
      const routineIds = deps.routineThreadIds();
      const rowByThreadId = new Map<string, ActiveWorkRow>();
      for (const facts of [...codeFacts, ...workFacts]) {
        const enriched = routineIds.has(facts.threadId) ? { ...facts, routineRun: true } : facts;
        rowByThreadId.set(facts.threadId, activeWorkRow(enriched));
      }
      const rows: PeerThreadsOpenRow[] = [];
      for (const thread of deps[THREAD_ROUTE.checkout].threads()) {
        if (thread.lifecycle === "archived" || thread.completedAt !== undefined) continue;
        if (!admits(thread.projectId)) continue;
        const { state, stateChangedAt } = checkoutSiblingThreadState(
          thread,
          deps[THREAD_ROUTE.checkout],
        );
        const activeRow = rowByThreadId.get(String(thread.id));
        const hasCompletedTurn =
          latestCompletedCheckoutTurn(deps[THREAD_ROUTE.checkout].runtimeWorks(thread.id))
            .lastCompletedTurnId !== undefined;
        rows.push({
          threadId: decodeSiblingThreadId(String(thread.id)),
          projectId: thread.projectId,
          mode: THREAD_ROUTE.checkout,
          hasCompletedTurn,
          title: thread.title,
          state,
          stateChangedAt: decodeUtcTimestamp(stateChangedAt),
          ...(activeRow === undefined
            ? {}
            : rowFactsFromActiveWork(activeRow, thread.coordinatorThreadId !== undefined)),
        });
      }
      for (const thread of deps[THREAD_ROUTE.folder].threads()) {
        if (
          thread.lifecycle !== "active" ||
          thread.completedAt !== undefined ||
          thread.completionConfirmed === true
        ) {
          continue;
        }
        if (!admits(thread.projectId)) continue;
        const { state, stateChangedAt } = folderSiblingThreadState(
          thread,
          deps[THREAD_ROUTE.folder],
        );
        const activeRow = rowByThreadId.get(String(thread.id));
        const hasCompletedTurn =
          latestCompletedFolderTurn(deps[THREAD_ROUTE.folder].turnUpdates(thread.id))
            .lastCompletedTurnId !== undefined;
        rows.push({
          threadId: decodeSiblingThreadId(String(thread.id)),
          projectId: thread.projectId,
          mode: THREAD_ROUTE.folder,
          hasCompletedTurn,
          title: thread.title,
          state,
          stateChangedAt: decodeUtcTimestamp(stateChangedAt),
          ...(activeRow === undefined ? {} : rowFactsFromActiveWork(activeRow, false)),
        });
      }
      return rows;
    },
    readOpenThread: (projectId, threadId) => {
      const code = deps[THREAD_ROUTE.checkout].thread(decodeThreadId(String(threadId)));
      if (code !== undefined) {
        if (
          String(code.projectId) !== String(projectId) ||
          code.lifecycle === "archived" ||
          code.completedAt !== undefined
        ) {
          return undefined;
        }
        const { state } = checkoutSiblingThreadState(code, deps[THREAD_ROUTE.checkout]);
        return { title: code.title, state };
      }
      const work = deps[THREAD_ROUTE.folder].thread(decodeThreadId(String(threadId)));
      if (work !== undefined) {
        if (
          String(work.projectId) !== String(projectId) ||
          work.lifecycle !== "active" ||
          work.completedAt !== undefined ||
          work.completionConfirmed === true
        ) {
          return undefined;
        }
        const { state } = folderSiblingThreadState(work, deps[THREAD_ROUTE.folder]);
        return { title: work.title, state };
      }
      return undefined;
    },
    readSettledThread: (projectId, threadId) => {
      const code = deps[THREAD_ROUTE.checkout].thread(decodeThreadId(String(threadId)));
      if (code !== undefined) {
        if (String(code.projectId) !== String(projectId) || code.lifecycle === "archived") {
          return undefined;
        }
        const { state } = checkoutSiblingThreadState(code, deps[THREAD_ROUTE.checkout]);
        return { title: code.title, state };
      }
      const work = deps[THREAD_ROUTE.folder].thread(decodeThreadId(String(threadId)));
      if (work !== undefined) {
        if (String(work.projectId) !== String(projectId) || work.lifecycle !== "active") {
          return undefined;
        }
        const { state } = folderSiblingThreadState(work, deps[THREAD_ROUTE.folder]);
        return { title: work.title, state };
      }
      return undefined;
    },
    readTranscript: async (projectId, threadId) => {
      const code = deps[THREAD_ROUTE.checkout].thread(decodeThreadId(String(threadId)));
      const thread = code ?? deps[THREAD_ROUTE.folder].thread(decodeThreadId(String(threadId)));
      if (thread === undefined || String(thread.projectId) !== String(projectId)) return undefined;
      const directory =
        code === undefined
          ? deps[THREAD_ROUTE.folder].mentions
          : deps[THREAD_ROUTE.checkout].mentions;
      const entries = await directory.readTranscript(
        ROUTINE_HOST_SCOPE_ID,
        decodeMentionableThreadId(String(threadId)),
      );
      return deps.canSharePeerTranscript(threadId) ? entries : undefined;
    },
    mayShareText: (projectId, threadId) => {
      const code = deps[THREAD_ROUTE.checkout].thread(decodeThreadId(String(threadId)));
      const thread = code ?? deps[THREAD_ROUTE.folder].thread(decodeThreadId(String(threadId)));
      return (
        thread !== undefined &&
        String(thread.projectId) === String(projectId) &&
        deps.canSharePeerTranscript(threadId)
      );
    },
    readThreadState: (projectId, threadId): PeerThreadsStateSummary | undefined => {
      const code = deps[THREAD_ROUTE.checkout].thread(decodeThreadId(String(threadId)));
      if (code !== undefined) {
        if (String(code.projectId) !== String(projectId) || code.lifecycle === "archived") {
          return undefined;
        }
        const works = deps[THREAD_ROUTE.checkout].runtimeWorks(code.id);
        const latestCompleted = latestCompletedCheckoutTurn(works);
        const doneAt = code.markedDoneAt ?? code.completedAt;
        if (doneAt !== undefined) {
          return { state: "done", doneAt: String(doneAt), ...latestCompleted };
        }
        const { state } = checkoutSiblingThreadState(code, deps[THREAD_ROUTE.checkout]);
        const mapped = mapSiblingStateToPeer(state);
        return {
          state:
            mapped === "idle" &&
            deps.hasQueuedMessage?.(THREAD_ROUTE.checkout, String(code.id)) === true
              ? "working"
              : mapped,
          ...latestCompleted,
        };
      }
      const work = deps[THREAD_ROUTE.folder].thread(decodeThreadId(String(threadId)));
      if (work !== undefined) {
        if (String(work.projectId) !== String(projectId) || work.lifecycle !== "active") {
          return undefined;
        }
        const latestCompleted = latestCompletedFolderTurn(
          deps[THREAD_ROUTE.folder].turnUpdates(work.id),
        );
        if (work.completedAt !== undefined || work.completionConfirmed === true) {
          const doneAt = work.markedDoneAt ?? work.completedAt ?? work.updatedAt;
          return {
            state: "done",
            ...(doneAt === undefined ? {} : { doneAt: String(doneAt) }),
            ...latestCompleted,
          };
        }
        const { state } = folderSiblingThreadState(work, deps[THREAD_ROUTE.folder]);
        const mapped = mapSiblingStateToPeer(state);
        return {
          state:
            mapped === "idle" &&
            deps.hasQueuedMessage?.(THREAD_ROUTE.folder, String(work.id)) === true
              ? "working"
              : mapped,
          ...latestCompleted,
        };
      }
      return undefined;
    },
  };
}

function rowFactsFromActiveWork(
  row: ActiveWorkRow,
  isWorker: boolean,
): Pick<
  SiblingThreadSnapshot,
  | "kind"
  | "projectTitle"
  | "board"
  | "repository"
  | "branch"
  | "ownWorktree"
  | "pullRequests"
  | "issues"
> {
  const kind: SiblingThreadKind =
    row.kind === "coordinator"
      ? "coordinator"
      : row.kind === "routine-run"
        ? "routine-run"
        : isWorker
          ? "worker"
          : "thread";
  return {
    kind,
    ...(row.projectName === undefined ? {} : { projectTitle: row.projectName }),
    board: row.board,
    ...(row.repository === undefined ? {} : { repository: row.repository }),
    ...(row.branch === undefined ? {} : { branch: row.branch }),
    ...(row.ownWorktree === undefined ? {} : { ownWorktree: row.ownWorktree }),
    ...(row.pullRequests.length === 0 ? {} : { pullRequests: row.pullRequests }),
    ...(row.issues.length === 0 ? {} : { issues: row.issues }),
  };
}

function mapSiblingStateToPeer(state: SiblingThreadState): PeerThreadsStateSummary["state"] {
  return state === "waiting-for-person" ? "waiting" : state;
}

function latestCompletedCheckoutTurn(
  works: ReturnType<CheckoutSiblingThreadEvidence["runtimeWorks"]>,
): {
  readonly lastCompletedTurnId?: string;
  readonly lastCompletedTurnAt?: string;
} {
  let latest: { readonly id: string; readonly updatedAt: string; readonly seq: number } | undefined;
  for (const entry of works) {
    if (entry.work.kind !== "provider-turn" || entry.work.state !== "completed") continue;
    if (latest === undefined || entry.firstSequence > latest.seq) {
      latest = {
        id: String(entry.work.id),
        updatedAt: String(entry.work.updatedAt),
        seq: entry.firstSequence,
      };
    }
  }
  return latest === undefined
    ? {}
    : { lastCompletedTurnId: latest.id, lastCompletedTurnAt: latest.updatedAt };
}

function latestCompletedFolderTurn(turns: ReturnType<FolderSiblingThreadEvidence["turnUpdates"]>): {
  readonly lastCompletedTurnId?: string;
  readonly lastCompletedTurnAt?: string;
} {
  let latest: { readonly id: string; readonly updatedAt: string } | undefined;
  for (const turn of turns) {
    if (!("status" in turn) || !("turnId" in turn)) continue;
    const candidate = turn as {
      readonly status: unknown;
      readonly turnId: unknown;
      readonly updatedAt: string;
    };
    if (candidate.status !== "completed" || typeof candidate.turnId !== "string") continue;
    if (latest === undefined || Date.parse(candidate.updatedAt) > Date.parse(latest.updatedAt)) {
      latest = { id: candidate.turnId, updatedAt: candidate.updatedAt };
    }
  }
  return latest === undefined
    ? {}
    : { lastCompletedTurnId: latest.id, lastCompletedTurnAt: latest.updatedAt };
}

export { decodeProjectId };
