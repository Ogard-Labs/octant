import { decodeHostAnswer } from "@octant/contracts";
import {
  SavedNoteListView,
  SavedNoteResult,
  type SavedNoteCommand,
} from "@octant/contracts/saved-notes";
import { bindFetchPort } from "./bindFetchPort";
import { sendTodoRequest, type TodoClientOptions } from "./todoClient";

/**
 * The person's notes and prompts, kept by the host that keeps their to-dos
 * (docs/design/todos.md). An older host has no such route and fails with
 * status 404 (`TodoClientFailure`).
 */
export interface SavedNoteClient {
  read(signal?: AbortSignal): Promise<SavedNoteListView>;
  change(command: SavedNoteCommand, signal?: AbortSignal): Promise<SavedNoteResult>;
}

export function createSavedNoteClient(options: TodoClientOptions): SavedNoteClient {
  const fetch = bindFetchPort(options.fetch);
  return {
    async read(signal) {
      const body = await sendTodoRequest(
        fetch,
        new URL("/api/todos/notes", options.baseUrl).toString(),
        {
          method: "GET",
          headers: { "x-octant-window-capability": options.windowCapability },
          ...(signal === undefined ? {} : { signal }),
        },
        "Your notes and prompts could not be read.",
      );
      return decodeHostAnswer(SavedNoteListView)(body);
    },
    async change(command, signal) {
      const body = await sendTodoRequest(
        fetch,
        new URL("/api/todos/notes/commands", options.baseUrl).toString(),
        {
          method: "POST",
          headers: {
            "x-octant-window-capability": options.windowCapability,
            "content-type": "application/json",
          },
          body: JSON.stringify(command),
          ...(signal === undefined ? {} : { signal }),
        },
        "The change could not be saved.",
      );
      return decodeHostAnswer(SavedNoteResult)(body);
    },
  };
}
