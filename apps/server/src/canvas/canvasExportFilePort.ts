import {
  accessSync,
  constants,
  lstatSync,
  realpathSync,
  statSync,
  type BigIntStats,
} from "node:fs";
import { link, open, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { DATALESS_FLAG, readPlatformFileFlags } from "../replica/syncedFolderReplicaStore";

/** Only the built-in folder destination receives this port. */
export interface CanvasExportFilePort {
  /** Publish a complete new file or refuse. A concurrent writer never loses its file. */
  readonly writeAtomically: (
    folder: string,
    fileName: string,
    contents: string | Uint8Array,
    tempId: string,
    stillApproved: () => boolean,
  ) => Promise<void>;
  readonly availableLocally: (folder: string) => Promise<boolean>;
  readonly existsIn: (folder: string, fileName: string) => boolean;
  /** Opaque identity of a writable directory at its original canonical path. */
  readonly writableFolderIdentity: (folder: string) => string | undefined;
}

function writableFolderIdentity(folder: string): string | undefined {
  if (!isAbsolute(folder)) return undefined;
  try {
    if (realpathSync(folder) !== folder) return undefined;
    const root = statSync(folder, { bigint: true });
    if (!root.isDirectory()) return undefined;
    accessSync(folder, constants.W_OK | constants.X_OK);
    return `${root.dev}:${root.ino}:${root.birthtimeNs}`;
  } catch {
    return undefined;
  }
}

function existsIn(folder: string, fileName: string): boolean {
  // A dangling link and an undownloaded iCloud stub both reserve their name.
  return [fileName, `.${fileName}.icloud`].some(
    (name) => lstatSync(join(folder, name), { throwIfNoEntry: false }) !== undefined,
  );
}

export function createCanvasExportFilePort(
  readFileFlags = readPlatformFileFlags,
): CanvasExportFilePort {
  async function availableLocally(folder: string): Promise<boolean> {
    try {
      return ((await readFileFlags(folder)) & DATALESS_FLAG) === 0;
    } catch {
      return false;
    }
  }
  return {
    availableLocally,
    writableFolderIdentity,
    existsIn,
    async writeAtomically(folder, fileName, contents, tempId, stillApproved) {
      const target = resolve(folder, fileName);
      const temporary = resolve(folder, `.octant-export-${tempId}.tmp`);
      const identity = writableFolderIdentity(folder);
      if (identity === undefined || dirname(target) !== folder || dirname(temporary) !== folder) {
        throw new Error("Refusing to write outside the export folder.");
      }
      // A placeholder must not be opened to find out whether it is available.
      if (!(await availableLocally(folder)) || !stillApproved()) {
        throw new Error("The export folder is unavailable.");
      }
      const handle = await open(temporary, "wx");
      let staged: BigIntStats | undefined;
      function ownsTemporary() {
        if (staged === undefined || writableFolderIdentity(folder) !== identity) return false;
        try {
          const current = lstatSync(temporary, { bigint: true, throwIfNoEntry: false });
          return (
            current?.isFile() === true && current.dev === staged.dev && current.ino === staged.ino
          );
        } catch {
          return false;
        }
      }
      try {
        try {
          staged = await handle.stat({ bigint: true });
          if (!ownsTemporary()) throw new Error("The export folder changed.");
          await handle.writeFile(contents);
        } finally {
          await handle.close();
        }
        // Recheck authority after writing the temporary file. Unlike rename,
        // link publishes atomically only if the destination is still free.
        if (!stillApproved() || !ownsTemporary() || existsIn(folder, fileName)) {
          throw new Error("The export destination changed.");
        }
        await link(temporary, target);
      } finally {
        // Never follow a replacement parent even for cleanup. Failure to
        // remove the staging name cannot turn a complete save into a failure.
        if (ownsTemporary()) {
          await unlink(temporary).catch(() => undefined);
        }
      }
    },
  };
}
