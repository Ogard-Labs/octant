import { THREAD_PROTOCOL, THREAD_ROUTE, MOVE_FIELD } from "@octant/contracts/thread-protocol";
import { createHash, randomUUID } from "node:crypto";
import {
  automationIsFollowUp,
  MAX_FOLDERLESS_TURN_ATTACHMENTS,
  decodeFolderlessAttachmentId,
  decodeEventActor,
  decodeUtcTimestamp,
  decodeThreadId,
  decodeContextManifestId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeProviderSessionId,
  type EventActor,
  type Thread,
  type WindowId,
} from "@octant/contracts";
import {
  decodeMovedConversation,
  PERSONAL_MOVE_CONTENT_BYTES,
  PERSONAL_MOVE_INLINE_BYTES,
  type MovedThreadReference,
  type MoveSuggestion,
  type MovedCitation,
  type MovedConversation,
  type MoveCheckout,
  type MoveFolderSource,
  type PersonalMove,
  type PersonalMoveCommand,
  type PersonalMoveRecord,
  type PersonalMoveReply,
  type PersonalMoveRequest,
  type PersonalMoveResult,
} from "@octant/contracts/thread-move-requests";
import { attachmentBytes, transferableAttachment, moveAttachments } from "./moveAttachments";
import {
  activeFolderlessTurns,
  folderlessTurnAnsweredAttempt,
} from "@octant/domain/folderless-thread-policy";
import { requestedMoveContinuation, resolveMoveComputer } from "@octant/domain/thread-move-prompt";
import { hasThreadCheckout, isFolderlessThread, threadRoute } from "@octant/domain/thread-policy";
import type { FolderlessThreadService } from "../folderless/folderlessThreadService";
import {
  restoredInventory,
  type NewFileSelection,
  type selectNewFiles,
} from "../checkout/moveWorkingChanges";
import {
  readFolderlessContent,
  writeFolderlessContent,
} from "../persistence/folderlessThreadProjection";
import type { PersistenceService } from "../persistence/persistenceService";
import { moveHead, INCOMING_MOVE, OUTGOING_MOVE } from "../persistence/threadMoveOwnership";
import { portableText } from "./movePreflight";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

import { managedMoveCommand, type personalCheckoutMoves } from "./personalCheckoutMoves";
import { movePreflightMessage, moveSpaceAvailable, journalEstimate } from "./movePreflight";
import { folderMoveCommand, type personalFolderMoves } from "./personalFolderMoves";
import { bindMoveCanvases, reviewCanvases } from "./moveCanvases";
import type { CanvasService } from "../canvas/canvasService";
import type { ThreadExportBundle } from "@octant/contracts/thread-export";
import type { ThreadHandOffProviderPort } from "../threadHandOffService";
import { latestJournalPlan } from "../plan/journalPlanStore";
import { summarizeMove, type MoveSummary } from "./moveSummary";
import { buildMoveNote, checkedMoveNote, readMoveNote, storeMoveNote } from "./moveNote";
import { deterministicUuid } from "../deterministicUuid";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { MOVE_CHECKPOINT_AGE } from "./moveCheckpoints";
import { MoveParts, sendMovePreparation } from "./moveParts";
import { moveMatchesThread, readMoveThread } from "./moveThread";

export type PersonalMoveActivity = (threadId: string) => {
  readonly projectTerminal: boolean;
  readonly projectTerminalCount: number;
  readonly blocking: "debugger" | "provider" | "thread-terminal" | undefined;
};

interface MoveOptions {
  readonly canCheckpoint?: (memberId: string, direction: "send" | "receive") => boolean;
  readonly sendCheckpointRequest?: (
    memberId: string,
    request: Extract<PersonalMoveRequest, { kind: "checkpoint-probe" | "checkpoint-continued" }>,
    timeoutMs: number,
  ) => Promise<PersonalMoveReply | undefined>;
  readonly admitsCheckpoint?: (windowId: WindowId, move: PersonalMove) => boolean;
  /**
   * Whether a device is still one this host's own person paired directly at
   * Full. Read at every check, so a revoke, a lower level or a pause stops a
   * move the device started. Absent, no device may move a thread.
   */
  readonly personDevice?: (deviceId: string) => boolean;
  readonly threadHandOffProvider?: ThreadHandOffProviderPort;
  readonly summaryTimeoutMs?: number;
  readonly localName?: () => string;
  readonly sourceName?: (id: string) => string | undefined;
  readonly canvases?: Pick<CanvasService, "carryMovedCanvas">;
  readonly phones?: import("./movePhoneApprovals").MovePhoneApprovals;
  readonly activity?: PersonalMoveActivity;
  readonly folderMoves?: ReturnType<typeof personalFolderMoves>;
  readonly checkoutMoves?: ReturnType<typeof personalCheckoutMoves>;
  readonly persistence: Pick<
    PersistenceService,
    | "journal"
    | "connection"
    | "dataDirectory"
    | "automationProjection"
    | "canvasProjection"
    | "readProviderInstance"
  >;
  readonly textThreads: Pick<
    FolderlessThreadService,
    "idleForMove" | "providerForMove" | "read" | "importMovedThread" | "readAttachmentWithMetadata"
  >;
  readonly self: () => string;
  readonly targets: () => ReadonlyArray<{ readonly memberId: string; readonly name: string }>;
  readonly permitted: (memberId: string, direction: "send" | "receive") => boolean;
  readonly permissionVersion: (memberId: string) => number;
  readonly send: (
    memberId: string,
    request: PersonalMoveRequest,
  ) => Promise<PersonalMoveReply | undefined>;
  readonly childWorkGoing: (threadId: string) => boolean;
}

const sameCheckout = (left: MoveCheckout | undefined, right: MoveCheckout | undefined) =>
  left?.repository === right?.repository &&
  left?.head === right?.head &&
  left?.commits?.base === right?.commits?.base &&
  left?.commits?.count === right?.commits?.count &&
  left?.branch === right?.branch &&
  left?.plan === right?.plan;

const sameFolderSource = (
  left: MoveFolderSource | undefined,
  right: MoveFolderSource | undefined,
) =>
  left?.scratch === right?.scratch &&
  left?.bindingDigest === right?.bindingDigest &&
  left?.nameDigest === right?.nameDigest &&
  left?.plan === right?.plan;

type Head = NonNullable<ReturnType<typeof moveHead>>;
const checkpointThread = (move: PersonalMove) =>
  deterministicUuid("move-checkpoint-thread:" + move.moveId);
// Compare revisions within one source thread. Its clock can be corrected
// between turns, and file-only changes can share the same revision.
const supersedesCheckpoint = (previous: PersonalMove, incoming: PersonalMove) =>
  previous.checkpoint &&
  incoming.checkpoint &&
  (previous.revision > incoming.revision ||
    (previous.revision === incoming.revision &&
      previous.checkpoint.takenAt >= incoming.checkpoint.takenAt));
const denied = { status: "refused" } as const;
/**
 * What a device may ask of one thread's move. Checkpoints, Git handovers and
 * the files of an earlier conversation stay with a window on this host.
 */
const DEVICE_MOVE_COMMANDS: ReadonlySet<PersonalMoveCommand["kind"]> = new Set([
  "inspect",
  "preview",
  "confirm",
  "retry",
  "cancel",
]);
export const isDeviceMoveCommand = (command: PersonalMoveCommand): boolean =>
  DEVICE_MOVE_COMMANDS.has(command.kind);
const refuse = (message: string): PersonalMoveResult => ({ status: "refused", message });
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const reviewOf = ({
  source,
  destination,
  sendVersion,
  receiveVersion,
  threadId,
  revision,
  digest: sum,
  provider,
  model,
  [THREAD_ROUTE.checkout]: checkoutTarget,
  [THREAD_ROUTE.folder]: folderTarget,
}: Omit<PersonalMove, "moveId">) =>
  digest(
    JSON.stringify([
      source,
      destination,
      sendVersion,
      receiveVersion,
      threadId,
      revision,
      sum,
      provider,
      model,
      checkoutTarget?.checkout.repository,
      checkoutTarget?.checkout.head,
      checkoutTarget?.checkout.branch,
      checkoutTarget?.checkout.plan,
      ...(checkoutTarget?.checkout.commits
        ? [checkoutTarget.checkout.commits.base, checkoutTarget.checkout.commits.count]
        : []),
      checkoutTarget?.project.projectId,
      checkoutTarget?.project.bindingRevisionId,
      ...(checkoutTarget?.project.versions
        ? [
            checkoutTarget.project.name,
            checkoutTarget.project.versions.project,
            checkoutTarget.project.versions.provider,
          ]
        : []),
      ...(folderTarget
        ? [
            ...(folderTarget.source.scratch ? ["scratch"] : []),
            folderTarget.source.nameDigest,
            folderTarget.source.bindingDigest,
            folderTarget.source.plan,
            folderTarget.project.name,
            folderTarget.project.projectId,
            folderTarget.project.bindingRevisionId,
            folderTarget.project.version,
            folderTarget.project.providerVersion,
          ]
        : []),
    ]),
  );

function researchSummary(value: MovedConversation) {
  let citations = 0,
    notes = 0;
  for (const turn of value.turns)
    for (const attempt of turn.attempts) {
      citations += attempt.citations?.length ?? 0;
      if (attempt.research !== undefined) notes++;
    }
  return citations || notes ? { citations, notes } : undefined;
}

function portableCitation(source: MovedCitation) {
  try {
    const url = new URL(source.sourceUrl);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password &&
      !Array.from(url.searchParams.keys()).some((name) =>
        /^(?:access[_-]?token|token|api[_-]?key|signature|sig|auth|key|x-amz-.+)$/i.test(name),
      ) &&
      portableText(source.sourceTitle) &&
      portableText(source.sourceUrl) &&
      portableText(decodeURIComponent(source.sourceUrl)) &&
      portableText(source.snippet ?? "")
    );
  } catch {
    return false;
  }
}

// Check each text independently. JSON escaping must not hide a key or local path.
function portable(value: MovedConversation) {
  const safe = portableText;
  const attachments = value.attachments ?? [];
  const used = new Set<number>();
  for (const turn of value.turns) {
    const indexes = turn.attachmentIndexes;
    if (!indexes) continue;
    if (
      indexes.length > MAX_FOLDERLESS_TURN_ATTACHMENTS ||
      new Set(indexes).size !== indexes.length
    )
      return false;
    for (const index of indexes) {
      if (!attachments[index]) return false;
      used.add(index);
    }
  }
  return (
    used.size === attachments.length &&
    attachments.every(transferableAttachment) &&
    safe(value.title) &&
    (!value.commits ||
      value.commits.every(
        ({ raw, files }) =>
          safe(raw) && files.every((file) => safe(file.path) && safe(file.staged ?? "")),
      )) &&
    (!value.files ||
      value.files.every(
        (file) => safe(file.path) && safe(file.staged ?? "") && safe(file.unstaged ?? ""),
      )) &&
    value.turns.every(
      (t) =>
        safe(t.userText) &&
        t.attempts.every(
          (a) =>
            safe(a.modelId) &&
            a.responses.every(safe) &&
            safe(a.research ?? "") &&
            (!a.citations || a.citations.every(portableCitation)),
        ),
    )
  );
}

const remoteActor: EventActor = decodeEventActor({
  kind: "system",
  actorId: OCTANT_LOCAL_ACTOR_ID,
});

export class PersonalThreadMoves {
  readonly #options: MoveOptions;
  readonly #parts = new MoveParts();
  // A billed turn needs a fresh local preview of this exact provider and
  // model. Consume the offer before awaiting the model, never on retry.
  readonly #summaryOffers = new Map<string, string>();
  readonly #preparing = new Set<string>();
  constructor(options: MoveOptions) {
    this.#options = options;
  }

  // NORMAL mode can lose the last commit on power loss. Never send an ownership
  // acknowledgement until the outer WAL transaction has committed under FULL.
  #durable<T>(save: () => T): T {
    const { connection, journal } = this.#options.persistence;
    const mode = connection.pragma("synchronous", { simple: true });
    if (typeof mode !== "number" || !Number.isSafeInteger(mode))
      throw new Error("Unknown durability setting.");
    try {
      if (mode < 2) connection.exec("PRAGMA synchronous=FULL");
      if (![2, 3].includes(Number(connection.pragma("synchronous", { simple: true }))))
        throw new Error("Cannot durably store this move.");
      return journal.transaction(save);
    } finally {
      if (mode < 2) connection.exec("PRAGMA synchronous=" + mode);
    }
  }

  #record(
    outgoing: boolean,
    previous: Head | undefined,
    record: PersonalMoveRecord,
    actor: EventActor,
  ) {
    const { move } = record;
    this.#options.persistence.journal.append({
      aggregate: outgoing
        ? { aggregateType: OUTGOING_MOVE, aggregateId: move.threadId }
        : { aggregateType: INCOMING_MOVE, aggregateId: move.moveId },
      expectedVersion: previous?.version ?? 0,
      events: [
        {
          eventId: randomUUID(),
          eventName: "thread.personal-move@1",
          eventVersion: 1,
          correlationId: move.moveId,
          actor,
          occurredAt: new Date().toISOString(),
          payload:
            outgoing &&
            previous?.record.note &&
            previous.record.move.moveId === move.moveId &&
            record.phase !== "cancelled"
              ? { ...record, note: previous.record.note }
              : record,
        },
      ],
    });
  }

  // These definitions stay local. Bind the review to their revisions without
  // putting their names, prompts or identifiers in a move or its receipt.
  #sourceSchedules(threadId: string) {
    const projection = this.#options.persistence.automationProjection;
    const startedBy = projection.runForThread(threadId)?.automationId;
    const versions: string[] = [];
    const counts = { routines: 0, followUps: 0, inThread: 0, watching: 0 };
    for (const definition of projection.listDefinitions()) {
      if (definition.lifecycle === "archived" || definition.lifecycle === "exhausted") continue;
      const wait = projection.getFinishWait(definition.id);
      const watching =
        wait?.state === "armed" && !wait.targetMemberId && String(wait.targetThreadId) === threadId;
      const origin = String(definition.originThreadId) === threadId;
      if (!watching && !origin && startedBy !== definition.id) continue;
      if (automationIsFollowUp(definition)) counts.followUps++;
      else counts.routines++;
      if (origin && definition.targetPolicy === "same-thread") counts.inThread++;
      if (watching) counts.watching++;
      versions.push(
        JSON.stringify([definition.id, definition.version, watching ? wait.waitId : null]),
      );
    }
    return versions.length
      ? { counts, digest: digest(JSON.stringify(versions.sort())) }
      : undefined;
  }

  #pendingWork(threadId: string) {
    const { childWorkGoing, persistence } = this.#options;
    return (
      childWorkGoing(threadId) ||
      Boolean(
        persistence.connection
          .prepare(
            "SELECT 1 FROM thread_message_queue_projection WHERE thread_id=? AND json_array_length(state_json,'$.items')>0",
          )
          .get(threadId),
      )
    );
  }
  #source(threadId: string) {
    const { persistence, folderMoves, checkoutMoves } = this.#options;
    const thread = readMoveThread(persistence.connection, threadId);
    if (!thread) return;
    if (isFolderlessThread(thread)) return { thread, workspace: undefined };
    const workspace = hasThreadCheckout(thread) ? checkoutMoves : folderMoves;
    if (workspace) return { thread, workspace };
  }

  #sameSource(thread: Thread) {
    const latest = readMoveThread(this.#options.persistence.connection, thread.id);
    return (
      latest?.version === thread.version &&
      latest.projectId === thread.projectId &&
      latest.bindingRevisionId === thread.bindingRevisionId &&
      latest.checkoutId === thread.checkoutId &&
      latest.access === thread.access &&
      latest.executionPolicy === thread.executionPolicy
    );
  }

  #stillIdle(threadId: string, revision: number) {
    if (this.#pendingWork(threadId) || this.#options.activity?.(threadId).blocking) return false;
    const source = this.#source(threadId);
    if (!source || source.thread.version !== revision) return false;
    return source.workspace
      ? source.workspace.idle(source.thread)
      : this.#options.textThreads.idleForMove(threadId);
  }
  async #snapshot(
    threadId: string,
    windowId: WindowId | undefined,
    selection?: NewFileSelection,
    base?: string,
  ) {
    const source = this.#source(threadId);
    const changed = { error: "The thread changed. Open it and review the move again." } as const;
    if (!source || (source.workspace && !windowId)) return changed;
    const { thread, workspace } = source;
    const blocking = this.#options.activity?.(threadId).blocking;
    if (blocking === "debugger")
      return { error: "End the debug session before moving this thread." } as const;
    if (blocking === "thread-terminal")
      return {
        error: "Finish the running command or close the thread terminal before moving.",
      } as const;
    if (blocking === "provider")
      return {
        error:
          "Wait for the provider’s turn and background tasks to finish before moving this thread.",
      } as const;
    if (this.#pendingWork(threadId))
      return {
        error: "Finish pending work and queued messages before moving this conversation.",
      } as const;
    const input:
      | { readonly error: string }
      | {
          readonly conversation: MovedConversation;
          readonly bundle?: ThreadExportBundle;
          readonly deliveryTarget?: string | undefined;
          readonly revision: number;
          readonly checkout?: MoveCheckout;
          readonly sourceProjectId?: Thread["projectId"];
          readonly artifactCount?: number;
          readonly checkoutBytes?: number;
          readonly newFiles?: NonNullable<Awaited<ReturnType<typeof selectNewFiles>>>;
          readonly upstream?: { readonly ahead: boolean; readonly behind: boolean };
          readonly folder?: MoveFolderSource;
        } =
      workspace && windowId
        ? await workspace.snapshot(thread, windowId, selection, base)
        : await this.#folderlessSnapshot(thread);
    if ("error" in input) return { error: input.error } as const;
    const { revision } = input;
    if (
      revision !== thread.version ||
      input.sourceProjectId !== thread.projectId ||
      !this.#sameSource(thread)
    )
      return changed;
    const mode = threadRoute(thread);
    const entries = this.#options.persistence.canvasProjection.byThread({
      threadId,
      mode,
      projectId: thread.projectId ?? null,
    });
    const canvases = entries.map((entry) => entry.versions);
    if (
      (input.artifactCount !== undefined && input.artifactCount !== canvases.length) ||
      (canvases.length && (!this.#options.canvases || !reviewCanvases(canvases, threadId, mode)))
    )
      return {
        error:
          "An artifact needs linked content, actions or a version that cannot move safely. All versions stay on this computer.",
      } as const;
    const conversation = canvases.length
      ? decodeMovedConversation({ ...input.conversation, canvases })
      : input.conversation;
    const checkout = input.checkout;
    const body = JSON.stringify(conversation);
    const bytes = Buffer.byteLength(body);
    if (bytes > PERSONAL_MOVE_CONTENT_BYTES)
      return {
        error:
          conversation.files || conversation.commits
            ? movePreflightMessage("size")
            : "This conversation exceeds the 64 MiB move limit. It stays here. You can continue remotely.",
      } as const;
    if (checkout && !portableText(checkout.branch))
      return {
        error: "The branch name contains sensitive text. This thread stayed here.",
      } as const;
    if (!portable(conversation))
      return {
        error: "The conversation contains a private path or sensitive text. It stayed here.",
      } as const;
    if (!(await moveSpaceAvailable(this.#options.persistence.dataDirectory, journalEstimate(0))))
      return { error: movePreflightMessage("storage") } as const;
    return {
      conversation,
      bytes,
      estimatedDestinationBytes: journalEstimate(bytes) + (input.checkoutBytes ?? 0),
      bundle: input.bundle,
      deliveryTarget: input.deliveryTarget,
      newFiles: input.newFiles,
      sourceProjectId: thread.projectId,
      revision,
      digest: digest(body),
      checkout,
      folder: input.folder,
      upstream: input.upstream,
    };
  }
  async #folderlessSnapshot(thread: Thread) {
    const { textThreads } = this.#options;
    const view = textThreads.read(thread.id);
    const turns = activeFolderlessTurns(view.turns);
    if (
      view.thread.id !== thread.id ||
      view.thread.version !== thread.version ||
      thread.lifecycle !== "active" ||
      thread.completedAt ||
      thread.snooze ||
      thread.usageResume ||
      !textThreads.idleForMove(thread.id) ||
      turns.some((t) => !t.attempts.length || t.attempts.some((a) => a.outcome !== "completed"))
    )
      return {
        error: "Finish pending work and queued messages before moving this conversation.",
      } as const;
    if (
      thread.projectId ||
      view.workItems.length ||
      view.followUp ||
      turns.some((t) => t.originalInputs?.length)
    )
      return {
        error: "Choose a text conversation without a Project, linked inputs or to-dos.",
      } as const;
    const referenced = new Set(view.turns.flatMap((turn) => turn.attachmentIds));
    if (view.attachments.some((file) => file.status !== "purged" && !referenced.has(file.id)))
      return { error: "Send or remove pending attachments before moving this thread." } as const;
    // A previous text-only handoff deliberately excluded older inputs.
    // Never let a fresh provider session silently regain them.
    const firstWithFiles = turns.findIndex((turn) => turn.attachmentIds.length > 0);
    if (
      firstWithFiles >= 0 &&
      turns.some(
        (turn, index) =>
          index > firstWithFiles &&
          (folderlessTurnAnsweredAttempt(turn) ?? turn.attempts.at(-1))?.inputReceipt?.policy ===
            "text-only",
      )
    )
      return {
        error: "This thread can continue with text only. Its earlier attachments must stay here.",
      } as const;
    const files = await moveAttachments(
      turns.map((t) => t.attachmentIds),
      (id) => id,
      (id) => textThreads.readAttachmentWithMetadata(thread.id, id),
    );
    if (files.error !== undefined) return { error: files.error } as const;
    const text = new Map(view.contents.map((c) => [c.contentId, c.body]));
    const citations = new Map(view.citations.map((c) => [c.citationId, c]));
    const requiredText = (ref: {
      readonly contentId: (typeof view.contents)[number]["contentId"];
    }) => {
      const body = text.get(ref.contentId);
      if (body === undefined) throw Error("Missing research content.");
      return body;
    };
    const conversation = decodeMovedConversation({
      title: thread.title,
      ...files.content,
      turns: turns.map((t, index) => ({
        ...files.forTurn(index),
        userText: text.get(t.userMessageRef.contentId),
        createdAt: t.createdAt,
        attempts: t.attempts.map((a) => ({
          modelId: a.modelId,
          createdAt: a.createdAt,
          updatedAt: a.updatedAt,
          responses: a.responseRefs.map((r) => text.get(r.contentId)),
          ...(a.researchRef ? { research: requiredText(a.researchRef) } : {}),
          ...(a.citationIds.length
            ? {
                citations: a.citationIds.map((id) => {
                  const entry = citations.get(id);
                  if (
                    !entry ||
                    entry.threadId !== thread.id ||
                    entry.turnId !== t.id ||
                    entry.attemptId !== a.id
                  )
                    throw Error("Missing citation.");
                  const { sourceTitle, sourceUrl, backend, retrievedAt, snippetRef } = entry;
                  return {
                    sourceTitle,
                    sourceUrl,
                    backend,
                    retrievedAt,
                    ...(snippetRef ? { snippet: requiredText(snippetRef) } : {}),
                  };
                }),
              }
            : {}),
        })),
      })),
    });
    return { conversation, revision: thread.version };
  }

  // A suggestion carries no review, credentials or execution authority. It
  // can safely disappear on restart, unlike an accepted transfer.
  readonly #proposals = new Map<
    string,
    {
      readonly mode: MovedThreadReference["mode"];
      readonly card: MoveSuggestion;
      readonly target?: { readonly id: string; readonly version: number };
    }
  >();

  propose({
    thread,
    reason,
    memberId: requestedId,
    computerName,
    suggestContinuation,
    fromDevice,
  }: {
    readonly fromDevice?: true;
    readonly thread: MovedThreadReference;
    readonly reason: string;
    readonly memberId?: string;
    readonly computerName?: string;
    readonly suggestContinuation?: true;
  }) {
    const { mode, threadId } = thread;
    const source = this.#source(threadId);
    if (!source || threadRoute(source.thread) !== mode || (!source.workspace && !fromDevice))
      return false;
    const head = this.#out(threadId);
    if (head && head.record.phase !== "cancelled") return false;
    if (computerName !== undefined && requestedId !== undefined) return false;
    const memberId =
      computerName === undefined
        ? requestedId
        : resolveMoveComputer(this.#moveTargets(), { name: computerName })?.memberId;
    if ((computerName !== undefined || suggestContinuation) && !memberId) return false;
    if (memberId && !this.#canSend(memberId)) return false;
    const target = memberId
      ? { id: memberId, version: this.#options.permissionVersion(memberId) }
      : undefined;
    this.#proposals.set(threadId, {
      mode,
      card: {
        requestId: randomUUID(),
        reason,
        ...(fromDevice ? { fromDevice } : {}),
        ...(target
          ? {
              destination: target.id,
              name: this.#name(target.id).slice(0, 256).trim() || "another computer",
              ...(suggestContinuation ? { suggestContinuation } : {}),
            }
          : {}),
      },
      ...(target ? { target } : {}),
    });
    return true;
  }

  suggestion(thread: MovedThreadReference) {
    const pending = this.#proposals.get(thread.threadId);
    if (!pending || pending.mode !== thread.mode) return;
    const { target } = pending;
    const source = this.#source(thread.threadId);
    if (
      !source ||
      threadRoute(source.thread) !== pending.mode ||
      (target &&
        (!this.#canSend(target.id) ||
          target.version !== this.#options.permissionVersion(target.id)))
    ) {
      this.#proposals.delete(thread.threadId);
      return;
    }
    return pending.card;
  }

  dismiss(thread: MovedThreadReference, requestId: string) {
    return (
      this.suggestion(thread)?.requestId === requestId && this.#proposals.delete(thread.threadId)
    );
  }

  #out(threadId: string) {
    return moveHead(this.#options.persistence.journal, OUTGOING_MOVE, threadId);
  }
  #previousMove(threadId: string) {
    const { connection, journal } = this.#options.persistence;
    // Provenance survives replay and identifies a candidate only. The active
    // receipt must name this exact destination thread, never a fork of it.
    const row = connection
      .prepare(
        `SELECT content_reference FROM thread_external_content_ingestion_projection
       WHERE thread_id = ? AND source_label = 'moved-thread'
       ORDER BY last_sequence LIMIT 1`,
      )
      .get(threadId);
    if (!row || typeof row !== "object" || !("content_reference" in row)) return;
    const reference = row.content_reference;
    const prefix = "moved-thread-";
    if (typeof reference !== "string" || !reference.startsWith(prefix)) return;
    const receipt = moveHead(journal, INCOMING_MOVE, reference.slice(prefix.length))?.record;
    if (receipt?.phase === "active" && receipt.destinationThreadId === threadId) return receipt;
  }
  #terminalChanged(record: PersonalMoveRecord) {
    return (
      Boolean(this.#options.activity?.(record.move.threadId).projectTerminal) !==
      Boolean(record.sourceProjectTerminal)
    );
  }
  #status(head: Head | undefined): PersonalMoveResult {
    if (!head || head.record.phase === "cancelled")
      return {
        status: "available",
        ...(head?.record.checkpointOutcome === "both-continue"
          ? { alsoContinuesOn: this.#name(head.record.move.destination) }
          : {}),
        computers: this.#moveTargets(),
      };
    const { move, phase, destinationThreadId } = head.record;
    const name = this.#name(move.destination);
    if (phase === "complete" && destinationThreadId)
      return {
        status: "complete",
        name,
        destination: move.destination,
        destinationThreadId,
        ...(head.record.checkpointOutcome === "source-read-only" ? { continuedOn: name } : {}),
      };
    return {
      status: "pending",
      name,
      destination: move.destination,
      canCancel: phase === "preparing" || phase === "cancelling",
      ...(phase === "preparing" && this.#terminalChanged(head.record)
        ? { projectTerminalChanged: true as const }
        : {}),
      ...(phase === "preparing" &&
      this.#sourceSchedules(move.threadId)?.digest !== head.record.sourceScheduleDigest
        ? { schedulesChanged: true as const }
        : {}),
    };
  }
  #moveTargets() {
    return this.#options.targets().filter((t) => this.#canSend(t.memberId));
  }
  #name(id: string) {
    return this.#options.targets().find((t) => t.memberId === id)?.name ?? "the other computer";
  }
  #canSend(id: string) {
    return id !== this.#options.self() && this.#options.permitted(id, "send");
  }

  async #ready(
    command: Extract<PersonalMoveCommand, { kind: "preview" | "confirm" }>,
    windowId: WindowId | undefined,
    current: () => boolean,
    checkpoint = false,
  ) {
    const { self, send } = this.#options;
    const { threadId } = command;
    const unavailable = refuse(
      "Check the connection, move permissions and the other computer’s provider, then try again.",
    );
    const { destination, projectChoice } = command;
    const chosen = projectChoice ? { projectChoice } : {};
    if (!this.#canSend(destination)) return unavailable;
    const sendVersion = this.#options.permissionVersion(destination);
    const pathSelection = checkpoint
      ? { paths: [], checkpoint: true as const }
      : { paths: command.selectedUntracked ?? [] };
    const initial = await this.#snapshot(threadId, windowId, pathSelection);
    if ("error" in initial) return refuse(initial.error);
    if (
      checkpoint &&
      ((!initial.folder && !initial.checkout) ||
        initial.folder?.scratch ||
        initial.conversation.files?.some((file) => file.untracked))
    )
      return unavailable;
    let snapshot = initial;
    if (command.selectedUntracked && !snapshot.checkout) return unavailable;
    if (projectChoice && !snapshot.checkout && !snapshot.folder) return unavailable;
    const authorized = () =>
      current() &&
      this.#canSend(destination) &&
      this.#options.permissionVersion(destination) === sendVersion;
    const attachmentReview = initial.conversation.turns.flatMap(
      (turn, index) =>
        turn.attachmentIndexes?.map((fileIndex) => {
          const file = initial.conversation.attachments?.[fileIndex];
          if (!file) throw Error("Missing reviewed attachment.");
          return {
            turn: index + 1,
            name: file.name,
            ...("text" in file
              ? { bytes: Buffer.byteLength(file.text) }
              : { bytes: Buffer.byteLength(file.imageBase64, "base64"), image: true as const }),
          };
        }) ?? [],
    );
    const researchReview = researchSummary(initial.conversation);
    const canvasReview = initial.conversation.canvases?.map((versions) => {
      const latest = versions.at(-1);
      if (!latest) throw Error("Missing artifact version");
      return { title: latest.definition.title, versions: versions.length };
    });
    const withImages = attachmentReview.some((file) => "image" in file);
    const check = (findBase = false) =>
      send(destination, {
        kind: "check",
        ...(checkpoint ? { withCheckpoint: true as const } : {}),
        ...(snapshot.folder || snapshot.checkout ? { withNote: true as const } : {}),
        ...(canvasReview ? { withCanvases: true as const } : {}),
        ...(researchReview ? { withResearch: true as const } : {}),
        ...(attachmentReview.length ? { withAttachments: true as const } : {}),
        ...(withImages ? { withImages: true as const } : {}),
        ...chosen,
        ...(findBase ? { findBase: true as const } : {}),
        bytes: snapshot.bytes,
        ...(snapshot.conversation.files ? { withFiles: true as const } : {}),
        ...(snapshot.newFiles?.review.selectedUntracked.length
          ? { withUntracked: true as const }
          : {}),
        ...(snapshot.checkout
          ? { checkout: snapshot.checkout, [MOVE_FIELD.offerCheckoutStart]: true as const }
          : {}),
        ...(snapshot.folder ? { [THREAD_ROUTE.folder]: snapshot.folder } : {}),
      });
    if (!authorized()) return unavailable;
    let peer = await check();
    if (checkpoint && !peer) return { status: "failed" as const };
    // Keep the exact-match check compatible with existing computers.
    // Only ask for a base when a clean Project is at a different revision.
    if (
      snapshot.checkout &&
      peer?.status === "refused" &&
      peer.reason === "revision" &&
      authorized()
    ) {
      const candidate = await check(true);
      if (checkpoint && !candidate) return { status: "failed" as const };
      if (!authorized()) return unavailable;
      if (candidate?.status === "projects") peer = candidate;
      if (candidate?.status === "base") {
        const updated = await this.#snapshot(threadId, windowId, pathSelection, candidate.base);
        if ("error" in updated) return refuse(updated.error);
        if (
          !authorized() ||
          updated.revision !== snapshot.revision ||
          updated.checkout?.head !== snapshot.checkout.head ||
          JSON.stringify(updated.conversation.canvases) !==
            JSON.stringify(initial.conversation.canvases) ||
          JSON.stringify(updated.conversation.attachments) !==
            JSON.stringify(initial.conversation.attachments) ||
          JSON.stringify(updated.conversation.turns) !==
            JSON.stringify(initial.conversation.turns) ||
          !updated.checkout.commits
        )
          return unavailable;
        snapshot = updated;
        peer = await check();
        if (checkpoint && !peer) return { status: "failed" as const };
      }
    }
    if (!authorized()) return unavailable;
    if (snapshot.folder?.scratch && !projectChoice)
      return command.kind === "preview" && peer?.status === "scratch"
        ? { status: "scratch" as const, destination, name: this.#name(destination) }
        : refuse("Check that the other computer can receive a thread with its own scratch folder.");
    const { newFiles } = snapshot;
    if (command.kind === "confirm" && newFiles && !command.selectedUntracked)
      return refuse("Review the working files and choose which new files to take.");
    const withUntracked = !!newFiles?.review.selectedUntracked.length;
    if (
      peer?.status === "projects" &&
      command.kind === "preview" &&
      !projectChoice &&
      ((snapshot.folder && !snapshot.folder.scratch) || snapshot.checkout)
    )
      return {
        status: "projects" as const,
        destination,
        name: this.#name(destination),
        projects: peer.projects,
      };
    if (
      command.kind === "preview" &&
      !projectChoice &&
      !command.selectedUntracked &&
      snapshot.checkout &&
      snapshot.sourceProjectId &&
      peer?.status === "refused" &&
      peer.reason === "origin"
    ) {
      const name = this.#name(destination);
      return {
        status: "refused" as const,
        message:
          name +
          " needs a Project with the same repository. Adding it separately leaves this thread here until you review and confirm a move.",
        setup: { destination, projectId: snapshot.sourceProjectId, name },
      };
    }
    if (
      peer?.status === "refused" &&
      peer.reason &&
      (snapshot.checkout || peer.reason === "storage")
    )
      return refuse(movePreflightMessage(peer.reason, true, snapshot.upstream, peer.rule));
    if (canvasReview && (peer?.status !== "ready" || !peer.canReceiveCanvases))
      return refuse(
        "The destination couldn’t confirm support for artifact history. Nothing moved.",
      );
    if (researchReview && (peer?.status !== "ready" || !peer.canReceiveResearch))
      return refuse(
        "The destination couldn’t confirm support for research history. This thread stays here.",
      );
    if (withImages && (peer?.status !== "ready" || !peer.canReceiveImages))
      return refuse(
        "The destination couldn’t confirm support for images. Check its connection and version. This thread stays here.",
      );
    if (attachmentReview.length && (peer?.status !== "ready" || !peer.canReceiveAttachments))
      return refuse(
        "The destination couldn’t confirm attachment support. Check its connection and version. This thread stays here.",
      );
    if (withUntracked && (peer?.status !== "ready" || !peer.canReceiveUntracked))
      return refuse(
        "The destination could not confirm support for new files. Check its connection and version or review the move without those files.",
      );
    if (projectChoice) {
      const match =
        peer?.status === "ready" ? (peer.project ?? peer[MOVE_FIELD.folderProject]) : undefined;
      if (
        !match ||
        match.projectId !== projectChoice.projectId ||
        match.bindingRevisionId !== projectChoice.bindingRevisionId ||
        (snapshot.checkout && !("versions" in match && match.versions))
      )
        return refuse(
          snapshot.folder?.scratch
            ? "The chosen scratch folder changed or is unavailable. Review the move again."
            : "The chosen Project is unavailable or changed. Review the move again.",
        );
    }
    if (
      peer?.status !== "ready" ||
      ((snapshot.conversation.files || snapshot.conversation.commits) &&
        (snapshot.folder?.scratch ? !peer.canReceiveDocuments : !peer.project?.versions)) ||
      Boolean(peer.project) !== Boolean(snapshot.checkout) ||
      Boolean(peer[MOVE_FIELD.folderProject]) !== Boolean(snapshot.folder)
    )
      return snapshot.folder
        ? refuse(
            "The destination needs a Project with the same name, a local folder outside Git and a ready provider.",
          )
        : snapshot.checkout
          ? refuse(
              "The destination needs a Project with the same repository at this commit and an enabled provider.",
            )
          : unavailable;
    const folderProject = peer[MOVE_FIELD.folderProject];
    const target =
      snapshot.folder && folderProject
        ? { [THREAD_ROUTE.folder]: { source: snapshot.folder, project: folderProject } }
        : snapshot.checkout && peer.project
          ? { [THREAD_ROUTE.checkout]: { checkout: snapshot.checkout, project: peer.project } }
          : {};
    const { revision, digest: sum } = snapshot;
    const { provider, model } = peer;
    const selection = {
      ...target,
      source: self(),
      destination,
      sendVersion,
      receiveVersion: peer.receiveVersion,
      threadId,
      revision,
      digest: sum,
      provider,
      model,
    };

    return {
      status: "ready" as const,
      snapshot,
      peer,
      selection,
      chosen,
      authorized,
      attachmentReview,
      canvasReview,
      researchReview,
      target,
    };
  }

  checkpointDestination() {
    return this.#options.targets().find((t) => this.#options.canCheckpoint?.(t.memberId, "send"))
      ?.memberId;
  }

  async checkpointFingerprint(threadId: string) {
    if (
      this.#held(threadId) ||
      this.#pendingWork(threadId) ||
      this.#options.activity?.(threadId).blocking
    )
      return;
    return this.#sourceFingerprint(threadId, ROUTINE_HOST_SCOPE_ID);
  }

  async #sourceFingerprint(threadId: string, windowId: WindowId) {
    const { persistence } = this.#options;
    const source = this.#source(threadId);
    if (!source?.workspace) return;
    const { thread, workspace } = source;
    const state = await workspace.checkpointFingerprint(thread, windowId);
    if (
      !state ||
      state.version !== thread.version ||
      state.projectId !== thread.projectId ||
      !this.#sameSource(thread)
    )
      return;
    // Plans and Canvas histories advance independently of the thread. Read
    // their current heads after the asynchronous checkout inspection.
    const canvases = persistence.canvasProjection
      .byThread({ threadId, mode: threadRoute(thread), projectId: state.projectId })
      .map(({ canvasId, currentVersion }) => [canvasId, currentVersion.versionId]);
    return JSON.stringify([
      state,
      this.#turnHead(threadId, hasThreadCheckout(thread)),
      latestJournalPlan(persistence.journal, threadId)?.version,
      canvases,
    ]);
  }

  #turnHead(threadId: string, hasCheckout: boolean) {
    return this.#options.persistence.journal.aggregateTypeThreadHead({
      aggregateType: hasCheckout ? THREAD_PROTOCOL.checkoutOperation : THREAD_PROTOCOL.folderTurn,
      threadId,
    });
  }

  #threadHead(move: Omit<PersonalMove, "moveId">) {
    return this.#options.persistence.journal.latestAggregateEvent({
      aggregateType: move[THREAD_ROUTE.checkout] ? "thread.checkout" : "thread.folder",
      aggregateId: move.threadId,
    });
  }
  #held(threadId: string) {
    const head = this.#out(threadId);
    return !!head && head.record.phase !== "cancelled";
  }
  // Bind the report to this thread's local journal head and the complete
  // inventory. Neither the unselected names nor a source hold need to travel.
  #checkpointId(
    move: Omit<PersonalMove, "moveId">,
    inventory: string | undefined,
    planVersion: number | undefined,
  ) {
    const event = this.#threadHead(move);
    if (!event) throw Error("Missing checkpoint thread.");
    return deterministicUuid(
      JSON.stringify([
        "move-checkpoint",
        event.eventId,
        reviewOf(move),
        move.noteDigest,
        move.checkpoint?.takenAt,
        move.checkpoint?.newFiles,
        inventory,
        // Plan edits have their own journal stream and do not advance the thread.
        ...(planVersion ? [planVersion] : []),
      ]),
    );
  }

  async sendCheckpoint(
    threadId: string,
    destination: string,
    previous: string | undefined,
    current: () => boolean,
  ) {
    const { checkoutMoves, canCheckpoint, persistence, send } = this.#options;
    const source = this.#source(threadId);
    if (!source?.workspace) return "skip" as const;
    const { thread, workspace } = source;
    const allowed = () =>
      current() &&
      !!canCheckpoint?.(destination, "send") &&
      !this.#held(threadId) &&
      this.#sameSource(thread);
    if (!allowed()) return "skip" as const;
    const scope = ROUTINE_HOST_SCOPE_ID;
    await workspace.authorized(threadId, scope);
    const turns = this.#turnHead(threadId, hasThreadCheckout(thread));
    const ready = await this.#ready(
      { kind: "preview", threadId, destination },
      scope,
      allowed,
      true,
    );
    if (ready.status === "failed") return;
    if (ready.status !== "ready") return "skip" as const;
    const { peer, snapshot, authorized } = ready;
    if (!peer.canReceiveCheckpoint || !peer.canReceiveNote || peer.phoneRequired)
      return "skip" as const;
    const { conversation, revision, newFiles } = snapshot;
    // A turn or rewind is journaled separately from the thread. Count only
    // this thread's events so the order survives restart without exposing
    // unrelated activity on the source.
    const selection = { ...ready.selection, revision: revision + turns.eventCount };
    const inventory = newFiles?.resume.inventory;
    const plan = latestJournalPlan(persistence.journal, threadId);
    const sum = digest(JSON.stringify([reviewOf(selection), inventory, plan?.version]));
    if (sum === previous) return { digest: sum };
    const schedules = this.#sourceSchedules(threadId)?.counts;
    const count = newFiles
      ? newFiles.review.untracked.length + (newFiles.review.excludedUntracked ?? 0)
      : 0;
    const note = buildMoveNote({
      conversation,
      sourceName: this.#options.localName?.() ?? "the source computer",
      hasCheckout: hasThreadCheckout(thread),
      deliveryTarget: snapshot.deliveryTarget,
      plan,
      testVerdict: snapshot.checkout
        ? await checkoutMoves?.testVerdict(threadId, scope)
        : undefined,
      newFiles: count,
      schedules: schedules ? schedules.routines + schedules.followUps : 0,
      projectTerminals: this.#options.activity?.(threadId).projectTerminalCount ?? 0,
    });
    await workspace.authorized(threadId, scope);
    const idle = () =>
      authorized() &&
      this.#stillIdle(threadId, revision) &&
      this.#turnHead(threadId, hasThreadCheckout(thread)).lastSequence === turns.lastSequence;
    if (!note || !idle()) return "skip" as const;
    const outgoing = {
      ...selection,
      noteDigest: digest(note),
      checkpoint: {
        takenAt: decodeUtcTimestamp(new Date().toISOString()),
        ...(count ? { newFiles: count } : {}),
      },
    };
    const move = { ...outgoing, moveId: this.#checkpointId(outgoing, inventory, plan?.version) };
    const reply = await sendMovePreparation(move, snapshot, idle, send, note);
    if (
      reply?.status === "prepared" &&
      reply.moveId === move.moveId &&
      reply.digest === move.digest &&
      authorized()
    )
      return { digest: sum };
  }

  async #snapshotForRelease(
    move: PersonalMove,
    windowId: WindowId | undefined,
    selection: NewFileSelection | undefined,
  ) {
    const { threadId } = move;
    // A planned move already holds its source. Check stability under the
    // caller's own authority without applying the scheduler's hold filter.
    const { [THREAD_ROUTE.checkout]: checkoutTarget, [THREAD_ROUTE.folder]: folderTarget } = move;
    const projectMove = checkoutTarget || folderTarget;
    const before = projectMove && windowId && (await this.#sourceFingerprint(threadId, windowId));
    if (projectMove && !before) return;
    const snapshot = await this.#snapshot(
      threadId,
      windowId,
      selection,
      checkoutTarget?.checkout.commits?.base,
    );
    if ("error" in snapshot) return;
    if (
      folderTarget?.source.scratch &&
      !(await this.#options.folderMoves?.scratchUnchanged(
        threadId,
        folderTarget.source,
        snapshot.conversation,
      ))
    )
      return;
    if (projectMove && windowId && (await this.#sourceFingerprint(threadId, windowId)) !== before)
      return;
    return snapshot;
  }

  async #settleCheckpoint(sender: string, move: PersonalMove): Promise<PersonalMoveReply> {
    const { threadId } = move;
    const { [THREAD_ROUTE.checkout]: checkoutTarget, [THREAD_ROUTE.folder]: folderTarget } = move;
    const { canCheckpoint, permissionVersion, self } = this.#options;
    const current = () =>
      move.source === self() && move.destination === sender && canCheckpoint?.(sender, "send");
    if (
      !move.checkpoint ||
      !current() ||
      move[MOVE_FIELD.continueCheckout] ||
      Boolean(checkoutTarget) === Boolean(folderTarget)
    )
      return denied;
    const source = this.#source(threadId);
    if (!source?.workspace || !moveMatchesThread(move, source.thread)) return denied;
    const head = this.#out(threadId);
    if (head?.record.move.moveId === move.moveId && head.record.checkpointOutcome)
      return { status: "checkpoint-settled", outcome: head.record.checkpointOutcome };
    // Never replace a planned move or resurrect an older checkpoint.
    if (head && (head.record.phase !== "cancelled" || supersedesCheckpoint(head.record.move, move)))
      return { status: "checkpoint-settled", outcome: "both-continue" };
    // A renewed grant admits the report but cannot lock the original.
    // Keep the fork warning in the journal before acknowledging either case.
    const grant = permissionVersion(sender);
    const threadVersion = this.#threadHead(move)?.aggregateVersion;
    const snapshot =
      grant === move.sendVersion && threadVersion && this.#stillIdle(threadId, threadVersion)
        ? await this.#snapshotForRelease(move, ROUTINE_HOST_SCOPE_ID, {
            paths: [],
            checkpoint: true,
          }).catch(() => undefined)
        : undefined;
    if (
      !current() ||
      !this.#sameSource(source.thread) ||
      permissionVersion(sender) !== grant ||
      this.#out(threadId)?.version !== head?.version
    )
      return denied;
    const same =
      snapshot &&
      snapshot.digest === move.digest &&
      // Earlier checkpoints used the thread version alone. Their digest
      // and source journal event still have to match.
      (snapshot.revision === move.revision ||
        snapshot.revision + this.#turnHead(threadId, !!checkoutTarget).eventCount ===
          move.revision) &&
      sameCheckout(snapshot.checkout, checkoutTarget?.checkout) &&
      sameFolderSource(snapshot.folder, folderTarget?.source) &&
      this.#checkpointId(
        move,
        snapshot.newFiles?.resume.inventory,
        latestJournalPlan(this.#options.persistence.journal, threadId)?.version,
      ) === move.moveId &&
      this.#stillIdle(threadId, snapshot.revision);
    const outcome = same ? "source-read-only" : "both-continue";
    this.#durable(() =>
      this.#record(
        true,
        head,
        {
          phase: same ? "complete" : "cancelled",
          move,
          checkpointOutcome: outcome,
          destinationThreadId: checkpointThread(move),
        },
        remoteActor,
      ),
    );
    return { status: "checkpoint-settled", outcome };
  }

  #canKeep(move: PersonalMove) {
    const { source } = move;
    return (
      move.destination === this.#options.self() &&
      this.#options.canCheckpoint?.(source, "receive") === true &&
      !this.#options.phones?.required(source) &&
      this.#options.permissionVersion(source) === move.receiveVersion
    );
  }

  // Read the latest journal heads only. Staging is bounded independently
  // for each sender and never includes a runnable destination thread.
  #checkpointHeads(reports = false) {
    const { connection, journal } = this.#options.persistence;
    const rows = connection
      .prepare(`
      SELECT aggregate_id FROM event_journal e WHERE stream=?
        AND NOT EXISTS (SELECT 1 FROM event_journal later WHERE
          later.stream=e.stream AND later.aggregate_id=e.aggregate_id
          AND later.aggregate_version>e.aggregate_version)
        AND json_type(payload_json,'$.move.checkpoint')='object'
        AND json_extract(payload_json,'$.checkpointOutcome') IS NULL
        AND json_extract(payload_json,'$.phase') IN (?,?)
      ORDER BY json_extract(payload_json,'$.move.checkpoint.takenAt') DESC, global_sequence DESC
    `)
      .all(
        INCOMING_MOVE,
        reports ? "active" : "kept",
        reports ? "active" : "prepared",
      ) as readonly { readonly aggregate_id: string }[];
    return rows.flatMap((row) => moveHead(journal, INCOMING_MOVE, row.aggregate_id) ?? []);
  }

  #dropCheckpoint(head: Head) {
    const { contentId, noteContentId, destinationThreadId, move } = head.record;
    this.#options.persistence.connection
      .prepare("DELETE FROM chat_content_store WHERE thread_id=? AND content_id IN (?,?)")
      .run(destinationThreadId, contentId, noteContentId ?? null);
    this.#record(false, head, { phase: "cancelled", move }, remoteActor);
  }

  // A planned move or a settled read-only source supersedes even a retry
  // that arrived while the continuation report was pending.
  #retireCheckpoints(move: PersonalMove) {
    for (const kept of this.#checkpointHeads()) {
      const earlier = kept.record.move;
      if (earlier.source === move.source && earlier.threadId === move.threadId)
        this.#dropCheckpoint(kept);
    }
  }

  #validCheckpoint(record: PersonalMoveRecord) {
    return (
      !!record.move.checkpoint &&
      !!record.keptUntil &&
      Date.parse(record.keptUntil) > Date.now() &&
      this.#canKeep(record.move)
    );
  }

  sweepCheckpoints() {
    const expired = this.#checkpointHeads().filter((head) => !this.#validCheckpoint(head.record));
    if (expired.length)
      this.#durable(() => {
        for (const head of expired) this.#dropCheckpoint(head);
      });
  }

  #keepCheckpoint(move: PersonalMove) {
    const checkpoint = move.checkpoint;
    if (!checkpoint || !this.#canKeep(move)) throw Error("Checkpoint grant changed.");
    const taken = Date.parse(checkpoint.takenAt);
    if (taken > Date.now() + 120_000 || taken + MOVE_CHECKPOINT_AGE <= Date.now())
      throw Error("Invalid checkpoint time.");
    // A checkpoint may still be in flight when a planned move commits.
    // The original can no longer produce a valid checkpoint after that transfer.
    const transferred = this.#options.persistence.connection
      .prepare(`
        SELECT 1 FROM event_journal WHERE stream=?
          AND json_extract(payload_json,'$.phase')='active'
          AND json_extract(payload_json,'$.move.source')=?
          AND json_extract(payload_json,'$.move.threadId')=?
          AND (json_type(payload_json,'$.move.checkpoint') IS NULL
            OR json_extract(payload_json,'$.checkpointOutcome')='source-read-only'
            OR (json_extract(payload_json,'$.move.revision'),
                json_extract(payload_json,'$.move.checkpoint.takenAt')) >= (?,?))
        LIMIT 1
      `)
      .get(INCOMING_MOVE, move.source, move.threadId, move.revision, checkpoint.takenAt);
    if (transferred) throw Error("Checkpoint already superseded.");
    const heads = this.#checkpointHeads().filter((row) => row.record.move.source === move.source);
    let newer = 0;
    for (const head of heads) {
      const previous = head.record.move;
      if (!this.#validCheckpoint(head.record)) this.#dropCheckpoint(head);
      else if (previous.threadId === move.threadId) {
        if (supersedesCheckpoint(previous, move)) throw Error("Older checkpoint.");
        this.#dropCheckpoint(head);
      } else if (++newer >= 32) {
        if (previous.checkpoint && previous.checkpoint.takenAt > checkpoint.takenAt)
          throw Error("Older checkpoint.");
        this.#dropCheckpoint(head);
      }
    }
    return decodeUtcTimestamp(
      new Date(Math.min(taken, Date.now()) + MOVE_CHECKPOINT_AGE).toISOString(),
    );
  }

  readonly #probes = new Map<
    string,
    { readonly expires: number; readonly version: number; readonly awake: Promise<boolean> }
  >();
  #awake(move: PersonalMove, fresh = false) {
    const { source, receiveVersion } = move;
    const cached = this.#probes.get(source);
    if (!fresh && cached && cached.version === receiveVersion && cached.expires > Date.now())
      return cached.awake;
    const send = this.#options.sendCheckpointRequest;
    if (!send || !this.#canKeep(move)) return true;
    const awake = send(source, { kind: "checkpoint-probe" }, 10_000).then(
      (reply) => reply !== undefined,
      () => true,
    );
    this.#probes.set(source, { expires: Date.now() + 60_000, version: receiveVersion, awake });
    return awake;
  }

  readonly #reporting = new Set<string>();
  async reportCheckpoints() {
    const { sendCheckpointRequest, canCheckpoint, persistence } = this.#options;
    if (!sendCheckpointRequest) return;
    for (const head of this.#checkpointHeads(true)) {
      const { move } = head.record;
      if (this.#reporting.has(move.moveId) || !canCheckpoint?.(move.source, "receive")) continue;
      this.#reporting.add(move.moveId);
      try {
        const result = await sendCheckpointRequest(
          move.source,
          { kind: "checkpoint-continued", move },
          30_000,
        );
        if (
          result?.status === "checkpoint-settled" &&
          canCheckpoint(move.source, "receive") &&
          moveHead(persistence.journal, INCOMING_MOVE, move.moveId)?.version === head.version
        )
          this.#durable(() => {
            if (result.outcome === "source-read-only") this.#retireCheckpoints(move);
            this.#record(
              false,
              head,
              { ...head.record, checkpointOutcome: result.outcome },
              remoteActor,
            );
          });
      } finally {
        this.#reporting.delete(move.moveId);
      }
    }
  }

  readonly #continuing = new Set<string>();
  async #checkpointHome(
    command: Extract<PersonalMoveCommand, { kind: "list-checkpoints" | "continue-checkpoint" }>,
    actor: EventActor,
    current: () => boolean,
    windowId: WindowId,
  ): Promise<PersonalMoveResult> {
    this.sweepCheckpoints();
    const {
      sourceName,
      persistence: { journal, connection },
      checkoutMoves,
      folderMoves,
      admitsCheckpoint,
    } = this.#options;
    const unavailable = refuse(
      "Check the checkpoint, permissions and destination Project, then try again.",
    );
    const allowed = (record: PersonalMoveRecord) =>
      current() &&
      this.#validCheckpoint(record) &&
      admitsCheckpoint?.(windowId, record.move) === true;
    if (command.kind === "list-checkpoints") {
      const heads = this.#checkpointHeads().filter(({ record }) => allowed(record));
      const offline = new Set<string>();
      const sources = new Map(heads.map(({ record }) => [record.move.source, record.move]));
      await Promise.all(
        [...sources.values()].map(async (move) => {
          if (!(await this.#awake(move))) offline.add(move.source);
        }),
      );
      const items = [];
      const readTitle = connection.prepare(
        "SELECT json_extract(body_text,'$.title') AS title FROM chat_content_store WHERE thread_id=? AND content_id=?",
      );
      for (const { record, version } of heads) {
        const { move } = record;
        const from = sourceName?.(move.source);
        if (
          !from ||
          !move.checkpoint ||
          !offline.has(move.source) ||
          !allowed(record) ||
          moveHead(journal, INCOMING_MOVE, move.moveId)?.version !== version
        )
          continue;
        const row = readTitle.get(record.destinationThreadId, record.contentId);
        if (row && typeof row === "object" && "title" in row && typeof row.title === "string")
          items.push({
            from,
            moveId: move.moveId,
            mode: move[THREAD_ROUTE.checkout] ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder,
            title: row.title,
            takenAt: move.checkpoint.takenAt,
          });
      }
      return current() ? { status: "checkpoints", items } : unavailable;
    }
    const { moveId } = command;
    const head = moveHead(journal, INCOMING_MOVE, moveId);
    if (!head || this.#continuing.has(moveId)) return unavailable;
    const { move, destinationThreadId } = head.record;
    if (
      !destinationThreadId ||
      !move.checkpoint ||
      !current() ||
      !admitsCheckpoint?.(windowId, move)
    )
      return unavailable;
    const { [THREAD_ROUTE.checkout]: checkoutTarget, [THREAD_ROUTE.folder]: folderTarget } = move;
    const projectId = checkoutTarget?.project.projectId ?? folderTarget?.project.projectId;
    if (!projectId) return unavailable;
    const started = {
      status: "checkpoint-started",
      projectId,
      threadId: destinationThreadId,
      mode: checkoutTarget ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder,
    } as const;
    if (head.record.phase === "active") return started;
    if (!allowed(head.record) || (head.record.phase !== "kept" && head.record.phase !== "prepared"))
      return unavailable;
    this.#continuing.add(moveId);
    try {
      const ready = () =>
        allowed(head.record) &&
        (checkoutTarget
          ? checkoutMoves?.current(move)
          : folderMoves?.current(move, destinationThreadId)) === true;
      const from = sourceName?.(move.source);
      if (!from || !ready()) return unavailable;
      if (await this.#awake(move, true))
        return refuse(from + " is awake. Move the thread from there.");
      if (!(await moveSpaceAvailable(this.#options.persistence.dataDirectory, journalEstimate(0))))
        return refuse(movePreflightMessage("storage", true));
      if (!ready() || moveHead(journal, INCOMING_MOVE, moveId)?.version !== head.version)
        return unavailable;
      if (checkoutTarget) {
        const target = await checkoutMoves?.target(
          checkoutTarget.checkout,
          0,
          checkoutTarget.project,
        );
        if (target && "reason" in target && target.reason) {
          const rule = "rule" in target ? target.rule : undefined;
          return refuse(movePreflightMessage(target.reason, true, undefined, rule));
        }
        if (!target || !("project" in target) || !target.project) return unavailable;
      } else if (folderTarget) {
        const target = await folderMoves?.target(folderTarget.source, folderTarget.project);
        if (!target || !(MOVE_FIELD.folderProject in target) || !target[MOVE_FIELD.folderProject])
          return unavailable;
      } else return unavailable;
      if (!ready() || moveHead(journal, INCOMING_MOVE, moveId)?.version !== head.version)
        return unavailable;
      if (head.record.phase === "kept")
        this.#durable(() =>
          this.#record(false, head, { ...head.record, phase: "prepared" }, actor),
        );
      const prepared = moveHead(journal, INCOMING_MOVE, moveId);
      if (!prepared || (await this.#activate(prepared, ready)).status !== "active")
        return unavailable;
      void this.reportCheckpoints().catch(() => undefined);
      return current() ? started : unavailable;
    } finally {
      this.#continuing.delete(moveId);
    }
  }

  /**
   * Runs one move command for this host's own person: at a window here, or on
   * a device they paired directly at Full (maintainer request, 2026-12-26). The
   * journal names the device, never a window.
   */
  async command(
    command: PersonalMoveCommand,
    actor: EventActor,
    admitted: () => boolean,
    windowId?: WindowId,
  ): Promise<PersonalMoveResult> {
    const unavailable = refuse(
      "Check the connection, move permissions and the other computer’s provider, then try again.",
    );
    if (actor.kind === "local-user")
      return this.#command(command, actor, admitted, windowId, unavailable);
    const { personDevice } = this.#options;
    if (
      actor.kind !== "remote-device" ||
      !personDevice ||
      !isDeviceMoveCommand(command) ||
      String(windowId) !== String(actor.deviceId)
    )
      return unavailable;
    const current = () => admitted() && personDevice(String(actor.deviceId));
    return this.#command(command, actor, current, windowId, unavailable);
  }

  async #command(
    command: PersonalMoveCommand,
    actor: EventActor,
    current: () => boolean,
    windowId: WindowId | undefined,
    unavailable: PersonalMoveResult,
  ): Promise<PersonalMoveResult> {
    const { self, send } = this.#options;
    if (!current()) return unavailable;
    const continuation =
      command.kind === "confirm" ? requestedMoveContinuation(command) : undefined;
    if (continuation === "conflict") return unavailable;
    if (command.kind === "list-checkpoints" || command.kind === "continue-checkpoint")
      return windowId
        ? this.#checkpointHome(command, actor, current, windowId).catch(() => unavailable)
        : unavailable;
    if (command.kind === "list-handovers" || command.kind === "continue-handover") {
      const { checkoutMoves, permitted, sourceName } = this.#options;
      if (!windowId || !checkoutMoves || !sourceName) return unavailable;
      return checkoutMoves.handovers
        .home(
          command,
          actor,
          self(),
          ({ source, receiveVersion }) =>
            permitted(source, "receive") &&
            this.#options.permissionVersion(source) === receiveVersion &&
            !this.#options.phones?.required(source)
              ? sourceName(source)
              : undefined,
          current,
        )
        .catch(() => unavailable);
    }
    const { threadId } = command;
    let admitted = false;
    try {
      const source = this.#source(threadId);
      if (!source) return unavailable;
      const { thread, workspace } = source;
      const sourceCurrent = () => current() && this.#sameSource(thread);
      if (workspace) {
        if (!windowId) return unavailable;
        await workspace.authorized(threadId, windowId);
        if (!sourceCurrent()) return unavailable;
      } else {
        this.#options.textThreads.read(thread.id);
      }
      if (command.kind === "read-attachment") {
        const file = workspace?.history.read(threadId)?.attachments?.[command.index];
        return file && current() ? { status: "attachment", file } : unavailable;
      }
      admitted = true;
      let head = this.#out(threadId);
      if (head && !moveMatchesThread(head.record.move, thread)) return unavailable;
      if (command.kind === "inspect" || head?.record.phase === "complete") {
        const status = this.#status(head);
        const receipt = status.status === "available" ? this.#previousMove(threadId) : undefined;
        const previous = receipt?.move.source;
        const watchCheckpoint =
          status.status === "available" &&
          ((receipt?.move.checkpoint && !receipt.checkpointOutcome) ||
            (workspace && this.checkpointDestination()))
            ? { watchCheckpoint: true as const }
            : {};
        const fork =
          receipt?.checkpointOutcome === "both-continue" && previous
            ? { alsoContinuesOn: this.#options.sourceName?.(previous) ?? "the other computer" }
            : {};
        const origin =
          previous &&
          status.status === "available" &&
          status.computers.some((c) => c.memberId === previous)
            ? { previousComputer: previous }
            : {};
        const history = workspace?.history.entries(threadId);
        const note = workspace?.history.note(threadId);
        return (status.status === "available" ||
          status.status === "pending" ||
          status.status === "complete") &&
          history
          ? {
              ...watchCheckpoint,
              ...fork,
              ...status,
              ...origin,
              history,
              ...(note ? { note } : {}),
            }
          : { ...watchCheckpoint, ...fork, ...status, ...origin };
      }
      if (command.kind === "preview-handover" || command.kind === "publish-handover") {
        const { checkoutMoves, permissionVersion } = this.#options;
        const { destination } = command;
        if (
          !windowId ||
          !checkoutMoves ||
          workspace !== checkoutMoves ||
          !this.#canSend(destination) ||
          (head && head.record.phase !== "cancelled")
        )
          return unavailable;
        const version = permissionVersion(destination);
        return await checkoutMoves.handovers.publish(
          command,
          windowId,
          version,
          (revision) =>
            sourceCurrent() &&
            this.#canSend(destination) &&
            permissionVersion(destination) === version &&
            this.#stillIdle(threadId, revision),
          (notice) => send(destination, notice),
        );
      }
      if (command.kind === "preview" || command.kind === "confirm") {
        if (head && head.record.phase !== "cancelled") return this.#status(head);
        const { destination } = command;
        const ready = await this.#ready(command, windowId, sourceCurrent);
        if (ready.status !== "ready") return ready.status === "failed" ? unavailable : ready;
        const {
          snapshot,
          peer,
          selection,
          chosen,
          authorized,
          attachmentReview,
          canvasReview,
          researchReview,
          target,
        } = ready;
        const { newFiles, revision, digest: sum, conversation, bytes } = snapshot;
        const { provider, model } = peer;
        const pathSelection = { paths: command.selectedUntracked ?? [] };
        const schedules = this.#sourceSchedules(threadId);
        const terminal = this.#options.activity?.(threadId).projectTerminal === true;
        const localActivity = terminal ? { sourceProjectTerminal: true as const } : {};
        const review =
          newFiles || schedules || terminal
            ? digest(
                JSON.stringify([
                  reviewOf(selection),
                  newFiles?.resume,
                  schedules?.digest,
                  ...(terminal ? ["project-terminal"] : []),
                ]),
              )
            : reviewOf(selection);
        const canStartCheckout =
          !attachmentReview.length &&
          snapshot.checkout &&
          peer.project?.versions &&
          peer[MOVE_FIELD.canStartCheckout];
        const tracked = conversation.files?.filter((file) => !file.untracked);
        let phoneRequestId: string | undefined;
        if (peer.phoneRequired) {
          const ask = command.kind === "preview";
          const requested = ask ? command.askPhone : command.review;
          if (requested !== undefined) {
            if (requested !== review || !this.#stillIdle(threadId, revision))
              return refuse("The selection changed. Review the move again.");
            phoneRequestId = ask ? randomUUID() : command.phoneRequestId;
            if (!phoneRequestId)
              return refuse("Ask for confirmation on the destination’s paired phone.");
            const reply = await send(destination, {
              kind: "phone",
              move: { ...selection, moveId: phoneRequestId },
              title: conversation.title,
              review,
              ask,
            });
            if (!authorized() || !this.#stillIdle(threadId, revision)) return unavailable;
            if (reply?.status !== "phone" || reply.decision === "expired")
              return refuse(
                "Phone confirmation expired or the computer disconnected. Review the move again.",
              );
            if (reply.decision === "denied")
              return refuse(
                "Phone confirmation was declined or the selected phone is unavailable. Nothing moved.",
              );
            if (reply.decision === "approved" && !ask) phoneRequestId = undefined;
          }
        } else if (command.kind === "preview" ? command.askPhone : command.phoneRequestId)
          return unavailable;
        const notes = !!(peer.canReceiveNote && workspace && windowId);
        const { bundle } = snapshot;
        const { persistence, threadHandOffProvider } = this.#options;
        const offerKey = windowId + ":" + threadId;
        const maySummarize =
          notes &&
          workspace &&
          threadHandOffProvider &&
          bundle &&
          conversation.turns.length > 0 &&
          (command.kind === "preview" || command.summarize || phoneRequestId) &&
          (await workspace.allowsSummary(threadId).catch(() => false));
        if (maySummarize && command.kind === "confirm" && windowId && workspace)
          await workspace.authorized(threadId, windowId);
        if (
          !authorized() ||
          this.#out(threadId)?.version !== head?.version ||
          this.#preparing.has(threadId)
        )
          return unavailable;
        const instance =
          maySummarize && bundle
            ? persistence.readProviderInstance(bundle.provenance.providerInstanceId)
            : undefined;
        const offer =
          instance?.enabled && bundle && threadHandOffProvider?.readiness(instance.id) === "ready"
            ? {
                key: JSON.stringify([
                  review,
                  instance.id,
                  instance.version,
                  bundle.provenance.modelId,
                ]),
                summaryProvider: instance.displayName,
                summaryModel: bundle.provenance.modelId,
              }
            : undefined;
        if (command.kind === "preview" || phoneRequestId) {
          this.#summaryOffers.delete(offerKey);
          if (offer) {
            this.#summaryOffers.set(offerKey, offer.key);
            if (this.#summaryOffers.size > 256) {
              const oldest = this.#summaryOffers.keys().next().value;
              if (oldest) this.#summaryOffers.delete(oldest);
            }
          }
          return {
            ...(workspace ? { canSummarize: !!offer } : {}),
            ...(offer
              ? { summaryProvider: offer.summaryProvider, summaryModel: offer.summaryModel }
              : {}),
            ...(peer.phoneRequired ? { phoneRequired: true as const } : {}),
            ...(phoneRequestId ? { phoneRequestId } : {}),
            status: "preview",
            ...(canvasReview ? { canvasReview } : {}),
            ...(researchReview ? { researchReview } : {}),
            ...(snapshot.folder?.scratch && conversation.files
              ? {
                  scratchDocuments: conversation.files.map((file) => ({
                    path: file.path,
                    bytes: Buffer.byteLength(file.unstaged ?? ""),
                  })),
                }
              : {}),
            ...(canStartCheckout ? { [MOVE_FIELD.canStartCheckout]: canStartCheckout } : {}),
            ...chosen,
            ...target,
            destination,
            name: this.#name(destination),
            providerName: peer.providerName,
            review,
            provider,
            model,
            turns: conversation.turns.length,
            ...(attachmentReview.length ? { attachmentReview } : {}),
            ...(conversation.commits
              ? {
                  commitReview: conversation.commits.map(({ raw, files }) => ({
                    subject:
                      raw
                        .slice(raw.indexOf("\n\n") + 2)
                        .split("\n", 1)[0]
                        ?.trim()
                        .slice(0, 512) || "Untitled commit",
                    paths: files.map((file) => file.path),
                  })),
                }
              : {}),
            ...newFiles?.review,
            ...localActivity,
            ...(schedules ? { sourceSchedules: schedules.counts } : {}),
            estimatedDestinationBytes: snapshot.estimatedDestinationBytes,
            ...(tracked?.length
              ? {
                  workingChanges: tracked.map((file) => ({
                    path: file.path,
                    staged: file.staged !== undefined,
                    unstaged: file.unstaged !== undefined,
                    deleted: file.staged === null || file.unstaged === null,
                  })),
                }
              : {}),
            bytes,
          };
        }
        if (continuation === THREAD_ROUTE.checkout && !canStartCheckout) return unavailable;
        if (
          continuation === THREAD_ROUTE.text &&
          (snapshot.checkout || snapshot.folder || attachmentReview.length)
        )
          return unavailable;
        if (
          continuation === THREAD_ROUTE.folder &&
          (!snapshot.folder || snapshot.checkout || attachmentReview.length)
        )
          return unavailable;
        if (review !== command.review || !this.#stillIdle(threadId, revision))
          return refuse("The conversation or destination changed. Review the move again.");
        const sourceName = notes ? (this.#options.localName?.() ?? "the source computer") : "";
        // Keep the per-thread reservation through the final asynchronous
        // checks, until the durable move head protects against another charge.
        this.#preparing.add(threadId);
        try {
          let summary: MoveSummary | undefined;
          if (command.summarize) {
            const shown = this.#summaryOffers.get(offerKey);
            if (
              !notes ||
              !shown ||
              !bundle ||
              !windowId ||
              !workspace ||
              !threadHandOffProvider ||
              (offer && shown !== offer.key)
            )
              return refuse(
                "Review the source provider and model again before asking for a summary.",
              );
            this.#summaryOffers.delete(offerKey);
            if (!offer) summary = { status: "unavailable" };
            else {
              summary = await summarizeMove(
                threadHandOffProvider,
                bundle,
                conversation.turns,
                sourceName,
                this.#options.summaryTimeoutMs,
              );
              if (!authorized()) return unavailable;
              const fresh = await this.#snapshot(
                threadId,
                windowId,
                pathSelection,
                snapshot.checkout?.commits?.base,
              );
              if (
                "error" in fresh ||
                fresh.digest !== sum ||
                fresh.revision !== revision ||
                !sameCheckout(fresh.checkout, snapshot.checkout) ||
                !sameFolderSource(fresh.folder, snapshot.folder) ||
                JSON.stringify(fresh.newFiles?.resume) !== JSON.stringify(newFiles?.resume)
              )
                return refuse(
                  "The thread changed while the agent was summarizing. Review the move again.",
                );
            }
          }
          let note: string | undefined;
          if (notes && windowId && workspace) {
            const testVerdict = snapshot.checkout
              ? await this.#options.checkoutMoves?.testVerdict(threadId, windowId)
              : undefined;
            await workspace.authorized(threadId, windowId);
            if (
              !authorized() ||
              this.#out(threadId)?.version !== head?.version ||
              !this.#stillIdle(threadId, revision) ||
              this.#sourceSchedules(threadId)?.digest !== schedules?.digest ||
              Boolean(this.#options.activity?.(threadId).projectTerminal) !== terminal
            )
              return unavailable;
            note = buildMoveNote({
              conversation,
              sourceName,
              hasCheckout: hasThreadCheckout(thread),
              deliveryTarget: snapshot.deliveryTarget,
              plan: latestJournalPlan(persistence.journal, threadId),
              testVerdict,
              summary: summary?.text,
              newFiles: newFiles
                ? newFiles.review.untracked.length -
                  newFiles.review.selectedUntracked.length +
                  (newFiles.review.excludedUntracked ?? 0)
                : 0,
              schedules: schedules ? schedules.counts.routines + schedules.counts.followUps : 0,
              projectTerminals: this.#options.activity?.(threadId).projectTerminalCount ?? 0,
            });
          }
          this.#summaryOffers.delete(offerKey);
          this.#durable(() => {
            const stored = note && storeMoveNote(persistence.connection, threadId, note);
            const move = {
              ...selection,
              moveId: command.phoneRequestId ?? randomUUID(),
              ...(stored ? { noteDigest: stored.digest } : {}),
              ...(continuation === THREAD_ROUTE.checkout
                ? { [MOVE_FIELD.continueCheckout]: true as const }
                : {}),
            };
            this.#record(
              true,
              head,
              {
                phase: "preparing",
                move,
                ...(stored
                  ? {
                      note: {
                        contentId: stored.contentId,
                        ...(summary ? { summary: summary.status } : {}),
                      },
                    }
                  : {}),
                ...(newFiles ? { newFiles: newFiles.resume } : {}),
                ...localActivity,
                ...(schedules ? { sourceScheduleDigest: schedules.digest } : {}),
              },
              actor,
            );
          });
        } finally {
          this.#preparing.delete(threadId);
        }
        this.#proposals.delete(threadId);
        head = this.#out(threadId);
      }
      if (!head || head.record.phase === "cancelled") return this.#status(head);
      const { move } = head.record;
      const { [THREAD_ROUTE.checkout]: checkoutTarget, [THREAD_ROUTE.folder]: folderTarget } = move;
      const { destination, moveId } = move;
      const allowed = () => sourceCurrent() && move.source === self() && this.#canSend(destination);
      if (!allowed()) return this.#status(head);
      // Persist cancellation intent before contacting the peer. A delayed
      // prepare response can no longer win its expected-version write.
      if (command.kind === "cancel" && head.record.phase === "preparing") {
        this.#durable(() => this.#record(true, head, { phase: "cancelling", move }, actor));
        head = this.#out(threadId);
      }
      if (head?.record.phase === "cancelling") {
        const reply = await send(destination, { kind: "cancel", move });
        if (reply?.status === "cancelled" && reply.moveId === moveId && allowed())
          this.#durable(() => {
            if (head?.record.note)
              this.#options.persistence.connection
                .prepare(
                  "DELETE FROM chat_content_store WHERE content_id=? AND thread_id=? AND content_role='move-note'",
                )
                .run(head.record.note.contentId, threadId);
            this.#record(true, head, { phase: "cancelled", move }, actor);
          });
        return this.#status(this.#out(threadId));
      }
      if (command.kind === "cancel") return this.#status(head);
      if (head?.record.phase === "preparing") {
        const unchanged = () =>
          allowed() && this.#options.permissionVersion(destination) === move.sendVersion;
        const before = await this.#snapshot(
          threadId,
          windowId,
          head.record.newFiles,
          checkoutTarget?.checkout.commits?.base,
        );
        if (
          "error" in before ||
          before.revision !== move.revision ||
          before.digest !== move.digest ||
          this.#terminalChanged(head.record) ||
          this.#sourceSchedules(threadId)?.digest !== head.record.sourceScheduleDigest ||
          !unchanged() ||
          !this.#stillIdle(threadId, move.revision) ||
          !sameFolderSource(before.folder, folderTarget?.source) ||
          !sameCheckout(before.checkout, checkoutTarget?.checkout)
        )
          return this.#status(head);
        const preparingVersion = head.version;
        const peer = await sendMovePreparation(
          move,
          before,
          () => unchanged() && this.#out(threadId)?.version === preparingVersion,
          send,
          readMoveNote(
            this.#options.persistence.connection,
            threadId,
            head.record.note?.contentId,
            move.noteDigest,
          ),
        );
        if (
          peer?.status !== "prepared" ||
          peer.moveId !== moveId ||
          peer.digest !== move.digest ||
          !unchanged()
        )
          return this.#status(this.#out(threadId));
        const after = await this.#snapshotForRelease(move, windowId, head.record.newFiles);
        if (
          !after ||
          after.revision !== move.revision ||
          after.digest !== move.digest ||
          this.#terminalChanged(head.record) ||
          this.#sourceSchedules(threadId)?.digest !== head.record.sourceScheduleDigest ||
          !unchanged() ||
          !this.#stillIdle(threadId, move.revision) ||
          !sameFolderSource(after.folder, folderTarget?.source) ||
          !sameCheckout(after.checkout, checkoutTarget?.checkout)
        )
          return this.#status(head);
        this.#durable(() =>
          this.#record(
            true,
            head,
            { phase: "released", move, destinationThreadId: peer.destinationThreadId },
            actor,
          ),
        );
        head = this.#out(threadId);
      }
      if (head?.record.phase === "released" && head.record.destinationThreadId && allowed()) {
        const { destinationThreadId } = head.record;
        const claimCheckoutStart =
          command.kind === "confirm" &&
          continuation === THREAD_ROUTE.checkout &&
          move[MOVE_FIELD.continueCheckout] &&
          this.#options.permissionVersion(destination) === move.sendVersion;
        const reply = await send(destination, {
          kind: "activate",
          move,
          destinationThreadId,
          ...(claimCheckoutStart ? { [MOVE_FIELD.claimCheckoutStart]: true as const } : {}),
        });
        if (
          reply?.status === "active" &&
          reply.moveId === moveId &&
          reply.digest === move.digest &&
          reply.destinationThreadId === destinationThreadId &&
          allowed()
        ) {
          this.#durable(() =>
            this.#record(true, head, { phase: "complete", move, destinationThreadId }, actor),
          );
          // The paired window or device submits a normal turn under its own authority.
          // No retry, duplicate confirmation or status read may send it again.
          if (
            command.kind === "confirm" &&
            this.#options.permissionVersion(destination) === move.sendVersion
          ) {
            const completed = {
              status: "complete" as const,
              destination,
              destinationThreadId,
              name: this.#name(destination),
            };
            const {
              [MOVE_FIELD.newCheckout]: newCheckout,
              [MOVE_FIELD.textVersion]: textVersion,
              [MOVE_FIELD.folderVersion]: folderVersion,
            } = reply;
            if (
              continuation === THREAD_ROUTE.checkout &&
              move[MOVE_FIELD.continueCheckout] &&
              checkoutTarget &&
              newCheckout
            )
              return {
                ...completed,
                [MOVE_FIELD.nextCheckout]: {
                  ...newCheckout,
                  submissionId: moveId,
                },
              };
            if (
              continuation === THREAD_ROUTE.text &&
              !folderTarget &&
              !checkoutTarget &&
              textVersion
            )
              return {
                ...completed,
                [MOVE_FIELD.nextText]: {
                  expectedVersion: textVersion,
                  submissionId: moveId,
                },
              };
            if (continuation === THREAD_ROUTE.folder && folderTarget && folderVersion)
              return {
                ...completed,
                [MOVE_FIELD.nextFolder]: {
                  expectedVersion: folderVersion,
                  submissionId: moveId,
                },
              };
          }
        }
      }
      return this.#status(this.#out(threadId));
    } catch {
      if (!admitted || !current()) return unavailable;
      const head = this.#out(threadId);
      return head && head.record.phase !== "cancelled" ? this.#status(head) : unavailable;
    }
  }

  async receive(sender: string, request: PersonalMoveRequest): Promise<PersonalMoveReply> {
    const {
      persistence: { connection, journal },
      textThreads,
      permitted,
      self,
    } = this.#options;
    try {
      if (sender === self()) return denied;
      if (request.kind === "checkpoint-probe" || request.kind === "checkpoint-continued") {
        if (!this.#options.canCheckpoint?.(sender, "send")) return denied;
        return request.kind === "checkpoint-probe"
          ? { status: "awake" }
          : await this.#settleCheckpoint(sender, request.move);
      }
      if (!permitted(sender, "receive")) return denied;
      const { checkoutMoves, folderMoves, phones } = this.#options;
      const phoneRequired = phones?.required(sender) === true;
      if (request.kind === "handover") {
        if (!checkoutMoves || phoneRequired) return denied;
        return this.#durable(() =>
          checkoutMoves.handovers.receive(
            request,
            sender,
            self(),
            this.#options.permissionVersion(sender),
            remoteActor,
          ),
        );
      }
      if (request.kind === "check") {
        const folderSource = request[THREAD_ROUTE.folder];
        const receiveVersion = this.#options.permissionVersion(sender);
        if (folderSource && request.checkout) return denied;
        if (
          request.withCheckpoint &&
          (phoneRequired ||
            !this.#options.canCheckpoint?.(sender, "receive") ||
            request.withUntracked ||
            !request.withNote ||
            (!folderSource && !request.checkout) ||
            folderSource?.scratch)
        )
          return denied;
        if (request.withCanvases && !this.#options.canvases) return denied;
        if (request.withResearch && (folderSource || request.checkout)) return denied;
        if (request.withImages && !request.withAttachments) return denied;
        if (request.findBase && (!request.checkout || request.checkout.commits)) return denied;
        if (request.withUntracked && !request.withFiles) return denied;
        if (request.withUntracked && !request.checkout) return denied;
        if (
          ((request.withFiles && !folderSource?.scratch) ||
            request[MOVE_FIELD.offerCheckoutStart]) &&
          !request.checkout
        )
          return denied;
        if (request.projectChoice && !folderSource && !request.checkout) return denied;
        const authorized = () =>
          permitted(sender, "receive") &&
          this.#options.permissionVersion(sender) === receiveVersion;
        const bytes = request.bytes ?? PERSONAL_MOVE_INLINE_BYTES;
        if (
          !(await moveSpaceAvailable(
            this.#options.persistence.dataDirectory,
            journalEstimate(bytes),
          ))
        )
          return authorized() ? { status: "refused", reason: "storage" } : denied;
        if (!authorized()) return denied;
        if (!folderSource && !request.checkout)
          return {
            status: "ready",
            ...(phoneRequired ? { phoneRequired: true as const } : {}),
            receiveVersion,
            ...textThreads.providerForMove(),
            ...(request.withResearch ? { canReceiveResearch: true as const } : {}),
            ...(request.withAttachments ? { canReceiveAttachments: true as const } : {}),
            ...(request.withCanvases ? { canReceiveCanvases: true as const } : {}),
            ...(request.withImages ? { canReceiveImages: true as const } : {}),
          };
        if (folderSource?.scratch && !request.projectChoice)
          return folderMoves ? { status: "scratch" } : denied;
        const target = folderSource
          ? await folderMoves?.target(
              folderSource,
              request.projectChoice,
              request.withFiles ? bytes : 0,
            )
          : request.checkout
            ? await checkoutMoves?.target(
                request.checkout,
                bytes,
                request.projectChoice,
                request.withFiles,
                request[MOVE_FIELD.offerCheckoutStart],
                request.findBase,
              )
            : undefined;
        if (!target || !authorized()) return denied;
        if ("projects" in target && target.projects)
          return request.projectChoice ? denied : { status: "projects", projects: target.projects };
        if ("reason" in target && target.reason)
          return {
            status: "refused",
            reason: target.reason,
            ...("rule" in target && target.rule ? { rule: target.rule } : {}),
          };
        if ("base" in target && target.base !== undefined)
          return { status: "base", base: target.base };
        return {
          status: "ready",
          ...(phoneRequired ? { phoneRequired: true as const } : {}),
          receiveVersion,
          ...target,
          ...(request.withCheckpoint ? { canReceiveCheckpoint: true as const } : {}),
          ...(request.withNote ? { canReceiveNote: true as const } : {}),
          ...(request.withAttachments ? { canReceiveAttachments: true as const } : {}),
          ...(request.withCanvases ? { canReceiveCanvases: true as const } : {}),
          ...(request.withImages ? { canReceiveImages: true as const } : {}),
          ...(folderSource?.scratch && request.withFiles
            ? { canReceiveDocuments: true as const }
            : {}),
          ...(request.withUntracked ? { canReceiveUntracked: true as const } : {}),
        };
      }
      const { move } = request;
      const { [THREAD_ROUTE.checkout]: checkoutTarget, [THREAD_ROUTE.folder]: folderTarget } = move;
      const { moveId } = move;
      if (
        move.source !== sender ||
        move.destination !== self() ||
        (folderTarget && checkoutTarget) ||
        (move.noteDigest && !folderTarget && !checkoutTarget) ||
        (move[MOVE_FIELD.continueCheckout] && !checkoutTarget?.project.versions)
      )
        return denied;
      const head = moveHead(journal, INCOMING_MOVE, moveId);
      const prior = head?.record;
      if (prior && JSON.stringify(prior.move.checkpoint) !== JSON.stringify(move.checkpoint))
        return denied;
      if (
        move.checkpoint &&
        ((request.kind !== "prepare" && request.kind !== "prepare-part") ||
          !this.#canKeep(move) ||
          phoneRequired ||
          move[MOVE_FIELD.continueCheckout] ||
          folderTarget?.source.scratch ||
          (!folderTarget && !checkoutTarget?.project.versions) ||
          (request.kind === "prepare" &&
            (request.conversation.files?.some((file) => file.untracked) ||
              request.conversation.commits?.some((commit) =>
                commit.files.some((file) => file.untracked),
              ))))
      )
        return denied;
      if (request.kind === "phone") {
        if (
          !phones ||
          !phoneRequired ||
          prior ||
          move.receiveVersion !== this.#options.permissionVersion(sender)
        )
          return denied;
        return { status: "phone", decision: phones.check(request, reviewOf(move)) };
      }
      if (
        prior &&
        (reviewOf(prior.move) !== reviewOf(move) ||
          prior.move[MOVE_FIELD.continueCheckout] !== move[MOVE_FIELD.continueCheckout] ||
          prior.move.noteDigest !== move.noteDigest)
      )
        return denied;
      const key =
        moveId +
        ":" +
        reviewOf(move) +
        (move[MOVE_FIELD.continueCheckout] ? ":continue" : "") +
        (move.noteDigest ?? "") +
        JSON.stringify(move.checkpoint ?? null);
      const discard = () => {
        if (prior?.contentId)
          connection
            .prepare("DELETE FROM chat_content_store WHERE content_id=? AND thread_id=?")
            .run(prior.contentId, prior.destinationThreadId);
      };
      if (request.kind === "cancel") {
        if (prior?.phase === "active") return denied;
        phones?.finish(move);
        this.#parts.discard(key);
        if (prior?.phase !== "cancelled")
          this.#durable(() => {
            discard();
            if (prior?.noteContentId)
              connection
                .prepare(
                  "DELETE FROM chat_content_store WHERE content_id=? AND thread_id=? AND content_role='move-note'",
                )
                .run(prior.noteContentId, prior.destinationThreadId);
            this.#record(false, head, { phase: "cancelled", move }, remoteActor);
          });
        return { status: "cancelled", moveId };
      }
      if (prior?.phase === "cancelled") return denied;
      const destinationThreadId =
        prior?.destinationThreadId ?? (move.checkpoint ? checkpointThread(move) : randomUUID());
      const receipt = { destinationThreadId, moveId, digest: move.digest };
      if (request.kind === "activate" && request.destinationThreadId !== destinationThreadId)
        return denied;
      if (prior?.phase === "active") return { status: "active", ...receipt };
      const approved = () =>
        move.checkpoint
          ? this.#canKeep(move)
          : !phoneRequired ||
            !!prior ||
            phones?.approved(
              move,
              reviewOf(move),
              request.kind === "prepare" ? request.conversation.title : undefined,
            ) === true;
      if (!approved()) return denied;
      if (request.kind === "prepare-part") {
        const current = () =>
          approved() &&
          permitted(sender, "receive") &&
          move.destination === self() &&
          this.#options.permissionVersion(sender) === move.receiveVersion &&
          moveHead(journal, INCOMING_MOVE, moveId)?.version === head?.version;
        if (
          request.offset === 0 &&
          !(await moveSpaceAvailable(
            this.#options.persistence.dataDirectory,
            journalEstimate(request.totalBytes),
          ))
        )
          return denied;
        const result = this.#parts.accept(key, request, current);
        if (result.status !== "assembled") return result;
        return this.receive(sender, {
          kind: "prepare",
          move,
          conversation: result.conversation,
          ...(result.note ? { note: result.note } : {}),
        });
      }
      const bytes =
        request.kind === "prepare" ? Buffer.byteLength(JSON.stringify(request.conversation)) : 0;
      if (
        bytes > PERSONAL_MOVE_CONTENT_BYTES ||
        !(await moveSpaceAvailable(this.#options.persistence.dataDirectory, journalEstimate(bytes)))
      )
        return permitted(sender, "receive") ? { status: "refused", reason: "storage" } : denied;
      if (folderTarget) {
        const target = await folderMoves?.target(
          folderTarget.source,
          folderTarget.project,
          request.kind === "prepare" && request.conversation.files ? bytes : 0,
          request.kind === "activate" && prior?.phase === "prepared",
        );
        if (target && "reason" in target && target.reason)
          return { status: "refused", reason: target.reason };
        if (!target || !(MOVE_FIELD.folderProject in target) || !target[MOVE_FIELD.folderProject])
          return denied;
      }
      if (checkoutTarget) {
        const target = await checkoutMoves?.target(
          checkoutTarget.checkout,
          bytes,
          checkoutTarget.project,
        );
        if (
          !target ||
          !("project" in target) ||
          target.project.projectId !== checkoutTarget.project.projectId ||
          target.project.bindingRevisionId !== checkoutTarget.project.bindingRevisionId
        )
          return denied;
      }
      const ready = () => {
        // Activation reconciles an already released source. A new preparation
        // still needs the exact permission that the person reviewed.
        if (
          request.kind === "prepare" &&
          (!approved() || this.#options.permissionVersion(sender) !== move.receiveVersion)
        )
          return false;
        if (folderTarget)
          return (
            permitted(sender, "receive") &&
            move.destination === self() &&
            folderMoves?.current(move, destinationThreadId) === true
          );
        if (checkoutTarget)
          return (
            permitted(sender, "receive") &&
            move.destination === self() &&
            checkoutMoves?.current(move) === true
          );
        const settings = textThreads.providerForMove();
        return (
          permitted(sender, "receive") &&
          move.destination === self() &&
          settings.provider === move.provider &&
          settings.model === move.model
        );
      };
      if (!ready()) return denied;
      if (request.kind === "prepare") {
        const body = JSON.stringify(request.conversation);
        if (digest(body) !== move.digest || !portable(request.conversation)) return denied;
        if (request.conversation.canvases) {
          if (!this.#options.canvases) return denied;
          bindMoveCanvases(request.conversation.canvases, move, destinationThreadId);
        }
        if (move[MOVE_FIELD.continueCheckout] && request.conversation.attachments) return denied;
        if ((folderTarget || checkoutTarget) && researchSummary(request.conversation))
          return denied;
        if (
          (request.conversation.files ||
            request.conversation.commits ||
            checkoutTarget?.checkout.commits) &&
          (!(folderTarget
            ? folderMoves?.canReceiveDocuments(move, request.conversation)
            : checkoutTarget &&
              (await checkoutMoves?.canReceiveFiles(move, request.conversation))) ||
            !ready())
        )
          return denied;
        if (checkoutTarget)
          managedMoveCommand(move, destinationThreadId, request.conversation.title);
        if (folderTarget) folderMoveCommand(move, destinationThreadId, request.conversation.title);
        if (!prior) {
          const contentId = randomUUID();
          const note = checkedMoveNote(request.note, move.noteDigest);
          if (move.checkpoint && !note) return denied;
          this.#durable(() => {
            const keptUntil = move.checkpoint ? this.#keepCheckpoint(move) : undefined;
            const stored = note && storeMoveNote(connection, destinationThreadId, note);
            writeFolderlessContent(connection, {
              contentId,
              threadId: destinationThreadId,
              role: "user",
              body,
              digest: move.digest,
              byteLength: Buffer.byteLength(body),
            });
            this.#record(
              false,
              head,
              {
                phase: keptUntil ? "kept" : "prepared",
                ...(keptUntil ? { keptUntil } : {}),
                move,
                destinationThreadId,
                contentId,
                ...(stored ? { noteContentId: stored.contentId } : {}),
              },
              remoteActor,
            );
          });
        } else if (
          !prior.contentId ||
          digest(readFolderlessContent(connection, prior.contentId)?.body ?? "") !== move.digest
        )
          return denied;
        phones?.finish(move);
        return { status: "prepared", ...receipt };
      }
      if (!head) return denied;
      return await this.#activate(head, ready, request[MOVE_FIELD.claimCheckoutStart]);
    } catch {
      return denied;
    }
  }
  async #activate(
    head: Head,
    ready: () => boolean,
    claimCheckoutStart = false,
  ): Promise<PersonalMoveReply> {
    const {
      persistence: { connection, journal },
      textThreads,
      folderMoves,
      checkoutMoves,
    } = this.#options;
    const prior = head.record;
    const { move, destinationThreadId } = prior;
    if (prior.phase !== "prepared" || !prior.contentId || !destinationThreadId || !ready())
      return denied;
    const { [THREAD_ROUTE.checkout]: checkoutTarget, [THREAD_ROUTE.folder]: folderTarget } = move;
    const { moveId, source: sender } = move;
    const receipt = { destinationThreadId, moveId, digest: move.digest };
    const discard = () =>
      connection
        .prepare("DELETE FROM chat_content_store WHERE content_id=? AND thread_id=?")
        .run(prior.contentId, destinationThreadId);
    const content = readFolderlessContent(connection, prior.contentId);
    if (
      !content ||
      content.threadId !== destinationThreadId ||
      digest(content.body) !== move.digest
    )
      return denied;
    const conversation = decodeMovedConversation(JSON.parse(content.body));
    const carried = conversation.canvases
      ? bindMoveCanvases(conversation.canvases, move, destinationThreadId)
      : [];
    const commit = (write: () => void) => {
      const announcements: Array<() => void> = [];
      this.#durable(() => {
        if (!ready() || moveHead(journal, INCOMING_MOVE, moveId)?.version !== head?.version)
          throw new Error("Move admission changed.");
        write();
        // A planned takeover supersedes an idle copy only when it commits.
        // Cancelling or retrying preparation must leave the fallback intact.
        if (!move.checkpoint && (folderTarget || checkoutTarget)) this.#retireCheckpoints(move);
        for (const canvas of carried) {
          if (!this.#options.canvases) throw Error("Artifact service unavailable.");
          this.#options.canvases.carryMovedCanvas({
            ...canvas,
            afterCommit: (publish) => announcements.push(publish),
          });
        }
        const workspace = checkoutTarget ? checkoutMoves : folderTarget ? folderMoves : undefined;
        const note =
          prior.noteContentId && move.noteDigest
            ? { contentId: prior.noteContentId, digest: move.noteDigest }
            : undefined;
        if (workspace && (conversation.files || conversation.commits || conversation.canvases)) {
          // Files and Canvas versions now have their own stores. Keep them
          // out of transcript history and the next provider’s context.
          const body = JSON.stringify({
            attachments: conversation.attachments,
            title: conversation.title,
            turns: conversation.turns,
          });
          const contentId = randomUUID();
          const sum = digest(body);
          writeFolderlessContent(connection, {
            contentId,
            threadId: destinationThreadId,
            role: "user",
            body,
            digest: sum,
            byteLength: Buffer.byteLength(body),
          });
          workspace.history.record(destinationThreadId, contentId, sum, note);
          discard();
        } else if (workspace && prior.contentId)
          workspace.history.record(destinationThreadId, prior.contentId, move.digest, note);
        else discard();
        const checkoutStart =
          claimCheckoutStart &&
          move[MOVE_FIELD.continueCheckout] &&
          this.#options.permissionVersion(sender) === move.receiveVersion
            ? checkoutMoves?.firstTurn(destinationThreadId)
            : undefined;
        const restored = checkoutStart && restoredInventory(conversation.files);
        this.#record(
          false,
          head,
          {
            phase: "active",
            move,
            destinationThreadId,
            ...(checkoutStart ? { [MOVE_FIELD.checkoutStart]: checkoutStart } : {}),
            ...(restored ? { restoredInventory: restored } : {}),
          },
          remoteActor,
        );
      });
      for (const publish of announcements) publish();
    };
    let textVersion: number | undefined;
    let folderVersion: number | undefined;
    if (checkoutTarget || folderTarget) {
      const workspace = checkoutTarget ? checkoutMoves : folderMoves;
      if (!workspace) return denied;
      const created = await workspace.activate(
        move,
        destinationThreadId,
        conversation,
        ready,
        commit,
      );
      if (
        folderTarget &&
        typeof created === "number" &&
        this.#options.permissionVersion(sender) === move.receiveVersion
      )
        folderVersion = created;
    } else {
      // A remote attempt is history only. Even if the computers use identical
      // provider IDs, no destination driver can resume a source session.
      const origin = decodeProviderInstanceId(randomUUID());
      const attachments = conversation.attachments?.map((file) => ({
        attachmentId: decodeFolderlessAttachmentId(randomUUID()),
        displayName: file.name,
        mediaType: file.mediaType,
        bytes: attachmentBytes(file),
      }));
      const created = await textThreads.importMovedThread(
        {
          moveId,
          threadId: decodeThreadId(destinationThreadId),
          title: conversation.title,
          externalContentIngested: true,
          turns: conversation.turns.map((t) => ({
            ...(t.attachmentIndexes
              ? {
                  attachments: t.attachmentIndexes.map((index) => {
                    const file = attachments?.[index];
                    if (!file) throw Error("Missing prepared attachment.");
                    return file;
                  }),
                }
              : {}),
            userText: t.userText,
            createdAt: t.createdAt,
            attempts: t.attempts.map((a) => ({
              ...a,
              modelId: decodeProviderModelId(a.modelId),
              providerInstanceId: origin,
              providerSessionId: decodeProviderSessionId(randomUUID()),
              contextManifestId: decodeContextManifestId(randomUUID()),
            })),
          })),
        },
        commit,
      );
      if (
        !conversation.attachments &&
        created.providerInstanceId === move.provider &&
        created.modelId === move.model &&
        this.#options.permissionVersion(sender) === move.receiveVersion
      )
        textVersion = created.version;
    }
    const active = moveHead(journal, INCOMING_MOVE, moveId)?.record;
    if (active?.phase !== "active") return denied;
    const newCheckout =
      this.#options.permissionVersion(sender) === move.receiveVersion
        ? active[MOVE_FIELD.checkoutStart]
        : undefined;
    return {
      status: "active",
      ...receipt,
      ...(textVersion ? { [MOVE_FIELD.textVersion]: textVersion } : {}),
      ...(folderVersion ? { [MOVE_FIELD.folderVersion]: folderVersion } : {}),
      ...(newCheckout ? { [MOVE_FIELD.newCheckout]: newCheckout } : {}),
    };
  }
}
