import { useLayoutEffect, useMemo, useState } from "react";
import type { StripAttachment } from "./AttachmentStrip";
import { attachmentOpenKind } from "./attachmentOpenKind";

const NO_ADDRESSES: ReadonlyMap<string, string> = new Map();

/**
 * Strip entries for files a composer holds as the person attached them. A
 * picture or a video gets an object URL for its thumbnail and the viewer,
 * revoked when the file leaves the composer.
 */
export function useStagedFileAttachments(
  staged: ReadonlyArray<{ readonly id: string; readonly name: string; readonly file?: File }>,
): ReadonlyArray<StripAttachment> {
  const [addresses, setAddresses] = useState(NO_ADDRESSES);
  // The effect that revokes the addresses also makes them. Made while
  // rendering, they outlived their own cleanup: in development React replays
  // an effect on mount without rendering again, so the strip was left holding
  // addresses that had just been revoked. A layout effect publishes them
  // before the first paint, so a thumbnail does not appear a frame late.
  useLayoutEffect(() => {
    const made = new Map<string, string>();
    for (const { id, name, file } of staged) {
      if (file === undefined) continue;
      const kind = attachmentOpenKind(name, file.type);
      if (kind === "picture" || kind === "video") made.set(id, URL.createObjectURL(file));
    }
    setAddresses(made);
    return () => {
      for (const address of made.values()) URL.revokeObjectURL(address);
    };
  }, [staged]);
  return useMemo(
    () =>
      staged.map(({ id, name, file }): StripAttachment => {
        if (file === undefined) return { id, name };
        const url = addresses.get(id);
        return {
          id,
          name,
          stagedFile: file,
          mediaType: file.type,
          bytes: file.size,
          read: async () => file,
          ...(url === undefined ? {} : { url }),
        };
      }),
    [staged, addresses],
  );
}
