import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeThreadId,
  type ThreadId,
  type CheckoutConversationPage,
  type ThreadToolStep,
  type WindowId,
  type FolderTurnState,
} from "@octant/contracts";
import type { ConnectorAppRunRequest } from "@octant/contracts/connector-apps";
import type {
  StoredConnectorApp,
  ThreadConnectorAppMode,
} from "./persistence/threadConnectorAppStore";
import type { ThreadReadAuthority } from "./threadReadAuthority";

const CHECKOUT_CONVERSATION_PAGE = 50;

export interface ConnectorAppSourceDependencies {
  /** The same Open check a thread's own routes run, for a window or a paired device. */
  readonly readAuthority: ThreadReadAuthority;
  /** A text thread's attempts' tool steps, read once the read check passed. */
  readonly folderlessThreadSteps: (
    threadId: ThreadId,
    attemptId: string,
  ) => ReadonlyArray<ThreadToolStep> | undefined;
  /** Every turn of a folder thread, under the window's read check. */
  readonly folderTurns: (
    windowId: WindowId,
    threadId: ThreadId,
  ) => Promise<ReadonlyArray<FolderTurnState>>;
  /** One forward page of a checkout thread's conversation, under the window's read check. */
  readonly checkoutConversation?: (
    windowId: WindowId,
    threadId: ThreadId,
    afterCursor: number,
    limit: number,
  ) => CheckoutConversationPage | Promise<CheckoutConversationPage>;
  readonly read: (key: {
    readonly mode: ThreadConnectorAppMode;
    readonly threadId: string;
    readonly turnId: string;
    readonly toolCallId: string;
  }) => StoredConnectorApp | undefined;
  /** Whether Strict is on for the thread, read when the page is asked for. */
  readonly strict: (threadId: string) => boolean;
}

export interface FoundConnectorApp {
  readonly app: StoredConnectorApp;
  readonly strict: boolean;
}

/**
 * Finds the app a connector call kept, for a caller that may open the thread.
 * The call's step must carry the app's digest: a stored row the journal does
 * not name (a call whose step was dropped, or a row a later turn replaced) is
 * not served, so the page drawn is always the one the transcript says.
 */
export function makeConnectorAppSource(dependencies: ConnectorAppSourceDependencies) {
  return async (
    windowId: WindowId,
    request: Pick<ConnectorAppRunRequest, "mode" | "threadId" | "turnId" | "toolCallId">,
  ): Promise<FoundConnectorApp | undefined> => {
    const readable = await dependencies.readAuthority(windowId, {
      mode: request.mode,
      threadId: request.threadId,
    });
    if (readable.kind !== "readable") return undefined;
    const digest = await stepDigest(dependencies, windowId, request);
    if (digest === undefined) return undefined;
    const app = dependencies.read({
      mode: request.mode,
      threadId: request.threadId,
      turnId: request.turnId,
      toolCallId: request.toolCallId,
    });
    if (app === undefined || app.pageDigest !== digest) return undefined;
    return { app, strict: dependencies.strict(request.threadId) };
  };
}

async function stepDigest(
  dependencies: ConnectorAppSourceDependencies,
  windowId: WindowId,
  request: Pick<ConnectorAppRunRequest, "mode" | "threadId" | "turnId" | "toolCallId">,
): Promise<string | undefined> {
  if (request.mode === THREAD_ROUTE.text) {
    const steps = dependencies.folderlessThreadSteps(
      decodeThreadId(request.threadId),
      request.turnId,
    );
    return steps?.find((step) => step.toolCallId === request.toolCallId)?.connectorApp?.pageDigest;
  }
  if (request.mode === THREAD_ROUTE.folder) {
    const turns = await dependencies.folderTurns(windowId, decodeThreadId(request.threadId));
    const turn = turns.find((candidate) => String(candidate.requestId) === request.turnId);
    return turn?.toolSteps?.find((step) => step.toolCallId === request.toolCallId)?.connectorApp
      ?.pageDigest;
  }
  const read = dependencies.checkoutConversation;
  if (read === undefined) return undefined;
  const threadId = decodeThreadId(request.threadId);
  let cursor = 0;
  for (;;) {
    const page = await read(windowId, threadId, cursor, CHECKOUT_CONVERSATION_PAGE);
    const turn = page.turns.find((candidate) => String(candidate.operationId) === request.turnId);
    if (turn !== undefined) {
      const step = turn.steps?.find(
        (candidate) => candidate.kind === "tool" && candidate.toolCallId === request.toolCallId,
      );
      return step?.kind === "tool" ? step.connectorApp?.pageDigest : undefined;
    }
    if (!page.hasMore || page.nextCursor <= cursor) return undefined;
    cursor = page.nextCursor;
  }
}
