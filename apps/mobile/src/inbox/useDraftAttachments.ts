import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { draftAttachmentName } from "./keptDrafts";
import type { ThreadDrafts } from "./threadDrafts";

interface FileLabel {
  readonly displayName: string;
  readonly id: string;
}

const NONE: ReadonlyArray<string> = [];

/** A new file only resolves one matching placeholder, even for duplicate names. */
function stillMissing(
  expected: ReadonlyArray<string>,
  attached: ReadonlyArray<string>,
): ReadonlyArray<string> {
  if (attached.length === 0 || expected.length === 0) return expected;
  const missing = [...expected];
  for (const name of attached) {
    const at = missing.indexOf(name);
    if (at >= 0) missing.splice(at, 1);
  }
  return missing;
}

/** A picked file follows the composer, while a lost file without any text
 * stays on its original computer until the person deals with it. */
export function leaveUnattachedLabels(
  drafts: ThreadDrafts,
  source: string,
  files: readonly FileLabel[],
) {
  drafts.keepAttachmentNames(
    source,
    stillMissing(
      drafts.readAttachmentNames(source),
      files.map((file) => draftAttachmentName(file.displayName)),
    ),
  );
}

/**
 * Keep the labels beside the draft. A live picker result is the only evidence
 * that an attachment is available. Losing the picker copy or leaving this
 * composer does not mean the person chose to remove it.
 */
export function useDraftAttachments(
  drafts: ThreadDrafts,
  key: string | undefined,
  files: ReadonlyArray<FileLabel>,
) {
  const read = () => (key ? drafts.readAttachmentNames(key) : NONE);
  const expected = useSyncExternalStore(drafts.onChange, read, read);
  const attached = useMemo(
    () => files.map((file) => draftAttachmentName(file.displayName)),
    [files],
  );
  const missing = useMemo(() => stillMissing(expected, attached), [attached, expected]);
  const keep = useCallback(
    (names: ReadonlyArray<string>) => {
      if (key) drafts.keepAttachmentNames(key, names);
    },
    [drafts, key],
  );

  useEffect(() => {
    // An empty composer can be mounted before the sealed draft has loaded.
    if (key && attached.length !== 0) {
      const held = drafts.readAttachmentNames(key);
      keep([...stillMissing(held, attached), ...attached]);
    }
  }, [attached, drafts, keep, key]);

  const clear = useCallback(() => keep(NONE), [keep]);

  return {
    missing,
    forget: (index: number) => keep([...missing.filter((_, i) => i !== index), ...attached]),
    remove: (id: string) => keep([...missing, ...attached.filter((_, i) => files[i]?.id !== id)]),
    clear,
  };
}
