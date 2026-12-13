import { File, Paths } from "expo-file-system";
import type { SealedFile } from "./sealedText";

/**
 * A sealed file by its name, in the app's documents, or in its cache for what
 * can be read again from the computer (the system may clear the cache).
 */
export function sealedFile(name: string, place: "document" | "cache" = "document"): SealedFile {
  const folder = () => (place === "cache" ? Paths.cache : Paths.document);
  const file = () => new File(folder(), name);
  const next = () => new File(folder(), `${name}.next`);
  return {
    read: () => {
      // Moving over a file removes it first, so after a crash in between only
      // the new one is there, whole.
      const kept = [file(), next()].find((entry) => entry.exists);
      return kept === undefined ? null : kept.textSync();
    },
    // Beside the last one and then over it: a crash in between leaves one whole.
    write: (sealed) => {
      const written = next();
      if (!written.exists) written.create();
      written.writeSync(sealed);
      written.moveSync(file(), { overwrite: true });
    },
    remove: () => {
      for (const kept of [file(), next()]) if (kept.exists) kept.delete();
    },
  };
}
