import {
  AGENT_MESSAGE_EVENT_NAMES,
  decodeAgentMessageSent,
  type CoordinatorWorkerState,
  type EventEnvelope,
  type MessageSender,
  type FolderThreadAccess,
} from "@octant/contracts";
import { decideMessageWake, workerChangeWouldWake, type MessageWakeDefaults } from "@octant/domain";
import { agentThreadMessageWakePrompt } from "@octant/domain/agent-thread-message";
import type { CoordinatorCounts } from "../coordinator/coordinatorCountStore";
import { describeWorkerOutcome, type WorkerOutcome } from "../coordinator/workerOutcome";
import { workerWake } from "../messageSender/messageSender";

const HOUR_MS = 60 * 60_000;

/** What the wake decision reads of a folder thread. */
export interface FolderMessageWakeThread {
  readonly lifecycle: string;
  /** The thread's Wake when a message arrives switch. */
  readonly messageWake: boolean;
  readonly completed: boolean;
  /** The thread's Work access level; Plan threads are never woken. */
  readonly access?: FolderThreadAccess;
  /** Present on a Work worker: the coordinator thread that started it. */
  readonly coordinatorThreadId?: string;
  /** Present when a person turned off Wake for coordinator on a Work worker. */
  readonly coordinatorWakeOff?: boolean;
}

export interface WorkMessageWakePorts {
  /** A folder thread this host holds, or `undefined` (a checkout thread is not woken here). */
  readonly readThread: (threadId: string) => FolderMessageWakeThread | undefined;
  /**
   * Whether a turn on the thread is accepted, running, or waiting on the
   * person, or the thread waits for a usage limit to reset.
   */
  readonly turnActive: (threadId: string) => boolean;
  /** The id of the thread's latest turn, if it has one. */
  readonly latestTurnId: (threadId: string) => string | undefined;
  /**
   * Starts one host turn on the thread with this prompt through ordinary Work
   * turn admission; answers the turn's id, or why it did not start.
   * `sender` is who the turn's row names; it grants the turn nothing.
   */
  readonly startHostTurn: (
    threadId: string,
    prompt: string,
    sender: MessageSender,
  ) => Promise<
    | { readonly status: "started"; readonly turnId: string }
    | { readonly status: "refused"; readonly message: string }
  >;
  /** The wake and hop counts Code's wakes use, so a restart keeps the bounds. */
  readonly counts: Pick<
    CoordinatorCounts,
    "recordWake" | "wakesSince" | "recordHostTurn" | "hostTurn"
  >;
  readonly now: () => number;
  /** Settings' message-wake bounds, read at each wake; absent is 30 an hour and 10 rounds. */
  readonly messageWakeDefaults?: () => MessageWakeDefaults;
  readonly onError?: (message: string, error: unknown) => void;
}

/**
 * A message waking a folder thread, as it wakes a checkout thread
 * (docs/design/coordinator-threads.md#talking-to-workers).
 *
 * The decision is Code's own (`decideMessageWake`) under Settings' bounds:
 * the thread's Wake when a message arrives switch, 30 wakes in any hour, and
 * 10 rounds counted by hop, unless the person changed either. The turn goes through ordinary Work admission as
 * the host, at the thread's own level, so capacity, spend ceilings and every
 * approval apply and wait for a person. Delivery itself is unchanged: the
 * message service already refused anything but Work to Work in one Project
 * before the event this reads was journaled.
 */
export class WorkMessageWake {
  readonly #ports: WorkMessageWakePorts;
  /** The hop count of the wake whose turn is being started on each thread. */
  readonly #waking = new Map<string, number>();

  constructor(ports: WorkMessageWakePorts) {
    this.#ports = ports;
  }

  /** Feed committed journal appends: an admitted agent message may wake its recipient. */
  onCommittedEvents(events: ReadonlyArray<EventEnvelope>): void {
    for (const event of events) {
      if (event.eventName !== AGENT_MESSAGE_EVENT_NAMES.sent) continue;
      let sent: ReturnType<typeof decodeAgentMessageSent>;
      try {
        sent = decodeAgentMessageSent(event.payload);
      } catch (error) {
        this.#ports.onError?.("An agent message event did not decode.", error);
        continue;
      }
      if (sent.senderRunId !== undefined || sent.recipientRunId !== undefined) continue;
      void this.#maybeWake(String(sent.recipientThreadId), String(sent.senderThreadId)).catch(
        (error: unknown) => this.#ports.onError?.("The thread could not start a wake turn.", error),
      );
    }
  }

  /**
   * Wakes an idle Work coordinator when one of its workers settles, waits for
   * the person, or finishes, under the exact same wake bounds and hop tracking.
   * Says whether it decided to, so the caller can ask again for a coordinator
   * that was busy or past a bound. A turn that then does not start is not asked
   * for again: that would spend the hour's wakes on it.
   */
  async wakeForWorkerNotice(
    input: WorkerOutcome & {
      readonly coordinatorThreadId: string;
      readonly workerThreadId: string;
      readonly linked?: { readonly computer?: string };
      readonly state: CoordinatorWorkerState;
      /** How many more workers changed before this wake. */
      readonly others?: number;
    },
  ): Promise<boolean> {
    const recipient = this.#ports.readThread(input.coordinatorThreadId);
    if (recipient === undefined) return false;
    const now = this.#ports.now();
    // The last turn in a linked exchange that this host can verify is its coordinator's.
    const hop = this.#hopFrom(input.linked ? input.coordinatorThreadId : input.workerThreadId);
    const decision = decideMessageWake({
      recipient: {
        messageWake: recipient.messageWake,
        coordinatorThreadId: undefined,
        coordinatorWakeOff: false,
        idle:
          recipient.lifecycle === "active" &&
          !recipient.completed &&
          recipient.access !== "plan" &&
          !this.#ports.turnActive(input.coordinatorThreadId),
      },
      senderThreadId: input.workerThreadId,
      hop,
      wakeTurnRunning: false,
      wakeTurnsInLastHour: this.#ports.counts.wakesSince(input.coordinatorThreadId, now - HOUR_MS),
      defaults: this.#ports.messageWakeDefaults?.(),
    });
    if (decision.status !== "wake") return false;
    const { workerThreadId: threadId, others = 0 } = input;
    const worker = workerWake({ ...input, threadId, others });
    await this.#startWakeTurn(
      input.coordinatorThreadId,
      hop,
      `Octant started this turn because worker thread ${input.workerThreadId} became ${input.state}${describeWorkerOutcome(input)}.`,
      { kind: "wake", ...(worker === undefined ? {} : { worker }) },
    ).catch((error: unknown) =>
      this.#ports.onError?.("The coordinator could not start a wake turn.", error),
    );
    return true;
  }

  /**
   * Counts the round of a worker that a coordinator's turn started, as a
   * message to it would: the wakes between the two then end after the rounds.
   */
  workerStarted(input: {
    readonly coordinatorThreadId: string;
    readonly workerThreadId: string;
    readonly turnId: string;
  }): void {
    this.#ports.counts.recordHostTurn(input.workerThreadId, {
      operationId: input.turnId,
      hop: this.#hopFrom(input.coordinatorThreadId),
    });
  }

  /** Whether a change in a worker this coordinator's turn starts would wake it again. */
  workerChangeWouldWake(coordinatorThreadId: string): boolean {
    const coordinator = this.#ports.readThread(coordinatorThreadId);
    return (
      coordinator !== undefined &&
      coordinator.access !== "plan" &&
      workerChangeWouldWake({
        messageWake: coordinator.messageWake,
        wakeHop: this.#waking.get(coordinatorThreadId),
        wakeTurnsInLastHour: this.#ports.counts.wakesSince(
          coordinatorThreadId,
          this.#ports.now() - HOUR_MS,
        ),
        defaults: this.#ports.messageWakeDefaults?.(),
      })
    );
  }

  async #startWakeTurn(
    threadId: string,
    hop: number,
    prompt: string,
    sender: MessageSender,
  ): Promise<void> {
    this.#ports.counts.recordWake(threadId, this.#ports.now());
    this.#waking.set(threadId, hop);
    try {
      const turn = await this.#ports.startHostTurn(threadId, prompt, sender);
      if (turn.status === "started")
        this.#ports.counts.recordHostTurn(threadId, { operationId: turn.turnId, hop });
    } finally {
      this.#waking.delete(threadId);
    }
  }

  async #maybeWake(recipientId: string, senderId: string): Promise<void> {
    const recipient = this.#ports.readThread(recipientId);
    if (recipient === undefined) return;
    const now = this.#ports.now();
    const hop = this.#hopFrom(senderId);
    const decision = decideMessageWake({
      recipient: {
        messageWake: recipient.messageWake,
        coordinatorThreadId: recipient.coordinatorThreadId,
        coordinatorWakeOff: recipient.coordinatorWakeOff === true,
        idle:
          recipient.lifecycle === "active" &&
          !recipient.completed &&
          recipient.access !== "plan" &&
          !this.#ports.turnActive(recipientId),
      },
      senderThreadId: senderId,
      hop,
      wakeTurnRunning: false,
      wakeTurnsInLastHour: this.#ports.counts.wakesSince(recipientId, now - HOUR_MS),
      defaults: this.#ports.messageWakeDefaults?.(),
    });
    if (decision.status !== "wake") return;
    await this.#startWakeTurn(recipientId, hop, agentThreadMessageWakePrompt(senderId), {
      kind: "wake",
      threadId: senderId,
      textNotKept: true,
    });
  }

  /**
   * The hop count of a message a thread sends now: zero from a turn a person
   * or a routine started, and one more than whatever started the host turn
   * it is running.
   */
  #hopFrom(threadId: string): number {
    const hostTurn = this.#ports.counts.hostTurn(threadId);
    if (hostTurn === undefined) return 0;
    return this.#ports.latestTurnId(threadId) === hostTurn.operationId ? hostTurn.hop + 1 : 0;
  }
}
