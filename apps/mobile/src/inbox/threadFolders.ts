import type { MobileInboxRow } from "@octant/client-runtime";
import type { OctantMode } from "@octant/contracts";
import {
  DEFAULT_THREAD_FOLDER_COLOUR,
  DEFAULT_THREAD_FOLDER_ICON,
  type ThreadFolder,
  type ThreadFolderColour,
  type ThreadFolderIcon,
  type ThreadFolderState,
} from "@octant/contracts/thread-folders";
import { sortThreadFolders } from "@octant/domain/thread-folder-policy";

/** One computer's folders: a list for Chat and Work, and one for Code. */
export interface ComputerFolders {
  readonly hostId: string;
  readonly lists: ReadonlyArray<ThreadFolderState>;
}

/** Where a computer keeps its share of a folder. */
export interface FolderPart {
  readonly hostId: string;
  readonly mode: OctantMode;
  readonly folder: ThreadFolder;
}

/**
 * A folder as the phone shows it. A computer keeps the folders of its Code
 * threads apart from the others, and the phone's list holds every thread from
 * every computer, so folders of one name are one folder here.
 */
export interface PhoneFolder {
  readonly key: string;
  readonly name: string;
  readonly icon: ThreadFolderIcon;
  readonly colour: ThreadFolderColour;
  readonly pinned: boolean;
  readonly parts: ReadonlyArray<FolderPart>;
}

export interface PhoneFolders {
  /** Pinned folders first, then in the order the computers keep them. */
  readonly folders: ReadonlyArray<PhoneFolder>;
  readonly folderOf: (
    row: Pick<MobileInboxRow, "hostId" | "mode" | "threadId">,
  ) => PhoneFolder | undefined;
}

export const folderNameKey = (name: string): string => name.trim().normalize().toLowerCase();

/** The list a computer files a thread in. Chat threads are filed with Work, as its sidebar lists them. */
const listOf = (mode: OctantMode): OctantMode => (mode === "code" ? "code" : "work");

const memberKey = (hostId: string, mode: OctantMode, threadId: string) =>
  `${hostId}:${mode}:${threadId}`;

/**
 * One order for folders whose lists each keep their own. A folder stands as
 * far down as any list has it, and the older of two on one place goes first,
 * so a folder new to one list does not jump over those the person had.
 */
function byPlace(left: PhoneFolder, right: PhoneFolder): number {
  const place = ({ parts }: PhoneFolder) => Math.max(...parts.map(({ folder }) => folder.order));
  const made = ({ parts }: PhoneFolder) =>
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

export function phoneFolders(computers: ReadonlyArray<ComputerFolders>): PhoneFolders {
  const parts = new Map<string, FolderPart[]>();
  const keyOfFolder = new Map<string, string>();
  const partKey = (hostId: string, folderId: string) => `${hostId}:${folderId}`;
  for (const { hostId, lists } of computers) {
    for (const { mode, folders } of lists) {
      // Two folders of one name in one list are two folders the person made,
      // so the second is not folded into the first.
      const seen = new Map<string, number>();
      for (const folder of sortThreadFolders(folders)) {
        const name = folderNameKey(folder.name);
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
  const folders = [...parts].flatMap(([key, held]): ReadonlyArray<PhoneFolder> => {
    const [first] = held;
    if (first === undefined) return [];
    const { name, icon, colour } = first.folder;
    return [
      { key, name, icon, colour, pinned: held.some((part) => part.folder.pinned), parts: held },
    ];
  });
  const byKey = new Map(folders.map((folder) => [folder.key, folder]));
  const members = new Map<string, PhoneFolder>();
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
    folderOf: (row) => members.get(memberKey(row.hostId, listOf(row.mode), row.threadId)),
  };
}

export type FolderChoice =
  | { readonly kind: "folder"; readonly folder: PhoneFolder }
  | { readonly kind: "new"; readonly name: string }
  | { readonly kind: "none" };

/** What one computer is asked to do to file its share of the threads, one step for each list. */
export interface FilingStep {
  readonly hostId: string;
  readonly mode: OctantMode;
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
export function filingSteps(
  rows: ReadonlyArray<Pick<MobileInboxRow, "hostId" | "mode" | "threadId">>,
  choice: FolderChoice,
  current: PhoneFolders,
): ReadonlyArray<FilingStep> {
  // A new folder of a name already in use joins it, as it would be shown.
  const folder =
    choice.kind === "folder"
      ? choice.folder
      : choice.kind === "new"
        ? current.folders.find((entry) => folderNameKey(entry.name) === folderNameKey(choice.name))
        : undefined;
  const steps = new Map<string, { step: Omit<FilingStep, "threadIds">; threadIds: string[] }>();
  for (const row of rows) {
    const now = current.folderOf(row);
    if (choice.kind === "none" ? now === undefined : folder !== undefined && now === folder) {
      continue;
    }
    const mode = listOf(row.mode);
    const key = `${row.hostId}:${mode}`;
    const held = steps.get(key);
    if (held !== undefined) {
      held.threadIds.push(row.threadId);
      continue;
    }
    const part = folder?.parts.find((entry) => entry.hostId === row.hostId && entry.mode === mode);
    const into: FilingStep["into"] =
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
