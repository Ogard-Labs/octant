import { MOBILE_ATTACHMENT_MAX_BYTES } from "@octant/client-runtime";
import { fileShelf } from "./fileShelf";
import { MAX_WAITING_FILE_BYTES } from "./outbox";
import { SealedFiles, type FileToKeep } from "./sealedFiles";
import { WAITING_FILES_COPY } from "./waitingFilesCopy";

/** The files that wait on this phone, and what the waiting messages take of it. */
class PhoneFiles {
  readonly sealed = new SealedFiles({
    shelf: fileShelf,
    crypto: {
      // Read when used: the phone installs its crypto as the app starts.
      get subtle() {
        return globalThis.crypto.subtle;
      },
      getRandomValues: (array) => globalThis.crypto.getRandomValues(array),
    },
  });
  #waiting = 0;

  /** What the outbox's files take now, said by the outbox. */
  noteWaiting(bytes: number): void {
    this.#waiting = bytes;
  }

  /**
   * Why a picked file could not wait, said as it is picked rather than after
   * the message is written. The outbox checks once more as it seals.
   */
  refusal(
    file: { readonly displayName: string; readonly copy: FileToKeep },
    beside: ReadonlyArray<FileToKeep>,
  ): string | undefined {
    const size = this.sealed.size(file.copy);
    if (size === undefined) return WAITING_FILES_COPY.unreadable(file.displayName);
    if (size === 0) return WAITING_FILES_COPY.empty(file.displayName);
    if (size > MOBILE_ATTACHMENT_MAX_BYTES) return WAITING_FILES_COPY.tooLarge(file.displayName);
    const held = beside.reduce((sum, copy) => sum + (this.sealed.size(copy) ?? 0), this.#waiting);
    if (held + size > MAX_WAITING_FILE_BYTES) return WAITING_FILES_COPY.phoneFull(file.displayName);
    if (!this.sealed.hasRoom(size)) return WAITING_FILES_COPY.noRoom;
    return undefined;
  }
}

export const phoneFiles = new PhoneFiles();
