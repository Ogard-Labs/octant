import {
  type FirstRunSessionList,
  type ProjectId,
  type ImportFirstRunSessionsResult,
  decodeHostAnswer,
  type ImportFirstRunSessions,
  type ListFirstRunSessions,
} from "@octant/contracts";

// Only a first run that opens the optional import needs the session schemas.
const loadSessionContracts = () => import("@octant/contracts/code-sessions");

/**
 * What first run asks this computer about the provider sessions a Project
 * already has: which exist in the scope the person chose, and the import of
 * exactly the ones they ticked. Nothing here reads a folder the host did not
 * list itself.
 */
export interface FirstRunSessionImportClient {
  /**
   * Bring the Project into this window through the shell's Project switch, as
   * Start does. The host lists and imports only for Projects the window binds,
   * so this is asked before the first listing. Resolves to whether it landed.
   */
  readonly bindProject: (projectId: ProjectId, name: string) => Promise<boolean>;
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
  readonly bindProject: FirstRunSessionImportClient["bindProject"];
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
    bindProject: options.bindProject,
    list: async (scope, signal) => {
      const { FirstRunSessionList } = await loadSessionContracts();
      return decodeHostAnswer(FirstRunSessionList)(
        await post(
          "/api/code-native-sessions/first-run",
          { kind: "list-first-run-sessions", ...scope },
          // Listing reads several provider homes: allow it longer than a thread's list.
          signal ?? AbortSignal.timeout(60_000),
        ),
      );
    },
    importSessions: async (selection, signal) => {
      const { ImportFirstRunSessionsResult } = await loadSessionContracts();
      return decodeHostAnswer(ImportFirstRunSessionsResult)(
        await post(
          "/api/code-native-sessions/first-run/import",
          { kind: "import-first-run-sessions", ...selection },
          // Each import adopts a session and may read its history.
          signal === undefined
            ? AbortSignal.timeout(10 * 60_000)
            : AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)]),
        ),
      );
    },
  };
}
