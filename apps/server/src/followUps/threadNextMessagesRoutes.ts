import {
  type NextMessageSuggestionsSetting,
  ThreadRoute,
  ThreadFollowUpSuggestions,
} from "@octant/contracts";
import { nextMessageSuggestionsOn } from "@octant/domain/shell-policy";
import { Schema } from "effect";
import { principalIsDirectlyPaired } from "../clientPrincipal";
import { readPrincipalRouteContext } from "../principalRouteContext";
import type { ThreadReadAuthority } from "../threadReadAuthority";
import type { ThreadFollowUpSuggestionStore } from "./threadFollowUpSuggestionStore";

const isMode = Schema.is(ThreadRoute);
const isThreadId = Schema.is(ThreadFollowUpSuggestions.fields.threadId);

/** A paired device has no open host window. Apply the transcript's Open check to this read alone. */
export function createThreadNextMessagesRoutes(deps: {
  readonly authorize: ThreadReadAuthority;
  readonly store: Pick<ThreadFollowUpSuggestionStore, "read">;
  readonly settings: () => NextMessageSuggestionsSetting | undefined;
}) {
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== "/api/thread-next-messages") return undefined;
    const respond = (body: unknown, status = 200) =>
      Response.json(body, { status, headers: { "cache-control": "no-store" } });
    if (request.method !== "GET") return respond({ error: "Method not allowed." }, 405);
    const context = readPrincipalRouteContext(request);
    if (context === undefined) return respond({ error: "A paired device is required." }, 401);
    if (!principalIsDirectlyPaired(context.principal))
      return respond({ error: "A paired device is required." }, 403);
    const mode = url.searchParams.get("mode");
    const threadId = url.searchParams.get("threadId");
    if (url.searchParams.size !== 2 || !isMode(mode) || !isThreadId(threadId))
      return respond({ error: "Invalid thread." }, 400);
    const thread = await deps.authorize(context.scopeId, { mode, threadId });
    if (thread.kind !== "readable" || request.signal.aborted || context.abortSignal?.aborted)
      return respond({ error: "Thread is unavailable." }, 403);

    // The store retires predictions on send. A mode switched off since the
    // reply must also hide a prediction already in the journal.
    const view = nextMessageSuggestionsOn({ nextMessageSuggestions: deps.settings() }, mode)
      ? deps.store.read(threadId)
      : undefined;
    const prediction =
      view?.nextMessage !== undefined &&
      !view.dismissed &&
      view.mode === mode &&
      view.threadId === threadId &&
      (view.projectId ?? null) === thread.projectId
        ? {
            turnId: view.followUps.turnId,
            messages: [view.nextMessage, ...(view.nextMessageAlternatives ?? [])],
          }
        : null;
    return respond({ mode, threadId, prediction });
  };
}
