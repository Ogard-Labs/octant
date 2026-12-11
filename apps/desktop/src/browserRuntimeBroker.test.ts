import { Server } from "node:http";
import { connect } from "node:net";
import { once } from "node:events";
import { decodeBrowserPageScriptPlanId } from "@octant/contracts/browser-page-script";
import { describe, expect, it, vi } from "vitest";
import { startBrowserRuntimeBroker } from "./browserRuntimeBroker";
import {
  BrowserNavigationBlockedError,
  BrowserRecordingUnavailableError,
  BrowserTargetStaleError,
} from "./browserSurfaceHost";
import { createBrowserSurfaceHost } from "./browserSurfaceHost";
import type {
  PairedBrowserNativeCommand,
  PairedBrowserNativeResult,
} from "@octant/contracts/paired-browser-control";

const contextId = "10000000-0000-4000-8000-000000000001";

function host() {
  const personInput: Array<(contextId: string) => void> = [];
  const recordingEnded: Array<
    (contextId: string, reason: string, recordingId: string | undefined) => void
  > = [];
  return {
    personInput,
    recordingEnded,
    runPageScript: vi.fn(
      async (
        _command: import("@octant/contracts/browser-page-script").BrowserPageScriptNativeCommand,
        _signal: AbortSignal,
      ): Promise<import("@octant/contracts/browser-page-script").BrowserPageScriptPreparation> => ({
        status: "completed",
        effect: "possible",
        valueJson: "42",
      }),
    ),
    prepareCredentialFill: vi.fn(async () => ({
      status: "prepared",
      planId: contextId,
      usernameLabel: "Email",
      passwordLabel: "Password",
      submissionOrigin: "https://example.com",
      expiresAt: new Date(Date.now() + 180000).toISOString(),
    })),
    submitCredentialFill: vi.fn(async () => ({
      status: "authentication-required",
      effect: "completed",
    })),
    onPersonInput: vi.fn((listener: (contextId: string) => void) => {
      personInput.push(listener);
      return () => undefined;
    }),
    onPairedControlReclaimed: vi.fn(() => () => undefined),
    onRecordingEnded: (
      listener: (contextId: string, reason: string, recordingId: string | undefined) => void,
    ) => {
      recordingEnded.push(listener);
      return () => undefined;
    },
    available: () => true,
    act: vi.fn(async () => ({ url: "https://example.com/" })),
    peek: vi.fn(async () => ({
      url: "https://example.com/",
      screenshotDataUrl: "data:image/jpeg;base64,AAAA",
    })),
    closeAll: vi.fn(async () => undefined),
    closeContext: vi.fn(async () => undefined),
    createContext: vi.fn(async () => undefined),
    inspectTarget: vi.fn(async () => ({ sensitive: false })),
    onContextGone: vi.fn(() => () => undefined),
    claimDownload: vi.fn(
      (): string | undefined => "/tmp/octant-browser-downloads/desktop/d-1/file",
    ),
    discardDownload: vi.fn(async () => undefined),
    describePoint: vi.fn(async () => ({ status: "no-element" as const })),
  };
}

describe("BrowserRuntimeBroker", () => {
  it("cleans up acquired surfaces and subscriptions when the loopback listener fails", async () => {
    const base = createBrowserSurfaceHost({
      createView: () => {
        throw new Error("No native page in this fixture");
      },
    });
    const gone = vi.fn();
    const person = vi.fn();
    const closeAll = vi.fn(base.closeAll);
    const failed = new Error("synthetic listen failure");
    const listen = vi
      .spyOn(Server.prototype, "listen")
      .mockImplementationOnce(function (this: Server) {
        queueMicrotask(() => this.emit("error", failed));
        return this;
      });
    try {
      await expect(
        startBrowserRuntimeBroker({
          ...base,
          onContextGone: () => gone,
          onPersonInput: () => person,
          closeAll,
        }),
      ).rejects.toBe(failed);
      expect(gone).toHaveBeenCalledOnce();
      expect(person).toHaveBeenCalledOnce();
      expect(closeAll).toHaveBeenCalledOnce();
    } finally {
      listen.mockRestore();
      await base.closeAll();
    }
  });

  it("closes the real listener and held connections even when surface cleanup fails", async () => {
    const base = createBrowserSurfaceHost({
      createView: () => {
        throw new Error("No native page in this fixture");
      },
    });
    const gone = vi.fn();
    const person = vi.fn();
    const failed = new Error("synthetic surface close failure");
    const closeAll = vi.fn(async () => {
      throw failed;
    });
    let server: Server | undefined;
    const originalAddress = Server.prototype.address;
    const address = vi
      .spyOn(Server.prototype, "address")
      .mockImplementation(function (this: Server) {
        server = this;
        return originalAddress.call(this);
      });
    const broker = await startBrowserRuntimeBroker({
      ...base,
      onContextGone: () => gone,
      onPersonInput: () => person,
      closeAll,
    });
    address.mockRestore();
    const socket = connect(Number(new URL(broker.url).port), "127.0.0.1");
    socket.on("error", () => undefined);
    try {
      await once(socket, "connect");
      const disconnected = new Promise<void>((resolve) => socket.once("close", () => resolve()));
      socket.write(
        "POST /v1/available HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 1000\r\n\r\n{",
      );
      const closing = broker.close();
      expect(broker.close()).toBe(closing);
      await expect(closing).rejects.toThrow();
      expect(server?.listening).toBe(false);
      await disconnected;
      await expect(fetch(broker.url)).rejects.toThrow();
      expect(gone).toHaveBeenCalledOnce();
      expect(person).toHaveBeenCalledOnce();
      expect(closeAll).toHaveBeenCalledOnce();
    } finally {
      socket.destroy();
      if (server?.listening) {
        const owned = server;
        await new Promise<void>((resolve) => {
          owned.close(() => resolve());
          owned.closeAllConnections();
        });
      }
      await base.closeAll();
    }
  });

  it("cancels queued paired input on a complete POST disconnect and refuses untyped or unauthenticated native requests", async () => {
    const base = createBrowserSurfaceHost({
      createView: () => {
        throw new Error("This transport fixture opens no native page");
      },
    });
    const entered = Promise.withResolvers<AbortSignal | undefined>();
    const waiting = Promise.withResolvers<void>();
    let starts = 0;
    const settled = Promise.withResolvers<void>();
    const surface = {
      ...base,
      pairedControl: vi.fn(
        async (
          _command: PairedBrowserNativeCommand,
          signal?: AbortSignal,
        ): Promise<PairedBrowserNativeResult> => {
          entered.resolve(signal);
          await waiting.promise;
          if (!signal?.aborted) starts += 1;
          settled.resolve();
          return signal?.aborted ? { status: "refused" } : { status: "input", effect: "completed" };
        },
      ),
    };
    const broker = await startBrowserRuntimeBroker(surface);
    const body = {
      operation: "input",
      contextId,
      owner: { windowId: contextId, threadId: contextId },
      leaseId: contextId,
      events: [{ kind: "text", text: "synthetic-only" }],
    };
    const abort = new AbortController();
    const pending = fetch(request(broker.url, broker.token, body, "v1/contexts/paired-control"), {
      signal: abort.signal,
    }).catch(() => undefined);
    try {
      const signal = await entered.promise;
      abort.abort();
      await pending;
      await vi.waitFor(() => expect(signal?.aborted).toBe(true));
      waiting.resolve();
      await settled.promise;
      expect(starts).toBe(0);
      expect(
        (
          await broker.fetchForTest(
            request(broker.url, "wrong-token", body, "v1/contexts/paired-control"),
          )
        ).status,
      ).toBe(401);
      expect(
        (
          await broker.fetchForTest(
            request(
              broker.url,
              broker.token,
              { ...body, events: [{ kind: "evaluate", source: "1+1" }] },
              "v1/contexts/paired-control",
            ),
          )
        ).status,
      ).toBe(400);
      expect(surface.pairedControl).toHaveBeenCalledOnce();
    } finally {
      waiting.resolve();
      await pending;
      await broker.close();
    }
  });
  it("keeps a normally completed HTTP preparation current for its subsequent execute request", async () => {
    const surface = host();
    let preparationSignal: AbortSignal | undefined;
    surface.runPageScript.mockImplementation(async (command, signal) => {
      if (command.operation === "prepare") {
        preparationSignal = signal;
        return { status: "prepared", planId: decodeBrowserPageScriptPlanId(contextId) };
      }
      return preparationSignal?.aborted === false && !signal.aborted
        ? { status: "completed", effect: "possible", valueJson: "42" }
        : { status: "cancelled", effect: "none" };
    });
    const broker = await startBrowserRuntimeBroker(surface as never);
    const owner = { windowId: contextId, threadId: contextId };
    try {
      const prepared = await fetch(
        request(
          broker.url,
          broker.token,
          {
            operation: "prepare",
            contextId,
            owner,
            source: "42",
            expectedUrl: "https://example.com/",
          },
          "v1/contexts/page-script",
        ),
      );
      expect((await prepared.json()).status).toBe("prepared");
      expect(preparationSignal?.aborted).toBe(false);
      const result = await fetch(
        request(
          broker.url,
          broker.token,
          { operation: "execute", contextId, owner, planId: contextId },
          "v1/contexts/page-script",
        ),
      );
      expect(await result.json()).toEqual({
        status: "completed",
        effect: "possible",
        valueJson: "42",
      });
    } finally {
      await broker.close();
    }
  });

  it("cancels an owned script after a complete HTTP POST disconnects before effect admission", async () => {
    const surface = host();
    let release: (() => void) | undefined;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered = false,
      starts = 0,
      settled = false;
    let nativeSignal: AbortSignal | undefined;
    surface.runPageScript.mockImplementation(async (_command, signal) => {
      entered = true;
      nativeSignal = signal;
      await waiting;
      if (signal.aborted) {
        settled = true;
        return { status: "cancelled", effect: "none" };
      }
      starts++;
      settled = true;
      return { status: "completed", effect: "possible", valueJson: "42" };
    });
    const broker = await startBrowserRuntimeBroker(surface as never);
    const abort = new AbortController();
    const pending = fetch(
      request(
        broker.url,
        broker.token,
        {
          operation: "execute",
          contextId,
          owner: { windowId: contextId, threadId: contextId },
          planId: contextId,
        },
        "v1/contexts/page-script",
      ),
      { signal: abort.signal },
    ).catch(() => undefined);
    try {
      await vi.waitFor(() => expect(entered).toBe(true));
      abort.abort();
      await pending;
      await vi.waitFor(() => expect(nativeSignal?.aborted).toBe(true));
      release?.();
      await vi.waitFor(() => expect(settled).toBe(true));
      expect(starts).toBe(0);
    } finally {
      release?.();
      await pending;
      await broker.close();
    }
  });

  it("requires private native authentication, strict script phases and a bounded final reply", async () => {
    const surface = host();
    const broker = await startBrowserRuntimeBroker(surface as never);
    const command = {
      operation: "prepare",
      contextId,
      owner: { windowId: contextId, threadId: contextId },
      source: "42",
      expectedUrl: "https://example.com/",
    };
    const path = "v1/contexts/page-script";
    try {
      expect((await broker.fetchForTest(request(broker.url, "wrong", command, path))).status).toBe(
        401,
      );
      expect(
        (
          await broker.fetchForTest(
            request(broker.url, broker.token, { ...command, source: "😀".repeat(8193) }, path),
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await broker.fetchForTest(
            request(
              broker.url,
              broker.token,
              {
                operation: "execute",
                contextId,
                owner: command.owner,
                planId: contextId,
                source: "unapproved-change",
              },
              path,
            ),
          )
        ).status,
      ).toBe(400);
      expect(surface.runPageScript).not.toHaveBeenCalled();
      // Accepts sources up to the 32 KiB contract (beyond the former 8 KiB cap).
      const largeSource = await broker.fetchForTest(
        request(broker.url, broker.token, { ...command, source: `"${"x".repeat(12_000)}"` }, path),
      );
      expect(largeSource.status).toBe(200);
      expect(await largeSource.json()).toEqual({
        status: "completed",
        effect: "possible",
        valueJson: "42",
      });
      // Preserves full 64 KiB-contract results (beyond the former 32 KiB envelope cap).
      const largeValueJson = JSON.stringify({ data: "a".repeat(50_000) });
      surface.runPageScript.mockResolvedValue({
        status: "completed",
        effect: "possible",
        valueJson: largeValueJson,
      });
      const preserved = await broker.fetchForTest(request(broker.url, broker.token, command, path));
      expect(await preserved.json()).toEqual({
        status: "completed",
        effect: "possible",
        valueJson: largeValueJson,
      });
      // Still truncates replies whose JSON-escaped envelope exceeds the broker safety bound.
      surface.runPageScript.mockResolvedValue({
        status: "completed",
        effect: "possible",
        valueJson: "\u0000".repeat(23_000),
      });
      const bounded = await broker.fetchForTest(request(broker.url, broker.token, command, path));
      expect(await bounded.json()).toEqual({ status: "truncated", effect: "possible" });
    } finally {
      await broker.close();
    }
  });

  it("authenticates and strictly decodes reference-only credential form requests", async () => {
    const surface = host();
    const broker = await startBrowserRuntimeBroker(surface as never);
    const command = {
      kind: "prepare",
      contextId,
      owner: { windowId: contextId, threadId: contextId },
      origin: "https://example.com",
    };
    try {
      const path = "v1/contexts/credential-fill";
      expect((await broker.fetchForTest(request(broker.url, "wrong", command, path))).status).toBe(
        401,
      );
      expect(
        (
          await broker.fetchForTest(
            request(broker.url, broker.token, { ...command, password: "must-not-cross" }, path),
          )
        ).status,
      ).toBe(400);
      expect(surface.prepareCredentialFill).not.toHaveBeenCalled();
      const response = await broker.fetchForTest(request(broker.url, broker.token, command, path));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        status: "prepared",
        submissionOrigin: "https://example.com",
      });
      expect(surface.prepareCredentialFill).toHaveBeenCalledWith(
        contextId,
        command.owner,
        command.origin,
      );
      const expiresAt = new Date(Date.now() + 180000).toISOString();
      const submitted = await broker.fetchForTest(
        request(
          broker.url,
          broker.token,
          { kind: "submit", contextId, owner: command.owner, planId: contextId, expiresAt },
          path,
        ),
      );
      expect(await submitted.json()).toEqual({
        status: "authentication-required",
        effect: "completed",
      });
      expect(surface.submitCredentialFill).toHaveBeenCalledWith(
        contextId,
        command.owner,
        contextId,
        expiresAt,
      );
    } finally {
      await broker.close();
    }
  });

  it("reports the pages the person used once, to the server that asks", async () => {
    const surface = host();
    const broker = await startBrowserRuntimeBroker(surface as never);
    try {
      surface.personInput[0]?.(contextId);
      surface.personInput[0]?.(contextId);
      const first = await broker.fetchForTest(
        request(broker.url, broker.token, {}, "v1/contexts/person-input"),
      );
      expect(await first.json()).toEqual({ contextIds: [contextId] });
      const second = await broker.fetchForTest(
        request(broker.url, broker.token, {}, "v1/contexts/person-input"),
      );
      expect(await second.json()).toEqual({ contextIds: [] });
      const refused = await broker.fetchForTest(
        request(broker.url, "wrong", {}, "v1/contexts/person-input"),
      );
      expect(refused.status).toBe(401);
    } finally {
      await broker.close();
    }
  });

  it("reports a recording that stopped on its own once, with why, to the server that asks", async () => {
    const surface = host();
    const broker = await startBrowserRuntimeBroker(surface as never);
    try {
      surface.recordingEnded[0]?.(contextId, "size-limit", "recording-1");
      const ask = async () =>
        (
          await broker.fetchForTest(
            request(broker.url, broker.token, {}, "v1/contexts/recording-ended"),
          )
        ).json();
      expect(await ask()).toEqual({
        ended: [{ contextId, reason: "size-limit", recordingId: "recording-1" }],
      });
      expect(await ask()).toEqual({ ended: [] });
    } finally {
      await broker.close();
    }
  });

  it("accepts only authenticated bounded interactive actions", async () => {
    const surface = host();
    const broker = await startBrowserRuntimeBroker(surface as never);
    try {
      const response = await broker.fetchForTest(
        request(broker.url, broker.token, {
          contextId,
          request: {
            kind: "click",
            point: { x: 0.5, y: 0.25 },
          },
        }),
      );

      expect(response.status).toBe(200);
      expect(surface.act).toHaveBeenCalledWith(contextId, {
        kind: "click",
        point: { x: 0.5, y: 0.25 },
      });

      const invalid = await broker.fetchForTest(
        request(broker.url, broker.token, {
          contextId,
          request: { kind: "scroll", deltaY: 2001 },
        }),
      );
      expect(invalid.status).toBe(400);
      expect(surface.act).toHaveBeenCalledOnce();
    } finally {
      await broker.close();
    }
  });

  it("passes the hold flag through only as the fixed value, and claims or discards by id", async () => {
    const surface = host();
    const broker = await startBrowserRuntimeBroker(surface as never);
    try {
      const held = await broker.fetchForTest(
        request(broker.url, broker.token, {
          contextId,
          request: { kind: "click", target: "#get", downloads: "hold" },
        }),
      );
      expect(held.status).toBe(200);
      expect(surface.act).toHaveBeenCalledWith(contextId, {
        kind: "click",
        target: "#get",
        downloads: "hold",
      });
      const other = await broker.fetchForTest(
        request(broker.url, broker.token, {
          contextId,
          request: { kind: "click", target: "#get", downloads: "allow" },
        }),
      );
      expect(other.status).toBe(400);
      // The person's limits travel beside it, and only inside what Settings allows.
      const limits = { maxFileBytes: 100 * 1024 * 1024, maxHeldDownloads: 10 };
      const limited = await broker.fetchForTest(
        request(broker.url, broker.token, {
          contextId,
          request: { kind: "click", target: "#get", downloads: "hold", downloadLimits: limits },
        }),
      );
      expect(limited.status).toBe(200);
      expect(surface.act).toHaveBeenLastCalledWith(contextId, {
        kind: "click",
        target: "#get",
        downloads: "hold",
        downloadLimits: limits,
      });
      for (const outside of [
        { maxFileBytes: 2 * 1024 * 1024 * 1024, maxHeldDownloads: 10 },
        { maxFileBytes: 1024, maxHeldDownloads: 51 },
        { maxFileBytes: 1024 },
      ]) {
        const refused = await broker.fetchForTest(
          request(broker.url, broker.token, {
            contextId,
            request: { kind: "click", target: "#get", downloads: "hold", downloadLimits: outside },
          }),
        );
        expect(refused.status).toBe(400);
      }

      const claimed = await broker.fetchForTest(
        request(
          broker.url,
          broker.token,
          { contextId, downloadId: "d1" },
          "v1/contexts/download-claim",
        ),
      );
      expect(await claimed.json()).toEqual({
        path: "/tmp/octant-browser-downloads/desktop/d-1/file",
      });
      surface.claimDownload.mockReturnValueOnce(undefined);
      const missing = await broker.fetchForTest(
        request(
          broker.url,
          broker.token,
          { contextId, downloadId: "d2" },
          "v1/contexts/download-claim",
        ),
      );
      expect(await missing.json()).toEqual({ path: null });
      const discarded = await broker.fetchForTest(
        request(
          broker.url,
          broker.token,
          { contextId, downloadId: "d1" },
          "v1/contexts/download-discard",
        ),
      );
      expect(discarded.status).toBe(200);
      expect(surface.discardDownload).toHaveBeenCalledWith(contextId, "d1");
      const bad = await broker.fetchForTest(
        request(
          broker.url,
          broker.token,
          { contextId, downloadId: "../../etc/passwd" },
          "v1/contexts/download-claim",
        ),
      );
      expect(bad.status).toBe(400);
    } finally {
      await broker.close();
    }
  });

  it("passes the person-started mark through on a navigation and refuses it on anything else", async () => {
    const surface = host();
    const broker = await startBrowserRuntimeBroker(surface as never);
    try {
      const navigate = { kind: "navigate", target: "https://example.com/", startedBy: "person" };
      const passed = await broker.fetchForTest(
        request(broker.url, broker.token, { contextId, request: navigate }),
      );
      expect(passed.status).toBe(200);
      expect(surface.act).toHaveBeenCalledWith(contextId, navigate);

      for (const refused of [
        { kind: "click", target: "#go", startedBy: "person" },
        { kind: "navigate", target: "https://example.com/", startedBy: "agent" },
        { kind: "navigate", target: "https://example.com/", startedBy: true },
      ]) {
        const response = await broker.fetchForTest(
          request(broker.url, broker.token, { contextId, request: refused }),
        );
        expect(response.status).toBe(400);
      }
      expect(surface.act).toHaveBeenCalledOnce();
    } finally {
      await broker.close();
    }
  });

  it("accepts the diagnostics read as a bounded action", async () => {
    const surface = host();
    const broker = await startBrowserRuntimeBroker(surface as never);
    try {
      const response = await broker.fetchForTest(
        request(broker.url, broker.token, { contextId, request: { kind: "observe-diagnostics" } }),
      );

      expect(response.status).toBe(200);
      expect(surface.act).toHaveBeenCalledWith(contextId, { kind: "observe-diagnostics" });
    } finally {
      await broker.close();
    }
  });

  it("passes an audit naming a known audit to the page and refuses any other", async () => {
    const surface = host();
    const broker = await startBrowserRuntimeBroker(surface as never);
    try {
      const audit = { kind: "audit", auditKind: "performance" };
      const response = await broker.fetchForTest(
        request(broker.url, broker.token, { contextId, request: audit }),
      );
      expect(response.status).toBe(200);
      expect(surface.act).toHaveBeenCalledWith(contextId, audit);
      const unknown = await broker.fetchForTest(
        request(broker.url, broker.token, {
          contextId,
          request: { kind: "audit", auditKind: "everything" },
        }),
      );
      expect(unknown.status).toBe(400);
    } finally {
      await broker.close();
    }
  });

  it("refuses a component read budget without markup", async () => {
    const surface = host();
    const broker = await startBrowserRuntimeBroker(surface as never);
    const point = {
      contextId,
      selectionId: "20000000-0000-4000-8000-000000000002",
      point: { x: 0.5, y: 0.5 },
    };
    const describe = (body: unknown) =>
      broker.fetchForTest(request(broker.url, broker.token, body, "v1/contexts/describe-point"));
    try {
      const componentRead = { propertyReads: 32, depth: 8 };
      expect((await describe({ ...point, componentRead })).status).toBe(400);
      for (const malformed of [
        { propertyReads: 0, depth: 8 },
        { propertyReads: 32, depth: 65 },
        { propertyReads: 1.5, depth: 8 },
        { propertyReads: 32, depth: 8, extra: true },
      ])
        expect((await describe({ ...point, markup: true, componentRead: malformed })).status).toBe(
          400,
        );
      expect(surface.describePoint).not.toHaveBeenCalled();

      expect((await describe({ ...point, markup: true, componentRead })).status).toBe(200);
      expect(surface.describePoint).toHaveBeenLastCalledWith(
        contextId,
        point.point,
        expect.any(AbortSignal),
        point.selectionId,
        true,
        { componentRead },
      );
      expect((await describe(point)).status).toBe(200);
      expect(surface.describePoint).toHaveBeenLastCalledWith(
        contextId,
        point.point,
        expect.any(AbortSignal),
        point.selectionId,
        false,
        undefined,
      );
    } finally {
      await broker.close();
    }
  });

  it("refuses a request to skip the sign-in check without markup", async () => {
    const surface = host();
    const broker = await startBrowserRuntimeBroker(surface as never);
    const point = {
      contextId,
      selectionId: "20000000-0000-4000-8000-000000000002",
      point: { x: 0.5, y: 0.5 },
    };
    const describe = (body: unknown) =>
      broker.fetchForTest(request(broker.url, broker.token, body, "v1/contexts/describe-point"));
    try {
      expect((await describe({ ...point, readsSignInPages: true })).status).toBe(400);
      expect((await describe({ ...point, markup: true, readsSignInPages: false })).status).toBe(
        400,
      );
      expect(surface.describePoint).not.toHaveBeenCalled();
      expect((await describe({ ...point, markup: true, readsSignInPages: true })).status).toBe(200);
      expect(surface.describePoint).toHaveBeenLastCalledWith(
        contextId,
        point.point,
        expect.any(AbortSignal),
        point.selectionId,
        true,
        { readsSignInPages: true },
      );
    } finally {
      await broker.close();
    }
  });

  it("returns a picture of the page on peek without treating it as an action", async () => {
    const surface = host();
    const broker = await startBrowserRuntimeBroker(surface as never);
    try {
      const response = await broker.fetchForTest(
        new Request(new URL("v1/contexts/peek", broker.url), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-browser-broker-token": broker.token,
          },
          body: JSON.stringify({ contextId }),
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        url: "https://example.com/",
        screenshotDataUrl: "data:image/jpeg;base64,AAAA",
      });
      expect(surface.peek).toHaveBeenCalledWith(contextId);
      expect(surface.act).not.toHaveBeenCalled();
    } finally {
      await broker.close();
    }
  });

  it("reports a refused off-origin navigation as a structured 422", async () => {
    const surface = host();
    surface.act.mockRejectedValueOnce(
      new BrowserNavigationBlockedError("https://www.example.com/"),
    );
    const broker = await startBrowserRuntimeBroker(surface as never);
    try {
      const response = await broker.fetchForTest(
        request(broker.url, broker.token, {
          contextId,
          request: { kind: "navigate", target: "https://example.com/" },
        }),
      );
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({
        error: "navigation-blocked",
        url: "https://www.example.com/",
      });
    } finally {
      await broker.close();
    }
  });

  it("reports a page it cannot record as a structured 422", async () => {
    const surface = host();
    surface.act.mockRejectedValueOnce(new BrowserRecordingUnavailableError());
    const broker = await startBrowserRuntimeBroker(surface as never);
    try {
      const response = await broker.fetchForTest(
        request(broker.url, broker.token, { contextId, request: { kind: "record-start" } }),
      );
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ error: "recording-unavailable" });
    } finally {
      await broker.close();
    }
  });

  it("passes a snapshot ref's expected element and the agent's dialog answer through, and reports a stale ref as a structured 422", async () => {
    const surface = host();
    surface.act.mockRejectedValueOnce(new BrowserTargetStaleError());
    const broker = await startBrowserRuntimeBroker(surface as never);
    try {
      const action = {
        kind: "click",
        target: "#save",
        expected: { role: "button", name: "Save", url: "https://example.com/" },
        dialog: { action: "accept", text: "Ada" },
      };
      const response = await broker.fetchForTest(
        request(broker.url, broker.token, { contextId, request: action }),
      );
      expect(surface.act).toHaveBeenCalledWith(contextId, action);
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ error: "target-stale" });
    } finally {
      await broker.close();
    }
  });

  it("refuses a resize outside the bounds, a malformed wait and a malformed dialog answer before the page is touched", async () => {
    const surface = host();
    const broker = await startBrowserRuntimeBroker(surface as never);
    try {
      for (const action of [
        { kind: "resize", viewport: { width: 9000, height: 800 } },
        { kind: "resize", colorScheme: "sepia" },
        { kind: "resize", touch: "yes" },
        { kind: "resize", mobile: true },
        { kind: "click", target: "#go", dialog: { action: "maybe" } },
        { kind: "click", target: "#go", dialog: { action: "accept", text: "x".repeat(1025) } },
        { kind: "resize", viewport: { width: 390, height: 844 }, deviceScaleFactor: 40 },
        { kind: "wait", waitFor: { conditions: [], match: "all" } },
        { kind: "wait", waitFor: { conditions: [{ kind: "text", text: "x" }], match: "all" } },
        // A recording's settings ride only on its start, and never past the
        // largest recording any store admits.
        { kind: "record-stop", recording: { frameRate: 30, checksFrames: true } },
        { kind: "screenshot", recording: { frameRate: 30, checksFrames: true } },
        {
          kind: "record-start",
          recording: { frameRate: 30, checksFrames: true, maxBytes: 200 * 1024 * 1024 + 1 },
        },
      ]) {
        const response = await broker.fetchForTest(
          request(broker.url, broker.token, { contextId, request: action }),
        );
        expect(response.status).toBe(400);
      }
      expect(surface.act).not.toHaveBeenCalled();
    } finally {
      await broker.close();
    }
  });

  it("rejects remote or unauthenticated callers", async () => {
    const broker = await startBrowserRuntimeBroker(host() as never);
    try {
      const unauthenticated = new Request(new URL("v1/available", broker.url), {
        method: "POST",
      });
      expect((await broker.fetchForTest(unauthenticated)).status).toBe(401);
      expect(
        (await broker.fetchForTest(request(broker.url, broker.token, {}), "192.0.2.1")).status,
      ).toBe(401);
    } finally {
      await broker.close();
    }
  });
});

function request(url: string, token: string, body: unknown, path = "v1/contexts/act"): Request {
  return new Request(new URL(path, url), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-octant-browser-broker-token": token,
    },
    body: JSON.stringify(body),
  });
}

describe("BrowserRuntimeBroker gone pages", () => {
  it("reports a page gone when the runtime lost it, and not while the app is quitting", async () => {
    const goneListeners: Array<(contextId: string) => void> = [];
    const surface = {
      ...host(),
      onContextGone: vi.fn((listener: (contextId: string) => void) => {
        goneListeners.push(listener);
        return () => undefined;
      }),
    };
    let quitting = false;
    const broker = await startBrowserRuntimeBroker(surface as never, undefined, () => quitting);
    try {
      const gone = async () =>
        (await (
          await broker.fetchForTest(request(broker.url, broker.token, {}, "v1/contexts/gone"))
        ).json()) as { contextIds: string[] };
      goneListeners[0]?.(contextId);
      expect((await gone()).contextIds).toEqual([contextId]);
      quitting = true;
      goneListeners[0]?.(contextId);
      expect((await gone()).contextIds).toEqual([]);
    } finally {
      await broker.close();
    }
  });
});

describe("BrowserRuntimeBroker profiles", () => {
  const projectId = "40000000-0000-4000-8000-000000000001";
  function store() {
    return {
      createAccount: vi.fn(async (_label: string) => ({
        status: "created" as const,
        profile: {
          kind: "account" as const,
          profileId: "40000000-0000-4000-8000-000000000002" as never,
        },
        label: "Work account",
      })),
      hasAccountProfile: vi.fn(() => false),
      list: vi.fn(async () => [{ profile: { kind: "personal" as const }, sizeBytes: 12 }]),
      clear: vi.fn(async () => undefined),
      clearPasskeys: vi.fn(async () => ({ status: "cleared" as const })),
      syncExtensions: vi.fn(async () => undefined),
      extensionPage: vi.fn(() => undefined),
      extensionOfElectronId: vi.fn(() => undefined),
      extensionActionScope: vi.fn(() => undefined),
      importCookies: vi.fn(async (_profile: unknown, cookies: ReadonlyArray<unknown>) => ({
        imported: cookies.length,
        skipped: 0,
      })),
      safariCookieAccess: vi.fn(async () => "available" as const),
      importSafariCookies: vi.fn(async () => ({
        status: "imported" as const,
        imported: 2,
        skipped: 0,
      })),
    };
  }
  const post = (broker: { url: string; token: string }, path: string, body: unknown) =>
    request(broker.url, broker.token, body, path);

  it("creates a named native store only through the authenticated bounded request", async () => {
    const profiles = store();
    const broker = await startBrowserRuntimeBroker(host() as never, profiles);
    try {
      const created = await broker.fetchForTest(
        post(broker, "v1/profiles/create-account", { label: "Work account" }),
      );
      expect(created.status).toBe(200);
      expect(await created.json()).toMatchObject({
        status: "created",
        label: "Work account",
        profile: { kind: "account" },
      });
      expect(profiles.createAccount).toHaveBeenCalledWith("Work account");
      const invalid = await broker.fetchForTest(
        post(broker, "v1/profiles/create-account", { label: "Work account", profileId: projectId }),
      );
      expect(invalid.status).toBe(400);
      expect(profiles.createAccount).toHaveBeenCalledOnce();
    } finally {
      await broker.close();
    }
  });

  it("lists and clears stored profiles for the authenticated server only", async () => {
    const profiles = store();
    const broker = await startBrowserRuntimeBroker(host() as never, profiles);
    try {
      const listed = await broker.fetchForTest(post(broker, "v1/profiles/list", {}));
      expect(await listed.json()).toEqual({
        profiles: [{ profile: { kind: "personal" }, sizeBytes: 12 }],
      });

      const cleared = await broker.fetchForTest(
        post(broker, "v1/profiles/clear", {
          profile: { kind: "project", projectId },
          scope: "cookies",
        }),
      );
      expect(cleared.status).toBe(200);
      expect(profiles.clear).toHaveBeenCalledWith({ kind: "project", projectId }, "cookies");

      const passkeys = await broker.fetchForTest(
        post(broker, "v1/profiles/clear-passkeys", {
          profile: { kind: "project", projectId },
        }),
      );
      expect(passkeys.status).toBe(200);
      expect(await passkeys.json()).toEqual({ status: "cleared" });
      expect(profiles.clearPasskeys).toHaveBeenCalledWith({ kind: "project", projectId });

      const wrongToken = await broker.fetchForTest(
        request(
          broker.url,
          "wrong",
          { profile: { kind: "personal" }, scope: "all" },
          "v1/profiles/clear",
        ),
      );
      expect(wrongToken.status).toBe(401);
      expect(profiles.clear).toHaveBeenCalledOnce();
    } finally {
      await broker.close();
    }
  });

  it("refuses a profile it cannot name or a scope it does not know, clearing nothing", async () => {
    const profiles = store();
    const broker = await startBrowserRuntimeBroker(host() as never, profiles);
    try {
      for (const body of [
        { profile: { kind: "private" }, scope: "all" },
        { profile: { kind: "project", projectId: "../../etc" }, scope: "all" },
        { profile: { kind: "personal" }, scope: "everything" },
        { profile: { kind: "personal", partition: "persist:other" }, scope: "all" },
      ]) {
        const response = await broker.fetchForTest(post(broker, "v1/profiles/clear", body));
        expect(response.status).toBe(400);
      }
      expect(profiles.clear).not.toHaveBeenCalled();
    } finally {
      await broker.close();
    }
  });

  it("loads the extensions the server names into a stored profile, and refuses anything else", async () => {
    const profiles = store();
    const broker = await startBrowserRuntimeBroker(host() as never, profiles);
    try {
      const entry = {
        id: "a".repeat(32),
        path: "/data/browser-extensions/x",
        contentHash: "b".repeat(64),
      };
      const ok = await broker.fetchForTest(
        post(broker, "v1/extensions/sync", { profile: { kind: "personal" }, extensions: [entry] }),
      );
      expect(ok.status).toBe(200);
      expect(profiles.syncExtensions).toHaveBeenCalledWith({ kind: "personal" }, [entry]);

      for (const body of [
        { profile: { kind: "private" }, extensions: [] },
        { profile: { kind: "personal" }, extensions: [{ ...entry, path: "relative/folder" }] },
        { profile: { kind: "personal" }, extensions: [{ ...entry, id: "../../x" }] },
        { profile: { kind: "personal" }, extensions: [{ ...entry, contentHash: "short" }] },
        { profile: { kind: "personal" }, extensions: "all" },
      ]) {
        const response = await broker.fetchForTest(post(broker, "v1/extensions/sync", body));
        expect(response.status).toBe(400);
      }
      expect(profiles.syncExtensions).toHaveBeenCalledOnce();
    } finally {
      await broker.close();
    }
  });

  it("says plainly that profiles are unavailable when the app keeps none", async () => {
    const broker = await startBrowserRuntimeBroker(host() as never);
    try {
      const response = await broker.fetchForTest(post(broker, "v1/profiles/list", {}));
      expect(response.status).toBe(409);
    } finally {
      await broker.close();
    }
  });

  it("accepts a stored profile in a context's policy and refuses a malformed one", async () => {
    const surface = host();
    const broker = await startBrowserRuntimeBroker(surface as never, store());
    try {
      const policy = (profile: unknown) => ({
        profileMode: "isolated",
        profile,
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 2,
        sessionTimeoutMs: 300_000,
      });
      const create = (profile: unknown) =>
        broker.fetchForTest(
          post(broker, "v1/contexts/create", {
            contextId,
            owner: { windowId: "window-a", threadId: contextId },
            policy: policy(profile),
          }),
        );

      expect((await create({ kind: "personal" })).status).toBe(200);
      expect((await create({ kind: "personal", partition: "x" })).status).toBe(400);
      expect((await create({ kind: "everyone" })).status).toBe(400);
      expect(surface.createContext).toHaveBeenCalledOnce();
    } finally {
      await broker.close();
    }
  });

  it("imports a bounded batch of well-formed cookies and refuses anything else", async () => {
    const profiles = store();
    const broker = await startBrowserRuntimeBroker(host() as never, profiles);
    const cookie = {
      domain: ".example.com",
      hostOnly: false,
      name: "sid",
      value: "v",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "lax",
    };
    try {
      const ok = await broker.fetchForTest(
        post(broker, "v1/profiles/import-cookies", {
          profile: { kind: "personal" },
          cookies: [cookie],
        }),
      );
      expect(await ok.json()).toEqual({ imported: 1, skipped: 0 });
      expect(profiles.importCookies).toHaveBeenCalledWith({ kind: "personal" }, [cookie]);

      for (const body of [
        { profile: { kind: "private" }, cookies: [cookie] },
        { profile: { kind: "personal" }, cookies: [{ ...cookie, sameSite: "whatever" }] },
        { profile: { kind: "personal" }, cookies: [{ ...cookie, extra: true }] },
        { profile: { kind: "personal" }, cookies: Array.from({ length: 201 }, () => cookie) },
        { profile: { kind: "personal" } },
      ]) {
        const refused = await broker.fetchForTest(post(broker, "v1/profiles/import-cookies", body));
        expect(refused.status).toBe(400);
      }
      expect(profiles.importCookies).toHaveBeenCalledOnce();

      const unauthorized = await broker.fetchForTest(
        request(
          broker.url,
          "wrong",
          { profile: { kind: "personal" }, cookies: [cookie] },
          "v1/profiles/import-cookies",
        ),
      );
      expect(unauthorized.status).toBe(401);
    } finally {
      await broker.close();
    }
  });

  it("reports Safari cookie access and imports Safari cookies over authenticated bounded routes", async () => {
    const profiles = store();
    const broker = await startBrowserRuntimeBroker(host() as never, profiles);
    try {
      const access = await broker.fetchForTest(post(broker, "v1/profiles/safari-access", {}));
      expect(access.status).toBe(200);
      expect(await access.json()).toEqual({ status: "available" });

      const imported = await broker.fetchForTest(
        post(broker, "v1/profiles/import-safari-cookies", {
          profile: { kind: "personal" },
          site: "github.com",
        }),
      );
      expect(imported.status).toBe(200);
      expect(await imported.json()).toEqual({ status: "imported", imported: 2, skipped: 0 });
      expect(profiles.importSafariCookies).toHaveBeenCalledWith({ kind: "personal" }, "github.com");

      for (const body of [
        { profile: { kind: "private" } },
        { profile: { kind: "personal" }, site: "" },
        { profile: { kind: "personal" }, extra: true },
      ]) {
        const refused = await broker.fetchForTest(
          post(broker, "v1/profiles/import-safari-cookies", body),
        );
        expect(refused.status).toBe(400);
      }
      expect(profiles.importSafariCookies).toHaveBeenCalledOnce();
    } finally {
      await broker.close();
    }
  });

  it("takes a larger body for a cookie batch than for any other route", async () => {
    const profiles = store();
    const broker = await startBrowserRuntimeBroker(host() as never, profiles);
    try {
      const big = {
        profile: { kind: "personal" },
        cookies: Array.from({ length: 100 }, (_, index) => ({
          domain: ".example.com",
          hostOnly: false,
          name: `c${String(index)}`,
          value: "v".repeat(2_000),
          path: "/",
          secure: true,
          httpOnly: true,
          sameSite: "lax",
        })),
      };
      expect(JSON.stringify(big).length).toBeGreaterThan(96 * 1024);

      const response = await broker.fetchForTest(post(broker, "v1/profiles/import-cookies", big));

      expect(response.status).toBe(200);
    } finally {
      await broker.close();
    }
  });

  it("authenticates and validates inspect-secret-target and expectedOrigin on type-secret", async () => {
    const inspectSecretTarget = vi.fn(async () => ({ status: "ready" as const }));
    const typeSecret = vi.fn(async () => ({
      status: "typed" as const,
      url: "https://example.com/login",
      title: "Sign in",
    }));
    const surface = { ...host(), inspectSecretTarget, typeSecret };
    const broker = await startBrowserRuntimeBroker(surface as never);
    try {
      const inspected = await broker.fetchForTest(
        request(
          broker.url,
          broker.token,
          {
            contextId,
            request: { target: "#password", expectedOrigin: "https://example.com" },
          },
          "v1/contexts/inspect-secret-target",
        ),
      );
      expect(inspected.status).toBe(200);
      expect(await inspected.json()).toEqual({ status: "ready" });
      expect(inspectSecretTarget).toHaveBeenCalledWith(contextId, {
        target: "#password",
        expectedOrigin: "https://example.com",
      });

      const badOrigin = await broker.fetchForTest(
        request(
          broker.url,
          broker.token,
          {
            contextId,
            request: { target: "#password", value: "s3cr3t", expectedOrigin: "*" },
          },
          "v1/contexts/type-secret",
        ),
      );
      expect(badOrigin.status).toBe(400);
      expect(typeSecret).not.toHaveBeenCalled();

      const typed = await broker.fetchForTest(
        request(
          broker.url,
          broker.token,
          {
            contextId,
            request: {
              target: "#password",
              value: "s3cr3t",
              expectedOrigin: "https://example.com",
            },
          },
          "v1/contexts/type-secret",
        ),
      );
      expect(typed.status).toBe(200);
      expect(await typed.json()).toEqual({
        status: "typed",
        url: "https://example.com/login",
        title: "Sign in",
      });
      expect(typeSecret).toHaveBeenCalledWith(contextId, {
        target: "#password",
        value: "s3cr3t",
        expectedOrigin: "https://example.com",
      });
    } finally {
      await broker.close();
    }
  });
});

it("keeps background owner configuration behind native broker authentication and strict local requests", async () => {
  const native = createBrowserSurfaceHost({
    createView: () => {
      throw Error("This status fixture opens no page");
    },
  });
  const broker = await startBrowserRuntimeBroker(native);
  const call = (path: string, body: unknown, token = broker.token) =>
    fetch(new URL(path, broker.url), {
      method: "POST",
      headers: { "content-type": "application/json", "x-octant-browser-broker-token": token },
      body: JSON.stringify(body),
    });
  try {
    expect(await (await call("/v1/persistent-owner/status", {})).json()).toEqual({
      status: "disabled",
    });
    expect((await call("/v1/persistent-owner/configure", { enabled: true }, "wrong")).status).toBe(
      401,
    );
    expect(
      (await call("/v1/persistent-owner/configure", { enabled: true, windowId: contextId })).status,
    ).toBe(400);
    expect(await (await call("/v1/persistent-owner/status", {})).json()).toEqual({
      status: "disabled",
    });
    const ready = await (await call("/v1/persistent-owner/configure", { enabled: true })).json();
    expect(ready).toMatchObject({ status: "ready", ownerId: expect.any(String) });
    await call("/v1/persistent-owner/configure", { enabled: false });
    const replacement = await (
      await call("/v1/persistent-owner/configure", { enabled: true })
    ).json();
    expect(replacement.ownerId).not.toBe(ready.ownerId);
  } finally {
    await broker.close();
  }
});
