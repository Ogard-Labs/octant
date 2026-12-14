import {
  FirstRunSessionList,
  ImportFirstRunSessionsResult,
  decodeHostAnswer,
  type ImportFirstRunSessions,
  type ListFirstRunSessions,
} from "@octant/contracts";

/**
 * What first run asks this computer about the provider sessions a Project
 * already has: which exist in the scope the person chose, and the import of
 * exactly the ones they ticked. Nothing here reads a folder the host did not
 * list itself.
 */
export interface FirstRunSessionImportClient {
  readonly list: (
    request: Omit<ListFirstRunSessions, "kind">,
    signal?: AbortSignal,
  ) => Promise<FirstRunSessionList>;
  readonly importSessions: (
    request: Omit<ImportFirstRunSessions, "kind">,
    signal?: AbortSignal,
  ) => Promise<ImportFirstRunSessionsResult>;
}

export function createFirstRunSessionImportClient(options: {
  readonly serverUrl: string;
  readonly windowCapability: string;
  readonly fetch?: typeof fetch;
}): FirstRunSessionImportClient {
  const request = options.fetch ?? globalThis.fetch;
  const base = options.serverUrl.replace(/\/$/, "");
  async function post(path: string, body: unknown, signal: AbortSignal): Promise<unknown> {
    const response = await request(`${base}${path}`, {
      method: "POST",
      headers: {
        "x-octant-window-capability": options.windowCapability,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      signal,
    });
    // A refusal (Strict, a device that is not this window) carries its own
    // message in the body, so the answer is read whatever the status.
    return await response.json();
  }
  return {
    list: async (scope, signal) =>
      decodeHostAnswer(FirstRunSessionList)(
        await post(
          "/api/code-native-sessions/first-run",
          { kind: "list-first-run-sessions", ...scope },
          // Listing reads several provider homes: allow it longer than a thread's list.
          signal ?? AbortSignal.timeout(60_000),
        ),
      ),
    importSessions: async (selection, signal) =>
      decodeHostAnswer(ImportFirstRunSessionsResult)(
        await post(
          "/api/code-native-sessions/first-run/import",
          { kind: "import-first-run-sessions", ...selection },
          // Each import adopts a session and may read its history.
          signal === undefined
            ? AbortSignal.timeout(10 * 60_000)
            : AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)]),
        ),
      ),
  };
}
