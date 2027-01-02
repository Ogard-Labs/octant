import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeSiblingThreadId,
  HubMemberId,
  MAX_CODE_OPERATION_SUMMARY_BYTES,
  ProjectId,
  type CoordinatorWorkerState,
  type ThreadMemberActionSentPayload,
  type FolderThreadAccess,
} from "@octant/contracts";
import {
  accessLevelName,
  parseRemoteSiblingThreadReference,
  type CoordinatorVoiceEvidenceItem,
} from "@octant/domain";
import { Schema } from "effect";
import type { PeerThreadActionsJournal } from "../hub/peerThreadActionsJournal";
import type { RemoteThreadsPort } from "../hub/remoteThreadsClient";
import type { AskOnCallerThread } from "../siblingThreads/threadsToolCaller";

type PollTime = { readonly at: number; readonly reserved: boolean };

export const LINKED_WORKER_GUIDANCE =
  "For work on another computer, list workerProjects. Start with member and projectId for a named computer or targets for automatic placement. Start independent assignments together. Read each reply and report its reference.";

export const WorkerTargets = Schema.Array(
  Schema.Struct({ member: HubMemberId, projectId: ProjectId }),
).check(Schema.isMinLength(1), Schema.isMaxLength(256));

export interface LinkedPlacement {
  readonly targets: typeof WorkerTargets.Type;
  readonly current: () => boolean;
  readonly askApproval?: AskOnCallerThread;
  readonly signal?: AbortSignal;
}

interface LinkedStart {
  readonly callerThreadId: string;
  readonly assignmentId: string;
  readonly linked: LinkedPlacement;
  readonly mode: FolderBoundRoute;
  readonly title: string;
  readonly prompt: string;
  readonly level: FolderThreadAccess;
  readonly ask: boolean;
  readonly providerInstanceId?: string;
  readonly modelId?: string;
  readonly reasoning?: string;
  readonly options?: Readonly<Record<string, string | boolean>>;
}

type Answer = { readonly result: unknown; readonly isError: boolean };
type RecordOfStart = ThreadMemberActionSentPayload;
const refused = (message: string): Answer => ({
  isError: true,
  result: { status: "refused", reason: "unavailable", message },
});
const unknownStart =
  "The computer may have started this worker. Check its threads before trying again.";
const active = (entry: RecordOfStart) =>
  entry.worker?.state === "working" || entry.worker?.state === "waiting-for-person";
const referenceOf = (entry: RecordOfStart) =>
  `${entry.targetThreadId}@${entry.projectId}@${entry.memberId}`;
const launchAnswer = (entry: RecordOfStart): Answer =>
  entry.targetThreadId === undefined
    ? refused(entry.outcome === "pending" ? unknownStart : "This worker did not start.")
    : {
        isError: false,
        result: {
          status: "started",
          reference: referenceOf(entry),
          firstTurn: entry.worker?.state === "created" ? "not-started" : "started",
        },
      };

/** What a linked worker did, and the computer it runs on while that is linked. */
export interface LinkedWorkerChange {
  readonly threadId: string;
  readonly state: CoordinatorWorkerState;
  readonly computer?: string;
}

export type LinkedWorkerPort = Pick<
  LinkedWorkers,
  "start" | "replay" | "openCount" | "roster" | "refresh" | "saw" | "hasComputers"
> & {
  readonly voiceEvidence?: LinkedWorkers["voiceEvidence"];
};

/** The coordinator host owns each assignment. The selected computer owns its thread and transcript. */
export class LinkedWorkers {
  readonly #remote: RemoteThreadsPort;
  readonly #now: () => number;
  readonly #polls = new Map<string, { nextSlot: number; assigned: Map<string, PollTime> }>();
  readonly #journal: Pick<PeerThreadActionsJournal, "workers" | "recordSent">;

  constructor(
    remote: RemoteThreadsPort,
    journal: Pick<PeerThreadActionsJournal, "workers" | "recordSent">,
    now: () => number = Date.now,
  ) {
    this.#remote = remote;
    this.#now = now;
    this.#journal = journal;
  }

  replay(caller: string, assignmentId: string): Answer | undefined {
    const entry = this.#journal
      .workers(caller)
      .find((row) => row.worker?.assignmentId === assignmentId);
    return entry === undefined ? undefined : launchAnswer(entry);
  }

  openCount(caller: string): number {
    return this.#journal.workers(caller).filter(active).length;
  }

  /** Whether any computer is linked now, so a worker could start on another one. */
  hasComputers(): boolean {
    return this.#remote.members().length > 0;
  }

  roster(caller: string): ReadonlyArray<string> {
    const rows = this.#journal
      .workers(caller)
      .filter((row) => row.targetThreadId !== undefined || row.outcome === "pending");
    if (rows.length === 0) return [];
    return [
      "Linked workers (thread@project@computer). Use octant_threads read for replies, send for revisions and interrupt to stop work.",
      ...rows
        .slice(0, 32)
        .map((row) =>
          row.targetThreadId === undefined
            ? `- Unconfirmed start in ${row.projectId}@${row.memberId} at ${row.occurredAt}. List its threads before retrying.`
            : `- ${referenceOf(row)}: ${row.worker?.state} (updated ${row.occurredAt})`,
        ),
      ...(rows.length > 32 ? [`Showing the newest 32 of ${rows.length} linked workers.`] : []),
    ];
  }

  /**
   * Authoritative cross-computer/cross-Project linked worker facts for voice
   * briefings, reporting actual member reachability rather than assuming online.
   */
  voiceEvidence(
    caller: string,
    mode: "checkout" | "folder",
  ): ReadonlyArray<CoordinatorVoiceEvidenceItem> {
    const connectedMembers = new Map(
      this.#remote.members().map((member) => [member.memberId, member.name]),
    );
    return this.#journal
      .workers(caller)
      .filter((row) => row.targetThreadId !== undefined)
      .slice(0, 32)
      .map((row) => {
        const memberName = connectedMembers.get(row.memberId);
        const reachable = memberName !== undefined;
        const workerState = row.worker?.state;
        const status: CoordinatorVoiceEvidenceItem["status"] =
          workerState === "waiting-for-person"
            ? "needs-approval"
            : workerState === "working"
              ? "running"
              : workerState === "unavailable"
                ? "failed"
                : workerState === "done"
                  ? "done"
                  : "completed";
        const updatedAtMs = Date.parse(row.occurredAt);
        const safeUpdatedAt = Number.isFinite(updatedAtMs) ? updatedAtMs : this.#now();
        const workerId = String(row.targetThreadId);
        return {
          workerId,
          workerTitle: `${workerId} (${memberName ?? row.memberId})`,
          projectId: String(row.projectId),
          projectName:
            memberName !== undefined ? `${row.projectId} @ ${memberName}` : String(row.projectId),
          mode,
          linked: true,
          // Live reachability and non-refused grant required; never claim active
          // authority for disconnected or refused remote workers.
          grantActive: reachable && row.outcome !== "refused",
          visibleToCaller: reachable && row.outcome !== "refused",
          hostReachable: reachable,
          status,
          summary: reachable ? (workerState ?? "linked") : "Linked computer is offline.",
          updatedAtMs: safeUpdatedAt,
          stale: !reachable,
          evidenceKey: `linked:${row.memberId}:${workerId}:${status}:${String(safeUpdatedAt)}`,
        };
      });
  }

  async start(input: LinkedStart): Promise<Answer> {
    const { callerThreadId, assignmentId, linked, mode } = input;
    const replay = this.replay(callerThreadId, assignmentId);
    if (replay !== undefined) return replay;
    if (!linked.current() || linked.signal?.aborted)
      return refused("This coordinator can no longer start the worker.");
    // Only the named computers receive a grant query. No task text accompanies it.
    const computers = new Map(this.#remote.members().map((row) => [row.memberId, row.name]));
    const grants = new Map(
      [...new Set(linked.targets.map((target) => target.member))]
        .filter((member) => computers.has(member))
        .map((member) => [
          member,
          {
            current: this.#remote.captureLink(member),
            offer: this.#remote.grant(member),
          },
        ]),
    );
    const open = this.#journal.workers(callerThreadId).filter(active);
    const candidates = await Promise.all(
      linked.targets.map(async (target) => {
        const grant = grants.get(target.member);
        if (grant === undefined) return [];
        const answer = await grant.offer;
        if (answer.status !== "granted") return [];
        const offered = answer.response.workerProjects;
        const project = offered?.projects.find(
          (candidate) => candidate.projectId === target.projectId && candidate.mode === mode,
        );
        if (offered === undefined || project === undefined) return [];
        const count = open.filter((row) => row.memberId === target.member).length;
        return [
          {
            member: target.member,
            current: grant.current,
            projectId: project.projectId,
            name: project.name,
            count,
            load: { light: 0, busy: 1, heavy: 2 }[offered.load],
          },
        ];
      }),
    );
    const selected = candidates.flat().sort((a, b) => a.count - b.count || a.load - b.load)[0];
    if (!selected)
      return refused(
        "No selected computer offers that kind of Project for workers. Check list for reachable computers and their workerProjects.",
      );
    const { member, projectId } = selected;
    const linkChanged = () => refused("The link changed. Review this computer and start again.");
    if (!selected.current()) return linkChanged();
    if (input.ask) {
      const modelNote =
        input.providerInstanceId !== undefined || input.modelId !== undefined
          ? ` using ${[input.providerInstanceId, input.modelId].filter((part) => part !== undefined).join(" / ")}`
          : "";
      const summary = `Start a ${mode} worker${modelNote} on ${JSON.stringify(computers.get(member))} (${member}), Project ${JSON.stringify(selected.name)} (${projectId}), at most ${accessLevelName(input.level)}?\n${input.title}\n${input.prompt}`;
      if (Buffer.byteLength(summary) > MAX_CODE_OPERATION_SUMMARY_BYTES)
        return refused("Shorten the worker request so the whole assignment fits in its approval.");
      if ((await linked.askApproval?.(summary, linked.signal)) !== "approved")
        return refused("The linked worker was not approved.");
      if (!selected.current()) return linkChanged();
    }
    if (!linked.current() || linked.signal?.aborted)
      return refused("This coordinator can no longer start the worker.");
    // Reserve the assignment before the network call. Losing the answer must never
    // turn a replay into a second launch, even on a different computer.
    const base = { memberId: member, projectId, action: "launch" as const };
    this.#journal.recordSent(callerThreadId, {
      ...base,
      outcome: "pending",
      worker: { assignmentId, state: "unconfirmed" },
    });
    const answer = await this.#remote.act(
      member,
      {
        operation: "launch",
        projectId,
        workerMode: mode,
        callerThreadId: decodeSiblingThreadId(callerThreadId),
        callerLevel: input.level,
        fields: {
          title: input.title,
          message: input.prompt,
          ...(input.providerInstanceId === undefined
            ? {}
            : { providerInstanceId: input.providerInstanceId }),
          ...(input.modelId === undefined ? {} : { modelId: input.modelId }),
          ...(input.reasoning === undefined ? {} : { reasoning: input.reasoning }),
          ...(input.options === undefined ? {} : { options: input.options }),
          ...(mode === THREAD_ROUTE.checkout ? { workspaceStrategy: { type: "worktree" } } : {}),
        },
      },
      linked.signal === undefined ? undefined : { signal: linked.signal },
    );
    if (answer.status === "refused" || answer.response.isError) {
      // A cancelled request or broken connection can look unreachable even
      // after the other computer has started the worker. Keep the reservation.
      if (
        answer.status === "refused" &&
        (answer.kind === "no-answer" ||
          answer.kind === "unreachable" ||
          answer.kind === "unavailable")
      )
        return refused(unknownStart);
      this.#journal.recordSent(callerThreadId, {
        ...base,
        outcome: "refused",
        worker: { assignmentId, state: "unavailable" },
      });
      return refused(
        "That computer refused the worker. Check its Project, access and provider settings.",
      );
    }
    // Only a qualified reference to the selected Project can enter the host roster.
    const result = answer.response.result;
    const thread: unknown =
      typeof result === "object" &&
      result !== null &&
      "threads" in result &&
      Array.isArray(result.threads) &&
      result.threads.length === 1
        ? result.threads[0]
        : undefined;
    if (
      typeof thread !== "object" ||
      thread === null ||
      !("reference" in thread) ||
      typeof thread.reference !== "string" ||
      !("status" in thread) ||
      (thread.status !== "started" && thread.status !== "created")
    )
      return refused(unknownStart);
    const parsed = parseRemoteSiblingThreadReference(thread.reference);
    if (parsed === undefined || parsed.projectId !== projectId || parsed.memberId !== member)
      return refused(unknownStart);
    this.#journal.recordSent(callerThreadId, {
      ...base,
      targetThreadId: parsed.threadId,
      outcome: "done",
      worker: { assignmentId, state: thread.status === "started" ? "working" : "created" },
    });
    return this.replay(callerThreadId, assignmentId) ?? refused(unknownStart);
  }

  // Leave room for the person's reads and actions within the shared 60 requests
  // per minute. An assignment at the front of a large roster waits its turn too.
  #due(member: string, assignment: string): boolean {
    const now = this.#now();
    const polls = this.#polls.get(member) ?? {
      nextSlot: now,
      assigned: new Map<string, PollTime>(),
    };
    this.#polls.set(member, polls);
    for (const [id, slot] of polls.assigned) {
      if (now - slot.at > 60_000) polls.assigned.delete(id);
    }
    const slot = polls.assigned.get(assignment);
    if (slot !== undefined && slot.at > now) return false;
    if (!slot?.reserved) {
      const at = Math.max(now, polls.nextSlot);
      polls.nextSlot = at + 2_000;
      if (at > now) {
        polls.assigned.set(assignment, { at, reserved: true });
        return false;
      }
    }
    polls.assigned.set(assignment, { at: now + 15_000, reserved: false });
    return true;
  }

  /** The coordinator's own look told it this state, so no poll is to report it as a change. */
  saw(caller: string, reference: string, state: CoordinatorWorkerState): void {
    const entry = this.#journal
      .workers(caller)
      .find((row) => active(row) && referenceOf(row) === reference);
    if (entry !== undefined && entry.worker?.state !== state) this.#record(caller, entry, state);
  }

  #record(
    caller: string,
    entry: RecordOfStart,
    state: NonNullable<RecordOfStart["worker"]>["state"],
  ): void {
    if (entry.targetThreadId === undefined || entry.worker === undefined) return;
    this.#journal.recordSent(caller, {
      memberId: entry.memberId,
      projectId: entry.projectId,
      targetThreadId: entry.targetThreadId,
      action: "worker-state",
      outcome: state === "unavailable" ? "refused" : "done",
      worker: { assignmentId: entry.worker.assignmentId, state },
    });
  }

  /**
   * Poll only unfinished turns. A new send resumes observation. A lost
   * connection never means finished. A worker that waited and works again is
   * a change too: it has nothing to say until it stops.
   */
  async refresh(caller: string): Promise<ReadonlyArray<LinkedWorkerChange>> {
    const entries = this.#journal.workers(caller).filter(active);
    const changes = await Promise.all(
      entries.map(async (entry): Promise<LinkedWorkerChange | undefined> => {
        if (entry.targetThreadId === undefined || entry.worker === undefined) return undefined;
        if (!this.#due(entry.memberId, entry.worker.assignmentId)) return undefined;
        const threadId = decodeSiblingThreadId(entry.targetThreadId);
        const read = await this.#remote.state(entry.memberId, entry.projectId, threadId);
        if (
          read.status === "refused" &&
          read.kind !== "unauthorized" &&
          read.kind !== "unsupported"
        )
          return undefined;
        const state =
          read.status === "refused"
            ? "unavailable"
            : read.response.state === "waiting"
              ? "waiting-for-person"
              : read.response.state;
        if (state === entry.worker.state) return undefined;
        const latest = this.#journal
          .workers(caller)
          .find((row) => row.worker?.assignmentId === entry.worker?.assignmentId);
        if (latest?.version !== entry.version) return undefined;
        this.#record(caller, entry, state);
        if (state === "unavailable") return undefined;
        const computer = this.#remote
          .members()
          .find(({ memberId }) => memberId === entry.memberId)?.name;
        return { threadId, state, ...(computer === undefined ? {} : { computer }) };
      }),
    );
    return changes.filter((change) => change !== undefined);
  }
}
