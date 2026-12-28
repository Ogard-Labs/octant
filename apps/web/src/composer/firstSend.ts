import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import {
  findThreadWithFolderGrant,
  type FolderThreadClient,
} from "@octant/client-runtime/folder-thread-client";
import type { FolderTurnClient } from "@octant/client-runtime/folder-turn-client";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodeCodeOperationId } from "@octant/contracts/code-operations";
import { decodeFolderTurnRequestId } from "@octant/contracts";
import type { ComposerStashLocation } from "./composerStashDraft";

export type FirstSendIdentity =
  | { readonly mode: typeof THREAD_ROUTE.text; readonly submissionId: string }
  | {
      readonly mode: typeof THREAD_ROUTE.folder;
      readonly requestId: string;
      readonly turnId: string;
      readonly authorityHostId: string;
    }
  | { readonly mode: typeof THREAD_ROUTE.checkout; readonly operationId: string };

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
  readonly [THREAD_ROUTE.text]: Pick<FolderlessThreadClient, "thread"> | undefined;
  readonly [THREAD_ROUTE.folder]: Pick<FolderThreadClient, "thread" | "bootstrap">;
  readonly turns: Pick<FolderTurnClient, "lookupFirstTurn">;
  readonly [THREAD_ROUTE.checkout]: Pick<CheckoutThreadClient, "thread" | "conversationWindow">;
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
export function folderlessBeforeDispatch(receipt: FirstSendReceipt): boolean {
  return (
    receipt.mode === THREAD_ROUTE.text &&
    (receipt.phase === "creating" || receipt.phase === "created")
  );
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
        if (folderlessBeforeDispatch(receipt)) return { kind: "saved-only", title: thread.title };
        return unknown;
      }
      return { kind: phase === "sending" ? "accepted" : "unsent", title: thread.title, location };
    };
    switch (receipt.mode) {
      case THREAD_ROUTE.text: {
        const view = await clients[THREAD_ROUTE.text]?.thread(decodeThreadId(threadId));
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
      case THREAD_ROUTE.folder: {
        const thread = await findThreadWithFolderGrant(clients[THREAD_ROUTE.folder], threadId);
        if (thread === undefined || thread.id !== threadId) return unknown;
        if (phase === "sending") {
          const result = await clients.turns.lookupFirstTurn(
            decodeFolderTurnRequestId(receipt.requestId),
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
      case THREAD_ROUTE.checkout: {
        const id = decodeThreadId(threadId);
        const checkoutClient = clients[THREAD_ROUTE.checkout];
        const { thread, checkout } = await checkoutClient.thread(id);
        if (thread.id !== id || thread.checkoutId !== checkout.id) return unknown;
        if (phase === "sending") {
          if (!checkoutClient.conversationWindow) return unknown;
          const page = await checkoutClient.conversationWindow(id, {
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
