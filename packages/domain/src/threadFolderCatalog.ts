import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  DEFAULT_THREAD_FOLDER_COLOUR,
  DEFAULT_THREAD_FOLDER_ICON,
  type ThreadFolder,
  type ThreadFolderColour,
  type ThreadFolderIcon,
  type ThreadFolderState,
} from "@octant/contracts/thread-folders";
import { sortThreadFolders } from "./threadFolderPolicy";

/*
 * A person sees one set of groups. A computer keeps them as thread folders, in
 * a list for each kind of thread, and each computer keeps its own. This joins
 * the lists for the desktop's sidebar and the phone, and splits what the
 * person asks for into what each list is told.
 */

/** Where a thread is: its computer, its kind and its id. */
export interface ThreadFolderPlace {
  readonly hostId: string;
  readonly mode: ThreadRoute;
  readonly threadId: string;
}

/** One computer's folders: a list for Chat and Work, and one for Code. */
export interface ComputerThreadFolders {
  readonly hostId: string;
  readonly lists: ReadonlyArray<ThreadFolderState>;
}

/** Where a computer keeps its share of a folder. */
export interface ThreadFolderPart {
  readonly hostId: string;
  readonly mode: ThreadRoute;
  readonly folder: ThreadFolder;
}

/**
 * A folder as the person sees it. A computer keeps the folders of its Code
 * threads apart from the others, and a list of threads holds every kind (the
 * phone's, from every computer), so folders of one name are one folder here.
 */
export interface JoinedThreadFolder {
  readonly key: string;
  readonly name: string;
  readonly icon: ThreadFolderIcon;
  readonly colour: ThreadFolderColour;
  readonly pinned: boolean;
  readonly parts: ReadonlyArray<ThreadFolderPart>;
}

export interface JoinedThreadFolders {
  /** Pinned folders first, then in the order the computers keep them. */
  readonly folders: ReadonlyArray<JoinedThreadFolder>;
  readonly folderOf: (thread: ThreadFolderPlace) => JoinedThreadFolder | undefined;
}

export const threadFolderNameKey = (name: string): string => name.trim().normalize().toLowerCase();

/** The lists a computer keeps. */
export const THREAD_FOLDER_LISTS = [
  THREAD_ROUTE.folder,
  THREAD_ROUTE.checkout,
] as const satisfies ReadonlyArray<ThreadRoute>;
export type ThreadFolderList = (typeof THREAD_FOLDER_LISTS)[number];

/** The list a computer files a thread in. Text threads are filed with Work, as its sidebar lists them. */
export const threadFolderList = (mode: ThreadRoute): ThreadFolderList =>
  mode === THREAD_ROUTE.checkout ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder;

const memberKey = (hostId: string, mode: ThreadRoute, threadId: string) =>
  `${hostId}:${mode}:${threadId}`;

/**
 * One order for folders whose lists each keep their own. A folder stands as
 * far down as any list has it, and the older of two on one place goes first,
 * so a folder new to one list does not jump over those the person had.
 */
function byPlace(left: JoinedThreadFolder, right: JoinedThreadFolder): number {
  const place = ({ parts }: JoinedThreadFolder) =>
    Math.max(...parts.map(({ folder }) => folder.order));
  const made = ({ parts }: JoinedThreadFolder) =>
    parts.reduce(
      (oldest, { folder }) => (folder.createdAt < oldest ? folder.createdAt : oldest),
      parts[0]?.folder.createdAt ?? "",
    );
  return (
    Number(right.pinned) - Number(left.pinned) ||
    place(left) - place(right) ||
    made(left).localeCompare(made(right))
  );
}

export function joinThreadFolders(
  computers: ReadonlyArray<ComputerThreadFolders>,
): JoinedThreadFolders {
  const parts = new Map<string, ThreadFolderPart[]>();
  const keyOfFolder = new Map<string, string>();
  const partKey = (hostId: string, folderId: string) => `${hostId}:${folderId}`;
  for (const { hostId, lists } of computers) {
    for (const { mode, folders } of lists) {
      // Two folders of one name in one list are two folders the person made,
      // so the second is not folded into the first.
      const seen = new Map<string, number>();
      for (const folder of sortThreadFolders(folders)) {
        const name = threadFolderNameKey(folder.name);
        const nth = (seen.get(name) ?? 0) + 1;
        seen.set(name, nth);
        const key = `folder:${nth}:${name}`;
        keyOfFolder.set(partKey(hostId, String(folder.id)), key);
        const held = parts.get(key);
        if (held === undefined) parts.set(key, [{ hostId, mode, folder }]);
        else held.push({ hostId, mode, folder });
      }
    }
  }
  const folders = [...parts].flatMap(([key, held]): ReadonlyArray<JoinedThreadFolder> => {
    const [first] = held;
    if (first === undefined) return [];
    const { name, icon, colour } = first.folder;
    return [
      { key, name, icon, colour, pinned: held.some((part) => part.folder.pinned), parts: held },
    ];
  });
  const byKey = new Map(folders.map((folder) => [folder.key, folder]));
  const members = new Map<string, JoinedThreadFolder>();
  for (const { hostId, lists } of computers) {
    for (const { mode, memberships } of lists) {
      for (const { threadId, folderId } of memberships) {
        const folder = byKey.get(keyOfFolder.get(partKey(hostId, String(folderId))) ?? "");
        if (folder !== undefined) members.set(memberKey(hostId, mode, threadId), folder);
      }
    }
  }
  return {
    folders: [...folders].sort(byPlace),
    folderOf: (row) => members.get(memberKey(row.hostId, threadFolderList(row.mode), row.threadId)),
  };
}

export type ThreadFolderChoice =
  | { readonly kind: "folder"; readonly folder: JoinedThreadFolder }
  | { readonly kind: "new"; readonly name: string }
  | { readonly kind: "none" };

/** What one computer is asked to do to file its share of the threads, one step for each list. */
export interface ThreadFolderFilingStep {
  readonly hostId: string;
  readonly mode: ThreadRoute;
  readonly threadIds: ReadonlyArray<string>;
  /** The folder there; `make` where that list has none of the name yet. */
  readonly into:
    | { readonly kind: "folder"; readonly folderId: ThreadFolder["id"] }
    | {
        readonly kind: "make";
        readonly name: string;
        readonly icon: ThreadFolderIcon;
        readonly colour: ThreadFolderColour;
      }
    | { readonly kind: "none" };
}

/**
 * The steps that put threads in a folder, or take them out. A thread already
 * there is left alone, so filing it again does not turn a rule's choice into
 * the person's.
 */
export function threadFolderFilingSteps(
  rows: ReadonlyArray<ThreadFolderPlace>,
  choice: ThreadFolderChoice,
  current: JoinedThreadFolders,
): ReadonlyArray<ThreadFolderFilingStep> {
  // A new folder of a name already in use joins it, as it would be shown.
  const folder =
    choice.kind === "folder"
      ? choice.folder
      : choice.kind === "new"
        ? current.folders.find(
            (entry) => threadFolderNameKey(entry.name) === threadFolderNameKey(choice.name),
          )
        : undefined;
  const steps = new Map<
    string,
    { step: Omit<ThreadFolderFilingStep, "threadIds">; threadIds: string[] }
  >();
  for (const row of rows) {
    const now = current.folderOf(row);
    if (choice.kind === "none" ? now === undefined : folder !== undefined && now === folder) {
      continue;
    }
    const mode = threadFolderList(row.mode);
    const key = `${row.hostId}:${mode}`;
    const held = steps.get(key);
    if (held !== undefined) {
      held.threadIds.push(row.threadId);
      continue;
    }
    const part = folder?.parts.find((entry) => entry.hostId === row.hostId && entry.mode === mode);
    const into: ThreadFolderFilingStep["into"] =
      choice.kind === "none"
        ? { kind: "none" }
        : part !== undefined
          ? { kind: "folder", folderId: part.folder.id }
          : {
              kind: "make",
              name: folder?.name ?? (choice.kind === "new" ? choice.name.trim() : ""),
              icon: folder?.icon ?? DEFAULT_THREAD_FOLDER_ICON,
              colour: folder?.colour ?? DEFAULT_THREAD_FOLDER_COLOUR,
            };
    steps.set(key, {
      step: { hostId: row.hostId, mode, into },
      threadIds: [row.threadId],
    });
  }
  return [...steps.values()].map(({ step, threadIds }) => ({ ...step, threadIds }));
}

/**
 * A name none of the folders has: the wanted one, or it with the next number.
 * Folders of one name are drawn as one, so a new one needs a name of its own.
 */
export function unusedThreadFolderName(
  wanted: string,
  folders: ReadonlyArray<Pick<JoinedThreadFolder, "name">>,
): string {
  const taken = new Set(folders.map((folder) => threadFolderNameKey(folder.name)));
  let name = wanted;
  for (let next = 2; taken.has(threadFolderNameKey(name)); next += 1) name = `${wanted} ${next}`;
  return name;
}
