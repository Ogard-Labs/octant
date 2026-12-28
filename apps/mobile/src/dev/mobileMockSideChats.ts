import {
  decodeSideChatDraftPrepared,
  decodeSideChatSidecar,
  decodeThreadMentionCommand,
  type FolderlessThreadView,
  type ThreadRoute,
  type SideChatSidecar,
} from "@octant/contracts";

/*
 * The sample computer's Side Chats: one per thread, kept out of every list, and
 * a chosen reply prepared for the source thread's draft.
 */

export interface MockSideChatSource {
  readonly mode: ThreadRoute;
  readonly title: string;
  readonly version: number;
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function createMockSideChats(input: {
  readonly source: (threadId: string) => MockSideChatSource | undefined;
  /** Makes an empty conversation the lists do not hold. */
  readonly createConversation: (threadId: string, title: string) => void;
  readonly conversation: (threadId: string) => FolderlessThreadView | undefined;
  readonly stamp: () => string;
}) {
  const bySource = new Map<string, SideChatSidecar>();

  return {
    command(body: unknown): Response {
      const command = decodeThreadMentionCommand(JSON.parse(String(body ?? "{}")));
      if (command.kind === "open-side-chat") {
        const sourceThreadId = String(command.sourceThreadId);
        const source = input.source(sourceThreadId);
        if (source === undefined) return json({ error: "That thread was not found." }, 404);
        let sidecar = bySource.get(sourceThreadId);
        const created = sidecar === undefined;
        if (sidecar === undefined) {
          const sidecarThreadId = `9c${String(bySource.size + 1).padStart(6, "0")}-0000-4000-8000-000000000001`;
          sidecar = decodeSideChatSidecar({
            sourceThreadId,
            sourceMode: source.mode,
            sidecarThreadId,
            title: source.title,
            createdAt: input.stamp(),
          });
          bySource.set(sourceThreadId, sidecar);
          input.createConversation(sidecarThreadId, `Side Chat: ${source.title}`);
        }
        return json({ kind: "side-chat-opened", requestId: command.requestId, sidecar, created });
      }
      if (command.kind === "prepare-side-chat-return") {
        const sidecar = [...bySource.values()].find(
          (kept) => String(kept.sidecarThreadId) === String(command.sidecarThreadId),
        );
        const source = input.source(String(command.expectedSourceThreadId));
        const view = input.conversation(String(command.sidecarThreadId));
        const attempt = view?.turns
          .find((turn) => String(turn.id) === String(command.turnId))
          ?.attempts.find((entry) => String(entry.id) === String(command.attemptId));
        const reply = view?.contents.find(
          (content) => String(content.contentId) === String(attempt?.responseRefs[0]?.contentId),
        );
        if (sidecar === undefined || source === undefined || reply === undefined)
          return json({ error: "That reply is not available." }, 409);
        const omission =
          "Only this reply is included. Other replies, attachments and tool output are omitted.";
        const prepared = decodeSideChatDraftPrepared({
          kind: "side-chat-draft-prepared",
          reference: {
            sidecarThreadId: sidecar.sidecarThreadId,
            sourceThreadId: sidecar.sourceThreadId,
            sourceMode: sidecar.sourceMode,
            turnId: command.turnId,
            attemptId: command.attemptId,
            answerDigest: reply.digest,
          },
          destination: {
            threadId: sidecar.sourceThreadId,
            mode: source.mode,
            title: source.title,
            version: source.version,
          },
          text: [
            "Selected Side Chat reply (editable; reference only):",
            reply.body,
            "",
            omission,
          ].join("\n"),
          omissions: [omission],
        });
        return json({ ...prepared, requestId: command.requestId });
      }
      return json({ error: "Side Chat command is not served here." }, 400);
    },
  };
}
