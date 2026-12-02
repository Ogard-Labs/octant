import { decodeTodoCommand, type TodoCommand } from "@octant/contracts/todos";

/** A quick add held on this device while the list host could not be reached. */
export interface UnsentTodo {
  readonly command: Extract<TodoCommand, { kind: "add-todo" }>;
  readonly title: string;
}

const unsentListeners = new Map<string, Set<() => void>>();

export function subscribeUnsentTodos(listKey: string, listener: () => void): () => void {
  const listeners = unsentListeners.get(listKey) ?? new Set<() => void>();
  listeners.add(listener);
  unsentListeners.set(listKey, listeners);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) unsentListeners.delete(listKey);
  };
}

function notifyUnsentTodos(listKey: string): void {
  for (const listener of unsentListeners.get(listKey) ?? []) listener();
}

export function unsentStorageKey(listKey: string): string {
  return `octant.todos.unsent.v1:${listKey}`;
}

/** Unsent drafts live in this browser's storage only; it may be absent or refuse. */
export function readUnsentTodos(listKey: string): ReadonlyArray<UnsentTodo> {
  try {
    const stored = globalThis.localStorage.getItem(unsentStorageKey(listKey));
    if (stored === null) return [];
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry: unknown) => {
      try {
        const command = decodeTodoCommand(
          typeof entry === "object" && entry !== null && "command" in entry
            ? entry.command
            : undefined,
        );
        return command.kind === "add-todo" ? [{ command, title: command.title }] : [];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

export function writeUnsentTodos(listKey: string, unsent: ReadonlyArray<UnsentTodo>): void {
  try {
    if (unsent.length === 0) globalThis.localStorage.removeItem(unsentStorageKey(listKey));
    else globalThis.localStorage.setItem(unsentStorageKey(listKey), JSON.stringify(unsent));
  } catch {
    // Storage refused: the drafts stay for this page's life.
  }
}

export function holdUnsentTodo(listKey: string, draft: UnsentTodo): ReadonlyArray<UnsentTodo> {
  const stored = readUnsentTodos(listKey);
  const next = stored.some((held) => String(held.command.todoId) === String(draft.command.todoId))
    ? stored
    : [...stored, draft];
  writeUnsentTodos(listKey, next);
  notifyUnsentTodos(listKey);
  return next;
}
