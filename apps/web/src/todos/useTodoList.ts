import type { ComposerStashTodo } from "../composer/composerStashDraft";
import { samePollingData } from "../polling/samePollingData";
import {
  TodoClientFailure,
  type TodoClient,
  type TodoChangeCursor,
} from "@octant/client-runtime/todo-client";
import type { TodoCommand, TodoListView, TodoRefused } from "@octant/contracts/todos";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { waitForReconnect } from "../lib/waitForReconnect";

export type TodoListRead =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly view: TodoListView }
  /** Only transient failures keep a previously authorized view on screen. */
  | { readonly status: "failed"; readonly message: string; readonly view?: TodoListView };

export type TodoChangeOutcome =
  | { readonly status: "saved" }
  | { readonly status: "refused"; readonly refusal: TodoRefused }
  | { readonly status: "failed"; readonly message: string };

export interface TodoList {
  readonly read: TodoListRead;
  readonly change: (command: TodoCommand) => Promise<TodoChangeOutcome>;
}

/**
 * Other windows and the person's phone change the list too. The host's change
 * feed says so, and the list is read again on each change; the slow read while
 * the window is visible covers a feed that dropped and is reconnecting.
 */
const REREAD_MS = 30_000;

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.length > 0 ? error.message : fallback;
}

function lostAccess(error: unknown): boolean {
  return (
    error instanceof TodoClientFailure &&
    (error.status === 401 || error.status === 403 || error.status === 409)
  );
}

/** The person's to-do list on this host, shared by the sidebar badge and the To-dos page. */
export function useTodoList(
  client: TodoClient | undefined,
  /** The host's to-do change count; a new value reads the list again. */
  revision?: number,
  where?: {
    /** Names the list host; a new one is a different list, read from nothing. */
    readonly key: string;
    /** The list, its badge or a draft from a to-do is in use. */
    readonly active?: boolean;
    /**
     * Set while the list host cannot be reached: the last list read stays on
     * screen with this reason, and no change is sent.
     */
    readonly unreachable?: string;
    /** Losing a pairing also invalidates the cached rows and any pending answers. */
    readonly unpaired?: boolean;
    readonly waitForChange?: (
      cursor: TodoChangeCursor | undefined,
      signal: AbortSignal,
    ) => Promise<TodoChangeCursor & { readonly changed: boolean }>;
  },
): TodoList & { readonly canRestore: (source: ComposerStashTodo) => Promise<boolean> } {
  const [read, setRead] = useState<TodoListRead>({ status: "loading" });
  const key = where?.unpaired ? `unpaired:${where.key}` : where?.key;
  const unreachable = where?.unreachable;
  const shownKey = useRef(key);
  // Bumped with each list host, so an answer from the previous one is dropped.
  const generation = useRef(0);
  if (shownKey.current !== key) {
    generation.current += 1;
    // Render-time reset: the list of the previous host must not be drawn,
    // even for one frame, under the new one.
    shownKey.current = key;
    setRead({ status: "loading" });
  }
  useEffect(() => {
    if (unreachable === undefined) return;
    setRead((current) =>
      current.status === "loading"
        ? { status: "failed", message: unreachable }
        : current.status === "ready"
          ? { status: "failed", message: unreachable, view: current.view }
          : { ...current, message: unreachable },
    );
  }, [unreachable, key]);
  // A read that started before a change answered must not put the older list
  // back: each change's answer is the list as the host left it.
  const changes = useRef(0);

  const forgetList = useCallback((message: string) => {
    generation.current += 1;
    setRead({ status: "failed", message });
  }, []);

  const refresh = useCallback(
    async (signal: AbortSignal) => {
      if (client === undefined || unreachable !== undefined) return;
      const before = changes.current;
      const readFrom = generation.current;
      try {
        const view = await client.read(signal);
        if (!signal.aborted && generation.current === readFrom && changes.current === before) {
          setRead((current) =>
            current.status === "ready" && samePollingData(current.view, view)
              ? current
              : { status: "ready", view },
          );
        }
      } catch (error) {
        if (signal.aborted || generation.current !== readFrom) return;
        const message = messageOf(error, "The to-do list could not be read.");
        if (lostAccess(error)) {
          forgetList(message);
          return;
        }
        setRead((current) =>
          current.status === "loading"
            ? { status: "failed", message }
            : current.status === "ready"
              ? { status: "failed", message, view: current.view }
              : { ...current, message },
        );
      }
    },
    [client, unreachable, forgetList],
  );
  const [remoteRevision, setRemoteRevision] = useState(0);
  const active = where?.active !== false && client !== undefined;
  useVisibleRefresh(active ? refresh : undefined, (revision ?? 0) + remoteRevision, REREAD_MS);
  const waitForChange = active ? where?.waitForChange : undefined;
  useEffect(() => {
    if (waitForChange === undefined || unreachable !== undefined) return;
    const controller = new AbortController();
    void (async () => {
      let cursor: TodoChangeCursor | undefined;
      while (!controller.signal.aborted) {
        try {
          const result = await waitForChange(cursor, controller.signal);
          if (controller.signal.aborted) return;
          cursor = result;
          if (result.changed) {
            setRemoteRevision((current) => current + 1);
            await waitForReconnect(controller.signal, 100);
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          const refused = lostAccess(error);
          if (refused) forgetList(messageOf(error, "The to-do list could not be read."));
          cursor = undefined;
          await waitForReconnect(controller.signal, refused ? REREAD_MS : 1000);
        }
      }
    })();
    return () => controller.abort();
  }, [waitForChange, unreachable, forgetList]);

  // Thread creation may finish after the original list or pairing has gone.
  // Bind the callback to that generation before the caller starts its work.
  const sentTo = generation.current;
  const change = useCallback(
    async (command: TodoCommand): Promise<TodoChangeOutcome> => {
      if (client === undefined || unreachable !== undefined) {
        return { status: "failed", message: unreachable ?? "To-dos are not available." };
      }
      if (generation.current !== sentTo) {
        return { status: "failed", message: "The list or its pairing changed. Try again." };
      }
      try {
        const result = await client.change(command);
        if (generation.current !== sentTo) {
          return { status: "failed", message: "The list moved while this change was sent." };
        }
        if (result.kind === "todo-refused") {
          if (result.reason === "unauthorized" || result.reason === "kept-elsewhere") {
            forgetList(result.message);
          } else if (result.reason === "changed-elsewhere") {
            // The answer to a stale edit is the list as it is now.
            void refresh(new AbortController().signal);
          }
          return { status: "refused", refusal: result };
        }
        changes.current += 1;
        setRead({ status: "ready", view: result });
        return { status: "saved" };
      } catch (error) {
        const message = messageOf(error, "The to-do could not be saved.");
        if (generation.current === sentTo && lostAccess(error)) forgetList(message);
        return { status: "failed", message };
      }
    },
    [client, refresh, unreachable, forgetList, sentTo],
  );

  // A saved draft can be restored even when no sidebar badge keeps a list hot.
  // Validate its source on demand and never borrow another host's reply.
  const canRestore = useCallback(
    async (source: ComposerStashTodo) => {
      if (client === undefined || unreachable !== undefined || generation.current !== sentTo)
        return false;
      try {
        const view = active && read.status === "ready" ? read.view : await client.read();
        return (
          generation.current === sentTo &&
          view.hostId === source.listHostId &&
          view.todos.some((todo) => todo.id === source.todoId && todo.state === "open")
        );
      } catch (error) {
        if (generation.current === sentTo && lostAccess(error)) {
          forgetList(messageOf(error, "The to-do list could not be read."));
        }
        return false;
      }
    },
    [active, client, forgetList, read, sentTo, unreachable],
  );
  return useMemo(() => ({ read, change, canRestore }), [read, change, canRestore]);
}
