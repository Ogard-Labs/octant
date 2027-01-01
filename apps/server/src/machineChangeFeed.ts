import {
  THREAD_PROTOCOL,
  THREAD_ROUTE,
  THREAD_NAVIGATION_TOPIC,
} from "@octant/contracts/thread-protocol";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import { randomUUID } from "node:crypto";
import { SAVED_NOTE_AGGREGATE_TYPE } from "@octant/contracts/saved-notes";
import { TODO_AGGREGATE_TYPE, TODO_LIST_HOST_AGGREGATE_TYPE } from "@octant/contracts/todos";
import {
  BROWSER_CAPTURE_AGGREGATE_TYPE,
  BROWSER_STEP_AGGREGATE_TYPE,
  CONTEXT_COMPACTION_EVENT_NAMES,
  IMAGE_JOB_AGGREGATE_TYPE,
  NATIVE_HARNESS_SESSION_AGGREGATE_TYPE,
  NATIVE_HARNESS_SESSION_EVENT_NAMES,
  THREAD_FOLLOW_UP_SUGGESTIONS_AGGREGATE_TYPE,
  THREAD_FINISHED_RECEIPT_AGGREGATE_TYPE,
  THREAD_LINKED_ISSUES_AGGREGATE,
  THREAD_RETENTION_EVENT_NAMES,
  THREAD_SIDE_TASKS_AGGREGATE_TYPE,
  USAGE_RESUME_CANCELLED,
  USAGE_RESUME_SCHEDULED,
  USAGE_RESUME_SETTLED,
} from "@octant/contracts";
import {
  CHANGE_NOTICE_AGGREGATE_TYPE,
  GROUP_ENDED_AGGREGATE_TYPE,
} from "@octant/contracts/access-activity";
import { PROVIDER_KEY_AGGREGATE_TYPE } from "@octant/contracts/provider-key-journal";
import {
  CODE_PROJECT_GITLAB_MERGE_WHEN_READY_AGGREGATE,
  CODE_PROJECT_PULL_REQUEST_SWITCHES_AGGREGATE,
} from "@octant/contracts/code-project-pull-request-switches";
import { REMOTE_ACCESS_EVENT_NAMES } from "@octant/contracts/remote-access";
import {
  decodeMachineChangeFrame,
  type MachineChangeFrame,
  type MachineChangeTopic,
} from "@octant/contracts/machine-changes";
import { CANVAS_CHOICE_ANSWER_AGGREGATE_TYPE } from "./canvas/canvasChoiceAnswerService";
import { COORDINATOR_ESCALATION_AGGREGATE_TYPE } from "./coordinator/coordinatorEscalationJournal";
import { THREAD_MESSAGE_STEERING_AGGREGATE_TYPE } from "./messageQueue/threadMessageSteeredRecord";

interface Subscriber {
  readonly queue: MachineChangeFrame[];
  readonly signal: AbortSignal;
  readonly onAbort: () => void;
  resolve: (() => void) | undefined;
  closed: boolean;
}

export type MachineChangeWaitOutcome = "changed" | "capacity" | "closed" | "aborted";

interface InternalWaiter {
  readonly topic: MachineChangeTopic;
  readonly resolve: (outcome: MachineChangeWaitOutcome) => void;
}

const ALL_NAVIGATION = [
  THREAD_NAVIGATION_TOPIC.text,
  THREAD_NAVIGATION_TOPIC.folder,
  THREAD_NAVIGATION_TOPIC.checkout,
] as const satisfies ReadonlyArray<MachineChangeTopic>;
const DEFAULT_MAX_FRAMES = 256;
const MAX_SUBSCRIBERS = 32;
const MAX_PENDING_FRAMES = 32;
/** How many runs and sessions keep their mode for later events that only name them. */
const MAX_REMEMBERED_MODES = 2_048;
/** Bounded fallback when internal waits cannot claim one of the shared feed slots. */
export const MACHINE_CHANGE_CAPACITY_FALLBACK_MS = 250;
/**
 * Paired devices that may follow the feed at once. They hold subscriber slots
 * the host's own windows need, so a ninth is told the feed is busy and keeps
 * its focus reads (maintainer decision, 2026-12-13).
 */
export const MAX_REMOTE_FOLLOWERS = 8;

/** One bounded process-local invalidation feed shared by every product mode. */
export class MachineChangeFeed {
  readonly #frames: MachineChangeFrame[] = [];
  readonly #subscribers = new Set<Subscriber>();
  readonly #waiters = new Set<InternalWaiter>();
  readonly #maxFrames: number;
  readonly #epoch: string;
  readonly #modes = new Map<string, ThreadRoute>();
  #nextSequence = 1;
  #remoteFollowers = 0;
  #closed = false;

  constructor(options: { readonly maxFrames?: number; readonly epoch?: string } = {}) {
    this.#maxFrames = options.maxFrames ?? DEFAULT_MAX_FRAMES;
    this.#epoch = options.epoch ?? randomUUID();
  }

  head(): number {
    return this.#nextSequence - 1;
  }

  /**
   * Claims one of the slots a paired device may follow the feed from. The
   * returned release frees it once, however often it is called; no slot means
   * the feed is busy.
   */
  reserveRemoteFollower(): (() => void) | undefined {
    if (this.#remoteFollowers >= MAX_REMOTE_FOLLOWERS) return undefined;
    this.#remoteFollowers += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#remoteFollowers -= 1;
    };
  }

  /** This process's identity; every frame carries it, and a cursor names it. */
  epoch(): string {
    return this.#epoch;
  }

  /**
   * Waits for one committed invalidation on `topic` and reports why the wait
   * ended so internal stream loops can back off on saturation instead of
   * treating capacity rejection as a fresh change.
   */
  waitForOutcome(
    topic: MachineChangeTopic,
    signal: AbortSignal,
  ): Promise<MachineChangeWaitOutcome> {
    if (this.#closed) return Promise.resolve("closed");
    if (signal.aborted) return Promise.resolve("aborted");
    if (this.#subscribers.size + this.#waiters.size >= MAX_SUBSCRIBERS) {
      return Promise.resolve("capacity");
    }
    return new Promise<MachineChangeWaitOutcome>((resolve) => {
      let settled = false;
      const finish = (outcome: MachineChangeWaitOutcome) => {
        if (settled) return;
        settled = true;
        this.#waiters.delete(waiter);
        signal.removeEventListener("abort", onAbort);
        resolve(outcome);
      };
      const onAbort = () => finish("aborted");
      const waiter: InternalWaiter = { topic, resolve: finish };
      this.#waiters.add(waiter);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  async waitFor(topic: MachineChangeTopic, signal: AbortSignal): Promise<void> {
    const outcome = await this.waitForOutcome(topic, signal);
    if (outcome === "capacity") {
      await waitBoundedFallback(MACHINE_CHANGE_CAPACITY_FALLBACK_MS, signal);
      return;
    }
    if (outcome === "closed") {
      throw new Error("Machine change feed is closed.");
    }
  }

  publishCommitted(input: {
    readonly events: ReadonlyArray<{
      readonly aggregateType: string;
      readonly aggregateId?: unknown;
      readonly eventName?: string;
      readonly payload?: unknown;
    }>;
  }): void {
    const topics = new Set<MachineChangeTopic>();
    let workSettingsChanged = false;
    let wakeTextWaiters = false;
    for (const event of input.events) {
      if (event.aggregateType === "folder-settings") workSettingsChanged = true;
      const mode = this.#onlyModeChanged(event);
      const changes = (topic: MachineChangeTopic) =>
        mode === undefined || !topic.endsWith("-navigation") || topic === `${mode}-navigation`;
      for (const topic of topicsForEvent(event)) if (changes(topic)) topics.add(topic);
      if (isFolderlessThreadStreamDeltaEvent(event)) {
        // Streaming text/tool/citation chunks wake held text thread streams
        // without broadcasting a sidebar navigation invalidation to every window.
        wakeTextWaiters = true;
      }
      if (this.#auxiliaryDurableListsChanged(event)) {
        topics.add("browser-captures");
        topics.add("thread-follow-ups");
        topics.add("thread-message-queue");
      }
      if (this.#approvalChanged(event)) {
        for (const topic of ALL_NAVIGATION) if (changes(topic)) topics.add(topic);
      } else if (this.#questionChanged(event)) {
        topics.add(THREAD_NAVIGATION_TOPIC.folder);
        topics.add(THREAD_NAVIGATION_TOPIC.checkout);
      }
    }
    this.publish([...topics], workSettingsChanged);
    if (wakeTextWaiters && !topics.has(THREAD_NAVIGATION_TOPIC.text)) {
      this.#wakeWaiters([THREAD_NAVIGATION_TOPIC.text]);
    }
  }

  /**
   * The one mode whose lists this event can change, when the event, or an
   * earlier one this process saw, names it. Only Work and Code narrow: the
   * window's Needs you read follows their notices and not Chat's, so anything
   * of a text thread's keeps every list. A run, routine run or session this
   * process did not see start also keeps every list.
   */
  #onlyModeChanged(event: {
    readonly aggregateType: string;
    readonly aggregateId?: unknown;
    readonly eventName?: string;
    readonly payload?: unknown;
  }): FolderBoundRoute | undefined {
    const mode = this.#modeOf(event);
    return mode === THREAD_ROUTE.text ? undefined : mode;
  }

  #modeOf(event: {
    readonly aggregateType: string;
    readonly aggregateId?: unknown;
    readonly eventName?: string;
    readonly payload?: unknown;
  }): ThreadRoute | undefined {
    const { aggregateType, eventName, payload } = event;
    if (aggregateType === "agent-run") {
      if (eventName === "agent.run-requested@1") {
        return this.#remember(
          field(payload, "run", "id"),
          field(payload, "run", "routingReceipt", "mode"),
        );
      }
      return eventName === "agent.run-status-changed@1"
        ? this.#recall(field(payload, "runId"))
        : undefined;
    }
    if (aggregateType === "automation-run") {
      if (eventName === "automation-run-created@1") {
        return this.#remember(
          field(payload, "run", "id"),
          field(payload, "run", "definitionSnapshot", "mode"),
        );
      }
      return eventName === "automation-run-status-changed@1"
        ? this.#recall(field(payload, "runId"))
        : undefined;
    }
    if (aggregateType !== NATIVE_HARNESS_SESSION_AGGREGATE_TYPE) return undefined;
    const names = NATIVE_HARNESS_SESSION_EVENT_NAMES;
    if (eventName === names.started) {
      return this.#remember(event.aggregateId, field(payload, "mode"));
    }
    return eventName === names.paused ||
      eventName === names.resumed ||
      eventName === names.approvalAsked ||
      eventName === names.approvalSettled
      ? this.#recall(event.aggregateId)
      : undefined;
  }

  #remember(subject: unknown, mode: unknown): ThreadRoute | undefined {
    if (
      mode !== THREAD_ROUTE.text &&
      mode !== THREAD_ROUTE.folder &&
      mode !== THREAD_ROUTE.checkout
    )
      return undefined;
    if (typeof subject === "string") {
      this.#modes.set(subject, mode);
      const oldest = this.#modes.keys().next().value;
      if (this.#modes.size > MAX_REMEMBERED_MODES && oldest !== undefined) {
        this.#modes.delete(oldest);
      }
    }
    return mode;
  }

  #recall(subject: unknown): ThreadRoute | undefined {
    return typeof subject === "string" ? this.#modes.get(subject) : undefined;
  }

  /**
   * Whether this event removes a thread's durable captures, follow-up offers,
   * or message queue. A delete or purge must not leave those lists serving a
   * thread that is gone; ordinary text deltas never land here, so they stay
   * off the auxiliary topics.
   */
  #auxiliaryDurableListsChanged(event: {
    readonly aggregateType: string;
    readonly eventName?: string;
  }): boolean {
    return (
      event.eventName === "thread.text.deleted@1" ||
      event.eventName === THREAD_RETENTION_EVENT_NAMES.threadPurged
    );
  }

  /**
   * Whether this event asks or settles a harness approval, the agent's own or a
   * subagent's. Either one moves the thread's sidebar mark, board status, and
   * Needs you row, and a settle can come from a surface or a resume that never
   * saw the ask (an approval a restart left behind), so none is filtered.
   */
  #approvalChanged(event: {
    readonly aggregateType: string;
    readonly eventName?: string;
  }): boolean {
    if (event.aggregateType !== NATIVE_HARNESS_SESSION_AGGREGATE_TYPE) return false;
    const names = NATIVE_HARNESS_SESSION_EVENT_NAMES;
    return event.eventName === names.approvalAsked || event.eventName === names.approvalSettled;
  }

  /**
   * Whether this event asks or settles a harness question, the lead's own or a
   * subagent's. Either one parks a folder or checkout thread on the person and
   * moves its sidebar mark, board status, and Inbox entry; a Chat lead's
   * question is journaled on the folderless attempt, which the Chat topic covers.
   * A settle can come from a surface or a resume that never saw the ask, so
   * none is filtered.
   */
  #questionChanged(event: {
    readonly aggregateType: string;
    readonly eventName?: string;
  }): boolean {
    if (event.aggregateType !== NATIVE_HARNESS_SESSION_AGGREGATE_TYPE) return false;
    const names = NATIVE_HARNESS_SESSION_EVENT_NAMES;
    return event.eventName === names.questionAsked || event.eventName === names.questionSettled;
  }

  publish(topics: ReadonlyArray<MachineChangeTopic>, workSettingsChanged = false): void {
    if (this.#closed || topics.length === 0) return;
    const frame = decodeMachineChangeFrame({
      kind: "changed",
      sequence: this.#nextSequence,
      topics: [...new Set(topics)],
      ...(topics.includes(THREAD_NAVIGATION_TOPIC.folder) ? { workSettingsChanged } : {}),
      epoch: this.#epoch,
    });
    this.#nextSequence += 1;
    this.#frames.push(frame);
    while (this.#frames.length > this.#maxFrames) this.#frames.shift();
    for (const subscriber of this.#subscribers) {
      if (subscriber.closed) continue;
      if (subscriber.queue.length >= MAX_PENDING_FRAMES) {
        subscriber.queue.length = 0;
        subscriber.queue.push(this.#snapshotRequired());
        subscriber.closed = true;
      } else {
        subscriber.queue.push(frame);
      }
      subscriber.resolve?.();
    }
    if (frame.kind === "changed") this.#wakeWaiters(frame.topics);
  }

  #wakeWaiters(topics: ReadonlyArray<MachineChangeTopic>): void {
    if (this.#waiters.size === 0 || topics.length === 0) return;
    for (const waiter of [...this.#waiters]) {
      if (topics.includes(waiter.topic)) waiter.resolve("changed");
    }
  }

  /**
   * A cursor without an epoch comes from a client older than epochs and is
   * judged by its sequence alone, as before. A cursor from another process is
   * never resumed, whatever its sequence: that process's changes are gone.
   */
  async *subscribe(input: {
    readonly afterSequence: number;
    readonly epoch?: string;
    readonly signal: AbortSignal;
  }): AsyncGenerator<MachineChangeFrame> {
    if (this.#closed || input.signal.aborted) return;
    const earliest = this.#frames[0]?.sequence ?? this.#nextSequence;
    if (
      (input.epoch !== undefined && input.epoch !== this.#epoch) ||
      input.afterSequence < earliest - 1 ||
      input.afterSequence > this.head()
    ) {
      yield this.#snapshotRequired();
      return;
    }
    if (this.#subscribers.size + this.#waiters.size >= MAX_SUBSCRIBERS) {
      yield this.#snapshotRequired();
      return;
    }
    const replay = this.#frames.filter((frame) => frame.sequence > input.afterSequence);
    if (replay.length > MAX_PENDING_FRAMES) {
      yield this.#snapshotRequired();
      return;
    }
    const subscriber: Subscriber = {
      queue: replay,
      signal: input.signal,
      onAbort: () => {
        subscriber.closed = true;
        subscriber.resolve?.();
      },
      resolve: undefined,
      closed: false,
    };
    this.#subscribers.add(subscriber);
    input.signal.addEventListener("abort", subscriber.onAbort, { once: true });
    try {
      for (;;) {
        if ((subscriber.closed && subscriber.queue.length === 0) || input.signal.aborted) return;
        const next = subscriber.queue.shift();
        if (next !== undefined) {
          yield next;
          if (next.kind === "snapshot-required") return;
          continue;
        }
        await new Promise<void>((resolve) => {
          subscriber.resolve = resolve;
        });
        subscriber.resolve = undefined;
      }
    } finally {
      input.signal.removeEventListener("abort", subscriber.onAbort);
      subscriber.closed = true;
      this.#subscribers.delete(subscriber);
    }
  }

  close(): void {
    this.#closed = true;
    for (const waiter of [...this.#waiters]) {
      waiter.resolve("closed");
    }
    for (const subscriber of this.#subscribers) {
      subscriber.queue.length = 0;
      subscriber.queue.push(this.#snapshotRequired());
      subscriber.closed = true;
      subscriber.resolve?.();
    }
  }

  #snapshotRequired(): MachineChangeFrame {
    return decodeMachineChangeFrame({
      kind: "snapshot-required",
      sequence: this.#nextSequence - 1,
      epoch: this.#epoch,
    });
  }
}

function accessActivityChanged(event: {
  readonly eventName?: string;
  readonly payload?: unknown;
}): boolean {
  const names = REMOTE_ACCESS_EVENT_NAMES;
  if (
    event.eventName === names.deviceRevoked ||
    event.eventName === names.deviceCredentialExpired ||
    event.eventName === names.deviceAccessLevelChanged
  )
    return true;
  if (event.eventName !== names.securityAuditRecorded) return false;
  const payload = event.payload;
  return (
    typeof payload === "object" &&
    payload !== null &&
    "record" in payload &&
    typeof payload.record === "object" &&
    payload.record !== null &&
    "eventKind" in payload.record &&
    payload.record.eventKind === "device-approved"
  );
}

function topicsForEvent(event: {
  readonly aggregateType: string;
  readonly eventName?: string;
  readonly payload?: unknown;
}): ReadonlyArray<MachineChangeTopic> {
  const { aggregateType } = event;
  if (
    aggregateType === BROWSER_CAPTURE_AGGREGATE_TYPE ||
    aggregateType === BROWSER_STEP_AGGREGATE_TYPE
  )
    return ["browser-captures"];
  if (aggregateType === THREAD_FINISHED_RECEIPT_AGGREGATE_TYPE) {
    return ["thread-follow-ups", THREAD_NAVIGATION_TOPIC.folder, THREAD_NAVIGATION_TOPIC.checkout];
  }
  if (aggregateType === THREAD_SIDE_TASKS_AGGREGATE_TYPE)
    return ["thread-follow-ups", THREAD_NAVIGATION_TOPIC.folder, THREAD_NAVIGATION_TOPIC.checkout];
  if (aggregateType === THREAD_FOLLOW_UP_SUGGESTIONS_AGGREGATE_TYPE) return ["thread-follow-ups"];
  if (
    aggregateType === NATIVE_HARNESS_SESSION_AGGREGATE_TYPE &&
    (event.eventName === NATIVE_HARNESS_SESSION_EVENT_NAMES.followUpsSuggested ||
      event.eventName === NATIVE_HARNESS_SESSION_EVENT_NAMES.followUpActivated)
  )
    return ["thread-follow-ups"];
  if (aggregateType === "thread-message-queue") return ["thread-message-queue"];
  // A new offer, a watch or Auto-fix changes what its thread waits on. The row above the
  // composer reads that on the follow-up notice: the navigation notice also
  // arrives for every live step of any checkout turn.
  if (
    aggregateType === "checkout-follow-up" ||
    aggregateType === CODE_PROJECT_PULL_REQUEST_SWITCHES_AGGREGATE ||
    aggregateType === CODE_PROJECT_GITLAB_MERGE_WHEN_READY_AGGREGATE
  )
    return ["thread-follow-ups", THREAD_NAVIGATION_TOPIC.checkout];
  // A worker's request to a person or its coordinator changes how the worker
  // reads and what waits in Needs you, while the worker's thread records nothing.
  if (aggregateType === COORDINATOR_ESCALATION_AGGREGATE_TYPE)
    return [THREAD_NAVIGATION_TOPIC.checkout];
  // A thread's issue links ride on its Code navigation row but sit on an
  // aggregate of their own: without this the desktop's linking dialog kept
  // the list it opened with.
  if (aggregateType === THREAD_LINKED_ISSUES_AGGREGATE) return [THREAD_NAVIGATION_TOPIC.checkout];
  // A steered message is journaled on its own aggregate, never on the running
  // turn, so without this the turn showed it only at its next unrelated
  // refresh, well after the message had left the queue.
  if (aggregateType === THREAD_MESSAGE_STEERING_AGGREGATE_TYPE) {
    const mode = steeredMessageMode(event.payload);
    return mode === THREAD_ROUTE.checkout
      ? [THREAD_NAVIGATION_TOPIC.checkout]
      : mode === THREAD_ROUTE.text
        ? [THREAD_NAVIGATION_TOPIC.text]
        : [THREAD_NAVIGATION_TOPIC.folder];
  }
  // Notes and prompts share the to-dos' topic: a window that does not know a
  // topic refuses the frame that names it.
  if (
    aggregateType === TODO_AGGREGATE_TYPE ||
    aggregateType === TODO_LIST_HOST_AGGREGATE_TYPE ||
    aggregateType === SAVED_NOTE_AGGREGATE_TYPE
  ) {
    return ["todos"];
  }
  if (aggregateType === CANVAS_CHOICE_ANSWER_AGGREGATE_TYPE) {
    return ["canvas-choice-answers"];
  }
  // A thread's wake-ups drive both the waiting row and the sidebar Waiting status.
  if (aggregateType === "thread-wakeup")
    return ["thread-follow-ups", THREAD_NAVIGATION_TOPIC.folder, THREAD_NAVIGATION_TOPIC.checkout];
  if (aggregateType === "project") {
    return [
      "projects",
      THREAD_NAVIGATION_TOPIC.text,
      THREAD_NAVIGATION_TOPIC.folder,
      THREAD_NAVIGATION_TOPIC.checkout,
    ];
  }
  // A subagent or a routine run that starts, waits or ends moves the work
  // lists and the thread's waiting row even while its thread records nothing
  // (a subagent finishing under an idle parent), so its own state change says
  // so. Its other records do not.
  if (
    aggregateType === "agent-run" &&
    (event.eventName === "agent.run-requested@1" ||
      event.eventName === "agent.run-status-changed@1" ||
      event.eventName === USAGE_RESUME_SCHEDULED ||
      event.eventName === USAGE_RESUME_CANCELLED ||
      event.eventName === USAGE_RESUME_SETTLED)
  )
    return [
      "thread-follow-ups",
      THREAD_NAVIGATION_TOPIC.text,
      THREAD_NAVIGATION_TOPIC.folder,
      THREAD_NAVIGATION_TOPIC.checkout,
    ];
  if (
    aggregateType === "automation-run" &&
    (event.eventName === "automation-run-created@1" ||
      event.eventName === "automation-run-status-changed@1")
  )
    return [
      THREAD_NAVIGATION_TOPIC.text,
      THREAD_NAVIGATION_TOPIC.folder,
      THREAD_NAVIGATION_TOPIC.checkout,
    ];
  // Pausing or resuming a thread's session holds or releases its subagents,
  // which the work lists show, though the thread itself records nothing.
  if (
    aggregateType === NATIVE_HARNESS_SESSION_AGGREGATE_TYPE &&
    (event.eventName === NATIVE_HARNESS_SESSION_EVENT_NAMES.paused ||
      event.eventName === NATIVE_HARNESS_SESSION_EVENT_NAMES.resumed)
  )
    return [
      THREAD_NAVIGATION_TOPIC.text,
      THREAD_NAVIGATION_TOPIC.folder,
      THREAD_NAVIGATION_TOPIC.checkout,
    ];
  // A deferral names its question by an opaque key, so any list may hold it.
  if (aggregateType === "pending-question-deferral") return ALL_NAVIGATION;
  // Only folder and checkout threads close a turn with a decision.
  if (aggregateType === "decision-review")
    return [THREAD_NAVIGATION_TOPIC.folder, THREAD_NAVIGATION_TOPIC.checkout];
  if (aggregateType === "thread.text" || aggregateType.startsWith("text-")) {
    return isFolderlessThreadStreamDeltaEvent(event) ? [] : [THREAD_NAVIGATION_TOPIC.text];
  }
  // Compaction of a text session ends on the thread's context ledger, and
  // its outcome rides the thread's held stream, which wakes on changes to text threads.
  if (aggregateType === "context-ledger") {
    return compactionOutcomeSubjectType(event) === "thread.text"
      ? [THREAD_NAVIGATION_TOPIC.text]
      : [];
  }
  if (
    aggregateType === "thread.folder" ||
    aggregateType === "folder-settings" ||
    aggregateType.startsWith("work-")
  )
    return [THREAD_NAVIGATION_TOPIC.folder];
  if (aggregateType === THREAD_PROTOCOL.checkoutOperation) {
    const kind = codeOperationEventKind(event.payload);
    return kind === undefined || CHECKOUT_NAVIGATION_EVENT_KINDS.has(kind)
      ? [THREAD_NAVIGATION_TOPIC.checkout]
      : [];
  }
  if (
    aggregateType === "thread.checkout" ||
    aggregateType.startsWith("checkout-") ||
    aggregateType.startsWith("code-")
  )
    return [THREAD_NAVIGATION_TOPIC.checkout];
  if (aggregateType.startsWith("extension-")) return ["extensions"];
  // The agent's image tool queues and finishes jobs outside any request the
  // renderer made, so the thread learns of them here rather than on a timer.
  if (aggregateType === IMAGE_JOB_AGGREGATE_TYPE) return ["image-jobs"];
  // A device added, removed, or re-levelled refreshes Settings' access
  // activity; a raised level, a provider key change, or a dismissal refreshes
  // the change notices, so neither waits for a reload.
  if (accessActivityChanged(event)) return ["access-activity"];
  if (
    aggregateType === "guardrail-change" ||
    aggregateType === PROVIDER_KEY_AGGREGATE_TYPE ||
    aggregateType === CHANGE_NOTICE_AGGREGATE_TYPE ||
    aggregateType === GROUP_ENDED_AGGREGATE_TYPE
  )
    return ["change-notices"];
  return [];
}

function field(value: unknown, ...path: ReadonlyArray<string>): unknown {
  return path.reduce<unknown>(
    (current, key) =>
      typeof current === "object" && current !== null ? Reflect.get(current, key) : undefined,
    value,
  );
}

function steeredMessageMode(payload: unknown): unknown {
  return typeof payload === "object" && payload !== null && "mode" in payload
    ? payload.mode
    : undefined;
}

const CHECKOUT_NAVIGATION_EVENT_KINDS = new Set([
  "conversation-turn-started",
  "operation-state",
  "terminal-state-changed",
  "approval-requested",
  "approval-answered",
  "owner-approval-settled",
  "input-requested",
  "input-settled",
  "operation-result",
]);

function compactionOutcomeSubjectType(event: {
  readonly eventName?: string;
  readonly payload?: unknown;
}): string | undefined {
  const { eventName, payload } = event;
  if (typeof payload !== "object" || payload === null) return undefined;
  const ended =
    eventName === CONTEXT_COMPACTION_EVENT_NAMES.completed
      ? Reflect.get(payload, "receipt")
      : eventName === CONTEXT_COMPACTION_EVENT_NAMES.failed
        ? payload
        : undefined;
  if (typeof ended !== "object" || ended === null) return undefined;
  const subject = Reflect.get(ended, "subject");
  if (typeof subject !== "object" || subject === null) return undefined;
  const aggregateType = Reflect.get(subject, "aggregateType");
  return typeof aggregateType === "string" ? aggregateType : undefined;
}

const FOLDERLESS_STREAM_DELTA_EVENT_NAMES = new Set([
  "thread.text.attempt-response-appended@1",
  "thread.text.attempt-tool-step@1",
  "thread.text.citation-recorded@1",
]);

function isFolderlessThreadStreamDeltaEvent(event: {
  readonly aggregateType: string;
  readonly eventName?: string;
}): boolean {
  return (
    (event.aggregateType === "thread.text" || event.aggregateType.startsWith("text-")) &&
    event.eventName !== undefined &&
    FOLDERLESS_STREAM_DELTA_EVENT_NAMES.has(event.eventName)
  );
}

function waitBoundedFallback(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, milliseconds);
    timer.unref?.();
    signal.addEventListener("abort", finish, { once: true });
  });
}

function codeOperationEventKind(payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const event = Reflect.get(payload, "event");
  if (typeof event !== "object" || event === null) return undefined;
  const kind = Reflect.get(event, "kind");
  return typeof kind === "string" ? kind : undefined;
}
