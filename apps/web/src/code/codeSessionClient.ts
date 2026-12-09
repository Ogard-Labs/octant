import {
  AdoptCodeNativeSessionResult,
  CodeLiveTasks,
  CodeNativeSessions,
  decodeHostAnswer,
  ImportCodeNativeSessionResult,
  StopCodeLiveTasksResult,
  type CodeLiveTask,
  type CodeNativeSession,
  type CodeNativeSessionId,
  type CodeNativeSessionsBefore,
  type CodeThreadId,
  type ImportedSessionHistory,
} from "@octant/contracts";

/**
 * What the live-tasks row and the outside-sessions row read from the host for
 * one thread, Work or Code: each mode answers from its own routes.
 */
export interface ThreadSessionClient<Id extends string> {
  readonly liveTasks: (threadId: Id) => Promise<{
    readonly tasks: ReadonlyArray<CodeLiveTask>;
    readonly turnRunning: boolean;
  }>;
  readonly stopLiveTasks: (threadId: Id) => Promise<{ readonly stopped: boolean }>;
  readonly nativeSessions?: (
    threadId: Id,
    before?: CodeNativeSessionsBefore,
  ) => Promise<{
    readonly adopted?:
      | {
          readonly nativeSessionId: CodeNativeSessionId;
          readonly history?: ImportedSessionHistory | undefined;
        }
      | undefined;
    readonly sessions: ReadonlyArray<CodeNativeSession>;
    /** The provider may hold older sessions: ask again with the last one as `before`. */
    readonly more?: boolean | undefined;
    readonly unavailable?: string | undefined;
  }>;
  readonly adoptNativeSession?: (
    threadId: Id,
    nativeSessionId: CodeNativeSessionId,
  ) => Promise<{ readonly kind: string } | { readonly kind: string; readonly message: string }>;
  /** Code only: makes one of the Project's sessions a thread of its own. Work has none. */
  readonly importNativeSession?: (
    threadId: Id,
    nativeSessionId: CodeNativeSessionId,
    /** The session listed just before it, where the host looks first. */
    before?: CodeNativeSessionsBefore,
  ) => Promise<ImportCodeNativeSessionResult>;
}

/**
 * Reads and stops the background work a Code thread's provider session keeps
 * running, and starts an empty thread from a session begun outside Octant.
 */
export interface CodeSessionClient {
  readonly liveTasks: (threadId: CodeThreadId) => Promise<CodeLiveTasks>;
  readonly stopLiveTasks: (threadId: CodeThreadId) => Promise<StopCodeLiveTasksResult>;
  readonly nativeSessions?: (
    threadId: CodeThreadId,
    before?: CodeNativeSessionsBefore,
  ) => Promise<CodeNativeSessions>;
  readonly adoptNativeSession?: (
    threadId: CodeThreadId,
    nativeSessionId: CodeNativeSessionId,
  ) => Promise<AdoptCodeNativeSessionResult>;
  readonly importNativeSession?: (
    threadId: CodeThreadId,
    nativeSessionId: CodeNativeSessionId,
    before?: CodeNativeSessionsBefore,
  ) => Promise<ImportCodeNativeSessionResult>;
}

export function createCodeSessionClient(options: {
  readonly serverUrl: string;
  readonly windowCapability: string;
  readonly fetch?: typeof fetch;
}): CodeSessionClient {
  const request = options.fetch ?? globalThis.fetch;
  const base = options.serverUrl.replace(/\/$/, "");
  const headers = { "x-octant-window-capability": options.windowCapability };
  async function json(path: string, init: RequestInit): Promise<unknown> {
    const response = await request(`${base}${path}`, {
      signal: AbortSignal.timeout(15_000),
      ...init,
    });
    if (!response.ok) throw new Error("This computer's live tasks are unavailable.");
    return await response.json();
  }
  return {
    liveTasks: async (threadId) => {
      const query = new URLSearchParams({ threadId: String(threadId) });
      const live = decodeHostAnswer(CodeLiveTasks)(
        await json(`/api/code-live-tasks?${query}`, { headers, cache: "no-store" }),
      );
      if (String(live.threadId) !== String(threadId)) {
        throw new Error("This computer returned another thread's live tasks.");
      }
      return live;
    },
    nativeSessions: async (threadId, before) => {
      const query = new URLSearchParams({
        threadId: String(threadId),
        ...(before === undefined
          ? {}
          : {
              beforeLastModified: String(before.lastModified),
              beforeSessionId: before.nativeSessionId,
            }),
      });
      const listed = decodeHostAnswer(CodeNativeSessions)(
        await json(`/api/code-native-sessions?${query}`, { headers, cache: "no-store" }),
      );
      if (String(listed.threadId) !== String(threadId)) {
        throw new Error("This computer returned another thread's sessions.");
      }
      return listed;
    },
    adoptNativeSession: async (threadId, nativeSessionId) =>
      decodeHostAnswer(AdoptCodeNativeSessionResult)(
        await json("/api/code-native-sessions/adopt", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ kind: "adopt-code-native-session", threadId, nativeSessionId }),
        }),
      ),
    importNativeSession: async (threadId, nativeSessionId, before) =>
      decodeHostAnswer(ImportCodeNativeSessionResult)(
        await json("/api/code-native-sessions/import", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            kind: "import-code-native-session",
            threadId,
            nativeSessionId,
            ...(before === undefined ? {} : { before }),
          }),
          // One import adopts a session and may read its history: allow it longer.
          signal: AbortSignal.timeout(60_000),
        }),
      ),
    stopLiveTasks: async (threadId) =>
      decodeHostAnswer(StopCodeLiveTasksResult)(
        await json("/api/code-live-tasks/stop", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ kind: "stop-code-live-tasks", threadId }),
        }),
      ),
  };
}
