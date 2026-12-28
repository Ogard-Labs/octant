import {
  AggregateId,
  CanvasCommentAdded,
  CanvasCommentDeleted,
  CanvasCommentReplied,
  CanvasCommentResolved,
  CanvasCommentSentToAgent,
  CorrelationId,
  EventActor,
  EventId,
  decodeCanvasCommentEvent,
  decodeCanvasCommentsOutcome,
  decodeCanvasId,
  decodeCanvasActor,
  type CanvasActor,
  type CanvasComment,
  type CanvasCommentAnchor,
  type CanvasCommentCommandResult,
  type CanvasCommentDenialCode,
  type CanvasCommentEvent,
  type CanvasCommentOrigin,
  type CanvasCommentsOutcome,
  type CanvasId,
  type EventEnvelope,
  type ReplicaCommentChange,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  CANVAS_COMMENT_ADDED,
  CANVAS_COMMENT_DELETED,
  CANVAS_COMMENT_REPLIED,
  CANVAS_COMMENT_RESOLVED,
  CANVAS_COMMENT_SENT_TO_AGENT,
} from "@octant/contracts/canvas-board";
import {
  CANVAS_MAX_COMMENTS_PER_CANVAS,
  CANVAS_MAX_REPLIES_PER_COMMENT,
} from "@octant/contracts/canvas-board";
import {
  EMPTY_CANVAS_COMMENT_STATE,
  admitCanvasCommentCommand,
  applyCanvasCommentEvent,
  type CanvasBoardRejectionCode,
  type CanvasCommentState,
} from "@octant/domain";
import { Schema } from "effect";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";
import { ConcurrencyConflict, DuplicateEventIdentity } from "../persistence/journalErrors";
import type { CanvasProjection, CanvasProjectionEntry } from "./canvasProjection";
import type { CanvasAuthorizationContext, CanvasProjectRecord } from "./canvasService";

export const CANVAS_COMMENT_AGGREGATE_TYPE = "canvas-comments";

const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);

/** Register the Canvas comment journal frames so they can be appended and replayed. */
export function registerCanvasCommentEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(CANVAS_COMMENT_ADDED, 1, CanvasCommentAdded)
    .register(CANVAS_COMMENT_REPLIED, 1, CanvasCommentReplied)
    .register(CANVAS_COMMENT_RESOLVED, 1, CanvasCommentResolved)
    .register(CANVAS_COMMENT_DELETED, 1, CanvasCommentDeleted)
    .register(CANVAS_COMMENT_SENT_TO_AGENT, 1, CanvasCommentSentToAgent);
}

/**
 * A comment a person sent to the agent, as the Canvas tool shows it to the
 * agent: the anchor to change, what was said, and the Canvas version the
 * request was made against.
 */
export interface CanvasCommentAgentRequestView {
  readonly commentId: string;
  readonly anchor: CanvasCommentAnchor;
  readonly body: string;
  readonly replies: ReadonlyArray<string>;
  readonly canvasSequence: number;
}

/** One comment an agent leaves: where it is anchored and what it says. */
export interface AgentCanvasComment {
  readonly anchor: CanvasCommentAnchor;
  readonly body: string;
}

/** What became of an agent's comments; a refusal names the ones already kept. */
export type AgentCanvasCommentOutcome =
  | { readonly kind: "accepted"; readonly commentIds: ReadonlyArray<string> }
  | {
      readonly kind: "denied";
      readonly message: string;
      readonly commentIds: ReadonlyArray<string>;
    };

type JournalPort = Pick<Journal, "append" | "replayAggregateType">;

export interface CanvasCommentServiceOptions {
  readonly journal: JournalPort;
  readonly projection: Pick<CanvasProjection, "getById">;
  readonly uuid: () => string;
  readonly actor: typeof EventActor.Type;
  /**
   * Told after a person's comment change is journaled here, so artifact sync
   * can carry it to their other computers. A change taken in from another
   * computer is not announced: it is already in the store.
   */
  readonly committed?: (canvasId: CanvasId, event: CanvasCommentEvent) => void;
}

export interface CanvasCommentServiceDependencies {
  readonly authorize: (
    entry: NonNullable<ReturnType<CanvasProjection["getById"]>>,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
  ) => boolean;
}

function answeredByAgent(
  requestSequence: number,
  versions: ReadonlyArray<{ readonly sequence: number; readonly createdBy: CanvasActor }>,
): boolean {
  return versions.some(
    (version) => version.sequence > requestSequence && version.createdBy.kind === "agent",
  );
}

function eventNameOf(event: CanvasCommentEvent): string {
  switch (event.kind) {
    case "added":
      return CANVAS_COMMENT_ADDED;
    case "replied":
      return CANVAS_COMMENT_REPLIED;
    case "resolved":
      return CANVAS_COMMENT_RESOLVED;
    case "deleted":
      return CANVAS_COMMENT_DELETED;
    case "sent-to-agent":
      return CANVAS_COMMENT_SENT_TO_AGENT;
  }
}

function eventFromEnvelope(envelope: EventEnvelope): CanvasCommentEvent | undefined {
  const kind =
    envelope.eventName === CANVAS_COMMENT_ADDED
      ? "added"
      : envelope.eventName === CANVAS_COMMENT_REPLIED
        ? "replied"
        : envelope.eventName === CANVAS_COMMENT_RESOLVED
          ? "resolved"
          : envelope.eventName === CANVAS_COMMENT_DELETED
            ? "deleted"
            : envelope.eventName === CANVAS_COMMENT_SENT_TO_AGENT
              ? "sent-to-agent"
              : undefined;
  if (kind === undefined) return undefined;
  try {
    return decodeCanvasCommentEvent({ kind, event: envelope.payload });
  } catch {
    // An undecodable frame is skipped rather than repaired into a comment the
    // policy never admitted; the journal stays authoritative.
    return undefined;
  }
}

/**
 * Comments on a Canvas are journaled facts of one `canvas-comments` aggregate
 * per Canvas, whose version is the board's comment sequence. The command's
 * `expectedSequence` is the aggregate version the caller saw, so two people
 * commenting at once conflict on the journal instead of both being told they
 * won. State is rebuilt from the journal by the same pure reducer replay uses;
 * shared snapshots serialise the Canvas definition, so they never carry these.
 */
export class CanvasCommentService {
  readonly #journal: JournalPort;
  readonly #projection: Pick<CanvasProjection, "getById">;
  readonly #uuid: () => string;
  readonly #actor: typeof EventActor.Type;
  readonly #person: CanvasActor;
  readonly #authorize: CanvasCommentServiceDependencies["authorize"];
  readonly #committed: CanvasCommentServiceOptions["committed"];
  readonly #state = new Map<string, CanvasCommentState>();
  #replayed = false;

  constructor(
    options: CanvasCommentServiceOptions,
    dependencies: CanvasCommentServiceDependencies,
  ) {
    this.#journal = options.journal;
    this.#projection = options.projection;
    this.#uuid = options.uuid;
    this.#actor = decodeActor(options.actor);
    this.#person = decodeCanvasActor({ kind: "local-user", actorId: this.#actor.actorId });
    this.#authorize = dependencies.authorize;
    this.#committed = options.committed;
  }

  /** The comments a workspace may read. Unauthorized reads carry no bodies. */
  comments(
    canvasId: CanvasId,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
  ): CanvasCommentsOutcome {
    const entry = this.#projection.getById(canvasId);
    if (entry === undefined) {
      return decodeCanvasCommentsOutcome({
        kind: "unavailable",
        canvasId,
        reason: "Artifact is unavailable. Reopen it from the Project.",
      });
    }
    if (!this.#authorize(entry, context, project)) {
      return decodeCanvasCommentsOutcome({ kind: "unauthorized", canvasId });
    }
    const state = this.#stateFor(canvasId);
    return decodeCanvasCommentsOutcome({
      kind: "ready",
      canvasId,
      sequence: state.sequence,
      threads: state.comments.map((comment) => ({
        comment,
        replies: state.replies.filter(
          (reply) => String(reply.commentId) === String(comment.commentId),
        ),
      })),
    });
  }

  /**
   * Admit and journal one comment command. `origin` is the device the server
   * authenticated the request from; the command never names it.
   */
  comment(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
    origin: CanvasCommentOrigin,
  ): CanvasCommentCommandResult {
    let canvasId: CanvasId;
    try {
      canvasId = decodeCanvasId((requestInput as { canvasId?: unknown } | null)?.canvasId);
    } catch {
      return {
        kind: "denied",
        denialCode: "malformed-request",
        message: "Artifact comment command is malformed.",
      };
    }
    const entry = this.#projection.getById(canvasId);
    if (entry === undefined) {
      return {
        kind: "denied",
        denialCode: "unavailable",
        message: "Artifact is unavailable. Reopen it from the Project.",
      };
    }
    if (!this.#authorize(entry, context, project)) {
      return {
        kind: "denied",
        denialCode: "unauthorized",
        message: "Artifact comments are not authorized in this workspace.",
      };
    }
    const state = this.#stateFor(canvasId);
    const admitted = admitCanvasCommentCommand(
      withHostFacts(requestInput, this.#person, entry),
      state,
      origin,
    );
    if (admitted.kind === "rejected") {
      return {
        kind: "denied",
        denialCode: commentDenialCode(admitted.code),
        message: admitted.message,
      };
    }
    const event = toCommentEvent(admitted.event);
    try {
      this.#append(canvasId, state, event);
    } catch (error) {
      if (error instanceof ConcurrencyConflict || error instanceof DuplicateEventIdentity) {
        return {
          kind: "denied",
          denialCode: "stale-version",
          message: "Artifact comments changed on the host; reload and try again.",
        };
      }
      throw error;
    }
    const next = applyCanvasCommentEvent(state, event);
    this.#state.set(String(canvasId), next);
    try {
      this.#committed?.(canvasId, event);
    } catch {
      // The comment is journaled here; carrying it elsewhere cannot unwind it.
    }
    return { kind: "accepted", canvasId, sequence: next.sequence };
  }

  /**
   * Journal comments the agent of the Canvas's owning thread leaves, such as
   * a critique's findings. The Canvas tool has already checked that the
   * thread owns the Canvas and that every anchor names a part of the head;
   * this checks the workspace may reach the Canvas, as a person's comment is
   * checked, and keeps each as the agent's own against the head version. They
   * are made on this computer, so they carry the host as their origin and go
   * to the person's other computers like any comment made here.
   */
  addAgentComments(input: {
    readonly canvasId: CanvasId;
    readonly context: CanvasAuthorizationContext;
    readonly project: CanvasProjectRecord | undefined;
    readonly author: CanvasActor;
    readonly comments: ReadonlyArray<AgentCanvasComment>;
    readonly issuedAt: string;
  }): AgentCanvasCommentOutcome {
    const entry = this.#projection.getById(input.canvasId);
    if (entry === undefined) {
      return { kind: "denied", message: "That artifact is unavailable.", commentIds: [] };
    }
    if (!this.#authorize(entry, input.context, input.project) || input.author.kind !== "agent") {
      return {
        kind: "denied",
        message: "Artifact comments are not authorized in this workspace.",
        commentIds: [],
      };
    }
    const before = this.#stateFor(input.canvasId);
    if (before.comments.length + input.comments.length > CANVAS_MAX_COMMENTS_PER_CANVAS) {
      return {
        kind: "denied",
        message: `This artifact holds ${String(before.comments.length)} comments of the ${String(CANVAS_MAX_COMMENTS_PER_CANVAS)} it may; leave fewer.`,
        commentIds: [],
      };
    }
    const context =
      entry.currentVersion.versionId === undefined
        ? {}
        : {
            context: {
              versionId: entry.currentVersion.versionId,
              sequence: entry.currentVersion.sequence,
            },
          };
    const commentIds: string[] = [];
    for (const item of input.comments) {
      const state = this.#stateFor(input.canvasId);
      const commentId = this.#uuid();
      const admitted = admitCanvasCommentCommand(
        {
          kind: "canvas-comment-add",
          canvasId: input.canvasId,
          commentId,
          anchor: item.anchor,
          author: input.author,
          body: item.body,
          expectedSequence: state.sequence,
          issuedAt: input.issuedAt,
          ...context,
        },
        state,
        { kind: "host" },
      );
      if (admitted.kind === "rejected") {
        return { kind: "denied", message: admitted.message, commentIds };
      }
      const event = toCommentEvent(admitted.event);
      try {
        this.#append(input.canvasId, state, event);
      } catch (error) {
        if (error instanceof ConcurrencyConflict || error instanceof DuplicateEventIdentity) {
          return {
            kind: "denied",
            message: "Artifact comments changed on the host; read the artifact and try again.",
            commentIds,
          };
        }
        throw error;
      }
      this.#state.set(String(input.canvasId), applyCanvasCommentEvent(state, event));
      try {
        this.#committed?.(input.canvasId, event);
      } catch {
        // The comment is journaled here; carrying it elsewhere cannot unwind it.
      }
      commentIds.push(commentId);
    }
    return { kind: "accepted", commentIds };
  }

  /**
   * Take in a comment change another of this person's computers wrote, as
   * artifact sync verified and reconciled it. The comment keeps its author
   * and names the computer it came from. It is idempotent: a comment or
   * reply already here, a resolve of a resolved comment, and anything about
   * a comment this computer no longer holds change nothing. Artifact sync
   * applies changes in the order their writers saw them, so the threads
   * show them in that order. It does not pass through `authorize`: no
   * workspace asked for it, and a read of the Canvas still does.
   */
  adoptReplicaChange(input: {
    readonly canvasId: CanvasId;
    readonly change: ReplicaCommentChange;
    readonly writer: { readonly instanceId: string; readonly displayName: string };
  }): "applied" | "unchanged" {
    const state = this.#stateFor(input.canvasId);
    const event = replicaCommentEvent(input, state);
    if (event === undefined) return "unchanged";
    this.#append(input.canvasId, state, event);
    this.#state.set(String(input.canvasId), applyCanvasCommentEvent(state, event));
    return "applied";
  }

  /**
   * The open comments a person sent to the agent, for the Canvas tool. It
   * does not pass through `authorize`: the tool has already read the Canvas
   * under the thread's own scope, and a request is about that Canvas alone.
   * A request stays listed until an agent-authored version lands after the one
   * it was sent against: a person's own edit in between does not answer it.
   */
  agentRequests(canvasId: CanvasId): ReadonlyArray<CanvasCommentAgentRequestView> {
    const state = this.#stateFor(canvasId);
    const versions = this.#projection.getById(canvasId)?.versions ?? [];
    return state.comments.flatMap((comment) =>
      comment.sentToAgent === undefined ||
      comment.resolvedAt !== undefined ||
      answeredByAgent(comment.sentToAgent.canvasSequence, versions)
        ? []
        : [
            {
              commentId: String(comment.commentId),
              anchor: comment.anchor,
              body: comment.body,
              replies: state.replies
                .filter((reply) => String(reply.commentId) === String(comment.commentId))
                .map((reply) => reply.body),
              canvasSequence: comment.sentToAgent.canvasSequence,
            },
          ],
    );
  }

  #append(canvasId: CanvasId, state: CanvasCommentState, event: CanvasCommentEvent): void {
    this.#journal.append({
      aggregate: {
        aggregateType: CANVAS_COMMENT_AGGREGATE_TYPE,
        aggregateId: decodeAggregateId(String(canvasId)),
      },
      expectedVersion: state.sequence,
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName: eventNameOf(event),
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor: this.#actor,
          occurredAt: occurredAtOf(event),
          payload: event.event,
        },
      ],
    });
  }

  #stateFor(canvasId: CanvasId): CanvasCommentState {
    if (!this.#replayed) this.#replay();
    return this.#state.get(String(canvasId)) ?? EMPTY_CANVAS_COMMENT_STATE;
  }

  /**
   * Drop what is held for erased Canvases, so a read after the erase finds no
   * comment and the journal's purge is not undone from memory.
   */
  forget(canvasIds: ReadonlyArray<string>): void {
    for (const canvasId of canvasIds) this.#state.delete(canvasId);
  }

  #replay(): void {
    this.#replayed = true;
    for (const envelope of replayAggregateTypesInOrder(this.#journal, [
      CANVAS_COMMENT_AGGREGATE_TYPE,
    ])) {
      // The journal's own aggregate and version place each frame, so a frame
      // this host cannot read still keeps the sequence in step with the
      // journal: the frames after it apply, and the next comment does not
      // conflict forever. Only what the unreadable frame said is missing.
      const key = String(envelope.aggregateId);
      const current = this.#state.get(key) ?? EMPTY_CANVAS_COMMENT_STATE;
      const version = envelope.aggregateVersion;
      const event = eventFromEnvelope(envelope);
      if (
        event !== undefined &&
        String(event.event.canvasId) === key &&
        event.event.sequence === version
      ) {
        this.#state.set(key, applyCanvasCommentEvent(current, event));
        continue;
      }
      if (version > current.sequence) this.#state.set(key, { ...current, sequence: version });
    }
  }
}

/**
 * The comment event a change from another computer becomes here, or nothing
 * when it would change nothing or break a budget this computer keeps.
 */
function replicaCommentEvent(
  input: {
    readonly canvasId: CanvasId;
    readonly change: ReplicaCommentChange;
    readonly writer: { readonly instanceId: string; readonly displayName: string };
  },
  state: CanvasCommentState,
): CanvasCommentEvent | undefined {
  const { canvasId, change } = input;
  const sequence = state.sequence + 1;
  const origin = {
    kind: "replica" as const,
    instanceId: input.writer.instanceId,
    computerName: input.writer.displayName,
  };
  const held = (commentId: string): CanvasComment | undefined =>
    state.comments.find((comment) => String(comment.commentId) === commentId);
  switch (change.kind) {
    case "comment": {
      if (held(String(change.commentId)) !== undefined) return undefined;
      if (state.comments.length >= CANVAS_MAX_COMMENTS_PER_CANVAS) return undefined;
      return decodeCanvasCommentEvent({
        kind: "added",
        event: {
          canvasId,
          comment: {
            commentId: change.commentId,
            anchor: change.anchor,
            author: change.author,
            origin,
            body: change.body,
            createdAt: change.createdAt,
          },
          sequence,
        },
      });
    }
    case "reply": {
      if (held(String(change.commentId)) === undefined) return undefined;
      if (state.replies.some((reply) => String(reply.replyId) === String(change.replyId))) {
        return undefined;
      }
      const replies = state.replies.filter(
        (reply) => String(reply.commentId) === String(change.commentId),
      );
      if (replies.length >= CANVAS_MAX_REPLIES_PER_COMMENT) return undefined;
      return decodeCanvasCommentEvent({
        kind: "replied",
        event: {
          canvasId,
          reply: {
            replyId: change.replyId,
            commentId: change.commentId,
            author: change.author,
            origin,
            body: change.body,
            createdAt: change.createdAt,
          },
          sequence,
        },
      });
    }
    case "resolve": {
      const comment = held(String(change.commentId));
      if (comment === undefined || comment.resolvedAt !== undefined) return undefined;
      return decodeCanvasCommentEvent({
        kind: "resolved",
        event: {
          canvasId,
          commentId: change.commentId,
          resolvedBy: change.resolvedBy,
          resolvedAt: change.resolvedAt,
          sequence,
        },
      });
    }
    case "tombstone": {
      if (held(String(change.commentId)) === undefined) return undefined;
      return decodeCanvasCommentEvent({
        kind: "deleted",
        event: {
          canvasId,
          commentId: change.commentId,
          deletedBy: change.deletedBy,
          deletedAt: change.deletedAt,
          sequence,
        },
      });
    }
  }
}

/**
 * The board policy shares one rejection vocabulary between comments and
 * layout; a comment command can only raise the comment half, so a layout code
 * arriving here is a policy bug reported as a malformed request.
 */
function commentDenialCode(code: CanvasBoardRejectionCode): CanvasCommentDenialCode {
  switch (code) {
    case "malformed-request":
    case "stale-version":
    case "unauthorized":
    case "oversized-payload":
    case "comment-budget-exceeded":
    case "unknown-comment":
    case "duplicate-comment":
    case "duplicate-reply":
    case "reply-budget-exceeded":
    case "unknown-reply-target":
      return code;
    case "not-a-diagram":
    case "unknown-node":
    case "missing-position":
    case "not-a-plan":
    case "unknown-task":
    case "nothing-to-present":
      return "malformed-request";
  }
}

/**
 * Comments reach this service only from the person's own window or paired
 * device, so the host names that person as the author. The command's author
 * fields were once trusted as sent, and the renderer copied the creating
 * agent's identity into them: a comment typed in the Canvas showed "Agent".
 * A send-to-agent likewise takes the Canvas head the host holds, so the
 * version a request stands against is never a renderer's stale view.
 */
function withHostFacts(
  requestInput: unknown,
  person: CanvasActor,
  entry: Pick<CanvasProjectionEntry, "currentVersion" | "versions">,
): unknown {
  if (typeof requestInput !== "object" || requestInput === null) return requestInput;
  const kind: unknown = Reflect.get(requestInput, "kind");
  switch (kind) {
    case "canvas-comment-add": {
      const suppliedContext = Reflect.get(requestInput, "context");
      const versions = Array.isArray(entry.versions) ? entry.versions : [];
      const validSupplied =
        typeof suppliedContext === "object" &&
        suppliedContext !== null &&
        typeof Reflect.get(suppliedContext, "versionId") === "string"
          ? versions.find(
              (version) =>
                String(version.versionId) === String(Reflect.get(suppliedContext, "versionId")),
            )
          : undefined;
      if (validSupplied !== undefined) {
        return {
          ...requestInput,
          author: person,
          context: {
            ...(suppliedContext as Record<string, unknown>),
            versionId: validSupplied.versionId,
            sequence: validSupplied.sequence,
          },
        };
      }
      if (entry.currentVersion.versionId !== undefined) {
        return {
          ...requestInput,
          author: person,
          context: {
            versionId: entry.currentVersion.versionId,
            sequence: entry.currentVersion.sequence,
          },
        };
      }
      return { ...requestInput, author: person };
    }
    case "canvas-comment-reply":
      return { ...requestInput, author: person };
    case "canvas-comment-resolve":
      return { ...requestInput, resolvedBy: person };
    case "canvas-comment-delete":
      return { ...requestInput, deletedBy: person };
    case "canvas-comment-send-to-agent":
      return { ...requestInput, sentBy: person, canvasSequence: entry.currentVersion.sequence };
    default:
      return requestInput;
  }
}

type AdmittedEvent = Extract<
  ReturnType<typeof admitCanvasCommentCommand>,
  { readonly kind: "accepted" }
>["event"];

function toCommentEvent(event: AdmittedEvent): CanvasCommentEvent {
  if ("comment" in event) return { kind: "added", event };
  if ("reply" in event) return { kind: "replied", event };
  if ("resolvedBy" in event) return { kind: "resolved", event };
  if ("sentBy" in event) return { kind: "sent-to-agent", event };
  return { kind: "deleted", event };
}

function occurredAtOf(event: CanvasCommentEvent): UtcTimestamp {
  switch (event.kind) {
    case "added":
      return event.event.comment.createdAt;
    case "replied":
      return event.event.reply.createdAt;
    case "resolved":
      return event.event.resolvedAt;
    case "deleted":
      return event.event.deletedAt;
    case "sent-to-agent":
      return event.event.sentAt;
  }
}
