import { createHash } from "node:crypto";
import type { EventActor } from "@octant/contracts";
import {
  decodeIssueActionSettled,
  decodeIssueActionStarted,
  ISSUE_ACTION_EVENT_NAMES,
  ISSUE_ACTIONS_AGGREGATE,
  type GithubIssueActionCommand,
  type IssueActionCommand,
  type IssueActionContext,
  type IssueActionContextQuery,
  type IssueActionOutcome,
  type IssueActionSettled,
  type IssueActionStarted,
  type LinearIssueActionCommand,
} from "@octant/contracts/issue-actions";
import type { Journal } from "../persistence/journal";
import { ConcurrencyConflict } from "../persistence/journalErrors";

/**
 * How long one attempt may take. The request's own signal never stops one: a
 * phone that loses its connection mid-comment would otherwise cut the call off
 * with nobody knowing whether it was posted.
 */
const ATTEMPT_TIMEOUT_MS = 90_000;

type GithubQuery = Extract<IssueActionContextQuery, { readonly forge: "github" }>;
type LinearQuery = Extract<IssueActionContextQuery, { readonly forge: "linear" }>;

/** One attempt at an answer, which outlives the request that asked for it. */
export interface PersonIssueAttempt {
  readonly signal: AbortSignal;
  /**
   * Whether whoever asked may still answer. A port asks before each write: the
   * reads ahead of one can take a minute, and a device can be revoked meanwhile.
   */
  readonly stillAllowed: () => boolean;
}

export interface PersonIssuePorts {
  readonly github: {
    readContext(query: GithubQuery, signal: AbortSignal): Promise<IssueActionContext>;
    act(
      command: GithubIssueActionCommand,
      attempt: PersonIssueAttempt,
    ): Promise<IssueActionOutcome>;
  };
  readonly linear: {
    readContext(query: LinearQuery, signal: AbortSignal): Promise<IssueActionContext>;
    act(
      command: LinearIssueActionCommand,
      attempt: PersonIssueAttempt,
    ): Promise<IssueActionOutcome>;
  };
}

/**
 * The person's own answers to an issue. Who may ask is the route's to decide;
 * this makes sure one request id does its work once.
 *
 * The attempt is journaled before anything is sent and again with what came of
 * it. A retry of a settled attempt gets the first answer back, one that meets
 * the first still running waits for it, and one whose first attempt never
 * settled is told so instead of posting twice.
 */
export class IssueActionService {
  readonly #ports: PersonIssuePorts;
  /** Absent `gh`, or Octant's GitHub integration turned off. */
  readonly #githubIsConnected: () => boolean;
  readonly #journal: Pick<Journal, "append" | "replayAggregate">;
  readonly #forget: (repository: { readonly owner: string; readonly name: string }) => void;
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #running = new Map<
    string,
    { readonly digest: string; readonly outcome: Promise<IssueActionOutcome> }
  >();

  constructor(options: {
    readonly ports: PersonIssuePorts;
    readonly githubIsConnected: () => boolean;
    readonly journal: Pick<Journal, "append" | "replayAggregate">;
    /** Drops the host's short-lived issue pages, which the change has aged. */
    readonly forgetGithubIssues: (repository: {
      readonly owner: string;
      readonly name: string;
    }) => void;
    readonly uuid: () => string;
    readonly clock: () => string;
  }) {
    this.#ports = options.ports;
    this.#githubIsConnected = options.githubIsConnected;
    this.#journal = options.journal;
    this.#forget = options.forgetGithubIssues;
    this.#uuid = options.uuid;
    this.#clock = options.clock;
  }

  /** What the person's controls may name on one issue. Read-only and not journaled. */
  async readContext(
    query: IssueActionContextQuery,
    signal: AbortSignal,
  ): Promise<IssueActionContext> {
    if (query.forge === "linear") return this.#ports.linear.readContext(query, signal);
    return this.#githubIsConnected()
      ? this.#ports.github.readContext(query, signal)
      : { status: "refused", reason: "not-connected" };
  }

  async act(
    command: IssueActionCommand,
    actor: EventActor,
    stillAllowed: () => boolean,
  ): Promise<IssueActionOutcome> {
    const digest = createHash("sha256").update(JSON.stringify(command)).digest("hex");
    const running = this.#running.get(command.requestId);
    if (running !== undefined) {
      return running.digest === digest
        ? running.outcome
        : { status: "refused", reason: "request-reused" };
    }
    const earlier = this.#earlier(command.requestId, digest);
    if (earlier !== undefined) return earlier;
    try {
      this.#record(command.requestId, 0, actor, {
        eventName: ISSUE_ACTION_EVENT_NAMES.started,
        payload: startedRecord(command, digest),
      });
    } catch (error) {
      if (!(error instanceof ConcurrencyConflict)) throw error;
      return this.#earlier(command.requestId, digest) ?? { status: "unconfirmed" };
    }
    const outcome = this.#attempt(command, actor, stillAllowed);
    this.#running.set(command.requestId, { digest, outcome });
    try {
      return await outcome;
    } finally {
      this.#running.delete(command.requestId);
    }
  }

  async #attempt(
    command: IssueActionCommand,
    actor: EventActor,
    stillAllowed: () => boolean,
  ): Promise<IssueActionOutcome> {
    let outcome: IssueActionOutcome;
    try {
      outcome = await this.#send(command, {
        signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
        stillAllowed,
      });
    } catch {
      // The text of an unexpected error is never journaled or shown.
      outcome = { status: "unconfirmed" };
    }
    if (
      command.forge === "github" &&
      (outcome.status === "done" || outcome.status === "unconfirmed")
    ) {
      this.#forget(command);
    }
    this.#record(command.requestId, 1, actor, {
      eventName: ISSUE_ACTION_EVENT_NAMES.settled,
      payload: { outcome },
    });
    return outcome;
  }

  #send(command: IssueActionCommand, attempt: PersonIssueAttempt): Promise<IssueActionOutcome> {
    if (command.forge === "linear") return this.#ports.linear.act(command, attempt);
    return this.#githubIsConnected()
      ? this.#ports.github.act(command, attempt)
      : Promise.resolve({ status: "refused", reason: "not-connected" });
  }

  /** What an earlier attempt under this id came to; undefined when there was none. */
  #earlier(requestId: string, digest: string): IssueActionOutcome | undefined {
    const [started, settled] = this.#journal.replayAggregate({
      aggregateType: ISSUE_ACTIONS_AGGREGATE,
      aggregateId: requestId,
      afterVersion: 0,
      limit: 2,
    });
    if (started === undefined) return undefined;
    if (decodeIssueActionStarted(started.payload).commandDigest !== digest) {
      return { status: "refused", reason: "request-reused" };
    }
    return settled === undefined
      ? { status: "unconfirmed" }
      : decodeIssueActionSettled(settled.payload).outcome;
  }

  #record(
    requestId: string,
    expectedVersion: number,
    actor: EventActor,
    event:
      | {
          readonly eventName: typeof ISSUE_ACTION_EVENT_NAMES.started;
          readonly payload: IssueActionStarted;
        }
      | {
          readonly eventName: typeof ISSUE_ACTION_EVENT_NAMES.settled;
          readonly payload: IssueActionSettled;
        },
  ): void {
    this.#journal.append({
      aggregate: { aggregateType: ISSUE_ACTIONS_AGGREGATE, aggregateId: requestId },
      expectedVersion,
      events: [
        {
          eventId: this.#uuid(),
          eventVersion: 1,
          correlationId: this.#uuid(),
          actor,
          occurredAt: this.#clock(),
          ...event,
        },
      ],
    });
  }
}

/** What an attempt set out to do, with the length of the person's words and not the words. */
function startedRecord(command: IssueActionCommand, commandDigest: string): IssueActionStarted {
  const issue: IssueActionStarted["issue"] =
    command.forge === "github"
      ? {
          forge: "github",
          owner: command.owner,
          name: command.name,
          ...(command.kind === "create" ? {} : { number: command.number }),
        }
      : {
          forge: "linear",
          ...(command.accountRef === undefined ? {} : { accountRef: command.accountRef }),
          ...(command.kind === "create"
            ? { teamId: command.teamId }
            : { issueId: command.issueId }),
        };
  return {
    issue,
    action: command.kind,
    commandDigest,
    ...(command.kind === "close" ? { closeReason: command.reason } : {}),
    ...(command.kind === "set-state" ? { stateId: command.stateId } : {}),
    ...(command.kind === "labels" ? { labels: { add: command.add, remove: command.remove } } : {}),
    ...(command.kind === "assignees"
      ? { assignees: { add: command.add, remove: command.remove } }
      : {}),
    ...(command.kind === "assign"
      ? {
          assignees: {
            add: command.assigneeId === undefined ? [] : [command.assigneeId],
            remove: [],
          },
        }
      : {}),
    ...(command.kind === "create" ? { titleBytes: Buffer.byteLength(command.title) } : {}),
    ...((command.kind === "create" || command.kind === "comment") && command.body !== undefined
      ? { bodyBytes: Buffer.byteLength(command.body) }
      : {}),
  };
}
