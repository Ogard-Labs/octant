import type { ComposerStashTodo } from "../composer/composerStashDraft";
import type { TodoClient } from "@octant/client-runtime/todo-client";
import type { TodoCommand, TodoListView } from "@octant/contracts/todos";
import { useCallback, useMemo } from "react";
import {
  useHostList,
  type HostListChangeOutcome,
  type HostListPlace,
  type HostListRead,
  type HostListWords,
} from "./useHostList";

export type TodoListRead = HostListRead<TodoListView>;

export type TodoChangeOutcome = HostListChangeOutcome<TodoListView>;

export interface TodoList {
  readonly read: TodoListRead;
  readonly change: (command: TodoCommand) => Promise<TodoChangeOutcome>;
}

const WORDS: HostListWords = {
  unread: "The to-do list could not be read.",
  unsaved: "The to-do could not be saved.",
  unavailable: "To-dos are not available.",
};

/** The person's to-do list on this host, shared by the sidebar badge and the Notebook page. */
export function useTodoList(
  client: TodoClient | undefined,
  /** The host's to-do change count; a new value reads the list again. */
  revision?: number,
  /** Active while the list, its badge or a draft from a to-do is in use. */
  where?: HostListPlace,
): TodoList & { readonly canRestore: (source: ComposerStashTodo) => Promise<boolean> } {
  const { read, change, current } = useHostList<TodoListView, TodoCommand>(
    client,
    WORDS,
    revision,
    where,
  );
  // A saved draft can be restored even when no sidebar badge keeps a list hot.
  // Validate its source on demand.
  const canRestore = useCallback(
    async (source: ComposerStashTodo) => {
      const view = await current();
      return (
        view !== undefined &&
        view.hostId === source.listHostId &&
        view.todos.some((todo) => todo.id === source.todoId && todo.state === "open")
      );
    },
    [current],
  );
  return useMemo(() => ({ read, change, canRestore }), [read, change, canRestore]);
}
