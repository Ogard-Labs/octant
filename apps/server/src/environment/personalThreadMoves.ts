import { createHash, randomUUID } from "node:crypto";
import {
  decodeEventActor,
  decodeChatThreadId,
  decodeContextManifestId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeProviderSessionId,
  type EventActor,
} from "@octant/contracts";
import {
  decodeMovedConversation,
  type MovedConversation,
  type PersonalMove,
  type PersonalMoveCommand,
  type PersonalMoveRecord,
  type PersonalMoveReply,
  type PersonalMoveRequest,
  type PersonalMoveResult,
} from "@octant/contracts/thread-move-requests";
import { activeChatTurns } from "@octant/domain/chat-policy";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import type { ChatService } from "../chat/chatService";
import { readChatContent, writeChatContent } from "../persistence/chatProjection";
import type { PersistenceService } from "../persistence/persistenceService";
import { moveHead, INCOMING_MOVE, OUTGOING_MOVE } from "../persistence/threadMoveOwnership";
import { redactHostSecrets } from "../process/secretRedaction";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

interface MoveOptions {
  readonly persistence: Pick<PersistenceService, "journal" | "connection">;
  readonly chat: Pick<
    ChatService,
    "idleForMove" | "providerForMove" | "read" | "importMovedThread"
  >;
  readonly self: () => string;
  readonly targets: () => ReadonlyArray<{ readonly memberId: string; readonly name: string }>;
  readonly permitted: (memberId: string, direction: "send" | "receive") => boolean;
  readonly send: (
    memberId: string,
    request: PersonalMoveRequest,
  ) => Promise<PersonalMoveReply | undefined>;
  readonly childWorkGoing: (threadId: string) => boolean;
}

type Head = NonNullable<ReturnType<typeof moveHead>>;
const denied = { status: "refused" } as const;
const refuse = (message: string): PersonalMoveResult => ({ status: "refused", message });
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const reviewOf = ({
  source,
  destination,
  threadId,
  revision,
  digest: sum,
  provider,
  model,
}: Omit<PersonalMove, "moveId">) =>
  digest(JSON.stringify([source, destination, threadId, revision, sum, provider, model]));

// Check each text independently. JSON escaping must not hide a key or local path.
function portable(value: MovedConversation) {
  const safe = (text: string) =>
    !/(?:^|[\s"'(`])(?:\/(?:Users|home|private|var|root|tmp)\/|[a-z]:[\\/]|file:\/\/)/i.test(
      text,
    ) &&
    redactHostSecrets(text) === text &&
    redactSecretsAndPrivateKeys(text) === text;
  return (
    safe(value.title) &&
    value.turns.every(
      (t) =>
        safe(t.userText) && t.attempts.every((a) => safe(a.modelId) && a.responses.every(safe)),
    )
  );
}

const remoteActor: EventActor = decodeEventActor({
  kind: "system",
  actorId: OCTANT_LOCAL_ACTOR_ID,
});

export class PersonalThreadMoves {
  readonly #options: MoveOptions;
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
          payload: record,
        },
      ],
    });
  }

  #snapshot(threadId: string) {
    const { chat, childWorkGoing, persistence } = this.#options;
    const view = chat.read(decodeChatThreadId(threadId));
    const { thread } = view;
    const turns = activeChatTurns(view.turns);
    if (
      thread.lifecycle !== "active" ||
      thread.completedAt ||
      thread.snooze ||
      thread.usageResume ||
      !chat.idleForMove(threadId) ||
      childWorkGoing(threadId) ||
      persistence.connection
        .prepare(
          "SELECT 1 FROM thread_message_queue_projection WHERE mode='chat' AND thread_id=? AND json_array_length(state_json,'$.items')>0",
        )
        .get(threadId) ||
      turns.some((t) => !t.attempts.length || t.attempts.some((a) => a.outcome !== "completed"))
    )
      return {
        error: "Finish pending work and queued messages before moving this conversation.",
      } as const;
    if (
      thread.projectId ||
      view.attachments.length ||
      view.citations.length ||
      view.workItems.length ||
      view.followUp ||
      turns.some(
        (t) =>
          t.attachmentIds.length ||
          t.originalInputs?.length ||
          t.attempts.some((a) => a.researchRef),
      )
    )
      return {
        error:
          "Only text conversations without a Project, attachments, citations or to-dos can move yet.",
      } as const;
    const text = new Map(view.contents.map((c) => [c.contentId, c.body]));
    const conversation = decodeMovedConversation({
      title: thread.title,
      turns: turns.map((t) => ({
        userText: text.get(t.userMessageRef.contentId),
        createdAt: t.createdAt,
        attempts: t.attempts.map((a) => ({
          modelId: a.modelId,
          createdAt: a.createdAt,
          updatedAt: a.updatedAt,
          responses: a.responseRefs.map((r) => text.get(r.contentId)),
        })),
      })),
    });
    const body = JSON.stringify(conversation);
    const bytes = Buffer.byteLength(body);
    if (bytes > 4_000_000)
      return { error: "This conversation exceeds the receiving computer’s move limit." } as const;
    if (!portable(conversation))
      return {
        error: "The conversation contains a private path or sensitive text. It stayed here.",
      } as const;
    return { conversation, bytes, revision: thread.version, digest: digest(body) };
  }

  #out(threadId: string) {
    return moveHead(this.#options.persistence.journal, OUTGOING_MOVE, threadId);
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
  ): Promise<PersonalMoveResult> {
    const { threadId } = command;
    const { self, send } = this.#options;
    const unavailable = refuse(
      "Check the connection, move permissions and the other computer’s Chat provider, then try again.",
    );
    if (!current() || actor.kind !== "local-user") return unavailable;
    try {
      this.#options.chat.read(decodeChatThreadId(threadId));
      let head = this.#out(threadId);
      if (command.kind === "inspect" || head?.record.phase === "complete")
        return this.#status(head);
      if (command.kind === "preview" || command.kind === "confirm") {
        if (head && head.record.phase !== "cancelled") return this.#status(head);
        const { destination } = command;
        if (!this.#canSend(destination)) return unavailable;
        const peer = await send(destination, { kind: "check" });
        if (!current() || !this.#canSend(destination) || peer?.status !== "ready")
          return unavailable;
        const snapshot = this.#snapshot(threadId);
        if ("error" in snapshot) return refuse(snapshot.error);
        const { revision, digest: sum, conversation, bytes } = snapshot;
        const { provider, model } = peer;
        const selection = {
          source: self(),
          destination,
          threadId,
          revision,
          digest: sum,
          provider,
          model,
        };
        const review = reviewOf(selection);
        if (command.kind === "preview")
          return {
            status: "preview",
            destination,
            name: this.#name(destination),
            providerName: peer.providerName,
            review,
            provider,
            model,
            turns: conversation.turns.length,
            bytes,
          };
        if (review !== command.review)
          return refuse("The conversation or destination changed. Review the move again.");
        const move = { ...selection, moveId: randomUUID() };
        this.#durable(() => this.#record(true, head, { phase: "preparing", move }, actor));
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
          this.#durable(() => this.#record(true, head, { phase: "cancelled", move }, actor));
        return this.#status(this.#out(threadId));
      }
      if (command.kind === "cancel") return this.#status(head);
      if (head?.record.phase === "preparing") {
        const before = this.#snapshot(threadId);
        if ("error" in before || before.revision !== move.revision || before.digest !== move.digest)
          return this.#status(head);
        const peer = await send(destination, {
          kind: "prepare",
          move,
          conversation: before.conversation,
        });
        if (
          peer?.status !== "prepared" ||
          peer.moveId !== moveId ||
          peer.digest !== move.digest ||
          !allowed()
        )
          return this.#status(this.#out(threadId));
        const after = this.#snapshot(threadId);
        if ("error" in after || after.revision !== move.revision || after.digest !== move.digest)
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
        const reply = await send(destination, { kind: "activate", move, destinationThreadId });
        if (
          reply?.status === "active" &&
          reply.moveId === moveId &&
          reply.digest === move.digest &&
          reply.destinationThreadId === destinationThreadId &&
          allowed()
        )
          this.#durable(() =>
            this.#record(true, head, { phase: "complete", move, destinationThreadId }, actor),
          );
      }
      return this.#status(this.#out(threadId));
    } catch {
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
      if (request.kind === "check") return { status: "ready", ...chat.providerForMove() };
      const { move } = request;
      const { moveId } = move;
      if (move.source !== sender || move.destination !== self()) return denied;
      const head = moveHead(journal, INCOMING_MOVE, moveId);
      const prior = head?.record;
      if (prior && reviewOf(prior.move) !== reviewOf(move)) return denied;
      const discard = () => {
        if (prior?.contentId)
          connection
            .prepare("DELETE FROM chat_content_store WHERE content_id=? AND thread_id=?")
            .run(prior.contentId, prior.destinationThreadId);
      };
      if (request.kind === "cancel") {
        if (prior?.phase === "active") return denied;
        if (prior?.phase !== "cancelled")
          this.#durable(() => {
            discard();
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
      const ready = () => {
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
        if (!prior) {
          const contentId = randomUUID();
          this.#durable(() => {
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
              { phase: "prepared", move, destinationThreadId, contentId },
              remoteActor,
            );
          });
        } else if (
          !prior.contentId ||
          digest(readChatContent(connection, prior.contentId)?.body ?? "") !== move.digest
        )
          return denied;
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
      // A remote attempt is history only. Even if the computers use identical
      // provider IDs, no destination driver can resume a source session.
      const origin = decodeProviderInstanceId(randomUUID());
      await chat.importMovedThread(
        {
          moveId,
          threadId: decodeChatThreadId(destinationThreadId),
          title: conversation.title,
          externalContentIngested: true,
          turns: conversation.turns.map((t) => ({
            ...t,
            attempts: t.attempts.map((a) => ({
              ...a,
              modelId: decodeProviderModelId(a.modelId),
              providerInstanceId: origin,
              providerSessionId: decodeProviderSessionId(randomUUID()),
              contextManifestId: decodeContextManifestId(randomUUID()),
            })),
          })),
        },
        (write) =>
          this.#durable(() => {
            if (!ready() || moveHead(journal, INCOMING_MOVE, moveId)?.version !== head?.version)
              throw new Error("Move admission changed.");
            write();
            discard();
            this.#record(false, head, { phase: "active", move, destinationThreadId }, remoteActor);
          }),
      );
      return { status: "active", ...receipt };
    } catch {
      return denied;
    }
  }
}
