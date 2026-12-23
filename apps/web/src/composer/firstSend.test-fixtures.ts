import { beforeEach, vi } from "vitest";
import * as store from "./composerStashStore";
import * as firstSend from "./firstSendStore";

/** The shell fixtures answer on fixed thread ids. jsdom has no IndexedDB. */
export function useFirstSendDisk(
  chat: string,
  work: string,
  recovered?: Map<string, store.ComposerDraftRecovery>,
  saved?: Map<string, store.SavedComposerDraft>,
) {
  const disk = recovered ?? new Map<string, store.ComposerDraftRecovery>();
  beforeEach(() => {
    disk.clear();
    saved?.clear();
    const host = vi.spyOn(firstSend, "firstSendHost").mockResolvedValue("test-host");
    const ids = vi
      .spyOn(firstSend, "newFirstSendThreadId")
      .mockImplementation((mode) =>
        mode === "chat" ? chat : mode === "work" ? work : crypto.randomUUID(),
      );
    const transaction = vi.spyOn(store, "withFirstSendDrafts").mockImplementation(async (use) =>
      use({
        read: async (key) => disk.get(key),
        pending: async () => [...disk.values()].filter((record) => record.firstSend !== undefined),
        put: (key, value) => {
          disk.set(key, value);
        },
        remove: (key) => {
          disk.delete(key);
        },
        save: (entry) => {
          if (!saved) throw new Error("Unexpected save");
          saved.set(entry.id, entry);
        },
      }),
    );
    return () => {
      host.mockRestore();
      ids.mockRestore();
      transaction.mockRestore();
    };
  });
  return disk;
}
