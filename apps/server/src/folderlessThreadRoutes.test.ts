import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENT_ACCESS_ORIGIN } from "./clientPrincipal";
import {
  HARNESS_QUESTION_FILES_MEDIA_TYPE,
  decodeFolderlessAttachmentId,
  decodeFolderlessCitedFileResultEnvelope,
  decodeThreadId,
  decodeWindowId,
  type FolderlessThreadEventFrame,
  type HubGrant,
} from "@octant/contracts";
import { DeviceId, RemoteSessionId, decodeStableHostId } from "@octant/contracts/remote-access";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { readFolderlessThreadNavigation } from "./persistence/folderlessThreadProjection";
import { applyMigrations, MIGRATIONS } from "./persistence/migrations";
import { openSqlite } from "./persistence/sqlitePort";
import { hubActScopeFromSpokeLink } from "./hub/hubActScope";
import { MachineChangeFeed } from "./machineChangeFeed";
import { WindowAuthorityStore } from "./windowAuthorityStore";
import { createFolderlessThreadRouteHandler, imagesCurrentFor } from "./folderlessThreadRoutes";
import { createRemoteDevicePrincipal } from "./clientPrincipal";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import {
  FolderlessThreadService,
  FolderlessThreadServiceError,
} from "./folderless/folderlessThreadService";
import type { AttachmentPicture } from "./image/attachmentPicture";

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000801");
const threadId = decodeThreadId("00000000-0000-4000-8000-000000000802");
const attachmentId = decodeFolderlessAttachmentId("00000000-0000-4000-8000-000000000803");
const now = "2026-07-19T12:00:00.000Z";

const threadFixture = {
  id: threadId,
  title: "Replay",
  lifecycle: "active" as const,
  providerInstanceId: "10000000-0000-4000-8000-000000000001",
  modelId: "model-a",
  researchEnabled: false,
  researchRouting: "automatic" as const,
  personalityInstructions: "Be calm.",
  version: 2,
  createdAt: now,
  updatedAt: now,
};

const frame42 = {
  threadId,
  sequence: 42,
  event: {
    kind: "thread-updated" as const,
    thread: threadFixture,
  },
} as FolderlessThreadEventFrame;
const frame43 = {
  threadId,
  sequence: 43,
  event: {
    kind: "thread-updated" as const,
    thread: { ...threadFixture, version: 3 },
  },
} as FolderlessThreadEventFrame;

describe("Chat routes", () => {
  it("rejects missing window capability on bootstrap", async () => {
    const route = routeFixture();
    const response = await route(new Request("http://127.0.0.1/api/chat/bootstrap"));
    expect(response?.status).toBe(401);
  });

  it("reports Chat removals on current reads and keeps paging separate", async () => {
    const row = {
      id: threadId,
      title: "Replay",
      providerInstanceId: threadFixture.providerInstanceId,
      updatedAt: now,
      lastSequence: 7,
    };
    const navigation = vi.fn(() => ({ threads: [row] }));
    const route = routeFixture({ navigation });
    const start = await route(request("/api/chat/navigation?changes=start"));
    const first = (await start?.json()) as { readonly cursor: string };
    expect(first).toMatchObject({ kind: "full", value: { threads: [row] } });
    navigation.mockReturnValueOnce({ threads: [] });
    const response = await route(request(`/api/chat/navigation?changes=${first.cursor}`));
    expect(await response?.json()).toMatchObject({
      kind: "delta",
      removed: { threads: [threadId] },
      value: { threads: [] },
    });
    expect((await route(request("/api/chat/navigation?reads=pages&changes=start")))?.status).toBe(
      400,
    );
    const page = await route(request("/api/chat/navigation?reads=pages"));
    expect(page?.headers.has("x-octant-list-changes")).toBe(false);
    expect(await page?.json()).toEqual({ threads: [row] });
  });

  it("returns the authenticated bounded navigation projection", async () => {
    const navigation = vi.fn(() => ({
      threads: [
        {
          id: threadId,
          title: "Replay",
          providerInstanceId: threadFixture.providerInstanceId,
          updatedAt: now,
          lastSequence: 7,
          followUpOpen: true,
        },
      ],
    }));
    const route = routeFixture({ navigation });
    const response = await route(request("/api/chat/navigation"));

    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({
      threads: [
        {
          id: threadId,
          title: "Replay",
          providerInstanceId: threadFixture.providerInstanceId,
          updatedAt: now,
          lastSequence: 7,
          followUpOpen: true,
        },
      ],
    });
    expect(navigation).toHaveBeenCalledOnce();
  });

  it("adds the host person's read position to the navigation rows of their own window", async () => {
    const row = {
      id: threadId,
      title: "Replay",
      providerInstanceId: threadFixture.providerInstanceId,
      updatedAt: now,
      lastSequence: 7,
      followUpOpen: true,
    };
    const readPositions = () => new Map([[threadId, { readThrough: 5, markedUnread: true }]]);
    const route = routeFixture({ navigation: vi.fn(() => ({ threads: [row] })) }, undefined, {
      readPositions,
    });
    const own = await route(request("/api/chat/navigation"));
    await expect(own?.json()).resolves.toEqual({
      threads: [{ ...row, readThrough: 5, markedUnread: true }],
    });
  });

  it("rejects navigation queries instead of widening the read surface", async () => {
    const navigation = vi.fn(() => ({ threads: [] }));
    const route = routeFixture({ navigation });
    const response = await route(request("/api/chat/navigation?include=turns"));

    expect(response?.status).toBe(400);
    expect(navigation).not.toHaveBeenCalled();
  });

  it("gives a reader that asks for pages 1,000 of 1,200 Chats, says the list was cut, and pages the rest", async () => {
    await withStoredChats(1_200, async (route) => {
      const first = await (await route(request("/api/chat/navigation?reads=pages")))?.json();

      expect(first.threads).toHaveLength(1_000);
      expect(first.truncated).toBe(true);
      const last = first.threads.at(-1);
      expect(first.nextCursor).toBe(`${last.updatedAt}|${last.id}`);
      const second = await (
        await route(
          request(
            `/api/chat/navigation?reads=pages&before=${encodeURIComponent(first.nextCursor)}`,
          ),
        )
      )?.json();

      expect(second.threads).toHaveLength(200);
      expect(second).not.toHaveProperty("truncated");
      expect(second).not.toHaveProperty("nextCursor");
      const listed = [...first.threads, ...second.threads].map((row: { id: string }) => row.id);
      expect(new Set(listed).size).toBe(1_200);
    });
  });

  it("lists every Chat once, in order, when Chats sharing one update time straddle the page cut", async () => {
    // Chats 196 to 206 share a time, which puts them at rows 995 to 1,005.
    await withStoredChats(
      1_200,
      async (route) => {
        const first = await (await route(request("/api/chat/navigation?reads=pages")))?.json();
        const second = await (
          await route(
            request(
              `/api/chat/navigation?reads=pages&before=${encodeURIComponent(first.nextCursor)}`,
            ),
          )
        )?.json();

        const listed = [...first.threads, ...second.threads].map((row: { id: string }) => row.id);
        const expected = [...range(1_200, 207), ...range(196, 206), ...range(195, 1)].map(
          (n) => `82100000-0000-4000-8000-${String(n).padStart(12, "0")}`,
        );
        expect(first.threads).toHaveLength(1_000);
        expect(listed).toEqual(expected);
      },
      { from: 196, to: 206 },
    );
  });

  it("answers a reader that does not ask for pages as before, with no new field", async () => {
    await withStoredChats(1_200, async (route) => {
      const answer = await (await route(request("/api/chat/navigation")))?.json();

      expect(Object.keys(answer)).toEqual(["threads"]);
      expect(answer.threads).toHaveLength(1_000);
    });
  });

  it.each([
    "reads=everything",
    "reads=pages&reads=pages",
    "before=2026-07-19T12%3A00%3A00.000Z%7Cabc",
    "reads=pages&before=nonsense",
    "reads=pages&include=turns",
  ])("refuses the navigation query %s", async (query) => {
    const navigation = vi.fn(() => ({ threads: [] }));
    const route = routeFixture({ navigation });

    const response = await route(request(`/api/chat/navigation?${query}`));

    expect(response?.status).toBe(400);
    expect(navigation).not.toHaveBeenCalled();
  });

  it("pages archived text threads through the archive read and refuses a limit above 100, a stray query or a write", async () => {
    const archived = { ...threadFixture, lifecycle: "archived" };
    const archivedThreads = vi.fn(() => ({ threads: [archived], nextCursor: "next" }));
    const route = routeFixture({ archivedThreads });

    const page = await route(request("/api/chat/archived?limit=100&before=cursor-1"));
    const defaulted = await route(request("/api/chat/archived"));

    expect(page?.status).toBe(200);
    await expect(page?.json()).resolves.toEqual({ threads: [archived], nextCursor: "next" });
    expect(archivedThreads).toHaveBeenNthCalledWith(1, { limit: 100, before: "cursor-1" });
    expect(defaulted?.status).toBe(200);
    expect(archivedThreads).toHaveBeenNthCalledWith(2, { limit: 50 });
    for (const refused of [
      "/api/chat/archived?limit=101",
      "/api/chat/archived?limit=0",
      "/api/chat/archived?limit=x",
      "/api/chat/archived?q=release",
    ]) {
      expect((await route(request(refused)))?.status).toBe(400);
    }
    expect((await route(request("/api/chat/archived", { method: "POST" })))?.status).toBe(400);
    expect((await route(new Request("http://127.0.0.1/api/chat/archived")))?.status).toBe(401);
    expect(archivedThreads).toHaveBeenCalledTimes(2);
  });

  it("narrows the archive read to one memory Project, and refuses a value that is not a Project id", async () => {
    const archivedThreads = vi.fn(() => ({ threads: [] }));
    const route = routeFixture({ archivedThreads });
    const projectId = "20000000-0000-4000-8000-000000000001";

    const page = await route(request(`/api/chat/archived?limit=20&projectId=${projectId}`));
    const refused = await route(request("/api/chat/archived?projectId=not-a-project"));

    expect(page?.status).toBe(200);
    expect(archivedThreads).toHaveBeenCalledExactlyOnceWith({ limit: 20, projectId });
    expect(refused?.status).toBe(400);
  });

  it("returns authenticated transcript search hits", async () => {
    const payload = {
      query: "migration",
      hits: [
        {
          threadId,
          title: "Release notes",
          lifecycle: "archived" as const,
          turnId: "00000000-0000-4000-8000-000000000804",
          snippet: "explained that migration",
          matchRanges: [{ start: 14, end: 23 }],
        },
      ],
      truncated: false,
    };
    const searchTranscript = vi.fn(() => payload);
    const route = routeFixture({ searchTranscript });
    const response = await route(request("/api/chat/transcript-search?q=migration"));

    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual(payload);
    expect(searchTranscript).toHaveBeenCalledWith("migration");
  });

  it("returns an empty transcript search when the service found nothing the caller may see", async () => {
    // Authority filtering is server-owned: a hidden or otherwise unlisted
    // thread never appears here even when its body would match the needle.
    const searchTranscript = vi.fn(() => ({
      query: "secret phrase",
      hits: [],
      truncated: false,
    }));
    const route = routeFixture({ searchTranscript });
    const response = await route(request("/api/chat/transcript-search?q=secret%20phrase"));

    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({
      query: "secret phrase",
      hits: [],
      truncated: false,
    });
    expect(searchTranscript).toHaveBeenCalledWith("secret phrase");
  });

  it("rejects transcript search with unexpected query keys", async () => {
    const searchTranscript = vi.fn();
    const route = routeFixture({ searchTranscript });
    const response = await route(request("/api/chat/transcript-search?q=a&scope=all"));

    expect(response?.status).toBe(400);
    expect(searchTranscript).not.toHaveBeenCalled();
  });

  it("rejects oversized command bodies with 413", async () => {
    const route = routeFixture({}, 16);
    const response = await route(
      request("/api/chat/commands", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": "32",
        },
        body: "x".repeat(32),
      }),
    );
    expect(response?.status).toBe(413);
  });

  it("accepts browser Chat creation without a client-supplied host identity", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-created", thread: threadFixture }));
    const route = routeFixture({ execute });
    const response = await route(
      request("/api/chat/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: THREAD_COMMAND.text.create, title: "Browser thread" }),
      }),
    );

    expect(response?.status).toBe(200);
    expect(execute).toHaveBeenCalledWith(
      { kind: THREAD_COMMAND.text.create, title: "Browser thread" },
      { windowId, actor: expect.objectContaining({ kind: "local-user" }), initiator: "user" },
    );
  });

  it("continues rejecting a client-supplied host identity", async () => {
    const execute = vi.fn();
    const route = routeFixture({ execute });
    const response = await route(
      request("/api/chat/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: THREAD_COMMAND.text.create,
          title: "Forged host",
          hostId: "local",
        }),
      }),
    );

    expect(response?.status).toBe(400);
    expect(execute).not.toHaveBeenCalled();
  });

  it("keeps Tools off closed by default and out of ordinary Chat and question file handling", async () => {
    const execute = vi.fn();
    const toolsOff = vi.fn();
    const closed = routeFixture({ execute });
    const enabled = routeFixture({ execute }, undefined, { toolsOff });
    for (const command of toolsOffCommands) {
      const refused = await closed(postToolsOff(command));
      expect(refused?.status).toBe(400);
      expect(await refused?.json()).toMatchObject({ category: "unsupported" });
      expect((await enabled(postToolsOff(command, "/api/chat/question-files")))?.status).toBe(400);
      for (const extra of [
        { windowId },
        { typedByPerson: true },
        { hostRun: true },
        { attachmentIds: [] },
      ]) {
        expect((await enabled(postToolsOff({ ...command, ...extra })))?.status).toBe(400);
      }
    }
    expect(execute).not.toHaveBeenCalled();
    expect(toolsOff).not.toHaveBeenCalled();
  });

  it("requires the local window's live capability even for a paired person or an agent with a window header", async () => {
    const execute = vi.fn();
    const toolsOff = vi.fn();
    const route = routeFixture({ execute }, undefined, { toolsOff });
    for (const command of toolsOffCommands) {
      for (const caller of ["host-person", "hub-roster", "agent"] as const) {
        expect((await route(asDevice(postToolsOff(command), caller)))?.status).toBe(403);
      }
      const unregistered = postToolsOff(command);
      unregistered.headers.delete("x-octant-window-capability");
      expect((await route(unregistered))?.status).toBe(401);
      const stale = postToolsOff(command);
      bindPrincipalRouteContext(stale, {
        principal: { kind: "local-window", windowId, capabilityGeneration: 2 },
        scopeId: windowId,
      });
      expect((await route(stale))?.status).toBe(403);
      const stopped = postToolsOff(command);
      bindPrincipalRouteContext(stopped, {
        principal: { kind: "local-window", windowId, capabilityGeneration: 0 },
        scopeId: windowId,
        abortSignal: AbortSignal.abort(),
      });
      expect((await route(stopped))?.status).toBe(403);
    }
    expect(execute).not.toHaveBeenCalled();
    expect(toolsOff).not.toHaveBeenCalled();
  });

  it("keeps restricted threads out of agent reads and still lets the person open them", async () => {
    const restricted = { ...threadFixture, toolsOff: true };
    const read = vi.fn(() => ({ thread: restricted, turns: [] }));
    const readWindow = vi.fn();
    const subscribe = vi.fn();
    const navigation = vi.fn(() => ({ threads: [] }));
    const searchTranscript = vi.fn(() => ({ hits: [] }));
    const route = routeFixture({
      readThread: () => restricted,
      read,
      readWindow,
      subscribe,
      navigation,
      searchTranscript,
      bootstrap: async () => ({ threads: [restricted, threadFixture] }),
      search: () => [restricted, threadFixture],
    });
    const agent = (path: string) => route(asDevice(request("/api/chat/" + path), "agent"));
    for (const suffix of ["", "/window?limit=1", "/events?afterSequence=0&contents=1"]) {
      expect((await agent(`threads/${threadId}${suffix}`))?.status).toBe(401);
    }
    expect(read).not.toHaveBeenCalled();
    expect(readWindow).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
    expect(await (await agent("bootstrap"))?.json()).toEqual({ threads: [threadFixture] });
    expect(await (await agent("search?q=Replay"))?.json()).toEqual([threadFixture]);
    await agent("navigation");
    expect(navigation).toHaveBeenCalledWith({ excludeToolsOff: true });
    await agent("transcript-search?q=Hello");
    expect(searchTranscript).toHaveBeenCalledWith("Hello", { excludeToolsOff: true });
    const opened = await route(request(`/api/chat/threads/${threadId}`));
    expect(await opened?.json()).toMatchObject({ thread: restricted });
  });

  it("lets a device the host's own person paired change Continue after restart, move a thread to another account or set its usage-limit hand-off, as that device, and refuses any other device", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated", thread: threadFixture }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "73000000-0000-4000-8000-000000000050";
    const commands = [
      {
        kind: THREAD_COMMAND.text.setRestartContinuation,
        threadId: threadFixture.id,
        expectedVersion: 1,
        continueAfterRestart: false,
      },
      {
        kind: THREAD_COMMAND.text.updateSettings,
        expectedVersion: 1,
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        defaultPersonalityInstructions: "Be calm.",
        restartContinuation: false,
      },
      {
        kind: THREAD_COMMAND.text.moveAccount,
        threadId: threadFixture.id,
        expectedVersion: 1,
        providerInstanceId: "73000000-0000-4000-8000-000000000052",
      },
      {
        kind: THREAD_COMMAND.text.setUsageLimitHandoff,
        threadId: threadFixture.id,
        expectedVersion: 1,
        providerInstanceId: "73000000-0000-4000-8000-000000000052",
      },
    ];
    const from = (command: unknown, admittedBy?: "host-person" | "hub-roster") => {
      const remote = request("/api/chat/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "73000000-0000-4000-8000-000000000051" as never,
          ...(admittedBy === undefined ? {} : { admittedBy }),
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    for (const command of commands) {
      for (const restricted of [undefined, "hub-roster"] as const) {
        const refused = await route(from(command, restricted));
        expect(refused?.status).toBe(403);
        expect(await refused?.json()).toMatchObject({ category: "unauthorized" });
      }
    }
    expect(execute).not.toHaveBeenCalled();

    for (const command of commands) {
      expect((await route(from(command, "host-person")))?.status).toBe(200);
      expect(execute).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: command.kind }),
        expect.objectContaining({
          actor: { kind: "remote-device", actorId: remoteDeviceId, deviceId: remoteDeviceId },
        }),
      );
    }
    expect(execute).toHaveBeenCalledTimes(4);
  });

  it("takes the model a thread's agents run on only from the person, at a change and at a start", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated", thread: threadFixture }));
    const route = routeFixture({ execute });
    const commands = [
      {
        kind: THREAD_COMMAND.text.setHelperModel,
        threadId: threadFixture.id,
        expectedVersion: 1,
        helperModel: { kind: "thread-model" },
      },
      // Returning to Use Settings is the person's change too.
      { kind: THREAD_COMMAND.text.setHelperModel, threadId: threadFixture.id, expectedVersion: 1 },
      { kind: THREAD_COMMAND.text.create, title: "Chosen", helperModel: { kind: "thread-model" } },
    ];
    const post = (command: unknown) =>
      request("/api/chat/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
    for (const command of commands) {
      for (const caller of ["hub-roster", "agent"] as const) {
        const refused = await route(asDevice(post(command), caller));
        expect(refused?.status).toBe(403);
        expect(await refused?.json()).toEqual({
          category: "unauthorized",
          message:
            "Only you, from a window or a device you paired, can choose the model a thread's agents run on.",
        });
      }
    }
    expect(execute).not.toHaveBeenCalled();

    for (const command of commands) {
      for (const person of [post(command), asDevice(post(command), "host-person")]) {
        expect((await route(person))?.status).toBe(200);
        expect(execute).toHaveBeenLastCalledWith(
          expect.objectContaining({ kind: command.kind }),
          expect.objectContaining({ initiator: "user" }),
        );
        expect(
          (execute.mock.lastCall as ReadonlyArray<unknown> | undefined)?.[1],
        ).not.toHaveProperty("fromOutsideAgent");
      }
    }
    // A start that names no choice is not the person's alone.
    expect(
      (
        await route(
          asDevice(post({ kind: THREAD_COMMAND.text.create, title: "Plain" }), "hub-roster"),
        )
      )?.status,
    ).toBe(200);
  });

  it("answers a message once it is in for a client that asks, and once the reply ends for any other", async () => {
    const turnIds = {
      turnId: "73000000-0000-4000-8000-000000000061",
      attemptId: "73000000-0000-4000-8000-000000000062",
    };
    const target = { threadId: threadFixture.id, expectedVersion: 1 };
    for (const command of [
      { kind: THREAD_COMMAND.text.sendTurn, ...target, prompt: "Write for a while." },
      { kind: THREAD_COMMAND.text.retryTurn, ...target, ...turnIds },
      { kind: THREAD_COMMAND.text.resumeTurn, ...target, ...turnIds },
    ]) {
      const reply = Promise.withResolvers<void>();
      const accepted = { kind: "thread-updated", thread: threadFixture };
      const route = routeFixture({
        execute: async (
          _command: unknown,
          context: { readonly onTurnAccepted?: (result: unknown) => void },
        ) => {
          context.onTurnAccepted?.(accepted);
          await reply.promise;
          return accepted;
        },
      });
      const post = (headers: Record<string, string>) =>
        route(
          request("/api/chat/commands", {
            method: "POST",
            headers: { "content-type": "application/json", ...headers },
            body: JSON.stringify(command),
          }),
        );

      const early = await post({ prefer: "respond-async" });
      expect(early?.status).toBe(200);
      expect(early?.headers.get("preference-applied")).toBe("respond-async");
      expect(await early?.json()).toMatchObject({ kind: "thread-updated" });

      let answered = false;
      const late = post({}).then((response) => {
        answered = true;
        return response;
      });
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(answered).toBe(false);
      // The reply that fails after its message was accepted reaches the thread,
      // not the request that was already answered.
      reply.resolve();
      expect((await late)?.headers.get("preference-applied")).toBeNull();
    }
  });

  it("names an outside agent as the sender of its message whichever way it is answered", async () => {
    const accepted = { kind: "thread-updated", thread: threadFixture };
    const execute = vi.fn(
      async (
        _command: unknown,
        context: { readonly onTurnAccepted?: (result: unknown) => void },
      ) => {
        context.onTurnAccepted?.(accepted);
        return accepted;
      },
    );
    const route = routeFixture({ execute });
    const target = { threadId: threadFixture.id, expectedVersion: 1 };
    const post = (command: unknown, headers: Record<string, string> = {}) =>
      request("/api/chat/commands", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(command),
      });
    const senderOf = async (message: Request) => {
      expect((await route(message))?.status).toBe(200);
      return (execute.mock.lastCall?.[1] as { readonly sender?: unknown } | undefined)?.sender;
    };
    const message = { kind: THREAD_COMMAND.text.sendTurn, ...target, prompt: "Book the venue." };

    for (const headers of [{}, { prefer: "respond-async" }]) {
      expect(await senderOf(asDevice(post(message, headers), "agent", "Release bot"))).toEqual({
        kind: "outside-agent",
        name: "Release bot",
      });
      // A window and the person's own device send the person's words.
      expect(await senderOf(post(message, headers))).toBeUndefined();
      expect(await senderOf(asDevice(post(message, headers), "host-person"))).toBeUndefined();
    }
    // A retry runs the stored message again, which keeps the sender it has.
    const retry = {
      kind: THREAD_COMMAND.text.retryTurn,
      ...target,
      turnId: "73000000-0000-4000-8000-000000000061",
      attemptId: "73000000-0000-4000-8000-000000000062",
    };
    expect(await senderOf(asDevice(post(retry), "agent", "Release bot"))).toBeUndefined();
  });

  it("still reports a message the host refuses to a client that asked for the early answer", async () => {
    const route = routeFixture({
      execute: async () => {
        throw new FolderlessThreadServiceError({
          category: "stale",
          message: "The thread changed.",
        });
      },
    });
    const refused = await route(
      request("/api/chat/commands", {
        method: "POST",
        headers: { "content-type": "application/json", prefer: "respond-async" },
        body: JSON.stringify({
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: threadFixture.id,
          expectedVersion: 1,
          prompt: "Too late.",
        }),
      }),
    );
    expect(refused?.status).toBe(409);
  });

  it("keeps question file offers and receipts out of legacy Chat reads and command responses", async () => {
    const attempt = {
      pendingQuestion: { attachmentKinds: ["text", "image"], imageMediaTypes: ["image/jpeg"] },
      answeredQuestions: [
        { answerAttachments: [{ displayName: "example.txt" }], answer: "example" },
      ],
    };
    const route = routeFixture({
      read: () => ({ turns: [{ attempts: [attempt] }] }),
      execute: () => ({ kind: "attempt-updated", attempt }),
    });
    for (const accept of ["application/json", HARNESS_QUESTION_FILES_MEDIA_TYPE]) {
      const read = await route(request(`/api/chat/threads/${threadId}`, { headers: { accept } }));
      const answer = await route(
        request("/api/chat/commands", {
          method: "POST",
          headers: { "content-type": "application/json", accept },
          body: JSON.stringify({
            kind: THREAD_COMMAND.text.answerTurnQuestion,
            threadId,
            expectedVersion: 1,
            turnId: "73000000-0000-4000-8000-000000000061",
            attemptId: "73000000-0000-4000-8000-000000000062",
            requestId: "q",
            answer: "ok",
          }),
        }),
      );
      for (const response of [read, answer]) {
        expect(response?.status).toBe(200);
        const body = await response?.text();
        expect(body).toContain("example");
        for (const key of ["attachmentKinds", "imageMediaTypes", "answerAttachments"])
          expect(body?.includes(key)).toBe(accept === HARNESS_QUESTION_FILES_MEDIA_TYPE);
      }
    }
  });

  it("accepts large scoped Chat answers only on the file route and only from the person", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated", thread: threadFixture }));
    const route = routeFixture({ execute });
    const command = {
      kind: THREAD_COMMAND.text.answerTurnQuestion,
      threadId: threadFixture.id,
      expectedVersion: 1,
      turnId: "73000000-0000-4000-8000-000000000061",
      attemptId: "73000000-0000-4000-8000-000000000062",
      requestId: "runtime-q",
      answer: "written",
      attachments: [
        {
          threadId: threadFixture.id,
          requestId: "runtime-q",
          questionId: "q",
          displayName: "ref.png",
          mediaType: "image/png",
          data: "A".repeat(1_200_000),
        },
      ],
    };
    const post = (body: unknown, path = "/api/chat/question-files") =>
      request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await route(post(command)))?.status).toBe(200);
    expect((await route(post(command, "/api/chat/commands")))?.status).toBe(413);
    expect((await route(post({ ...command, attachments: undefined })))?.status).toBe(400);
    expect(
      (
        await route(
          post(
            { ...command, attachments: [{ ...command.attachments[0], data: "YQ==" }] },
            "/api/chat/commands",
          ),
        )
      )?.status,
    ).toBe(400);
    const restricted = post(command);
    const deviceId = "73000000-0000-4000-8000-000000000060" as never;
    bindPrincipalRouteContext(restricted, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "73000000-0000-4000-8000-000000000063" as never,
      }),
      scopeId: deviceId,
    });
    expect((await route(restricted))?.status).toBe(403);
    expect(execute).toHaveBeenCalledOnce();
  });

  it("speaks for the person only from a window or a device they paired, so no other device answers a secret question", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated", thread: threadFixture }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "73000000-0000-4000-8000-000000000060";
    const command = {
      kind: THREAD_COMMAND.text.answerTurnQuestion,
      threadId: threadFixture.id,
      expectedVersion: 1,
      turnId: "73000000-0000-4000-8000-000000000061",
      attemptId: "73000000-0000-4000-8000-000000000062",
      requestId: "q-secret",
      secretAnswer: "hunter2",
    };
    const post = () =>
      request("/api/chat/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
    const from = (admittedBy?: "host-person" | "hub-roster") => {
      const remote = post();
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "73000000-0000-4000-8000-000000000063" as never,
          ...(admittedBy === undefined ? {} : { admittedBy }),
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    for (const [sent, initiator] of [
      [post(), "user"],
      [from("host-person"), "user"],
      [from("hub-roster"), "agent"],
      [from(), "agent"],
    ] as const) {
      expect((await route(sent))?.status).toBe(200);
      expect(execute).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: THREAD_COMMAND.text.answerTurnQuestion }),
        expect.objectContaining({ initiator }),
      );
    }
  });

  it("believes that a message was typed only from the person's own window or a device they paired", async () => {
    const execute = vi.fn(async (_command: unknown, _context?: unknown) => ({
      kind: "thread-updated",
      thread: threadFixture,
    }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "73000000-0000-4000-8000-000000000070";
    const send = (typedByPerson: boolean) => ({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: threadFixture.id,
      expectedVersion: 1,
      prompt: "I prefer short answers.",
      ...(typedByPerson ? { typedByPerson: true } : {}),
    });
    const post = (body: unknown) =>
      request("/api/chat/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const from = (
      body: unknown,
      admittedBy?: "host-person" | "hub-roster",
      origin = "https://octant.invalid",
    ) => {
      const remote = post(body);
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin,
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "73000000-0000-4000-8000-000000000071" as never,
          ...(admittedBy === undefined ? {} : { admittedBy }),
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    const sent = async (body: Request) => {
      expect((await route(body))?.status).toBe(200);
      return execute.mock.lastCall?.[1] as { readonly typedByPerson?: true } | undefined;
    };

    expect((await sent(post(send(true))))?.typedByPerson).toBe(true);
    expect((await sent(from(send(true), "host-person")))?.typedByPerson).toBe(true);
    // A claim from a hub-introduced device, a restricted device, or an outside
    // agent's grant is ignored, and so is a send that makes no claim.
    expect((await sent(from(send(true), "hub-roster")))?.typedByPerson).toBeUndefined();
    expect((await sent(from(send(true))))?.typedByPerson).toBeUndefined();
    expect(
      (await sent(from(send(true), "host-person", AGENT_ACCESS_ORIGIN)))?.typedByPerson,
    ).toBeUndefined();
    expect((await sent(post(send(false))))?.typedByPerson).toBeUndefined();
  });

  it("rejects an attachment whose media type is not a type/subtype", async () => {
    const upload = vi.fn();
    const route = routeFixture({ uploadAttachment: upload });
    const response = await route(
      request("/api/chat/attachments", {
        method: "POST",
        headers: {
          "content-type": "not a type",
          "x-octant-chat-thread-id": String(threadId),
          "x-octant-chat-attachment-id": String(attachmentId),
          "x-octant-chat-display-name": encodeURIComponent("run.bin"),
        },
        body: new Uint8Array([1, 2, 3]),
      }),
    );
    expect(response?.status).toBe(400);
    expect(upload).not.toHaveBeenCalled();
  });

  it("discards an unsent attachment through the authenticated thread boundary", async () => {
    const purged = {
      id: attachmentId,
      threadId,
      displayName: "draft.png",
      mediaType: "image/png",
      byteLength: 5,
      digest: "a".repeat(64),
      status: "purged" as const,
      createdAt: now,
    };
    const discardAttachment = vi.fn(async () => purged);
    const readAttachment = vi.fn();
    const route = routeFixture({ discardAttachment, readAttachment });

    const response = await route(
      request(`/api/chat/attachments/${attachmentId}`, {
        method: "DELETE",
        headers: { "x-octant-chat-thread-id": String(threadId) },
      }),
    );

    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual(purged);
    expect(discardAttachment).toHaveBeenCalledWith(threadId, attachmentId);
    expect(readAttachment).not.toHaveBeenCalled();
  });

  it("hands back an attached file the model does not take natively as bytes, never as a page", async () => {
    const served = async (mediaType: string) => {
      const attachment = {
        id: attachmentId,
        threadId,
        displayName: "file",
        mediaType,
        byteLength: 3,
        digest: "a".repeat(64),
        status: "finalized" as const,
        createdAt: now,
      };
      const route = routeFixture({
        readAttachment: vi.fn(async () => new Uint8Array([1, 2, 3])),
        read: vi.fn(() => ({
          thread: threadFixture,
          turns: [],
          lastSequence: 0,
          contents: [],
          attachments: [attachment],
          citations: [],
          workItems: [],
        })),
      });
      const response = await route(
        request(`/api/chat/attachments/${attachmentId}`, {
          method: "GET",
          headers: { "x-octant-chat-thread-id": String(threadId) },
        }),
      );
      return response?.headers;
    };
    expect((await served("text/html"))?.get("content-type")).toBe("application/octet-stream");
    const image = await served("image/png");
    expect(image?.get("content-type")).toBe("image/png");
    expect(image?.get("x-content-type-options")).toBe("nosniff");
    // Opened directly, the bytes run nothing with any origin.
    expect(image?.get("content-security-policy")).toBe("default-src 'none'; sandbox");
  });

  it("answers a smaller picture of an attachment only through the read its thread allows", async () => {
    const attachment = {
      id: attachmentId,
      threadId,
      displayName: "error.png",
      mediaType: "image/png",
      byteLength: 3,
      digest: "a".repeat(64),
      status: "finalized" as const,
      createdAt: now,
    };
    const stored = new Uint8Array([1, 2, 3]);
    const readAttachment = vi.fn(async () => stored);
    const picture: AttachmentPicture = {
      mediaType: "image/jpeg",
      bytes: new Uint8Array([9, 9]),
      width: 2,
      height: 1,
    };
    const read = vi.fn(async (): Promise<AttachmentPicture | undefined> => picture);
    const service = {
      readAttachment,
      read: vi.fn(() => ({
        thread: threadFixture,
        turns: [],
        lastSequence: 0,
        contents: [],
        attachments: [attachment],
        citations: [],
        workItems: [],
      })),
    };
    const route = routeFixture(service, undefined, { attachmentPictures: { read } });
    const ask = (query: string, init: RequestInit = {}) =>
      route(
        request(`/api/chat/attachments/${attachmentId}/picture${query}`, {
          headers: { "x-octant-chat-thread-id": String(threadId) },
          ...init,
        }),
      );

    const response = await ask("?size=small");
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("image/jpeg");
    expect(response?.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await response!.arrayBuffer())).toEqual(picture.bytes);
    expect(readAttachment).toHaveBeenCalledWith(threadId, attachmentId);
    expect(read).toHaveBeenCalledWith({
      bytes: stored,
      digest: attachment.digest,
      mediaType: "image/png",
      size: "small",
    });

    readAttachment.mockClear();
    expect((await ask("?size=original"))?.status).toBe(400);
    expect((await ask(""))?.status).toBe(400);
    expect((await ask("?size=small&thread=other"))?.status).toBe(400);
    expect((await ask("?size=small", { method: "POST" }))?.status).toBe(400);
    expect((await ask("?size=small", { headers: {} }))?.status).toBe(400);
    expect(readAttachment).not.toHaveBeenCalled();

    // An attachment of another thread, or a thread that cannot be read, is
    // refused by the attachment's own read before anything is drawn.
    read.mockClear();
    readAttachment.mockRejectedValueOnce(
      new FolderlessThreadServiceError({
        category: "invalid",
        message: "Attachment is not available.",
      }),
    );
    expect((await ask("?size=small"))?.status).toBe(400);
    expect(read).not.toHaveBeenCalled();

    read.mockResolvedValueOnce(undefined);
    expect((await ask("?size=large"))?.status).toBe(404);
    expect(
      (
        await routeFixture(service)(
          request(`/api/chat/attachments/${attachmentId}/picture?size=small`, {
            headers: { "x-octant-chat-thread-id": String(threadId) },
          }),
        )
      )?.status,
    ).toBe(503);
  });

  it("serves attachments and pictures from single-row metadata without loading the full thread", async () => {
    const attachment = {
      id: attachmentId,
      threadId,
      displayName: "photo.png",
      mediaType: "image/png",
      byteLength: 3,
      digest: "a".repeat(64),
      status: "finalized" as const,
      createdAt: now,
    };
    const stored = new Uint8Array([1, 2, 3]);
    const readThread = vi.fn(() => {
      throw new Error("should not read full thread");
    });
    const readAttachmentWithMetadata = vi.fn(async () => ({
      bytes: stored,
      metadata: attachment,
    }));
    const readPicture = vi.fn(async (): Promise<AttachmentPicture | undefined> => ({
      mediaType: "image/jpeg",
      bytes: new Uint8Array([7, 8]),
      width: 2,
      height: 1,
    }));
    const route = routeFixture({ read: readThread, readAttachmentWithMetadata }, undefined, {
      attachmentPictures: { read: readPicture },
    });

    const raw = await route(
      request(`/api/chat/attachments/${attachmentId}`, {
        headers: { "x-octant-chat-thread-id": String(threadId) },
      }),
    );
    expect(raw?.status).toBe(200);
    expect(raw?.headers.get("content-type")).toBe("image/png");

    const picture = await route(
      request(`/api/chat/attachments/${attachmentId}/picture?size=small`, {
        headers: { "x-octant-chat-thread-id": String(threadId) },
      }),
    );
    expect(picture?.status).toBe(200);
    expect(picture?.headers.get("content-type")).toBe("image/jpeg");
    expect(readThread).not.toHaveBeenCalled();
    expect(readAttachmentWithMetadata).toHaveBeenCalledTimes(2);
  });

  it("opens the event response before a future frame arrives", async () => {
    let releaseFrame!: () => void;
    const frameReady = new Promise<void>((resolve) => {
      releaseFrame = resolve;
    });
    const subscribe = vi.fn(async function* () {
      await frameReady;
      yield frame42;
    });
    const route = routeFixture({ subscribe });
    const responsePromise = route(request(`/api/chat/threads/${threadId}/events?afterSequence=41`));

    const openedBeforeFrame = await Promise.race([
      responsePromise.then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 25)),
    ]);
    releaseFrame();

    expect(openedBeforeFrame).toBe(true);
    await expect(collectFrames(responsePromise)).resolves.toEqual([frame42]);
  });

  it("returns bounded ordered replay frames after the cursor", async () => {
    const subscribe = vi.fn(async function* () {
      yield frame42;
      yield frame43;
    });
    const route = routeFixture({ subscribe });
    const frames = await collectFrames(
      route(request(`/api/chat/threads/${threadId}/events?afterSequence=41`)),
    );
    expect(frames).toEqual([frame42, frame43]);
    expect(subscribe).toHaveBeenCalledWith(threadId, 41, expect.any(AbortSignal), {
      contents: false,
      compaction: false,
      appended: false,
      toolSteps: false,
    });
  });

  it("passes on a subscriber's request for delta bodies and refuses any other value", async () => {
    const subscribe = vi.fn(async function* () {
      yield frame42;
    });
    const route = routeFixture({ subscribe });
    await collectFrames(
      route(request(`/api/chat/threads/${threadId}/events?afterSequence=41&contents=1`)),
    );
    expect(subscribe).toHaveBeenCalledWith(threadId, 41, expect.any(AbortSignal), {
      contents: true,
      compaction: false,
      appended: false,
      toolSteps: false,
    });

    const refused = await route(
      request(`/api/chat/threads/${threadId}/events?afterSequence=41&contents=yes`),
    );
    expect(refused?.status).toBe(400);
  });

  it("passes on a subscriber's request for compaction outcomes and refuses any other value", async () => {
    const subscribe = vi.fn(async function* () {
      yield frame42;
    });
    const route = routeFixture({ subscribe });
    await collectFrames(
      route(
        request(
          `/api/chat/threads/${threadId}/events?afterSequence=41&contents=1&compaction=1&appended=1&toolSteps=1`,
        ),
      ),
    );
    expect(subscribe).toHaveBeenCalledWith(threadId, 41, expect.any(AbortSignal), {
      contents: true,
      compaction: true,
      appended: true,
      toolSteps: true,
    });

    for (const query of [
      "compaction=yes",
      "compaction=1&compaction=1",
      "appended=yes",
      "toolSteps=yes",
    ]) {
      const refused = await route(
        request(`/api/chat/threads/${threadId}/events?afterSequence=41&${query}`),
      );
      expect(refused?.status).toBe(400);
    }

    // An opt-in this host does not know is ignored, not refused, so a newer
    // client on an older host still streams instead of failing on skew.
    await collectFrames(
      route(request(`/api/chat/threads/${threadId}/events?afterSequence=41&futureoptin=1`)),
    );
    expect(subscribe).toHaveBeenCalledWith(threadId, 41, expect.any(AbortSignal), {
      contents: false,
      compaction: false,
      appended: false,
      toolSteps: false,
    });
  });

  it("holds an idle events stream open and continues from its cursor after the next commit", async () => {
    let signalChange!: () => void;
    const changed = new Promise<void>((resolve) => {
      signalChange = resolve;
    });
    let waits = 0;
    const subscribe = vi.fn(async function* (_threadId: unknown, afterSequence: number) {
      if (afterSequence === 41 && subscribe.mock.calls.length === 2) yield frame42;
      return afterSequence;
    });
    const route = routeFixture({ subscribe }, undefined, {
      // The first wait ends with a commit; later waits see nothing and run
      // into the idle bound, which is what closes the stream.
      waitForThreadChange: () => (++waits === 1 ? changed : new Promise<void>(() => {})),
      idleWaitMs: 30,
    });
    const responsePromise = route(request(`/api/chat/threads/${threadId}/events?afterSequence=41`));
    const framesPromise = collectFrames(responsePromise);

    await new Promise((resolve) => setTimeout(resolve, 10));
    signalChange();

    await expect(framesPromise).resolves.toEqual([frame42]);
    expect(subscribe.mock.calls.map((call) => call[1])).toEqual([41, 41]);
  });

  it("closes an idle events stream at the idle bound and releases its change wait", async () => {
    let waitAborted = false;
    const subscribe = vi.fn(async function* () {});
    const route = routeFixture({ subscribe }, undefined, {
      waitForThreadChange: (signal) =>
        new Promise<void>((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            waitAborted = true;
            reject(new Error("aborted"));
          });
        }),
      idleWaitMs: 20,
    });

    await expect(
      collectFrames(route(request(`/api/chat/threads/${threadId}/events?afterSequence=41`))),
    ).resolves.toEqual([]);
    expect(waitAborted).toBe(true);
    expect(subscribe).toHaveBeenCalledOnce();
  });

  it("continues an idle events stream from the last journal entry it scanned, not the last frame it sent", async () => {
    let signalChange!: () => void;
    const changed = new Promise<void>((resolve) => {
      signalChange = resolve;
    });
    let waits = 0;
    // The first replay walks entries 42-45 that belong to other threads and
    // yields nothing; the pass after the commit must start at 45, not 41.
    const subscribe = vi.fn(async function* (_threadId: unknown, afterSequence: number) {
      if (afterSequence === 41) return 45;
      if (afterSequence === 45) yield { ...frame42, sequence: 46 } as FolderlessThreadEventFrame;
      return afterSequence;
    });
    const route = routeFixture({ subscribe }, undefined, {
      waitForThreadChange: () => (++waits === 1 ? changed : new Promise<void>(() => {})),
      idleWaitMs: 30,
    });
    const framesPromise = collectFrames(
      route(request(`/api/chat/threads/${threadId}/events?afterSequence=41`)),
    );

    await new Promise((resolve) => setTimeout(resolve, 10));
    signalChange();

    await expect(framesPromise).resolves.toEqual([{ ...frame42, sequence: 46 }]);
    expect(subscribe.mock.calls.map((call) => call[1])).toEqual([41, 45]);
  });

  it("does not miss a commit that lands while the replay is still running", async () => {
    const feed = new MachineChangeFeed();
    const subscribe = vi.fn(async function* (_threadId: unknown, afterSequence: number) {
      // A commit published mid-replay must wake the next pass; a wait armed
      // only after the replay would snapshot the feed past it and idle out.
      if (subscribe.mock.calls.length === 1) feed.publish(["chat-navigation"]);
      if (afterSequence === 41 && subscribe.mock.calls.length === 2) yield frame42;
      return afterSequence;
    });
    const route = routeFixture({ subscribe }, undefined, {
      waitForThreadChange: (signal) => feed.waitFor("chat-navigation", signal),
      idleWaitMs: 30,
    });

    await expect(
      collectFrames(route(request(`/api/chat/threads/${threadId}/events?afterSequence=41`))),
    ).resolves.toEqual([frame42]);
    expect(subscribe.mock.calls.map((call) => call[1])).toEqual([41, 41]);
  });

  it("fails a live replay stream whose NDJSON line exceeds the one MiB bound", async () => {
    const oversizedFrame = {
      threadId,
      sequence: 42,
      event: {
        kind: "thread-updated" as const,
        thread: {
          ...threadFixture,
          title: "x".repeat(1_100_000),
        },
      },
    } as FolderlessThreadEventFrame;
    const subscribe = vi.fn(async function* () {
      yield oversizedFrame;
    });
    const route = routeFixture({ subscribe });
    const response = await route(request(`/api/chat/threads/${threadId}/events?afterSequence=41`));
    expect(response?.status).toBe(200);
    await expect(response?.text()).rejects.toThrow("Thread replay frame is too large.");
  });

  const turnId = "00000000-0000-4000-8000-000000000805";
  const windowView = {
    thread: threadFixture,
    turns: [],
    lastSequence: 4,
    contents: [],
    attachments: [],
    citations: [],
    workItems: [],
    workListVersion: 0,
    followUpVersion: 0,
  };

  it("answers a thread window with the page the service read and no-store", async () => {
    const readWindow = vi.fn(() => ({
      version: 1,
      view: windowView,
      hasEarlier: true,
      hasLater: true,
      supersededTurnCount: 2,
    }));
    const route = routeFixture({ readWindow });
    const response = await route(
      request(`/api/chat/threads/${threadId}/window?limit=30&through=${turnId}`),
    );

    expect(response?.status).toBe(200);
    expect(response?.headers.get("cache-control")).toBe("no-store");
    await expect(response?.json()).resolves.toMatchObject({
      version: 1,
      hasEarlier: true,
      hasLater: true,
      supersededTurnCount: 2,
    });
    expect(readWindow).toHaveBeenCalledWith(threadId, { limit: 30, through: turnId });
  });

  it("refuses a malformed window query before reading anything", async () => {
    const readWindow = vi.fn();
    const route = routeFixture({ readWindow });
    for (const query of [
      "",
      "?limit=0",
      "?limit=51",
      "?limit=30&limit=30",
      "?limit=-1",
      "?limit=30&cursor=next",
      `?limit=30&before=${turnId}&before=${turnId}`,
      `?limit=30&before=${turnId}&after=${turnId}`,
      "?limit=30&before=not-a-turn",
    ]) {
      const response = await route(request(`/api/chat/threads/${threadId}/window${query}`));
      expect(response?.status, query).toBe(400);
    }
    const posted = await route(
      request(`/api/chat/threads/${threadId}/window?limit=30`, { method: "POST" }),
    );
    expect(posted?.status).toBe(400);
    expect(readWindow).not.toHaveBeenCalled();
  });

  it("refuses a window read without a window capability", async () => {
    const readWindow = vi.fn();
    const route = routeFixture({ readWindow });
    const response = await route(
      new Request(`http://127.0.0.1/api/chat/threads/${threadId}/window?limit=30`),
    );

    expect(response?.status).toBe(401);
    expect(readWindow).not.toHaveBeenCalled();
  });

  it("answers 409 stale for a window anchored on a turn the conversation no longer holds", async () => {
    const readWindow = vi.fn(() => {
      throw new FolderlessThreadServiceError({
        category: "stale",
        message: "That message is no longer part of this conversation.",
      });
    });
    const route = routeFixture({ readWindow });
    const response = await route(
      request(`/api/chat/threads/${threadId}/window?limit=30&before=${turnId}`),
    );

    expect(response?.status).toBe(409);
    await expect(response?.json()).resolves.toMatchObject({ category: "stale" });
  });

  it("answers the whole-thread read with the view the service read and no-store", async () => {
    const read = vi.fn(() => windowView);
    const readWindow = vi.fn();
    const route = routeFixture({ read, readWindow });
    const response = await route(request(`/api/chat/threads/${threadId}`));

    expect(response?.status).toBe(200);
    expect(response?.headers.get("cache-control")).toBe("no-store");
    await expect(response?.json()).resolves.toEqual(windowView);
    expect(readWindow).not.toHaveBeenCalled();
  });
});

const toolsOffCommands = [
  {
    kind: THREAD_COMMAND.text.createToolsOff,
    toolsOff: true,
    providerInstanceId: threadFixture.providerInstanceId,
    modelId: "local:latest",
    title: "Plain",
  },
  {
    kind: THREAD_COMMAND.text.sendToolsOffTurn,
    threadId,
    expectedVersion: 1,
    submissionId: "73000000-0000-4000-8000-000000000052",
    prompt: "Hello",
  },
];

function postToolsOff(command: unknown, path = "/api/chat/commands") {
  return request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(command),
  });
}

function asDevice(
  request: Request,
  caller: "host-person" | "hub-roster" | "agent",
  agentName?: string,
) {
  bindPrincipalRouteContext(request, {
    principal: createRemoteDevicePrincipal({
      hostId: decodeStableHostId("73000000-0000-4000-8000-000000000050"),
      deviceId: Schema.decodeUnknownSync(DeviceId)(windowId),
      credentialGeneration: 1,
      origin: caller === "agent" ? AGENT_ACCESS_ORIGIN : "https://octant.invalid",
      protocolVersion: 1,
      capabilityDigest: "b".repeat(64),
      sessionId: Schema.decodeUnknownSync(RemoteSessionId)("73000000-0000-4000-8000-000000000051"),
      ...(caller === "agent" ? {} : { admittedBy: caller }),
    }),
    scopeId: windowId,
    ...(agentName === undefined ? {} : { agentName }),
    abortSignal: new AbortController().signal,
  });
  return request;
}

function request(path: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  if (!headers.has("x-octant-window-capability")) {
    headers.set("x-octant-window-capability", capability);
  }
  return new Request(`http://127.0.0.1${path}`, { ...init, headers });
}

async function collectFrames(
  responsePromise: Promise<Response | undefined>,
): Promise<FolderlessThreadEventFrame[]> {
  const response = await responsePromise;
  const text = await response?.text();
  return (text ?? "")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as FolderlessThreadEventFrame);
}

/** Every integer from `first` to `last`, counting up or down. */
function range(first: number, last: number): ReadonlyArray<number> {
  const step = first <= last ? 1 : -1;
  return Array.from({ length: Math.abs(last - first) + 1 }, (_, index) => first + index * step);
}

/**
 * Chat `n` is newer than Chat `n - 1`, except that those from `tied.from` to
 * `tied.to` share one update time. Rows are stored newest id first, so the
 * order a read returns cannot come from the order they were written.
 */
async function withStoredChats(
  count: number,
  read: (route: ReturnType<typeof routeFixture>) => Promise<void>,
  tied: { readonly from: number; readonly to: number } = { from: 0, to: 0 },
) {
  const directory = await mkdtemp(join(tmpdir(), "octant-chat-pages-"));
  const connection = openSqlite(join(directory, "events.sqlite3"));
  try {
    applyMigrations(connection, MIGRATIONS, () => now);
    connection
      .prepare(`
        WITH RECURSIVE rows(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM rows WHERE n < ?),
          keyed(n, id, stamp) AS (
            SELECT n, '82100000-0000-4000-8000-' || printf('%012d', n),
              strftime('%Y-%m-%dT%H:%M:%fZ',
                1784000000 + CASE WHEN n BETWEEN ? AND ? THEN ? ELSE n END, 'unixepoch')
            FROM rows)
        INSERT INTO thread_projection
          (stream, thread_id, project_id, lifecycle, schema_version, thread_json, aggregate_version, updated_at, last_sequence)
        SELECT 'thread.text', id, NULL, 'active', 1,
          json_set(?, '$.id', id, '$.updatedAt', stamp), ?, stamp, n FROM keyed
        ORDER BY n DESC
      `)
      .run(
        count,
        tied.from,
        tied.to,
        tied.from,
        JSON.stringify(threadFixture),
        threadFixture.version,
      );
    const service = new FolderlessThreadService({
      dataDirectory: directory,
      persistence: {
        status: () => ({ state: "current", integrity: "ok" }),
        readFolderlessThreadNavigation: (
          options?: Parameters<typeof readFolderlessThreadNavigation>[1],
        ) => readFolderlessThreadNavigation(connection, options),
      },
    } as never);
    await read(routeFixture({ navigation: service.navigation.bind(service) }));
  } finally {
    connection.close();
    await rm(directory, { recursive: true, force: true });
  }
}

function routeFixture(
  overrides: Record<string, unknown> = {},
  maxJsonBodySize?: number,
  dependencies: Partial<Parameters<typeof createFolderlessThreadRouteHandler>[0]> = {},
) {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  const service = {
    bootstrap: vi.fn(async () => ({
      settings: {
        defaultProviderInstanceId: "10000000-0000-4000-8000-000000000001",
        defaultModelId: "model-a",
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        defaultPersonalityInstructions: "Be calm.",
        version: 1,
        updatedAt: now,
      },
      threads: [],
    })),
    navigation: vi.fn(() => ({ threads: [] })),
    archivedThreads: vi.fn(() => ({ threads: [] })),
    search: vi.fn(() => []),
    searchTranscript: vi.fn(() => ({ query: "", hits: [], truncated: false })),
    read: vi.fn(() => ({
      thread: threadFixture,
      turns: [],
      lastSequence: 0,
      contents: [],
      attachments: [],
      citations: [],
      workItems: [],
    })),
    execute: vi.fn(),
    uploadAttachment: vi.fn(),
    discardAttachment: vi.fn(),
    readAttachment: vi.fn(),
    subscribe: vi.fn(async function* () {}),
    ...overrides,
  };
  return createFolderlessThreadRouteHandler({
    service: service as never,
    windowAuthorityStore: store,
    now: () => 1,
    ...(maxJsonBodySize === undefined ? {} : { maxJsonBodySize }),
    ...dependencies,
  });
}

describe("a Chat send's image check", () => {
  it("holds while a local window's authority stands and fails once it is revoked", () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const check = imagesCurrentFor(
      request("/api/chat/commands", { method: "POST" }),
      store,
      () => 1,
    );
    expect(check.imagesCurrent?.()).toBe(true);
    store.revoke(windowId);
    expect(check.imagesCurrent?.()).toBe(false);
  });
});

describe("Chat mutations from a hub-introduced device", () => {
  it("holds Chat creates, turns, stops, question answers, moves, settings, and attachments to the Act item", async () => {
    const namedProject = "00000000-0000-4000-8000-000000000811";
    const otherProject = "00000000-0000-4000-8000-000000000812";
    const namedThreadId = decodeThreadId("00000000-0000-4000-8000-000000000813");
    const otherThreadId = decodeThreadId("00000000-0000-4000-8000-000000000814");
    const unprojectedThreadId = decodeThreadId("00000000-0000-4000-8000-000000000815");
    const turnId = "00000000-0000-4000-8000-000000000816";
    const attemptId = "00000000-0000-4000-8000-000000000817";
    const remoteDeviceId = "00000000-0000-4000-8000-000000000818";

    const execute = vi.fn(async () => ({ kind: "thread-updated", thread: threadFixture }));
    const uploadAttachment = vi.fn(async () => ({ id: attachmentId }));
    const discardAttachment = vi.fn(async () => ({ kind: "attachment-updated" }));
    const read = vi.fn((id: string) => ({
      thread: {
        ...threadFixture,
        id,
        ...(id === String(namedThreadId)
          ? { projectId: namedProject }
          : id === String(otherThreadId)
            ? { projectId: otherProject }
            : {}),
      },
      turns: [],
      lastSequence: 0,
      contents: [],
      attachments: [],
      citations: [],
      workItems: [],
    }));
    const grant: { current: HubGrant } = {
      current: { items: ["roster", "introduce", "act"], actProjects: [namedProject as never] },
    };
    const readThread = (id: string) => read(id).thread;
    const route = routeFixture(
      { execute, readThread, uploadAttachment, discardAttachment },
      undefined,
      {
        hubActScope: () =>
          hubActScopeFromSpokeLink({
            status: () => ({ membership: "member", grant: grant.current }) as never,
          }),
      },
    );
    const asRemote = (req: Request, admittedBy: "host-person" | "hub-roster" = "hub-roster") => {
      bindPrincipalRouteContext(req, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000819" as never,
          admittedBy,
        }),
        scopeId: remoteDeviceId as never,
      });
      return req;
    };
    const postCommand = (body: unknown, admittedBy: "host-person" | "hub-roster" = "hub-roster") =>
      asRemote(
        request("/api/chat/commands", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
        admittedBy,
      );

    // Allowed inside the named Act Project.
    expect(
      (
        await route(
          postCommand({
            kind: THREAD_COMMAND.text.create,
            title: "Allowed",
            projectId: namedProject,
          }),
        )
      )?.status,
    ).toBe(200);
    expect(
      (
        await route(
          postCommand({
            kind: THREAD_COMMAND.text.sendTurn,
            threadId: namedThreadId,
            expectedVersion: 2,
            prompt: "hi",
          }),
        )
      )?.status,
    ).toBe(200);
    expect(
      (
        await route(
          postCommand({
            kind: THREAD_COMMAND.text.retryTurn,
            threadId: namedThreadId,
            expectedVersion: 2,
            turnId,
            attemptId,
          }),
        )
      )?.status,
    ).toBe(200);
    expect(
      (
        await route(
          postCommand({
            kind: THREAD_COMMAND.text.resumeTurn,
            threadId: namedThreadId,
            expectedVersion: 2,
            turnId,
            attemptId,
          }),
        )
      )?.status,
    ).toBe(200);
    expect(
      (
        await route(
          postCommand({
            kind: THREAD_COMMAND.text.interruptTurn,
            threadId: namedThreadId,
            expectedVersion: 2,
            turnId,
            attemptId,
          }),
        )
      )?.status,
    ).toBe(200);
    expect(
      (
        await route(
          postCommand({
            kind: THREAD_COMMAND.text.answerTurnQuestion,
            threadId: namedThreadId,
            expectedVersion: 2,
            turnId,
            attemptId,
            requestId: "q1",
            answer: "yes",
          }),
        )
      )?.status,
    ).toBe(200);
    expect(execute).toHaveBeenCalledTimes(6);

    // Refused outside the named Act Project or without a Project.
    const refusedCases: ReadonlyArray<{ readonly body: unknown; readonly verb: string }> = [
      { body: { kind: THREAD_COMMAND.text.create, title: "No project" }, verb: "start threads" },
      {
        body: { kind: THREAD_COMMAND.text.create, title: "Other", projectId: otherProject },
        verb: "start threads",
      },
      {
        body: {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: otherThreadId,
          expectedVersion: 2,
          prompt: "hi",
        },
        verb: "send turns",
      },
      {
        body: {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: unprojectedThreadId,
          expectedVersion: 2,
          prompt: "hi",
        },
        verb: "send turns",
      },
      {
        body: {
          kind: THREAD_COMMAND.text.interruptTurn,
          threadId: otherThreadId,
          expectedVersion: 2,
          turnId,
          attemptId,
        },
        verb: "stop turns",
      },
      {
        body: {
          kind: THREAD_COMMAND.text.answerTurnQuestion,
          threadId: otherThreadId,
          expectedVersion: 2,
          turnId,
          attemptId,
          requestId: "q1",
          answer: "yes",
        },
        verb: "answer approvals or questions",
      },
      {
        body: {
          kind: THREAD_COMMAND.text.move,
          threadId: namedThreadId,
          expectedVersion: 2,
          projectId: otherProject,
        },
        verb: "send turns",
      },
      {
        body: {
          kind: THREAD_COMMAND.text.updateSettings,
          expectedVersion: 1,
          defaultResearchEnabled: false,
          defaultResearchRouting: "automatic",
          defaultPersonalityInstructions: "Be calm.",
        },
        verb: "send turns",
      },
    ];
    for (const entry of refusedCases) {
      const response = await route(postCommand(entry.body));
      expect(response?.status).toBe(403);
      expect(await response?.json()).toMatchObject({
        category: "unauthorized",
        message: expect.stringContaining(entry.verb),
      });
    }
    expect(execute).toHaveBeenCalledTimes(6);

    // Attachment upload & discard follow Act as well.
    expect(
      (
        await route(
          asRemote(
            request("/api/chat/attachments", {
              method: "POST",
              headers: {
                "content-type": "text/plain",
                "x-octant-chat-thread-id": String(otherThreadId),
                "x-octant-chat-attachment-id": String(attachmentId),
                "x-octant-chat-display-name": "note.txt",
              },
              body: "hello",
            }),
          ),
        )
      )?.status,
    ).toBe(403);
    expect(
      (
        await route(
          asRemote(
            request(`/api/chat/attachments/${attachmentId}`, {
              method: "DELETE",
              headers: { "x-octant-chat-thread-id": String(otherThreadId) },
            }),
          ),
        )
      )?.status,
    ).toBe(403);
    expect(uploadAttachment).not.toHaveBeenCalled();
    expect(discardAttachment).not.toHaveBeenCalled();

    // Unticking Act refuses even the previously named Project, while host-person still succeeds.
    grant.current = { items: ["roster", "introduce"], actProjects: [] };
    expect(
      (
        await route(
          postCommand({
            kind: THREAD_COMMAND.text.sendTurn,
            threadId: namedThreadId,
            expectedVersion: 2,
            prompt: "hi",
          }),
        )
      )?.status,
    ).toBe(403);
    expect(
      (
        await route(
          postCommand(
            {
              kind: THREAD_COMMAND.text.sendTurn,
              threadId: otherThreadId,
              expectedVersion: 2,
              prompt: "hi",
            },
            "host-person",
          ),
        )
      )?.status,
    ).toBe(200);
  });

  it("opens cited host text and images read-only in Chat and enforces Strict, no-folder, protected-file, and person-only boundaries", async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), "octant-chat-cited-")));
    try {
      const pngBytes = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      ]);
      await mkdir(join(base, "docs"), { recursive: true });
      await writeFile(join(base, "docs", "notes.md"), "# Notes\n");
      await writeFile(join(base, "docs", "chart.png"), pngBytes);
      await writeFile(
        join(base, "docs", "raw.bin"),
        new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x00]),
      );
      await writeFile(join(base, "docs", "token.secret"), "SECRET");

      let strict = false;
      let toolsOff = false;
      const otherWindowId = decodeWindowId("00000000-0000-4000-8000-000000000899");
      const otherCapability = `${"B".repeat(42)}A`;
      const store = new WindowAuthorityStore();
      store.register({ windowId, capability, now: 0 });
      store.register({ windowId: otherWindowId, capability: otherCapability, now: 0 });
      const route = createFolderlessThreadRouteHandler({
        service: {
          bootstrap: vi.fn(),
          navigation: vi.fn(),
          search: vi.fn(),
          searchTranscript: vi.fn(),
          readThread: vi.fn(() =>
            toolsOff ? { ...threadFixture, toolsOff: true } : threadFixture,
          ),
          execute: vi.fn(),
          uploadAttachment: vi.fn(),
          discardAttachment: vi.fn(),
          readAttachment: vi.fn(),
          subscribe: vi.fn(),
        } as never,
        windowAuthorityStore: store,
        now: () => 1,
        homeDirectory: base,
        resolveStrict: () => strict,
        protectedRefusal: (path) =>
          path.endsWith(".secret") ? "Protected by your list." : undefined,
      });

      const postCited = (path: string, reqModifier?: (req: Request) => Request) => {
        const req = request("/api/chat/cited-file", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId, path }),
        });
        return route(reqModifier === undefined ? req : reqModifier(req));
      };

      toolsOff = true;
      expect((await postCited("~/docs/notes.md"))?.status).toBe(403);
      toolsOff = false;

      // Relative paths are refused because Chat has no bound Project folder.
      const relative = await postCited("docs/notes.md");
      expect(relative?.status).toBe(200);
      expect(decodeFolderlessCitedFileResultEnvelope(await relative?.json()).result).toMatchObject({
        status: "refused",
        reason: "no-folder",
      });

      // Tilde/absolute Markdown file opens read-only and serves content to this window only.
      const mdRes = await postCited("~/docs/notes.md");
      expect(mdRes?.status).toBe(200);
      const mdEnv = decodeFolderlessCitedFileResultEnvelope(await mdRes?.json());
      expect(mdEnv.result).toMatchObject({
        status: "host-file",
        path: join(base, "docs", "notes.md"),
      });
      if (mdEnv.result.status !== "host-file") throw new Error("expected host-file");
      const contentPath = `/api/chat/cited-file/content/${mdEnv.result.content.contentId}`;
      const ownContent = await route(request(contentPath));
      expect(ownContent?.status).toBe(200);
      expect(await ownContent?.text()).toBe("# Notes\n");
      const foreignContent = await route(
        new Request(`http://127.0.0.1${contentPath}`, {
          headers: { "x-octant-window-capability": otherCapability },
        }),
      );
      expect(foreignContent?.status).toBe(403);

      // Valid PNG opens as host-image and serves exact bytes.
      const imgRes = await postCited(join(base, "docs", "chart.png"));
      expect(imgRes?.status).toBe(200);
      const imgEnv = decodeFolderlessCitedFileResultEnvelope(await imgRes?.json());
      expect(imgEnv.result).toMatchObject({
        status: "host-image",
        path: join(base, "docs", "chart.png"),
        mediaType: "image/png",
      });
      if (imgEnv.result.status !== "host-image") throw new Error("expected host-image");
      const imgBytesRes = await route(
        request(`/api/chat/cited-file/content/${imgEnv.result.content.contentId}`),
      );
      expect(imgBytesRes?.status).toBe(200);
      expect(Buffer.compare(new Uint8Array(await imgBytesRes!.arrayBuffer()), pngBytes)).toBe(0);

      // Non-image binary returns read-only binary notice.
      const binRes = await postCited(join(base, "docs", "raw.bin"));
      expect(decodeFolderlessCitedFileResultEnvelope(await binRes?.json()).result).toEqual({
        status: "host-read-only",
        path: join(base, "docs", "raw.bin"),
        byteLength: 5,
        reason: "binary",
      });

      // Protected files are refused for everyone.
      const secretRes = await postCited(join(base, "docs", "token.secret"));
      expect(decodeFolderlessCitedFileResultEnvelope(await secretRes?.json()).result).toEqual({
        status: "refused",
        reason: "protected",
        message: "Protected by your list.",
      });

      // Strict refuses every host path in Chat.
      strict = true;
      const strictRes = await postCited(join(base, "docs", "notes.md"));
      expect(decodeFolderlessCitedFileResultEnvelope(await strictRes?.json()).result).toMatchObject(
        {
          status: "refused",
          reason: "strict",
          message: expect.stringContaining("Strict is on"),
        },
      );

      // Non-host-person remote device is refused.
      strict = false;
      const remoteRes = await postCited(join(base, "docs", "notes.md"), (req) => {
        bindPrincipalRouteContext(req, {
          principal: createRemoteDevicePrincipal({
            admittedBy: "hub-roster",
            deviceId: "00000000-0000-4000-8000-00000000d001" as never,
            hostId: "00000000-0000-4000-8000-00000000d002" as never,
            credentialGeneration: 1,
            origin: "https://octant.example",
            protocolVersion: 1,
            capabilityDigest: "c".repeat(64),
            sessionId: "00000000-0000-4000-8000-00000000d003" as never,
          }),
          scopeId: windowId,
        });
        return req;
      });
      expect(remoteRes?.status).toBe(200);
      expect(decodeFolderlessCitedFileResultEnvelope(await remoteRes?.json()).result).toMatchObject(
        {
          status: "refused",
          reason: "person-only",
        },
      );
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
