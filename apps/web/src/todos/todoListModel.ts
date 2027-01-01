import type { FederatedHostLifecycleSnapshot } from "@octant/client-runtime/host-federation-lifecycle";
import type { ProjectId } from "@octant/contracts";
import type { StableHostId } from "@octant/contracts/remote-access";
import {
  TODO_MAX_PROJECTS,
  TODO_PROJECT_NAME_MAX_CHARACTERS,
  TODO_MAX_TAGS,
  TODO_TAG_MAX_CHARACTERS,
  type Todo,
  type TodoProjectLink,
} from "@octant/contracts/todos";

/** A paired computer can be offline and still keep its place in the list. */
export function isPersonalListComputer(
  computer: Pick<FederatedHostLifecycleSnapshot, "kind" | "state">,
): boolean {
  return (
    computer.kind === "remote" &&
    computer.state !== "unauthorized" &&
    computer.state !== "incompatible"
  );
}

/** A Project the person can attach to a to-do from this window. */
export interface TodoProjectChoice {
  readonly link: TodoProjectLink;
}

/** A Project on this host the person can attach a to-do to. */
export interface TodoProjectSource {
  readonly id: ProjectId;
  readonly name: string;
}

/** Links this host's Projects by the list host's id, which the list itself reports. */
export function todoProjectChoices(
  hostId: StableHostId | undefined,
  projects: ReadonlyArray<TodoProjectSource>,
): ReadonlyArray<TodoProjectChoice> {
  if (hostId === undefined) return [];
  return projects.flatMap((project) => {
    // A link carries a trimmed name within its bound, as the host checks.
    const name = project.name.trim().slice(0, TODO_PROJECT_NAME_MAX_CHARACTERS).trim();
    return name === "" ? [] : [{ link: { hostId, projectId: project.id, name } }];
  });
}

export function projectKey(link: Pick<TodoProjectLink, "hostId" | "projectId">): string {
  return `${String(link.hostId)}:${String(link.projectId)}`;
}

/** A link to a Project on this host that is no longer active reads as removed. */
export function projectLabel(
  link: TodoProjectLink,
  hostId: StableHostId,
  projects: ReadonlyArray<TodoProjectSource>,
): string {
  if (String(link.hostId) !== String(hostId)) return link.name;
  const project = projects.find((entry) => String(entry.id) === String(link.projectId));
  return project === undefined ? "Project removed" : project.name;
}

/** What quick add will save: the title with its `#tag` and `@project` words lifted out. */
export interface QuickAddDraft {
  readonly title: string;
  readonly tags: ReadonlyArray<string>;
  readonly projects: ReadonlyArray<TodoProjectLink>;
}

function compact(name: string): string {
  return name.toLocaleLowerCase().replace(/\s+/g, "");
}

/**
 * `@name` picks the Project whose name, without spaces and ignoring case, is
 * the word, or the only one that starts with it. A word that names no Project,
 * or names several, stays in the title: the person typed it, and dropping it
 * silently would lose text.
 */
function projectFor(
  word: string,
  projects: ReadonlyArray<TodoProjectChoice>,
): TodoProjectLink | undefined {
  const wanted = compact(word);
  const exact = projects.filter((choice) => compact(choice.link.name) === wanted);
  if (exact.length === 1) return exact[0]?.link;
  if (exact.length > 1) return undefined;
  const starting = projects.filter((choice) => compact(choice.link.name).startsWith(wanted));
  return starting.length === 1 ? starting[0]?.link : undefined;
}

/**
 * The Project named at `words[at]`, and how many words its name takes. A name
 * written with its spaces ("@Board papers") is taken whole, the longest first,
 * so none of it is left in the title.
 */
function projectAt(
  words: ReadonlyArray<string>,
  at: number,
  projects: ReadonlyArray<TodoProjectChoice>,
): { readonly link: TodoProjectLink; readonly words: number } | undefined {
  const first = /^@(.+)$/.exec(words[at] ?? "")?.[1];
  if (first === undefined) return undefined;
  const longest = Math.max(
    1,
    ...projects.map((choice) => choice.link.name.trim().split(/\s+/).length),
  );
  for (let count = Math.min(longest, words.length - at); count > 1; count -= 1) {
    const written = compact([first, ...words.slice(at + 1, at + count)].join(""));
    const named = projects.filter((choice) => compact(choice.link.name) === written);
    if (named.length === 1 && named[0] !== undefined) return { link: named[0].link, words: count };
  }
  const link = projectFor(first, projects);
  return link === undefined ? undefined : { link, words: 1 };
}

export function parseQuickAdd(
  text: string,
  projects: ReadonlyArray<TodoProjectChoice>,
): QuickAddDraft {
  const tags: string[] = [];
  const links: TodoProjectLink[] = [];
  const kept: string[] = [];
  const words = text.split(/\s+/).filter((word) => word !== "");
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at] ?? "";
    const tag = /^#(.+)$/.exec(word)?.[1];
    if (tag !== undefined && tag.length <= TODO_TAG_MAX_CHARACTERS && tags.length < TODO_MAX_TAGS) {
      if (!tags.includes(tag)) tags.push(tag);
      continue;
    }
    const named = projectAt(words, at, projects);
    if (named !== undefined && links.length < TODO_MAX_PROJECTS) {
      const { link } = named;
      if (!links.some((existing) => projectKey(existing) === projectKey(link))) links.push(link);
      at += named.words - 1;
      continue;
    }
    kept.push(word);
  }
  return { title: kept.join(" "), tags, projects: links };
}

/** Removes one `#tag` or `@project` from quick add's text, as its chip's remove button does. */
export function withoutQuickAddWord(
  text: string,
  remove: { readonly tag: string } | { readonly project: TodoProjectLink },
  projects: ReadonlyArray<TodoProjectChoice>,
): string {
  // Words stand at even places and the spaces between them at odd ones.
  const parts = text.split(/(\s+)/);
  const words = parts.filter((_, place) => place % 2 === 0);
  const removed = new Set<number>();
  words.forEach((word, at) => {
    if (removed.has(at)) return;
    if ("tag" in remove) {
      if (word === `#${remove.tag}`) removed.add(at);
      return;
    }
    const named = projectAt(words, at, projects);
    if (named === undefined || projectKey(named.link) !== projectKey(remove.project)) return;
    for (let taken = 0; taken < named.words; taken += 1) removed.add(at + taken);
  });
  return parts
    .filter((_, place) => place % 2 === 1 || !removed.has(place / 2))
    .join("")
    .replace(/\s{2,}/g, " ");
}

export interface TodoFilter {
  readonly showDropped: boolean;
  /** Project keys; `none` keeps to-dos with no Project. Empty keeps every to-do. */
  readonly projects: ReadonlySet<string>;
  /** Exact tags. Empty keeps every to-do. */
  readonly tags: ReadonlySet<string>;
}

export const NO_PROJECT = "none";

export const DEFAULT_TODO_FILTER: TodoFilter = {
  showDropped: false,
  projects: new Set(),
  tags: new Set(),
};

/** Started is derived: an open to-do with a thread started from it. */
export function isStarted(todo: Todo): boolean {
  return todo.state === "open" && todo.threads.length > 0;
}

/** In any chosen Project and with any chosen tag: how every list on the page is narrowed. */
export function inPlaces(
  item: Pick<Todo, "projects" | "tags">,
  filter: Pick<TodoFilter, "projects" | "tags">,
): boolean {
  if (filter.projects.size > 0) {
    const inProject =
      (item.projects.length === 0 && filter.projects.has(NO_PROJECT)) ||
      item.projects.some((link) => filter.projects.has(projectKey(link)));
    if (!inProject) return false;
  }
  return filter.tags.size === 0 || item.tags.some((tag) => filter.tags.has(tag));
}

/** The to-dos in any chosen Project and with any chosen tag, dropped ones only when asked for. */
export function filterTodos(todos: ReadonlyArray<Todo>, filter: TodoFilter): ReadonlyArray<Todo> {
  return todos.filter((todo) => {
    if (todo.state === "dropped" && !filter.showDropped) return false;
    return inPlaces(todo, filter);
  });
}

export type TodoPart = "open" | "with-agent" | "done" | "dropped";

/** The page's parts in reading order, each in the list's own order; an empty part is left out. */
export function todoParts(todos: ReadonlyArray<Todo>): ReadonlyArray<{
  readonly part: TodoPart;
  readonly todos: ReadonlyArray<Todo>;
}> {
  const parts: Record<TodoPart, Todo[]> = { open: [], "with-agent": [], done: [], dropped: [] };
  for (const todo of todos) {
    parts[isStarted(todo) ? "with-agent" : todo.state].push(todo);
  }
  return (["open", "with-agent", "done", "dropped"] as const)
    .map((part) => ({ part, todos: parts[part] }))
    .filter((entry) => entry.todos.length > 0);
}

export interface TodoCounts {
  readonly open: number;
  readonly started: number;
  /** Open and not started: what the sidebar badge counts. */
  readonly waiting: number;
}

export function countTodos(todos: ReadonlyArray<Todo>): TodoCounts {
  let open = 0;
  let started = 0;
  for (const todo of todos) {
    if (todo.state !== "open") continue;
    open += 1;
    if (isStarted(todo)) started += 1;
  }
  return { open, started, waiting: open - started };
}

/** The view's one line of state, in the words of its parts: "4 open to-dos, 1 with an agent". */
export function todoStateSentence(counts: TodoCounts): string {
  const many = (count: number) => (count === 1 ? "to-do" : "to-dos");
  const { started, waiting } = counts;
  if (waiting === 0) {
    return started === 0
      ? "No open to-dos"
      : `${String(started)} ${many(started)} with an agent`;
  }
  const open = `${String(waiting)} open ${many(waiting)}`;
  return started === 0 ? open : `${open}, ${String(started)} with an agent`;
}

/** Every tag in the list, for the tag picker, in first-seen order. */
export function tagsInList(todos: ReadonlyArray<Pick<Todo, "tags">>): ReadonlyArray<string> {
  const seen = new Set<string>();
  for (const todo of todos) for (const tag of todo.tags) seen.add(tag);
  return [...seen];
}

/**
 * Whether the list takes no change from this window: its host cannot be
 * reached, or it lives on another computer awaiting a successful read. A paired
 * computer can drop off while its transport still reads as ready, so the
 * failed read is what says so; the next read that succeeds unlocks it.
 */
export function todoListIsReadOnly(
  source: { readonly remote: boolean; readonly unreachable?: string },
  readStatus: "loading" | "ready" | "failed",
): boolean {
  return source.unreachable !== undefined || (source.remote && readStatus !== "ready");
}
