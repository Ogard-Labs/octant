import type { CodeOperationId, CodeOperationResult } from "@octant/contracts";

export interface RewindFileChanges {
  readonly kind: "changes";
  readonly previewOperationId: CodeOperationId;
  readonly threadPaths: ReadonlyArray<string>;
  readonly otherPaths: ReadonlyArray<string>;
  readonly total: number;
}

export type RewindFileScope = "thread" | "folder";

/** An older host would restore the entire folder even for a thread-only request. */
export function rewindFileChanges(
  previewOperationId: CodeOperationId,
  files: Extract<
    Extract<CodeOperationResult, { kind: "rewind-preview" }>["files"],
    { kind: "changes" }
  >,
): RewindFileChanges | { readonly kind: "unavailable"; readonly reason: string } {
  if (!files.selection)
    return { kind: "unavailable", reason: "Update the host to choose which files to restore." };
  const threadPaths = new Set(files.selection.threadPaths);
  return {
    kind: "changes",
    previewOperationId,
    threadPaths: [...threadPaths],
    otherPaths: files.changes.files
      .map((file) => file.path)
      .filter((path) => !threadPaths.has(path)),
    total: files.changes.total,
  };
}
