import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeThreadUpdated } from "@octant/contracts/thread";
import { threadRoute } from "@octant/domain/thread-policy";
/**
 * Wake-ups a thread's agent asks for, owned by the host. The agent's runtime
 * keeps no schedule of its own: its driver hands each request here through
 * the session's {@link ProviderWakeupSchedule}, and this service journals it
 * on its own `thread-wakeup` aggregate, lists it for the thread, lets the
 * person cancel it, and starts the thread's turn when it comes due, through
 * the same host-turn path a message wake takes, at the thread's own level.
 *
 * A wake-up that came due while the host was down, or while its timer was
 * held back past the grace window, runs once when the host is back. Where
 * the person turned that off in Settings it is journaled as missed and waits
 * for them to run or cancel it. A thread archived or
 * deleted ends every wake-up it had; a purged thread's wake-ups leave with
 * its events, and nothing new is journaled for them.
 */
import { Schema } from "effect";
import {
  ActorId,
  CorrelationId,
  DEFAULT_THREAD_WAKEUPS_WAITING,
  decodeThreadRetentionThreadPurged,
  decodeThreadWakeupChanged,
  decodeThreadWakeupChangedV2,
  decodeThreadWakeupId,
  EventId,
  MAX_THREAD_WAKEUP_PROMPT_CHARACTERS,
  THREAD_RETENTION_EVENT_NAMES,
  THREAD_WAKEUP_AGGREGATE,
  THREAD_WAKEUP_CHANGED,
  THREAD_WAKEUP_CHANGED_V2,
  type MessageSender,
  THREAD_WAKEUP_TURN_HEADING,
  UtcTimestamp,
  type EventActor,
  type EventEnvelope,
  type ThreadWakeup,
  type ThreadWakeupChanged,
  type ThreadWakeupChangedV2,
  type ThreadWakeupCommandResult,
  type ThreadWakeupEndedReason,
  type ThreadWakeupMode,
} from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import {
  admitThreadWakeup,
  describeThreadWakeup,
  nextThreadWakeupFire,
  planCronWakeup,
  planDelayedWakeup,
  threadWakeupDue,
} from "@octant/domain/thread-wakeup-policy";
import type {
  ProviderWakeup,
  ProviderWakeupRequest,
  ProviderWakeupSchedule,
} from "@octant/provider-sdk";
import type { Journal } from "../persistence/journal";
import type { GitlabMergeAssignment, ReadGitlabMerge } from "./threadPullRequestMerge";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

/** What the service asks a mode when a wake-up comes due. */
export interface ThreadWakeupModePort {
  /** Whether the thread still exists, active, in its Project. */
  readonly threadOpen: (threadId: string) => boolean;
  /**
   * Starts one host turn in the thread at its own level with this prompt,
   * through the ordinary turn admission. `busy` means a turn is running or
   * waiting on the person there, so the wake-up is offered again after it.
   */
  readonly startTurn: (
    threadId: string,
    prompt: string,
    submissionId?: string,
    current?: () => boolean,
  ) => Promise<
    | { readonly status: "started"; readonly turnId: string }
    | { readonly status: "busy" }
    | { readonly status: "refused"; readonly message: string }
  >;
}

export type ThreadWakeupTimerHandle = unknown;

/**
 * Where Work and Code session starts and the routes find the service. The
 * service needs both modes' turn paths, so it is built after them and set
 * here; nothing reads it before the host has started.
 */
export interface ThreadWakeupHolder {
  service: ThreadWakeupService | undefined;
}

export type PullRequestMergeObservation =
  | {
      readonly status: "open" | "closed";
      readonly pullRequestId: string;
      readonly bindingKey: string;
    }
  | {
      readonly status: "merged";
      readonly pullRequestId: string;
      readonly bindingKey: string;
      readonly baseBranch: string;
      readonly mergeCommit: string;
    }
  | { readonly status: "unavailable" | "refused"; readonly reason: string };

type MergeSchedule = Extract<ThreadWakeup["schedule"], { kind: "pull-request-merged" }>;
type MergeRequest = (
  | {
      readonly mode: ThreadWakeupMode;
      readonly repository: string;
      readonly number: number;
      readonly baseBranch?: string;
    }
  | (GitlabMergeAssignment & { readonly mode: typeof THREAD_ROUTE.checkout })
) & {
  readonly threadId: string;
  readonly prompt: string;
  readonly signal?: AbortSignal;
  readonly current?: () => boolean;
};

function sameMerge(left: MergeSchedule, right: MergeSchedule): boolean {
  if (left.bindingKey !== right.bindingKey || left.baseBranch !== right.baseBranch) return false;
  if ("forge" in left) {
    return (
      "forge" in right &&
      left.projectId === right.projectId &&
      left.host.toLowerCase() === right.host.toLowerCase() &&
      left.repository.toLowerCase() === right.repository.toLowerCase() &&
      left.mergeRequestId === right.mergeRequestId &&
      left.number === right.number
    );
  }
  return !("forge" in right) && left.pullRequestId === right.pullRequestId;
}

function mergeReference(target: MergeSchedule) {
  return "forge" in target
    ? `${target.host}/${target.repository}!${target.number}`
    : `${target.repository}#${target.number}`;
}

function mergeDescription(target: MergeSchedule) {
  const reference = mergeReference(target);
  const base = target.baseBranch === undefined ? "" : ` into ${target.baseBranch}`;
  const text = `When ${reference} merges${base}`;
  if (!("forge" in target) || text.length <= 256) return text.slice(0, 256);
  // Keep the IID visible even at GitLab's full 1,024-byte path limit.
  return `When …${reference.slice(-128)} merges${base}`.slice(0, 256).trimEnd();
}

export interface ThreadWakeupServiceOptions {
  readonly readGitlabMerge?: ReadGitlabMerge;
  readonly readPullRequest?: (
    mode: ThreadWakeupMode,
    threadId: string,
    repository: string,
    number: number,
  ) => Promise<PullRequestMergeObservation>;
  readonly bindingCurrent?: (
    mode: ThreadWakeupMode,
    threadId: string,
    bindingKey: string,
    forge?: "gitlab",
  ) => boolean;
  readonly journal: Pick<Journal, "append" | "replayAggregateType">;
  readonly clock: () => Date;
  readonly uuid: () => string;
  readonly ports: {
    readonly [THREAD_ROUTE.folder]: ThreadWakeupModePort;
    readonly [THREAD_ROUTE.checkout]: ThreadWakeupModePort;
  };
  /** When this host process started: a wake-up due before it was missed. */
  readonly hostStartedAt?: Date;
  /** Injectable so tests drive due times by hand. */
  readonly schedule?: (atEpochMs: number, fire: () => void) => ThreadWakeupTimerHandle;
  readonly unschedule?: (handle: ThreadWakeupTimerHandle) => void;
  /** How long a wake-up whose thread is busy waits before it is offered again. */
  readonly busyRetryMs?: number;
  /**
   * Whether the host refuses new turns now (an update is draining it). A due
   * wake-up then waits as a busy one does: the turn's admission would refuse
   * it, and a refusal ends the whole schedule.
   */
  readonly refusesNewTurns?: () => boolean;
  /**
   * Why the thread's account runs no turn until the person turns Octant Harness
   * on. A due wake-up waits for that as for a busy thread, since a refusal ends
   * the whole schedule.
   */
  readonly accountRefusal?: (mode: ThreadWakeupMode, threadId: string) => string | undefined;
  /**
   * The person's limits from Settings, read at each request and each due
   * time so a change applies at once. Absent is the defaults: 8 waiting a
   * thread, and a missed wake-up runs once when the host is back.
   */
  readonly limits?: () => ThreadWakeupLimits;
  readonly onError?: (message: string, error: unknown) => void;
}

export interface ThreadWakeupLimits {
  readonly waitingPerThread: number;
  /** Run a wake-up that came due while the host was down or asleep once, on return. */
  readonly runMissedOnReturn: boolean;
}

/** `setTimeout` clamps a delay above 2^31-1 ms to one; a later time is armed in chunks. */
const MAX_TIMER_DELAY_MS = 2_147_483_647;
const BUSY_RETRY_MS = 15_000;
const MERGE_CHECK_MS = 60_000;
const REPLAY_PAGE = 1_000;

/**
 * The prompt a wake-up's turn starts with: the host's heading, so the agent and
 * the transcript read it as a turn the runtime asked for earlier, then what
 * the agent asked to be told.
 */
function threadWakeupTurnPrompt(prompt: string): string {
  return `${THREAD_WAKEUP_TURN_HEADING}\n\n${prompt}`;
}

/**
 * Who a wake-up's turn says sent it: Octant, with the words the thread's own
 * agent left for itself. A turn that opens with what the wake-up waited for
 * shows its whole text, and one with no wake-up in it is Octant's own.
 */
export function threadWakeupSender(threadId: string, prompt: string): MessageSender {
  const heading = `${THREAD_WAKEUP_TURN_HEADING}\n\n`;
  if (!prompt.includes(heading)) return { kind: "wake" };
  return {
    kind: "wake",
    threadId,
    ...(prompt.startsWith(heading) && prompt.length > heading.length
      ? { textAt: { start: heading.length, end: prompt.length } }
      : {}),
  };
}

interface Held {
  wakeup: ThreadWakeup;
  version: number;
  timer: ThreadWakeupTimerHandle | undefined;
  /** Its turn is being started, or it came due on time and waits for a busy thread. */
  firing: boolean;
}

const waiting = (wakeup: ThreadWakeup) => wakeup.status === "pending" || wakeup.status === "missed";

export class ThreadWakeupService {
  readonly #options: ThreadWakeupServiceOptions;
  readonly #held = new Map<string, Held>();
  readonly #hostStartedAt: Date;
  #lifetime: symbol | undefined;

  constructor(options: ThreadWakeupServiceOptions) {
    this.#options = options;
    this.#hostStartedAt = options.hostStartedAt ?? options.clock();
  }

  /**
   * Rebuilds every waiting wake-up from the journal and arms the pending
   * ones. One whose time passed while the host was down is journaled as
   * missed here, before anything could fire it.
   */
  start(): void {
    if (this.#lifetime !== undefined) return;
    this.#lifetime = Symbol();
    let afterSequence = 0;
    for (;;) {
      const page = this.#options.journal.replayAggregateType({
        aggregateType: THREAD_WAKEUP_AGGREGATE,
        afterSequence,
        limit: REPLAY_PAGE,
      });
      for (const event of page) {
        afterSequence = event.globalSequence;
        this.#fold(event);
      }
      if (page.length < REPLAY_PAGE) break;
    }
    for (const held of [...this.#held.values()]) {
      if (held.wakeup.status === "pending") this.#arm(held);
    }
  }

  #limits(): ThreadWakeupLimits {
    return (
      this.#options.limits?.() ?? {
        waitingPerThread: DEFAULT_THREAD_WAKEUPS_WAITING,
        runMissedOnReturn: true,
      }
    );
  }

  stop(): void {
    this.#lifetime = undefined;
    for (const held of this.#held.values()) this.#clearTimer(held);
    this.#held.clear();
  }

  /** The schedule a session of this thread hands its runtime's wake-up requests to. */
  forSession(mode: ThreadWakeupMode, threadId: string): ProviderWakeupSchedule {
    return {
      schedule: async (request) => this.#schedule(mode, threadId, request),
      list: async () =>
        this.list(mode, threadId).flatMap((wakeup) =>
          wakeup.schedule.kind === "pull-request-merged"
            ? []
            : [providerWakeup(wakeup, wakeup.schedule)],
        ),
      cancel: async (id) => {
        const held = this.#heldFor(mode, threadId, id);
        if (held === undefined) {
          return { status: "refused", reason: `No wake-up with id '${id}' waits in this thread.` };
        }
        this.#end(held, "cancelled-by-agent", undefined);
        return { status: "cancelled" };
      },
      cancelDelayed: async () => {
        const delayed = this.#waitingIn(mode, threadId).filter(
          (held) => held.wakeup.schedule.kind === "delay",
        );
        for (const held of delayed) this.#end(held, "cancelled-by-agent", undefined);
        return delayed.length;
      },
    };
  }

  /** The thread's pending and missed wake-ups, soonest first. */
  list(mode: ThreadWakeupMode, threadId: string): ReadonlyArray<ThreadWakeup> {
    return this.#waitingIn(mode, threadId)
      .map((held) => held.wakeup)
      .sort((left, right) => Date.parse(left.nextFireAt) - Date.parse(right.nextFireAt));
  }

  /**
   * Earliest creation time of any pending or missed wake-up per thread in the
   * given mode, for sidebar Waiting status. One pass over held wake-ups.
   */
  threadsWaitingSince(mode: ThreadWakeupMode): ReadonlyMap<string, string> {
    const earliest = new Map<string, string>();
    for (const { wakeup } of this.#held.values()) {
      if (wakeup.mode !== mode || !waiting(wakeup)) continue;
      const held = earliest.get(wakeup.threadId);
      if (held === undefined || Date.parse(wakeup.createdAt) < Date.parse(held)) {
        earliest.set(wakeup.threadId, wakeup.createdAt);
      }
    }
    return earliest;
  }

  read(wakeupId: string): ThreadWakeup | undefined {
    return this.#held.get(wakeupId)?.wakeup;
  }

  /** The person cancels a waiting wake-up of a thread they can open. */
  cancel(wakeupId: string, actor?: EventActor): ThreadWakeupCommandResult {
    const held = this.#held.get(wakeupId);
    if (held === undefined || !waiting(held.wakeup)) {
      return { kind: "thread-wakeup-refused", message: "This wake-up no longer waits." };
    }
    const ended = this.#end(held, "cancelled-by-person", undefined, actor);
    return ended === undefined
      ? { kind: "thread-wakeup-refused", message: "The wake-up could not be cancelled." }
      : { kind: "thread-wakeup-updated", wakeup: ended };
  }

  /** The person runs a missed wake-up now, as its turn would have run. */
  async runMissed(wakeupId: string, actor?: EventActor): Promise<ThreadWakeupCommandResult> {
    const held = this.#held.get(wakeupId);
    if (held === undefined || held.wakeup.status !== "missed" || held.firing) {
      return { kind: "thread-wakeup-refused", message: "Only a missed wake-up can be run now." };
    }
    const refusal = this.#accountRefusal(held);
    if (refusal !== undefined) return { kind: "thread-wakeup-refused", message: refusal };
    if (!this.#append(held, { ...held.wakeup }, "run-requested", actor)) {
      return { kind: "thread-wakeup-refused", message: "The wake-up could not be recorded." };
    }
    if (held.wakeup.schedule.kind === "pull-request-merged") {
      // Import holds pending watches as missed. Run now requests another
      // observation, never permission to skip the saved merge condition.
      held.firing = true;
      try {
        await this.#checkMerge(held, held.wakeup.schedule);
      } finally {
        held.firing = false;
      }
      return held.wakeup.status === "missed"
        ? {
            kind: "thread-wakeup-refused",
            message: "The merge could not be confirmed or the thread is busy. Try again later.",
          }
        : { kind: "thread-wakeup-updated", wakeup: held.wakeup };
    }
    const outcome = await this.#startTurn(held);
    if (outcome === "busy") {
      return {
        kind: "thread-wakeup-refused",
        message:
          this.#accountRefusal(held) ??
          "A turn is running in this thread; run the wake-up once it ends.",
      };
    }
    return { kind: "thread-wakeup-updated", wakeup: held.wakeup };
  }

  /** The single entry point `journal.subscribeCommitted` feeds. */
  onCommittedAppend(append: {
    readonly events: ReadonlyArray<{ readonly eventName: string; readonly payload: unknown }>;
  }): void {
    for (const event of append.events) {
      try {
        this.#watchThread(event);
      } catch (error) {
        this.#options.onError?.("A thread change could not be read for its wake-ups.", error);
      }
    }
  }

  #watchThread(event: { readonly eventName: string; readonly payload: unknown }): void {
    if (event.eventName === "thread.updated@1") {
      const { thread } = decodeThreadUpdated(event.payload);
      const mode = threadRoute(thread);
      if (
        (mode === THREAD_ROUTE.folder && thread.lifecycle !== "active") ||
        (mode === THREAD_ROUTE.checkout && thread.lifecycle === "archived")
      )
        this.#closeThread(mode, thread.id);
    } else if (event.eventName === THREAD_RETENTION_EVENT_NAMES.threadPurged) {
      const purged = decodeThreadRetentionThreadPurged(event.payload);
      if (purged.mode === THREAD_ROUTE.folder || purged.mode === THREAD_ROUTE.checkout) {
        this.#forgetThread(purged.mode, String(purged.threadId));
      }
    }
  }

  #closeThread(mode: ThreadWakeupMode, threadId: string): void {
    for (const held of this.#waitingIn(mode, threadId)) this.#end(held, "thread-closed", undefined);
  }

  /**
   * A purge already removed the thread's wake-up events from the journal, so
   * its wake-ups are only dropped here: ending one would append a new event
   * naming the purged thread, which a restart would replay.
   */
  #forgetThread(mode: ThreadWakeupMode, threadId: string): void {
    for (const held of this.#waitingIn(mode, threadId)) {
      this.#clearTimer(held);
      this.#held.delete(String(held.wakeup.id));
    }
  }

  /** An explicit assignment against this Project's repository, independent of the thread which owns the PR. */
  async schedulePullRequestMerge(
    request: MergeRequest,
  ): Promise<
    | { readonly status: "scheduled"; readonly wakeup: ThreadWakeup }
    | { readonly status: "refused"; readonly reason: string }
  > {
    const { mode, threadId, baseBranch } = request;
    const prompt = request.prompt.trim();
    const unavailable = {
      status: "refused",
      reason: "This thread can no longer wait for this pull request.",
    } as const;
    const lifetime = this.#lifetime;
    const current = () =>
      lifetime !== undefined &&
      this.#lifetime === lifetime &&
      !request.signal?.aborted &&
      request.current?.() !== false &&
      this.#portFor(mode).threadOpen(threadId);
    if (!current()) return unavailable;
    if (!prompt || prompt.length > MAX_THREAD_WAKEUP_PROMPT_CHARACTERS) {
      return {
        status: "refused",
        reason: "Give the merge watch a follow-up of up to 4,096 characters.",
      };
    }
    const observed = await this.#observeMerge(mode, threadId, request);
    if (!current()) return unavailable;
    if ("reason" in observed) {
      return { status: "refused", reason: observed.reason };
    }
    const { schedule } = observed;
    const noun = "forge" in schedule ? "merge request" : "pull request";
    if (observed.status === "closed")
      return { status: "refused", reason: `The ${noun} closed without merging.` };
    if (!this.#bindingCurrent(mode, threadId, schedule)) return unavailable;
    if (
      observed.status === "merged" &&
      baseBranch !== undefined &&
      baseBranch !== observed.baseBranch
    ) {
      return { status: "refused", reason: `The ${noun} merged into another branch.` };
    }
    const waiting = this.#waitingIn(mode, threadId);
    const existing = waiting.find(
      ({ wakeup }) =>
        wakeup.schedule.kind === "pull-request-merged" &&
        sameMerge(wakeup.schedule, schedule) &&
        wakeup.prompt === prompt,
    );
    if (existing) return { status: "scheduled", wakeup: existing.wakeup };
    const admitted = admitThreadWakeup({
      waitingCount: waiting.length,
      waitingLimit: this.#limits().waitingPerThread,
    });
    if (admitted.status === "refused") return admitted;
    const now = this.#options.clock();
    const wakeup: ThreadWakeup = {
      id: decodeThreadWakeupId(this.#options.uuid()),
      mode,
      threadId,
      providerToolName: mode === THREAD_ROUTE.checkout ? "octant_pull_request" : "octant_routines",
      prompt,
      schedule,
      humanSchedule: mergeDescription(schedule),
      createdAt: decodeTimestamp(now.toISOString()),
      nextFireAt: decodeTimestamp(
        new Date(now.getTime() + (observed.status === "merged" ? 0 : MERGE_CHECK_MS)).toISOString(),
      ),
      status: "pending",
    };
    if (!this.#record(wakeup))
      return { status: "refused", reason: "Octant could not record the merge watch." };
    return { status: "scheduled", wakeup };
  }

  #bindingCurrent(mode: ThreadWakeupMode, threadId: string, target: MergeSchedule): boolean {
    return (
      this.#options.bindingCurrent?.(
        mode,
        threadId,
        target.bindingKey,
        "forge" in target ? target.forge : undefined,
      ) === true
    );
  }

  async #observeMerge(
    mode: ThreadWakeupMode,
    threadId: string,
    target: MergeRequest | MergeSchedule,
  ) {
    try {
      if ("forge" in target) {
        if (!this.#options.readGitlabMerge || mode !== THREAD_ROUTE.checkout)
          return {
            status: "refused",
            reason: "GitLab merge waits are unavailable on this host.",
          } as const;
        return await this.#options.readGitlabMerge(threadId, target);
      }
      if (!this.#options.readPullRequest)
        return {
          status: "refused",
          reason: "Pull-request watches are unavailable on this host.",
        } as const;
      const { repository, number, baseBranch } = target;
      const observed = await this.#options.readPullRequest(mode, threadId, repository, number);
      if ("reason" in observed) return observed;
      const schedule: MergeSchedule = {
        kind: "pull-request-merged",
        repository,
        number,
        pullRequestId: observed.pullRequestId,
        bindingKey: observed.bindingKey,
        ...(baseBranch === undefined ? {} : { baseBranch }),
      };
      return { ...observed, schedule };
    } catch {
      return {
        status: "unavailable",
        reason:
          "forge" in target
            ? "The host could not check the merge request."
            : "The host could not check the pull request.",
      } as const;
    }
  }

  async #schedule(
    mode: ThreadWakeupMode,
    threadId: string,
    request: ProviderWakeupRequest,
  ): ReturnType<ProviderWakeupSchedule["schedule"]> {
    const prompt = request.prompt.trim();
    if (prompt.length === 0) return { status: "refused", reason: "A wake-up needs a prompt." };
    if (prompt.length > 4_096) {
      return { status: "refused", reason: "A wake-up's prompt may be at most 4,096 characters." };
    }
    if (!this.#portFor(mode).threadOpen(threadId)) {
      return { status: "refused", reason: "This thread can no longer take wake-ups." };
    }
    const admitted = admitThreadWakeup({
      waitingCount: this.#waitingIn(mode, threadId).length,
      waitingLimit: this.#limits().waitingPerThread,
    });
    if (admitted.status === "refused") return admitted;
    const now = this.#options.clock();
    const planned =
      request.kind === "delay"
        ? planDelayedWakeup({ delaySeconds: request.delaySeconds, now })
        : planCronWakeup({ cron: request.cron, recurring: request.recurring, now });
    if (planned.status === "refused") return planned;
    const schedule =
      request.kind === "delay"
        ? ({ kind: "delay" } as const)
        : ({ kind: "cron", cron: request.cron.trim(), recurring: request.recurring } as const);
    const reason = request.kind === "delay" ? request.reason?.trim().slice(0, 512) : undefined;
    const wakeup: ThreadWakeup = {
      id: decodeThreadWakeupId(this.#options.uuid()),
      mode,
      threadId,
      providerToolName: request.providerToolName.slice(0, 64),
      prompt,
      ...(reason === undefined || reason.length === 0 ? {} : { reason }),
      schedule,
      humanSchedule: describeThreadWakeup({ schedule, fireAt: planned.fireAt }),
      createdAt: decodeTimestamp(now.toISOString()),
      nextFireAt: decodeTimestamp(planned.fireAt.toISOString()),
      ...(planned.expiresAt === undefined
        ? {}
        : { expiresAt: decodeTimestamp(planned.expiresAt.toISOString()) }),
      status: "pending",
    };
    if (!this.#record(wakeup))
      return { status: "refused", reason: "Octant could not record the wake-up." };
    return {
      status: "scheduled",
      wakeup: providerWakeup(wakeup, schedule),
      ...(planned.clampedDelaySeconds === undefined
        ? {}
        : { clampedDelaySeconds: planned.clampedDelaySeconds }),
      ...(planned.wasClamped === undefined ? {} : { wasClamped: planned.wasClamped }),
    };
  }

  #record(wakeup: ThreadWakeup): boolean {
    const held: Held = { wakeup, version: 0, timer: undefined, firing: false };
    if (!this.#append(held, wakeup, "scheduled")) return false;
    this.#held.set(String(wakeup.id), held);
    this.#arm(held);
    return true;
  }

  #fold(event: EventEnvelope): void {
    let changed: ThreadWakeupChanged | ThreadWakeupChangedV2;
    try {
      if (event.eventName === THREAD_WAKEUP_CHANGED_V2)
        changed = decodeThreadWakeupChangedV2(event.payload);
      else if (event.eventName === THREAD_WAKEUP_CHANGED)
        changed = decodeThreadWakeupChanged(event.payload);
      else return;
    } catch (error) {
      this.#options.onError?.("A wake-up event did not decode.", error);
      return;
    }
    const key = String(changed.wakeup.id);
    if (key !== String(event.aggregateId)) return;
    if (!waiting(changed.wakeup)) {
      this.#held.delete(key);
      return;
    }
    this.#held.set(key, {
      wakeup: changed.wakeup,
      version: event.aggregateVersion,
      timer: undefined,
      firing: false,
    });
  }

  #arm(held: Held): void {
    this.#clearTimer(held);
    const at = Date.parse(held.wakeup.nextFireAt);
    const now = this.#options.clock().getTime();
    if (at <= now) {
      queueMicrotask(() => void this.#evaluate(held));
      return;
    }
    const schedule =
      this.#options.schedule ??
      ((when: number, fire: () => void) => setTimeout(fire, Math.max(0, when - Date.now())));
    held.timer = schedule(Math.min(at, now + MAX_TIMER_DELAY_MS), () => void this.#evaluate(held));
  }

  #armRetry(held: Held, delay = this.#options.busyRetryMs ?? BUSY_RETRY_MS): void {
    this.#clearTimer(held);
    const schedule =
      this.#options.schedule ??
      ((when: number, fire: () => void) => setTimeout(fire, Math.max(0, when - Date.now())));
    held.timer = schedule(this.#options.clock().getTime() + delay, () => void this.#evaluate(held));
  }

  #accountRefusal(held: Held): string | undefined {
    return this.#options.accountRefusal?.(held.wakeup.mode, held.wakeup.threadId);
  }

  #clearTimer(held: Held): void {
    if (held.timer === undefined) return;
    const unschedule =
      this.#options.unschedule ??
      ((handle: ThreadWakeupTimerHandle) => clearTimeout(handle as never));
    unschedule(held.timer);
    held.timer = undefined;
  }

  async #evaluate(held: Held): Promise<void> {
    if (this.#held.get(String(held.wakeup.id)) !== held || held.wakeup.status !== "pending") return;
    held.timer = undefined;
    if (held.wakeup.schedule.kind === "pull-request-merged") {
      await this.#checkMerge(held, held.wakeup.schedule);
      return;
    }
    if (!held.firing) {
      const due = threadWakeupDue({
        nextFireAt: new Date(held.wakeup.nextFireAt),
        now: this.#options.clock(),
        hostStartedAt: this.#hostStartedAt,
      });
      if (due === "wait") {
        this.#arm(held);
        return;
      }
      // A missed wake-up runs once on return, and a recurring one then
      // carries on from its next match, unless the person turned that off in
      // Settings: then it waits for their Run now.
      if (due === "missed" && !this.#limits().runMissedOnReturn) {
        this.#append(held, { ...held.wakeup, status: "missed" }, "missed");
        return;
      }
    }
    const outcome = await this.#startTurn(held);
    if (outcome === "busy") this.#armRetry(held);
  }

  async #checkMerge(held: Held, target: MergeSchedule): Promise<void> {
    const { mode, threadId, id } = held.wakeup;
    if (!this.#portFor(mode).threadOpen(threadId)) {
      this.#end(held, "thread-closed", undefined);
      return;
    }
    const stillHeld = () => this.#held.get(String(id)) === held && waiting(held.wakeup);
    const bindingCurrent = () => this.#bindingCurrent(mode, threadId, target);
    const retry = (delay?: number) => {
      if (held.wakeup.status === "pending" && stillHeld()) this.#armRetry(held, delay);
    };
    const noun = "forge" in target ? "merge request" : "pull request";
    if (!bindingCurrent()) {
      this.#end(
        held,
        "refused",
        `The thread no longer has access to this ${noun} in its original Project and checkout.`,
      );
      return;
    }
    // No turn could start whatever the forge says, so it is not asked meanwhile.
    if (this.#accountRefusal(held) !== undefined) {
      retry();
      return;
    }
    const observation = await this.#observeMerge(mode, threadId, target);
    if (!stillHeld()) return;
    if ("reason" in observation) {
      if (observation.status === "unavailable") {
        const seconds =
          "retryAfterSeconds" in observation ? observation.retryAfterSeconds : undefined;
        const backoff =
          typeof seconds === "number" && Number.isFinite(seconds) ? seconds * 1000 : 0;
        retry(Math.min(MAX_TIMER_DELAY_MS, Math.max(MERGE_CHECK_MS, backoff)));
      } else this.#end(held, "refused", observation.reason);
      return;
    }
    if (!sameMerge(target, observation.schedule) || !bindingCurrent()) {
      this.#end(held, "refused", `The ${noun} or the thread’s Project binding changed.`);
      return;
    }
    if (observation.status === "open") {
      retry(MERGE_CHECK_MS);
      return;
    }
    if (
      observation.status !== "merged" ||
      (target.baseBranch !== undefined && target.baseBranch !== observation.baseBranch)
    ) {
      this.#end(
        held,
        "refused",
        observation.status === "closed"
          ? `The ${noun} closed without merging.`
          : `The ${noun} merged into another branch.`,
      );
      return;
    }
    const evidence = `${mergeReference(target)} merged at commit ${observation.mergeCommit}.`;
    const lifetime = this.#lifetime;
    // Work accepts a turn before its provider finishes starting. Its fired receipt
    // consumes the watch, but the same host, thread and binding must still authorize launch.
    const current = () =>
      this.#lifetime === lifetime &&
      (stillHeld() || held.wakeup.endedReason === "fired") &&
      bindingCurrent() &&
      this.#portFor(mode).threadOpen(threadId);
    if ((await this.#startTurn(held, { evidence, current })) === "busy")
      retry("forge" in target ? MERGE_CHECK_MS : undefined);
  }

  /** Starts the wake-up's turn and journals what came of it. */
  async #startTurn(
    held: Held,
    merge?: { readonly evidence: string; readonly current: () => boolean },
  ): Promise<"started" | "busy" | "ended"> {
    const port = this.#portFor(held.wakeup.mode);
    if (!port.threadOpen(held.wakeup.threadId)) {
      this.#end(held, "thread-closed", undefined);
      return "ended";
    }
    // A busy thread's retries, or a missed one the person runs, can come
    // round after a recurring wake-up's lifetime; it ends there, before a
    // turn is admitted, never after one started.
    if (
      held.wakeup.expiresAt !== undefined &&
      this.#options.clock().getTime() > Date.parse(held.wakeup.expiresAt)
    ) {
      this.#end(held, "expired", undefined);
      return "ended";
    }
    held.firing = true;
    if (this.#options.refusesNewTurns?.() === true || this.#accountRefusal(held) !== undefined) {
      // Held back by a drain or by Octant Harness's switch, as by a busy
      // thread: a pending wake-up keeps its on-time standing, so a hold longer
      // than the due-time grace does not make it missed. The standing is in
      // memory only; a restart meanwhile judges it by its due time again.
      if (held.wakeup.status === "missed") held.firing = false;
      return "busy";
    }
    let result: Awaited<ReturnType<ThreadWakeupModePort["startTurn"]>>;
    try {
      const prompt = threadWakeupTurnPrompt(held.wakeup.prompt);
      result =
        merge === undefined
          ? await port.startTurn(held.wakeup.threadId, prompt)
          : await port.startTurn(
              held.wakeup.threadId,
              `${merge.evidence}\n\n${prompt}`,
              String(held.wakeup.id),
              merge.current,
            );
    } catch (error) {
      result = {
        status: "refused",
        message: error instanceof Error ? error.message : "The turn could not be started.",
      };
    }
    if (!waiting(held.wakeup) || this.#held.get(String(held.wakeup.id)) !== held) {
      // Cancelled or closed while the turn was being started.
      return "ended";
    }
    if (
      result.status === "busy" ||
      (result.status === "refused" && this.#accountRefusal(held) !== undefined)
    ) {
      // A missed wake-up the person ran stays missed; a pending one keeps
      // its on-time standing and is offered again after the thread's turn. So
      // does one refused because Octant Harness went off since it was asked.
      if (held.wakeup.status === "missed") held.firing = false;
      return "busy";
    }
    held.firing = false;
    if (result.status === "refused") {
      this.#end(held, "refused", result.message);
      return "ended";
    }
    const now = this.#options.clock();
    const fired = {
      lastFiredAt: decodeTimestamp(now.toISOString()),
      lastTurnId: result.turnId.slice(0, 255),
    };
    const next =
      held.wakeup.schedule.kind === "cron"
        ? nextThreadWakeupFire({
            cron: held.wakeup.schedule.cron,
            recurring: held.wakeup.schedule.recurring,
            expiresAt:
              held.wakeup.expiresAt === undefined ? undefined : new Date(held.wakeup.expiresAt),
            now,
          })
        : undefined;
    if (next !== undefined) {
      const { detail: _detail, ...rest } = held.wakeup;
      this.#append(
        held,
        { ...rest, ...fired, status: "pending", nextFireAt: decodeTimestamp(next.toISOString()) },
        "fired",
      );
      this.#arm(held);
      return "started";
    }
    const recurring = held.wakeup.schedule.kind === "cron" && held.wakeup.schedule.recurring;
    if (
      !this.#end(held, recurring ? "expired" : "fired", merge?.evidence, undefined, fired) &&
      merge !== undefined
    )
      return "busy";
    return "started";
  }

  #end(
    held: Held,
    reason: ThreadWakeupEndedReason,
    detail: string | undefined,
    actor?: EventActor,
    fired?: { readonly lastFiredAt: ThreadWakeup["lastFiredAt"]; readonly lastTurnId: string },
  ): ThreadWakeup | undefined {
    this.#clearTimer(held);
    // A long GitLab path can fill the entire receipt. Keep the IID and
    // merge revision at its end. The schedule retains the full path.
    const trimmed =
      reason === "fired" && detail !== undefined && detail.length > 512
        ? `…${detail.slice(-511)}`
        : detail?.trim().slice(0, 512);
    const { detail: _previous, ...rest } = held.wakeup;
    const ended: ThreadWakeup = {
      ...rest,
      ...fired,
      status: "ended",
      endedReason: reason,
      ...(trimmed === undefined || trimmed.length === 0 ? {} : { detail: trimmed }),
    };
    if (!this.#append(held, ended, reason === "fired" ? "fired" : "ended", actor)) return undefined;
    this.#held.delete(String(held.wakeup.id));
    return ended;
  }

  /** Journals the wake-up's new state; the in-memory copy changes only once it is committed. */
  #append(
    held: Held,
    next: ThreadWakeup,
    change: ThreadWakeupChanged["change"],
    actor?: EventActor,
  ): boolean {
    try {
      this.#options.journal.append({
        aggregate: { aggregateType: THREAD_WAKEUP_AGGREGATE, aggregateId: String(next.id) },
        expectedVersion: held.version,
        events: [
          {
            eventId: decodeEventId(this.#options.uuid()),
            eventName: "forge" in next.schedule ? THREAD_WAKEUP_CHANGED_V2 : THREAD_WAKEUP_CHANGED,
            eventVersion: 1,
            hostId: LOCAL_HOST_ID,
            correlationId: decodeCorrelationId(this.#options.uuid()),
            actor: actor ?? { kind: "system", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) },
            occurredAt: decodeTimestamp(this.#options.clock().toISOString()),
            payload: { wakeup: next, change },
          },
        ],
      });
    } catch (error) {
      this.#options.onError?.("A wake-up change could not be journaled.", error);
      return false;
    }
    held.version += 1;
    held.wakeup = next;
    return true;
  }

  #waitingIn(mode: ThreadWakeupMode, threadId: string): Held[] {
    return [...this.#held.values()].filter(
      (held) =>
        held.wakeup.mode === mode && held.wakeup.threadId === threadId && waiting(held.wakeup),
    );
  }

  #heldFor(mode: ThreadWakeupMode, threadId: string, id: string): Held | undefined {
    const held = this.#held.get(id);
    return held !== undefined &&
      held.wakeup.mode === mode &&
      held.wakeup.threadId === threadId &&
      waiting(held.wakeup)
      ? held
      : undefined;
  }

  #portFor(mode: ThreadWakeupMode): ThreadWakeupModePort {
    return mode === THREAD_ROUTE.folder
      ? this.#options.ports[THREAD_ROUTE.folder]
      : this.#options.ports[THREAD_ROUTE.checkout];
  }
}

function providerWakeup(
  wakeup: ThreadWakeup,
  schedule: ProviderWakeup["schedule"],
): ProviderWakeup {
  return {
    id: String(wakeup.id),
    schedule,
    prompt: wakeup.prompt,
    humanSchedule: wakeup.humanSchedule,
    nextFireAt: wakeup.nextFireAt,
    status: wakeup.status === "missed" ? "missed" : "pending",
  };
}
