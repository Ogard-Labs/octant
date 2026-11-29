// Asked-host service for cross-computer thread status, transcript, and state reads.
// Every request is signed with the asking member's identity key and held to the
// receiving host's `readThreads` grant (named Projects + depth), dropping any
// Project that carries a provider rule because this host cannot verify the
// remote asking thread's model. Every authorization or existence refusal collapses
// into one uniform `unauthorized` outcome so existence never leaks.

import {
  AggregateId,
  MAX_SIBLING_THREAD_LIST_ROWS,
  decodeHubThreadsReadPayload,
  decodePeerThreadReadRequest,
  decodePeerThreadReadResponse,
  decodePeerThreadStateRequest,
  decodePeerThreadStateResponse,
  decodePeerThreadsListRequest,
  decodePeerThreadsListResponse,
  type HubThreadsReadPayload,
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
  readThreadsScopeAllowsProject,
  remoteSiblingThreadReference,
} from "@octant/domain";
import { Schema } from "effect";
import type { AuthenticatedMemberSender, MemberSignedRequest } from "./memberSenders";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);

const MAX_TITLE_CHARACTERS = 400;
const MAX_ENTRY_CHARACTERS = 4_000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_MAX_REQUESTS_PER_WINDOW = 60;

/** One Work or Code Project as the asked host holds it. */
export interface PeerThreadsProjectFacts {
  readonly id: ProjectId;
  readonly type: "code" | "work" | "chat";
  readonly lifecycle: string;
  readonly providerPolicy?: Parameters<typeof effectiveProjectProviderPolicy>[0]["providerPolicy"];
}

/** One open Work or Code thread row ready for cross-computer listing. */
export interface PeerThreadsOpenRow extends Omit<SiblingThreadRow, "reference"> {
  readonly threadId: SiblingThreadId;
  readonly projectId: ProjectId;
}

/** One Work or Code thread's closed state summary for `/threads/state`. */
export interface PeerThreadsStateSummary {
  readonly state: PeerThreadState;
  readonly lastCompletedTurnId?: string;
  readonly lastCompletedTurnAt?: string;
  readonly doneAt?: string;
}

/** Host-side facts this service reads on every request. */
export interface PeerThreadsHostPort {
  readonly readProject: (projectId: ProjectId) => PeerThreadsProjectFacts | undefined;
  readonly listOpenThreads: (
    projectIds: ReadonlySet<string>,
  ) => Promise<ReadonlyArray<PeerThreadsOpenRow>> | ReadonlyArray<PeerThreadsOpenRow>;
  readonly readOpenThread: (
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
}

export interface PeerThreadsServiceOptions {
  readonly authenticate: (request: MemberSignedRequest) => AuthenticatedMemberSender;
  readonly host: PeerThreadsHostPort;
  readonly record: (entry: HubThreadsReadPayload) => void;
  readonly now: () => number;
  readonly clock: () => string;
  readonly maxRequestsPerMinute?: number;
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

export type PeerThreadsStateOutcome =
  | { readonly status: "state"; readonly response: PeerThreadStateResponse }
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
    const admittedProjectIds = new Set<string>();
    for (const projectId of scope.projects) {
      if (this.#projectAdmitted(projectId)) admittedProjectIds.add(String(projectId));
    }
    const candidates =
      admittedProjectIds.size === 0
        ? []
        : await this.#options.host.listOpenThreads(admittedProjectIds);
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
    const before = this.#options.host.readOpenThread(request.projectId, request.threadId);
    if (before === undefined) return { status: "refused", kind: "unauthorized" };
    const entries = await this.#options.host.readTranscript(request.projectId, request.threadId);
    // Re-check Project policy and thread openness after reading the transcript.
    if (!this.#projectAdmitted(request.projectId)) {
      return { status: "refused", kind: "unauthorized" };
    }
    const after = this.#options.host.readOpenThread(request.projectId, request.threadId);
    if (after === undefined || entries === undefined) {
      return { status: "refused", kind: "unauthorized" };
    }
    const windowed = boundThreadMentionTranscript(
      entries.map((entry) => ({ ...entry, text: bounded(entry.text, MAX_ENTRY_CHARACTERS) })),
    );
    const response = decodePeerThreadReadResponse({
      reference: remoteSiblingThreadReference({
        threadId: request.threadId,
        projectId: request.projectId,
        memberId: sender.selfMemberId,
      }),
      title: boundedTitle(after.title),
      state: after.state,
      transcript: windowed.transcript,
      truncated: windowed.truncated,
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
    return { status: "state", response };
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
   * Only active Work and Code Projects with no provider rule (`mode === "all"`)
   * answer cross-computer reads, because this host cannot verify which model
   * the remote asking thread is running.
   */
  #projectAdmitted(projectId: ProjectId): boolean {
    const project = this.#options.host.readProject(projectId);
    if (project === undefined) return false;
    if (project.type !== "code" && project.type !== "work") return false;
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

function byteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}
