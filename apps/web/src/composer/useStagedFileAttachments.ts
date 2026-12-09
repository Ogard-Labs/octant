import { useEffect, useMemo } from "react";
import type { StripAttachment } from "./AttachmentStrip";
import { attachmentOpenKind } from "./attachmentOpenKind";

/**
 * Strip entries for files a composer holds as the person attached them. A
 * picture or a video gets an object URL for its thumbnail and the viewer,
 * revoked when the file leaves the composer.
 */
export function useStagedFileAttachments(
  staged: ReadonlyArray<{ readonly id: string; readonly name: string; readonly file?: File }>,
): ReadonlyArray<StripAttachment> {
  const entries = useMemo(
    () =>
      staged.map(({ id, name, file }): StripAttachment => {
        if (file === undefined) return { id, name };
        const kind = attachmentOpenKind(name, file.type);
        return {
          id,
          name,
          mediaType: file.type,
          bytes: file.size,
          read: async () => file,
          ...(kind === "picture" || kind === "video" ? { url: URL.createObjectURL(file) } : {}),
        };
      }),
    [staged],
  );
  useEffect(
    () => () => {
      for (const entry of entries) if (entry.url !== undefined) URL.revokeObjectURL(entry.url);
    },
    [entries],
  );
  return entries;
}
