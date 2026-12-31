import type { SavedNoteClient } from "@octant/client-runtime/saved-note-client";
import type { TodoClientOptions } from "@octant/client-runtime/todo-client";

/** Loads the client, and the schemas it reads with, when a note is first asked for. */
export function createLazySavedNoteClient(options: TodoClientOptions): SavedNoteClient {
  let loading: Promise<SavedNoteClient> | undefined;
  const load = () =>
    (loading ??= import("@octant/client-runtime/saved-note-client").then(
      ({ createSavedNoteClient }) => createSavedNoteClient(options),
      (error: unknown) => {
        // A chunk that did not arrive is asked for again next time.
        loading = undefined;
        throw error;
      },
    ));
  return {
    read: async (signal) => (await load()).read(signal),
    change: async (command, signal) => (await load()).change(command, signal),
  };
}
