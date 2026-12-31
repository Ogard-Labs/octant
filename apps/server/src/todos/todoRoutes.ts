import {
  SAVED_NOTE_TEXT_MAX_CHARACTERS,
  decodeSavedNoteCommand,
  type SavedNoteCommand,
  type SavedNoteResult,
} from "@octant/contracts/saved-notes";
import {
  TODO_MAX_PROJECTS,
  TODO_MAX_TAGS,
  TODO_PROJECT_NAME_MAX_CHARACTERS,
  TODO_TAG_MAX_CHARACTERS,
  TODO_TITLE_MAX_CHARACTERS,
  decodeTodoCommand,
  decodeTodoListHostCommand,
  decodeTodoResult,
  type TodoListHostCommand,
  type TodoCommand,
  type TodoResult,
} from "@octant/contracts/todos";
import { principalActsAsHostPerson } from "../clientPrincipal";
import { ConcurrencyConflict } from "../persistence/journalErrors";
import { eventActorForPrincipal } from "../principalEventActor";
import { authenticateRoutePrincipal } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { TodoStore } from "./todoStore";
import type { MachineChangeFeed } from "../machineChangeFeed";
import { MachineChangeEpoch } from "@octant/contracts/machine-changes";
import { Schema } from "effect";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
/** A full to-do: notes at their bound, every Project and tag, with room for the JSON around them. */
const BODY_LIMIT = 32_768;
/**
 * A full note, every field at its bound and every character written as a
 * six-character escape, with room for the ids and the JSON around them.
 */
const NOTE_BODY_LIMIT =
  6 *
    (SAVED_NOTE_TEXT_MAX_CHARACTERS +
      TODO_TITLE_MAX_CHARACTERS +
      TODO_MAX_PROJECTS * TODO_PROJECT_NAME_MAX_CHARACTERS +
      TODO_MAX_TAGS * TODO_TAG_MAX_CHARACTERS) +
  8_192;
export const TODOS_PATH = "/api/todos";
export const TODO_CHANGES_PATH = "/api/todos/changes";
export const TODO_COMMAND_PATH = "/api/todos/commands";
export const SAVED_NOTES_PATH = "/api/todos/notes";
export const SAVED_NOTE_COMMAND_PATH = "/api/todos/notes/commands";
/**
 * Which host keeps the list. Served to this host's own windows: the private
 * listener does not forward it, so a paired device cannot move the list.
 */
export const TODO_LIST_HOST_PATH = "/api/todos/list-host";

function corsHeaders(origin: string | null): Record<string, string> {
  return loopbackCorsHeaders(origin, METHODS, HEADERS);
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

function refusal(reason: "malformed" | "unauthorized" | "changed-elsewhere", message: string) {
  return decodeTodoResult({ kind: "todo-refused", reason, message });
}

function statusFor(result: TodoResult | SavedNoteResult): number {
  if (result.kind !== "todo-refused") return 200;
  if (result.reason === "not-found") return 404;
  return 409;
}

export interface TodoRouteDependencies {
  readonly feed: Pick<MachineChangeFeed, "head" | "epoch" | "subscribe">;
  readonly store: Pick<
    TodoStore,
    "read" | "change" | "readNotes" | "changeNotes" | "listHost" | "chooseListHost"
  >;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
}

/**
 * The person's to-do list, and the notes and prompts beside it. A window on this host and a device the host's
 * own person paired are that person and may read and change it. Every other
 * caller is refused, a read included: an unproved device, a peer
 * host, and an agent grant's session act for someone other than the person,
 * and the list is the person's own words.
 */
export function createTodoRouteHandler(dependencies: TodoRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const forNotes = url.pathname === SAVED_NOTES_PATH || url.pathname === SAVED_NOTE_COMMAND_PATH;
    if (
      !forNotes &&
      url.pathname !== TODOS_PATH &&
      url.pathname !== TODO_COMMAND_PATH &&
      url.pathname !== TODO_CHANGES_PATH &&
      url.pathname !== TODO_LIST_HOST_PATH
    ) {
      return undefined;
    }
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return json({ error: "To-do requests must use loopback." }, 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    let principal;
    try {
      principal = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      }).principal;
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return json({ error: error.message }, error.category === "invalid" ? 400 : 401, origin);
      }
      throw error;
    }
    if (!principalActsAsHostPerson(principal)) {
      return json(
        refusal(
          "unauthorized",
          `${forNotes ? "Your notes and prompts" : "The to-do list"} can be seen and changed only by you, from a window on this computer or a device you paired.`,
        ),
        403,
        origin,
      );
    }
    if (url.pathname === TODO_CHANGES_PATH && request.method === "GET") {
      const after = url.searchParams.get("afterSequence");
      const epoch = url.searchParams.get("epoch");
      if (after === null && epoch === null && url.searchParams.size === 0) {
        return json(
          { changed: true, sequence: dependencies.feed.head(), epoch: dependencies.feed.epoch() },
          200,
          origin,
        );
      }
      const sequence = Number(after);
      if (
        after === null ||
        epoch === null ||
        url.searchParams.size !== 2 ||
        !Number.isSafeInteger(sequence) ||
        sequence < 0 ||
        !Schema.is(MachineChangeEpoch)(epoch)
      ) {
        return json({ error: "To-do change cursor is invalid." }, 400, origin);
      }
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]);
      let cursor = sequence;
      for await (const frame of dependencies.feed.subscribe({
        afterSequence: sequence,
        epoch,
        signal,
      })) {
        cursor = frame.sequence;
        if (frame.kind === "snapshot-required" || frame.topics.includes("todos")) {
          return json(
            { changed: true, sequence: frame.sequence, epoch: dependencies.feed.epoch() },
            200,
            origin,
          );
        }
      }
      return json(
        { changed: false, sequence: cursor, epoch: dependencies.feed.epoch() },
        200,
        origin,
      );
    }
    if (url.pathname === TODO_LIST_HOST_PATH) {
      if (request.method === "GET") return json(dependencies.store.listHost(), 200, origin);
      if (request.method !== "POST") {
        return json({ error: "To-do route is not found." }, 404, origin);
      }
      let command: TodoListHostCommand;
      try {
        const text = await request.text();
        if (text.length > BODY_LIMIT) return json({ error: "Request is too large." }, 413, origin);
        command = decodeTodoListHostCommand(JSON.parse(text) as unknown);
      } catch {
        return json(refusal("malformed", "That list host choice is not valid."), 400, origin);
      }
      try {
        const result = dependencies.store.chooseListHost(
          command,
          eventActorForPrincipal(principal),
        );
        return json(result, result.kind === "todo-list-host" ? 200 : 409, origin);
      } catch (error) {
        if (error instanceof ConcurrencyConflict) {
          return json(
            refusal("changed-elsewhere", "The choice changed while saving. Reload and try again."),
            409,
            origin,
          );
        }
        throw error;
      }
    }
    if (url.pathname === TODOS_PATH && request.method === "GET") {
      const result = dependencies.store.read();
      return json(result, statusFor(result), origin);
    }
    if (url.pathname === TODO_COMMAND_PATH && request.method === "POST") {
      let command: TodoCommand;
      try {
        const text = await request.text();
        if (text.length > BODY_LIMIT) return json({ error: "Request is too large." }, 413, origin);
        command = decodeTodoCommand(JSON.parse(text) as unknown);
      } catch {
        return json(refusal("malformed", "That change to a to-do is not valid."), 400, origin);
      }
      let result: TodoResult;
      try {
        result = dependencies.store.change(command, eventActorForPrincipal(principal));
      } catch (error) {
        if (error instanceof ConcurrencyConflict) {
          return json(
            refusal("changed-elsewhere", "The list changed while saving. Reload it and try again."),
            409,
            origin,
          );
        }
        throw error;
      }
      return json(result, statusFor(result), origin);
    }
    if (url.pathname === SAVED_NOTES_PATH && request.method === "GET") {
      const result = dependencies.store.readNotes();
      return json(result, statusFor(result), origin);
    }
    if (url.pathname === SAVED_NOTE_COMMAND_PATH && request.method === "POST") {
      let command: SavedNoteCommand;
      try {
        const text = await request.text();
        if (text.length > NOTE_BODY_LIMIT) {
          return json({ error: "Request is too large." }, 413, origin);
        }
        command = decodeSavedNoteCommand(JSON.parse(text) as unknown);
      } catch {
        return json(
          refusal("malformed", "That change to a note or prompt is not valid."),
          400,
          origin,
        );
      }
      let result: SavedNoteResult;
      try {
        result = dependencies.store.changeNotes(command, eventActorForPrincipal(principal));
      } catch (error) {
        if (error instanceof ConcurrencyConflict) {
          return json(
            refusal("changed-elsewhere", "The list changed while saving. Reload it and try again."),
            409,
            origin,
          );
        }
        throw error;
      }
      return json(result, statusFor(result), origin);
    }
    return json({ error: "To-do route is not found." }, 404, origin);
  };
}
