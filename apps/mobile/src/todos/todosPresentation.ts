import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { MobileInboxRow } from "@octant/client-runtime";
import {
  TODO_TITLE_MAX_CHARACTERS,
  decodeTodoCommand,
  type Todo,
  type TodoCommand,
  type TodoListView,
} from "@octant/contracts/todos";
import { t } from "../language/translate";

export interface MobileTodoQuickAddDraft {
  readonly id: string;
  readonly text: string;
}

export function mobileTodoDraftAfterHostChange(
  draft: MobileTodoQuickAddDraft,
  nextId: string,
): MobileTodoQuickAddDraft {
  return { id: nextId, text: draft.text };
}

export function mobileTodoViewForRead(result: {
  readonly status: string;
  readonly view?: TodoListView;
}): TodoListView | undefined {
  return result.status === "loaded" ? result.view : undefined;
}

/** The phone's two sections: what is open, then what was ticked off. */
export interface MobileTodoSections {
  readonly open: ReadonlyArray<Todo>;
  readonly done: ReadonlyArray<Todo>;
}

/** Dropped to-dos stay off the phone, as they stay out of the window's default view. */
export function mobileTodoSections(todos: ReadonlyArray<Todo>): MobileTodoSections {
  return {
    open: todos.filter((todo) => todo.state === "open"),
    done: todos.filter((todo) => todo.state === "done"),
  };
}

/** A list host can name another computer's Project or thread. Match the
 * computer on each link, never the list's address or the saved Project name. */
export function projectTodos(
  todos: ReadonlyArray<Todo>,
  projects: ReadonlyArray<{ readonly hostId: string; readonly projectId: string }>,
  rows: ReadonlyArray<MobileInboxRow>,
) {
  const projectIds = new Set(projects.map((p) => JSON.stringify([p.hostId, p.projectId])));
  const rowKey = (r: Pick<MobileInboxRow, "hostId" | "mode" | "threadId">) =>
    JSON.stringify([r.hostId, r.mode, r.threadId]);
  const byThread = new Map(rows.map((row) => [rowKey(row), row]));
  return todos.flatMap((todo) => {
    if (todo.state !== "open") return [];
    const thread = todo.threads.findLast((link) => byThread.has(rowKey(link)));
    const row = thread && byThread.get(rowKey(thread));
    if (!row && !todo.projects.some((p) => projectIds.has(JSON.stringify([p.hostId, p.projectId]))))
      return [];
    return [{ todo, row }];
  });
}

export function mobileTodoDetail(
  todo: Todo,
  options: { readonly unlinked?: boolean } = {},
): string | undefined {
  const parts = [
    ...todo.projects.map((link) => link.name),
    ...todo.tags.map((tag) => `#${tag}`),
    ...(todo.state !== "open"
      ? []
      : options.unlinked === true
        ? [t("Thread started, not linked")]
        : todo.threads.length > 0
          ? [t("Started")]
          : []),
  ];
  return parts.length === 0 ? undefined : parts.join(" · ");
}

/** One line, newest on top; the phone names the id so a resent add lands once. */
export function mobileQuickAdd(
  text: string,
  todoId: string,
):
  | { readonly status: "ready"; readonly command: TodoCommand }
  | { readonly status: "empty" }
  | { readonly status: "too-long" } {
  const title = text.replace(/\s+/g, " ").trim();
  if (title === "") return { status: "empty" };
  if (title.length > TODO_TITLE_MAX_CHARACTERS) return { status: "too-long" };
  return { status: "ready", command: decodeTodoCommand({ kind: "add-todo", todoId, title }) };
}

export function mobileTickCommand(todo: Todo): TodoCommand {
  return decodeTodoCommand({
    kind: "set-todo-state",
    todoId: todo.id,
    state: todo.state === "done" ? "open" : "done",
  });
}

/** What a Start fills the New thread page with. Nothing starts until the person sends. */
export interface MobileTodoStartDraft {
  readonly prompt: string;
  readonly mode: ThreadRoute;
  readonly projectId?: string;
}

/**
 * The title, and the notes under it, as the prompt. The mode follows the
 * to-do's first Project that lives on the computer new threads go to (a Code
 * Project starts Code, a folder Project starts Work); without one it is a Chat,
 * which the person can still change on the page.
 */
export function mobileTodoStartDraft(
  todo: Todo,
  placement: {
    readonly hostId: string;
    readonly folderProjects: ReadonlyArray<{ readonly projectId: string }>;
    readonly checkoutProjects: ReadonlyArray<{ readonly projectId: string }>;
  },
): MobileTodoStartDraft {
  const prompt = todo.notes === "" ? todo.title : `${todo.title}\n\n${todo.notes}`;
  for (const link of todo.projects) {
    if (String(link.hostId) !== placement.hostId) continue;
    const projectId = String(link.projectId);
    if (placement.checkoutProjects.some((project) => project.projectId === projectId)) {
      return { prompt, mode: THREAD_ROUTE.checkout, projectId };
    }
    if (placement.folderProjects.some((project) => project.projectId === projectId)) {
      return { prompt, mode: THREAD_ROUTE.folder, projectId };
    }
  }
  return { prompt, mode: THREAD_ROUTE.text };
}

/** The thread a Start made, named by the computer that owns it. */
export interface MobileStartedThread {
  readonly hostId: string;
  readonly threadId: string;
  readonly mode: ThreadRoute;
}

export function mobileTodoLinkCommand(todoId: string, thread: MobileStartedThread): TodoCommand {
  return decodeTodoCommand({ kind: "link-todo-thread", todoId, thread });
}
