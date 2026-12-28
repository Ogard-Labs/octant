import type { EventActor } from "@octant/contracts";
import {
  decodeActivateNativeHarnessFollowUp,
  decodeDismissThreadFollowUps,
  MAX_FOLLOW_UP_LINEAGE_LINKS,
  decodeNativeHarnessFollowUpPreview,
  type MessageSender,
  type NativeHarnessFollowUpActivationResult,
  type NativeHarnessFollowUpCreation,
  type NativeHarnessFollowUpDelivery,
  type ThreadRoute,
  type ThreadFollowUpSuggestions,
} from "@octant/contracts";
import type { SideTaskHereOutcome } from "../sideTasks/sideTaskStart";
import { eventActorForPrincipal } from "../principalEventActor";
import { authenticateRouteWindowId, readPrincipalRouteContext } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import {
  previewFollowUpCreation,
  type FollowUpCreationOutcome,
} from "./followUpSuggestionCreation";
import type { ThreadFollowUpSuggestionStore } from "./threadFollowUpSuggestionStore";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
const PREFIX = "/api/follow-up-suggestions/";

export interface FollowUpSuggestionActionDependencies {
  readonly store: Pick<
    ThreadFollowUpSuggestionStore,
    "read" | "activate" | "activation" | "dismiss" | "links"
  > &
    Partial<Pick<ThreadFollowUpSuggestionStore, "updateActivation" | "releaseActivation">>;
  /**
   * Creates what a confirmed follow-up names, on the confirming window. Absent
   * on a host that only records the activation.
   */
  readonly createFollowUp?: (input: {
    readonly windowId: string;
    readonly view: ThreadFollowUpSuggestions;
    readonly creation: NativeHarnessFollowUpCreation;
  }) => Promise<FollowUpCreationOutcome>;
  /**
   * Sends the suggestion's prompt as the first turn on a newly created thread,
   * on the confirming window. False when it did not go out (the UI keeps the
   * prompt in the new thread's composer as a fallback).
   */
  readonly sendTurn?: (input: {
    readonly windowId: string;
    readonly mode: ThreadRoute;
    readonly threadId: string;
    readonly prompt: string;
    /** The suggesting thread, whose agent wrote the prompt the person chose. */
    readonly sender: MessageSender;
  }) => Promise<boolean>;
  /**
   * Gives the suggestion's prompt to the offering thread itself: its next turn
   * when idle, or its message queue behind the turn that is running.
   */
  readonly continueHere?: (input: {
    readonly windowId: string;
    readonly mode: ThreadRoute;
    readonly threadId: string;
    readonly prompt: string;
    /** This thread itself, whose agent wrote the prompt the person chose. */
    readonly sender: MessageSender;
  }) => Promise<SideTaskHereOutcome>;
}

export interface FollowUpSuggestionRouteDependencies extends FollowUpSuggestionActionDependencies {
  readonly windowAuthorityStore: WindowAuthorityStore;
  /** Whether this window may read the thread and act on it; never a body field. */
  readonly authorizeThread: (input: {
    readonly threadId: string;
    readonly windowId: string;
  }) => boolean | Promise<boolean>;
  /**
   * Whether this window may list a thread in its sidebar, which unlike
   * `authorizeThread` does not need the thread open. Lineage asks this first
   * and falls back to `authorizeThread`.
   */
  readonly authorizeListing?: (input: {
    readonly threadId: string;
    readonly windowId: string;
  }) => boolean | Promise<boolean>;
  readonly now?: () => number;
}

/**
 * A suggestion's prompt is the suggesting agent's text. The person chose it by
 * a card that cuts it at two lines, so the record does not say they confirmed it.
 */
function suggestedBy(threadId: string): MessageSender {
  return { kind: "thread", threadId };
}

/** Suggestions whose thread is being created right now, so a repeat waits its turn and is refused. */
const activating = new Set<string>();

/**
 * Previews or activates one suggestion, or dismisses the set, on a thread the
 * caller is already authorized for. Activation refuses a repeat before anything is created,
 * then creates through the mode's ordinary command and only then records
 * the decision, so a refused creation leaves the chip available.
 */
export async function settleFollowUpSuggestion(
  dependencies: FollowUpSuggestionActionDependencies,
  input: {
    readonly threadId: string;
    readonly windowId: string;
    readonly action: string;
    readonly body: unknown;
    /** Who took the suggestion, from the authenticated request. */
    readonly actor?: EventActor;
  },
): Promise<{ readonly status: number; readonly body: unknown }> {
  if (input.action === "dismiss") return dismissFollowUps(dependencies, input);
  const view = dependencies.store.read(input.threadId);
  const record = (input.body ?? {}) as Record<string, unknown>;
  const suggestion = view?.followUps.suggestions.find(
    (entry) => String(entry.id) === String(record.suggestionId),
  );
  if (view === undefined || suggestion === undefined) {
    return {
      status: 404,
      body: refused(String(record.suggestionId ?? ""), "suggestion-not-found"),
    };
  }
  if (input.action === "preview") {
    const created = previewFollowUpCreation(view, suggestion);
    if (created === undefined) {
      return { status: 409, body: refused(String(suggestion.id), "target-unavailable") };
    }
    return {
      status: 200,
      body: { preview: decodeNativeHarnessFollowUpPreview({ suggestion, wouldCreate: created }) },
    };
  }
  if (input.action !== "activate") {
    return { status: 404, body: { error: "Unknown follow-up action." } };
  }
  let activation;
  try {
    activation = decodeActivateNativeHarnessFollowUp(input.body);
  } catch {
    return {
      status: 400,
      body: { error: "Follow-up activation requires an explicit confirmation." },
    };
  }
  const created = previewFollowUpCreation(view, suggestion, activation.target);
  if (created === undefined) {
    return { status: 409, body: refused(String(suggestion.id), "target-unavailable") };
  }
  // Refuse a repeat while the first request is still creating or sending the
  // prompt, before reading `store.activation`, so a concurrent retry never
  // observes an in-flight record whose `sent` outcome is not yet known.
  const activationKey = `${input.threadId}:${String(suggestion.id)}`;
  if (activating.has(activationKey)) {
    return { status: 409, body: refused(String(suggestion.id), "already-activated") };
  }
  // A confirmation retried after its answer was lost gets that same answer,
  // without creating a second thread or sending the prompt twice.
  const previous = dependencies.store.activation(input.threadId, String(suggestion.id));
  if (previous !== undefined) {
    return {
      status: 200,
      body: activated(suggestion.id, previous.created, previous.sent, previous.delivery),
    };
  }
  if (
    view.dismissed === true ||
    (view.dismissedFollowUpIds ?? []).some((id) => String(id) === String(suggestion.id))
  ) {
    return { status: 404, body: refused(String(suggestion.id), "suggestion-not-found") };
  }
  if (view.activatedFollowUpIds.some((id) => String(id) === String(suggestion.id))) {
    return { status: 409, body: refused(String(suggestion.id), "already-activated") };
  }
  activating.add(activationKey);
  try {
    if (created.kind === "same-thread") {
      if (activation.send !== false && dependencies.continueHere !== undefined) {
        // Durably claim before dispatch, matching `continueSideTaskHere`: a
        // crash or lost response after dispatch must never leave the card open
        // to send a second copy, and a journal failure before dispatch sends
        // nothing.
        let claimed: "activated" | "suggestion-not-found" | "already-activated";
        try {
          claimed = dependencies.store.activate(
            input.threadId,
            activation.suggestionId,
            created,
            input.actor,
            { sent: true, delivery: "unconfirmed" },
          );
        } catch {
          const result: NativeHarnessFollowUpActivationResult = {
            kind: "follow-up-refused",
            suggestionId: suggestion.id,
            reason: "target-unavailable",
            message:
              "The host could not record this action. Nothing was sent. Try again when storage is available.",
          };
          return { status: 409, body: result };
        }
        if (claimed !== "activated") {
          return { status: 409, body: refused(String(suggestion.id), "already-activated") };
        }
        const delivered = await dependencies
          .continueHere({
            windowId: input.windowId,
            mode: view.mode,
            threadId: String(view.threadId),
            prompt: suggestion.prompt,
            sender: suggestedBy(String(view.threadId)),
          })
          .catch((): SideTaskHereOutcome => ({ kind: "unconfirmed" }));
        if (delivered.kind === "unconfirmed") {
          return { status: 200, body: activated(suggestion.id, created, true, "unconfirmed") };
        }
        if (delivered.kind === "refused") {
          try {
            const released = dependencies.store.releaseActivation?.(
              input.threadId,
              activation.suggestionId,
              input.actor,
            );
            if (released !== "released") {
              return { status: 200, body: activated(suggestion.id, created, true, "unconfirmed") };
            }
          } catch {
            return { status: 200, body: activated(suggestion.id, created, true, "unconfirmed") };
          }
          const result: NativeHarnessFollowUpActivationResult = {
            kind: "follow-up-refused",
            suggestionId: suggestion.id,
            reason: "target-unavailable",
            message: delivered.message,
          };
          return { status: 409, body: result };
        }
        try {
          const updated = dependencies.store.updateActivation?.(
            input.threadId,
            activation.suggestionId,
            { sent: true, delivery: delivered.kind },
            input.actor,
          );
          if (updated === "not-found") {
            return { status: 200, body: activated(suggestion.id, created, true, "unconfirmed") };
          }
        } catch {
          return { status: 200, body: activated(suggestion.id, created, true, "unconfirmed") };
        }
        return {
          status: 200,
          body: activated(suggestion.id, created, true, delivered.kind),
        };
      }
      const sent = activation.send === false ? false : undefined;
      dependencies.store.activate(
        input.threadId,
        activation.suggestionId,
        created,
        input.actor,
        sent === undefined ? undefined : { sent },
      );
      return { status: 200, body: activated(suggestion.id, created, sent) };
    }
    const creation: FollowUpCreationOutcome =
      dependencies.createFollowUp === undefined
        ? { kind: "created", created, onSuggestingModel: true }
        : await dependencies.createFollowUp({ windowId: input.windowId, view, creation: created });
    if (creation.kind === "refused") {
      const result: NativeHarnessFollowUpActivationResult = {
        kind: "follow-up-refused",
        suggestionId: suggestion.id,
        reason: "target-unavailable",
        message: creation.message,
      };
      return { status: 409, body: result };
    }
    const sendTurn = dependencies.sendTurn;
    const targetThreadId =
      creation.created.kind === "same-thread" ? undefined : creation.created.threadId;
    const targetMode = creation.created.kind === "same-thread" ? undefined : creation.created.mode;
    const willAttemptSend =
      activation.send !== false &&
      sendTurn !== undefined &&
      targetThreadId !== undefined &&
      targetMode !== undefined;
    const canSend = willAttemptSend && creation.onSuggestingModel;
    const initialOutcome = canSend
      ? ({ sent: true, delivery: "unconfirmed" } as const)
      : willAttemptSend || activation.send === false
        ? ({ sent: false } as const)
        : undefined;
    // A later reply may have replaced the set while the thread was being
    // created. The thread exists either way, so the person still gets it; the
    // activation is recorded before sending so a retry never creates a second
    // thread, and an unconfirmed send outcome survives an interrupted dispatch.
    const recorded = dependencies.store.activate(
      input.threadId,
      activation.suggestionId,
      creation.created,
      input.actor,
      initialOutcome,
    );
    if (willAttemptSend) {
      if (recorded !== "activated" || !creation.onSuggestingModel) {
        return { status: 200, body: activated(suggestion.id, creation.created, false) };
      }
      // Sending is only for the model the person saw on the card, and only
      // while the journal agrees the suggestion is the one being started.
      const sendOutcome: "sent" | "not-sent" | "unconfirmed" = await sendTurn({
        windowId: input.windowId,
        mode: targetMode,
        threadId: targetThreadId,
        prompt: suggestion.prompt,
        sender: suggestedBy(input.threadId),
      }).then(
        (ok) => (ok ? "sent" : "not-sent"),
        () => "unconfirmed",
      );
      if (sendOutcome === "unconfirmed") {
        return {
          status: 200,
          body: activated(suggestion.id, creation.created, true, "unconfirmed"),
        };
      }
      const finalOutcome =
        sendOutcome === "sent"
          ? ({ sent: true, delivery: "sent" } as const)
          : ({ sent: false } as const);
      try {
        const updated = dependencies.store.updateActivation?.(
          input.threadId,
          activation.suggestionId,
          finalOutcome,
          input.actor,
        );
        if (updated === "not-found") {
          return {
            status: 200,
            body: activated(suggestion.id, creation.created, true, "unconfirmed"),
          };
        }
      } catch {
        return {
          status: 200,
          body: activated(suggestion.id, creation.created, true, "unconfirmed"),
        };
      }
      return {
        status: 200,
        body: activated(
          suggestion.id,
          creation.created,
          finalOutcome.sent,
          "delivery" in finalOutcome ? finalOutcome.delivery : undefined,
        ),
      };
    }
    return {
      status: 200,
      body: activated(suggestion.id, creation.created, initialOutcome?.sent),
    };
  } finally {
    activating.delete(activationKey);
  }
}

function dismissFollowUps(
  dependencies: FollowUpSuggestionActionDependencies,
  input: { readonly threadId: string; readonly body: unknown; readonly actor?: EventActor },
): { readonly status: number; readonly body: unknown } {
  let dismissal;
  try {
    dismissal = decodeDismissThreadFollowUps(input.body);
  } catch {
    return { status: 400, body: { error: "Dismissing follow-ups requires the set's turn." } };
  }
  if (dismissal.suggestionId !== undefined) {
    // An activation in flight owns the suggestion; skipping under it would
    // journal a dismissal for a thread or turn that is about to exist.
    if (activating.has(`${input.threadId}:${String(dismissal.suggestionId)}`)) {
      return { status: 409, body: refused(String(dismissal.suggestionId), "already-activated") };
    }
  } else {
    const threadPrefix = `${input.threadId}:`;
    for (const key of activating) {
      if (key.startsWith(threadPrefix)) {
        return {
          status: 409,
          body: refused(key.slice(threadPrefix.length), "already-activated"),
        };
      }
    }
  }
  const outcome = dependencies.store.dismiss(
    input.threadId,
    String(dismissal.turnId),
    input.actor,
    dismissal.suggestionId,
  );
  return outcome === "dismissed"
    ? { status: 200, body: { dismissed: true } }
    : // A refusal, like an unknown suggestion's: a window reads it as a set a
      // newer reply replaced and keeps its own hide, where a bare error would
      // put the cards back and say the dismissal failed.
      {
        status: 404,
        body: {
          kind: "follow-up-refused",
          reason: "suggestion-not-found",
          message: "Those follow-up suggestions are no longer offered.",
        },
      };
}

function activated(
  suggestionId: NativeHarnessFollowUpActivationResult["suggestionId"],
  created: NativeHarnessFollowUpCreation,
  sent?: boolean,
  delivery?: NativeHarnessFollowUpDelivery,
): NativeHarnessFollowUpActivationResult {
  return {
    kind: "follow-up-activated",
    suggestionId,
    created,
    ...(sent === undefined ? {} : { sent }),
    ...(delivery === undefined ? {} : { delivery }),
  };
}

function corsHeaders(origin: string | null): Record<string, string> {
  return loopbackCorsHeaders(origin, METHODS, HEADERS);
}

function json(data: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

/**
 * A thread's follow-up suggestions on every provider: read them, preview what
 * one would create, activate it with an explicit confirmation, or dismiss the
 * set.
 */
export function createFollowUpSuggestionRouteHandler(
  dependencies: FollowUpSuggestionRouteDependencies,
) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(PREFIX)) return undefined;
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return json({ error: "Follow-up suggestion requests must use loopback." }, 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    let windowId: string;
    try {
      windowId = authenticateRouteWindowId({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return json({ error: "Follow-up suggestion request is unauthorized." }, 401, origin);
      }
      return json({ error: "Follow-up suggestion request is invalid." }, 400, origin);
    }
    const [threadId = "", action = ""] = url.pathname.slice(PREFIX.length).split("/");
    if (threadId === LINEAGE && action === "") {
      const [body, status] = await lineage(dependencies, request, windowId);
      return json(body, status, origin);
    }
    if (threadId.length === 0) return json({ error: "Thread id is required." }, 400, origin);
    if (!(await dependencies.authorizeThread({ threadId, windowId }))) {
      return json({ error: "Follow-up suggestion request is unauthorized." }, 403, origin);
    }
    if (request.method === "GET" && action === "") {
      return json({ suggestions: dependencies.store.read(threadId) ?? null }, 200, origin);
    }
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, origin);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Follow-up suggestion body must be valid JSON." }, 400, origin);
    }
    const settled = await settleFollowUpSuggestion(dependencies, {
      threadId,
      windowId,
      action,
      body,
      actor: eventActorForPrincipal(readPrincipalRouteContext(request)?.principal),
    });
    return json(settled.body, settled.status, origin);
  };
}

const LINEAGE = "lineage";

/**
 * Which thread each started follow-up came from. A link is answered only when
 * this window may read both threads, so the answer never names a thread the
 * window cannot open.
 */
async function lineage(
  dependencies: FollowUpSuggestionRouteDependencies,
  request: Request,
  windowId: string,
): Promise<readonly [unknown, number]> {
  if (request.method !== "GET") return [{ error: "Method not allowed." }, 405];
  return [{ links: await readableFollowUpLinks(dependencies, windowId) }, 200];
}

/** The newest follow-up links whose child and parent this window may both read. */
export async function readableFollowUpLinks(
  dependencies: Pick<
    FollowUpSuggestionRouteDependencies,
    "store" | "authorizeThread" | "authorizeListing"
  >,
  windowId: string,
): Promise<ReadonlyArray<{ readonly threadId: string; readonly parentThreadId: string }>> {
  const readable = async (threadId: string) =>
    (await dependencies.authorizeListing?.({ threadId, windowId })) === true ||
    (await dependencies.authorizeThread({ threadId, windowId }));
  const links = [];
  for (const link of dependencies.store.links()) {
    if (links.length >= MAX_FOLLOW_UP_LINEAGE_LINKS) break;
    const both = (await readable(link.threadId)) && (await readable(link.parentThreadId));
    if (both) links.push(link);
  }
  return links;
}

function refused(
  suggestionId: string,
  reason: Extract<NativeHarnessFollowUpActivationResult, { kind: "follow-up-refused" }>["reason"],
): NativeHarnessFollowUpActivationResult {
  return {
    kind: "follow-up-refused",
    suggestionId: suggestionId as never,
    reason,
    message: `The follow-up was refused: ${reason}.`,
  };
}
