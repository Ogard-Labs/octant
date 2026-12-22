import { createHash, randomUUID } from "node:crypto";
import {
  automationIsFollowUp,
  MAX_CHAT_TURN_ATTACHMENTS,
  decodeChatAttachmentId,
  decodeEventActor,
  decodeChatThreadId,
  decodeProjectId,
  decodeContextManifestId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeProviderSessionId,
  type EventActor,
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
  type MoveWorkSource,
  type PersonalMove,
  type PersonalMoveCommand,
  type PersonalMoveRecord,
  type PersonalMoveReply,
  type PersonalMoveRequest,
  type PersonalMoveResult,
} from "@octant/contracts/thread-move-requests";
import { attachmentBytes, transferableAttachment, moveAttachments } from "./moveAttachments";
import { activeChatTurns, chatTurnAnsweredAttempt } from "@octant/domain/chat-policy";
import type { ChatService } from "../chat/chatService";
import {
  restoredInventory,
  type NewFileSelection,
  type selectNewFiles,
} from "../code/moveWorkingChanges";
import { readChatContent, readChatThread, writeChatContent } from "../persistence/chatProjection";
import type { PersistenceService } from "../persistence/persistenceService";
import { moveHead, INCOMING_MOVE, OUTGOING_MOVE } from "../persistence/threadMoveOwnership";
import { portableText } from "./movePreflight";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

import { managedMoveCommand, type personalCodeMoves } from "./personalCodeMoves";
import { movePreflightMessage, moveSpaceAvailable, journalEstimate } from "./movePreflight";
import { workMoveCommand, type personalWorkMoves } from "./personalWorkMoves";
import { bindMoveCanvases, reviewCanvases } from "./moveCanvases";
import type { CanvasService } from "../canvas/canvasService";
import type { ThreadExportBundle } from "@octant/contracts/thread-export";
import type { ThreadHandOffProviderPort } from "../threadHandOffService";
import { latestJournalPlan } from "../plan/journalPlanStore";
import { summarizeMove, type MoveSummary } from "./moveSummary";
import { buildMoveNote, checkedMoveNote, readMoveNote, storeMoveNote } from "./moveNote";
import { MoveParts, sendMovePreparation } from "./moveParts";

export type PersonalMoveActivity = (threadId: string) => {
  readonly projectTerminal: boolean;
  readonly projectTerminalCount: number;
  readonly blocking: "debugger" | "provider" | "thread-terminal" | undefined;
};

interface MoveOptions {
  readonly threadHandOffProvider?: ThreadHandOffProviderPort;
  readonly summaryTimeoutMs?: number;
  readonly localName?: () => string;
  readonly sourceName?: (id: string) => string | undefined;
  readonly canvases?: Pick<CanvasService, "carryMovedCanvas">;
  readonly phones?: import("./movePhoneApprovals").MovePhoneApprovals;
  readonly activity?: PersonalMoveActivity;
  readonly work?: ReturnType<typeof personalWorkMoves>;
  readonly code?: ReturnType<typeof personalCodeMoves>;
  readonly persistence: Pick<
    PersistenceService,
    | "journal"
    | "connection"
    | "dataDirectory"
    | "automationProjection"
    | "canvasProjection"
    | "readProviderInstance"
  >;
  readonly chat: Pick<
    ChatService,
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

const sameWorkSource = (left: MoveWorkSource | undefined, right: MoveWorkSource | undefined) =>
  left?.scratch === right?.scratch &&
  left?.bindingDigest === right?.bindingDigest &&
  left?.nameDigest === right?.nameDigest &&
  left?.plan === right?.plan;

type Head = NonNullable<ReturnType<typeof moveHead>>;
const denied = { status: "refused" } as const;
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
  code,
  work,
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
      code?.checkout.repository,
      code?.checkout.head,
      code?.checkout.branch,
      code?.checkout.plan,
      ...(code?.checkout.commits ? [code.checkout.commits.base, code.checkout.commits.count] : []),
      code?.project.projectId,
      code?.project.bindingRevisionId,
      ...(code?.project.versions
        ? [code.project.name, code.project.versions.project, code.project.versions.provider]
        : []),
      ...(work
        ? [
            ...(work.source.scratch ? ["scratch"] : []),
            work.source.nameDigest,
            work.source.bindingDigest,
            work.source.plan,
            work.project.name,
            work.project.projectId,
            work.project.bindingRevisionId,
            work.project.version,
            work.project.providerVersion,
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
    if (indexes.length > MAX_CHAT_TURN_ATTACHMENTS || new Set(indexes).size !== indexes.length)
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
  #durable<T>(work: () => T): T {
    const { connection, journal } = this.#options.persistence;
    const mode = connection.pragma("synchronous", { simple: true });
    if (typeof mode !== "number" || !Number.isSafeInteger(mode))
      throw new Error("Unknown durability setting.");
    try {
      if (mode < 2) connection.exec("PRAGMA synchronous=FULL");
      if (![2, 3].includes(Number(connection.pragma("synchronous", { simple: true }))))
        throw new Error("Cannot durably store this move.");
      return journal.transaction(work);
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
  #stillIdle(threadId: string, revision: number) {
    if (this.#pendingWork(threadId) || this.#options.activity?.(threadId).blocking) return false;
    const { chat, code, work } = this.#options;
    if (work?.owns(threadId)) return work.idle(threadId, revision);
    return code?.owns(threadId)
      ? code.idle(threadId, revision)
      : chat.idleForMove(threadId) &&
          chat.read(decodeChatThreadId(threadId)).thread.version === revision;
  }
  async #snapshot(
    threadId: string,
    windowId: WindowId | undefined,
    selection?: NewFileSelection,
    base?: string,
  ) {
    const { code, work } = this.#options;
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
          readonly sourceCodeProject?: string;
          readonly sourceWorkProject?: string;
          readonly artifactCount?: number;
          readonly checkoutBytes?: number;
          readonly newFiles?: NonNullable<Awaited<ReturnType<typeof selectNewFiles>>>;
          readonly upstream?: { readonly ahead: boolean; readonly behind: boolean };
          readonly work?: MoveWorkSource;
        } =
      code?.owns(threadId) && windowId
        ? await code.snapshot(threadId, windowId, selection, base)
        : work?.owns(threadId) && windowId
          ? await work.snapshot(threadId, windowId)
          : await this.#chatSnapshot(threadId);
    if ("error" in input) return { error: input.error } as const;
    const { revision } = input;
    const project = input.sourceCodeProject ?? input.sourceWorkProject;
    const mode = input.work ? "work" : input.checkout ? "code" : "chat";
    const entries = this.#options.persistence.canvasProjection.byThread({
      threadId,
      mode,
      projectId: project ? decodeProjectId(project) : null,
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
      sourceCodeProject: input.sourceCodeProject,
      revision,
      digest: digest(body),
      checkout,
      work: input.work,
      upstream: input.upstream,
    };
  }
  async #chatSnapshot(threadId: string) {
    const { chat } = this.#options;
    const id = decodeChatThreadId(threadId);
    if (readChatThread(this.#options.persistence.connection, id)?.toolsOff === true)
      return { error: "This Chat cannot be moved." } as const;
    const view = chat.read(id);
    const { thread } = view;
    const turns = activeChatTurns(view.turns);
    if (
      thread.lifecycle !== "active" ||
      thread.completedAt ||
      thread.snooze ||
      thread.usageResume ||
      !chat.idleForMove(threadId) ||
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
        error: "Move a Chat without a Project, linked inputs or to-dos.",
      } as const;
    const referenced = new Set(view.turns.flatMap((turn) => turn.attachmentIds));
    if (view.attachments.some((file) => file.status !== "purged" && !referenced.has(file.id)))
      return { error: "Send or remove outstanding attachments before moving this Chat." } as const;
    // A previous text-only handoff deliberately excluded older inputs.
    // Never let a fresh provider session silently regain them.
    const firstWithFiles = turns.findIndex((turn) => turn.attachmentIds.length > 0);
    if (
      firstWithFiles >= 0 &&
      turns.some(
        (turn, index) =>
          index > firstWithFiles &&
          (chatTurnAnsweredAttempt(turn) ?? turn.attempts.at(-1))?.inputReceipt?.policy ===
            "text-only",
      )
    )
      return {
        error: "This Chat has a text-only continuation. Its earlier attachments must stay here.",
      } as const;
    const files = await moveAttachments(
      turns.map((t) => t.attachmentIds),
      (id) => id,
      (id) => chat.readAttachmentWithMetadata(thread.id, id),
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
    memberId,
    fromDevice,
  }: {
    readonly fromDevice?: true;
    readonly thread: MovedThreadReference;
    readonly reason: string;
    readonly memberId?: string;
  }) {
    const { mode, threadId } = thread;
    if (mode === "chat" ? !fromDevice : !this.#options[mode]?.owns(threadId)) return false;
    const head = this.#out(threadId);
    if (head && head.record.phase !== "cancelled") return false;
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
          ? { name: this.#name(target.id).slice(0, 256).trim() || "another computer" }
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
    if (
      target &&
      (!this.#canSend(target.id) || target.version !== this.#options.permissionVersion(target.id))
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
  #previousComputer(threadId: string) {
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
    if (receipt?.phase === "active" && receipt.destinationThreadId === threadId)
      return receipt.move.source;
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
        computers: this.#options.targets().filter((t) => this.#canSend(t.memberId)),
      };
    const { move, phase, destinationThreadId } = head.record;
    const name = this.#name(move.destination);
    if (phase === "complete" && destinationThreadId)
      return { status: "complete", name, destination: move.destination, destinationThreadId };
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
  #name(id: string) {
    return this.#options.targets().find((t) => t.memberId === id)?.name ?? "the other computer";
  }
  #canSend(id: string) {
    return id !== this.#options.self() && this.#options.permitted(id, "send");
  }

  async command(
    command: PersonalMoveCommand,
    actor: EventActor,
    current: () => boolean,
    windowId?: WindowId,
  ): Promise<PersonalMoveResult> {
    const { self, send } = this.#options;
    const unavailable = refuse(
      "Check the connection, move permissions and the other computer’s provider, then try again.",
    );
    if (!current() || actor.kind !== "local-user") return unavailable;
    if (command.kind === "list-handovers" || command.kind === "continue-handover") {
      const { code, permitted, sourceName } = this.#options;
      if (!windowId || !code || !sourceName) return unavailable;
      return code.handovers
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
      const projectMode = this.#options.code?.owns(threadId)
        ? this.#options.code
        : this.#options.work?.owns(threadId)
          ? this.#options.work
          : undefined;
      if (projectMode) {
        if (!windowId) return unavailable;
        await projectMode.authorized(threadId, windowId);
        if (!current()) return unavailable;
      } else {
        const id = decodeChatThreadId(threadId);
        if (readChatThread(this.#options.persistence.connection, id)?.toolsOff === true)
          return unavailable;
        this.#options.chat.read(id);
      }
      if (command.kind === "read-attachment") {
        const file = projectMode?.history.read(threadId)?.attachments?.[command.index];
        return file && current() ? { status: "attachment", file } : unavailable;
      }
      admitted = true;
      let head = this.#out(threadId);
      if (command.kind === "inspect" || head?.record.phase === "complete") {
        const status = this.#status(head);
        const previous =
          status.status === "available" && status.computers.length
            ? this.#previousComputer(threadId)
            : undefined;
        const origin =
          previous &&
          status.status === "available" &&
          status.computers.some((c) => c.memberId === previous)
            ? { previousComputer: previous }
            : {};
        const history = projectMode?.history.entries(threadId);
        const note = projectMode?.history.note(threadId);
        return (status.status === "available" ||
          status.status === "pending" ||
          status.status === "complete") &&
          history
          ? { ...status, ...origin, history, ...(note ? { note } : {}) }
          : { ...status, ...origin };
      }
      if (command.kind === "preview-handover" || command.kind === "publish-handover") {
        const { code, permissionVersion } = this.#options;
        const { destination } = command;
        if (
          !windowId ||
          !code ||
          projectMode !== code ||
          !this.#canSend(destination) ||
          (head && head.record.phase !== "cancelled")
        )
          return unavailable;
        const version = permissionVersion(destination);
        return await code.handovers.publish(
          command,
          windowId,
          version,
          (revision) =>
            current() &&
            this.#canSend(destination) &&
            permissionVersion(destination) === version &&
            this.#stillIdle(threadId, revision),
          (notice) => send(destination, notice),
        );
      }
      if (command.kind === "preview" || command.kind === "confirm") {
        if (head && head.record.phase !== "cancelled") return this.#status(head);
        const { destination, projectChoice } = command;
        const chosen = projectChoice ? { projectChoice } : {};
        if (!this.#canSend(destination)) return unavailable;
        const sendVersion = this.#options.permissionVersion(destination);
        const pathSelection = { paths: command.selectedUntracked ?? [] };
        const initial = await this.#snapshot(threadId, windowId, pathSelection);
        if ("error" in initial) return refuse(initial.error);
        let snapshot = initial;
        if (command.selectedUntracked && !snapshot.checkout) return unavailable;
        if (projectChoice && !snapshot.checkout && !snapshot.work) return unavailable;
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
            ...(snapshot.work || snapshot.checkout ? { withNote: true as const } : {}),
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
              ? { checkout: snapshot.checkout, offerCodeContinuation: true as const }
              : {}),
            ...(snapshot.work ? { work: snapshot.work } : {}),
          });
        if (!authorized()) return unavailable;
        let peer = await check();
        // Keep the exact-match check compatible with existing computers.
        // Only ask for a base when a clean Project is at a different revision.
        if (
          snapshot.checkout &&
          peer?.status === "refused" &&
          peer.reason === "revision" &&
          authorized()
        ) {
          const candidate = await check(true);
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
          }
        }
        if (!authorized()) return unavailable;
        if (snapshot.work?.scratch && !projectChoice)
          return command.kind === "preview" && peer?.status === "scratch"
            ? { status: "scratch", destination, name: this.#name(destination) }
            : refuse(
                "Check that the other computer can receive a thread with its own scratch folder.",
              );
        const { newFiles } = snapshot;
        if (command.kind === "confirm" && newFiles && !command.selectedUntracked)
          return refuse("Review the working files and choose which new files to take.");
        const withUntracked = !!newFiles?.review.selectedUntracked.length;
        if (
          peer?.status === "projects" &&
          command.kind === "preview" &&
          !projectChoice &&
          ((snapshot.work && !snapshot.work.scratch) || snapshot.checkout)
        )
          return {
            status: "projects",
            destination,
            name: this.#name(destination),
            projects: peer.projects,
          };
        if (
          command.kind === "preview" &&
          !projectChoice &&
          !command.selectedUntracked &&
          snapshot.sourceCodeProject &&
          peer?.status === "refused" &&
          peer.reason === "origin"
        ) {
          const name = this.#name(destination);
          return {
            status: "refused",
            message:
              name +
              " needs an eligible Code Project with the same repository. Adding it separately leaves this thread here until you review and confirm a move.",
            setup: { destination, projectId: snapshot.sourceCodeProject, name },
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
          const match = peer?.status === "ready" ? (peer.project ?? peer.workProject) : undefined;
          if (
            !match ||
            match.projectId !== projectChoice.projectId ||
            match.bindingRevisionId !== projectChoice.bindingRevisionId ||
            (snapshot.checkout && !("versions" in match && match.versions))
          )
            return refuse(
              snapshot.work?.scratch
                ? "The chosen scratch folder changed or is unavailable. Review the move again."
                : "The chosen Project is unavailable or changed. Review the move again.",
            );
        }
        if (
          peer?.status !== "ready" ||
          ((snapshot.conversation.files || snapshot.conversation.commits) &&
            (snapshot.work?.scratch ? !peer.canReceiveDocuments : !peer.project?.versions)) ||
          Boolean(peer.project) !== Boolean(snapshot.checkout) ||
          Boolean(peer.workProject) !== Boolean(snapshot.work)
        )
          return snapshot.work
            ? refuse(
                "The destination needs a Work Project with the same name, a local folder outside Git and a ready provider.",
              )
            : snapshot.checkout
              ? refuse(
                  "The destination needs a matching Code Project at this commit and an enabled provider.",
                )
              : unavailable;
        const target =
          snapshot.work && peer.workProject
            ? { work: { source: snapshot.work, project: peer.workProject } }
            : snapshot.checkout && peer.project
              ? { code: { checkout: snapshot.checkout, project: peer.project } }
              : {};
        const { revision, digest: sum, conversation, bytes } = snapshot;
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
        const canContinueCode =
          !attachmentReview.length &&
          snapshot.checkout &&
          peer.project?.versions &&
          peer.canContinueCode;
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
        const notes = !!(peer.canReceiveNote && projectMode && windowId);
        const { bundle } = snapshot;
        const { persistence, threadHandOffProvider } = this.#options;
        const offerKey = windowId + ":" + threadId;
        const maySummarize =
          notes &&
          projectMode &&
          threadHandOffProvider &&
          bundle &&
          conversation.turns.length > 0 &&
          (command.kind === "preview" || command.summarize || phoneRequestId) &&
          (await projectMode.allowsSummary(threadId).catch(() => false));
        if (maySummarize && command.kind === "confirm" && windowId && projectMode)
          await projectMode.authorized(threadId, windowId);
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
            ...(projectMode ? { canSummarize: !!offer } : {}),
            ...(offer
              ? { summaryProvider: offer.summaryProvider, summaryModel: offer.summaryModel }
              : {}),
            ...(peer.phoneRequired ? { phoneRequired: true as const } : {}),
            ...(phoneRequestId ? { phoneRequestId } : {}),
            status: "preview",
            ...(canvasReview ? { canvasReview } : {}),
            ...(researchReview ? { researchReview } : {}),
            ...(snapshot.work?.scratch && conversation.files
              ? {
                  scratchDocuments: conversation.files.map((file) => ({
                    path: file.path,
                    bytes: Buffer.byteLength(file.unstaged ?? ""),
                  })),
                }
              : {}),
            ...(canContinueCode ? { canContinueCode } : {}),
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
        if (command.continueCode && !canContinueCode) return unavailable;
        if (command.continueChat && (snapshot.checkout || snapshot.work || attachmentReview.length))
          return unavailable;
        if (
          command.continueWork &&
          (!snapshot.work || snapshot.checkout || attachmentReview.length)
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
              !projectMode ||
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
                !sameWorkSource(fresh.work, snapshot.work) ||
                JSON.stringify(fresh.newFiles?.resume) !== JSON.stringify(newFiles?.resume)
              )
                return refuse(
                  "The thread changed while the agent was summarizing. Review the move again.",
                );
            }
          }
          let note: string | undefined;
          if (notes && windowId && projectMode) {
            const testVerdict = snapshot.checkout
              ? await this.#options.code?.testVerdict(threadId, windowId)
              : undefined;
            await projectMode.authorized(threadId, windowId);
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
              mode: snapshot.checkout ? "code" : "work",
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
              ...(command.continueCode ? { continueCode: true as const } : {}),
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
      const { destination, moveId } = move;
      const allowed = () => current() && move.source === self() && this.#canSend(destination);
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
          move.code?.checkout.commits?.base,
        );
        if (
          "error" in before ||
          before.revision !== move.revision ||
          before.digest !== move.digest ||
          this.#terminalChanged(head.record) ||
          this.#sourceSchedules(threadId)?.digest !== head.record.sourceScheduleDigest ||
          !unchanged() ||
          !this.#stillIdle(threadId, move.revision) ||
          !sameWorkSource(before.work, move.work?.source) ||
          !sameCheckout(before.checkout, move.code?.checkout)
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
        const after = await this.#snapshot(
          threadId,
          windowId,
          head.record.newFiles,
          move.code?.checkout.commits?.base,
        );
        if (
          "error" in after ||
          after.revision !== move.revision ||
          after.digest !== move.digest ||
          this.#terminalChanged(head.record) ||
          this.#sourceSchedules(threadId)?.digest !== head.record.sourceScheduleDigest ||
          !unchanged() ||
          !this.#stillIdle(threadId, move.revision) ||
          !sameWorkSource(after.work, move.work?.source) ||
          !sameCheckout(after.checkout, move.code?.checkout)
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
        const claimCodeStart =
          command.kind === "confirm" &&
          command.continueCode &&
          move.continueCode &&
          this.#options.permissionVersion(destination) === move.sendVersion;
        const reply = await send(destination, {
          kind: "activate",
          move,
          destinationThreadId,
          ...(claimCodeStart ? { claimCodeStart: true as const } : {}),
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
          // The paired window submits a normal turn under its own authority.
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
            if (command.continueCode && move.continueCode && move.code && reply.newCode)
              return { ...completed, nextCode: { ...reply.newCode, submissionId: moveId } };
            if (command.continueChat && !move.work && !move.code && reply.newChatVersion)
              return {
                ...completed,
                nextChat: { expectedVersion: reply.newChatVersion, submissionId: moveId },
              };
            if (command.continueWork && move.work && reply.newWorkVersion)
              return {
                ...completed,
                nextWork: { expectedVersion: reply.newWorkVersion, submissionId: moveId },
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
      chat,
      permitted,
      self,
    } = this.#options;
    try {
      if (sender === self() || !permitted(sender, "receive")) return denied;
      const { code, work, phones } = this.#options;
      const phoneRequired = phones?.required(sender) === true;
      if (request.kind === "handover") {
        if (!code || phoneRequired) return denied;
        return this.#durable(() =>
          code.handovers.receive(
            request,
            sender,
            self(),
            this.#options.permissionVersion(sender),
            remoteActor,
          ),
        );
      }
      if (request.kind === "check") {
        const receiveVersion = this.#options.permissionVersion(sender);
        if (request.work && request.checkout) return denied;
        if (request.withCanvases && !this.#options.canvases) return denied;
        if (request.withResearch && (request.work || request.checkout)) return denied;
        if (request.withImages && !request.withAttachments) return denied;
        if (request.findBase && (!request.checkout || request.checkout.commits)) return denied;
        if (request.withUntracked && !request.withFiles) return denied;
        if (request.withUntracked && !request.checkout) return denied;
        if (
          ((request.withFiles && !request.work?.scratch) || request.offerCodeContinuation) &&
          !request.checkout
        )
          return denied;
        if (request.projectChoice && !request.work && !request.checkout) return denied;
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
        if (!request.work && !request.checkout)
          return {
            status: "ready",
            ...(phoneRequired ? { phoneRequired: true as const } : {}),
            receiveVersion,
            ...chat.providerForMove(),
            ...(request.withResearch ? { canReceiveResearch: true as const } : {}),
            ...(request.withAttachments ? { canReceiveAttachments: true as const } : {}),
            ...(request.withCanvases ? { canReceiveCanvases: true as const } : {}),
            ...(request.withImages ? { canReceiveImages: true as const } : {}),
          };
        if (request.work?.scratch && !request.projectChoice)
          return work ? { status: "scratch" } : denied;
        const target = request.work
          ? await work?.target(request.work, request.projectChoice, request.withFiles ? bytes : 0)
          : request.checkout
            ? await code?.target(
                request.checkout,
                bytes,
                request.projectChoice,
                request.withFiles,
                request.offerCodeContinuation,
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
          ...(request.withNote ? { canReceiveNote: true as const } : {}),
          ...(request.withAttachments ? { canReceiveAttachments: true as const } : {}),
          ...(request.withCanvases ? { canReceiveCanvases: true as const } : {}),
          ...(request.withImages ? { canReceiveImages: true as const } : {}),
          ...(request.work?.scratch && request.withFiles
            ? { canReceiveDocuments: true as const }
            : {}),
          ...(request.withUntracked ? { canReceiveUntracked: true as const } : {}),
        };
      }
      const { move } = request;
      const { moveId } = move;
      if (
        move.source !== sender ||
        move.destination !== self() ||
        (move.work && move.code) ||
        (move.noteDigest && !move.work && !move.code) ||
        (move.continueCode && !move.code?.project.versions)
      )
        return denied;
      const head = moveHead(journal, INCOMING_MOVE, moveId);
      const prior = head?.record;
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
          prior.move.continueCode !== move.continueCode ||
          prior.move.noteDigest !== move.noteDigest)
      )
        return denied;
      const key =
        moveId +
        ":" +
        reviewOf(move) +
        (move.continueCode ? ":continue" : "") +
        (move.noteDigest ?? "");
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
      const destinationThreadId = prior?.destinationThreadId ?? randomUUID();
      const receipt = { destinationThreadId, moveId, digest: move.digest };
      if (request.kind === "activate" && request.destinationThreadId !== destinationThreadId)
        return denied;
      if (prior?.phase === "active") return { status: "active", ...receipt };
      const approved = () =>
        !phoneRequired ||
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
      if (move.work) {
        const target = await work?.target(
          move.work.source,
          move.work.project,
          request.kind === "prepare" && request.conversation.files ? bytes : 0,
          request.kind === "activate" && prior?.phase === "prepared",
        );
        if (target && "reason" in target && target.reason)
          return { status: "refused", reason: target.reason };
        if (!target || !("workProject" in target) || !target.workProject) return denied;
      }
      if (move.code) {
        const target = await code?.target(move.code.checkout, bytes, move.code.project);
        if (
          !target ||
          !("project" in target) ||
          target.project.projectId !== move.code.project.projectId ||
          target.project.bindingRevisionId !== move.code.project.bindingRevisionId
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
        if (move.work)
          return (
            permitted(sender, "receive") &&
            move.destination === self() &&
            work?.current(move, destinationThreadId) === true
          );
        if (move.code)
          return (
            permitted(sender, "receive") &&
            move.destination === self() &&
            code?.current(move) === true
          );
        const settings = chat.providerForMove();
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
        if (move.continueCode && request.conversation.attachments) return denied;
        if ((move.work || move.code) && researchSummary(request.conversation)) return denied;
        if (
          (request.conversation.files ||
            request.conversation.commits ||
            move.code?.checkout.commits) &&
          (!(move.work
            ? work?.canReceiveDocuments(move, request.conversation)
            : move.code && (await code?.canReceiveFiles(move, request.conversation))) ||
            !ready())
        )
          return denied;
        if (move.code) managedMoveCommand(move, destinationThreadId, request.conversation.title);
        if (move.work) workMoveCommand(move, destinationThreadId, request.conversation.title);
        if (!prior) {
          const contentId = randomUUID();
          const note = checkedMoveNote(request.note, move.noteDigest);
          this.#durable(() => {
            const stored = note && storeMoveNote(connection, destinationThreadId, note);
            writeChatContent(connection, {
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
                phase: "prepared",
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
          digest(readChatContent(connection, prior.contentId)?.body ?? "") !== move.digest
        )
          return denied;
        phones?.finish(move);
        return { status: "prepared", ...receipt };
      }
      if (prior?.phase !== "prepared" || !prior.contentId) return denied;
      const content = readChatContent(connection, prior.contentId);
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
          for (const canvas of carried) {
            if (!this.#options.canvases) throw Error("Canvas service unavailable.");
            this.#options.canvases.carryMovedCanvas({
              ...canvas,
              afterCommit: (publish) => announcements.push(publish),
            });
          }
          const projectMode = move.code ? code : move.work ? work : undefined;
          const note =
            prior.noteContentId && move.noteDigest
              ? { contentId: prior.noteContentId, digest: move.noteDigest }
              : undefined;
          if (
            projectMode &&
            (conversation.files || conversation.commits || conversation.canvases)
          ) {
            // Files and Canvas versions now have their own stores. Keep them
            // out of transcript history and the next provider’s context.
            const body = JSON.stringify({
              attachments: conversation.attachments,
              title: conversation.title,
              turns: conversation.turns,
            });
            const contentId = randomUUID();
            const sum = digest(body);
            writeChatContent(connection, {
              contentId,
              threadId: destinationThreadId,
              role: "user",
              body,
              digest: sum,
              byteLength: Buffer.byteLength(body),
            });
            projectMode.history.record(destinationThreadId, contentId, sum, note);
            discard();
          } else if (projectMode && prior.contentId)
            projectMode.history.record(destinationThreadId, prior.contentId, move.digest, note);
          else discard();
          const codeStart =
            request.claimCodeStart &&
            move.continueCode &&
            this.#options.permissionVersion(sender) === move.receiveVersion
              ? code?.firstTurn(destinationThreadId)
              : undefined;
          const restored = codeStart && restoredInventory(conversation.files);
          this.#record(
            false,
            head,
            {
              phase: "active",
              move,
              destinationThreadId,
              ...(codeStart ? { codeStart } : {}),
              ...(restored ? { restoredInventory: restored } : {}),
            },
            remoteActor,
          );
        });
        for (const publish of announcements) publish();
      };
      let newChatVersion: number | undefined;
      let newWorkVersion: number | undefined;
      if (move.code || move.work) {
        const projectMode = move.code ? code : work;
        if (!projectMode) return denied;
        const created = await projectMode.activate(
          move,
          destinationThreadId,
          conversation,
          ready,
          commit,
        );
        if (
          move.work &&
          typeof created === "number" &&
          this.#options.permissionVersion(sender) === move.receiveVersion
        )
          newWorkVersion = created;
      } else {
        // A remote attempt is history only. Even if the computers use identical
        // provider IDs, no destination driver can resume a source session.
        const origin = decodeProviderInstanceId(randomUUID());
        const attachments = conversation.attachments?.map((file) => ({
          attachmentId: decodeChatAttachmentId(randomUUID()),
          displayName: file.name,
          mediaType: file.mediaType,
          bytes: attachmentBytes(file),
        }));
        const created = await chat.importMovedThread(
          {
            moveId,
            threadId: decodeChatThreadId(destinationThreadId),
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
          newChatVersion = created.version;
      }
      const active = moveHead(journal, INCOMING_MOVE, moveId)?.record;
      if (active?.phase !== "active") return denied;
      const newCode =
        this.#options.permissionVersion(sender) === move.receiveVersion
          ? active.codeStart
          : undefined;
      return {
        status: "active",
        ...receipt,
        ...(newChatVersion ? { newChatVersion } : {}),
        ...(newWorkVersion ? { newWorkVersion } : {}),
        ...(newCode ? { newCode } : {}),
      };
    } catch {
      return denied;
    }
  }
}
