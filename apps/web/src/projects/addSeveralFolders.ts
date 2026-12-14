import type { ProjectId } from "@octant/contracts/projects";

/**
 * How many folders one pick may add. A host receipt lives a minute, so the
 * Projects are made right after the pick; a cap keeps every receipt in reach.
 */
export const MAX_FOLDERS_AT_ONCE = 64;

/** Project creations in flight at once; each may also set up Git on its host. */
const FOLDER_ADD_SLOTS = 4;

/** A folder the host issued a binding receipt for, named by its own name only. */
export interface ReceiptedFolder {
  readonly receiptId: string;
  readonly displayName: string;
}

/** One picked folder: receipted, or refused by the host before any Project was asked for. */
export type ChosenFolder =
  | (ReceiptedFolder & { readonly status: "chosen" })
  | { readonly status: "refused"; readonly displayName: string; readonly message: string };

export type FolderAddOutcome =
  | { readonly status: "added"; readonly displayName: string; readonly projectId: ProjectId }
  | {
      readonly status: "already-added";
      readonly displayName: string;
      readonly projectId: ProjectId;
      readonly projectName: string;
    }
  | { readonly status: "failed"; readonly displayName: string; readonly message: string };

/**
 * Adds every folder with a few creations in flight, answering in the folders'
 * order. `add` reports its own failure as an outcome; it does not throw.
 */
export async function addFoldersInSlots(
  folders: ReadonlyArray<ReceiptedFolder>,
  add: (folder: ReceiptedFolder) => Promise<FolderAddOutcome>,
): Promise<ReadonlyArray<FolderAddOutcome>> {
  const outcomes: Array<FolderAddOutcome | undefined> = Array.from({ length: folders.length });
  let next = 0;
  const slot = async () => {
    while (next < folders.length) {
      const index = next;
      next += 1;
      const folder = folders[index];
      if (folder !== undefined) outcomes[index] = await add(folder);
    }
  };
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(FOLDER_ADD_SLOTS, folders.length)) }, slot),
  );
  return outcomes.filter((outcome): outcome is FolderAddOutcome => outcome !== undefined);
}

/** One sentence for the whole pick, for the live region and the dialog's summary. */
export function describeFolderAdds(outcomes: ReadonlyArray<FolderAddOutcome>): string {
  const added = outcomes.filter((outcome) => outcome.status === "added").length;
  const already = outcomes.filter((outcome) => outcome.status === "already-added").length;
  const failed = outcomes.filter((outcome) => outcome.status === "failed").length;
  const parts = [
    added === 0 ? undefined : `${countLabel(added, "Code Project")} added`,
    already === 0 ? undefined : `${String(already)} already a Project`,
    failed === 0 ? undefined : `${String(failed)} could not be added`,
  ].filter((part): part is string => part !== undefined);
  return parts.length === 0 ? "No folders were added." : `${parts.join(", ")}.`;
}

function countLabel(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}
