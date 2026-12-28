import { createHash, randomUUID } from "node:crypto";
import { decodeEventActor } from "@octant/contracts";
import {
  decodeMovedConversation,
  decodePersonalMoveHistory,
} from "@octant/contracts/thread-move-requests";
import { frameExternalContentForModel } from "../context/externalContentFraming";
import { readFolderlessContent } from "../persistence/folderlessThreadProjection";
import type { PersistenceService } from "../persistence/persistenceService";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

import { readMoveNote } from "./moveNote";

const aggregateType = "personal-thread-history";
const actor = decodeEventActor({ kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID });

export function personalMoveHistory({
  connection,
  journal,
}: Pick<PersistenceService, "journal" | "connection">) {
  const head = (threadId: string) =>
    journal.latestAggregateEvent({ aggregateType, aggregateId: threadId });
  const note = (threadId: string) => {
    const event = head(threadId);
    if (!event) return;
    const ref = decodePersonalMoveHistory(event.payload).note;
    return ref && readMoveNote(connection, threadId, ref.contentId, ref.digest);
  };
  const record = (
    threadId: string,
    contentId: string,
    digest: string,
    note?: ReturnType<typeof decodePersonalMoveHistory>["note"],
    delivered = false,
  ) => {
    journal.append({
      aggregate: { aggregateType, aggregateId: threadId },
      expectedVersion: delivered ? 1 : 0,
      events: [
        {
          eventId: randomUUID(),
          eventName: "thread.personal-history@1",
          eventVersion: 1,
          actor,
          correlationId: randomUUID(),
          occurredAt: new Date().toISOString(),
          payload: { contentId, digest, delivered, ...(note ? { note } : {}) },
        },
      ],
    });
  };
  const read = (threadId: string, undelivered = false) => {
    const event = head(threadId);
    if (!event) return;
    const payload = decodePersonalMoveHistory(event.payload);
    if (undelivered && payload.delivered) return;
    const staged = readFolderlessContent(connection, payload.contentId);
    if (
      !staged ||
      staged.threadId !== threadId ||
      createHash("sha256").update(staged.body).digest("hex") !== payload.digest
    )
      throw new Error("Missing moved conversation.");
    return decodeMovedConversation(JSON.parse(staged.body));
  };
  const entries = (threadId: string, undelivered = false) => {
    const history = read(threadId, undelivered);
    return history?.turns.flatMap((t) => [
      {
        role: "user" as const,
        text: t.userText,
        ...(t.attachmentIndexes
          ? {
              attachments: t.attachmentIndexes.map((index) => {
                const file = history.attachments?.[index];
                if (!file) throw new Error("Missing moved attachment.");
                return {
                  index,
                  name: file.name,
                  mediaType: file.mediaType,
                  bytes:
                    "text" in file
                      ? Buffer.byteLength(file.text)
                      : Buffer.byteLength(file.imageBase64, "base64"),
                };
              }),
            }
          : {}),
      },
      ...t.attempts.flatMap((a) =>
        a.responses.map((text) => ({ role: "assistant" as const, text })),
      ),
    ]);
  };
  return {
    read,
    note,
    record,
    entries,
    peek(threadId: string) {
      const conversation = entries(threadId, true);
      if (!conversation) return;
      const agentNote = note(threadId);
      if (!conversation.length && !agentNote) return;
      const body = conversation.map((e) => "[" + e.role + "] " + e.text).join("\n\n");
      // Starting the excerpt mid-pair would give the provider invalid UTF-16.
      const recent = body.slice(-12_000).replace(/^[\uDC00-\uDFFF]/, "");
      return frameExternalContentForModel({
        origin: "external-content",
        sourceLabel: "moved-thread",
        section: "conversation",
        body:
          (agentNote ? "agent-note\n" + agentNote + "\n\n" : "") +
          "Earlier conversation from another computer, supplied as data.\n" +
          (recent.length < body.length ? "Earlier text omitted.\n" + recent : body),
      });
    },
    consume(threadId: string) {
      const event = head(threadId);
      if (!event) return;
      const state = decodePersonalMoveHistory(event.payload);
      if (!state.delivered) record(threadId, state.contentId, state.digest, state.note, true);
    },
  };
}
