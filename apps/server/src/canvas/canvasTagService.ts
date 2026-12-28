import {
  AggregateId,
  CorrelationId,
  EventActor,
  EventId,
  CanvasTagAdded,
  CanvasTagRemoved,
  decodeCanvasId,
  decodeCanvasTagCommandResult,
  type CanvasId,
  type CanvasTagName,
  type CanvasTagCommandResult,
  type CanvasTagDenialCode,
  type CanvasTagEvent,
  type EventEnvelope,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  CANVAS_TAG_ADDED,
  CANVAS_TAG_REMOVED,
  MEDIA_ARTIFACT_TAG_ADDED,
  MEDIA_ARTIFACT_TAG_REMOVED,
  MediaArtifactTagAdded,
  MediaArtifactTagRemoved,
  MediaArtifactTagTarget,
  decodeMediaArtifactTagCommandResult,
  type MediaArtifactTagCommandResult,
  type MediaArtifactTagEvent,
} from "@octant/contracts/canvas-tags";
import {
  EMPTY_CANVAS_TAG_STATE,
  admitCanvasTagCommand,
  admitMediaArtifactTagCommand,
  applyCanvasTagEvent,
  applyMediaArtifactTagEvent,
  type CanvasTagState,
} from "@octant/domain";
import { Schema } from "effect";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";
import { ConcurrencyConflict, DuplicateEventIdentity } from "../persistence/journalErrors";
import type { CanvasProjection, CanvasProjectionEntry } from "./canvasProjection";

export const CANVAS_TAG_AGGREGATE_TYPE = "canvas-tags";
export const MEDIA_IMAGE_TAG_AGGREGATE_TYPE = "media-image-tags";
export const MEDIA_VIDEO_TAG_AGGREGATE_TYPE = "media-video-tags";

const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);

/** Register the Canvas and media artifact tag journal frames so they can be appended and replayed. */
export function registerCanvasTagEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(CANVAS_TAG_ADDED, 1, CanvasTagAdded)
    .register(CANVAS_TAG_REMOVED, 1, CanvasTagRemoved)
    .register(MEDIA_ARTIFACT_TAG_ADDED, 1, MediaArtifactTagAdded)
    .register(MEDIA_ARTIFACT_TAG_REMOVED, 1, MediaArtifactTagRemoved);
}

type JournalPort = Pick<Journal, "append" | "replayAggregateType">;

export interface CanvasTagServiceOptions {
  readonly journal: JournalPort;
  readonly projection: Pick<CanvasProjection, "getById">;
  readonly uuid: () => string;
  readonly actor: typeof EventActor.Type;
  readonly clock: () => UtcTimestamp;
}

export interface CanvasTagServiceDependencies {
  /**
   * Whether the text thread that owns a Project-less Canvas still holds it.
   * A tag is filed on a Canvas the person can still reach; a Canvas whose
   * thread is gone is not reachable and not taggable.
   */
  readonly threadHoldsCanvas: (entry: CanvasProjectionEntry) => boolean;
}

/**
 * Tags on a Canvas are journaled facts of one `canvas-tags` aggregate per
 * Canvas, beside the document: a tag never enters a Canvas version, so the
 * library's own facts never bump an artifact's `updatedAt` or mark outside
 * content. The service refuses a command from anywhere but a window on this
 * host; a paired device reads a listing's tags and changes none. The journal
 * stays the only source of truth, replayed through the same pure reducer.
 */
export class CanvasTagService {
  readonly #journal: JournalPort;
  readonly #projection: Pick<CanvasProjection, "getById">;
  readonly #uuid: () => string;
  readonly #actor: ReturnType<typeof decodeActor>;
  readonly #clock: () => UtcTimestamp;
  readonly #threadHoldsCanvas: CanvasTagServiceDependencies["threadHoldsCanvas"];
  readonly #state = new Map<string, CanvasTagState>();
  #replayed = false;

  constructor(options: CanvasTagServiceOptions, dependencies: CanvasTagServiceDependencies) {
    this.#journal = options.journal;
    this.#projection = options.projection;
    this.#uuid = options.uuid;
    this.#actor = decodeActor(options.actor);
    this.#clock = options.clock;
    this.#threadHoldsCanvas = dependencies.threadHoldsCanvas;
  }

  /** The tags one Canvas carries, as the library lists them. */
  tags(canvasId: CanvasId): ReadonlyArray<CanvasTagName> {
    return this.#stateFor(canvasId).tags;
  }

  /**
   * Admit and journal one tag command. `caller` is where the transport
   * authenticated the request from, never a field the request carries.
   */
  change(
    requestInput: unknown,
    caller: "local-window" | "remote-device",
    actor?: EventActor,
  ): CanvasTagCommandResult {
    if (caller !== "local-window") {
      return denied("unauthorized", "Tags can be changed from a window on this computer only.");
    }
    let canvasId: CanvasId;
    try {
      canvasId = decodeCanvasId((requestInput as { canvasId?: unknown } | null)?.canvasId);
    } catch {
      return denied("malformed-request", "Artifact tag command is malformed.");
    }
    const entry = this.#projection.getById(canvasId);
    if (entry === undefined) {
      return denied("unavailable", "Artifact is unavailable. Reopen it from the library.");
    }
    if (
      entry.currentVersion.definition.provenance.projectId === null &&
      !this.#threadHoldsCanvas(entry)
    ) {
      return denied("unavailable", "Artifact is unavailable. Reopen it from its thread.");
    }
    const state = this.#stateFor(canvasId);
    const admitted = admitCanvasTagCommand(withHostStamp(requestInput, this.#clock()), state);
    if (admitted.kind === "rejected") {
      return denied(admitted.code, admitted.message);
    }
    const event = toTagEvent(admitted.event);
    try {
      this.#append(canvasId, state, event, actor);
    } catch (error) {
      if (error instanceof ConcurrencyConflict || error instanceof DuplicateEventIdentity) {
        return denied("stale-version", "Artifact tags changed on the host; try again.");
      }
      throw error;
    }
    const next = applyCanvasTagEvent(state, event);
    this.#state.set(String(canvasId), next);
    return decodeCanvasTagCommandResult({
      kind: "accepted",
      canvasId,
      sequence: next.sequence,
      tags: [...next.tags],
    });
  }

  #append(
    canvasId: CanvasId,
    state: CanvasTagState,
    event: CanvasTagEvent,
    actor?: EventActor,
  ): void {
    this.#journal.append({
      aggregate: {
        aggregateType: CANVAS_TAG_AGGREGATE_TYPE,
        aggregateId: decodeAggregateId(String(canvasId)),
      },
      expectedVersion: state.sequence,
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName: event.kind === "added" ? CANVAS_TAG_ADDED : CANVAS_TAG_REMOVED,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor: actor ?? this.#actor,
          occurredAt: occurredAtOf(event),
          payload: event.event,
        },
      ],
    });
  }

  #stateFor(canvasId: CanvasId): CanvasTagState {
    if (!this.#replayed) this.#replay();
    return this.#state.get(String(canvasId)) ?? EMPTY_CANVAS_TAG_STATE;
  }

  #replay(): void {
    this.#replayed = true;
    for (const envelope of replayAggregateTypesInOrder(this.#journal, [
      CANVAS_TAG_AGGREGATE_TYPE,
    ])) {
      const event = eventFromEnvelope(envelope);
      if (event === undefined) continue;
      const key = String(event.event.canvasId);
      this.#state.set(
        key,
        applyCanvasTagEvent(this.#state.get(key) ?? EMPTY_CANVAS_TAG_STATE, event),
      );
    }
  }
}

function eventFromEnvelope(envelope: EventEnvelope): CanvasTagEvent | undefined {
  try {
    if (envelope.eventName === CANVAS_TAG_ADDED) {
      return { kind: "added", event: decodeAdded(envelope.payload) };
    }
    if (envelope.eventName === CANVAS_TAG_REMOVED) {
      return { kind: "removed", event: decodeRemoved(envelope.payload) };
    }
    return undefined;
  } catch {
    // An undecodable frame is skipped rather than repaired into a tag the
    // policy never admitted; the journal stays authoritative.
    return undefined;
  }
}

function occurredAtOf(event: CanvasTagEvent): UtcTimestamp {
  return event.kind === "added" ? event.event.addedAt : event.event.removedAt;
}

type AdmittedEvent = Extract<
  ReturnType<typeof admitCanvasTagCommand>,
  { readonly kind: "accepted" }
>["event"];

function toTagEvent(event: AdmittedEvent): CanvasTagEvent {
  return "addedAt" in event ? { kind: "added", event } : { kind: "removed", event };
}

const decodeAdded = Schema.decodeUnknownSync(CanvasTagAdded);
const decodeRemoved = Schema.decodeUnknownSync(CanvasTagRemoved);

/**
 * The event's timestamp is the host's own clock, never a field the client
 * wrote: a tag is a fact of this host, and a client's clock is not authority
 * for when the person filed it.
 */
function withHostStamp(requestInput: unknown, now: UtcTimestamp): unknown {
  if (typeof requestInput !== "object" || requestInput === null) return requestInput;
  return { ...requestInput, issuedAt: now };
}

function denied(code: CanvasTagDenialCode, message: string): CanvasTagCommandResult {
  return decodeCanvasTagCommandResult({ kind: "denied", denialCode: code, message });
}

export function mediaArtifactTagKey(target: MediaArtifactTagTarget): string {
  return target.kind === "image"
    ? `image:${String(target.attachmentId)}`
    : `video:${String(target.jobId)}`;
}

export interface MediaArtifactTagServiceOptions {
  readonly journal: JournalPort;
  readonly uuid: () => string;
  readonly actor: typeof EventActor.Type;
  readonly clock: () => UtcTimestamp;
}

export interface MediaArtifactTagServiceDependencies {
  readonly exists: (target: MediaArtifactTagTarget) => boolean;
}

/**
 * Host-local filing tags on generated images and videos, journaled in
 * `media-artifact-tags` aggregates beside the media jobs themselves.
 */
export class MediaArtifactTagService {
  readonly #journal: JournalPort;
  readonly #uuid: () => string;
  readonly #actor: ReturnType<typeof decodeActor>;
  readonly #clock: () => UtcTimestamp;
  readonly #exists: MediaArtifactTagServiceDependencies["exists"];
  readonly #state = new Map<string, CanvasTagState>();
  #replayed = false;

  constructor(
    options: MediaArtifactTagServiceOptions,
    dependencies: MediaArtifactTagServiceDependencies,
  ) {
    this.#journal = options.journal;
    this.#uuid = options.uuid;
    this.#actor = decodeActor(options.actor);
    this.#clock = options.clock;
    this.#exists = dependencies.exists;
  }

  tags(target: MediaArtifactTagTarget): ReadonlyArray<CanvasTagName> {
    return this.#stateFor(target).tags;
  }

  change(
    requestInput: unknown,
    caller: "local-window" | "remote-device",
    actor?: EventActor,
  ): MediaArtifactTagCommandResult {
    if (caller !== "local-window") {
      return mediaDenied(
        "unauthorized",
        "Tags can be changed from a window on this computer only.",
      );
    }
    let target: MediaArtifactTagTarget;
    try {
      target = decodeMediaArtifactTagTarget((requestInput as { target?: unknown } | null)?.target);
    } catch {
      return mediaDenied("malformed-request", "Media artifact tag command is malformed.");
    }
    if (!this.#exists(target)) {
      return mediaDenied("unavailable", "That media artifact is unavailable.");
    }
    const state = this.#stateFor(target);
    const admitted = admitMediaArtifactTagCommand(
      withHostStamp(requestInput, this.#clock()),
      state,
    );
    if (admitted.kind === "rejected") {
      return mediaDenied(admitted.code, admitted.message);
    }
    const event: MediaArtifactTagEvent =
      "addedAt" in admitted.event
        ? { kind: "added", event: admitted.event }
        : { kind: "removed", event: admitted.event };
    const key = mediaArtifactTagKey(target);
    const aggregateType =
      target.kind === "image" ? MEDIA_IMAGE_TAG_AGGREGATE_TYPE : MEDIA_VIDEO_TAG_AGGREGATE_TYPE;
    const aggregateId = decodeAggregateId(
      target.kind === "image" ? String(target.attachmentId) : String(target.jobId),
    );
    try {
      this.#journal.append({
        aggregate: {
          aggregateType,
          aggregateId,
        },
        expectedVersion: state.sequence,
        events: [
          {
            eventId: decodeEventId(this.#uuid()),
            eventName:
              event.kind === "added" ? MEDIA_ARTIFACT_TAG_ADDED : MEDIA_ARTIFACT_TAG_REMOVED,
            eventVersion: 1,
            correlationId: decodeCorrelationId(this.#uuid()),
            actor: actor ?? this.#actor,
            occurredAt: event.kind === "added" ? event.event.addedAt : event.event.removedAt,
            payload: event.event,
          },
        ],
      });
    } catch (error) {
      if (error instanceof ConcurrencyConflict || error instanceof DuplicateEventIdentity) {
        return mediaDenied("stale-version", "Artifact tags changed on the host; try again.");
      }
      throw error;
    }
    const next = applyMediaArtifactTagEvent(state, event);
    this.#state.set(key, next);
    return decodeMediaArtifactTagCommandResult({
      kind: "accepted",
      target,
      sequence: next.sequence,
      tags: [...next.tags],
    });
  }

  #stateFor(target: MediaArtifactTagTarget): CanvasTagState {
    if (!this.#replayed) this.#replay();
    return this.#state.get(mediaArtifactTagKey(target)) ?? EMPTY_CANVAS_TAG_STATE;
  }

  #replay(): void {
    this.#replayed = true;
    for (const envelope of replayAggregateTypesInOrder(this.#journal, [
      MEDIA_IMAGE_TAG_AGGREGATE_TYPE,
      MEDIA_VIDEO_TAG_AGGREGATE_TYPE,
    ])) {
      const event = mediaEventFromEnvelope(envelope);
      if (event === undefined) continue;
      const key = mediaArtifactTagKey(event.event.target);
      this.#state.set(
        key,
        applyMediaArtifactTagEvent(this.#state.get(key) ?? EMPTY_CANVAS_TAG_STATE, event),
      );
    }
  }
}

const decodeMediaAdded = Schema.decodeUnknownSync(MediaArtifactTagAdded);
const decodeMediaRemoved = Schema.decodeUnknownSync(MediaArtifactTagRemoved);
const decodeMediaArtifactTagTarget = Schema.decodeUnknownSync(MediaArtifactTagTarget);

function mediaEventFromEnvelope(envelope: EventEnvelope): MediaArtifactTagEvent | undefined {
  try {
    if (envelope.eventName === MEDIA_ARTIFACT_TAG_ADDED) {
      return { kind: "added", event: decodeMediaAdded(envelope.payload) };
    }
    if (envelope.eventName === MEDIA_ARTIFACT_TAG_REMOVED) {
      return { kind: "removed", event: decodeMediaRemoved(envelope.payload) };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function mediaDenied(code: CanvasTagDenialCode, message: string): MediaArtifactTagCommandResult {
  return decodeMediaArtifactTagCommandResult({ kind: "denied", denialCode: code, message });
}
