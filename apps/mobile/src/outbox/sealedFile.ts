import type { SealedFile } from "./sealedText";

const files = new Map<string, string>();

/**
 * A browser stand-in keeps the text while it is open, and no longer. As with a
 * file, every holder of a name and place reads what was last written there.
 */
export function sealedFile(name: string, place: "document" | "cache" = "document"): SealedFile {
  const key = `${place}/${name}`;
  return {
    read: () => files.get(key) ?? null,
    write: (sealed) => {
      files.set(key, sealed);
    },
    remove: () => {
      files.delete(key);
    },
  };
}
