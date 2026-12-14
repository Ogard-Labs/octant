import { describe, expect, it, vi } from "vitest";
import { decodeCodeNativeSessionId, decodeCodeThreadId, decodeWindowId } from "@octant/contracts";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createCodeSessionRouteHandler } from "./codeSessionRoutes";

const windowId = decodeWindowId("95000000-0000-4000-8000-000000000002");
const threadId = decodeCodeThreadId("95000000-0000-4000-8000-000000000001");
const otherThreadId = "95000000-0000-4000-8000-000000000009";
const capability = `${"C".repeat(42)}A`;
const authorized = { "x-octant-window-capability": capability };

const projectId = "95000000-0000-4000-8000-0000000000a1";
const providerInstanceId = "95000000-0000-4000-8000-0000000000b1";

function setup(
  isPerson: (window: string) => boolean = () => true,
  options: { readonly strict?: boolean } = {},
) {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  const stopLiveTasks = vi.fn(async () => true);
  const adopt = vi.fn(async () => ({
    kind: "code-native-session-adopted" as const,
    threadId,
    nativeSessionId: decodeCodeNativeSessionId("outside-session-1"),
  }));
  const importSession = vi.fn(async () => ({
    kind: "code-native-session-imported" as const,
    threadId,
    nativeSessionId: decodeCodeNativeSessionId("outside-session-1"),
  }));
  const list = vi.fn(async () => ({ threadId, sessions: [] }));
  const firstRunList = vi.fn(async () => ({
    kind: "first-run-sessions-listed" as const,
    accounts: [],
    projects: [],
  }));
  const firstRunImport = vi.fn(async () => ({
    kind: "first-run-sessions-imported" as const,
    results: [
      {
        kind: "code-native-session-imported" as const,
        threadId,
        nativeSessionId: decodeCodeNativeSessionId("outside-session-1"),
      },
      {
        kind: "code-native-session-skipped" as const,
        nativeSessionId: decodeCodeNativeSessionId("outside-session-2"),
      },
      { kind: "code-native-session-refused" as const, message: "This session is not listed." },
    ],
  }));
  const handle = createCodeSessionRouteHandler({
    isPerson: (window) => isPerson(String(window)),
    isStrict: () => options.strict === true,
    nativeSessions: () => ({
      list,
      adopt,
      import: importSession,
      firstRun: { list: firstRunList, import: firstRunImport },
    }),
    windowAuthorityStore: store,
    canOpenThread: (_window, thread) => String(thread) === String(threadId),
    liveTasks: () => ({
      tasks: [{ taskId: "bash-1", description: "bun run dev" }],
      turnRunning: false,
    }),
    stopLiveTasks,
    now: () => 1,
  });
  return { handle, stopLiveTasks, adopt, importSession, list, firstRunList, firstRunImport };
}

const importing = (headers: Record<string, string>, before?: unknown) =>
  new Request("http://localhost/api/code-native-sessions/import", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      kind: "import-code-native-session",
      threadId,
      nativeSessionId: "outside-session-1",
      ...(before === undefined ? {} : { before }),
    }),
  });

const adoption = (headers: Record<string, string>) =>
  new Request("http://localhost/api/code-native-sessions/adopt", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      kind: "adopt-code-native-session",
      threadId,
      nativeSessionId: "outside-session-1",
    }),
  });

describe("Code live task routes", () => {
  it("lists a thread's live tasks only to an authenticated window that can open the thread", async () => {
    const { handle } = setup();
    const url = `http://localhost/api/code-live-tasks?threadId=${String(threadId)}`;
    expect((await handle(new Request(url)))?.status).toBe(401);
    const listed = await handle(new Request(url, { headers: authorized }));
    expect(await listed?.json()).toEqual({
      threadId,
      tasks: [{ taskId: "bash-1", description: "bun run dev" }],
      turnRunning: false,
    });
    const elsewhere = await handle(
      new Request(`http://localhost/api/code-live-tasks?threadId=${otherThreadId}`, {
        headers: authorized,
      }),
    );
    expect(elsewhere?.status).toBe(403);
  });

  it("stops a thread's live tasks for a window that can open it and refuses one that cannot", async () => {
    const { handle, stopLiveTasks } = setup();
    const stop = (thread: string, headers: Record<string, string> = authorized) =>
      handle(
        new Request("http://localhost/api/code-live-tasks/stop", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ kind: "stop-code-live-tasks", threadId: thread }),
        }),
      );
    expect((await stop(String(threadId), {}))?.status).toBe(401);
    expect((await stop(otherThreadId))?.status).toBe(403);
    expect(stopLiveTasks).not.toHaveBeenCalled();
    const stopped = await stop(String(threadId));
    expect(await stopped?.json()).toEqual({ kind: "code-live-tasks-stopped", stopped: true });
    expect(stopLiveTasks).toHaveBeenCalledWith(threadId);
  });

  it("refuses an adoption from a client that is not paired with this host", async () => {
    const { handle, adopt } = setup();
    expect((await handle(adoption({})))?.status).toBe(401);
    expect(
      (await handle(adoption({ "x-octant-window-capability": `${"D".repeat(42)}A` })))?.status,
    ).toBe(401);
    expect(adopt).not.toHaveBeenCalled();
  });

  it("refuses an adoption the host would make for a routine rather than the person", async () => {
    const { handle, adopt } = setup(() => false);
    expect((await handle(adoption(authorized)))?.status).toBe(403);
    expect(adopt).not.toHaveBeenCalled();
  });

  it("refuses an import from a client not paired with this host", async () => {
    const { handle, importSession } = setup();
    expect((await handle(importing({})))?.status).toBe(401);
    expect(
      (await handle(importing({ "x-octant-window-capability": `${"D".repeat(42)}A` })))?.status,
    ).toBe(401);
    expect(importSession).not.toHaveBeenCalled();
  });

  it("refuses an import the host would make for a routine", async () => {
    const { handle, importSession } = setup(() => false);
    expect((await handle(importing(authorized)))?.status).toBe(403);
    expect(importSession).not.toHaveBeenCalled();
  });

  it("imports a session as a new thread at the person's request", async () => {
    const { handle, importSession } = setup();
    const answered = await handle(importing(authorized));
    expect(await answered?.json()).toMatchObject({ kind: "code-native-session-imported" });
    expect(importSession).toHaveBeenCalledWith(
      windowId,
      threadId,
      "outside-session-1",
      expect.objectContaining({ kind: "local-user" }),
      undefined,
    );
    const hint = { lastModified: 1_700_000_000_000, nativeSessionId: "outside-session-0" };
    await handle(importing(authorized, hint));
    expect(importSession).toHaveBeenLastCalledWith(
      windowId,
      threadId,
      "outside-session-1",
      expect.objectContaining({ kind: "local-user" }),
      hint,
    );
    expect((await handle(importing(authorized, { lastModified: -1 })))?.status).toBe(400);
  });

  it("refuses any client-supplied worktree or folder path on session import", async () => {
    const { handle, importSession } = setup();
    for (const extraField of [
      { worktreePath: "/tmp/wt" },
      { linkedWorktreePath: "/tmp/wt" },
      { projectRoot: "/tmp/wt" },
      { folder: "/tmp/wt" },
    ]) {
      const response = await handle(
        new Request("http://localhost/api/code-native-sessions/import", {
          method: "POST",
          headers: { ...authorized, "content-type": "application/json" },
          body: JSON.stringify({
            kind: "import-code-native-session",
            threadId,
            nativeSessionId: "outside-session-1",
            ...extraField,
          }),
        }),
      );
      expect(response?.status).toBe(400);
    }
    expect(importSession).not.toHaveBeenCalled();
  });

  it("lists the page of sessions older than the one named, and refuses a half-named bound", async () => {
    const { handle, list } = setup();
    const base = `http://localhost/api/code-native-sessions?threadId=${String(threadId)}`;
    const paged = await handle(
      new Request(`${base}&beforeLastModified=1700000000000&beforeSessionId=outside-session-9`, {
        headers: authorized,
      }),
    );
    expect(paged?.status).toBe(200);
    expect(list).toHaveBeenCalledWith(windowId, threadId, {
      lastModified: 1_700_000_000_000,
      nativeSessionId: "outside-session-9",
    });
    for (const query of [
      "&beforeLastModified=1",
      "&beforeSessionId=x",
      "&beforeLastModified=-1&beforeSessionId=x",
    ])
      expect((await handle(new Request(`${base}${query}`, { headers: authorized })))?.status).toBe(
        400,
      );
  });

  it("starts a thread from a session at the person's request", async () => {
    const { handle, adopt } = setup();
    const answered = await handle(adoption(authorized));
    expect(await answered?.json()).toMatchObject({ kind: "code-native-session-adopted" });
    expect(adopt).toHaveBeenCalledWith(
      windowId,
      threadId,
      "outside-session-1",
      expect.objectContaining({ kind: "local-user" }),
    );
  });

  it("names the paired device that asked, never the local person, when it starts a thread from a session", async () => {
    const { handle, adopt } = setup();
    const request = adoption({});
    bindPrincipalRouteContext(request, {
      principal: {
        kind: "remote-device",
        deviceId: "22222222-2222-4222-8222-222222222222",
      } as never,
      scopeId: windowId,
    });
    const answered = await handle(request);
    expect(await answered?.json()).toMatchObject({ kind: "code-native-session-adopted" });
    expect(adopt).toHaveBeenCalledWith(
      windowId,
      threadId,
      "outside-session-1",
      expect.objectContaining({
        kind: "remote-device",
        deviceId: "22222222-2222-4222-8222-222222222222",
      }),
    );
  });
});

describe("first-run session routes", () => {
  const firstRunImporting = (headers: Record<string, string>, extra: object = {}) =>
    new Request("http://localhost/api/code-native-sessions/first-run/import", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({
        kind: "import-first-run-sessions",
        projectId,
        providerInstanceId,
        nativeSessionIds: ["outside-session-1", "outside-session-2", "outside-session-3"],
        ...extra,
      }),
    });
  const firstRunListing = (headers: Record<string, string>, extra: object = {}) =>
    new Request("http://localhost/api/code-native-sessions/first-run", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({
        kind: "list-first-run-sessions",
        projectIds: [projectId],
        providerInstanceIds: [providerInstanceId],
        withinDays: 30,
        ...extra,
      }),
    });

  it("imports exactly the sessions named for one Project and reports imported, skipped and refused", async () => {
    const { handle, firstRunImport } = setup();
    const answered = await handle(firstRunImporting(authorized));
    const body = (await answered?.json()) as { results: ReadonlyArray<{ kind: string }> };
    expect(body.results.map((result) => result.kind)).toEqual([
      "code-native-session-imported",
      "code-native-session-skipped",
      "code-native-session-refused",
    ]);
    expect(firstRunImport).toHaveBeenCalledWith(
      windowId,
      {
        kind: "import-first-run-sessions",
        projectId,
        providerInstanceId,
        nativeSessionIds: ["outside-session-1", "outside-session-2", "outside-session-3"],
      },
      expect.objectContaining({ kind: "local-user" }),
    );
  });

  it("lists the sessions in the scope the person chose", async () => {
    const { handle, firstRunList } = setup();
    const answered = await handle(firstRunListing(authorized));
    expect(await answered?.json()).toMatchObject({ kind: "first-run-sessions-listed" });
    expect(firstRunList).toHaveBeenCalledWith(windowId, {
      kind: "list-first-run-sessions",
      projectIds: [projectId],
      providerInstanceIds: [providerInstanceId],
      withinDays: 30,
    });
    expect((await handle(firstRunListing(authorized, { withinDays: 365 })))?.status).toBe(400);
    expect((await handle(firstRunListing(authorized, { projectIds: [] })))?.status).toBe(400);
  });

  it("refuses a paired device without reading any provider files", async () => {
    const { handle, firstRunImport, firstRunList } = setup();
    for (const make of [firstRunImporting, firstRunListing]) {
      const request = make({});
      bindPrincipalRouteContext(request, {
        principal: {
          kind: "remote-device",
          deviceId: "22222222-2222-4222-8222-222222222222",
        } as never,
        scopeId: windowId,
      });
      expect((await handle(request))?.status).toBe(403);
    }
    expect(firstRunImport).not.toHaveBeenCalled();
    expect(firstRunList).not.toHaveBeenCalled();
  });

  it("refuses under Strict without reading provider files", async () => {
    const { handle, firstRunImport, firstRunList } = setup(() => true, { strict: true });
    const imported = await handle(firstRunImporting(authorized));
    expect(imported?.status).toBe(403);
    expect(await imported?.json()).toMatchObject({ kind: "first-run-sessions-refused" });
    expect((await handle(firstRunListing(authorized)))?.status).toBe(403);
    expect(firstRunImport).not.toHaveBeenCalled();
    expect(firstRunList).not.toHaveBeenCalled();
  });

  it("refuses a request that names a folder, an unauthenticated client and more ids than one import takes", async () => {
    const { handle, firstRunImport } = setup();
    expect((await handle(firstRunImporting({})))?.status).toBe(401);
    expect(
      (await handle(firstRunImporting(authorized, { projectRoot: "/tmp/elsewhere" })))?.status,
    ).toBe(400);
    const tooMany = Array.from({ length: 21 }, (_, index) => `outside-session-${String(index)}`);
    expect(
      (await handle(firstRunImporting(authorized, { nativeSessionIds: tooMany })))?.status,
    ).toBe(400);
    expect(firstRunImport).not.toHaveBeenCalled();
  });

  it("refuses a first-run import the host would make for a routine", async () => {
    const routine = setup(() => false);
    expect((await routine.handle(firstRunImporting(authorized)))?.status).toBe(403);
    expect(routine.firstRunImport).not.toHaveBeenCalled();
  });
});
