import { decodeWindowId, MAX_FOLDERLESS_TRANSCRIPT_SEARCH_HITS } from "@octant/contracts";
import type { DeviceId, RemoteSessionId, StableHostId } from "@octant/contracts/remote-access";
import { createRemoteDevicePrincipal } from "./clientPrincipal";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { describe, expect, it, vi } from "vitest";
import type {
  ThreadSearchRows,
  ThreadSearchVisibleThread,
} from "./persistence/threadSearchProjection";
import { createThreadSearchRouteHandler, type ThreadSearchSources } from "./threadSearchRoutes";
import { WindowAuthorityStore } from "./windowAuthorityStore";

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("86000000-0000-4000-8000-000000000001");
const projectId = "86000000-0000-4000-8000-000000000002";
const folderlessThread = "86000000-0000-4000-8000-000000000003";
const folderThread = "86000000-0000-4000-8000-000000000004";
const checkoutThread = "86000000-0000-4000-8000-000000000005";
const hiddenThread = "86000000-0000-4000-8000-000000000006";
const folderlessTurn = "86000000-0000-4000-8000-000000000007";
const operation = "86000000-0000-4000-8000-000000000008";
const otherProjectId = "86000000-0000-4000-8000-000000000009";
const absentProjectId = "86000000-0000-4000-8000-00000000000a";
const now = "2026-11-14T10:00:00.000Z";

describe("search across modes", () => {
  it("limits search and find to ordinary text threads for a restricted reader", async () => {
    const search = vi.fn((): ThreadSearchRows => ({ matches: [], truncated: false }));
    const route = fixture({
      search,
      chat: () => [
        { id: folderlessThread, title: "Ordinary", lifecycle: "active", updatedAt: now },
        { id: hiddenThread, title: "Private", lifecycle: "active", updatedAt: now, toolsOff: true },
      ],
    });
    const remote = (query: string) => {
      const req = new Request(`http://127.0.0.1/api/search?q=test&${query}`);
      bindPrincipalRouteContext(req, {
        principal: createRemoteDevicePrincipal({
          hostId: projectId as StableHostId,
          deviceId: otherProjectId as DeviceId,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: absentProjectId as RemoteSessionId,
          admittedBy: "host-person",
          accessLevel: "read-only",
        }),
        scopeId: windowId,
      });
      return route(req);
    };
    expect((await remote("scope=chat"))?.status).toBe(200);
    expect(search).toHaveBeenCalledExactlyOnceWith(
      "test",
      [{ mode: "chat", threadId: folderlessThread, updatedAt: now }],
      MAX_FOLDERLESS_TRANSCRIPT_SEARCH_HITS,
    );
    expect((await remote(`thread=chat:${hiddenThread}`))?.status).toBe(404);
    expect(search).toHaveBeenCalledOnce();
    expect((await route(request(`/api/search?q=test&thread=chat:${hiddenThread}`)))?.status).toBe(
      200,
    );
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("searches only the threads each mode lists for the window and names each hit's mode, field, and turn", async () => {
    const search = vi.fn(
      (_query: string, visible: ReadonlyArray<ThreadSearchVisibleThread>): ThreadSearchRows => ({
        truncated: false,
        matches: [
          {
            mode: "chat",
            threadId: folderlessThread,
            anchorId: "",
            field: "title",
            snippet: "Release plan",
            matchRanges: [{ start: 0, end: 7 }],
          },
          {
            mode: "code",
            threadId: checkoutThread,
            anchorId: operation,
            field: "tool",
            snippet: "release.yml",
            matchRanges: [],
          },
          // The index answered a thread no mode listed; it must not leave the host.
          {
            mode: "work",
            threadId: hiddenThread,
            anchorId: "",
            field: "title",
            snippet: "x",
            matchRanges: [],
          },
          ...(visible.some((thread) => thread.threadId === folderThread)
            ? [
                {
                  mode: "work" as const,
                  threadId: folderThread,
                  anchorId: folderlessTurn,
                  field: "reply" as const,
                  snippet: "release",
                  matchRanges: [],
                },
              ]
            : []),
        ],
      }),
    );
    const route = fixture({
      search,
      chat: () => [
        { id: folderlessThread, title: "Release plan", lifecycle: "active", updatedAt: now },
        { id: hiddenThread, title: "Deleted", lifecycle: "deleted", updatedAt: now },
      ],
      work: () => [
        { id: folderThread, title: "Brief", lifecycle: "archived", projectId, updatedAt: now },
      ],
      code: async () => [
        { id: checkoutThread, title: "CI", lifecycle: "waiting", projectId, updatedAt: now },
      ],
    });

    const response = await route(request("/api/search?q=%20release%20"));

    expect(response?.status).toBe(200);
    expect(search).toHaveBeenCalledWith(
      "release",
      [
        { mode: "chat", threadId: folderlessThread, updatedAt: now },
        { mode: "work", threadId: folderThread, updatedAt: now },
        { mode: "code", threadId: checkoutThread, updatedAt: now },
      ],
      50,
    );
    expect(await response?.json()).toEqual({
      query: "release",
      scope: "all",
      truncated: false,
      unavailable: [],
      hits: [
        {
          mode: "chat",
          threadId: folderlessThread,
          field: "title",
          title: "Release plan",
          lifecycle: "active",
          updatedAt: now,
          snippet: "Release plan",
          matchRanges: [{ start: 0, end: 7 }],
        },
        {
          mode: "code",
          threadId: checkoutThread,
          operationId: operation,
          field: "tool",
          title: "CI",
          lifecycle: "active",
          projectId,
          updatedAt: now,
          snippet: "release.yml",
        },
        {
          mode: "work",
          threadId: folderThread,
          turnId: folderlessTurn,
          field: "reply",
          title: "Brief",
          lifecycle: "archived",
          projectId,
          updatedAt: now,
          snippet: "release",
        },
      ],
    });
  });

  it("searches one mode when a scope names it, and reports a mode that cannot list as unavailable", async () => {
    const search = vi.fn((): ThreadSearchRows => ({ matches: [], truncated: false }));
    const chat = vi.fn(() => []);
    const route = fixture({
      search,
      chat,
      code: async () => {
        throw new Error("Code is not ready");
      },
    });

    const scoped = await route(request("/api/search?q=release&scope=work"));
    expect(await scoped?.json()).toMatchObject({ scope: "work", unavailable: ["work"] });
    expect(chat).not.toHaveBeenCalled();

    const all = await route(request("/api/search?q=release"));
    expect(await all?.json()).toMatchObject({ scope: "all", unavailable: ["work", "code"] });
  });

  it("searches only the Projects it is asked for, before the cap", async () => {
    const search = vi.fn(
      (_query: string, _visible: ReadonlyArray<ThreadSearchVisibleThread>): ThreadSearchRows => ({
        matches: [],
        truncated: false,
      }),
    );
    const route = fixture({
      search,
      chat: () => [
        { id: folderlessThread, title: "Loose", lifecycle: "active", updatedAt: now },
        {
          id: hiddenThread,
          title: "Other",
          lifecycle: "active",
          projectId: otherProjectId,
          updatedAt: now,
        },
      ],
      work: () => [
        { id: folderThread, title: "Brief", lifecycle: "active", projectId, updatedAt: now },
      ],
      code: async () => [
        {
          id: checkoutThread,
          title: "CI",
          lifecycle: "active",
          projectId: otherProjectId,
          updatedAt: now,
        },
      ],
    });

    const response = await route(request(`/api/search?q=release&project=${projectId}`));

    expect(response?.status).toBe(200);
    // The projection caps its answer over the threads it is handed, so a thread
    // outside the Project never takes a place a thread inside it could hold.
    expect(search).toHaveBeenCalledWith(
      "release",
      [{ mode: "work", threadId: folderThread, updatedAt: now }],
      50,
    );

    search.mockClear();
    await route(request(`/api/search?q=release&project=${projectId}&project=${otherProjectId}`));
    expect(search.mock.calls[0]?.[1]).toEqual([
      { mode: "chat", threadId: hiddenThread, updatedAt: now },
      { mode: "work", threadId: folderThread, updatedAt: now },
      { mode: "code", threadId: checkoutThread, updatedAt: now },
    ]);
  });

  it("answers nothing for a Project the caller does not list, as for one that does not exist", async () => {
    const search = vi.fn(
      (_query: string, visible: ReadonlyArray<ThreadSearchVisibleThread>): ThreadSearchRows => ({
        matches: visible.map((thread) => ({
          mode: thread.mode,
          threadId: thread.threadId,
          anchorId: "",
          field: "title" as const,
          snippet: "release",
          matchRanges: [],
        })),
        truncated: visible.length > 0,
      }),
    );
    // The window lists no thread in this Project, though the host holds one.
    const route = fixture({
      search,
      work: () => [
        { id: folderThread, title: "Brief", lifecycle: "active", projectId, updatedAt: now },
      ],
    });

    const unlisted = await route(
      request(`/api/search?q=release&scope=work&project=${otherProjectId}`),
    );
    const missing = await route(
      request(`/api/search?q=release&scope=work&project=${absentProjectId}`),
    );

    const unlistedAnswer: unknown = await unlisted?.json();
    expect(unlistedAnswer).toEqual({
      query: "release",
      scope: "work",
      hits: [],
      truncated: false,
      unavailable: [],
    });
    expect(await missing?.json()).toEqual(unlistedAnswer);
  });

  it("refuses a search key it does not know, and more than 32 Projects", async () => {
    const search = vi.fn((): ThreadSearchRows => ({ matches: [], truncated: false }));
    const route = fixture({ search });
    const status = async (path: string) => (await route(request(path)))?.status;
    const projects = (count: number) =>
      Array.from(
        { length: count },
        (_, index) => `project=86000000-0000-4000-8000-${String(index + 100).padStart(12, "0")}`,
      ).join("&");

    expect(await status(`/api/search?q=a&projects=${projectId}`)).toBe(400);
    expect(await status("/api/search?q=a&project=release")).toBe(400);
    expect(await status("/api/search?q=a&project=")).toBe(400);
    expect(await status(`/api/search?q=a&${projects(33)}`)).toBe(400);
    expect(search).not.toHaveBeenCalled();
    expect(await status(`/api/search?q=a&${projects(32)}`)).toBe(200);
  });

  it("returns both the Canvas and its opening turn when a visual matches", async () => {
    const canvasId = "86000000-0000-4000-8000-000000000021";
    const operationId = "86000000-0000-4000-8000-000000000022";
    const route = fixture({
      search: () => ({
        truncated: false,
        matches: [
          {
            mode: "code",
            threadId: checkoutThread,
            anchorId: canvasId,
            visualTurnId: operationId,
            field: "canvas",
            snippet: "Sales",
            matchRanges: [],
          },
        ],
      }),
      code: async () => [
        { id: checkoutThread, title: "CI", lifecycle: "active", projectId, updatedAt: now },
      ],
    });
    const response = await route(request(`/api/search?q=Sales&thread=code:${checkoutThread}`));
    expect(await response?.json()).toMatchObject({
      hits: [{ field: "canvas", canvasId, operationId }],
    });
  });

  it("finds every match in one listed thread, past the cap of a search across threads", async () => {
    const turns = Array.from(
      { length: 120 },
      (_, index) => `86000000-0000-4000-8000-${String(index + 1000).padStart(12, "0")}`,
    );
    const search = vi.fn((): ThreadSearchRows => ({
      truncated: false,
      matches: turns.map((turn) => ({
        mode: "code" as const,
        threadId: checkoutThread,
        anchorId: turn,
        field: "reply" as const,
        snippet: "release",
        matchRanges: [],
      })),
    }));
    const route = fixture({
      search,
      code: async () => [
        { id: checkoutThread, title: "CI", lifecycle: "active", projectId, updatedAt: now },
      ],
    });

    const response = await route(request(`/api/search?q=release&thread=code:${checkoutThread}`));

    expect(response?.status).toBe(200);
    expect(search).toHaveBeenCalledWith(
      "release",
      [{ mode: "code", threadId: checkoutThread, updatedAt: now }],
      500,
      "turn",
    );
    const answer = (await response?.json()) as { hits: ReadonlyArray<{ operationId: string }> };
    expect(answer.hits.map((hit) => hit.operationId)).toEqual(turns);
  });

  it("refuses to search a thread the caller cannot list, as for one that does not exist", async () => {
    const search = vi.fn((): ThreadSearchRows => ({ matches: [], truncated: false }));
    const route = fixture({
      search,
      code: async () => [
        { id: checkoutThread, title: "CI", lifecycle: "active", projectId, updatedAt: now },
      ],
    });
    const status = async (path: string) => (await route(request(path)))?.status;

    expect(await status(`/api/search?q=release&thread=code:${hiddenThread}`)).toBe(404);
    expect(await status(`/api/search?q=release&thread=chat:${checkoutThread}`)).toBe(404);
    expect(await status(`/api/search?q=release&thread=code:${checkoutThread}&scope=code`)).toBe(
      400,
    );
    expect(
      await status(
        `/api/search?q=release&thread=code:${checkoutThread}&thread=code:${checkoutThread}`,
      ),
    ).toBe(400);
    expect(await status("/api/search?q=release&thread=code:not-an-id")).toBe(400);
    expect(search).not.toHaveBeenCalled();
  });

  it("answers an empty search with no hits and without reading any mode", async () => {
    const search = vi.fn((): ThreadSearchRows => ({ matches: [], truncated: false }));
    const chat = vi.fn(() => []);
    const response = await fixture({ search, chat })(request("/api/search?q=%20%20"));
    expect(await response?.json()).toEqual({
      query: "",
      scope: "all",
      hits: [],
      truncated: false,
      unavailable: [],
    });
    expect(chat).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });

  it("refuses a missing capability, another method, another query key, an unknown scope, and an overlong query", async () => {
    const search = vi.fn((): ThreadSearchRows => ({ matches: [], truncated: false }));
    const route = fixture({ search });

    const status = async (path: string, init: RequestInit = {}) =>
      (await route(request(path, init)))?.status;
    expect(
      await status("/api/search?q=a", {
        headers: { "x-octant-window-capability": "B".repeat(43) },
      }),
    ).toBe(401);
    expect(await status("/api/search?q=a", { method: "POST" })).toBe(405);
    expect(await status("/api/search?q=a&windowId=x")).toBe(400);
    expect(await status("/api/search?q=a&q=b")).toBe(400);
    expect(await status("/api/search?q=a&scope=everything")).toBe(400);
    expect(await status(`/api/search?q=${"a".repeat(201)}`)).toBe(400);
    expect(await route(request("/api/searches?q=a"))).toBeUndefined();
    expect(search).not.toHaveBeenCalled();
  });
});

function request(path: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  if (!headers.has("x-octant-window-capability")) {
    headers.set("x-octant-window-capability", capability);
  }
  return new Request(`http://127.0.0.1${path}`, { ...init, headers });
}

function fixture(sources: ThreadSearchSources) {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  return createThreadSearchRouteHandler({ sources, windowAuthorityStore: store, now: () => 1 });
}
