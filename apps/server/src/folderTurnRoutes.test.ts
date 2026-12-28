import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { decodeWindowId, HELD_STREAM_MEDIA_TYPE, type HubGrant } from "@octant/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_ACCESS_ORIGIN, createRemoteDevicePrincipal } from "./clientPrincipal";
import { hubActScopeFromSpokeLink } from "./hub/hubActScope";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { MAX_HELD_STREAM_BLANK_LINES } from "./heldStream";
import { WindowAuthorityStore } from "./windowAuthorityStore";
import { createFolderTurnRouteHandler } from "./folderTurnRoutes";
import { FolderTurnLiveStore } from "./folder/folderTurnLiveStore";
import { FolderTurnServiceError } from "./folder/folderTurnService";

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const threadId = "00000000-0000-4000-8000-000000000902";
const attachmentId = "00000000-0000-4000-8000-000000000910";

describe("Folder turn attachment routes", () => {
  it("stages a pasted image and discards it by thread and attachment identity", async () => {
    const stageAttachment = vi.fn(async () => ({
      attachmentId,
      displayName: "pasted.png",
      mediaType: "image/png" as const,
      byteLength: 3,
      digest: "a".repeat(64),
    }));
    const discardAttachment = vi.fn(async () => undefined);
    const route = routeFixture({ stageAttachment, discardAttachment });

    const staged = await route(
      request("/api/work/attachments", {
        method: "PUT",
        headers: {
          "content-type": "image/png",
          "x-octant-work-thread-id": threadId,
          "x-octant-work-attachment-id": attachmentId,
          "x-octant-work-display-name": encodeURIComponent("pasted.png"),
        },
        body: new Uint8Array([137, 80, 78]),
      }),
    );

    expect(staged?.status).toBe(200);
    expect(await staged!.json()).toMatchObject({
      attachmentId,
      displayName: "pasted.png",
      mediaType: "image/png",
    });
    expect(stageAttachment).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({
        threadId,
        attachmentId,
        displayName: "pasted.png",
        mediaType: "image/png",
      }),
    );

    const discarded = await route(
      request(`/api/work/attachments?thread=${threadId}&attachment=${attachmentId}`, {
        method: "DELETE",
      }),
    );
    expect(discarded?.status).toBe(200);
    expect(discardAttachment).toHaveBeenCalledWith(windowId, threadId, attachmentId);
  });

  it("answers a smaller picture of an attachment only through the read its thread allows", async () => {
    const stored = new Uint8Array([1, 2, 3]);
    const readAttachment = vi.fn(async () => stored);
    const picture = { mediaType: "image/jpeg", bytes: new Uint8Array([9, 9]), width: 2, height: 1 };
    const read = vi.fn(async (): Promise<typeof picture | undefined> => picture);
    const route = routeFixture({ readAttachment }, { attachmentPictures: { read } });
    const digest = "a".repeat(64);
    const path = `/api/work/attachments/picture?thread=${threadId}&attachment=${attachmentId}&mediaType=image%2Fpng&byteLength=3&digest=${digest}`;

    const response = await route(request(`${path}&size=small`));
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("image/jpeg");
    expect(response?.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await response!.arrayBuffer())).toEqual(picture.bytes);
    expect(readAttachment).toHaveBeenCalledWith(windowId, threadId, {
      attachmentId,
      byteLength: 3,
      digest,
    });
    expect(read).toHaveBeenCalledWith({
      bytes: stored,
      digest,
      mediaType: "image/png",
      size: "small",
    });

    readAttachment.mockClear();
    expect((await route(request(`${path}&size=original`)))?.status).toBe(400);
    expect((await route(request(path)))?.status).toBe(400);
    expect((await route(request(`${path}&size=small`, { method: "POST" })))?.status).toBe(400);
    expect(
      (
        await route(
          new Request(`http://127.0.0.1${path}&size=small`, { headers: { origin: "null" } }),
        )
      )?.status,
    ).not.toBe(200);
    expect(readAttachment).not.toHaveBeenCalled();

    // A thread this caller may not read is refused before anything is drawn.
    read.mockClear();
    readAttachment.mockRejectedValueOnce(
      new FolderTurnServiceError({
        category: "unauthorized",
        message: "Thread is unavailable for this window.",
      }),
    );
    expect((await route(request(`${path}&size=small`)))?.status).toBe(401);
    expect(read).not.toHaveBeenCalled();

    read.mockResolvedValueOnce(undefined);
    expect((await route(request(`${path}&size=large`)))?.status).toBe(404);
    expect((await routeFixture({ readAttachment })(request(`${path}&size=small`)))?.status).toBe(
      503,
    );
  });

  it("hands a sent file's bytes back as data only to a window that may read its thread", async () => {
    const stored = new TextEncoder().encode("<script>alert(1)</script>");
    const readAttachment = vi.fn(async () => stored);
    const route = routeFixture({ readAttachment });
    const digest = "b".repeat(64);
    const path = `/api/work/attachments/file?thread=${threadId}&attachment=${attachmentId}&byteLength=${String(stored.byteLength)}&digest=${digest}`;

    const response = await route(request(path));
    expect(response?.status).toBe(200);
    // Whatever the file says it is, it is never served as a page or a script.
    expect(response?.headers.get("content-type")).toBe("application/octet-stream");
    expect(response?.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response?.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(response?.headers.get("content-disposition")).toBe("attachment");
    expect(response?.headers.get("cache-control")).toBe("private, no-store");
    expect(response?.headers.get("content-length")).toBe(String(stored.byteLength));
    expect(new Uint8Array(await response!.arrayBuffer())).toEqual(stored);
    expect(readAttachment).toHaveBeenCalledWith(windowId, threadId, {
      attachmentId,
      byteLength: stored.byteLength,
      digest,
    });

    // A malformed reference, another method, an extra parameter, and a size
    // past the attachment limit are refused before the store is read.
    readAttachment.mockClear();
    for (const refused of [
      request(`${path}&size=small`),
      request(path, { method: "POST" }),
      request(path.replace(`digest=${digest}`, "digest=nothex")),
      request(path.replace(/byteLength=\d+/, "byteLength=10485761")),
      request(path.replace(`attachment=${attachmentId}`, "attachment=not-an-id")),
    ]) {
      expect((await route(refused))?.status).toBe(400);
    }
    expect(readAttachment).not.toHaveBeenCalled();

    // No window capability, no read.
    expect((await route(new Request(`http://127.0.0.1${path}`)))?.status).toBe(401);
    expect(readAttachment).not.toHaveBeenCalled();

    // A thread this window may not read is refused by the thread's own check.
    readAttachment.mockRejectedValueOnce(
      new FolderTurnServiceError({
        category: "unauthorized",
        message: "Thread is unavailable for this window.",
      }),
    );
    const unauthorized = await route(request(path));
    expect(unauthorized?.status).toBe(401);
    expect(unauthorized?.headers.get("content-type")).toBe("application/json");

    // An id the thread never sent, or one another thread holds, is not in
    // this thread's store and reads as unavailable.
    readAttachment.mockRejectedValueOnce(
      new FolderTurnServiceError({
        category: "invalid",
        message: "Attachment is not available.",
      }),
    );
    expect((await route(request(path)))?.status).toBe(400);

    expect((await routeFixture()(request(path)))?.status).toBe(503);
  });

  it("does not stage an attachment without a window capability", async () => {
    const stageAttachment = vi.fn();
    const route = routeFixture({ stageAttachment });

    const response = await route(
      new Request("http://127.0.0.1/api/work/attachments", {
        method: "PUT",
        headers: {
          "content-type": "image/png",
          "x-octant-work-thread-id": threadId,
          "x-octant-work-attachment-id": attachmentId,
          "x-octant-work-display-name": "pasted.png",
        },
        body: new Uint8Array([137, 80, 78]),
      }),
    );

    expect(response?.status).toBe(401);
    expect(stageAttachment).not.toHaveBeenCalled();
  });
});

describe("Folder turn live stream route", () => {
  it("streams cursor-ordered Work response frames from the authorized thread", async () => {
    const subscribe = vi.fn(async function* () {
      yield {
        kind: "response-delta" as const,
        sequence: 5,
        threadId,
        requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        text: "Immediate text",
      };
    });
    const route = routeFixture({ subscribe });

    const response = await route(
      request(`/api/work/turns/stream/${threadId}?afterSequence=4`, { method: "GET" }),
    );

    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("application/x-ndjson");
    await expect(response?.text()).resolves.toContain('"text":"Immediate text"');
    expect(subscribe).toHaveBeenCalledWith(windowId, threadId, 4, expect.any(AbortSignal));
  });

  it("sends the view to the transcript snapshot instead of a frame heavier than a client accepts", async () => {
    const subscribe = vi.fn(async function* () {
      yield {
        kind: "response-delta" as const,
        sequence: 5,
        threadId,
        requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        text: "fits",
      };
      // A settled turn that kept thousands of tool steps weighs this much;
      // control characters reach it here in few bytes of fixture.
      yield {
        kind: "response-delta" as const,
        sequence: 6,
        threadId,
        requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        text: "\u0001".repeat(40_000),
      };
      yield {
        kind: "response-delta" as const,
        sequence: 7,
        threadId,
        requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        text: "never sent",
      };
    });
    const route = routeFixture({ subscribe });

    const response = await route(
      request(`/api/work/turns/stream/${threadId}?afterSequence=4`, { method: "GET" }),
    );
    const lines = ((await response?.text()) ?? "").trim().split("\n");

    expect(lines.map((line) => JSON.parse(line))).toEqual([
      expect.objectContaining({ kind: "response-delta", sequence: 5 }),
      { kind: "snapshot-required", sequence: 6, threadId },
    ]);
  });

  describe("while nothing is said", () => {
    const requestId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const stream = (init: RequestInit = {}) =>
      request(`/api/work/turns/stream/${threadId}?afterSequence=0`, {
        method: "GET",
        headers: { accept: `application/x-ndjson, ${HELD_STREAM_MEDIA_TYPE}` },
        ...init,
      });
    const routeOver = (store: FolderTurnLiveStore) =>
      routeFixture({
        subscribe: (
          _windowId: unknown,
          thread: typeof threadId,
          afterSequence: number,
          signal: AbortSignal,
        ) => store.subscribe({ threadId: thread as never, afterSequence, signal }),
      });
    const openOver = async (route: ReturnType<typeof routeOver>, init?: RequestInit) => {
      const chunks = (await route(stream(init)))!.body!.getReader();
      const decoder = new TextDecoder();
      return {
        next: async () => {
          const { done, value } = await chunks.read();
          return done ? undefined : decoder.decode(value);
        },
        cancel: () => chunks.cancel(),
      };
    };
    /** A stream whose opening blank line is read. */
    const open = async (store: FolderTurnLiveStore, init?: RequestInit) => {
      const body = await openOver(routeOver(store), init);
      await expect(body.next()).resolves.toBe("\n");
      return body;
    };
    const quietFor = (ms: number) => vi.advanceTimersByTimeAsync(ms);

    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("opens with a blank line, sends one every five seconds and loses no frame to the wait it interrupts", async () => {
      const store = new FolderTurnLiveStore();
      const body = await open(store);

      const first = body.next();
      await quietFor(5_000);
      await expect(first).resolves.toBe("\n");
      const second = body.next();
      await quietFor(5_000);
      await expect(second).resolves.toBe("\n");

      store.appendResponse(threadId as never, requestId as never, "one");
      store.appendResponse(threadId as never, requestId as never, "two");
      const said: string[] = [];
      while (said.join("").split("\n").filter(Boolean).length < 2) {
        said.push((await body.next()) ?? "");
      }
      expect(
        said
          .join("")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line)),
      ).toMatchObject([
        { sequence: 1, text: "one" },
        { sequence: 2, text: "two" },
      ]);
      await body.cancel();
      expect(vi.getTimerCount()).toBe(0);
    });

    it.each(["the reader cancels the body", "the request is aborted"])(
      "leaves no timer and no subscription when %s",
      async (how) => {
        const store = new FolderTurnLiveStore();
        const abort = new AbortController();
        const ended = vi.fn();
        const subscribe = store.subscribe.bind(store);
        store.subscribe = async function* (input) {
          try {
            yield* subscribe(input);
          } finally {
            ended();
          }
        };
        const body = await open(store, { signal: abort.signal });
        const next = body.next();
        await quietFor(1_000);
        expect(vi.getTimerCount()).toBe(1);

        if (how === "the request is aborted") abort.abort();
        else await body.cancel();

        await expect(next).resolves.toBeUndefined();
        await quietFor(0);
        expect(ended).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
      },
    );

    it("ends a stream that stayed quiet too long, which a lost connection would hold open", async () => {
      const store = new FolderTurnLiveStore();
      const body = await open(store);
      for (let line = 1; line <= MAX_HELD_STREAM_BLANK_LINES; line += 1) {
        const next = body.next();
        await quietFor(5_000);
        await expect(next).resolves.toBe("\n");
      }
      await expect(body.next()).resolves.toBeUndefined();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("lets a reader's newer streams take the place of its oldest, so the thread keeps room", async () => {
      const store = new FolderTurnLiveStore();
      const route = routeOver(store);
      // A phone that changes network loses each stream without the host hearing of it.
      const streams = [];
      for (let attempt = 0; attempt < 12; attempt += 1) streams.push(await openOver(route));
      const read = streams.map(async (body) => {
        const opening = await body.next();
        return [opening, await body.next()];
      });
      await quietFor(0);
      store.appendResponse(threadId as never, requestId as never, "one");
      const heard = await Promise.all(read);
      expect(heard.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => ["\n", undefined]));
      for (const [, frame] of heard.slice(10)) expect(frame).toContain('"text":"one"');
      for (const body of streams) await body.cancel();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("says nothing on a quiet thread to a reader that did not ask", async () => {
      const store = new FolderTurnLiveStore();
      const body = await openOver(routeOver(store), { headers: {} });
      const next = body.next();
      await quietFor(60_000);
      expect(vi.getTimerCount()).toBe(0);
      store.appendResponse(threadId as never, requestId as never, "one");
      expect(await next).toContain('"text":"one"');
      await body.cancel();
    });

    it("stops its timer when the feed ends", async () => {
      const store = new FolderTurnLiveStore();
      const body = await open(store);
      const next = body.next();
      await quietFor(1_000);
      store.close();
      expect(await next).toContain("snapshot-required");
      expect(await body.next()).toBe("\n");
      await expect(body.next()).resolves.toBeUndefined();
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it("rejects a stream query that omits the afterSequence key", async () => {
    const subscribe = vi.fn(async function* () {});
    const route = routeFixture({ subscribe });

    const response = await route(
      request(`/api/work/turns/stream/${threadId}?unexpected=4`, { method: "GET" }),
    );

    expect(response?.status).toBe(400);
    expect(subscribe).not.toHaveBeenCalled();
  });
});

describe("Folder transcript route", () => {
  it("answers the whole thread for the authorized window and is never cached", async () => {
    const transcript = vi.fn(async () => ({ threadId, turns: [], liveCursor: 3 }));
    const route = routeFixture({ transcript });

    const response = await route(
      request(`/api/work/turns/transcript/${threadId}`, { method: "GET" }),
    );

    expect(response?.status).toBe(200);
    expect(response?.headers.get("cache-control")).toBe("no-store");
    expect(await response!.json()).toEqual({ threadId, turns: [], liveCursor: 3 });
    expect(transcript).toHaveBeenCalledWith(windowId, threadId);
  });
});

describe("Folder transcript window route", () => {
  const before = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const emptyWindow = {
    version: 1,
    threadId,
    turns: [],
    liveCursor: 7,
    hasEarlier: true,
    hasLater: true,
  };

  it("answers one page of the thread for the authorized window and is never cached", async () => {
    const transcriptWindow = vi.fn(async () => emptyWindow);
    const route = routeFixture({ transcriptWindow });

    const response = await route(
      request(`/api/work/turns/window/${threadId}?limit=30&before=${before}`, { method: "GET" }),
    );

    expect(response?.status).toBe(200);
    expect(response?.headers.get("cache-control")).toBe("no-store");
    expect(await response!.json()).toEqual(emptyWindow);
    expect(transcriptWindow).toHaveBeenCalledWith(windowId, threadId, { limit: 30, before });
  });

  it("refuses a window anchored on a turn the thread does not hold", async () => {
    const transcriptWindow = vi.fn(async () => {
      throw new FolderTurnServiceError({
        category: "stale",
        message: "That turn is no longer in this thread.",
      });
    });
    const route = routeFixture({ transcriptWindow });

    const response = await route(
      request(`/api/work/turns/window/${threadId}?limit=30&before=${before}`, { method: "GET" }),
    );

    expect(response?.status).toBe(409);
    expect(await response!.json()).toMatchObject({ category: "stale" });
  });

  it("refuses a window query it does not define before reading the thread", async () => {
    const transcriptWindow = vi.fn(async () => emptyWindow);
    const route = routeFixture({ transcriptWindow });

    for (const query of [
      "",
      "?limit=0",
      "?limit=65",
      "?limit=3.5",
      "?limit=30&limit=20",
      "?limit=30&after=" + before,
      "?limit=30&before=not-a-turn",
      "?limit=30&windowId=00000000-0000-4000-8000-000000000901",
    ]) {
      const response = await route(
        request(`/api/work/turns/window/${threadId}${query}`, { method: "GET" }),
      );
      expect(response?.status, query).toBe(400);
    }
    expect(transcriptWindow).not.toHaveBeenCalled();
  });

  it("refuses a window read without a window capability", async () => {
    const transcriptWindow = vi.fn(async () => emptyWindow);
    const route = routeFixture({ transcriptWindow });

    const response = await route(
      new Request(`http://127.0.0.1/api/work/turns/window/${threadId}?limit=30`),
    );

    expect(response?.status).toBe(401);
    expect(transcriptWindow).not.toHaveBeenCalled();
  });
});

describe("Folder turn Stop from a hub-introduced device", () => {
  it("a hub-introduced device stops a folder turn only in a Project the member's Act item names", async () => {
    const namedProject = "00000000-0000-4000-8000-0000000009d5";
    const otherThreadId = "00000000-0000-4000-8000-0000000009d2";
    const cancelFirstTurn = vi.fn(async (_windowId: unknown, command: { threadId: string }) => ({
      kind: "turn-cancelled",
      requestId: "00000000-0000-4000-8000-0000000009d3",
      threadId: command.threadId,
      turnId: "00000000-0000-4000-8000-0000000009d4",
      status: "cancelled",
    }));
    const grant: { current: HubGrant } = {
      current: { items: ["roster", "introduce", "act"], actProjects: [namedProject as never] },
    };
    const route = routeFixture(
      { cancelFirstTurn },
      {
        hubActScope: () =>
          hubActScopeFromSpokeLink({
            status: () => ({ membership: "member", grant: grant.current }) as never,
          }),
        threadProjectId: (id: string) =>
          id === threadId ? namedProject : "30000000-0000-4000-8000-0000000000dd",
      },
    );
    const remoteDeviceId = "00000000-0000-4000-8000-0000000009d0";
    const stop = (target: string, admittedBy: "host-person" | "hub-roster" = "hub-roster") => {
      const remote = request("/api/work/turns/cancel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: THREAD_COMMAND.folder.cancelTurn,
          requestId: "00000000-0000-4000-8000-0000000009d3",
          threadId: target,
          turnId: "00000000-0000-4000-8000-0000000009d4",
        }),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-0000000009d1" as never,
          admittedBy,
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };

    expect((await route(stop(threadId)))?.status).toBe(200);
    const unnamed = await route(stop(otherThreadId));
    expect(unnamed?.status).toBe(403);
    expect(await unnamed?.json()).toMatchObject({
      message:
        "This computer's Act item for its hub does not name this Project, so a device the hub introduced cannot stop turns in it here.",
    });
    expect(cancelFirstTurn).toHaveBeenCalledOnce();

    // Unticking Act refuses the next Stop; a device the member's own person
    // paired stops anywhere, as before.
    grant.current = { items: ["roster", "introduce"], actProjects: [] };
    const unticked = await route(stop(threadId));
    expect(unticked?.status).toBe(403);
    expect(await unticked?.json()).toMatchObject({
      message:
        "This computer has not ticked Act for its hub, so a device the hub introduced cannot stop turns here.",
    });
    expect((await route(stop(otherThreadId, "host-person")))?.status).toBe(200);
    expect(cancelFirstTurn).toHaveBeenCalledTimes(2);
  });

  it("a hub-introduced device starts, rewinds, and attaches to a folder turn only in a Project the member's Act item names", async () => {
    const namedProject = "00000000-0000-4000-8000-0000000009d5";
    const otherThreadId = "00000000-0000-4000-8000-0000000009d2";
    const requestId = "00000000-0000-4000-8000-0000000009d3";
    const attachmentId = "00000000-0000-4000-8000-0000000009d6";
    const startFirstTurn = vi.fn(async () => ({
      kind: "not-created" as const,
      requestId,
      message: "ok",
    }));
    const rewindThread = vi.fn(async (_windowId: unknown, command: { threadId: string }) => ({
      kind: "thread-rewound" as const,
      threadId: command.threadId,
      fromRequestId: requestId,
      removedTurns: 1,
      prompt: "hi",
    }));
    const stageAttachment = vi.fn(async () => ({
      attachmentId,
      displayName: "note.png",
      mediaType: "image/png" as const,
      byteLength: 3,
      digest: "a".repeat(64),
    }));
    const discardAttachment = vi.fn(async () => undefined);
    const grant: { current: HubGrant } = {
      current: { items: ["roster", "introduce", "act"], actProjects: [namedProject as never] },
    };
    const route = routeFixture(
      { startFirstTurn, rewindThread, stageAttachment, discardAttachment },
      {
        hubActScope: () =>
          hubActScopeFromSpokeLink({
            status: () => ({ membership: "member", grant: grant.current }) as never,
          }),
        threadProjectId: (id: string) =>
          id === threadId ? namedProject : "30000000-0000-4000-8000-0000000000dd",
      },
    );
    const remoteDeviceId = "00000000-0000-4000-8000-0000000009d0";
    const asRemote = (req: Request, admittedBy: "host-person" | "hub-roster" = "hub-roster") => {
      bindPrincipalRouteContext(req, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-0000000009d1" as never,
          admittedBy,
        }),
        scopeId: remoteDeviceId as never,
      });
      return req;
    };
    const startReq = (target: string, admittedBy: "host-person" | "hub-roster" = "hub-roster") =>
      asRemote(
        request("/api/work/turns", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            kind: THREAD_COMMAND.folder.startTurn,
            requestId,
            threadId: target,
            turnId: "00000000-0000-4000-8000-0000000009d4",
          }),
        }),
        admittedBy,
      );
    const rewindReq = (target: string, admittedBy: "host-person" | "hub-roster" = "hub-roster") =>
      asRemote(
        request("/api/work/turns/rewind", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            kind: THREAD_COMMAND.folder.rewind,
            rewindId: requestId,
            threadId: target,
            fromRequestId: requestId,
          }),
        }),
        admittedBy,
      );
    const stageReq = (target: string) =>
      asRemote(
        request("/api/work/attachments", {
          method: "PUT",
          headers: {
            "content-type": "image/png",
            "x-octant-work-thread-id": target,
            "x-octant-work-attachment-id": attachmentId,
            "x-octant-work-display-name": "note.png",
          },
          body: new Uint8Array([1, 2, 3]),
        }),
      );
    const discardReq = (target: string) =>
      asRemote(
        request(
          `/api/work/attachments?thread=${encodeURIComponent(target)}&attachment=${encodeURIComponent(attachmentId)}`,
          { method: "DELETE" },
        ),
      );

    expect((await route(startReq(threadId)))?.status).toBe(200);
    expect((await route(rewindReq(threadId)))?.status).toBe(200);
    expect((await route(stageReq(threadId)))?.status).toBe(200);
    expect((await route(discardReq(threadId)))?.status).toBe(200);

    for (const denied of [
      startReq(otherThreadId),
      rewindReq(otherThreadId),
      stageReq(otherThreadId),
      discardReq(otherThreadId),
    ]) {
      const response = await route(denied);
      expect(response?.status).toBe(403);
      expect(await response?.json()).toMatchObject({
        message:
          "This computer's Act item for its hub does not name this Project, so a device the hub introduced cannot send turns in it here.",
      });
    }
    expect(startFirstTurn).toHaveBeenCalledOnce();
    expect(rewindThread).toHaveBeenCalledOnce();
    expect(stageAttachment).toHaveBeenCalledOnce();
    expect(discardAttachment).toHaveBeenCalledOnce();

    // Unticking Act refuses even the previously named Project, while a device
    // the member's own person paired still acts on any Project.
    grant.current = { items: ["roster", "introduce"], actProjects: [] };
    expect((await route(startReq(threadId)))?.status).toBe(403);
    expect((await route(rewindReq(threadId)))?.status).toBe(403);
    expect((await route(startReq(otherThreadId, "host-person")))?.status).toBe(200);
    expect((await route(rewindReq(otherThreadId, "host-person")))?.status).toBe(200);
  });

  it("reserves the dispatch wait for a local window, trusts typed input only from the person and names an outside agent", async () => {
    const startFirstTurn = vi.fn(
      async (_window: unknown, _command: unknown, _options?: unknown) => ({
        kind: "accepted" as const,
        turn: {},
      }),
    );
    const route = routeFixture({ startFirstTurn });
    const remoteDeviceId = "00000000-0000-4000-8000-0000000009e0";
    const turn = (typedByPerson: boolean) =>
      JSON.stringify({
        kind: THREAD_COMMAND.folder.startTurn,
        ...(typedByPerson ? { typedByPerson: true } : {}),
      });
    const post = (body: string) =>
      request("/api/work/turns", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
    const from = (
      body: string,
      {
        agentName,
        ...principal
      }: {
        readonly origin: string;
        readonly admittedBy?: "host-person" | "hub-roster";
        readonly agentName?: string;
      },
    ) => {
      const remote = post(body);
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-0000000009e1" as never,
          ...principal,
        }),
        scopeId: remoteDeviceId as never,
        ...(agentName === undefined ? {} : { agentName }),
      });
      return remote;
    };
    const sent = async (message: Request) => {
      await route(message);
      return startFirstTurn.mock.lastCall?.[2] as
        | {
            readonly typedByPerson?: true;
            readonly waitForDispatch?: true;
            readonly sender?: { readonly kind: string; readonly name?: string };
          }
        | undefined;
    };
    const paired = { origin: "https://octant.invalid", admittedBy: "host-person" } as const;

    const localStart = post(turn(false));
    localStart.headers.set("x-octant-wait-for-dispatch", "1");
    expect((await sent(localStart))?.waitForDispatch).toBe(true);
    const pairedStart = from(turn(false), paired);
    pairedStart.headers.set("x-octant-wait-for-dispatch", "1");
    expect((await sent(pairedStart))?.waitForDispatch).toBeUndefined();
    expect((await sent(post(turn(false))))?.waitForDispatch).toBeUndefined();
    expect((await sent(post(turn(true))))?.typedByPerson).toBe(true);
    expect((await sent(from(turn(true), paired)))?.typedByPerson).toBe(true);
    for (const outsider of [
      { origin: "https://octant.invalid", admittedBy: "hub-roster" },
      { origin: "https://octant.invalid" },
      { origin: AGENT_ACCESS_ORIGIN, admittedBy: "host-person" },
    ] as const) {
      expect((await sent(from(turn(true), outsider)))?.typedByPerson).toBeUndefined();
    }
    expect((await sent(post(turn(false))))?.typedByPerson).toBeUndefined();

    // Only an outside agent's message is named: the person's own window and
    // device send their words.
    expect((await sent(post(turn(false))))?.sender).toBeUndefined();
    expect((await sent(from(turn(false), paired)))?.sender).toBeUndefined();
    const agent = { origin: AGENT_ACCESS_ORIGIN, agentName: "Release bot" } as const;
    expect((await sent(from(turn(false), agent)))?.sender).toEqual({
      kind: "outside-agent",
      name: "Release bot",
    });
  });
});

function request(path: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  if (!headers.has("x-octant-window-capability")) {
    headers.set("x-octant-window-capability", capability);
  }
  return new Request(`http://127.0.0.1${path}`, { ...init, headers });
}

function routeFixture(
  overrides: Record<string, unknown> = {},
  dependencies: Record<string, unknown> = {},
) {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  return createFolderTurnRouteHandler({
    service: {
      startFirstTurn: vi.fn(),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(),
      ...overrides,
    } as never,
    windowAuthorityStore: store,
    now: () => 1,
    ...dependencies,
  });
}
