import type { ChatClient } from "@octant/client-runtime/chat-client";
import type { CodeClient } from "@octant/client-runtime/code-client";
import { findWorkThread, type WorkThreadClient } from "@octant/client-runtime/work-thread-client";
import type { WorkTurnClient } from "@octant/client-runtime/work-turn-client";
import { decodeChatThreadId } from "@octant/contracts/chat";
import { decodeCodeThreadId } from "@octant/contracts/code";
import { decodeCodeOperationId } from "@octant/contracts/code-operations";
import { decodeWorkTurnRequestId } from "@octant/contracts";
import type { ComposerStashLocation } from "./composerStashDraft";

export type FirstSendIdentity =
  | { readonly mode: "chat"; readonly submissionId: string }
  | {
      readonly mode: "work";
      readonly requestId: string;
      readonly turnId: string;
      readonly authorityHostId: string;
    }
  | { readonly mode: "code"; readonly operationId: string };

/** Opaque identifiers only. The draft itself has one owner in the composer store. */
export type FirstSendReceipt = FirstSendIdentity & {
  readonly revision: string;
  readonly hostId: string;
  readonly providerInstanceId: string | undefined;
  readonly projectId: string | null;
  readonly threadId: string;
  /** Work's binding revision or Code's actual checkout (never the proposed base). */
  readonly binding?: string;
  readonly phase: "preparing" | "creating" | "created" | "sending" | "refused";
};

export interface FirstSendClients {
  readonly host: () => Promise<string>;
  readonly chat: Pick<ChatClient, "thread"> | undefined;
  readonly work: Pick<WorkThreadClient, "thread" | "bootstrap">;
  readonly turns: Pick<WorkTurnClient, "lookupFirstTurn">;
  readonly code: Pick<CodeClient, "thread" | "conversationWindow">;
}

export type FirstSendOutcome =
  | { readonly kind: "unknown" }
  | { readonly kind: "unstarted" }
  | { readonly kind: "saved-only"; readonly title: string }
  | {
      readonly kind: "accepted" | "unsent";
      readonly title: string;
      readonly location: ComposerStashLocation;
    };

const unknown = { kind: "unknown" } as const;

/** A lost create reply and a failed account switch both precede dispatch.
 * Only the original host can confirm the default account's thread exists. */
export function chatBeforeDispatch(receipt: FirstSendReceipt): boolean {
  return receipt.mode === "chat" && (receipt.phase === "creating" || receipt.phase === "created");
}

/** Only a positive read on the original authorized host can recover an existing thread.
 * In particular, a Work lookup can race admission, and Code can lose an anchor to rewind. */
export async function checkFirstSend(
  receipt: FirstSendReceipt,
  clients: FirstSendClients,
): Promise<FirstSendOutcome> {
  try {
    if ((await clients.host()) !== receipt.hostId) return unknown;
    if (receipt.phase === "preparing") return { kind: "unstarted" };
    const { threadId, mode, projectId, phase } = receipt;
    const existing = (
      thread: {
        readonly id: string;
        readonly title: string;
        readonly projectId?: string | undefined;
        readonly providerInstanceId: string;
        readonly lifecycle?: string;
      },
      binding?: string,
    ): FirstSendOutcome => {
      if (
        thread.id !== threadId ||
        thread.lifecycle === "deleted" ||
        thread.lifecycle === "deleting" ||
        (thread.projectId ?? null) !== projectId ||
        (receipt.binding !== undefined && binding !== receipt.binding)
      )
        return unknown;
      const location: ComposerStashLocation = {
        host: "local",
        mode,
        projectId,
        threadId,
        composerId: threadId,
        binding: binding ?? null,
      };
      // A different account must not acquire a private draft on recovery.
      if (
        receipt.providerInstanceId !== undefined &&
        thread.providerInstanceId !== receipt.providerInstanceId
      ) {
        // Chat creates under the default account before applying a selection.
        // If that step stopped, the original private draft is still unsent.
        if (chatBeforeDispatch(receipt)) return { kind: "saved-only", title: thread.title };
        return unknown;
      }
      return { kind: phase === "sending" ? "accepted" : "unsent", title: thread.title, location };
    };
    switch (receipt.mode) {
      case "chat": {
        const view = await clients.chat?.thread(decodeChatThreadId(threadId));
        if (view === undefined || view.thread.toolsOff === true) return unknown;
        if (
          phase === "sending" &&
          !view.turns.some(
            (turn) => turn.threadId === threadId && turn.submissionId === receipt.submissionId,
          )
        )
          return unknown;
        return existing(view.thread);
      }
      case "work": {
        const thread = await findWorkThread(clients.work, threadId);
        if (thread === undefined || thread.id !== threadId) return unknown;
        if (phase === "sending") {
          const result = await clients.turns.lookupFirstTurn(
            decodeWorkTurnRequestId(receipt.requestId),
          );
          if (
            result.kind !== "accepted" ||
            result.turn.threadId !== threadId ||
            result.turn.projectId !== projectId ||
            result.turn.requestId !== receipt.requestId ||
            result.turn.turnId !== receipt.turnId ||
            result.turn.authority.hostId !== receipt.authorityHostId ||
            result.turn.authority.providerInstanceId !== receipt.providerInstanceId ||
            result.turn.authority.bindingRevisionId !== receipt.binding
          )
            return unknown;
        }
        return existing(thread, thread.bindingRevisionId);
      }
      case "code": {
        const id = decodeCodeThreadId(threadId);
        const { thread, checkout } = await clients.code.thread(id);
        if (thread.id !== id || thread.checkoutId !== checkout.id) return unknown;
        if (phase === "sending") {
          if (!clients.code.conversationWindow) return unknown;
          const page = await clients.code.conversationWindow(id, {
            limit: 1,
            through: decodeCodeOperationId(receipt.operationId),
          });
          if (
            page.threadId !== id ||
            !page.turns.some(
              (turn) =>
                turn.operationId === receipt.operationId &&
                turn.providerInstanceId === receipt.providerInstanceId &&
                (turn.checkoutId === undefined || turn.checkoutId === checkout.id),
            )
          )
            return unknown;
        }
        return existing(thread, checkout.id);
      }
    }
  } catch {
    return unknown;
  }
}
