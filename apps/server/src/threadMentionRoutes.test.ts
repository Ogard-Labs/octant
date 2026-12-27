import { describe, expect, it, vi } from "vitest";
import { decodeWindowId } from "@octant/contracts";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { WindowAuthorityStore } from "./windowAuthorityStore";
import {
  createThreadMentionRouteHandler,
  type ThreadMentionRouteDependencies,
} from "./threadMentionRoutes";

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const requestId = "00000000-0000-4000-8000-000000000902";
const commandsUrl = "http://127.0.0.1/api/thread-mentions/commands";

const authHeaders = {
  "content-type": "application/json",
  "x-octant-window-capability": capability,
};

function searchedResult() {
  return { kind: "mentions-searched", requestId, candidates: [] };
}

function createRoute(execute?: ThreadMentionRouteDependencies["service"]["execute"]) {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  const spy = execute ?? vi.fn().mockResolvedValue(searchedResult());
  return {
    execute: spy,
    handler: createThreadMentionRouteHandler({
      service: { execute: spy },
      windowAuthorityStore: store,
      now: () => 1,
    }),
  };
}

function searchRequest(body: unknown = { kind: "search-mentions", requestId, query: "rel" }) {
  return new Request(commandsUrl, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify(body),
  });
}

describe("Thread mention routes", () => {
  it("ignores paths it does not own", async () => {
    const { handler } = createRoute();

    expect(await handler(new Request("http://127.0.0.1/api/chat/bootstrap"))).toBeUndefined();
  });

  it("rejects a non-loopback host", async () => {
    const { handler } = createRoute();

    const response = await handler(
      new Request("http://example.com/api/thread-mentions/commands", {
        method: "POST",
        headers: authHeaders,
        body: "{}",
      }),
    );

    expect(response?.status).toBe(400);
  });

  it("rejects a disallowed renderer origin", async () => {
    const { handler } = createRoute();

    const response = await handler(
      new Request(commandsUrl, {
        method: "POST",
        headers: { ...authHeaders, origin: "https://evil.example" },
        body: "{}",
      }),
    );

    expect(response?.status).toBe(400);
  });

  it("answers a preflight for the loopback renderer", async () => {
    const { handler } = createRoute();

    const response = await handler(
      new Request(commandsUrl, { method: "OPTIONS", headers: { origin: "http://127.0.0.1" } }),
    );

    expect(response?.status).toBe(204);
    expect(response?.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1");
  });

  it("rejects a request without a valid window capability", async () => {
    const { execute, handler } = createRoute();

    const response = await handler(
      new Request(commandsUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "search-mentions", requestId, query: "" }),
      }),
    );

    expect(response?.status).toBe(401);
    expect(execute).not.toHaveBeenCalled();
  });

  it("rejects a non-JSON content type", async () => {
    const { handler } = createRoute();

    const response = await handler(
      new Request(commandsUrl, {
        method: "POST",
        headers: { "x-octant-window-capability": capability, "content-type": "text/plain" },
        body: "{}",
      }),
    );

    expect(response?.status).toBe(400);
  });

  it("rejects a body larger than the bound", async () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const handler = createThreadMentionRouteHandler({
      service: { execute: vi.fn() },
      windowAuthorityStore: store,
      maxJsonBodySize: 8,
      now: () => 1,
    });

    const response = await handler(searchRequest());

    expect(response?.status).toBe(413);
  });

  it("rejects GET and query strings", async () => {
    const { handler } = createRoute();

    expect((await handler(new Request(commandsUrl)))?.status).toBe(400);
    expect(
      (
        await handler(
          new Request(`${commandsUrl}?query=x`, {
            method: "POST",
            headers: authHeaders,
            body: "{}",
          }),
        )
      )?.status,
    ).toBe(400);
  });

  it("hands the decoded command to the service under the authenticated window", async () => {
    const { execute, handler } = createRoute();

    const response = await handler(searchRequest());

    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual(searchedResult());
    expect(execute).toHaveBeenCalledWith(
      { kind: "search-mentions", requestId, query: "rel" },
      { windowId },
    );
  });

  it("never lets the renderer supply its own principal", async () => {
    const { execute, handler } = createRoute();

    const response = await handler(
      searchRequest({ kind: "search-mentions", requestId, query: "rel", windowId: "other" }),
    );

    expect(response?.status).toBe(401);
    expect(execute).not.toHaveBeenCalled();
  });

  it("returns a refusal rather than a partial resolution when the service throws", async () => {
    const { handler } = createRoute(vi.fn().mockRejectedValue(new Error("boom")));

    const response = await handler(
      searchRequest({ kind: "resolve-mentions", requestId, threadIds: ["thread-1"] }),
    );

    expect(response?.status).toBe(400);
    expect(await response?.json()).toEqual({ message: "Thread mention command is invalid." });
  });
});

describe("Pull request and issue search of the # list", () => {
  const trackersUrl = "http://127.0.0.1/api/thread-mentions/trackers";
  const candidate = {
    kind: "pull-request" as const,
    source: "github" as const,
    id: "7",
    url: "https://github.com/acme/app/pull/7",
    title: "Fix login",
    state: "open",
    container: "acme/app",
    person: "dana",
  };

  function trackerRoute() {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const trackers = vi.fn(async () => [candidate]);
    return {
      trackers,
      handler: createThreadMentionRouteHandler({
        service: { execute: vi.fn() },
        trackers,
        windowAuthorityStore: store,
        now: () => 1,
      }),
    };
  }

  const request = (body: unknown, headers: Record<string, string> = authHeaders) =>
    new Request(trackersUrl, { method: "POST", headers, body: JSON.stringify(body) });

  it("answers the window's search under the window it authenticated", async () => {
    const { handler, trackers } = trackerRoute();

    const response = await handler(request({ query: "login" }));

    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ candidates: [candidate] });
    expect(trackers).toHaveBeenCalledWith(
      { query: "login" },
      { windowId, signal: expect.any(AbortSignal) },
    );
  });

  it("tells the search when the renderer abandons the request", async () => {
    const { handler, trackers } = trackerRoute();
    const abandoned = new AbortController();
    let seen: AbortSignal | undefined;
    trackers.mockImplementation(async (...args: unknown[]) => {
      seen = (args[1] as { readonly signal?: AbortSignal }).signal;
      abandoned.abort();
      return [];
    });

    await handler(
      new Request(trackersUrl, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ query: "login" }),
        signal: abandoned.signal,
      }),
    );

    expect(seen?.aborted).toBe(true);
  });

  it("refuses a request with no window capability, an outside origin, or an invented principal", async () => {
    const { handler, trackers } = trackerRoute();

    const unauthenticated = await handler(
      request({ query: "login" }, { "content-type": "application/json" }),
    );
    const outsideOrigin = await handler(
      request({ query: "login" }, { ...authHeaders, origin: "https://evil.example" }),
    );
    const invented = await handler(request({ query: "login", windowId }));

    expect(unauthenticated?.status).toBe(401);
    expect(outsideOrigin?.status).toBe(400);
    expect(invented?.status).toBe(401);
    expect(trackers).not.toHaveBeenCalled();
  });

  it("is not served by a host that wires no search", async () => {
    const { handler } = createRoute();

    expect(await handler(request({ query: "login" }))).toBeUndefined();
  });

  it("allows paired devices to search trackers, refuses agent grants, and keeps mention commands local-only", async () => {
    const { handler, trackers } = trackerRoute();
    const pairedTrackers = new Request(trackersUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "login" }),
    });
    bindPrincipalRouteContext(pairedTrackers, {
      principal: {
        kind: "remote-device",
        admittedBy: "host-person",
        accessLevel: "read-only",
      } as never,
      scopeId: windowId,
    });
    expect((await handler(pairedTrackers))?.status).toBe(200);
    expect(trackers).toHaveBeenCalledTimes(1);

    const agentTrackers = new Request(trackersUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "login" }),
    });
    bindPrincipalRouteContext(agentTrackers, {
      principal: { kind: "remote-device", origin: "octant-agent-access" } as never,
      scopeId: windowId,
    });
    expect((await handler(agentTrackers))?.status).toBe(403);

    const pairedCommands = new Request(commandsUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "list" }),
    });
    bindPrincipalRouteContext(pairedCommands, {
      principal: { kind: "remote-device", admittedBy: "host-person" } as never,
      scopeId: windowId,
    });
    expect((await handler(pairedCommands))?.status).toBe(403);
  });
});

describe("agent mentions", () => {
  const path = "http://127.0.0.1/api/thread-mentions/agents";
  const jsonHeaders = { "content-type": "application/json" };
  const catalog = { computers: [], projects: [], targets: [] };
  const request = (
    body: unknown = { mode: "chat" },
    headers: Record<string, string> = authHeaders,
  ) => new Request(path, { method: "POST", headers, body: JSON.stringify(body) });

  function route() {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const agents = vi.fn<NonNullable<ThreadMentionRouteDependencies["agents"]>>(
      async () => catalog,
    );
    const handler = createThreadMentionRouteHandler({
      service: { execute: vi.fn() },
      agents,
      windowAuthorityStore: store,
      now: () => 1,
    });
    return { agents, handler };
  }

  function device(extra: Record<string, string> = {}, abortSignal?: AbortSignal) {
    const paired = request(undefined, jsonHeaders);
    bindPrincipalRouteContext(paired, {
      principal: {
        kind: "remote-device",
        admittedBy: "host-person",
        deviceId: windowId,
        ...extra,
      } as never,
      scopeId: windowId,
      ...(abortSignal === undefined ? {} : { abortSignal }),
    });
    return paired;
  }

  it("reads as the authenticated window or a live device the person paired at Full", async () => {
    const { agents, handler } = route();
    const response = await handler(request());
    expect(response?.status).toBe(200);
    expect(response?.headers.get("cache-control")).toBe("no-store");
    await expect(response?.json()).resolves.toEqual(catalog);
    expect(agents).toHaveBeenCalledWith(
      { mode: "chat" },
      { windowId, device: false, signal: expect.any(AbortSignal) },
    );
    expect((await handler(device({}, new AbortController().signal)))?.status).toBe(200);
    expect(agents).toHaveBeenLastCalledWith(
      { mode: "chat" },
      { windowId, device: true, signal: expect.any(AbortSignal) },
    );
  });

  it("refuses unauthenticated, restricted, guest, agent and expired identities before discovery", async () => {
    const { agents, handler } = route();
    expect((await handler(request(undefined, jsonHeaders)))?.status).toBe(401);
    expect((await handler(request({ mode: "chat", windowId })))?.status).toBe(401);
    for (const invalid of [
      device({ accessLevel: "read-only" }, new AbortController().signal),
      device({ accessLevel: "approve-and-steer" }, new AbortController().signal),
      device({ admittedBy: "hub" }, new AbortController().signal),
      device({ origin: "octant-agent-access" }, new AbortController().signal),
      device(),
      device({}, AbortSignal.abort()),
    ])
      expect((await handler(invalid))?.status).toBe(403);
    expect(agents).not.toHaveBeenCalled();
  });

  it("bounds input, rejects invented targets and never exposes a stale session's answer", async () => {
    const { agents, handler } = route();
    expect(
      (await handler(request({ mode: "code", destinationProjectId: requestId })))?.status,
    ).toBe(400);
    expect((await handler(request({ mode: "chat", search: "a".repeat(16_384) })))?.status).toBe(
      413,
    );
    expect(agents).not.toHaveBeenCalled();
    const session = new AbortController();
    agents.mockImplementationOnce(async (_, { signal }) => {
      session.abort();
      expect(signal.aborted).toBe(true);
      return catalog;
    });
    expect((await handler(device({}, session.signal)))?.status).toBe(403);
    agents.mockResolvedValueOnce(undefined);
    expect((await handler(request()))?.status).toBe(403);
    agents.mockRejectedValueOnce(new Error("private host detail"));
    const unavailable = await handler(request());
    expect(unavailable?.status).toBe(503);
    expect(await unavailable?.text()).not.toContain("private host detail");
  });
});

describe("Side Chat from a paired device", () => {
  const path = "http://127.0.0.1/api/side-chats/commands";
  const threadId = "00000000-0000-4000-8000-000000000903";
  const open = { kind: "open-side-chat", requestId, sourceThreadId: threadId };
  const prepare = {
    kind: "prepare-side-chat-return",
    requestId,
    sidecarThreadId: threadId,
    expectedSourceThreadId: threadId,
    turnId: requestId,
    attemptId: requestId,
  };
  const failed = { kind: "failed", requestId, reason: "unavailable" };
  const device = (body: unknown, extra: Record<string, string> = {}, url = path) => {
    const paired = new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    bindPrincipalRouteContext(paired, {
      principal: {
        kind: "remote-device",
        admittedBy: "host-person",
        deviceId: windowId,
        ...extra,
      } as never,
      scopeId: windowId,
    });
    return paired;
  };

  it("lets the person's own Full device open one and prepare a reply for the source draft", async () => {
    const { execute, handler } = createRoute(vi.fn().mockResolvedValue(failed));
    for (const command of [open, prepare]) {
      const response = await handler(device(command));
      expect(response?.status).toBe(200);
      expect(execute).toHaveBeenLastCalledWith(command, { windowId });
    }
  });

  it("refuses restricted, hub-introduced and agent callers before the service is asked", async () => {
    const { execute, handler } = createRoute();
    for (const extra of [
      { accessLevel: "read-only" },
      { accessLevel: "approve-and-steer" },
      { admittedBy: "hub-roster" },
      { origin: "octant-agent-access" },
    ]) {
      expect((await handler(device(open, extra)))?.status).toBe(403);
      expect((await handler(device(prepare, extra)))?.status).toBe(403);
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("serves no other mention command here, and leaves the window's own route local", async () => {
    const { execute, handler } = createRoute();
    for (const command of [
      { kind: "search-mentions", requestId, query: "rel" },
      { kind: "resolve-mentions", requestId, threadIds: [threadId] },
      { ...open, extra: true },
      {},
    ]) {
      expect((await handler(device(command)))?.status).toBe(400);
    }
    expect((await handler(device({ ...open, pad: "a".repeat(4_096) })))?.status).toBe(413);
    expect((await handler(device(open, {}, commandsUrl)))?.status).toBe(403);
    expect(execute).not.toHaveBeenCalled();
  });
});
