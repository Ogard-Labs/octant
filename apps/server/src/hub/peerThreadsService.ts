// Asked-host service for cross-computer thread status, transcript, and state reads.
// Every request is signed with the asking member's identity key and held to the
// receiving host's `readThreads` grant (named Projects + depth), dropping any
// Project that carries a provider rule because this host cannot verify the
// remote asking thread's model. Every authorization or existence refusal collapses
// into one uniform `unauthorized` outcome so existence never leaks.

import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import {
  AggregateId,
  MAX_PEER_THREAD_ACT_BODY_BYTES,
  MAX_PEER_THREAD_HELPER_REPLY_CHARS,
  MAX_SIBLING_THREAD_LIST_ROWS,
  decodeHubThreadsReadPayload,
  decodePeerThreadReadRequest,
  decodePeerThreadReadResponse,
  decodePeerThreadStateRequest,
  decodePeerThreadStateResponse,
  decodePeerThreadActRequest,
  decodeSiblingThreadId,
  decodePeerThreadsCapabilitiesRequest,
  decodePeerThreadsCapabilitiesResponse,
  decodePeerThreadsGrantResponse,
  decodePeerThreadsListRequest,
  decodePeerThreadsListResponse,
  type HubThreadActionPayload,
  type HubThreadsReadPayload,
  type PeerThreadActOperation,
  type PeerThreadActResponse,
  type PeerThreadsCapabilitiesResponse,
  type PeerThreadsGrantResponse,
  type FolderThreadAccess,
  type PeerThreadReadResponse,
  type PeerThreadState,
  type PeerThreadStateResponse,
  type PeerThreadsListResponse,
  type ProjectId,
  type SiblingThreadId,
  type SiblingThreadRow,
  type SiblingThreadState,
  type ThreadMentionTranscriptEntry,
} from "@octant/contracts";
import {
  boundThreadMentionTranscript,
  effectiveProjectProviderPolicy,
  parseSiblingThreadReference,
  readThreadsScopeAllowsProject,
  remoteSiblingThreadReference,
  folderThreadAccessWithin,
} from "@octant/domain";
import type { LaunchStartRecord } from "../siblingThreads/crossProjectLaunch";
import { Schema } from "effect";
import type { AuthenticatedMemberSender, MemberSignedRequest } from "./memberSenders";
import type { PeerThreadStart } from "./peerThreadActionsJournal";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);

const MAX_TITLE_CHARACTERS = 400;
const MAX_ENTRY_CHARACTERS = 4_000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_MAX_REQUESTS_PER_WINDOW = 60;

/** One folder or checkout Project as the asked host holds it. */
export interface PeerThreadsProjectFacts {
  readonly id: ProjectId;
  readonly type: ThreadRoute;
  readonly lifecycle: string;
  readonly providerPolicy?: Parameters<typeof effectiveProjectProviderPolicy>[0]["providerPolicy"];
}

/** One open folder or checkout thread row ready for cross-computer listing. */
export interface PeerThreadsOpenRow extends Omit<SiblingThreadRow, "reference"> {
  readonly threadId: SiblingThreadId;
  readonly projectId: ProjectId;
}

/** One folder or checkout thread's closed state summary for `/threads/state`. */
export interface PeerThreadsStateSummary {
  readonly state: PeerThreadState;
  readonly lastCompletedTurnId?: string;
  readonly lastCompletedTurnAt?: string;
  readonly doneAt?: string;
}

/** Host-side facts this service reads on every request. */
export interface PeerThreadsHostPort {
  readonly workerProjects?: () => {
    readonly platform: "darwin" | "linux" | "win32" | "other";
    readonly load: "light" | "busy" | "heavy";
    readonly projects: ReadonlyArray<{ readonly projectId: ProjectId; readonly name: string }>;
  };
  readonly capabilities?: (input: {
    readonly projectId?: ProjectId;
    readonly search?: string;
    readonly ceiling?: FolderThreadAccess;
    readonly forComposer?: true;
  }) => {
    readonly targets: PeerThreadsCapabilitiesResponse["targets"];
    readonly unavailableTargets: PeerThreadsCapabilitiesResponse["unavailableTargets"];
  };
  readonly readProject: (projectId: ProjectId) => PeerThreadsProjectFacts | undefined;
  /** The open rows in Projects `admits` lets through; it is asked once per Project. */
  readonly listOpenThreads: (
    admits: (projectId: ProjectId) => boolean,
  ) => Promise<ReadonlyArray<PeerThreadsOpenRow>> | ReadonlyArray<PeerThreadsOpenRow>;
  readonly readOpenThread: (
    projectId: ProjectId,
    threadId: SiblingThreadId,
  ) => { readonly title: string; readonly state: SiblingThreadState } | undefined;
  /** Non-archived thread lookup including settled/Done threads, used only for occurrence-authorized helper result collection. */
  readonly readSettledThread?: (
    projectId: ProjectId,
    threadId: SiblingThreadId,
  ) => { readonly title: string; readonly state: SiblingThreadState } | undefined;
  readonly readTranscript: (
    projectId: ProjectId,
    threadId: SiblingThreadId,
  ) => Promise<ReadonlyArray<ThreadMentionTranscriptEntry> | undefined>;
  readonly readThreadState: (
    projectId: ProjectId,
    threadId: SiblingThreadId,
  ) => PeerThreadsStateSummary | undefined;
  /**
   * Whether a thread's text may leave this computer: false where it holds
   * managed connector history, the same check a transcript read makes.
   */
  readonly mayShareText: (projectId: ProjectId, threadId: SiblingThreadId) => boolean;
}

/**
 * What the receiving computer does for another member's agent's thread
 * action, once this service has admitted it. `run` acts through the same
 * thread actions a turn here uses, as a host-owned caller standing for that
 * agent, asks the person nothing, and never above `ceiling`.
 */
export interface PeerThreadActionsHostPort {
  /** An open folder or checkout thread's mode and level now; undefined for any other. */
  readonly thread: (
    projectId: ProjectId,
    threadId: SiblingThreadId,
  ) =>
    | {
        readonly mode: FolderBoundRoute;
        readonly level: FolderThreadAccess;
      }
    | undefined;
  readonly startedBy: (threadId: string) => PeerThreadStart | undefined;
  readonly run: (input: {
    readonly operation: PeerThreadActOperation;
    readonly projectId: ProjectId;
    readonly mode: FolderBoundRoute;
    readonly threadId?: SiblingThreadId;
    readonly fields: Readonly<Record<string, unknown>>;
    readonly ceiling: FolderThreadAccess;
    readonly from: {
      readonly memberId: string;
      readonly computer: string;
      readonly callerThreadId: string;
    };
    /** For a launch: records each thread's start before its first message, and says whether that message may go. */
    readonly onStarted?: (threadId: string) => LaunchStartRecord;
  }) => Promise<{ readonly result: unknown; readonly isError: boolean }>;
  readonly record: (entry: Omit<HubThreadActionPayload, "occurredAt">) => void;
}

export interface PeerThreadsServiceOptions {
  readonly authenticate: (request: MemberSignedRequest) => AuthenticatedMemberSender;
  readonly host: PeerThreadsHostPort;
  readonly actions?: PeerThreadActionsHostPort;
  readonly record: (entry: HubThreadsReadPayload) => void;
  readonly now: () => number;
  readonly clock: () => string;
  readonly maxRequestsPerMinute?: number;
  /**
   * The member's grant level for a Project here as it stands now, read as
   * each launched thread starts: a grant lowered while a launch runs holds
   * the threads it starts after that, which the hold already run missed.
   */
  readonly liveThreadActionLevel?: (
    memberId: string,
    projectId: ProjectId,
  ) => FolderThreadAccess | undefined;
  /** Holds every thread the member's agents started here to the grant as it now stands. */
  readonly holdMemberThreads?: (memberId: string) => Promise<void>;
}

export type PeerThreadsRefusal = {
  readonly status: "refused";
  readonly kind: "unauthenticated" | "unauthorized" | "invalid" | "rate-limited" | "unavailable";
};

export type PeerThreadsListOutcome =
  | { readonly status: "listed"; readonly response: PeerThreadsListResponse }
  | PeerThreadsRefusal;

export type PeerThreadsReadOutcome =
  | { readonly status: "read"; readonly response: PeerThreadReadResponse }
  | PeerThreadsRefusal;

export type PeerThreadsActOutcome =
  | { readonly status: "acted"; readonly response: PeerThreadActResponse }
  | PeerThreadsRefusal;

export type PeerThreadsGrantOutcome =
  | { readonly status: "granted"; readonly response: PeerThreadsGrantResponse }
  | PeerThreadsRefusal;

export type PeerThreadsStateOutcome =
  | { readonly status: "state"; readonly response: PeerThreadStateResponse }
  | PeerThreadsRefusal;

export type PeerThreadsCapabilitiesOutcome =
  | { readonly status: "capabilities"; readonly response: PeerThreadsCapabilitiesResponse }
  | PeerThreadsRefusal;

export class PeerThreadsService {
  readonly #options: PeerThreadsServiceOptions;
  readonly #maxPerMinute: number;
  readonly #requestsByMember = new Map<string, number[]>();

  constructor(options: PeerThreadsServiceOptions) {
    this.#options = options;
    this.#maxPerMinute = options.maxRequestsPerMinute ?? DEFAULT_MAX_REQUESTS_PER_WINDOW;
  }

  async list(signed: MemberSignedRequest): Promise<PeerThreadsListOutcome> {
    const sender = this.#authenticateAndRateLimit(signed);
    if (sender.status === "refused") return sender;
    const parsed = parseJsonBody(signed.body, decodePeerThreadsListRequest);
    if (parsed === undefined) return { status: "refused", kind: "invalid" };
    const scope = sender.readThreads;
    if (scope === undefined) return { status: "refused", kind: "unauthorized" };
    // Each Project is judged once per list, by the grant and by its own rule.
    const judged = new Map<string, boolean>();
    const admits = (projectId: ProjectId): boolean => {
      const key = String(projectId);
      const known = judged.get(key);
      if (known !== undefined) return known;
      const admitted =
        readThreadsScopeAllowsProject(scope, projectId, "status") &&
        this.#projectAdmitted(projectId);
      judged.set(key, admitted);
      return admitted;
    };
    const candidates = await this.#options.host.listOpenThreads(admits);
    if (sender.current?.() === false) return { status: "refused", kind: "unauthorized" };
    const ordered = [...candidates].sort((left, right) => {
      const diff = Date.parse(right.stateChangedAt) - Date.parse(left.stateChangedAt);
      if (diff !== 0) return diff;
      return String(left.threadId).localeCompare(String(right.threadId));
    });
    const threads = ordered.slice(0, MAX_SIBLING_THREAD_LIST_ROWS).map((row) => {
      const { threadId, projectId, ...rest } = row;
      return {
        ...rest,
        reference: remoteSiblingThreadReference({
          threadId,
          projectId,
          memberId: sender.selfMemberId,
        }),
        title: boundedTitle(row.title),
      };
    });
    const response = decodePeerThreadsListResponse({
      threads,
      truncated: ordered.length > MAX_SIBLING_THREAD_LIST_ROWS,
    });
    const recorded = this.#record({
      action: "list",
      actingPrincipal: sender.actingPrincipal,
      memberId: sender.member.memberId,
      rowCount: response.threads.length,
      returnedBytes: byteLength(response),
    });
    if (!recorded) return { status: "refused", kind: "unavailable" };
    sender.used?.();
    return { status: "listed", response };
  }

  async read(signed: MemberSignedRequest): Promise<PeerThreadsReadOutcome> {
    const sender = this.#authenticateAndRateLimit(signed);
    if (sender.status === "refused") return sender;
    const request = parseJsonBody(signed.body, decodePeerThreadReadRequest);
    if (request === undefined) return { status: "refused", kind: "invalid" };
    const scope = sender.readThreads;
    if (
      scope === undefined ||
      !readThreadsScopeAllowsProject(scope, request.projectId, "status-and-text") ||
      !this.#projectAdmitted(request.projectId)
    ) {
      return { status: "refused", kind: "unauthorized" };
    }
    const helperOwned =
      request.includeDoneForHelper === true &&
      this.#options.actions?.startedBy(String(request.threadId))?.memberId ===
        String(sender.member.memberId);
    const readTarget = (projectId: ProjectId, threadId: SiblingThreadId) =>
      this.#options.host.readOpenThread(projectId, threadId) ??
      (helperOwned ? this.#options.host.readSettledThread?.(projectId, threadId) : undefined);
    const before = readTarget(request.projectId, request.threadId);
    if (before === undefined) return { status: "refused", kind: "unauthorized" };
    const beforeState =
      request.includeDoneForHelper === true
        ? this.#options.host.readThreadState(request.projectId, request.threadId)
        : undefined;
    const entries = await this.#options.host.readTranscript(request.projectId, request.threadId);
    // Re-check Project policy and thread availability after reading the transcript.
    if (sender.current?.() === false || !this.#projectAdmitted(request.projectId)) {
      return { status: "refused", kind: "unauthorized" };
    }
    const after = readTarget(request.projectId, request.threadId);
    if (after === undefined || entries === undefined) {
      return { status: "refused", kind: "unauthorized" };
    }
    const afterState =
      request.includeDoneForHelper === true
        ? this.#options.host.readThreadState(request.projectId, request.threadId)
        : undefined;
    const windowed = boundThreadMentionTranscript(
      entries.map((entry) => ({ ...entry, text: bounded(entry.text, MAX_ENTRY_CHARACTERS) })),
    );
    const turnMatches =
      request.includeDoneForHelper === true &&
      afterState?.state !== "working" &&
      beforeState?.lastCompletedTurnId === afterState?.lastCompletedTurnId &&
      (request.expectedCompletedTurnId === undefined ||
        afterState?.lastCompletedTurnId === request.expectedCompletedTurnId);
    const rawLatestReply = turnMatches
      ? [...entries]
          .reverse()
          .find((entry) => entry.role === "assistant" && entry.text.trim().length > 0)?.text
      : undefined;
    const baseResponse = {
      reference: remoteSiblingThreadReference({
        threadId: request.threadId,
        projectId: request.projectId,
        memberId: sender.selfMemberId,
      }),
      title: boundedTitle(after.title),
      state: after.state,
      transcript: windowed.transcript,
      truncated: windowed.truncated,
      ...(request.includeDoneForHelper === true && afterState?.lastCompletedTurnId !== undefined
        ? { latestReplyTurnId: afterState.lastCompletedTurnId }
        : {}),
      ...(request.includeDoneForHelper === true && !turnMatches
        ? { latestReplyTurnMismatch: true }
        : {}),
    };
    const latestReply =
      rawLatestReply === undefined
        ? undefined
        : fitPeerThreadReadLatestReply(baseResponse, rawLatestReply);
    const response = decodePeerThreadReadResponse({
      ...baseResponse,
      ...(latestReply === undefined
        ? {}
        : {
            latestReply: latestReply.text,
            latestReplyTruncated: latestReply.truncated,
          }),
    });
    const recorded = this.#record({
      action: "read",
      actingPrincipal: sender.actingPrincipal,
      memberId: sender.member.memberId,
      projectId: request.projectId,
      targetThreadId: decodeAggregateId(String(request.threadId)),
      returnedBytes: byteLength(response),
    });
    if (!recorded) return { status: "refused", kind: "unavailable" };
    sender.used?.();
    return { status: "read", response };
  }

  state(signed: MemberSignedRequest): PeerThreadsStateOutcome {
    const sender = this.#authenticateAndRateLimit(signed);
    if (sender.status === "refused") return sender;
    const request = parseJsonBody(signed.body, decodePeerThreadStateRequest);
    if (request === undefined) return { status: "refused", kind: "invalid" };
    const scope = sender.readThreads;
    if (
      scope === undefined ||
      !readThreadsScopeAllowsProject(scope, request.projectId, "status") ||
      !this.#projectAdmitted(request.projectId)
    ) {
      return { status: "refused", kind: "unauthorized" };
    }
    const summary = this.#options.host.readThreadState(request.projectId, request.threadId);
    if (summary === undefined) return { status: "refused", kind: "unauthorized" };
    const response = decodePeerThreadStateResponse({
      state: summary.state,
      ...(summary.lastCompletedTurnId === undefined
        ? {}
        : { lastCompletedTurnId: summary.lastCompletedTurnId }),
      ...(summary.lastCompletedTurnAt === undefined
        ? {}
        : { lastCompletedTurnAt: summary.lastCompletedTurnAt }),
      ...(summary.doneAt === undefined ? {} : { doneAt: summary.doneAt }),
    });
    const recorded = this.#record({
      action: "state",
      actingPrincipal: sender.actingPrincipal,
      memberId: sender.member.memberId,
      projectId: request.projectId,
      targetThreadId: decodeAggregateId(String(request.threadId)),
      returnedBytes: byteLength(response),
    });
    if (!recorded) return { status: "refused", kind: "unavailable" };
    sender.used?.();
    return { status: "state", response };
  }

  /** Discovering a worker Project and launching there require the same live grants. */
  #workerMode(
    sender: Extract<AuthenticatedMemberSender, { status: "member" }>,
    projectId: ProjectId,
  ) {
    if (
      !readThreadsScopeAllowsProject(sender.readThreads, projectId, "status-and-text") ||
      !this.#projectAdmitted(projectId)
    )
      return undefined;
    const decision = sender.threadActions({ projectId, callerLevel: "full-access" });
    if (decision.status !== "allowed" || decision.ceiling === "plan") return undefined;
    const mode = this.#options.host.readProject(projectId)?.type;
    return mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout ? mode : undefined;
  }

  grant(signed: MemberSignedRequest): PeerThreadsGrantOutcome {
    const sender = this.#authenticateAndRateLimit(signed);
    if (sender.status === "refused") return sender;
    // A grant naming more Projects than the answer carries is not answered:
    // the asking computer lists the member without it.
    let response: PeerThreadsGrantResponse;
    try {
      const offered =
        this.#options.actions === undefined ||
        sender.mayDo.threadActions === undefined ||
        sender.readThreads?.depth !== "status-and-text"
          ? undefined
          : this.#options.host.workerProjects?.();
      const projects =
        offered?.projects.flatMap(({ projectId, name }) => {
          const mode = this.#workerMode(sender, projectId);
          return mode === undefined ? [] : [{ projectId, name: boundedTitle(name), mode }];
        }) ?? [];
      response = decodePeerThreadsGrantResponse({
        ...(sender.readThreads === undefined
          ? {}
          : {
              readThreads: {
                projects: sender.readThreads.projects,
                depth: sender.readThreads.depth,
              },
            }),
        ...sender.mayDo,
        ...(offered === undefined || projects.length === 0
          ? {}
          : {
              workerProjects: {
                platform: offered.platform,
                load: offered.load,
                projects: projects.slice(0, 256),
                ...(projects.length > 256 ? { truncated: true } : {}),
              },
            }),
      });
    } catch {
      return { status: "refused", kind: "unavailable" };
    }
    return { status: "granted", response };
  }

  capabilities(signed: MemberSignedRequest): PeerThreadsCapabilitiesOutcome {
    const sender = this.#authenticateAndRateLimit(signed);
    if (sender.status === "refused") return sender;
    const request = parseJsonBody(signed.body, decodePeerThreadsCapabilitiesRequest);
    if (request === undefined) return { status: "refused", kind: "invalid" };
    if (sender.readThreads === undefined && sender.mayDo.threadActions === undefined) {
      return { status: "refused", kind: "unauthorized" };
    }
    const requestedLevel = request.callerLevel ?? "full-access";
    let ceiling: FolderThreadAccess | undefined;
    if (request.projectId !== undefined) {
      const actDecision = sender.threadActions({
        projectId: request.projectId,
        callerLevel: requestedLevel,
      });
      const canReadProject =
        sender.readThreads !== undefined &&
        readThreadsScopeAllowsProject(sender.readThreads, request.projectId, "status") &&
        this.#projectAdmitted(request.projectId);
      if (
        (actDecision.status !== "allowed" || !this.#projectAdmitted(request.projectId)) &&
        !canReadProject
      ) {
        return { status: "refused", kind: "unauthorized" };
      }
      ceiling = actDecision.status === "allowed" ? actDecision.ceiling : undefined;
    } else if (sender.mayDo.threadActions !== undefined) {
      const grantLevel = sender.mayDo.threadActions.level;
      ceiling =
        request.callerLevel !== undefined &&
        folderThreadAccessWithin(request.callerLevel, grantLevel)
          ? request.callerLevel
          : grantLevel;
    }
    let response: PeerThreadsCapabilitiesResponse;
    try {
      const rawOffered = this.#options.host.workerProjects?.();
      const projects =
        this.#options.actions === undefined ||
        sender.mayDo.threadActions === undefined ||
        sender.readThreads?.depth !== "status-and-text"
          ? []
          : (rawOffered?.projects.flatMap(({ projectId, name }) => {
              const mode = this.#workerMode(sender, projectId);
              return mode === undefined ? [] : [{ projectId, name: boundedTitle(name), mode }];
            }) ?? []);
      // Picker discovery is always for one eligible destination. A grant to
      // read status alone may never be used to offer a helper there.
      if (
        request.forComposer &&
        (ceiling === undefined ||
          !projects.some((project) => project.projectId === request.projectId))
      ) {
        return { status: "refused", kind: "unauthorized" };
      }
      const discovered = this.#options.host.capabilities?.({
        ...(request.projectId === undefined ? {} : { projectId: request.projectId }),
        ...(request.search === undefined ? {} : { search: request.search }),
        ...(ceiling === undefined ? {} : { ceiling }),
        ...(request.forComposer ? { forComposer: true } : {}),
      }) ?? { targets: [], unavailableTargets: [] };
      const hostPlatform: PeerThreadsCapabilitiesResponse["platform"] =
        rawOffered?.platform ??
        (process.platform === "darwin" ||
        process.platform === "linux" ||
        process.platform === "win32"
          ? process.platform
          : "other");
      response = decodePeerThreadsCapabilitiesResponse({
        platform: hostPlatform,
        load: rawOffered?.load ?? "light",
        ...(ceiling === undefined ? {} : { ceiling }),
        projects: projects.slice(0, 256),
        targets: discovered.targets.slice(0, 256),
        unavailableTargets: discovered.unavailableTargets.slice(0, 256),
      });
    } catch {
      return { status: "refused", kind: "unavailable" };
    }
    const recorded = this.#record({
      action: "capabilities",
      actingPrincipal: sender.actingPrincipal,
      memberId: sender.member.memberId,
      ...(request.projectId === undefined ? {} : { projectId: request.projectId }),
      rowCount: response.targets.length,
      returnedBytes: byteLength(response),
    });
    if (!recorded) return { status: "refused", kind: "unavailable" };
    sender.used?.();
    return { status: "capabilities", response };
  }

  /**
   * One thread action from another member's agent. The grant, the Project,
   * the ceiling and the fence are judged here before anything runs, and every
   * refusal is the same `unauthorized`, so none says whether a thread exists.
   */
  async act(signed: MemberSignedRequest): Promise<PeerThreadsActOutcome> {
    const sender = this.#authenticateAndRateLimit(signed);
    if (sender.status === "refused") return sender;
    const request = parseJsonBody(signed.body, decodePeerThreadActRequest);
    if (request === undefined) return { status: "refused", kind: "invalid" };
    const launch = request.operation === "launch";
    if (launch !== (request.threadId === undefined)) return { status: "refused", kind: "invalid" };
    const actions = this.#options.actions;
    const project = this.#options.host.readProject(request.projectId);
    const entry = {
      action: request.operation,
      actingPrincipal: sender.actingPrincipal,
      memberId: sender.member.memberId,
      projectId: request.projectId,
      ...(request.threadId === undefined
        ? {}
        : { targetThreadId: decodeAggregateId(String(request.threadId)) }),
    };
    const refuse = (): PeerThreadsActOutcome => {
      if (actions !== undefined && !this.#recordAction(actions, { ...entry, outcome: "refused" })) {
        return { status: "refused", kind: "unavailable" };
      }
      return { status: "refused", kind: "unauthorized" };
    };
    if (
      actions === undefined ||
      project === undefined ||
      (project.type !== THREAD_ROUTE.folder && project.type !== THREAD_ROUTE.checkout) ||
      !this.#projectAdmitted(request.projectId)
    ) {
      return refuse();
    }
    if (
      request.workerMode !== undefined &&
      (!launch ||
        request.workerMode !== this.#workerMode(sender, request.projectId) ||
        !this.#options.host
          .workerProjects?.()
          .projects.some((project) => project.projectId === request.projectId))
    )
      return refuse();
    const target =
      request.threadId === undefined
        ? undefined
        : actions.thread(request.projectId, request.threadId);
    if (request.threadId !== undefined && target === undefined) return refuse();
    // Listing or reading a thread's queued messages or pending questions
    // returns its text: a read, admitted exactly as `/threads/read` admits
    // one (Read threads with text for the Project, an open thread, no
    // managed connector history), and neither fenced nor held to a level.
    if (contentRead(request.operation, request.fields)) {
      return await this.#actRead(sender, request, actions, target, entry, refuse);
    }
    const decision = sender.threadActions({
      projectId: request.projectId,
      callerLevel: request.callerLevel,
      ...(target === undefined || request.threadId === undefined
        ? {}
        : {
            target: {
              level: target.level,
              startedByMember:
                actions.startedBy(String(request.threadId))?.memberId ===
                String(sender.member.memberId),
            },
          }),
    });
    if (decision.status === "refused") return refuse();
    // A launched thread's start, and the fence with it, is recorded before its
    // first message, so its first turn is already held to this member.
    const startsRecorded = new Set<string>();
    const startsAboveGrant = new Set<string>();
    const recordStart = (threadId: string): LaunchStartRecord => {
      const recorded = this.#recordAction(actions, {
        ...entry,
        targetThreadId: decodeAggregateId(threadId),
        outcome: "done",
        fenced: decision.fenced,
      });
      if (!recorded) return "unrecorded";
      startsRecorded.add(threadId);
      if (sender.current?.() === false) {
        startsAboveGrant.add(threadId);
        return "above-grant";
      }
      const liveLevel = this.#options.liveThreadActionLevel;
      if (liveLevel === undefined) return "recorded";
      const grantNow = liveLevel(String(sender.member.memberId), request.projectId);
      let started: ReturnType<PeerThreadActionsHostPort["thread"]>;
      try {
        started = actions.thread(request.projectId, decodeSiblingThreadId(threadId));
      } catch {
        started = undefined;
      }
      if (
        grantNow === undefined ||
        started === undefined ||
        !folderThreadAccessWithin(started.level, grantNow)
      ) {
        startsAboveGrant.add(threadId);
        return "above-grant";
      }
      return "recorded";
    };
    let outcome: { readonly result: unknown; readonly isError: boolean };
    try {
      outcome = await actions.run({
        operation: request.operation,
        projectId: request.projectId,
        mode: target?.mode ?? project.type,
        ...(request.threadId === undefined ? {} : { threadId: request.threadId }),
        fields: request.fields,
        ceiling: decision.ceiling,
        from: {
          memberId: String(sender.member.memberId),
          computer: sender.member.name,
          callerThreadId: String(request.callerThreadId),
        },
        ...(launch ? { onStarted: recordStart } : {}),
      });
    } catch {
      outcome = {
        result: { status: "refused", error: "failed", message: "The action failed there." },
        isError: true,
      };
    }
    const started = launch ? startedThreadIds(outcome.result) : [];
    const recorded =
      started.length > 0
        ? started.every(
            (threadId) => startsRecorded.has(threadId) || recordStart(threadId) !== "unrecorded",
          )
        : this.#recordAction(actions, { ...entry, outcome: outcome.isError ? "failed" : "done" });
    if (startsAboveGrant.size > 0) {
      await this.#options
        .holdMemberThreads?.(String(sender.member.memberId))
        .catch(() => undefined);
    }
    // The action may have run. Preserve its audit entry but withhold the
    // result and leave the caller's reservation unconfirmed after a change.
    if (!recorded || sender.current?.() === false)
      return { status: "refused", kind: "unavailable" };
    if (!outcome.isError) sender.used?.();
    return {
      status: "acted",
      response: {
        result: withRemoteReferences(outcome.result, String(sender.selfMemberId)),
        isError: outcome.isError,
      },
    };
  }

  async #actRead(
    sender: Extract<AuthenticatedMemberSender, { readonly status: "member" }>,
    request: ReturnType<typeof decodePeerThreadActRequest>,
    actions: PeerThreadActionsHostPort,
    target:
      | {
          readonly mode: FolderBoundRoute;
          readonly level: FolderThreadAccess;
        }
      | undefined,
    entry: Omit<HubThreadActionPayload, "occurredAt" | "outcome">,
    refuse: () => PeerThreadsActOutcome,
  ): Promise<PeerThreadsActOutcome> {
    const threadId = request.threadId;
    const admitted = () =>
      sender.current?.() !== false &&
      threadId !== undefined &&
      readThreadsScopeAllowsProject(sender.readThreads, request.projectId, "status-and-text") &&
      this.#projectAdmitted(request.projectId) &&
      this.#options.host.readOpenThread(request.projectId, threadId) !== undefined &&
      this.#options.host.mayShareText(request.projectId, threadId);
    if (target === undefined || threadId === undefined || !admitted()) return refuse();
    let outcome: { readonly result: unknown; readonly isError: boolean };
    try {
      outcome = await actions.run({
        operation: request.operation,
        projectId: request.projectId,
        mode: target.mode,
        threadId,
        fields: request.fields,
        ceiling: target.level,
        from: {
          memberId: String(sender.member.memberId),
          computer: sender.member.name,
          callerThreadId: String(request.callerThreadId),
        },
      });
    } catch {
      outcome = {
        result: { status: "refused", error: "failed", message: "The action failed there." },
        isError: true,
      };
    }
    // The thread or the grant may have changed while it was read.
    if (!admitted()) return refuse();
    if (!this.#recordAction(actions, { ...entry, outcome: outcome.isError ? "failed" : "done" })) {
      return { status: "refused", kind: "unavailable" };
    }
    if (!outcome.isError) sender.used?.();
    return { status: "acted", response: { result: outcome.result, isError: outcome.isError } };
  }

  #recordAction(
    actions: PeerThreadActionsHostPort,
    entry: Omit<HubThreadActionPayload, "occurredAt">,
  ): boolean {
    try {
      actions.record(entry);
      return true;
    } catch {
      return false;
    }
  }

  #authenticateAndRateLimit(
    signed: MemberSignedRequest,
  ): Extract<AuthenticatedMemberSender, { readonly status: "member" }> | PeerThreadsRefusal {
    const sender = this.#options.authenticate(signed);
    if (sender.status === "refused") {
      return { status: "refused", kind: "unauthenticated" };
    }
    const memberKey = String(sender.member.memberId);
    const now = this.#options.now();
    const cutoff = now - RATE_LIMIT_WINDOW_MS;
    const recent = (this.#requestsByMember.get(memberKey) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= this.#maxPerMinute) {
      this.#requestsByMember.set(memberKey, recent);
      return { status: "refused", kind: "rate-limited" };
    }
    recent.push(now);
    this.#requestsByMember.set(memberKey, recent);
    return sender;
  }

  /**
   * Only active folder and checkout Projects with no provider rule (`mode === "all"`)
   * answer cross-computer reads, because this host cannot verify which model
   * the remote asking thread is running.
   */
  #projectAdmitted(projectId: ProjectId): boolean {
    const project = this.#options.host.readProject(projectId);
    if (project === undefined) return false;
    if (project.type !== THREAD_ROUTE.checkout && project.type !== THREAD_ROUTE.folder)
      return false;
    if (project.lifecycle !== "active") return false;
    return effectiveProjectProviderPolicy(project).mode === "all";
  }

  #record(input: Omit<HubThreadsReadPayload, "occurredAt">): boolean {
    try {
      this.#options.record(
        decodeHubThreadsReadPayload({
          ...input,
          occurredAt: this.#options.clock(),
        }),
      );
      return true;
    } catch {
      return false;
    }
  }
}

/** A `queue` or `pending-requests` list or read: it returns a thread's text. */
function contentRead(
  operation: PeerThreadActOperation,
  fields: Readonly<Record<string, unknown>>,
): boolean {
  return (
    (operation === "queue" || operation === "pending-requests") &&
    (fields.action === "list" || fields.action === "read")
  );
}

/** The threads a launch answer says it created here. */
function startedThreadIds(result: unknown): ReadonlyArray<string> {
  if (typeof result !== "object" || result === null) return [];
  const threads = (result as { readonly threads?: unknown }).threads;
  if (!Array.isArray(threads)) return [];
  return threads.flatMap((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return [];
    const { status, reference } = entry as {
      readonly status?: unknown;
      readonly reference?: unknown;
    };
    if ((status !== "created" && status !== "started") || typeof reference !== "string") return [];
    const parsed = parseSiblingThreadReference(reference);
    return parsed === undefined ? [] : [String(parsed.threadId)];
  });
}

/**
 * The answer with each reference to a thread here written as the sending
 * computer names it (`thread@project@member`), so its agent can act on it
 * next: the answer's own `reference` (a send, update or configure) and each
 * launched thread's. Left in this computer's form, a reference would route
 * the agent's next action to a thread on its own computer.
 */
function withRemoteReferences(result: unknown, selfMemberId: string): unknown {
  if (typeof result !== "object" || result === null || Array.isArray(result)) return result;
  const qualified = (entry: object): object => {
    const reference = (entry as { readonly reference?: unknown }).reference;
    return typeof reference === "string" && parseSiblingThreadReference(reference) !== undefined
      ? { ...entry, reference: `${reference}@${selfMemberId}` }
      : entry;
  };
  const threads = (result as { readonly threads?: unknown }).threads;
  const answer = qualified(result);
  return Array.isArray(threads)
    ? {
        ...answer,
        threads: threads.map((entry: unknown) =>
          typeof entry === "object" && entry !== null ? qualified(entry) : entry,
        ),
      }
    : answer;
}

function parseJsonBody<T>(body: string, decode: (value: unknown) => T): T | undefined {
  try {
    const parsed: unknown = body.trim() === "" ? {} : JSON.parse(body);
    return decode(parsed);
  } catch {
    return undefined;
  }
}

function boundedTitle(title: string): string {
  const trimmed = title.replace(/\s+/g, " ").trim();
  return trimmed.length === 0 ? "Untitled" : bounded(trimmed, MAX_TITLE_CHARACTERS);
}

function bounded(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

const MAX_PEER_THREAD_READ_RESPONSE_BYTES = MAX_PEER_THREAD_ACT_BODY_BYTES - 1_024;

function fitPeerThreadReadLatestReply(
  basePayload: Readonly<Record<string, unknown>>,
  rawLatestReply: string,
): { readonly text: string; readonly truncated: boolean } | undefined {
  const charBounded = boundedCodeUnits(rawLatestReply, MAX_PEER_THREAD_HELPER_REPLY_CHARS);
  if (
    byteLength({
      ...basePayload,
      latestReply: charBounded.text,
      latestReplyTruncated: charBounded.truncated,
    }) <= MAX_PEER_THREAD_READ_RESPONSE_BYTES
  ) {
    return charBounded;
  }
  if (
    byteLength({ ...basePayload, latestReply: "…", latestReplyTruncated: true }) >
    MAX_PEER_THREAD_READ_RESPONSE_BYTES
  ) {
    return undefined;
  }
  const sourcePoints = Array.from(
    charBounded.truncated ? charBounded.text.slice(0, -1) : charBounded.text,
  );
  let low = 0;
  let high = sourcePoints.length;
  while (low < high) {
    const mid = Math.floor((low + high + 1) / 2);
    const candidate = `${sourcePoints.slice(0, mid).join("")}…`;
    if (
      byteLength({
        ...basePayload,
        latestReply: candidate,
        latestReplyTruncated: true,
      }) <= MAX_PEER_THREAD_READ_RESPONSE_BYTES
    ) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return { text: `${sourcePoints.slice(0, low).join("")}…`, truncated: true };
}

function boundedCodeUnits(
  text: string,
  maxCodeUnits: number,
): { readonly text: string; readonly truncated: boolean } {
  if (text.length <= maxCodeUnits) return { text, truncated: false };
  let end = maxCodeUnits - 1;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return { text: `${text.slice(0, end)}…`, truncated: true };
}

function byteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}
