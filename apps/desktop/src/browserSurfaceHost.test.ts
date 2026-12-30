import {
  decodeBrowserContextId,
  decodeBrowserContextPolicy,
  decodePersistentBrowserLeaseBinding,
  type BrowserContextPolicy,
} from "@octant/contracts";
import { EventEmitter } from "node:events";
import { createContext, runInContext } from "node:vm";
import { decodeBrowserPageScriptNativeCommand } from "@octant/contracts/browser-page-script";
import { decodePairedBrowserNativeCommand } from "@octant/contracts/paired-browser-control";
import { decodeHumanBrowserRequest } from "@octant/contracts/browser-presentation";
import { describe, expect, it, vi } from "vitest";
import {
  BrowserTargetStaleError,
  createBrowserSurfaceHost,
  type BrowserSurfaceViewPort,
} from "./browserSurfaceHost";

const contextId = "60000000-0000-4000-8000-000000000001";
const threadId = "10000000-0000-4000-8000-000000000001";

function namedStart(port: BrowserSurfaceViewPort, url: string): void {
  vi.mocked(port.webContents.on).mock.calls.find(([name]) => name === "did-start-navigation")?.[1]({
    url,
    isMainFrame: true,
    isSameDocument: false,
    initiator: null,
  });
}

function view(): BrowserSurfaceViewPort {
  const listeners = new Map<string, (...args: readonly unknown[]) => void>();
  let debuggerAttached = false;
  return {
    setBounds: vi.fn(),
    setVisible: vi.fn(),
    webContents: {
      capturePage: vi.fn(async () => ({
        isEmpty: () => false,
        toJPEG: () => Uint8Array.from([1, 2, 3]),
      })),
      close: vi.fn(),
      debugger: {
        attach: vi.fn(() => {
          debuggerAttached = true;
        }),
        detach: vi.fn(() => {
          debuggerAttached = false;
        }),
        isAttached: vi.fn(() => debuggerAttached),
        sendCommand: vi.fn(async () => undefined),
      },
      executeJavaScriptInIsolatedWorld: vi.fn(async () => undefined),
      getTitle: vi.fn(() => "Example"),
      getURL: vi.fn(() => "https://example.com/"),
      isDestroyed: vi.fn(() => false),
      isLoading: vi.fn(() => false),
      loadURL: vi.fn(async () => undefined),
      mainFrame: { framesInSubtree: [] },
      navigationHistory: {
        canGoBack: vi.fn(() => false),
        canGoForward: vi.fn(() => true),
        goBack: vi.fn(),
        goForward: vi.fn(),
      },
      on: vi.fn((event, listener) => listeners.set(event, listener)),
      reload: vi.fn(),
      session: {
        on: vi.fn(),
        setCertificateVerifyProc: vi.fn(),
        setDevicePermissionHandler: vi.fn(),
        setDisplayMediaRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
        setPermissionRequestHandler: vi.fn(),
        webRequest: { onErrorOccurred: vi.fn(), onCompleted: vi.fn() },
      },
      setWindowOpenHandler: vi.fn(),
      stop: vi.fn(),
    },
  };
}

async function keyboardMenuSurface(selectionStart = 0, selectionEnd = selectionStart) {
  const base = view();
  const target = {
    id: "60000000-0000-4000-8000-000000000039",
    kind: "text",
    selectionStart,
    selectionEnd,
  };
  let current = true;
  // The native lookup itself is synchronous; the host's next field read is
  // where a deferred lookup awaits.
  let afterCaret: Promise<void> | undefined;
  let onCaret = () => {};
  vi.mocked(base.webContents.executeJavaScriptInIsolatedWorld).mockImplementation(async () => {
    const waiting = afterCaret;
    afterCaret = undefined;
    if (waiting !== undefined) await waiting;
    return { ...target };
  });
  let receive:
    | ((image: { getSize(): { width: number; height: number }; toJPEG(): Uint8Array }) => void)
    | undefined;
  const nativeInput = vi.fn((input: { readonly type: string; readonly button?: string }) => {
    if (input.type === "mouseUp" && input.button === "right")
      for (const [name, listener] of vi.mocked(base.webContents.on).mock.calls)
        if (name === "context-menu")
          listener(
            {},
            {
              frame: base.webContents.mainFrame,
              isEditable: true,
              editFlags: { canSelectAll: true },
            },
          );
  });
  const host = createBrowserSurfaceHost({
    isEmbeddedOwner: () => current,
    isOwnerWindowAvailable: () => current,
    createView: () => ({
      ...base,
      human: {
        input: nativeInput,
        visible: vi.fn(),
        bounds: vi.fn(),
        caret: () => {
          onCaret();
          return { x: 20, y: 30, width: 0, height: 24 };
        },
        frames: (listener) => {
          receive = listener;
          return () => {};
        },
      },
    }),
  });
  await host.createContext({
    contextId,
    owner: { windowId: "window-a", threadId },
    policy: {
      profileMode: "isolated",
      profile: { kind: "personal" },
      allowedOrigins: ["https://example.com"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 2,
      sessionTimeoutMs: 300000,
    },
  });
  const attached = await host.humanPresentation(
    decodeHumanBrowserRequest({ contextId, threadId, kind: "attach" }),
    "window-a",
  );
  if (attached.status !== "attached") throw new Error("Expected native presentation");
  const send = (raw: Readonly<Record<string, unknown>>) =>
    host.humanPresentation(
      decodeHumanBrowserRequest({
        contextId,
        threadId,
        presentationId: attached.presentationId,
        ...raw,
      }),
      "window-a",
    );
  await send({ kind: "layout", layout: { width: 800, height: 600, visible: true } });
  receive?.({ getSize: () => ({ width: 800, height: 600 }), toJPEG: () => new Uint8Array([1]) });
  await send({ kind: "frame", acknowledgement: 0 });
  return {
    host,
    send,
    nativeInput,
    press: async () => {
      const result = await send({
        kind: "input",
        frameSequence: 1,
        input: { type: "keyDown", keyCode: "F10", modifiers: ["shift"] },
      });
      if (result.status !== "edit-menu-pending")
        throw new Error("Expected private pending gesture");
      return result.menuId;
    },
    release: () =>
      send({
        kind: "input",
        frameSequence: 1,
        input: { type: "keyUp", keyCode: "F10", modifiers: [] },
      }),
    expire: () => {
      current = false;
    },
    deferCaret: () => {
      let resume: () => void = () => {};
      let entered: () => void = () => {};
      const held = new Promise<void>((done) => {
        resume = done;
      });
      const started = new Promise<void>((done) => {
        entered = done;
      });
      onCaret = () => {
        onCaret = () => {};
        afterCaret = held;
        entered();
      };
      return { resume, started };
    },
  };
}

describe("BrowserSurfaceHost", () => {
  it("dispatches paired-device touch, scroll, key, text, and IME events without mouse events while letting local input reclaim", async () => {
    const created = view();
    created.webContents.insertText = vi.fn(async () => undefined);
    const debuggerListeners: Array<
      (event: unknown, method: string, params?: Record<string, unknown>, sessionId?: string) => void
    > = [];
    created.webContents.debugger.on = vi.fn((_event, listener) => {
      debuggerListeners.push(listener);
    });
    created.webContents.debugger.removeListener = vi.fn((_event, listener) => {
      const idx = debuggerListeners.indexOf(listener);
      if (idx >= 0) debuggerListeners.splice(idx, 1);
    });
    vi.mocked(created.webContents.debugger.sendCommand).mockImplementation(
      async (method, params) => {
        // Actual Electron emits before-mouse-event for CDP mouse dispatch too.
        if (method === "Input.dispatchMouseEvent" && params?.type === "mousePressed") {
          vi.mocked(created.webContents.on).mock.calls.find(
            ([event]) => event === "before-mouse-event",
          )?.[1]({}, { type: "mouseDown" });
        }
        return undefined;
      },
    );
    const started = Promise.withResolvers<void>();
    const captured = Promise.withResolvers<void>();
    let delay = true;
    vi.mocked(created.webContents.capturePage).mockImplementation(async () => {
      started.resolve();
      if (delay) await captured.promise;
      return {
        isEmpty: () => false,
        getSize: () => ({ width: 800, height: 600 }),
        toJPEG: () => Uint8Array.from([1, 2, 3]),
      };
    });
    const owner = { windowId: "a7880000-0000-4000-8000-000000000001", threadId };
    const host = createBrowserSurfaceHost({
      createView: () => created,
      isOwnerWindowAvailable: () => true,
    });
    const reclaimedContexts: Array<string> = [];
    host.onPairedControlReclaimed((ctx) => reclaimedContexts.push(ctx));
    const leaseId = "a7880000-0000-4000-8000-000000000002";
    const run = (command: Readonly<Record<string, unknown>>) =>
      host.pairedControl(decodePairedBrowserNativeCommand({ contextId, owner, ...command }));
    try {
      await host.createContext({
        contextId,
        owner,
        policy: {
          profileMode: "isolated",
          profile: { kind: "personal" },
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 60_000,
        },
      });
      host.attach(
        contextId,
        owner,
        {
          contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
          isDestroyed: () => false,
          isVisible: () => true,
          webContents: { send: vi.fn() },
        },
        { x: 0, y: 0, width: 800, height: 600 },
      );
      const inspect = await run({ operation: "inspect" });
      if (inspect.status !== "target") throw new Error("Expected native target");
      const pending = host.peek(contextId);
      const withheld = expect(pending).rejects.toThrow(
        "Paired Browser hold pauses agent observations",
      );
      await started.promise;
      expect(await run({ operation: "claim", leaseId, target: inspect.target })).toEqual({
        status: "claimed",
      });
      expect(await run({ operation: "release", leaseId, disposition: "revoke" })).toEqual({
        status: "released",
      });
      captured.resolve();
      await withheld;
      delay = false;

      expect(await run({ operation: "claim", leaseId, target: inspect.target })).toEqual({
        status: "claimed",
      });
      const firstFrame = await run({ operation: "frame", leaseId });
      if (firstFrame.status !== "frame") throw new Error("Expected paired frame");
      await expect(host.peek(contextId)).rejects.toThrow(
        "Paired Browser hold pauses agent observations",
      );

      // Dispatch every allowed paired input kind and prove zero mouse events are sent
      // and the lease remains live across every dispatch.
      expect(
        await run({
          operation: "input",
          leaseId,
          events: [
            { kind: "tap", frameId: firstFrame.frame.frameId, x: 0.5, y: 0.5 },
            {
              kind: "long-press",
              frameId: firstFrame.frame.frameId,
              x: 0.4,
              y: 0.4,
              durationMs: 300,
            },
            {
              kind: "drag",
              frameId: firstFrame.frame.frameId,
              points: [
                { x: 0.2, y: 0.2 },
                { x: 0.6, y: 0.6 },
              ],
            },
            {
              kind: "scroll",
              frameId: firstFrame.frame.frameId,
              x: 0.5,
              y: 0.5,
              deltaX: 0,
              deltaY: 120,
            },
            { kind: "key", phase: "down", key: "Tab", code: "Tab" },
            { kind: "key", phase: "up", key: "Tab", code: "Tab" },
            { kind: "text", text: "hello" },
            { kind: "composition", phase: "start", text: "ni" },
            { kind: "composition", phase: "update", text: "nihon" },
            { kind: "composition", phase: "commit", text: "日本" },
          ],
        }),
      ).toEqual({ status: "input", effect: "completed" });

      const sentMethods = vi
        .mocked(created.webContents.debugger.sendCommand)
        .mock.calls.map(([method]) => method);
      expect(sentMethods).not.toContain("Input.dispatchMouseEvent");
      expect(sentMethods).toContain("Input.dispatchTouchEvent");
      expect(sentMethods).toContain("Input.synthesizeScrollGesture");
      expect(sentMethods).toContain("Input.dispatchKeyEvent");
      expect(sentMethods).toContain("Input.imeSetComposition");
      expect(created.webContents.insertText).toHaveBeenCalledWith("hello");
      expect(created.webContents.insertText).toHaveBeenCalledWith("日本");
      expect(reclaimedContexts).toEqual([]);

      // Native dialog prompt withholds frames until dismissed.
      for (const listener of debuggerListeners) {
        listener({}, "Page.javascriptDialogOpening", { type: "alert", message: "Check" });
      }
      expect(await run({ operation: "frame", leaseId })).toEqual({
        status: "withheld",
        reason: "native-prompt",
      });
      for (const listener of debuggerListeners) {
        listener({}, "Page.javascriptDialogClosed", { result: false });
      }
      expect((await run({ operation: "frame", leaseId })).status).toBe("frame");

      // Local mouse click or key immediately reclaims the page and ends the lease.
      const mouseReclaim = vi
        .mocked(created.webContents.on)
        .mock.calls.find(([event]) => event === "before-mouse-event")?.[1];
      mouseReclaim?.({}, { type: "mouseDown" });
      expect(reclaimedContexts).toEqual([contextId]);
      expect(
        await run({
          operation: "input",
          leaseId,
          events: [{ kind: "key", phase: "down", key: "Enter", code: "Enter" }],
        }),
      ).toEqual({ status: "refused", reason: "reclaimed-locally" });
      expect(await run({ operation: "release", leaseId, disposition: "hand-back" })).toEqual({
        status: "refused",
        reason: "reclaimed-locally",
      });
    } finally {
      captured.resolve();
      await host.closeAll();
    }
  });

  it("keeps frames and subsequent inputs alive after a remote file chooser selection", async () => {
    const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const stagingDir = mkdtempSync(join(tmpdir(), "octant-desktop-chooser-"));
    const uploadPath = join(stagingDir, "doc.txt");
    writeFileSync(uploadPath, "hello-upload");
    const created = view();
    created.webContents.insertText = vi.fn(async () => undefined);
    const debuggerListeners: Array<
      (event: unknown, method: string, params?: Record<string, unknown>, sessionId?: string) => void
    > = [];
    created.webContents.debugger.on = vi.fn((_event, listener) => {
      debuggerListeners.push(listener);
    });
    created.webContents.debugger.removeListener = vi.fn((_event, listener) => {
      const idx = debuggerListeners.indexOf(listener);
      if (idx >= 0) debuggerListeners.splice(idx, 1);
    });
    vi.mocked(created.webContents.capturePage).mockResolvedValue({
      isEmpty: () => false,
      getSize: () => ({ width: 800, height: 600 }),
      toJPEG: () => Uint8Array.from([1, 2, 3]),
    });
    const owner = { windowId: "a7880000-0000-4000-8000-000000000011", threadId };
    const leaseId = "a7880000-0000-4000-8000-000000000012";
    const host = createBrowserSurfaceHost({
      createView: () => created,
      isOwnerWindowAvailable: () => true,
    });
    const run = (command: Readonly<Record<string, unknown>>) =>
      host.pairedControl(decodePairedBrowserNativeCommand({ contextId, owner, ...command }));
    try {
      await host.createContext({
        contextId,
        owner,
        policy: {
          profileMode: "isolated",
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 60_000,
        },
      });
      host.attach(
        contextId,
        owner,
        {
          contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
          isDestroyed: () => false,
          isVisible: () => true,
          webContents: { send: vi.fn() },
        },
        { x: 0, y: 0, width: 800, height: 600 },
      );
      const inspect = await run({ operation: "inspect" });
      if (inspect.status !== "target") throw new Error("Expected native target");
      expect(await run({ operation: "claim", leaseId, target: inspect.target })).toEqual({
        status: "claimed",
      });

      for (const listener of debuggerListeners) {
        listener({}, "Page.fileChooserOpened", {
          mode: "selectSingle",
          backendNodeId: 91,
          accept: ["text/plain"],
        });
      }
      const frameWithChooser = await run({ operation: "frame", leaseId });
      if (frameWithChooser.status !== "frame" || frameWithChooser.fileChooser === undefined) {
        throw new Error("Expected fileChooser in paired frame");
      }

      expect(
        await run({
          operation: "file-choice",
          leaseId,
          chooserId: frameWithChooser.fileChooser.chooserId,
          paths: [uploadPath],
        }),
      ).toEqual({ status: "file-chosen" });
      expect(created.webContents.debugger.sendCommand).toHaveBeenCalledWith(
        "DOM.setFileInputFiles",
        { files: [uploadPath], backendNodeId: 91 },
        undefined,
      );

      // Subsequent frames and remote inputs must keep working after file selection.
      const nextFrame = await run({ operation: "frame", leaseId });
      expect(nextFrame.status).toBe("frame");
      if (nextFrame.status !== "frame") throw new Error("Expected next paired frame");
      expect(
        await run({
          operation: "input",
          leaseId,
          events: [{ kind: "tap", frameId: nextFrame.frame.frameId, x: 0.5, y: 0.5 }],
        }),
      ).toEqual({ status: "input", effect: "completed" });
    } finally {
      await host.closeAll();
      rmSync(stagingDir, { recursive: true, force: true });
    }
  });

  it("maps normalized paired taps against the actual 9600x6400 native viewport while capping transmitted frames to 7680x4320", async () => {
    const created = view();
    const resize = vi.fn(({ width }: { readonly width: number }) => {
      const height = Math.round((width * 6400) / 9600);
      return {
        isEmpty: () => false,
        getSize: () => ({ width, height }),
        toJPEG: () => Uint8Array.from([1, 2, 3]),
      };
    });
    vi.mocked(created.webContents.capturePage).mockResolvedValue({
      isEmpty: () => false,
      getSize: () => ({ width: 9600, height: 6400 }),
      resize,
      toJPEG: () => Uint8Array.from([1, 2, 3]),
    });
    const owner = { windowId: "a7880000-0000-4000-8000-000000000021", threadId };
    const leaseId = "a7880000-0000-4000-8000-000000000022";
    const host = createBrowserSurfaceHost({
      createView: () => created,
      isOwnerWindowAvailable: () => true,
    });
    const run = (command: Readonly<Record<string, unknown>>) =>
      host.pairedControl(decodePairedBrowserNativeCommand({ contextId, owner, ...command }));
    try {
      await host.createContext({
        contextId,
        owner,
        policy: {
          profileMode: "isolated",
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 60_000,
        },
      });
      host.attach(
        contextId,
        owner,
        {
          contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
          isDestroyed: () => false,
          isVisible: () => true,
          webContents: { send: vi.fn() },
        },
        { x: 0, y: 0, width: 9600, height: 6400 },
      );
      const inspect = await run({ operation: "inspect" });
      if (inspect.status !== "target") throw new Error("Expected native target");
      expect(await run({ operation: "claim", leaseId, target: inspect.target })).toEqual({
        status: "claimed",
      });
      const frame = await run({ operation: "frame", leaseId });
      if (frame.status !== "frame") throw new Error("Expected frame");
      expect(frame.frame.viewport.width).toBeLessThanOrEqual(7680);
      expect(frame.frame.viewport.height).toBeLessThanOrEqual(4320);
      expect(resize).toHaveBeenCalledWith({ width: 6480 });

      expect(
        await run({
          operation: "input",
          leaseId,
          events: [{ kind: "tap", frameId: frame.frame.frameId, x: 0.75, y: 0.75 }],
        }),
      ).toEqual({ status: "input", effect: "completed" });

      const touchStart = vi
        .mocked(created.webContents.debugger.sendCommand)
        .mock.calls.find(
          ([method, params]) =>
            method === "Input.dispatchTouchEvent" &&
            (params as { readonly type?: string })?.type === "touchStart",
        );
      expect(touchStart?.[1]).toMatchObject({
        type: "touchStart",
        touchPoints: [{ x: 7200, y: 4800 }],
      });
    } finally {
      await host.closeAll();
    }
  });
  it.each([
    ["https://example.com"],
    ["https://identity.example:8443"],
    ["https://example.com", "https://identity.example"],
  ])(
    "refuses native custody unless both exact page and submission origins are saved (%j)",
    async (...origins) => {
      const created = view();
      vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld).mockImplementation(
        async (_world, scripts) =>
          scripts[0]?.code.includes('"operation":"validate"')
            ? { status: "valid" }
            : {
                status: "prepared",
                usernameLabel: "Email",
                passwordLabel: "Password",
                submissionOrigin: "https://identity.example:8443",
              },
      );
      const host = createBrowserSurfaceHost({ createView: () => created });
      const owner = { windowId: "window-a", threadId };
      try {
        await host.createContext({
          contextId,
          owner,
          policy: {
            profileMode: "isolated",
            allowedOrigins: ["https://example.com"],
            credentialFieldProtection: true,
            maxConcurrentTabs: 1,
            sessionTimeoutMs: 300_000,
          },
        });
        const plan = await host.prepareCredentialFill(contextId, owner, "https://example.com");
        if (plan.status !== "prepared") throw new Error("Expected plan");
        expect(await host.reserveCredentialFill(contextId, owner, plan.planId, origins)).toEqual({
          status: "refused",
        });
        await expect(host.peek(contextId)).resolves.toMatchObject({ url: "https://example.com/" });
      } finally {
        await host.closeAll();
      }
    },
  );

  describe("a page's favicon", () => {
    const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    async function withIcon(icon: string) {
      const created = view();
      const fetch = vi.fn(async () => ({
        ok: true,
        headers: { get: (): string => "image/png" },
        body: {
          getReader: () => {
            let sent = false;
            return {
              read: async () =>
                sent ? { done: true } : ((sent = true), { done: false, value: PNG }),
              cancel: async () => undefined,
            };
          },
        },
      }));
      (created.webContents.session as { fetch?: unknown }).fetch = fetch;
      const host = createBrowserSurfaceHost({ createView: () => created });
      await host.createContext({
        contextId,
        owner: { windowId: "window-a", threadId },
        policy: {
          profileMode: "isolated",
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 300_000,
        },
      });
      for (const [name, listener] of vi.mocked(created.webContents.on).mock.calls)
        if (name === "page-favicon-updated") listener({}, [icon]);
      await vi.waitFor(() => expect(fetch.mock.calls.length).toBeLessThanOrEqual(1));
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { created, fetch, host };
    }

    it("shows the declared icon of an admitted site in the preview read, fetched once", async () => {
      const { fetch, host } = await withIcon("https://example.com/favicon.png");
      try {
        expect(fetch).toHaveBeenCalledTimes(1);
        const peeked = await host.peek(contextId);
        expect(peeked.faviconDataUrl).toBe(
          `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`,
        );
      } finally {
        await host.closeAll();
      }
    });

    it("starts one fetch when a page rewrites its icon's address in a loop", async () => {
      const { created, fetch, host } = await withIcon("https://example.com/favicon.png?n=0");
      try {
        for (let n = 1; n <= 5; n += 1) {
          for (const [name, listener] of vi.mocked(created.webContents.on).mock.calls)
            if (name === "page-favicon-updated")
              listener({}, [`https://example.com/favicon.png?n=${String(n)}`]);
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(fetch).toHaveBeenCalledTimes(1);
      } finally {
        await host.closeAll();
      }
    });

    it("does not fetch an icon from a site the context does not admit", async () => {
      const { fetch, host } = await withIcon("https://tracker.example.net/favicon.png");
      try {
        expect(fetch).not.toHaveBeenCalled();
        expect((await host.peek(contextId)).faviconDataUrl).toBeUndefined();
      } finally {
        await host.closeAll();
      }
    });
  });

  describe("a window's own tab icons", () => {
    const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const ICON = `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`;
    const owner = { windowId: "window-a", threadId };

    function fire(created: BrowserSurfaceViewPort, event: string, icons: string[] = []): void {
      for (const [name, listener] of vi.mocked(created.webContents.on).mock.calls)
        if (name === event) listener({}, icons);
    }

    async function withTabs(count: number) {
      const created: BrowserSurfaceViewPort[] = [];
      const fetch = vi.fn(async () => ({
        ok: true,
        headers: { get: (): string => "image/png" },
        body: {
          getReader: () => {
            let sent = false;
            return {
              read: async () =>
                sent ? { done: true } : ((sent = true), { done: false, value: PNG }),
              cancel: async () => undefined,
            };
          },
        },
      }));
      const host = createBrowserSurfaceHost({
        createView: () => {
          const native = view();
          (native.webContents.session as { fetch?: unknown }).fetch = fetch;
          created.push(native);
          return native;
        },
      });
      await host.createContext({
        contextId,
        owner,
        policy: {
          profileMode: "isolated",
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: Math.max(count, 1),
          sessionTimeoutMs: 300_000,
        },
      });
      for (let index = 1; index < count; index += 1) {
        await host.tabCommand(contextId, owner, { kind: "open" });
      }
      return { created, fetch, host };
    }

    it("reads every tab's icon, including a tab the person has never selected", async () => {
      const { created, host } = await withTabs(2);
      try {
        const first = host.tabIcons(contextId, owner, [])[0]?.tabId;
        fire(created[0]!, "page-favicon-updated", ["https://example.com/one.png"]);
        fire(created[1]!, "page-favicon-updated", ["https://example.com/two.png"]);
        await new Promise((resolve) => setTimeout(resolve, 20));
        const rows = host.tabIcons(contextId, owner, []);
        expect(rows).toHaveLength(2);
        expect(rows.every((row) => row.dataUrl === ICON)).toBe(true);
        expect(rows.filter((row) => row.active)).toHaveLength(1);
        // The icon of the tab that is not in front still answers, without the
        // person selecting it or any peek naming it.
        expect(rows.some((row) => !row.active && row.dataUrl === ICON && row.tabId === first)).toBe(
          true,
        );
      } finally {
        await host.closeAll();
      }
    });

    it("returns no image for an icon the window already holds and the new image after it changes", async () => {
      const { created, host } = await withTabs(1);
      try {
        fire(created[0]!, "page-favicon-updated", ["https://example.com/first.png"]);
        await new Promise((resolve) => setTimeout(resolve, 20));
        const [row] = host.tabIcons(contextId, owner, []);
        expect(row?.dataUrl).toBe(ICON);
        const [same] = host.tabIcons(contextId, owner, [
          { tabId: row!.tabId, revision: row!.revision },
        ]);
        expect(same?.revision).toBe(row!.revision);
        expect(same?.dataUrl).toBeUndefined();
        // A declaration inside the minimum fetch interval is refused, so the
        // page's new address is declared a beat later than the first fetch.
        await new Promise((resolve) => setTimeout(resolve, 1_100));
        fire(created[0]!, "page-favicon-updated", ["https://example.com/second.png"]);
        await new Promise((resolve) => setTimeout(resolve, 20));
        const [changed] = host.tabIcons(contextId, owner, [
          { tabId: row!.tabId, revision: row!.revision },
        ]);
        expect(changed?.revision).not.toBe(row!.revision);
        expect(changed?.dataUrl).toBe(ICON);
      } finally {
        await host.closeAll();
      }
    });

    it("clears a tab's icon on top-level navigation instead of lending it to the next page", async () => {
      const { created, host } = await withTabs(1);
      try {
        fire(created[0]!, "page-favicon-updated", ["https://example.com/favicon.png"]);
        await new Promise((resolve) => setTimeout(resolve, 20));
        const [row] = host.tabIcons(contextId, owner, []);
        fire(created[0]!, "did-navigate");
        const [moved] = host.tabIcons(contextId, owner, [
          { tabId: row!.tabId, revision: row!.revision },
        ]);
        expect(moved?.revision).not.toBe(row!.revision);
        expect(moved?.dataUrl).toBeUndefined();
      } finally {
        await host.closeAll();
      }
    });

    it("withholds an unaccepted image's bytes but still answers the tab once", async () => {
      const { created, fetch, host } = await withTabs(1);
      try {
        const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
        fetch.mockResolvedValue({
          ok: true,
          headers: { get: () => "image/svg+xml" },
          body: {
            getReader: () => {
              let sent = false;
              return {
                read: async () =>
                  sent ? { done: true } : ((sent = true), { done: false, value: svg }),
                cancel: async () => undefined,
              };
            },
          },
        });
        fire(created[0]!, "page-favicon-updated", ["https://example.com/icon.svg"]);
        await new Promise((resolve) => setTimeout(resolve, 20));
        const [row] = host.tabIcons(contextId, owner, []);
        // The tab is real and its revision answers; the SVG markup itself
        // never transports to a person-facing strip.
        expect(row?.dataUrl).toBeUndefined();
        expect(row?.revision).toBeGreaterThan(0);
        // Acknowledging that revision is final: the same rejected image is
        // not offered again on the next poll.
        const [again] = host.tabIcons(contextId, owner, [
          { tabId: row!.tabId, revision: row!.revision },
        ]);
        expect(again?.revision).toBe(row!.revision);
        expect(again?.dataUrl).toBeUndefined();
      } finally {
        await host.closeAll();
      }
    });

    it("refuses a window or thread that does not own the context", async () => {
      const { host } = await withTabs(1);
      try {
        expect(() => host.tabIcons(contextId, { windowId: "window-b", threadId }, [])).toThrow();
        expect(() =>
          host.tabIcons(contextId, { windowId: "window-a", threadId: "other-thread" }, []),
        ).toThrow();
      } finally {
        await host.closeAll();
      }
    });

    it("refuses a hibernated context a window does not own without reopening its pages", async () => {
      const views: BrowserSurfaceViewPort[] = [];
      const host = createBrowserSurfaceHost({
        hibernation: { idleMs: 0 },
        createView: () => {
          const native = view();
          views.push(native);
          return native;
        },
      });
      const policy = decodeBrowserContextPolicy({
        profileMode: "isolated",
        profile: { kind: "personal" },
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 60_000,
      });
      const ready = await host.persistentOwner.configure(true);
      if (ready.status !== "ready") throw new Error("owner missing");
      const executionId = decodeBrowserContextId("60000000-0000-4000-8000-000000000004");
      const binding = decodePersistentBrowserLeaseBinding({
        ownerId: ready.ownerId,
        grantId: contextId,
        executionId,
        threadId,
        mode: "work",
        projectId: contextId,
        providerId: "provider",
        modelId: "model",
        authorityRevision: "revision",
        profile: { kind: "personal" },
        origins: policy.allowedOrigins,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
      const created = await host.persistentOwner.createContext(
        executionId,
        policy,
        new AbortController().signal,
        binding,
      );
      if (created.status !== "created") throw new Error("context not created");
      try {
        await host.persistentOwner.sweep();
        expect(views).toHaveLength(1);
        // A context nobody's window owns answers nobody's icon read, and the
        // refusal is a lookup, not a wake: no page was reopened to refuse.
        expect(() => host.tabIcons(executionId, { windowId: "window-a", threadId }, [])).toThrow();
        // The execution owner itself cannot read the images either: an icon is
        // a person-facing detail, never a hint the agent may hold.
        expect(() =>
          host.tabIcons(
            executionId,
            {
              kind: "execution",
              leaseId: created.leaseId,
              ownerId: created.ownerId,
              threadId,
            },
            [],
          ),
        ).toThrow();
        expect(views).toHaveLength(1);
      } finally {
        await host.closeAll();
      }
    });
  });

  it("opens inside the native selection-start rectangle without moving a selected range", async () => {
    const f = await keyboardMenuSurface(0, 20);
    try {
      const menuId = await f.press();
      await f.release();
      expect(await f.send({ kind: "edit-menu-keyboard", menuId })).toEqual({ status: "accepted" });
      expect(f.nativeInput.mock.calls.map(([event]) => event)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: "mouseDown", button: "right", x: 21, y: 42 }),
          expect.objectContaining({ type: "mouseUp", button: "right", x: 21, y: 42 }),
        ]),
      );
    } finally {
      await f.host.closeContext(contextId);
    }
  });

  it("requires a released exact menu intent before one native caret click", async () => {
    const f = await keyboardMenuSurface();
    try {
      const first = await f.press();
      expect(await f.send({ kind: "edit-menu-keyboard", menuId: first })).toEqual({
        status: "refused",
      });
      await f.release();
      expect(f.nativeInput.mock.calls.map(([input]) => input.type)).toEqual(["keyDown", "keyUp"]);
      const next = await f.press();
      await f.release();
      expect(await f.send({ kind: "edit-menu-keyboard", menuId: first })).toEqual({
        status: "refused",
      });
      expect(await f.send({ kind: "edit-menu-keyboard", menuId: next })).toEqual({
        status: "accepted",
      });
      expect(await f.send({ kind: "edit-menu-keyboard", menuId: next })).toEqual({
        status: "refused",
      });
      expect(
        f.nativeInput.mock.calls
          .filter(([input]) => input.type.startsWith("mouse"))
          .map(([input]) => input.type),
      ).toEqual(["mouseDown", "mouseUp"]);
      expect((await f.send({ kind: "edit-menu" })).status).toBe("edit-menu");
    } finally {
      await f.host.closeContext(contextId);
    }
  });

  it("retires an awaited old activation without clearing a queued successor", async () => {
    const f = await keyboardMenuSurface();
    let resume = () => {};
    try {
      const old = await f.press();
      await f.release();
      const caret = f.deferCaret();
      resume = caret.resume;
      const activating = f.send({ kind: "edit-menu-keyboard", menuId: old });
      await caret.started;
      expect(await f.send({ kind: "edit-menu-dismiss", menuId: old })).toEqual({
        status: "accepted",
      });
      const successor = f.press();
      resume();
      expect(await activating).toEqual({ status: "refused" });
      const next = await successor;
      await f.release();
      expect(await f.send({ kind: "edit-menu-keyboard", menuId: old })).toEqual({
        status: "refused",
      });
      expect(await f.send({ kind: "edit-menu-keyboard", menuId: next })).toEqual({
        status: "accepted",
      });
      expect(
        f.nativeInput.mock.calls
          .filter(([input]) => input.type.startsWith("mouse"))
          .map(([input]) => input.type),
      ).toEqual(["mouseDown", "mouseUp"]);
    } finally {
      resume();
      await f.host.closeContext(contextId);
    }
  });

  it.each(["hide", "expiry", "revoke"])(
    "refuses caret dispatch after %s during the native caret await",
    async (retirement) => {
      const f = await keyboardMenuSurface();
      let resume = () => {};
      try {
        const id = await f.press();
        await f.release();
        const caret = f.deferCaret();
        resume = caret.resume;
        const pending = f.send({ kind: "edit-menu-keyboard", menuId: id });
        await caret.started;
        if (retirement === "hide")
          await f.send({ kind: "layout", layout: { width: 800, height: 600, visible: false } });
        else if (retirement === "expiry") f.expire();
        else await f.host.closeContext(contextId);
        resume();
        expect(await pending).toEqual({ status: "refused" });
        expect(f.nativeInput.mock.calls.some(([input]) => input.type.startsWith("mouse"))).toBe(
          false,
        );
      } finally {
        resume();
        await f.host.closeContext(contextId);
      }
    },
  );

  it("releases an expired ready reservation when commit can no longer find an eligible plan", async () => {
    vi.useFakeTimers();
    const created = view();
    vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld).mockImplementation(
      async (_world, scripts) =>
        scripts[0]?.code.includes('"operation":"validate"')
          ? { status: "valid" }
          : {
              status: "prepared",
              usernameLabel: "Email",
              passwordLabel: "Password",
              submissionOrigin: "https://example.com",
            },
    );
    const host = createBrowserSurfaceHost({ createView: () => created });
    const owner = { windowId: "window-a", threadId };
    try {
      await host.createContext({
        contextId,
        owner,
        policy: {
          profileMode: "isolated",
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 300_000,
        },
      });
      const plan = await host.prepareCredentialFill(contextId, owner, "https://example.com");
      if (plan.status !== "prepared") throw new Error("Expected plan");
      await host.reserveCredentialFill(contextId, owner, plan.planId, [
        "https://example.com",
        "https://identity.example",
        "https://identity.example:8443",
      ]);
      await vi.advanceTimersByTimeAsync(180_001);
      await expect(host.peek(contextId)).rejects.toThrow(/credential fill holds observations/);
      expect(
        await host.commitCredentialFill(contextId, owner, plan.planId, {
          username: "never",
          password: "never",
        }),
      ).toEqual({ status: "cancelled", effect: "none" });
      await expect(host.peek(contextId)).resolves.toMatchObject({ url: "https://example.com/" });
    } finally {
      await host.closeAll();
      vi.useRealTimers();
    }
  });

  it("keeps native observation exclusion after a late reservation's plan expires until custody cleanup", async () => {
    vi.useFakeTimers();
    const created = view();
    vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld).mockImplementation(
      async (_world, scripts) =>
        scripts[0]?.code.includes('"operation":"validate"')
          ? { status: "valid" }
          : {
              status: "prepared",
              usernameLabel: "Email",
              passwordLabel: "Password",
              submissionOrigin: "https://example.com",
            },
    );
    const host = createBrowserSurfaceHost({ createView: () => created });
    const owner = { windowId: "window-a", threadId };
    try {
      await host.createContext({
        contextId,
        owner,
        policy: {
          profileMode: "isolated",
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 300_000,
        },
      });
      const plan = await host.prepareCredentialFill(contextId, owner, "https://example.com");
      if (plan.status !== "prepared") throw new Error("Expected plan");
      await vi.advanceTimersByTimeAsync(179_900);
      await host.reserveCredentialFill(contextId, owner, plan.planId, [
        "https://example.com",
        "https://identity.example",
        "https://identity.example:8443",
      ]);
      await vi.advanceTimersByTimeAsync(101);
      expect(await host.validateCredentialFill(contextId, owner, plan.planId)).toBe(false);
      await expect(host.peek(contextId)).rejects.toThrow(/credential fill holds observations/);
      host.cancelCredentialFill(contextId, owner, plan.planId);
      await expect(host.peek(contextId)).resolves.toMatchObject({ url: "https://example.com/" });
    } finally {
      await host.closeAll();
      vi.useRealTimers();
    }
  });
  it("refuses submission when the grant deadline passes during final native field validation", async () => {
    vi.useFakeTimers();
    const created = view();
    let defer = false;
    let finish: ((value: object) => void) | undefined;
    let submitted = false;
    vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld).mockImplementation(
      async (_world, scripts) => {
        const code = scripts[0]?.code ?? "";
        if (code.includes('"operation":"validate"'))
          return defer
            ? new Promise((resolve) => {
                finish = resolve;
              })
            : { status: "valid" };
        if (code.includes('"operation":"submit"')) {
          submitted = true;
          return { status: "submitted" };
        }
        return code.includes('"operation":"fill"')
          ? { status: "filled" }
          : {
              status: "prepared",
              usernameLabel: "Email",
              passwordLabel: "Password",
              submissionOrigin: "https://identity.example",
            };
      },
    );
    const host = createBrowserSurfaceHost({ createView: () => created });
    const owner = { windowId: "window-a", threadId };
    try {
      await host.createContext({
        contextId,
        owner,
        policy: {
          profileMode: "isolated",
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 300_000,
        },
      });
      const plan = await host.prepareCredentialFill(contextId, owner, "https://example.com");
      if (plan.status !== "prepared") throw new Error("Expected plan");
      await host.reserveCredentialFill(contextId, owner, plan.planId, [
        "https://example.com",
        "https://identity.example",
        "https://identity.example:8443",
      ]);
      await host.commitCredentialFill(contextId, owner, plan.planId, {
        username: "fixture",
        password: "fixture-private",
      });
      const expiresAt = new Date(Date.now() + 100).toISOString();
      defer = true;
      const pending = host.submitCredentialFill(contextId, owner, plan.planId, expiresAt);
      await vi.advanceTimersByTimeAsync(101);
      finish?.({ status: "valid" });
      expect(await pending).toEqual({ status: "cancelled", effect: "none" });
      expect(submitted).toBe(false);
      const guard = vi
        .mocked(created.webContents.on)
        .mock.calls.find(([event]) => event === "will-navigate")?.[1];
      const refused = vi.fn();
      guard?.({
        preventDefault: refused,
        isMainFrame: true,
        url: "https://identity.example/authorize",
      });
      expect(refused).toHaveBeenCalledOnce();
    } finally {
      await host.closeAll();
      vi.useRealTimers();
    }
  });

  it.each([false, true])(
    "cancels an unstarted submit and reports possible effect after submit start (%s)",
    async (started) => {
      const created = view();
      let hold = false;
      let finish: ((value: object) => void) | undefined;
      let submissions = 0;
      vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld).mockImplementation(
        async (_world, scripts) => {
          const code = scripts[0]?.code ?? "";
          if (code.includes('"operation":"validate"')) {
            if (hold && !started)
              return new Promise((resolve) => {
                finish = resolve;
              });
            return { status: "valid" };
          }
          if (code.includes('"operation":"submit"')) {
            submissions += 1;
            if (hold && started)
              return new Promise((resolve) => {
                finish = resolve;
              });
            return { status: "submitted" };
          }
          return code.includes('"operation":"fill"')
            ? { status: "filled" }
            : {
                status: "prepared",
                usernameLabel: "Email",
                passwordLabel: "Password",
                submissionOrigin: "https://identity.example",
              };
        },
      );
      const host = createBrowserSurfaceHost({ createView: () => created });
      const owner = { windowId: "window-a", threadId };
      try {
        await host.createContext({
          contextId,
          owner,
          policy: {
            profileMode: "isolated",
            allowedOrigins: ["https://example.com"],
            credentialFieldProtection: true,
            maxConcurrentTabs: 1,
            sessionTimeoutMs: 300_000,
          },
        });
        const plan = await host.prepareCredentialFill(contextId, owner, "https://example.com");
        if (plan.status !== "prepared") throw new Error("Expected form");
        await host.reserveCredentialFill(contextId, owner, plan.planId, [
          "https://example.com",
          "https://identity.example",
          "https://identity.example:8443",
        ]);
        await host.commitCredentialFill(contextId, owner, plan.planId, {
          username: "fixture",
          password: "fixture-private",
        });
        hold = true;
        const pending = host.submitCredentialFill(
          contextId,
          owner,
          plan.planId,
          new Date(Date.now() + 180_000).toISOString(),
        );
        await vi.waitFor(() => expect(finish).toBeDefined());
        expect(host.cancelCredentialFill(contextId, owner, plan.planId)).toEqual({
          status: "cancelled",
          effect: started ? "possible" : "none",
        });
        finish?.(started ? { status: "submitted" } : { status: "valid" });
        expect(await pending).toEqual(
          started
            ? { status: "authentication-required", effect: "completed" }
            : { status: "cancelled", effect: "none" },
        );
        expect(submissions).toBe(started ? 1 : 0);
      } finally {
        await host.closeAll();
      }
    },
  );

  it("admits only the reviewed SSO submission and return origins after explicit submit without creating another profile", async () => {
    const created = view();
    vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld).mockImplementation(
      async (_world, scripts) => {
        const code = scripts[0]?.code ?? "";
        return code.includes('"operation":"validate"')
          ? { status: "valid" }
          : code.includes('"operation":"fill"')
            ? { status: "filled" }
            : code.includes('"operation":"submit"')
              ? { status: "submitted" }
              : {
                  status: "prepared",
                  usernameLabel: "Email",
                  passwordLabel: "Password",
                  submissionOrigin: "https://identity.example:8443",
                };
      },
    );
    const createView = vi.fn(() => created);
    const host = createBrowserSurfaceHost({ createView });
    const owner = { windowId: "window-a", threadId };
    try {
      await host.createContext({
        contextId,
        owner,
        policy: {
          profileMode: "isolated",
          profile: { kind: "private" },
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 300_000,
        },
      });
      const navigate = vi
        .mocked(created.webContents.on)
        .mock.calls.find(([event]) => event === "will-navigate")?.[1];
      if (navigate === undefined) throw new Error("Expected native navigation guard");
      const before = vi.fn();
      navigate({ preventDefault: before }, "https://identity.example:8443/authorize");
      expect(before).toHaveBeenCalledOnce();
      let plan = await host.prepareCredentialFill(contextId, owner, "https://example.com");
      if (plan.status !== "prepared") throw new Error("Expected plan");
      await host.reserveCredentialFill(contextId, owner, plan.planId, [
        "https://example.com",
        "https://identity.example",
        "https://identity.example:8443",
      ]);
      await host.commitCredentialFill(contextId, owner, plan.planId, {
        username: "fixture",
        password: "fixture-private",
      });
      const notYet = vi.fn();
      navigate({ preventDefault: notYet }, "https://identity.example:8443/authorize");
      expect(notYet).toHaveBeenCalledOnce();
      vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld)
        .mockResolvedValueOnce({ status: "valid" })
        .mockResolvedValueOnce({ status: "refused" });
      expect(
        await host.submitCredentialFill(
          contextId,
          owner,
          plan.planId,
          new Date(Date.now() + 180_000).toISOString(),
        ),
      ).toEqual({ status: "cancelled", effect: "none" });
      const staleAdmission = vi.fn();
      navigate({ preventDefault: staleAdmission }, "https://identity.example:8443/authorize");
      expect(staleAdmission).toHaveBeenCalledOnce();
      plan = await host.prepareCredentialFill(contextId, owner, "https://example.com");
      if (plan.status !== "prepared") throw new Error("Expected fresh form");
      await host.reserveCredentialFill(contextId, owner, plan.planId, [
        "https://example.com",
        "https://identity.example",
        "https://identity.example:8443",
      ]);
      await host.commitCredentialFill(contextId, owner, plan.planId, {
        username: "fixture",
        password: "fixture-private",
      });
      expect(
        await host.submitCredentialFill(
          contextId,
          owner,
          plan.planId,
          new Date(Date.now() + 180_000).toISOString(),
        ),
      ).toEqual({
        status: "authentication-required",
        effect: "completed",
      });
      for (const target of [
        "https://identity.example:8443/authorize",
        "https://example.com/callback",
      ]) {
        const refused = vi.fn();
        navigate({ preventDefault: refused }, target);
        expect(refused).not.toHaveBeenCalled();
      }
      for (const target of [
        "https://identity.example/authorize",
        "https://unreviewed.example/authorize",
      ]) {
        const refused = vi.fn();
        navigate({ preventDefault: refused }, target);
        expect(refused).toHaveBeenCalledOnce();
      }
      for (const eventName of ["will-frame-navigate", "will-redirect"]) {
        const guard = vi
          .mocked(created.webContents.on)
          .mock.calls.find(([name]) => name === eventName)?.[1];
        if (guard === undefined) throw new Error("Expected frame-aware guard");
        const main = vi.fn();
        guard({
          preventDefault: main,
          isMainFrame: true,
          url: "https://identity.example:8443/authorize",
        });
        expect(main).not.toHaveBeenCalled();
        const frame = vi.fn();
        guard({
          preventDefault: frame,
          isMainFrame: false,
          url: "https://identity.example:8443/authorize",
        });
        expect(frame).toHaveBeenCalledOnce();
        const unknown = vi.fn();
        guard({ preventDefault: unknown, url: "https://identity.example:8443/authorize" });
        expect(unknown).toHaveBeenCalledOnce();
      }
      expect(createView).toHaveBeenCalledOnce();
    } finally {
      await host.closeAll();
    }
  });

  it("expires abandoned form plans and releases reserved ownership after the window disappears", async () => {
    vi.useFakeTimers();
    const created = view();
    let available = true;
    vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld).mockImplementation(
      async (_world, scripts) =>
        scripts[0]?.code.includes('"operation":"validate"')
          ? { status: "valid" }
          : {
              status: "prepared",
              usernameLabel: "Email",
              passwordLabel: "Password",
              submissionOrigin: "https://example.com",
            },
    );
    const host = createBrowserSurfaceHost({
      createView: () => created,
      isOwnerWindowAvailable: () => available,
    });
    const owner = { windowId: "window-a", threadId };
    try {
      await host.createContext({
        contextId,
        owner,
        policy: {
          profileMode: "isolated",
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 300_000,
        },
      });
      for (let i = 0; i < 32; i++)
        expect(
          (await host.prepareCredentialFill(contextId, owner, "https://example.com")).status,
        ).toBe("prepared");
      expect(
        (await host.prepareCredentialFill(contextId, owner, "https://example.com")).status,
      ).toBe("refused");
      await vi.advanceTimersByTimeAsync(180_001);
      const plan = await host.prepareCredentialFill(contextId, owner, "https://example.com");
      if (plan.status !== "prepared") throw new Error("Expired plans must release capacity");
      expect(
        await host.reserveCredentialFill(contextId, owner, plan.planId, [
          "https://example.com",
          "https://identity.example",
          "https://identity.example:8443",
        ]),
      ).toEqual({
        status: "reserved",
      });
      available = false;
      host.cancelCredentialFill(contextId, owner, plan.planId);
      available = true;
      await expect(host.peek(contextId)).resolves.toMatchObject({ url: "https://example.com/" });
      expect(
        await host.commitCredentialFill(contextId, owner, plan.planId, {
          username: "never",
          password: "never",
        }),
      ).toEqual({ status: "cancelled", effect: "none" });
    } finally {
      await host.closeAll();
      vi.useRealTimers();
    }
  });

  it("withholds a capture already awaited when credential custody starts", async () => {
    const created = view();
    let releaseCapture:
      | ((value: Awaited<ReturnType<typeof created.webContents.capturePage>>) => void)
      | undefined;
    const image = { isEmpty: () => false, toJPEG: () => Uint8Array.from([1, 2, 3]) };
    vi.mocked(created.webContents.capturePage).mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseCapture = resolve;
        }),
    );
    vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld).mockImplementation(
      async (_world, scripts) =>
        scripts[0]?.code.includes('"operation":"validate"')
          ? { status: "valid" }
          : {
              status: "prepared",
              usernameLabel: "Email",
              passwordLabel: "Password",
              submissionOrigin: "https://example.com",
            },
    );
    const host = createBrowserSurfaceHost({ createView: () => created });
    const owner = { windowId: "window-a", threadId };
    await host.createContext({
      contextId,
      owner,
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });
    const plan = await host.prepareCredentialFill(contextId, owner, "https://example.com");
    expect(plan.status).toBe("prepared");
    if (plan.status !== "prepared") throw new Error("Expected prepared fixture");
    const capture = host.peek(contextId);
    await vi.waitFor(() => expect(releaseCapture).toBeDefined());
    expect(
      await host.reserveCredentialFill(contextId, owner, plan.planId, [
        "https://example.com",
        "https://identity.example",
        "https://identity.example:8443",
      ]),
    ).toEqual({
      status: "reserved",
    });
    await expect(host.peek(contextId)).rejects.toThrow(/credential fill holds observations/);
    await expect(host.act(contextId, { kind: "snapshot" })).rejects.toThrow(
      /credential fill holds observations/,
    );
    host.cancelCredentialFill(contextId, owner, plan.planId);
    releaseCapture?.(image);
    await expect(capture).rejects.toThrow(/credential fill holds observations/);

    vi.mocked(created.webContents.capturePage).mockResolvedValue(image);
    await expect(host.peek(contextId)).resolves.toMatchObject({ url: "https://example.com/" });
  });

  it.each([false, true])(
    "closes an already destroyed view with its cached contents and preferred close %s",
    async (preferred) => {
      const base = view();
      const contents = base.webContents;
      let destroyed = false;
      vi.mocked(contents.isDestroyed).mockImplementation(() => destroyed);
      const close = vi.fn();
      const created: BrowserSurfaceViewPort = { ...base, ...(preferred ? { close } : {}) };
      Object.defineProperty(created, "webContents", {
        get() {
          if (destroyed) throw new Error("Destroyed view wrapper");
          return contents;
        },
      });
      const host = createBrowserSurfaceHost({ createView: () => created });
      const gone = vi.fn();
      host.onContextGone(gone);
      await host.createContext({
        contextId,
        owner: { windowId: "window-a", threadId },
        policy: {
          profileMode: "isolated",
          profile: { kind: "personal" },
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 300000,
        },
      });
      const listener = vi
        .mocked(contents.on)
        .mock.calls.find(([event]) => event === "destroyed")?.[1];
      if (listener === undefined) throw new Error("Missing native retirement listener");
      destroyed = true;
      expect(() => listener()).not.toThrow();
      expect(gone).toHaveBeenCalledExactlyOnceWith(contextId);
      if (preferred) expect(close).toHaveBeenCalledOnce();
      else expect(contents.close).not.toHaveBeenCalled();
    },
  );

  it("keeps a successor page menu through stale detach and revokes it with its source", async () => {
    const base = view();
    const selectAll = vi.fn();
    const target = {
      id: "60000000-0000-4000-8000-000000000029",
      kind: "text",
      selectionStart: 0,
      selectionEnd: 0,
    };
    vi.mocked(base.webContents.executeJavaScriptInIsolatedWorld).mockResolvedValue(target);
    let receive:
      | ((image: { getSize(): { width: number; height: number }; toJPEG(): Uint8Array }) => void)
      | undefined;
    const emit = (event: string, ...args: readonly unknown[]) => {
      for (const [name, listener] of vi.mocked(base.webContents.on).mock.calls)
        if (event === name) listener(...args);
    };
    const host = createBrowserSurfaceHost({
      isEmbeddedOwner: () => true,
      isOwnerWindowAvailable: () => true,
      createView: () => ({
        ...base,
        webContents: { ...base.webContents, selectAll },
        human: {
          input: (input) => {
            if (input.type === "mouseUp" && input.button === "right")
              emit(
                "context-menu",
                {},
                {
                  frame: base.webContents.mainFrame,
                  isEditable: true,
                  editFlags: { canSelectAll: true },
                },
              );
          },
          visible: vi.fn(),
          bounds: vi.fn(),
          frames: (listener) => {
            receive = listener;
            return () => {};
          },
        },
      }),
    });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        profile: { kind: "personal" },
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 2,
        sessionTimeoutMs: 300000,
      },
    });
    const send = (raw: Readonly<Record<string, unknown>>) =>
      host.humanPresentation(
        decodeHumanBrowserRequest({ contextId, threadId, ...raw }),
        "window-a",
      );
    const first = await send({ kind: "attach" });
    const second = await send({ kind: "attach" });
    if (first.status !== "attached" || second.status !== "attached")
      throw new Error("Expected attachments");
    const owned = (raw: Readonly<Record<string, unknown>>) =>
      send({ presentationId: second.presentationId, ...raw });
    await owned({ kind: "layout", layout: { width: 800, height: 600, visible: true } });
    receive?.({ getSize: () => ({ width: 800, height: 600 }), toJPEG: () => new Uint8Array([1]) });
    await owned({ kind: "frame", acknowledgement: 0 });
    for (const type of ["mouseDown", "mouseUp"])
      expect(
        await owned({
          kind: "input",
          frameSequence: 1,
          input: { type, x: 10, y: 20, button: "right", clickCount: 1 },
        }),
      ).toEqual({ status: "accepted" });
    const menu = await owned({ kind: "edit-menu" });
    expect(menu.status).toBe("edit-menu");
    if (menu.status !== "edit-menu") throw new Error("Expected page editing menu");
    expect(await send({ kind: "detach", presentationId: first.presentationId })).toEqual({
      status: "refused",
    });
    expect(await owned({ kind: "edit-menu" })).toEqual(menu);
    expect(
      await owned({ kind: "edit-menu-action", menuId: menu.menuId, action: "selectAll" }),
    ).toEqual({ status: "accepted" });
    expect(selectAll).toHaveBeenCalledOnce();
    expect(
      await owned({ kind: "edit-menu-action", menuId: menu.menuId, action: "selectAll" }),
    ).toEqual({ status: "refused" });
    for (const type of ["mouseDown", "mouseUp"])
      await owned({
        kind: "input",
        frameSequence: 1,
        input: { type, x: 10, y: 20, button: "right", clickCount: 1 },
      });
    const next = await owned({ kind: "edit-menu" });
    if (next.status !== "edit-menu") throw new Error("Expected successor menu");
    const watching = owned({ kind: "edit-menu-watch", menuId: next.menuId });
    emit("did-start-loading");
    expect(await watching).toEqual({ status: "refused" });
    await host.closeContext(contextId);
  });

  it("keeps an admitted pointer down ahead of its release while composition cleanup awaits", async () => {
    let receive:
      | ((image: {
          getSize: () => { width: number; height: number };
          toJPEG: () => Uint8Array;
        }) => void)
      | undefined;
    const editorId = "60000000-0000-4000-8000-000000000019";
    const base = view();
    const input = vi.fn();
    const target = { id: editorId, kind: "text", selectionStart: 0, selectionEnd: 0 };
    vi.mocked(base.webContents.executeJavaScriptInIsolatedWorld).mockResolvedValue(target);
    let finish: (() => void) | undefined;
    const cancellation = new Promise<void>((done) => {
      finish = done;
    });
    let cancelling = false;
    vi.mocked(base.webContents.debugger.sendCommand).mockImplementation(
      async (method, parameters) => {
        if (method === "Input.imeSetComposition" && parameters?.text === "") {
          cancelling = true;
          await cancellation;
        }
      },
    );
    const host = createBrowserSurfaceHost({
      isEmbeddedOwner: () => true,
      isOwnerWindowAvailable: () => true,
      createView: () => ({
        ...base,
        human: {
          input,
          visible: vi.fn(),
          bounds: vi.fn(),
          frames: (listener) => {
            receive = listener;
            return () => {};
          },
          caret: () => ({ x: 20, y: 30, width: 0, height: 24 }),
        },
      }),
    });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        profile: { kind: "personal" },
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 2,
        sessionTimeoutMs: 300_000,
      },
    });
    const request = (value: Readonly<Record<string, unknown>>) =>
      decodeHumanBrowserRequest({ contextId, threadId, ...value });
    const attached = await host.humanPresentation(request({ kind: "attach" }), "window-a");
    if (attached.status !== "attached") throw new Error("Attachment refused");
    const send = (value: Readonly<Record<string, unknown>>) =>
      host.humanPresentation(
        request({ presentationId: attached.presentationId, ...value }),
        "window-a",
      );
    await send({ kind: "layout", layout: { width: 800, height: 600, visible: true } });
    receive?.({ getSize: () => ({ width: 800, height: 600 }), toJPEG: () => new Uint8Array([1]) });
    await send({ kind: "frame", acknowledgement: 0 });
    const started = await send({ kind: "composition", composition: { phase: "begin", editorId } });
    if (started.status !== "composition-started") throw new Error("Composition refused");
    const down = send({
      kind: "input",
      frameSequence: 1,
      input: { type: "mouseDown", x: 10, y: 20, button: "left", clickCount: 1 },
    });
    await vi.waitFor(() => expect(cancelling).toBe(true));
    const up = send({
      kind: "input",
      frameSequence: 1,
      input: { type: "mouseUp", x: 10, y: 20, button: "left", clickCount: 1 },
    });
    receive?.({ getSize: () => ({ width: 800, height: 600 }), toJPEG: () => new Uint8Array([2]) });
    expect(await send({ kind: "frame", acknowledgement: 1 })).toMatchObject({
      status: "frame",
      sequence: 2,
    });
    expect(input).not.toHaveBeenCalled();
    finish?.();
    expect(await down).toEqual({ status: "accepted" });
    expect(await up).toEqual({ status: "accepted" });
    expect(input.mock.calls.map((call) => call[0])).toEqual([
      { type: "mouseDown", x: 10, y: 20, button: "left", clickCount: 1 },
      { type: "mouseUp", x: -1, y: -1, button: "left", clickCount: 1 },
    ]);
    expect(
      await send({
        kind: "input",
        frameSequence: 1,
        input: { type: "mouseDown", x: 10, y: 20, button: "left", clickCount: 1 },
      }),
    ).toEqual({ status: "refused" });
    host.closeContext(contextId);
  });
  it("presents a password field by identity alone and never composes into it", async () => {
    let receive:
      | ((image: {
          getSize: () => { width: number; height: number };
          toJPEG: () => Uint8Array;
        }) => void)
      | undefined;
    const editorId = "60000000-0000-4000-8000-000000000031";
    const base = view();
    vi.mocked(base.webContents.executeJavaScriptInIsolatedWorld).mockResolvedValue({
      id: editorId,
      kind: "secure",
      selectionStart: 3,
      selectionEnd: 9,
    });
    const caret = vi.fn(() => ({ x: 20, y: 30, width: 6, height: 24 }));
    const host = createBrowserSurfaceHost({
      isEmbeddedOwner: () => true,
      isOwnerWindowAvailable: () => true,
      createView: () => ({
        ...base,
        human: {
          input: vi.fn(),
          visible: vi.fn(),
          bounds: vi.fn(),
          frames: (listener) => {
            receive = listener;
            return () => {};
          },
          caret,
        },
      }),
    });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        profile: { kind: "personal" },
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 2,
        sessionTimeoutMs: 300_000,
      },
    });
    const request = (value: Readonly<Record<string, unknown>>) =>
      decodeHumanBrowserRequest({ contextId, threadId, ...value });
    const attached = await host.humanPresentation(request({ kind: "attach" }), "window-a");
    if (attached.status !== "attached") throw new Error("Attachment refused");
    const send = (value: Readonly<Record<string, unknown>>) =>
      host.humanPresentation(
        request({ presentationId: attached.presentationId, ...value }),
        "window-a",
      );
    await send({ kind: "layout", layout: { width: 800, height: 600, visible: true } });
    receive?.({ getSize: () => ({ width: 800, height: 600 }), toJPEG: () => new Uint8Array([1]) });
    await send({ kind: "frame", acknowledgement: 0 });
    const presented = await send({ kind: "editor" });
    expect(presented).toEqual({ status: "editor", editor: { id: editorId, secure: true } });
    expect(JSON.stringify(presented)).not.toMatch(/selection|caret|"x"|9/);
    expect(await send({ kind: "composition", composition: { phase: "begin", editorId } })).toEqual({
      status: "refused",
    });
    expect(base.webContents.debugger.sendCommand).not.toHaveBeenCalledWith(
      "Input.imeSetComposition",
      expect.anything(),
    );
    host.closeContext(contextId);
  });

  it("offers a page editing menu for a field in a nested frame", async () => {
    let receive:
      | ((image: {
          getSize: () => { width: number; height: number };
          toJPEG: () => Uint8Array;
        }) => void)
      | undefined;
    const base = view();
    vi.mocked(base.webContents.executeJavaScriptInIsolatedWorld).mockResolvedValue({
      id: "60000000-0000-4000-8000-000000000032",
      kind: "rich",
      collapsed: true,
      caret: { x: 40, y: 50, width: 0, height: 20 },
    });
    // The editable's own frame, not the page's main frame, reports the menu.
    const nested = {};
    const input = vi.fn((event: { readonly type: string; readonly button?: string }) => {
      if (event.type === "mouseUp" && event.button === "right")
        for (const [name, listener] of vi.mocked(base.webContents.on).mock.calls)
          if (name === "context-menu")
            listener({}, { frame: nested, isEditable: true, editFlags: { canPaste: true } });
    });
    const host = createBrowserSurfaceHost({
      isEmbeddedOwner: () => true,
      isOwnerWindowAvailable: () => true,
      createView: () => ({
        ...base,
        human: {
          input,
          visible: vi.fn(),
          bounds: vi.fn(),
          frames: (listener) => {
            receive = listener;
            return () => {};
          },
        },
      }),
    });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        profile: { kind: "personal" },
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 2,
        sessionTimeoutMs: 300_000,
      },
    });
    const request = (value: Readonly<Record<string, unknown>>) =>
      decodeHumanBrowserRequest({ contextId, threadId, ...value });
    const attached = await host.humanPresentation(request({ kind: "attach" }), "window-a");
    if (attached.status !== "attached") throw new Error("Attachment refused");
    const send = (value: Readonly<Record<string, unknown>>) =>
      host.humanPresentation(
        request({ presentationId: attached.presentationId, ...value }),
        "window-a",
      );
    await send({ kind: "layout", layout: { width: 800, height: 600, visible: true } });
    receive?.({ getSize: () => ({ width: 800, height: 600 }), toJPEG: () => new Uint8Array([1]) });
    await send({ kind: "frame", acknowledgement: 0 });
    for (const type of ["mouseDown", "mouseUp"])
      expect(
        await send({
          kind: "input",
          frameSequence: 1,
          input: { type, x: 40, y: 60, button: "right", clickCount: 1 },
        }),
      ).toEqual({ status: "accepted" });
    expect(await send({ kind: "edit-menu" })).toMatchObject({
      status: "edit-menu",
      flags: { paste: true, copy: false },
    });
    host.closeContext(contextId);
  });

  it("does not open a new tab from a local page link on a Private page", async () => {
    let receive:
      | ((image: {
          getSize: () => { width: number; height: number };
          toJPEG: () => Uint8Array;
        }) => void)
      | undefined;
    const first = view();
    const second = view();
    const ports = [first, second];
    const input = vi.fn((event: { readonly type: string; readonly button?: string }) => {
      if (event.type === "mouseUp" && event.button === "right")
        for (const [name, listener] of vi.mocked(first.webContents.on).mock.calls)
          if (name === "context-menu")
            listener(
              {},
              {
                frame: first.webContents.mainFrame,
                isEditable: false,
                linkURL: "http://192.168.1.1/",
              },
            );
    });
    const createView = vi.fn(() => {
      const port = ports.shift();
      if (port === undefined) throw new Error("The page asked for another view");
      return {
        ...port,
        human: {
          input,
          visible: vi.fn(),
          bounds: vi.fn(),
          frames: (listener: NonNullable<typeof receive>) => {
            receive = listener;
            return () => {};
          },
        },
      };
    });
    const host = createBrowserSurfaceHost({
      isEmbeddedOwner: () => true,
      isOwnerWindowAvailable: () => true,
      createView,
    });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["*"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 4,
        sessionTimeoutMs: 300_000,
      },
    });
    const request = (value: Readonly<Record<string, unknown>>) =>
      decodeHumanBrowserRequest({ contextId, threadId, ...value });
    const attached = await host.humanPresentation(request({ kind: "attach" }), "window-a");
    if (attached.status !== "attached") throw new Error("Attachment refused");
    const send = (value: Readonly<Record<string, unknown>>) =>
      host.humanPresentation(
        request({ presentationId: attached.presentationId, ...value }),
        "window-a",
      );
    await send({ kind: "layout", layout: { width: 800, height: 600, visible: true } });
    receive?.({ getSize: () => ({ width: 800, height: 600 }), toJPEG: () => new Uint8Array([1]) });
    await send({ kind: "frame", acknowledgement: 0 });
    for (const type of ["mouseDown", "mouseUp"])
      expect(
        await send({
          kind: "input",
          frameSequence: 1,
          input: { type, x: 40, y: 60, button: "right", clickCount: 1 },
        }),
      ).toEqual({ status: "accepted" });
    const menu = await send({ kind: "popup" });
    if (menu.status !== "popup" || menu.popup.kind !== "context")
      throw new Error("Expected the page's link menu");
    expect(
      await send({
        kind: "popup-answer",
        popupId: menu.popup.id,
        answer: { kind: "context", action: "open-link" },
      }),
    ).toEqual({ status: "refused" });
    expect(createView).toHaveBeenCalledOnce();
    expect((await host.act(contextId, { kind: "tab-list" })).tabs).toHaveLength(1);
    host.closeContext(contextId);
  });

  it("refuses a composition edit when an agent action takes the surface while the edit awaits its field", async () => {
    let receive:
      | ((image: {
          getSize: () => { width: number; height: number };
          toJPEG: () => Uint8Array;
        }) => void)
      | undefined;
    const editorId = "60000000-0000-4000-8000-000000000029";
    const base = view();
    const target = { id: editorId, kind: "text", selectionStart: 0, selectionEnd: 0 };
    vi.mocked(base.webContents.executeJavaScriptInIsolatedWorld).mockResolvedValue(target);
    const host = createBrowserSurfaceHost({
      isEmbeddedOwner: () => true,
      isOwnerWindowAvailable: () => true,
      createView: () => ({
        ...base,
        human: {
          input: vi.fn(),
          visible: vi.fn(),
          bounds: vi.fn(),
          frames: (listener) => {
            receive = listener;
            return () => {};
          },
          caret: () => ({ x: 20, y: 30, width: 0, height: 24 }),
        },
      }),
    });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        profile: { kind: "personal" },
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 2,
        sessionTimeoutMs: 300_000,
      },
    });
    const request = (value: Readonly<Record<string, unknown>>) =>
      decodeHumanBrowserRequest({ contextId, threadId, ...value });
    const attached = await host.humanPresentation(request({ kind: "attach" }), "window-a");
    if (attached.status !== "attached") throw new Error("Attachment refused");
    const send = (value: Readonly<Record<string, unknown>>) =>
      host.humanPresentation(
        request({ presentationId: attached.presentationId, ...value }),
        "window-a",
      );
    await send({ kind: "layout", layout: { width: 800, height: 600, visible: true } });
    receive?.({ getSize: () => ({ width: 800, height: 600 }), toJPEG: () => new Uint8Array([1]) });
    await send({ kind: "frame", acknowledgement: 0 });
    const started = await send({ kind: "composition", composition: { phase: "begin", editorId } });
    if (started.status !== "composition-started") throw new Error("Composition refused");

    let fieldFound = () => {};
    let agentRead = () => {};
    vi.mocked(base.webContents.executeJavaScriptInIsolatedWorld)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            fieldFound = () => resolve(target);
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            agentRead = () => resolve(undefined);
          }),
      );
    const calls = vi.mocked(base.webContents.executeJavaScriptInIsolatedWorld).mock.calls.length;
    const update = send({
      kind: "composition",
      composition: {
        phase: "update",
        compositionId: started.compositionId,
        text: "é",
        selectionStart: 1,
        selectionEnd: 1,
      },
    });
    await vi.waitFor(() =>
      expect(vi.mocked(base.webContents.executeJavaScriptInIsolatedWorld).mock.calls.length).toBe(
        calls + 1,
      ),
    );
    const agentAction = host.act(contextId, { kind: "snapshot" });
    await vi.waitFor(() =>
      expect(vi.mocked(base.webContents.executeJavaScriptInIsolatedWorld).mock.calls.length).toBe(
        calls + 2,
      ),
    );
    fieldFound();
    expect(await update).toEqual({ status: "refused" });
    expect(base.webContents.debugger.sendCommand).not.toHaveBeenCalledWith(
      "Input.imeSetComposition",
      expect.objectContaining({ text: "é" }),
    );
    agentRead();
    await agentAction.catch(() => undefined);
    host.closeContext(contextId);
  });

  it("hides expired embedded profiles and isolates listeners while closing owned views", async () => {
    let available = true;
    const base = view();
    const created = { ...base, webContents: { ...base.webContents, id: 701 } };
    const input = vi.fn();
    const visible = vi.fn();
    const close = vi.fn();
    const source = { input, visible, bounds: vi.fn(), frames: () => () => {} };
    const host = createBrowserSurfaceHost({
      createView: () => ({ ...created, human: source, close }),
      isOwnerWindowAvailable: () => available,
      isEmbeddedOwner: () => available,
    });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        profile: { kind: "personal" },
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 2,
        sessionTimeoutMs: 300_000,
      },
    });
    const request = (value: Readonly<Record<string, unknown>>) =>
      decodeHumanBrowserRequest({ contextId, threadId, ...value });
    const attached = await host.humanPresentation(request({ kind: "attach" }), "window-a");
    if (attached.status !== "attached") throw new Error("Attachment refused");
    await host.humanPresentation(
      request({
        kind: "layout",
        presentationId: attached.presentationId,
        layout: { width: 800, height: 600, visible: true },
      }),
      "window-a",
    );
    expect(host.profileTabs({ kind: "personal" }, "window-a")).toHaveLength(1);
    const aborted = new AbortController();
    aborted.abort();
    expect(
      await host.humanPresentation(
        request({ kind: "command", presentationId: attached.presentationId, command: "reload" }),
        "window-a",
        aborted.signal,
      ),
    ).toEqual({ status: "refused" });
    expect(created.webContents.reload).not.toHaveBeenCalled();
    available = false;
    expect(host.profileTabs({ kind: "personal" }, "window-a")).toMatchObject([{ active: false }]);
    expect(
      await host.openProfileTab({ kind: "personal" }, "window-a", "https://example.com/"),
    ).toEqual({ status: "no-page" });
    expect(
      await host.humanPresentation(
        request({ kind: "frame", presentationId: attached.presentationId, acknowledgement: 0 }),
        "window-a",
      ),
    ).toEqual({ status: "refused" });
    const sibling = vi.fn();
    host.onContextGone(() => {
      throw new Error("observer failed");
    });
    host.onContextGone(sibling);
    expect(host.hasOwnerContexts("window-a")).toBe(true);
    expect(host.hasOwnerContexts("window-b")).toBe(false);
    await host.closeOwnerContexts("window-a");
    expect(host.hasOwnerContexts("window-a")).toBe(false);
    expect(visible).toHaveBeenLastCalledWith(false);
    expect(close).toHaveBeenCalledOnce();
    expect(sibling).toHaveBeenCalledWith(contextId);
  });

  it("sends a download to the person's Downloads folder once they drive the pane, and refuses one a page starts on its own", async () => {
    const created = { ...view() };
    const contents = { ...created.webContents, id: 7 };
    const host = createBrowserSurfaceHost({
      createView: () => ({ ...created, webContents: contents }),
      personDownloadsFolder: "/people/sam/Downloads",
    });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });
    const willDownload = vi
      .mocked(contents.session.on)
      .mock.calls.find(([event]) => event === "will-download")?.[1];
    const item = () => ({
      getFilename: () => "octant-test-report-that-does-not-exist.pdf",
      getTotalBytes: () => 0,
      getReceivedBytes: () => 0,
      setSavePath: vi.fn(),
      cancel: vi.fn(),
      on: vi.fn(),
    });

    const unprompted = item();
    const refuse = vi.fn();
    willDownload?.({ preventDefault: refuse }, unprompted, contents);
    expect(refuse).toHaveBeenCalledOnce();
    expect(unprompted.setSavePath).not.toHaveBeenCalled();

    const personInput = vi
      .mocked(contents.on)
      .mock.calls.find(([event]) => event === "before-mouse-event")?.[1];
    personInput?.({}, { type: "mouseDown" });
    const theirs = item();
    willDownload?.({ preventDefault: refuse }, theirs, contents);
    expect(refuse).toHaveBeenCalledOnce();
    expect(theirs.setSavePath).toHaveBeenCalledWith(
      "/people/sam/Downloads/octant-test-report-that-does-not-exist.pdf",
    );
  });

  it("refuses certificate acceptance it cannot bind to this surface's one origin", async () => {
    // Local-certificate acceptance is bounded to the exact origin this tab was
    // opened for.
    // Electron's certificate verify proc reports only `request.hostname` — no
    // scheme, no port, no URL — because Chromium verifies a certificate against
    // a host, and the result is cached by the network service. A second
    // self-signed service on another port of the same loopback host is
    // therefore indistinguishable from the allowed origin, and subresource
    // requests never reach the navigation guard. Fail closed: install no
    // acceptance override at all and leave Chromium's verdict in force.
    const accepting = view();
    const acceptingHost = createBrowserSurfaceHost({ createView: vi.fn(() => accepting) });
    await acceptingHost.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://127.0.0.1:8443"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
        acceptsLocalCertificate: true,
      },
    });

    expect(accepting.webContents.session.setCertificateVerifyProc).not.toHaveBeenCalled();
  });

  it("creates one sandboxed isolated surface and denies permissions and popups", async () => {
    const created = view();
    const createView = vi.fn(() => created);
    const host = createBrowserSurfaceHost({ createView });

    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });

    expect(createView).toHaveBeenCalledWith({
      owner: { windowId: "window-a", threadId },
      partition: `octant-browser-${contextId}`,
      webPreferences: {
        allowRunningInsecureContent: false,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    });
    expect(created.webContents.session.setPermissionRequestHandler).toHaveBeenCalledOnce();
    expect(created.webContents.session.setPermissionCheckHandler).toHaveBeenCalledOnce();
    expect(created.webContents.session.setDevicePermissionHandler).toHaveBeenCalledOnce();
    expect(created.webContents.session.setDisplayMediaRequestHandler).toHaveBeenCalledOnce();
    const permissionHandler = vi.mocked(created.webContents.session.setPermissionRequestHandler)
      .mock.calls[0]?.[0];
    const permissionDecision = vi.fn();
    permissionHandler?.(created.webContents, "geolocation", permissionDecision);
    expect(permissionDecision).toHaveBeenCalledWith(false);
    const downloadHandler = vi
      .mocked(created.webContents.session.on)
      .mock.calls.find(([event]) => event === "will-download")?.[1];
    const preventDownload = vi.fn();
    downloadHandler?.({ preventDefault: preventDownload });
    expect(preventDownload).toHaveBeenCalledOnce();
    const popupHandler = vi.mocked(created.webContents.setWindowOpenHandler).mock.calls[0]?.[0];
    expect(popupHandler?.({ url: "https://example.com/popup" })).toEqual({ action: "deny" });

    const redirectGuard = vi
      .mocked(created.webContents.on)
      .mock.calls.find(([event]) => event === "will-redirect")?.[1];
    const preventRedirect = vi.fn();
    redirectGuard?.({ preventDefault: preventRedirect }, { url: "https://attacker.invalid/" });
    expect(preventRedirect).toHaveBeenCalledOnce();
    const allowRedirect = vi.fn();
    redirectGuard?.({ preventDefault: allowRedirect }, { url: "https://example.com/next" });
    expect(allowRedirect).not.toHaveBeenCalled();
    const frameNavigationGuard = vi
      .mocked(created.webContents.on)
      .mock.calls.find(([event]) => event === "will-frame-navigate")?.[1];
    const allowFrameNavigation = vi.fn();
    frameNavigationGuard?.({
      url: "https://example.com/account",
      isMainFrame: true,
      preventDefault: allowFrameNavigation,
    });
    expect(allowFrameNavigation).not.toHaveBeenCalled();
    const loginHandler = vi
      .mocked(created.webContents.on)
      .mock.calls.find(([event]) => event === "login")?.[1];
    const preventLogin = vi.fn();
    const cancelLogin = vi.fn();
    loginHandler?.({ preventDefault: preventLogin }, {}, {}, cancelLogin);
    expect(preventLogin).toHaveBeenCalledOnce();
    expect(cancelLogin).toHaveBeenCalledWith();
    const certificateHandler = vi
      .mocked(created.webContents.on)
      .mock.calls.find(([event]) => event === "select-client-certificate")?.[1];
    const preventCertificate = vi.fn();
    const rejectCertificate = vi.fn();
    certificateHandler?.({ preventDefault: preventCertificate }, {}, rejectCertificate);
    expect(preventCertificate).toHaveBeenCalledOnce();
    expect(rejectCertificate).toHaveBeenCalledWith();
  });

  it("attaches only to its owning Project window and hides on detach", async () => {
    const created = view();
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });
    const window = {
      contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };

    expect(() =>
      host.attach(contextId, { windowId: "window-b", threadId }, window, {
        x: 10,
        y: 20,
        width: 640,
        height: 480,
      }),
    ).toThrow("owning Project window");

    host.attach(contextId, { windowId: "window-a", threadId }, window, {
      x: 10,
      y: 20,
      width: 640,
      height: 480,
    });
    expect(window.contentView.addChildView).toHaveBeenCalledWith(created);
    expect(created.setBounds).toHaveBeenCalledWith({ x: 10, y: 20, width: 640, height: 480 });
    expect(created.setVisible).toHaveBeenLastCalledWith(true);

    expect(() =>
      host.updateBounds(
        contextId,
        { windowId: "window-a", threadId },
        {
          x: Number.NaN,
          y: 20,
          width: 640,
          height: 480,
        },
      ),
    ).toThrow("invalid Browser surface bounds");
    await expect(
      host.command(contextId, { windowId: "window-b", threadId }, "reload"),
    ).rejects.toThrow("does not own this context");

    host.detach(contextId, { windowId: "window-a", threadId });
    expect(created.setVisible).toHaveBeenLastCalledWith(false);
    expect(window.contentView.removeChildView).toHaveBeenCalledWith(created);
  });

  it("rejects navigation outside the server-owned allowlist and destroys closed contents", async () => {
    const created = view();
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });

    await expect(
      host.act(contextId, { kind: "navigate", target: "https://attacker.invalid/" }),
    ).rejects.toThrow("allowlist");
    await host.act(contextId, { kind: "navigate", target: "https://example.com/docs" });
    expect(created.webContents.loadURL).toHaveBeenCalledWith("https://example.com/docs");

    await host.closeContext(contextId);
    expect(created.webContents.close).toHaveBeenCalledOnce();
    await expect(host.act(contextId, { kind: "screenshot" })).rejects.toThrow("unknown");
  });

  it("names the refused redirect target when an allowed navigation moves off-origin", async () => {
    const created = view();
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });
    const redirectGuard = vi
      .mocked(created.webContents.on)
      .mock.calls.find(([event]) => event === "will-redirect")?.[1];
    // Chromium cancels the load when the guard refuses the redirect, so
    // loadURL rejects with an opaque ERR_ABORTED after the guard has run.
    vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
      namedStart(created, url);
      // A site's own www host is the same place; a different site is not.
      redirectGuard?.({
        preventDefault: vi.fn(),
        isMainFrame: true,
        url: "https://login.example.net/",
      });
      throw new Error("ERR_ABORTED (-3) loading 'https://example.com/'");
    });
    await expect(
      host.act(contextId, { kind: "navigate", target: "https://example.com/" }),
    ).rejects.toMatchObject({
      name: "BrowserNavigationBlockedError",
      url: "https://login.example.net/",
    });
    // The refusal is per action: an unrelated later failure keeps its own cause.
    vi.mocked(created.webContents.loadURL).mockRejectedValueOnce(new Error("ERR_TIMED_OUT"));
    await expect(
      host.act(contextId, { kind: "navigate", target: "https://example.com/" }),
    ).rejects.toThrow("ERR_TIMED_OUT");
  });

  it("opens a new address while the previous page is still loading, and still reports the new page's own failure", async () => {
    const created = view();
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });
    // Electron's loadURL rejects with any main-frame did-fail-load that
    // arrives while it waits, whichever page it names. Stopping a committed
    // page that is still loading reports that page's ERR_ABORTED (with an
    // empty description) and then did-stop-loading, both a moment later.
    let loading = true;
    let mainFrameFailure: ((code: number, url: string) => void) | undefined;
    const hostListeners = (name: string) =>
      vi
        .mocked(created.webContents.on)
        .mock.calls.filter(([event]) => event === name)
        .map(([, listener]) => listener);
    vi.mocked(created.webContents.isLoading).mockImplementation(() => loading);
    vi.mocked(created.webContents.stop).mockImplementation(() => {
      if (!loading) return;
      setTimeout(() => {
        mainFrameFailure?.(-3, "https://example.com/still-loading");
        loading = false;
        for (const listener of hostListeners("did-stop-loading")) listener({});
      }, 0);
    });
    const electronLoad = (url: string, own?: { code: number; description: string }) =>
      new Promise<void>((resolve, reject) => {
        mainFrameFailure = (code, failed) => {
          mainFrameFailure = undefined;
          reject(new Error(` (${String(code)}) loading '${failed}'`));
        };
        setTimeout(() => {
          if (own !== undefined) {
            mainFrameFailure?.(own.code, url);
            return;
          }
          mainFrameFailure = undefined;
          resolve();
        }, 5);
      });
    vi.mocked(created.webContents.loadURL).mockImplementationOnce((url) => electronLoad(url));

    await host.act(contextId, { kind: "navigate", target: "https://example.com/next" });
    expect(created.webContents.stop).toHaveBeenCalled();
    expect(created.webContents.loadURL).toHaveBeenLastCalledWith("https://example.com/next");

    loading = true;
    vi.mocked(created.webContents.loadURL).mockImplementationOnce((url) =>
      electronLoad(url, { code: -105, description: "ERR_NAME_NOT_RESOLVED" }),
    );
    await expect(
      host.act(contextId, { kind: "navigate", target: "https://example.com/gone" }),
    ).rejects.toThrow("(-105) loading 'https://example.com/gone'");
  });

  describe("a navigate waiting for the previous page to stop", () => {
    /** A page still loading whose stop is reported only when the test says so. */
    function loadingPage() {
      const created = view();
      let loading = false;
      vi.mocked(created.webContents.isLoading).mockImplementation(() => loading);
      const listeners = (name: string) =>
        vi
          .mocked(created.webContents.on)
          .mock.calls.filter(([event]) => event === name)
          .map(([, listener]) => listener);
      return {
        created,
        listeners,
        startLoading: () => {
          loading = true;
        },
        reportStopped: () => {
          loading = false;
          for (const listener of listeners("did-stop-loading")) listener({});
        },
      };
    }
    async function opened(
      allowedOrigins: ReadonlyArray<string>,
      pages: ReadonlyArray<ReturnType<typeof loadingPage>>,
    ) {
      let next = 0;
      const host = createBrowserSurfaceHost({
        createView: () => {
          const page = pages[next];
          next += 1;
          if (page === undefined) throw new Error("No page left for another tab.");
          return page.created;
        },
      });
      await host.createContext({
        contextId,
        owner: { windowId: "window-a", threadId },
        policy: {
          profileMode: "isolated",
          allowedOrigins: [...allowedOrigins],
          credentialFieldProtection: true,
          maxConcurrentTabs: pages.length,
          sessionTimeoutMs: 300_000,
        },
      });
      return host;
    }
    /** Whether the page's own top-level move to `url` was refused. */
    const pageMoveRefused = (page: ReturnType<typeof loadingPage>, url: string) => {
      const preventDefault = vi.fn();
      page.listeners("will-navigate")[0]?.({ preventDefault }, { url });
      return preventDefault.mock.calls.length > 0;
    };

    it("refuses a move the old page starts while a person's navigate waits, and grants it no site", async () => {
      const page = loadingPage();
      const host = await opened(["https://example.com"], [page]);
      page.startLoading();
      const navigating = host.act(contextId, {
        kind: "navigate",
        target: "https://example.com/typed",
        startedBy: "person",
      });
      await vi.waitFor(() => expect(page.created.webContents.stop).toHaveBeenCalled());

      expect(pageMoveRefused(page, "https://other.example/")).toBe(true);
      const preventRedirect = vi.fn();
      page.listeners("will-redirect")[0]?.({
        preventDefault: preventRedirect,
        isMainFrame: true,
        url: "https://other.example/hop",
      });
      expect(preventRedirect).toHaveBeenCalled();
      page.reportStopped();
      await navigating;
      expect(page.created.webContents.loadURL).toHaveBeenLastCalledWith(
        "https://example.com/typed",
      );
      // Had the move been the person's, its site would now be theirs.
      expect(pageMoveRefused(page, "https://other.example/again")).toBe(true);
    });

    it("refuses a move the old page starts while an agent's navigate waits", async () => {
      const page = loadingPage();
      const host = await opened(["*"], [page]);
      page.startLoading();
      const navigating = host.act(contextId, {
        kind: "navigate",
        target: "https://example.com/next",
      });
      await vi.waitFor(() => expect(page.created.webContents.stop).toHaveBeenCalled());

      expect(pageMoveRefused(page, "https://other.example/")).toBe(true);
      page.reportStopped();
      await navigating;
      expect(page.created.webContents.loadURL).toHaveBeenLastCalledWith("https://example.com/next");
      // Once the navigate has its page, the page's own moves are judged as before.
      expect(pageMoveRefused(page, "https://other.example/")).toBe(false);
    });

    it("refuses the navigate at once when its tab closes during the wait", async () => {
      const page = loadingPage();
      const host = await opened(["https://example.com"], [page]);
      page.startLoading();
      const started = Date.now();
      const navigating = host.act(contextId, {
        kind: "navigate",
        target: "https://example.com/next",
      });
      await vi.waitFor(() => expect(page.created.webContents.stop).toHaveBeenCalled());
      vi.mocked(page.created.webContents.isDestroyed).mockReturnValue(true);
      for (const listener of page.listeners("destroyed")) listener({});

      await expect(navigating).rejects.toThrow("tab closed before its page could open");
      expect(Date.now() - started).toBeLessThan(1_000);
      expect(page.created.webContents.loadURL).not.toHaveBeenCalledWith("https://example.com/next");
    });

    it("loads on the tab it was started for when another tab comes to the front during the wait", async () => {
      // The person's own tab commands queue behind the navigate; what can move
      // the front tab meanwhile is the old page opening a popup tab.
      const first = loadingPage();
      const popup = loadingPage();
      const host = await opened(["https://example.com"], [first, popup]);
      const startedOn = host.state(contextId).activeTabId;
      first.startLoading();
      const navigating = host.act(contextId, {
        kind: "navigate",
        target: "https://example.com/next",
      });
      await vi.waitFor(() => expect(first.created.webContents.stop).toHaveBeenCalled());
      vi.mocked(first.created.webContents.setWindowOpenHandler).mock.calls[0]?.[0]({
        url: "https://example.com/popup",
      });
      expect(host.state(contextId).activeTabId).not.toBe(startedOn);

      first.reportStopped();
      await navigating;
      expect(first.created.webContents.loadURL).toHaveBeenLastCalledWith(
        "https://example.com/next",
      );
      expect(popup.created.webContents.loadURL).not.toHaveBeenCalledWith(
        "https://example.com/next",
      );
    });

    it("starts its own load after two seconds when the old page never reports stopping", async () => {
      const page = loadingPage();
      const host = await opened(["https://example.com"], [page]);
      page.startLoading();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const navigating = host.act(contextId, {
          kind: "navigate",
          target: "https://example.com/next",
        });
        // The wait's clock starts at the stop; fake time must not run before it.
        for (let turn = 0; turn < 1_000; turn += 1) {
          if (vi.mocked(page.created.webContents.stop).mock.calls.length > 0) break;
          await new Promise((resolve) => setImmediate(resolve));
        }
        expect(page.created.webContents.stop).toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1_999);
        expect(page.created.webContents.loadURL).not.toHaveBeenCalledWith(
          "https://example.com/next",
        );
        await vi.advanceTimersByTimeAsync(1);
        expect(page.created.webContents.loadURL).toHaveBeenLastCalledWith(
          "https://example.com/next",
        );
        // The act reads the page once it has loaded.
        page.reportStopped();
        await vi.advanceTimersByTimeAsync(5_000);
        await navigating;
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("a navigation the person started from the address bar", () => {
    const policy = {
      profileMode: "isolated" as const,
      allowedOrigins: ["https://short.example"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 1,
      sessionTimeoutMs: 300_000,
    };
    async function opened(overrides: Partial<BrowserContextPolicy> = {}) {
      const base = view();
      // A debugger that can be listened on, so a dialog the page raises is heard.
      let heard: ((event: unknown, method: string, params: unknown) => void) | undefined;
      const created = {
        ...base,
        webContents: {
          ...base.webContents,
          id: 7,
          debugger: {
            ...base.webContents.debugger,
            on: vi.fn((_event: string, listener: typeof heard) => {
              heard = listener;
            }),
            removeListener: vi.fn(),
          },
        },
      };
      const host = createBrowserSurfaceHost({
        createView: () => created as never,
        personDownloadsFolder: "/people/sam/Downloads",
      });
      await host.createContext({
        contextId,
        owner: { windowId: "window-a", threadId },
        policy: { ...policy, ...overrides },
      });
      const redirectGuard = vi
        .mocked(created.webContents.on)
        .mock.calls.find(([event]) => event === "will-redirect")?.[1];
      const willDownload = vi
        .mocked(created.webContents.session.on)
        .mock.calls.find(([event]) => event === "will-download")?.[1];
      const onConsole = vi
        .mocked(created.webContents.on)
        .mock.calls.find(([event]) => event === "console-message")?.[1];
      const onFailed = vi.mocked(created.webContents.session.webRequest!.onErrorOccurred).mock
        .calls[0]?.[0];
      const onCompleted = vi.mocked(created.webContents.session.webRequest!.onCompleted!).mock
        .calls[0]?.[0];
      /** The page logs an error and has one request fail and one answer 500. */
      const misbehave = (site: string) => {
        onConsole?.({ level: "error", message: `Words logged by ${site}` });
        onFailed?.({
          url: `${site}/lost.js`,
          method: "GET",
          error: "net::ERR_FAILED",
          webContentsId: 7,
        });
        onCompleted?.({ url: `${site}/api`, method: "GET", statusCode: 500, webContentsId: 7 });
      };
      /** The page raises an alert; the host's fixed policy answers it. */
      const alert = (message: string) =>
        heard?.(undefined, "Page.javascriptDialogOpening", { type: "alert", message });
      /** The page starts a download; answers whether it was saved for the person. */
      const download = (): boolean => {
        const item = {
          getFilename: () => "octant-test-file-that-does-not-exist.bin",
          getTotalBytes: () => 0,
          getReceivedBytes: () => 0,
          setSavePath: vi.fn(),
          cancel: vi.fn(),
          on: vi.fn(),
        };
        willDownload?.({ preventDefault: vi.fn() }, item, created.webContents);
        return item.setSavePath.mock.calls.length > 0;
      };
      /** Runs one hop through the guard; answers whether the guard let it pass. */
      const hop = (url: string): boolean => {
        const preventDefault = vi.fn();
        redirectGuard?.({ preventDefault, isMainFrame: true, url });
        return preventDefault.mock.calls.length === 0;
      };
      return { created, host, hop, alert, download, misbehave };
    }

    it("follows a chain of redirects to another site and answers with nothing of that page", async () => {
      const { created, host, hop, alert, download, misbehave } = await opened();
      const followed: boolean[] = [];
      let savedForPerson: boolean | undefined;
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async () => {
        followed.push(
          hop("https://www.short.example/"),
          hop("https://moved.example.net/"),
          hop("https://www.final.example.org/front"),
        );
        // A hop fails and logs while the approved page is still the one in front.
        misbehave("https://moved.example.net");
        vi.mocked(created.webContents.getURL).mockReturnValue(
          "https://www.final.example.org/front",
        );
        vi.mocked(created.webContents.getTitle).mockReturnValue("Front page");
        // The page the redirect reached speaks, logs, and starts a download on its own.
        alert("Words from a site nobody approved");
        misbehave("https://www.final.example.org");
        savedForPerson = download();
      });

      const answer = await host.act(contextId, {
        kind: "navigate",
        target: "https://short.example/",
        startedBy: "person",
        include: ["screenshot"],
      });

      expect(followed).toEqual([true, true, true]);
      // No address, title, text, hash, picture or dialog of a page approval never covered.
      expect(answer).toEqual({});
      expect(created.webContents.capturePage).not.toHaveBeenCalled();
      // A typed address is not a click on a download.
      expect(savedForPerson).toBe(false);
      // The person sees where they are; the load over, the page is nobody's
      // to move until they touch it.
      expect(host.state(contextId)).toMatchObject({
        control: "idle",
        url: "https://www.final.example.org/front",
      });
      // The preview's read describes nothing of it either.
      await expect(host.peek(contextId)).resolves.toEqual({});
      expect(created.webContents.capturePage).not.toHaveBeenCalled();
      // The agent is still refused that page.
      await expect(host.act(contextId, { kind: "snapshot" })).rejects.toThrow(
        "Octant Browser will not act on a page outside this context's allowed origins.",
      );
      // And the page's words do not wait for the agent's next answer.
      vi.mocked(created.webContents.getURL).mockReturnValue("https://short.example/");
      const back = await host.act(contextId, {
        kind: "navigate",
        target: "https://short.example/",
      });
      expect(back).toMatchObject({ url: "https://short.example/" });
      expect(back).not.toHaveProperty("dialogs");
      // Nor does what it logged or failed to load: the diagnostics read is
      // empty until the approved page itself has something to report.
      expect(await host.act(contextId, { kind: "observe-diagnostics" })).toMatchObject({
        consoleErrors: [],
        failedRequests: [],
        httpErrors: [],
      });
      misbehave("https://short.example");
      expect(await host.act(contextId, { kind: "observe-diagnostics" })).toMatchObject({
        consoleErrors: [{ text: "Words logged by https://short.example" }],
        failedRequests: [{ url: "https://short.example/lost.js" }],
        httpErrors: [{ url: "https://short.example/api", status: 500 }],
      });
    });

    it.each([
      "http://127.0.0.1:8080/admin",
      "http://localhost:3000/",
      "http://192.168.1.1/",
      "http://10.0.0.5/",
      "http://100.100.4.2/",
      "http://[::1]/",
      "http://[fd00::1]/",
      "http://printer.local/",
      "http://nas/",
      "http://2130706433/",
      "http://0x7f.1/",
      "http://0.0.0.0/",
      "http://[::ffff:10.0.0.5]/",
      "http://LOCALHOST./",
    ])("refuses a hop to this computer or its network (%s)", async (privateHop) => {
      const { created, host, hop } = await opened();
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
        namedStart(created, url);
        // A public hop first: the refusal is for the private one, not the chain.
        expect(hop("https://moved.example.net/")).toBe(true);
        expect(hop(privateHop)).toBe(false);
        throw new Error("ERR_ABORTED (-3) loading 'https://short.example/'");
      });

      await expect(
        host.act(contextId, {
          kind: "navigate",
          target: "https://short.example/",
          startedBy: "person",
        }),
      ).rejects.toMatchObject({ name: "BrowserNavigationBlockedError", url: privateHop });
    });

    it("drops the dialogs of a navigation that failed, and treats the next action's hops as nobody's", async () => {
      const { created, host, hop, alert, misbehave } = await opened();
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
        namedStart(created, url);
        expect(hop("https://moved.example.net/")).toBe(true);
        alert("Words from a site nobody approved");
        misbehave("https://moved.example.net");
        expect(hop("http://192.168.1.1/")).toBe(false);
        throw new Error("ERR_ABORTED (-3) loading 'https://short.example/'");
      });
      await expect(
        host.act(contextId, {
          kind: "navigate",
          target: "https://short.example/",
          startedBy: "person",
        }),
      ).rejects.toMatchObject({ name: "BrowserNavigationBlockedError" });

      // The agent's next navigation: a site the person's failed one had not
      // reached is refused, and no dialog of that load is reported with it.
      vi.mocked(created.webContents.getURL).mockReturnValue("https://short.example/");
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async () => {
        expect(hop("https://other.example.net/")).toBe(false);
      });
      const next = await host.act(contextId, {
        kind: "navigate",
        target: "https://short.example/",
      });
      expect(next).not.toHaveProperty("dialogs");
      expect(await host.act(contextId, { kind: "observe-diagnostics" })).toMatchObject({
        consoleErrors: [],
        failedRequests: [],
        httpErrors: [],
      });
    });

    it("grants nothing in the person's name before the load starts or after it has settled", async () => {
      const { created, host, hop, download } = await opened();
      vi.mocked(created.webContents.getURL).mockReturnValue("https://short.example/");
      // While the dialog guard attaches, the page already open acts on its own.
      const early: boolean[] = [];
      vi.mocked(created.webContents.debugger.sendCommand).mockImplementation(async (method) => {
        if (method === "Page.enable") early.push(download(), hop("http://192.168.1.1/"));
        return undefined;
      });
      // After the typed address has loaded, the page moves itself during the reads.
      let late: boolean | undefined;
      vi.mocked(created.webContents.capturePage).mockImplementationOnce(async () => {
        late = hop("https://late.example.net/");
        return { isEmpty: () => false, toJPEG: () => Uint8Array.from([1, 2, 3]) };
      });

      const answer = await host.act(contextId, {
        kind: "navigate",
        target: "https://short.example/",
        startedBy: "person",
        include: ["screenshot"],
      });

      expect(early).toEqual([false, false]);
      expect(late).toBe(false);
      expect(answer).toMatchObject({ url: "https://short.example/" });
    });

    it("answers with nothing when the page moves to a site the person reached before while it is read", async () => {
      const { created, host, hop } = await opened();
      // The person's earlier typed address ended on another site.
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async () => {
        expect(hop("https://moved.example.net/")).toBe(true);
        vi.mocked(created.webContents.getURL).mockReturnValue("https://moved.example.net/");
      });
      await host.act(contextId, {
        kind: "navigate",
        target: "https://short.example/",
        startedBy: "person",
      });

      // A later typed address loads the approved page, which then moves itself
      // back to that site while the answer is being read.
      vi.mocked(created.webContents.getURL).mockReturnValue("https://short.example/");
      vi.mocked(created.webContents.capturePage).mockImplementationOnce(async () => {
        expect(hop("https://moved.example.net/")).toBe(true);
        vi.mocked(created.webContents.getURL).mockReturnValue("https://moved.example.net/");
        return { isEmpty: () => false, toJPEG: () => Uint8Array.from([1, 2, 3]) };
      });
      const answer = await host.act(contextId, {
        kind: "navigate",
        target: "https://short.example/",
        startedBy: "person",
        include: ["screenshot"],
      });
      expect(answer).toEqual({});

      // The agent's own navigation that ends the same way is refused, not answered.
      vi.mocked(created.webContents.getURL).mockReturnValue("https://short.example/");
      vi.mocked(created.webContents.capturePage).mockImplementationOnce(async () => {
        vi.mocked(created.webContents.getURL).mockReturnValue("https://moved.example.net/");
        return { isEmpty: () => false, toJPEG: () => Uint8Array.from([1, 2, 3]) };
      });
      await expect(
        host.act(contextId, {
          kind: "navigate",
          target: "https://short.example/",
          include: ["screenshot"],
        }),
      ).rejects.toThrow(
        "Octant Browser will not act on a page outside this context's allowed origins.",
      );
    });

    it("refuses a hop to this computer or its network on a page that admits every site, except where the person typed", async () => {
      const created = view();
      const host = createBrowserSurfaceHost({ createView: () => created });
      await host.createContext({
        contextId,
        owner: { windowId: "window-a", threadId },
        policy: { ...policy, allowedOrigins: ["*"] },
      });
      const redirectGuard = vi
        .mocked(created.webContents.on)
        .mock.calls.find(([event]) => event === "will-redirect")?.[1];
      const hop = (url: string): boolean => {
        const preventDefault = vi.fn();
        redirectGuard?.({ preventDefault, isMainFrame: true, url });
        return preventDefault.mock.calls.length === 0;
      };
      const followed: boolean[] = [];
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
        namedStart(created, url);
        followed.push(hop("https://moved.example.net/"), hop("http://192.168.1.1/"));
        throw new Error("ERR_ABORTED (-3) loading 'https://short.example/'");
      });
      await expect(
        host.act(contextId, {
          kind: "navigate",
          target: "https://short.example/",
          startedBy: "person",
        }),
      ).rejects.toMatchObject({ name: "BrowserNavigationBlockedError" });
      expect(followed).toEqual([true, false]);

      // The person typed a local address themself: its own hops are followed.
      vi.mocked(created.webContents.getURL).mockReturnValue("http://127.0.0.1:4101/next");
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
        namedStart(created, url);
        expect(hop("http://127.0.0.1:4101/next")).toBe(true);
      });
      await expect(
        host.act(contextId, {
          kind: "navigate",
          target: "http://127.0.0.1:4101/",
          startedBy: "person",
        }),
      ).resolves.toMatchObject({ url: "http://127.0.0.1:4101/next" });

      // The agent's own navigation on such a page reaches any site, a local one too.
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
        namedStart(created, url);
        expect(hop("http://192.168.1.1/")).toBe(true);
      });
      vi.mocked(created.webContents.getURL).mockReturnValue("http://192.168.1.1/");
      await expect(
        host.act(contextId, { kind: "navigate", target: "https://short.example/" }),
      ).resolves.toMatchObject({ url: "http://192.168.1.1/" });
    });

    it("still refuses the same redirect when the agent asked for the navigation", async () => {
      const { created, host, hop } = await opened();
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
        namedStart(created, url);
        expect(hop("https://moved.example.net/")).toBe(false);
        throw new Error("ERR_ABORTED (-3) loading 'https://short.example/'");
      });

      await expect(
        host.act(contextId, { kind: "navigate", target: "https://short.example/" }),
      ).rejects.toMatchObject({
        name: "BrowserNavigationBlockedError",
        url: "https://moved.example.net/",
      });
      expect(host.state(contextId)).toMatchObject({ control: "idle" });
    });

    it("loads a typed site the page did not admit in the same page, and lets the agent act there but not where a redirect led", async () => {
      const { created, host, hop } = await opened();
      // An agent's navigate to the same site is still refused.
      await expect(
        host.act(contextId, { kind: "navigate", target: "https://typed.example/" }),
      ).rejects.toThrow("Navigation target origin is not in the allowlist.");
      expect(created.webContents.loadURL).not.toHaveBeenCalled();

      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
        namedStart(created, url);
        expect(hop("https://moved.example.net/")).toBe(true);
        vi.mocked(created.webContents.getURL).mockReturnValue("https://moved.example.net/");
      });
      await host.act(contextId, {
        kind: "navigate",
        target: "https://typed.example/news",
        startedBy: "person",
      });
      expect(created.webContents.loadURL).toHaveBeenCalledWith("https://typed.example/news");
      // The redirect's site is the person's view only.
      await expect(host.act(contextId, { kind: "snapshot" })).rejects.toThrow(
        "Octant Browser will not act on a page outside this context's allowed origins.",
      );

      // The typed site is now the page's own: the agent may go there and act.
      vi.mocked(created.webContents.getURL).mockReturnValue("https://typed.example/other");
      await expect(
        host.act(contextId, { kind: "navigate", target: "https://typed.example/other" }),
      ).resolves.toMatchObject({ url: "https://typed.example/other" });
    });

    it("loads a typed site in place on a page that accepts a local server's own certificate", async () => {
      // This Browser relaxes no certificate check for such a page, so it is
      // like any other page here.
      const { created, host } = await opened({
        allowedOrigins: ["https://localhost:3000"],
        acceptsLocalCertificate: true,
      });
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
        namedStart(created, url);
        vi.mocked(created.webContents.getURL).mockReturnValue("https://github.com/");
      });
      await host.act(contextId, {
        kind: "navigate",
        target: "https://github.com/",
        startedBy: "person",
      });
      expect(created.webContents.loadURL).toHaveBeenCalledWith("https://github.com/");
      await expect(
        host.act(contextId, { kind: "navigate", target: "https://github.com/settings" }),
      ).resolves.toMatchObject({ url: "https://github.com/" });
    });

    it("answers as any navigation does when the address stays on its approved site", async () => {
      const { created, host, alert } = await opened();
      vi.mocked(created.webContents.getURL).mockReturnValue("https://short.example/");
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async () => {
        alert("Words from the approved site");
      });

      const answer = await host.act(contextId, {
        kind: "navigate",
        target: "https://short.example/",
        startedBy: "person",
      });

      // An approved page's dialog is reported as before; only a withheld page's is not.
      expect(answer).toMatchObject({
        url: "https://short.example/",
        title: "Example",
        dialogs: [{ type: "alert", message: "Words from the approved site" }],
      });
    });
  });

  describe("a page-started navigation to this computer or its network", () => {
    const policy = {
      profileMode: "isolated" as const,
      allowedOrigins: ["*"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 4,
      sessionTimeoutMs: 300_000,
    };
    async function opened(allowedOrigins: ReadonlyArray<string> = policy.allowedOrigins) {
      const created = view();
      const host = createBrowserSurfaceHost({ createView: () => created });
      await host.createContext({
        contextId,
        owner: { windowId: "window-a", threadId },
        policy: { ...policy, allowedOrigins: [...allowedOrigins] },
      });
      const guardOf = (port: BrowserSurfaceViewPort, event: string) =>
        vi.mocked(port.webContents.on).mock.calls.find(([name]) => name === event)?.[1];
      const redirectGuard = guardOf(created, "will-redirect");
      const startGuard = guardOf(created, "will-frame-navigate");
      /** A server redirect hop; answers whether the guard let it pass. */
      const hop = (url: string, top = true, initiator: object | null = null): boolean => {
        const preventDefault = vi.fn();
        redirectGuard?.({ preventDefault, isMainFrame: top, url, initiator });
        return preventDefault.mock.calls.length === 0;
      };
      /** A navigation the page itself starts; answers whether the guard let it pass. */
      const start = (url: string, top = true, initiator: object | null = null): boolean => {
        const preventDefault = vi.fn();
        startGuard?.({ preventDefault, isMainFrame: top, url, initiator });
        return preventDefault.mock.calls.length === 0;
      };
      /** The document Chromium reports as committed onto the tab. */
      const commit = (url: string): void => {
        vi.mocked(created.webContents.getURL).mockReturnValue(url);
        guardOf(created, "did-navigate")?.({}, url);
      };
      return { created, host, hop, start, commit, guardOf };
    }

    it("refuses a move the page starts itself, even on a page that admits every site", async () => {
      const { hop, start } = await opened();
      expect(start("http://192.168.1.1/")).toBe(false);
      expect(start("http://printer.local/", false)).toBe(false);
      expect(hop("http://10.0.0.5/", false)).toBe(false);
      expect(start("https://moved.example.net/")).toBe(true);
      expect(start("https://frame.example.net/", false)).toBe(true);
    });

    it("lets only the load the host named follow a redirect onto it", async () => {
      const { created, host, hop } = await opened();
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
        expect(hop("http://192.168.1.1/")).toBe(false);
        // Chromium may spell the named address with a capitalized host and no
        // root slash; it still reports the start of the load the host drove.
        namedStart(created, url.replace("short.example/", "SHORT.EXAMPLE"));
        expect(hop("http://192.168.1.1/", true, {})).toBe(false);
        expect(hop("http://192.168.1.1/")).toBe(true);
        // A subframe hop in the same load is still a page-started move.
        expect(hop("http://192.168.1.1/", false)).toBe(false);
      });
      await host.act(contextId, { kind: "navigate", target: "https://short.example/" });

      // The name ended with the load: the same hop is a page-started move now.
      expect(hop("http://192.168.1.1/")).toBe(false);
    });

    it("drops the named load when a page-started main navigation is admitted", async () => {
      const { created, host, hop, start } = await opened();
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
        namedStart(created, url);
        expect(start("https://moved.example.net/")).toBe(true);
        // The page's admitted move is its own: the named load's hops are spent.
        expect(hop("http://192.168.1.1/")).toBe(false);
      });
      await host.act(contextId, { kind: "navigate", target: "https://short.example/" });
    });

    it("keeps local hops to the one origin a context was approved for, and no wider list", async () => {
      const oneSite = await opened(["http://127.0.0.1:8080"]);
      expect(oneSite.start("http://127.0.0.1:8080/admin")).toBe(true);
      expect(oneSite.hop("http://127.0.0.1:8080/admin")).toBe(true);
      expect(oneSite.start("http://192.168.1.1/")).toBe(false);

      const twoSites = await opened(["http://127.0.0.1:8080", "https://short.example"]);
      expect(twoSites.start("http://127.0.0.1:8080/admin")).toBe(false);
    });

    it("lets the person's typed local origin redirect to itself and no other local address", async () => {
      const { created, host, hop } = await opened();
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
        namedStart(created, url);
        expect(hop("http://127.0.0.1:4101/next")).toBe(true);
        expect(hop("http://192.168.1.1/")).toBe(false);
        throw new Error("ERR_ABORTED (-3) loading 'http://127.0.0.1:4101/'");
      });
      await expect(
        host.act(contextId, {
          kind: "navigate",
          target: "http://127.0.0.1:4101/",
          startedBy: "person",
        }),
      ).rejects.toMatchObject({
        name: "BrowserNavigationBlockedError",
        url: "http://192.168.1.1/",
      });
    });

    it("keeps a typed load's local redirect on its exact origin even in a one-site context", async () => {
      const { created, host, hop } = await opened(["http://localhost:4101"]);
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
        namedStart(created, url);
        expect(hop("http://localhost:4101/next")).toBe(true);
        // The allowlist forgives an http page's https upgrade; the person
        // typed the http origin, so the hop is not theirs.
        expect(hop("https://localhost:4101/next")).toBe(false);
        throw new Error("ERR_ABORTED (-3) loading 'http://localhost:4101/'");
      });
      await expect(
        host.act(contextId, {
          kind: "navigate",
          target: "http://localhost:4101/",
          startedBy: "person",
        }),
      ).rejects.toMatchObject({
        name: "BrowserNavigationBlockedError",
        url: "https://localhost:4101/next",
      });
    });

    it("lets a local document the person opened keep links and redirects on its exact origin", async () => {
      const { created, host, hop, start, commit } = await opened();
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
        namedStart(created, url);
        commit(url);
      });
      await host.act(contextId, {
        kind: "navigate",
        target: "http://127.0.0.1:4101/",
        startedBy: "person",
      });
      // Its own main frame may move within the exact committed origin, and a
      // same-origin redirect of such a move stays with it.
      expect(start("http://127.0.0.1:4101/next", true, created.webContents.mainFrame)).toBe(true);
      expect(hop("http://127.0.0.1:4101/deeper", true, created.webContents.mainFrame)).toBe(true);
      // Once a redirect leaves the origin, a later hop cannot return to it.
      expect(hop("https://moved.example.net/", true, created.webContents.mainFrame)).toBe(true);
      expect(hop("http://127.0.0.1:4101/", true, created.webContents.mainFrame)).toBe(false);
      expect(start("http://127.0.0.1:4101/next", true, created.webContents.mainFrame)).toBe(true);
      // A new browser-driven load supersedes an earlier renderer chain.
      namedStart(created, "https://moved.example.net/");
      expect(hop("http://127.0.0.1:4101/", true, created.webContents.mainFrame)).toBe(false);
      // A different port or scheme is another origin, still a refused hop.
      expect(start("http://127.0.0.1:4102/", true, created.webContents.mainFrame)).toBe(false);
      expect(start("https://127.0.0.1:4101/", true, created.webContents.mainFrame)).toBe(false);
      // A public move is still ordinary: it and its own redirects are
      // admitted, but its chain cannot return to this computer's network.
      expect(start("https://moved.example.net/", true, created.webContents.mainFrame)).toBe(true);
      expect(hop("https://cdn.example.net/x", true, created.webContents.mainFrame)).toBe(true);
      expect(hop("http://127.0.0.1:4101/", true, created.webContents.mainFrame)).toBe(false);
      // Once a public document commits, the local continuation is gone.
      commit("https://moved.example.net/");
      expect(start("http://127.0.0.1:4101/", true, created.webContents.mainFrame)).toBe(false);
    });

    it("lets a local document the agent opened keep links on its exact origin only", async () => {
      const { created, host, hop, start, commit } = await opened([
        "http://127.0.0.1:4101",
        "https://short.example",
      ]);
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
        namedStart(created, url);
        commit(url);
      });
      await host.act(contextId, { kind: "navigate", target: "http://127.0.0.1:4101/" });
      expect(start("http://127.0.0.1:4101/next", true, created.webContents.mainFrame)).toBe(true);
      expect(hop("http://127.0.0.1:4101/deeper", true, created.webContents.mainFrame)).toBe(true);
      expect(start("http://127.0.0.1:4102/", true, created.webContents.mainFrame)).toBe(false);
      expect(start("https://short.example/", true, created.webContents.mainFrame)).toBe(true);
      expect(hop("http://127.0.0.1:4101/", true, created.webContents.mainFrame)).toBe(false);
    });

    it("requires a committed explicit open and the same tab's main frame to continue a local page", async () => {
      const unnamed = await opened();
      vi.mocked(unnamed.created.webContents.loadURL).mockImplementationOnce(async (url) => {
        // A start reported but never committed acquires nothing.
        namedStart(unnamed.created, url);
      });
      await unnamed.host.act(contextId, {
        kind: "navigate",
        target: "http://192.168.1.1/",
        startedBy: "person",
      });
      expect(
        unnamed.start("http://192.168.1.1/next", true, unnamed.created.webContents.mainFrame),
      ).toBe(false);
      // A commit nobody explicitly opened acquires no continuation either.
      unnamed.commit("http://192.168.1.1/");
      expect(
        unnamed.start("http://192.168.1.1/next", true, unnamed.created.webContents.mainFrame),
      ).toBe(false);

      const { created, host, start, commit } = await opened();
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
        namedStart(created, url);
        commit(url);
      });
      await host.act(contextId, {
        kind: "navigate",
        target: "http://127.0.0.1:4101/",
        startedBy: "person",
      });
      // A top-level move another frame started is not the main frame's own.
      expect(start("http://127.0.0.1:4101/next", true, {})).toBe(false);
      // A subframe's own move never continues the document it lives in.
      expect(start("http://127.0.0.1:4101/next", false, created.webContents.mainFrame)).toBe(false);
      // No initiator at all means no continuation either.
      expect(start("http://127.0.0.1:4101/next")).toBe(false);
      // The refused starts did not take the committed document's own rule.
      expect(start("http://127.0.0.1:4101/next", true, created.webContents.mainFrame)).toBe(true);
    });

    it("does not treat a named public address as an explicit open of its local redirect", async () => {
      const { created, host, hop, start, commit } = await opened();
      const local = "http://127.0.0.1:4101/";
      vi.mocked(created.webContents.loadURL).mockImplementationOnce(async (url) => {
        namedStart(created, url);
        expect(hop(local)).toBe(true);
        commit(local);
      });
      await host.act(contextId, { kind: "navigate", target: "https://short.example/" });
      expect(start(`${local}next`, true, created.webContents.mainFrame)).toBe(false);
    });

    it("names only the tab the host loaded, not a neighbour", async () => {
      const first = view();
      const second = view();
      const ports = [first, second];
      const host = createBrowserSurfaceHost({ createView: () => ports.shift()! });
      await host.createContext({
        contextId,
        owner: { windowId: "window-a", threadId },
        policy,
      });
      const firstRedirect = vi
        .mocked(first.webContents.on)
        .mock.calls.find(([event]) => event === "will-redirect")?.[1];
      const firstHop = (url: string): boolean => {
        const preventDefault = vi.fn();
        firstRedirect?.({ preventDefault, isMainFrame: true, url });
        return preventDefault.mock.calls.length === 0;
      };
      vi.mocked(second.webContents.loadURL).mockImplementationOnce(async (url) => {
        namedStart(second, url);
        const secondRedirect = vi
          .mocked(second.webContents.on)
          .mock.calls.find(([event]) => event === "will-redirect")?.[1];
        const secondHop = (url: string): boolean => {
          const preventDefault = vi.fn();
          secondRedirect?.({ preventDefault, isMainFrame: true, url });
          return preventDefault.mock.calls.length === 0;
        };
        expect(secondHop("http://192.168.1.1/")).toBe(true);
        expect(firstHop("http://192.168.1.1/")).toBe(false);
        throw new Error("ERR_TIMED_OUT");
      });
      await expect(
        host.act(contextId, { kind: "tab-open", target: "https://short.example/" }),
      ).rejects.toThrow("ERR_TIMED_OUT");
    });
  });

  it("serializes user chrome commands behind an in-flight agent action", async () => {
    const created = view();
    let releaseAction!: () => void;
    const action = new Promise<{ x: number; y: number }>((resolve) => {
      releaseAction = () => resolve({ x: 20, y: 30 });
    });
    vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld)
      .mockImplementationOnce(async () => action)
      .mockResolvedValue(undefined);
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });
    const window = {
      contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };
    host.attach(contextId, { windowId: "window-a", threadId }, window, {
      x: 10,
      y: 20,
      width: 640,
      height: 480,
    });

    const agentAction = host.act(contextId, { kind: "click", target: "#continue" });
    await vi.waitFor(() =>
      expect(window.webContents.send).toHaveBeenCalledWith(
        "octant:browser-surface:state",
        expect.objectContaining({ control: "agent" }),
      ),
    );
    const mouseGate = vi
      .mocked(created.webContents.on)
      .mock.calls.find(([event]) => event === "before-mouse-event")?.[1];
    // The person's click during the agent's action is delivered, not dropped,
    // and reported so the server can drop the agent's refs.
    const personInput = vi.fn();
    const stopListening = host.onPersonInput(personInput);
    const preventMouseRace = vi.fn();
    mouseGate?.({ preventDefault: preventMouseRace }, { type: "mouseDown" });
    expect(preventMouseRace).not.toHaveBeenCalled();
    expect(personInput).toHaveBeenCalledExactlyOnceWith(contextId);
    // A pointer drifting over the page is not the person using it.
    mouseGate?.({ preventDefault: preventMouseRace }, { type: "mouseMove" });
    expect(personInput).toHaveBeenCalledOnce();
    const keyGate = vi
      .mocked(created.webContents.on)
      .mock.calls.find(([event]) => event === "before-input-event")?.[1];
    keyGate?.({ preventDefault: preventMouseRace }, { type: "keyDown", key: "a" });
    expect(preventMouseRace).not.toHaveBeenCalled();
    expect(personInput).toHaveBeenCalledTimes(2);
    stopListening();
    const userCommand = Promise.resolve(
      host.command(contextId, { windowId: "window-a", threadId }, "reload"),
    );
    expect(created.webContents.reload).not.toHaveBeenCalled();

    releaseAction();
    await agentAction;
    await userCommand;
    expect(created.webContents.reload).toHaveBeenCalledOnce();
    expect(window.webContents.send).toHaveBeenLastCalledWith(
      "octant:browser-surface:state",
      expect.objectContaining({ control: "user" }),
    );
    // Repeated pointer movement while the person already holds the surface must
    // not emit redundant state IPC snapshots on every mouseMove frame.
    const sendsAfterUserControl = vi.mocked(window.webContents.send).mock.calls.length;
    for (let i = 0; i < 20; i += 1) {
      mouseGate?.({ preventDefault: preventMouseRace }, { type: "mouseMove", x: i, y: i });
    }
    expect(vi.mocked(window.webContents.send).mock.calls.length).toBe(sendsAfterUserControl);
  });

  it("delivers the person's embedded keys and releases while an agent action is in flight", async () => {
    const created = view();
    let releaseAction!: () => void;
    const action = new Promise<{ x: number; y: number }>((resolve) => {
      releaseAction = () => resolve({ x: 20, y: 30 });
    });
    let offer:
      | ((image: { getSize(): { width: number; height: number }; toJPEG(): Uint8Array }) => void)
      | undefined;
    const delivered = vi.fn();
    const source = {
      input: delivered,
      visible: vi.fn(),
      bounds: vi.fn(),
      frames: (listener: NonNullable<typeof offer>) => {
        offer = listener;
        return () => {};
      },
    };
    const host = createBrowserSurfaceHost({
      createView: () => ({ ...created, human: source, close: vi.fn() }),
      isEmbeddedOwner: () => true,
    });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });
    const request = (value: Readonly<Record<string, unknown>>) =>
      decodeHumanBrowserRequest({ contextId, threadId, ...value });
    const attached = await host.humanPresentation(request({ kind: "attach" }), "window-a");
    if (attached.status !== "attached") throw new Error("Attachment refused");
    const presentationId = attached.presentationId;
    await host.humanPresentation(
      request({
        kind: "layout",
        presentationId,
        layout: { width: 800, height: 600, visible: true },
      }),
      "window-a",
    );
    offer?.({ getSize: () => ({ width: 800, height: 600 }), toJPEG: () => Uint8Array.from([1]) });
    expect(
      await host.humanPresentation(
        request({ kind: "frame", presentationId, acknowledgement: 0 }),
        "window-a",
      ),
    ).toMatchObject({ status: "frame", sequence: 1 });
    const key = (type: "keyDown" | "keyUp" | "char", keyCode: string) =>
      host.humanPresentation(
        request({ kind: "input", presentationId, frameSequence: 1, input: { type, keyCode } }),
        "window-a",
      );
    expect(await key("keyDown", "Shift")).toEqual({ status: "accepted" });

    const personInput = vi.fn();
    const stopListening = host.onPersonInput(personInput);
    vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld).mockImplementationOnce(
      async () => action,
    );
    const agentAction = host.act(contextId, { kind: "snapshot" });
    await vi.waitFor(() =>
      expect(created.webContents.executeJavaScriptInIsolatedWorld).toHaveBeenCalled(),
    );
    // A held modifier released mid-action is released in the page, and new
    // typing is delivered and reported so the agent's snapshot goes stale.
    expect(await key("keyUp", "Shift")).toEqual({ status: "accepted" });
    expect(await key("keyDown", "a")).toEqual({ status: "accepted" });
    expect(delivered).toHaveBeenLastCalledWith({ type: "keyDown", keyCode: "a" });
    expect(personInput).toHaveBeenCalledWith(contextId);
    stopListening();
    releaseAction();
    await agentAction.catch(() => undefined);
  });

  it("refuses an agent keystroke or click the moment the person has typed, until the agent reads the page", async () => {
    const created = view();
    vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld).mockResolvedValue(undefined);
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });
    const keyGate = vi
      .mocked(created.webContents.on)
      .mock.calls.find(([event]) => event === "before-input-event")?.[1];
    keyGate?.({ preventDefault: vi.fn() }, { type: "keyDown", key: "a" });
    const calls = vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld).mock.calls.length;

    // No poll has run: the host itself knows, synchronously.
    for (const kind of ["click", "type", "press"] as const) {
      await expect(
        host.act(contextId, { kind, target: "#name", value: "x" }),
      ).rejects.toBeInstanceOf(BrowserTargetStaleError);
    }
    expect(vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld).mock.calls).toHaveLength(
      calls,
    );
  });

  it("omits sensitive document text, hashes, and screenshots from observations", async () => {
    const created = view();
    vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld)
      .mockResolvedValueOnce("one-time code 123456")
      .mockResolvedValueOnce({ width: 1280, height: 720 })
      .mockResolvedValueOnce(true);
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });

    const observation = await host.act(contextId, { kind: "screenshot" });
    expect(observation.extractedText).toBeUndefined();
    expect(observation.contentHash).toBeUndefined();
    expect(observation.screenshotDataUrl).toBeUndefined();
  });

  it("shrinks a picture too large for the observation instead of dropping it", async () => {
    // A busy page at full Retina size is several times the observation's
    // limit; the preview then showed only the title over an empty frame.
    const created = view();
    const small = {
      isEmpty: () => false,
      toJPEG: () => Uint8Array.from([1, 2, 3]),
      getSize: () => ({ width: 1_920, height: 1_200 }),
    };
    const resize = vi.fn(() => small);
    vi.mocked(created.webContents.capturePage).mockResolvedValue({
      isEmpty: () => false,
      toJPEG: () => new Uint8Array(1_200 * 1_024),
      getSize: () => ({ width: 2_560, height: 1_600 }),
      resize,
    });
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });

    const observation = await host.act(contextId, { kind: "screenshot" });

    expect(resize).toHaveBeenCalledWith({ width: 1_920 });
    expect(observation.screenshotDataUrl).toBe("data:image/jpeg;base64,AQID");
  });

  it("captures a detached surface's page through the renderer when compositing paints nothing", async () => {
    // A surface that is not in a window produces an empty capturePage image;
    // the renderer itself still holds the page, so the debugger takes the
    // picture directly.
    const created = view();
    vi.mocked(created.webContents.capturePage).mockResolvedValue({
      isEmpty: () => true,
      toJPEG: () => new Uint8Array(0),
    });
    vi.mocked(created.webContents.debugger.sendCommand).mockImplementation(async (method) =>
      method === "Page.captureScreenshot" ? { data: "aGk=" } : undefined,
    );
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });

    const observation = await host.act(contextId, { kind: "screenshot" });

    expect(created.webContents.debugger.sendCommand).toHaveBeenCalledWith(
      "Page.captureScreenshot",
      expect.objectContaining({ fromSurface: false }),
    );
    expect(observation.screenshotDataUrl).toBe("data:image/jpeg;base64,aGk=");
    expect(created.webContents.debugger.isAttached()).toBe(false);
  });

  it("answers a peek for a context whose page has not committed a document", async () => {
    // A fresh surface has no committed document, and Chromium never settles a
    // script evaluation queued against it: the probe would wait forever while
    // the renderer's poll repeats, so peek reports the empty page instead.
    const created = view();
    vi.mocked(created.webContents.getURL).mockReturnValue("");
    vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld).mockReturnValue(
      new Promise(() => undefined),
    );
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });

    await expect(host.peek(contextId)).resolves.toEqual({});
    expect(created.webContents.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
    expect(created.webContents.capturePage).not.toHaveBeenCalled();
  });

  describe("find and zoom on a window's own page", () => {
    const owner = { windowId: "window-a", threadId };
    const policy = {
      profileMode: "isolated",
      allowedOrigins: ["https://example.com"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 2,
      sessionTimeoutMs: 300_000,
    } as const;

    function findable(): BrowserSurfaceViewPort {
      const native = view();
      let requestId = 0;
      let factor = 1;
      Object.assign(native.webContents, {
        findInPage: vi.fn(() => (requestId += 1)),
        stopFindInPage: vi.fn(),
        setZoomMode: vi.fn(),
        setZoomFactor: vi.fn((next: number) => {
          factor = next;
        }),
        getZoomFactor: vi.fn(() => factor),
      });
      return native;
    }

    /** A key pressed inside the page, with the platform's command modifier. */
    function press(created: BrowserSurfaceViewPort, key: string, shift = false) {
      const preventDefault = vi.fn();
      const mac = process.platform === "darwin";
      for (const [name, listener] of vi.mocked(created.webContents.on).mock.calls)
        if (name === "before-input-event")
          listener(
            { preventDefault },
            { type: "keyDown", key, meta: mac, control: !mac, shift, alt: false },
          );
      return preventDefault;
    }

    function fire(created: BrowserSurfaceViewPort, event: string, ...args: unknown[]): void {
      for (const [name, listener] of vi.mocked(created.webContents.on).mock.calls)
        if (name === event) listener({}, ...args);
    }

    async function attachedPage() {
      const created: BrowserSurfaceViewPort[] = [];
      const host = createBrowserSurfaceHost({
        createView: () => {
          const native = findable();
          created.push(native);
          return native;
        },
      });
      await host.createContext({ contextId, owner, policy });
      const send = vi.fn();
      const focus = vi.fn();
      host.attach(
        contextId,
        owner,
        {
          contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
          isDestroyed: () => false,
          isVisible: () => true,
          webContents: { send, focus },
        },
        { x: 0, y: 0, width: 800, height: 600 },
      );
      const findEvents = () =>
        send.mock.calls
          .filter(([channel]) => channel === "octant:browser-surface:find-event")
          .map(([, payload]) => payload);
      const sentOn = (channel: string) =>
        send.mock.calls.filter(([name]) => name === channel).map(([, payload]) => payload);
      return { created, host, findEvents, sentOn, focus };
    }

    const search = (text: string, next = false, forward = true) =>
      ({ kind: "search", text, forward, next }) as const;

    it("reports how many matches a search found to the window that owns the page", async () => {
      const { created, host, findEvents } = await attachedPage();
      const page = created[0]!;
      try {
        await host.find(contextId, owner, search("octant"));
        expect(page.webContents.findInPage).toHaveBeenLastCalledWith("octant", {
          forward: true,
          findNext: true,
        });
        // An interim count is not the answer, and neither is an older search's.
        fire(page, "found-in-page", {
          requestId: 1,
          activeMatchOrdinal: 1,
          matches: 2,
          finalUpdate: false,
        });
        await host.find(contextId, owner, search("octant", true, false));
        expect(page.webContents.findInPage).toHaveBeenLastCalledWith("octant", {
          forward: false,
          findNext: false,
        });
        fire(page, "found-in-page", {
          requestId: 1,
          activeMatchOrdinal: 1,
          matches: 5,
          finalUpdate: true,
        });
        fire(page, "found-in-page", {
          requestId: 2,
          activeMatchOrdinal: 5,
          matches: 5,
          finalUpdate: true,
        });
        expect(findEvents()).toEqual([{ contextId, kind: "matches", active: 5, total: 5 }]);
        await host.find(contextId, owner, { kind: "stop" });
        expect(page.webContents.stopFindInPage).toHaveBeenCalledWith("clearSelection");
      } finally {
        await host.closeAll();
      }
    });

    it("refuses a search from a window or thread that does not own the page, and from an agent's context", async () => {
      const { created, host } = await attachedPage();
      const page = created[0]!;
      try {
        await expect(
          host.find(contextId, { windowId: "window-b", threadId }, search("a")),
        ).rejects.toThrow("does not own");
        await expect(
          host.find(contextId, { windowId: "window-a", threadId: "other-thread" }, search("a")),
        ).rejects.toThrow("does not own");
        expect(page.webContents.findInPage).not.toHaveBeenCalled();
      } finally {
        await host.closeAll();
      }

      const views: BrowserSurfaceViewPort[] = [];
      const agentHost = createBrowserSurfaceHost({
        createView: () => {
          const native = findable();
          views.push(native);
          return native;
        },
      });
      const decoded = decodeBrowserContextPolicy({ ...policy, profile: { kind: "personal" } });
      const ready = await agentHost.persistentOwner.configure(true);
      if (ready.status !== "ready") throw new Error("owner missing");
      const executionId = decodeBrowserContextId("60000000-0000-4000-8000-000000000004");
      const binding = decodePersistentBrowserLeaseBinding({
        ownerId: ready.ownerId,
        grantId: contextId,
        executionId,
        threadId,
        mode: "work",
        projectId: contextId,
        providerId: "provider",
        modelId: "model",
        authorityRevision: "revision",
        profile: { kind: "personal" },
        origins: decoded.allowedOrigins,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
      const created2 = await agentHost.persistentOwner.createContext(
        executionId,
        decoded,
        new AbortController().signal,
        binding,
      );
      if (created2.status !== "created") throw new Error("context not created");
      try {
        await expect(
          agentHost.find(
            executionId,
            {
              kind: "execution",
              leaseId: created2.leaseId,
              ownerId: created2.ownerId,
              threadId,
            },
            search("a"),
          ),
        ).rejects.toThrow("does not own");
        await expect(agentHost.find(executionId, owner, search("a"))).rejects.toThrow(
          "does not own",
        );
        for (const native of views) expect(native.webContents.findInPage).not.toHaveBeenCalled();
      } finally {
        await agentHost.closeAll();
      }
    });

    it("ends the search when the tab changes or the page navigates", async () => {
      const { created, host, findEvents } = await attachedPage();
      const first = created[0]!;
      try {
        await host.find(contextId, owner, search("octant"));
        fire(first, "did-navigate", "https://example.com/next");
        expect(first.webContents.stopFindInPage).toHaveBeenCalledWith("clearSelection");
        // The navigated page's late answer belongs to a search that ended.
        fire(first, "found-in-page", {
          requestId: 1,
          activeMatchOrdinal: 1,
          matches: 3,
          finalUpdate: true,
        });

        await host.find(contextId, owner, search("octant"));
        vi.mocked(first.webContents.stopFindInPage!).mockClear();
        await host.tabCommand(contextId, owner, { kind: "open" });
        expect(first.webContents.stopFindInPage).toHaveBeenCalledWith("clearSelection");
        fire(first, "found-in-page", {
          requestId: 2,
          activeMatchOrdinal: 1,
          matches: 3,
          finalUpdate: true,
        });
        // The window hears that each search ended, and no late count.
        expect(findEvents()).toEqual([
          { contextId, kind: "ended" },
          { contextId, kind: "ended" },
        ]);
      } finally {
        await host.closeAll();
      }
    });

    it("clears the count and starts the search again on the next step after the page reloads at the same address", async () => {
      const { created, host, findEvents } = await attachedPage();
      const page = created[0]!;
      try {
        await host.find(contextId, owner, search("octant"));
        fire(page, "did-navigate", "https://example.com/");
        expect(findEvents()).toEqual([{ contextId, kind: "ended" }]);
        // A step sent before the window heard still finds a fresh session.
        await host.find(contextId, owner, search("octant", true));
        expect(page.webContents.findInPage).toHaveBeenLastCalledWith("octant", {
          forward: true,
          findNext: true,
        });
        // An address change within the page keeps the search.
        fire(page, "did-navigate-in-page", "https://example.com/#part");
        await host.find(contextId, owner, search("octant", true));
        expect(page.webContents.findInPage).toHaveBeenLastCalledWith("octant", {
          forward: true,
          findNext: false,
        });
        expect(findEvents()).toHaveLength(1);
      } finally {
        await host.closeAll();
      }
    });

    it("outlines the element under the pointer on a zoomed page, the same one a click there picks", async () => {
      const { created, host } = await attachedPage();
      const page = created[0]!;
      try {
        for (let step = 0; step < 3; step += 1) await host.zoom(contextId, owner, "in");
        expect(host.state(contextId).zoomFactor).toBe(1.5);
        host.setPointSelection(contextId, owner, true, "61000000-0000-4000-8000-000000000151");
        const send = vi.mocked(page.webContents.debugger.sendCommand);
        send.mockImplementation(async (method) =>
          method === "DOM.getNodeForLocation" ? { backendNodeId: 9 } : undefined,
        );
        fire(page, "before-mouse-event", { type: "mouseMove", x: 300, y: 151 });
        await vi.waitFor(() =>
          expect(send).toHaveBeenCalledWith("Overlay.highlightNode", expect.anything()),
        );
        // View points over the zoom are the page's CSS pixels.
        expect(send).toHaveBeenCalledWith("DOM.getNodeForLocation", {
          x: 200,
          y: 100,
          includeUserAgentShadowDOM: false,
          ignorePointerEventsNone: false,
        });
      } finally {
        await host.closeAll();
      }
    });

    it("hands Find to the window when it is pressed inside the page", async () => {
      const { created, host, findEvents, sentOn, focus } = await attachedPage();
      try {
        const prevented = press(created[0]!, "f");
        expect(prevented).toHaveBeenCalled();
        expect(focus).toHaveBeenCalled();
        expect(findEvents()).toEqual([{ contextId, kind: "open" }]);
        // Not replayed as a key in the window, where thread Find would take it.
        expect(sentOn("octant:browser-surface:app-shortcut")).toEqual([]);
        // The page keeps its other chords with F.
        expect(press(created[0]!, "F", true)).not.toHaveBeenCalled();
        expect(findEvents()).toHaveLength(1);
      } finally {
        await host.closeAll();
      }
    });

    it("zooms the page for the window that owns it and reports the level", async () => {
      const { created, host, sentOn } = await attachedPage();
      const page = created[0]!;
      try {
        // Each tab keeps its own zoom; nothing is shared with the site's other pages.
        expect(page.webContents.setZoomMode).toHaveBeenCalledWith("isolated");
        expect(host.state(contextId).zoomFactor).toBe(1);
        await host.zoom(contextId, owner, "in");
        expect(page.webContents.setZoomFactor).toHaveBeenLastCalledWith(1.1);
        expect(host.state(contextId).zoomFactor).toBe(1.1);
        const published = sentOn("octant:browser-surface:state") as ReadonlyArray<{
          zoomFactor?: number;
        }>;
        expect(published.at(-1)?.zoomFactor).toBe(1.1);
        await host.zoom(contextId, owner, "out");
        await host.zoom(contextId, owner, "out");
        expect(host.state(contextId).zoomFactor).toBe(0.9);
        await host.zoom(contextId, owner, "reset");
        expect(host.state(contextId).zoomFactor).toBe(1);
        // Zooming is no input to the page.
        expect(host.state(contextId).control).toBe("idle");
      } finally {
        await host.closeAll();
      }
    });

    it("refuses zoom to a window or thread that does not own the page, and to an agent's context", async () => {
      const { created, host } = await attachedPage();
      try {
        await expect(
          host.zoom(contextId, { windowId: "window-b", threadId }, "in"),
        ).rejects.toThrow("does not own");
        await expect(
          host.zoom(contextId, { windowId: "window-a", threadId: "other-thread" }, "in"),
        ).rejects.toThrow("does not own");
        expect(created[0]!.webContents.setZoomFactor).not.toHaveBeenCalled();
      } finally {
        await host.closeAll();
      }
      const agentHost = createBrowserSurfaceHost({ createView: () => findable() });
      const decoded = decodeBrowserContextPolicy({ ...policy, profile: { kind: "personal" } });
      const ready = await agentHost.persistentOwner.configure(true);
      if (ready.status !== "ready") throw new Error("owner missing");
      const executionId = decodeBrowserContextId("60000000-0000-4000-8000-000000000005");
      const made = await agentHost.persistentOwner.createContext(
        executionId,
        decoded,
        new AbortController().signal,
        decodePersistentBrowserLeaseBinding({
          ownerId: ready.ownerId,
          grantId: contextId,
          executionId,
          threadId,
          mode: "work",
          projectId: contextId,
          providerId: "provider",
          modelId: "model",
          authorityRevision: "revision",
          profile: { kind: "personal" },
          origins: decoded.allowedOrigins,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        }),
      );
      if (made.status !== "created") throw new Error("context not created");
      try {
        await expect(
          agentHost.zoom(
            executionId,
            { kind: "execution", leaseId: made.leaseId, ownerId: made.ownerId, threadId },
            "in",
          ),
        ).rejects.toThrow("does not own");
        await expect(agentHost.zoom(executionId, owner, "in")).rejects.toThrow("does not own");
      } finally {
        await agentHost.closeAll();
      }
    });

    it("zooms the page when the chord is pressed inside it", async () => {
      const { created, host } = await attachedPage();
      const page = created[0]!;
      const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
      try {
        expect(press(page, "=")).toHaveBeenCalled();
        await settled();
        expect(host.state(contextId).zoomFactor).toBe(1.1);
        expect(press(page, "+", true)).toHaveBeenCalled();
        await settled();
        expect(host.state(contextId).zoomFactor).toBe(1.25);
        expect(press(page, "-")).toHaveBeenCalled();
        await settled();
        expect(host.state(contextId).zoomFactor).toBe(1.1);
        expect(press(page, "0")).toHaveBeenCalled();
        await settled();
        expect(host.state(contextId).zoomFactor).toBe(1);
      } finally {
        await host.closeAll();
      }
    });

    it("keeps a tab's zoom when its page navigates", async () => {
      const { created, host } = await attachedPage();
      const page = created[0]!;
      try {
        await host.zoom(contextId, owner, "in");
        // The engine may start a new document at its default level.
        vi.mocked(page.webContents.getZoomFactor!).mockReturnValue(1);
        vi.mocked(page.webContents.setZoomFactor!).mockClear();
        fire(page, "did-navigate", "https://example.com/next");
        expect(page.webContents.setZoomFactor).toHaveBeenLastCalledWith(1.1);
      } finally {
        await host.closeAll();
      }
    });

    it("zooms the page out and back to 100% when the layout needs Shift to type the minus or zero", async () => {
      const { created, host } = await attachedPage();
      const page = created[0]!;
      const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
      try {
        expect(press(page, "-", true)).toHaveBeenCalled();
        await settled();
        expect(host.state(contextId).zoomFactor).toBe(0.9);
        expect(press(page, "0", true)).toHaveBeenCalled();
        await settled();
        expect(host.state(contextId).zoomFactor).toBe(1);
      } finally {
        await host.closeAll();
      }
    });

    it("waits for an agent action in flight before zooming", async () => {
      const { created, host } = await attachedPage();
      const page = created[0]!;
      let finish: () => void = () => {};
      vi.mocked(page.webContents.loadURL).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => resolve(undefined);
          }),
      );
      try {
        const action = host.act(contextId, {
          kind: "navigate",
          target: "https://example.com/next",
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        const zoomed = host.zoom(contextId, owner, "in");
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(page.webContents.setZoomFactor).not.toHaveBeenCalled();
        finish();
        await action.catch(() => undefined);
        await zoomed;
        expect(page.webContents.setZoomFactor).toHaveBeenCalledWith(1.1);
      } finally {
        await host.closeAll();
      }
    });

    it("leaves the page's control untouched by a search", async () => {
      const { host } = await attachedPage();
      try {
        const before = host.state(contextId).control;
        await host.find(contextId, owner, search("octant"));
        await host.find(contextId, owner, { kind: "stop" });
        expect(host.state(contextId).control).toBe(before);
      } finally {
        await host.closeAll();
      }
    });
  });

  describe("the minimised Browser card's picture", () => {
    const owner = { windowId: "window-a", threadId };
    const previewHost = async (created: BrowserSurfaceViewPort) => {
      const host = createBrowserSurfaceHost({ createView: () => created });
      await host.createContext({
        contextId,
        owner,
        policy: {
          profileMode: "isolated",
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 300_000,
        },
      });
      return host;
    };

    it("gives the owning window a picture scaled to the card, without reading the page's fields", async () => {
      const created = view();
      const resize = vi.fn(() => ({
        isEmpty: () => false,
        toJPEG: () => Uint8Array.from([1, 2, 3]),
        getSize: () => ({ width: 640, height: 400 }),
      }));
      vi.mocked(created.webContents.capturePage).mockResolvedValue({
        isEmpty: () => false,
        toJPEG: () => Uint8Array.from([9]),
        getSize: () => ({ width: 2_560, height: 1_600 }),
        resize,
      });
      const host = await previewHost(created);

      await expect(host.previewPicture(contextId, owner)).resolves.toBe(
        "data:image/jpeg;base64,AQID",
      );
      expect(resize).toHaveBeenCalledWith({ width: 640 });
      // The credential-field check is what withheld every picture on a busy
      // page; the card's picture never enters an observation, so it skips it.
      expect(created.webContents.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
    });

    it("refuses a picture to a window or thread that does not own the context", async () => {
      const created = view();
      const host = await previewHost(created);

      await expect(
        host.previewPicture(contextId, { windowId: "window-b", threadId }),
      ).rejects.toThrow(/does not own this context/);
      await expect(
        host.previewPicture(contextId, {
          windowId: "window-a",
          threadId: "10000000-0000-4000-8000-000000000002",
        }),
      ).rejects.toThrow(/does not own this context/);
      expect(created.webContents.capturePage).not.toHaveBeenCalled();
    });

    it("takes at most one picture of a context every two seconds", async () => {
      const created = view();
      const host = await previewHost(created);
      const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
      try {
        await expect(host.previewPicture(contextId, owner)).resolves.toBeDefined();
        now.mockReturnValue(1_001_500);
        await expect(host.previewPicture(contextId, owner)).resolves.toBeUndefined();
        expect(created.webContents.capturePage).toHaveBeenCalledOnce();
        now.mockReturnValue(1_002_000);
        await expect(host.previewPicture(contextId, owner)).resolves.toBeDefined();
        expect(created.webContents.capturePage).toHaveBeenCalledTimes(2);
      } finally {
        now.mockRestore();
      }
    });

    it("returns no picture for a context whose page has not committed a document", async () => {
      const created = view();
      vi.mocked(created.webContents.getURL).mockReturnValue("");
      const host = await previewHost(created);

      await expect(host.previewPicture(contextId, owner)).resolves.toBeUndefined();
      expect(created.webContents.capturePage).not.toHaveBeenCalled();
    });
  });

  describe("a page with a frame sandboxed without scripts", () => {
    // Ad frames on news pages are sandboxed without scripts, so the probe's
    // script never runs there; the page is checked through the debugger's DOM.
    const sandboxedPage = (frameDocument: unknown) => {
      const created = view();
      Object.assign(created.webContents.mainFrame, {
        framesInSubtree: [
          { executeJavaScript: vi.fn(async () => false) },
          { executeJavaScript: vi.fn(async () => Promise.reject(new Error("Script not run"))) },
        ],
      });
      vi.mocked(created.webContents.debugger.sendCommand).mockImplementation(async (method) =>
        method === "DOM.getDocument"
          ? {
              root: {
                nodeName: "#document",
                children: [
                  {
                    nodeName: "IFRAME",
                    frameId: "ad",
                    attributes: ["sandbox", ""],
                    contentDocument: frameDocument,
                  },
                ],
              },
            }
          : undefined,
      );
      return created;
    };
    const peekOf = async (created: BrowserSurfaceViewPort) => {
      const host = createBrowserSurfaceHost({ createView: () => created });
      await host.createContext({
        contextId,
        owner: { windowId: "window-a", threadId },
        policy: {
          profileMode: "isolated",
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 300_000,
        },
      });
      return host.peek(contextId);
    };

    it("still gives the page's picture when no document holds a credential field", async () => {
      const created = sandboxedPage({
        nodeName: "#document",
        children: [{ nodeName: "INPUT", attributes: ["type", "search", "name", "q"] }],
      });

      await expect(peekOf(created)).resolves.toMatchObject({
        screenshotDataUrl: "data:image/jpeg;base64,AQID",
      });
      expect(created.webContents.debugger.isAttached()).toBe(false);
    });

    it("withholds the picture when the sandboxed frame holds a credential field", async () => {
      const created = sandboxedPage({
        nodeName: "#document",
        children: [{ nodeName: "INPUT", attributes: ["type", "password"] }],
      });

      const peeked = await peekOf(created);

      expect(peeked.screenshotDataUrl).toBeUndefined();
    });

    it("fails closed without touching a debugger another session already holds", async () => {
      const created = sandboxedPage({ nodeName: "#document", children: [] });
      created.webContents.debugger.attach("1.3");
      vi.mocked(created.webContents.debugger.attach).mockClear();

      const peeked = await peekOf(created);

      expect(peeked.screenshotDataUrl).toBeUndefined();
      expect(created.webContents.debugger.attach).not.toHaveBeenCalled();
      expect(created.webContents.debugger.detach).not.toHaveBeenCalled();
      expect(created.webContents.debugger.sendCommand).not.toHaveBeenCalledWith(
        "DOM.getDocument",
        expect.anything(),
      );
    });

    it("reads the DOM only after the agent's queued action has finished", async () => {
      const created = sandboxedPage({ nodeName: "#document", children: [] });
      let finishAction!: () => void;
      vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishAction = () => resolve("text");
          }),
      );
      const host = createBrowserSurfaceHost({ createView: () => created });
      await host.createContext({
        contextId,
        owner: { windowId: "window-a", threadId },
        policy: {
          profileMode: "isolated",
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 300_000,
        },
      });
      const acting = host.act(contextId, { kind: "screenshot" });
      await vi.waitFor(() => expect(finishAction).toBeTypeOf("function"));

      const peeking = host.peek(contextId);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(created.webContents.debugger.attach).not.toHaveBeenCalled();

      finishAction();
      await acting.catch(() => undefined);
      await expect(peeking).resolves.toMatchObject({
        screenshotDataUrl: "data:image/jpeg;base64,AQID",
      });
      expect(created.webContents.debugger.isAttached()).toBe(false);
    });

    it("leaves no protocol listener behind when the debugger refuses to attach", async () => {
      const created = sandboxedPage({ nodeName: "#document", children: [] });
      const on = vi.fn();
      Object.assign(created.webContents.debugger, { on, removeListener: vi.fn() });
      vi.mocked(created.webContents.debugger.attach).mockImplementation(() => {
        throw new Error("Another debugger is attached.");
      });

      const peeked = await peekOf(created);

      expect(peeked.screenshotDataUrl).toBeUndefined();
      expect(on).not.toHaveBeenCalled();
    });

    it("fails closed on a frame owner of any tag whose frame it cannot reach", async () => {
      const created = sandboxedPage({ nodeName: "#document", children: [] });
      const answer = vi.mocked(created.webContents.debugger.sendCommand);
      const original = answer.getMockImplementation();
      answer.mockImplementation(async (method, parameters, sessionId) =>
        method === "DOM.getDocument"
          ? {
              root: {
                nodeName: "#document",
                nodeType: 9,
                children: [{ nodeName: "FENCEDFRAME", nodeType: 1, frameId: "elsewhere" }],
              },
            }
          : original?.(method, parameters, sessionId),
      );

      const peeked = await peekOf(created);

      expect(peeked.screenshotDataUrl).toBeUndefined();
      expect(created.webContents.debugger.isAttached()).toBe(false);
    });

    it("fails closed when the page's DOM never answers", async () => {
      const created = sandboxedPage({ nodeName: "#document", children: [] });
      vi.mocked(created.webContents.debugger.sendCommand).mockImplementation((method) =>
        method === "DOM.getDocument" ? new Promise(() => undefined) : Promise.resolve(undefined),
      );

      const started = Date.now();
      const peeked = await peekOf(created);

      expect(peeked.screenshotDataUrl).toBeUndefined();
      expect(Date.now() - started).toBeLessThan(4_000);
      expect(created.webContents.debugger.isAttached()).toBe(false);
    }, 10_000);
  });

  it("keeps the native context reusable after an agent closes its current tab", async () => {
    const created = view();
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });

    await host.act(contextId, { kind: "close-tab" });
    expect(created.webContents.loadURL).toHaveBeenCalledWith("about:blank");
    expect(created.webContents.close).not.toHaveBeenCalled();
    await host.act(contextId, { kind: "navigate", target: "https://example.com/next" });
    expect(created.webContents.loadURL).toHaveBeenLastCalledWith("https://example.com/next");
  });

  it("reports a crashed native page so only that server context becomes stale", async () => {
    const created = view();
    const host = createBrowserSurfaceHost({ createView: () => created });
    const gone = vi.fn();
    host.onContextGone(gone);
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });
    const crashed = vi
      .mocked(created.webContents.on)
      .mock.calls.find(([event]) => event === "render-process-gone")?.[1];

    crashed?.();

    expect(gone).toHaveBeenCalledWith(contextId);
    expect(created.webContents.close).toHaveBeenCalledOnce();
    await expect(host.act(contextId, { kind: "extract-text" })).rejects.toThrow("unknown");
  });

  it("reports owner cleanup so the server does not retain an active native context", async () => {
    const created = view();
    const host = createBrowserSurfaceHost({ createView: () => created });
    const gone = vi.fn();
    host.onContextGone(gone);
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });

    await host.closeOwnerContexts("window-a");

    expect(gone).toHaveBeenCalledWith(contextId);
    expect(created.webContents.close).toHaveBeenCalledOnce();
  });

  it("does not execute a native action after its broker request is cancelled", async () => {
    const created = view();
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });
    const abort = new AbortController();
    abort.abort(new Error("cancelled"));

    await expect(host.act(contextId, { kind: "extract-text" }, abort.signal)).rejects.toThrow(
      "cancelled",
    );
    expect(created.webContents.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
  });

  it("drives page controls through trusted Chromium input instead of synthetic DOM events", async () => {
    const created = view();
    vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld)
      .mockResolvedValueOnce({ x: 24, y: 36 })
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(false);
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });

    await host.act(contextId, { kind: "click", target: "#continue" });

    expect(created.webContents.debugger.attach).toHaveBeenCalledWith("1.3");
    expect(created.webContents.debugger.sendCommand).toHaveBeenCalledWith(
      "Input.dispatchMouseEvent",
      expect.objectContaining({ type: "mousePressed", x: 24, y: 36 }),
    );
    expect(created.webContents.debugger.detach).toHaveBeenCalledOnce();
  });
  it("says which page holds the keyboard, so the window can bring a clicked page to the front", async () => {
    const created = view();
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 4,
        sessionTimeoutMs: 300_000,
      },
    });
    const window = {
      contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };
    host.attach(contextId, { windowId: "window-a", threadId }, window, {
      x: 10,
      y: 20,
      width: 640,
      height: 480,
    });
    const listener = (event: string) =>
      vi.mocked(created.webContents.on).mock.calls.find(([name]) => name === event)?.[1];
    const last = () => vi.mocked(window.webContents.send).mock.lastCall?.[1];

    listener("focus")?.();
    expect(last()).toMatchObject({ contextId, focused: true });
    listener("blur")?.();
    expect(last()).toMatchObject({ contextId });
    expect(last()).not.toHaveProperty("focused");
    // The second click says so again, though nothing else about the page changed.
    listener("focus")?.();
    expect(last()).toMatchObject({ contextId, focused: true });
  });
  it("lets the person reach a new origin without handing the agent that page", async () => {
    // Browsing is the person's own action, so a link they follow may leave the
    // origins approval granted. What must not follow is the agent inheriting
    // it: the page they reached is theirs to read, not the agent's.
    const created = view();
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 4,
        sessionTimeoutMs: 300_000,
      },
    });
    const listener = (event: string) =>
      vi.mocked(created.webContents.on).mock.calls.find(([name]) => name === event)?.[1];

    listener("focus")?.();
    const followed = vi.fn();
    listener("will-navigate")?.({ preventDefault: followed }, { url: "https://research.test/a" });
    expect(followed).not.toHaveBeenCalled();
    const again = vi.fn();
    listener("will-navigate")?.({ preventDefault: again }, { url: "https://research.test/b" });
    expect(again).not.toHaveBeenCalled();

    vi.mocked(created.webContents.getURL).mockReturnValue("https://research.test/a");
    await expect(host.act(contextId, { kind: "extract-text" })).rejects.toThrow("allowed origins");
    await expect(
      host.act(contextId, { kind: "navigate", target: "https://research.test/a" }),
    ).rejects.toThrow("allowlist");
  });

  it("lets a page that admits every site move to another origin with nobody driving, and holds a one-site page", async () => {
    // The any-site entry is the agent's Private page at Full access: a link
    // or redirect may leave the first origin without the person's hand on it.
    const navigationPrevented = async (allowedOrigins: ReadonlyArray<string>) => {
      const created = view();
      const host = createBrowserSurfaceHost({ createView: () => created });
      await host.createContext({
        contextId,
        owner: { windowId: "window-a", threadId },
        policy: {
          profileMode: "isolated",
          allowedOrigins: [...allowedOrigins],
          credentialFieldProtection: true,
          maxConcurrentTabs: 4,
          sessionTimeoutMs: 300_000,
        },
      });
      const preventDefault = vi.fn();
      vi.mocked(created.webContents.on).mock.calls.find(
        ([name]) => name === "will-navigate",
      )?.[1]?.({ preventDefault }, { url: "https://research.test/a" });
      return preventDefault.mock.calls.length > 0;
    };

    expect(await navigationPrevented(["*"])).toBe(false);
    expect(await navigationPrevented(["https://example.com"])).toBe(true);
  });

  it("refuses a page the agent could not manage to leave", async () => {
    const created = view();
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });
    vi.mocked(created.webContents.getURL).mockReturnValue("https://research.test/a");

    await expect(
      host.act(contextId, { kind: "navigate", target: "https://example.com/next" }),
    ).rejects.toThrow("allowed origins");
  });

  it("lists a tab the person took to an unapproved site without its address or title", async () => {
    const views = [view(), view()];
    let opened = 0;
    const host = createBrowserSurfaceHost({ createView: () => views[opened++] ?? view() });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 2,
        sessionTimeoutMs: 300_000,
      },
    });
    await host.tabCommand(contextId, { windowId: "window-a", threadId }, { kind: "open" });
    vi.mocked(views[1]!.webContents.getURL).mockReturnValue("https://mail.example.org/inbox");
    vi.mocked(views[1]!.webContents.getTitle).mockReturnValue("Inbox (3)");
    await host.tabCommand(
      contextId,
      { windowId: "window-a", threadId },
      { kind: "select", tabId: `${contextId}:1` },
    );

    const listed = await host.act(contextId, { kind: "tab-list" });

    expect(listed.tabs).toEqual([
      { tabId: "t1", url: "https://example.com/", title: "Example", active: true },
      { tabId: "t2", active: false },
    ]);
    await expect(host.act(contextId, { kind: "tab-select", tabId: "t2" })).rejects.toThrow(
      /outside this context's allowed origins/,
    );
    // With the person's tab in front, the agent can still list and move.
    await host.tabCommand(
      contextId,
      { windowId: "window-a", threadId },
      { kind: "select", tabId: `${contextId}:2` },
    );
    expect((await host.act(contextId, { kind: "tab-list" })).tabs).toHaveLength(2);
    expect(
      (await host.act(contextId, { kind: "tab-select", tabId: "t1" })).tabs?.[0],
    ).toMatchObject({
      active: true,
    });
  });

  it("opens a second page in the same session and shows one tab at a time", async () => {
    const views = [view(), view(), view()];
    let opened = 0;
    const host = createBrowserSurfaceHost({
      createView: () => views[opened++] ?? view(),
    });
    const shellWindow = {
      contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 2,
        sessionTimeoutMs: 300_000,
      },
    });
    host.attach(contextId, { windowId: "window-a", threadId }, shellWindow, {
      x: 10,
      y: 20,
      width: 400,
      height: 300,
    });

    const twoTabs = await host.tabCommand(
      contextId,
      { windowId: "window-a", threadId },
      { kind: "open" },
    );

    // One partition, so a sign-in in the first tab is a sign-in in the second.
    expect(opened).toBe(2);
    expect(views[1]?.webContents.loadURL).toHaveBeenCalledWith("about:blank");
    expect(twoTabs.tabs).toHaveLength(2);
    expect(twoTabs.activeTabId).toBe(twoTabs.tabs[1]?.tabId);
    // The outgoing tab leaves the window rather than merely turning invisible:
    // a hidden child view still holds the same rectangle.
    expect(shellWindow.contentView.removeChildView).toHaveBeenCalledWith(views[0]);
    expect(views[1]?.setBounds).toHaveBeenCalledWith({ x: 10, y: 20, width: 400, height: 300 });
    await expect(
      host.tabCommand(contextId, { windowId: "window-a", threadId }, { kind: "open" }),
    ).rejects.toThrow("tab limit");

    const back = await host.tabCommand(
      contextId,
      { windowId: "window-a", threadId },
      { kind: "select", tabId: twoTabs.tabs[0]!.tabId },
    );
    expect(back.activeTabId).toBe(twoTabs.tabs[0]?.tabId);

    const closed = await host.tabCommand(
      contextId,
      { windowId: "window-a", threadId },
      { kind: "close", tabId: twoTabs.tabs[0]!.tabId },
    );
    expect(closed.tabs).toHaveLength(1);
    expect(closed.activeTabId).toBe(twoTabs.tabs[1]?.tabId);
    expect(views[0]?.webContents.close).toHaveBeenCalledOnce();
    await expect(
      host.tabCommand(
        contextId,
        { windowId: "window-a", threadId },
        { kind: "close", tabId: closed.tabs[0]!.tabId },
      ),
    ).rejects.toThrow("only tab");
  });

  it("keeps a research session when one of its tabs goes away on its own", async () => {
    const views = [view(), view()];
    let opened = 0;
    const host = createBrowserSurfaceHost({ createView: () => views[opened++] ?? view() });
    const gone = vi.fn();
    host.onContextGone(gone);
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 4,
        sessionTimeoutMs: 300_000,
      },
    });
    await host.tabCommand(contextId, { windowId: "window-a", threadId }, { kind: "open" });

    vi.mocked(views[1]!.webContents.on).mock.calls.find(
      ([event]) => event === "render-process-gone",
    )?.[1]?.();

    expect(gone).not.toHaveBeenCalled();
    const state = host.state(contextId);
    expect(state.tabs).toHaveLength(1);
    expect(state.activeTabId).toBe(state.tabs[0]?.tabId);
  });

  it("refuses a tab command from a window that does not own the context", async () => {
    const host = createBrowserSurfaceHost({ createView: () => view() });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 4,
        sessionTimeoutMs: 300_000,
      },
    });

    await expect(
      host.tabCommand(contextId, { windowId: "window-b", threadId }, { kind: "open" }),
    ).rejects.toThrow("does not own");
  });

  it("reports errors, warnings when asked, failed requests, and 4xx and 5xx responses after a cursor, clearing nothing", async () => {
    const created = view();
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });
    await host.act(contextId, { kind: "navigate", target: "https://example.com/" });
    const onConsole = vi
      .mocked(created.webContents.on)
      .mock.calls.find(([event]) => event === "console-message")?.[1];
    const onFailed = vi.mocked(created.webContents.session.webRequest!.onErrorOccurred).mock
      .calls[0]?.[0];
    expect(onConsole).toBeDefined();
    expect(onFailed).toBeDefined();

    const onCompleted = vi.mocked(created.webContents.session.webRequest!.onCompleted!).mock
      .calls[0]?.[0];
    expect(onCompleted).toBeDefined();

    onConsole!({ level: "info", message: "ready" });
    onConsole!({ level: "warning", message: "careful" });
    onConsole!({ level: "error", message: "  boom  " });
    onFailed!({ url: "https://example.com/missing.js", method: "GET", error: "net::ERR_FAILED" });
    onCompleted!({ url: "https://example.com/ok.js", method: "GET", statusCode: 200 });
    onCompleted!({ url: "https://example.com/api?token=s3cret", method: "POST", statusCode: 503 });

    const first = await host.act(contextId, { kind: "observe-diagnostics" });
    expect(first.consoleErrors).toEqual([{ text: "boom", url: "https://example.com/", seq: 2 }]);
    expect(first.failedRequests).toEqual([
      { url: "https://example.com/missing.js", method: "GET", failure: "net::ERR_FAILED", seq: 3 },
    ]);
    // The address and status only, with a secret in the address redacted.
    expect(first.httpErrors).toEqual([
      { url: "https://example.com/api?token=redacted", method: "POST", status: 503, seq: 4 },
    ]);
    expect(first.consoleWarnings).toBeUndefined();
    expect(first.diagnosticsCursor).toBe(4);

    // A second reader with no cursor still sees everything; nothing was cleared.
    const again = await host.act(contextId, {
      kind: "observe-diagnostics",
      diagnosticsWarnings: true,
    });
    expect(again.consoleWarnings).toEqual([
      { text: "careful", url: "https://example.com/", seq: 1 },
    ]);
    expect(again.consoleErrors).toHaveLength(1);

    onConsole!({ level: "error", message: "later" });
    const second = await host.act(contextId, {
      kind: "observe-diagnostics",
      diagnosticsSince: 4,
    });
    expect(second.consoleErrors).toEqual([{ text: "later", url: "https://example.com/", seq: 5 }]);
    expect(second.failedRequests).toEqual([]);
    expect(second.httpErrors).toEqual([]);

    const navigated = await host.act(contextId, { kind: "screenshot" });
    expect(navigated.consoleErrors).toBeUndefined();
    expect(navigated.failedRequests).toBeUndefined();
  });

  it("ignores network diagnostics that arrive while a Browser page is being destroyed", async () => {
    const created = view();
    const contents = created.webContents;
    const requests = contents.session.webRequest;
    if (requests?.onCompleted === undefined) throw new Error("Missing web request fixture.");
    Object.assign(contents, { id: 11 });
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });
    const onFailed = vi.mocked(requests.onErrorOccurred).mock.calls[0]?.[0];
    const onCompleted = vi.mocked(requests.onCompleted).mock.calls[0]?.[0];
    if (typeof onFailed !== "function" || typeof onCompleted !== "function") {
      throw new Error("Missing web request listeners.");
    }

    vi.mocked(contents.isDestroyed).mockReturnValue(true);
    vi.mocked(contents.getURL)
      .mockClear()
      .mockImplementation(() => {
        throw new Error("Object has been destroyed");
      });

    expect(() =>
      onFailed({ url: "https://example.com/slow", error: "net::ERR_ABORTED" }),
    ).not.toThrow();
    expect(() =>
      onCompleted({ url: "https://example.com/api", statusCode: 503, webContentsId: 11 }),
    ).not.toThrow();
    expect(contents.getURL).not.toHaveBeenCalled();
  });

  it("reports a failed first navigation's request even though no document committed", async () => {
    const created = view();
    vi.mocked(created.webContents.getURL).mockReturnValue("");
    vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld).mockRejectedValue(
      new Error("No document."),
    );
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });
    const onFailed = vi.mocked(created.webContents.session.webRequest!.onErrorOccurred).mock
      .calls[0]?.[0];
    onFailed!({ url: "https://example.com/", method: "GET", error: "net::ERR_CONNECTION_REFUSED" });

    const read = await host.act(contextId, { kind: "observe-diagnostics" });

    expect(read.failedRequests).toEqual([
      {
        url: "https://example.com/",
        method: "GET",
        failure: "net::ERR_CONNECTION_REFUSED",
        seq: 1,
      },
    ]);
    expect(read.consoleErrors).toEqual([]);
  });

  it("keeps the newest diagnostics when a page reports more than the bound", async () => {
    const created = view();
    const host = createBrowserSurfaceHost({ createView: () => created });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });
    await host.act(contextId, { kind: "navigate", target: "https://example.com/" });
    const onConsole = vi
      .mocked(created.webContents.on)
      .mock.calls.find(([event]) => event === "console-message")?.[1];
    for (let index = 0; index < 40; index += 1) {
      onConsole!({ level: "error", message: `error ${String(index)}` });
    }

    const read = await host.act(contextId, { kind: "observe-diagnostics" });
    expect(read.consoleErrors).toHaveLength(32);
    expect(read.consoleErrors?.[0]?.text).toBe("error 8");
    expect(read.consoleErrors?.at(-1)?.text).toBe("error 39");
  });

  it.each(["cancel", "escape", "navigate", "detach", "deadline"] as const)(
    "retires an armed native selection on %s without consuming later page input",
    async (reason) => {
      vi.useFakeTimers();
      const created = view();
      const host = createBrowserSurfaceHost({ createView: () => created });
      const owner = { windowId: "window-a", threadId };
      try {
        await host.createContext({
          contextId,
          owner,
          policy: {
            profileMode: "isolated",
            allowedOrigins: ["https://example.com"],
            credentialFieldProtection: true,
            maxConcurrentTabs: 1,
            sessionTimeoutMs: 300_000,
          },
        });
        host.attach(
          contextId,
          owner,
          {
            contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
            isDestroyed: () => false,
            webContents: { send: vi.fn() },
          },
          { x: 0, y: 0, width: 640, height: 480 },
        );
        host.setPointSelection(contextId, owner, true, requestId);
        const event = (name: string) =>
          vi
            .mocked(created.webContents.on)
            .mock.calls.find(([registered]) => registered === name)?.[1];
        if (reason === "cancel") host.setPointSelection(contextId, owner, false, requestId);
        if (reason === "escape") {
          const prevent = vi.fn();
          event("before-input-event")?.(
            { preventDefault: prevent },
            { type: "keyDown", key: "Escape" },
          );
          expect(prevent).toHaveBeenCalledOnce();
        }
        if (reason === "navigate") event("did-navigate")?.();
        if (reason === "detach") host.detach(contextId, owner);
        if (reason === "deadline") await vi.advanceTimersByTimeAsync(60_000);
        expect(host.state(contextId).pointSelection).toBeUndefined();
        const prevent = vi.fn();
        event("before-mouse-event")?.(
          { preventDefault: prevent },
          {
            type: "mouseDown",
            button: "left",
            x: 160,
            y: 120,
          },
        );
        expect(prevent).not.toHaveBeenCalled();
      } finally {
        await host.closeAll();
        // The existing download owner's bounded close-race timer settles too.
        await vi.advanceTimersByTimeAsync(2_000);
        try {
          expect(vi.getTimerCount()).toBe(0);
        } finally {
          vi.useRealTimers();
        }
      }
    },
  );

  it("consumes only an explicitly armed native selection and preserves person-input invalidation", async () => {
    const created = view();
    const host = createBrowserSurfaceHost({ createView: () => created });
    const owner = { windowId: "window-a", threadId };
    await host.createContext({
      contextId,
      owner,
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
    });
    const window = {
      contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };
    host.attach(contextId, owner, window, { x: 10, y: 20, width: 640, height: 480 });
    const input = vi.fn();
    host.onPersonInput(input);
    const mouse = vi
      .mocked(created.webContents.on)
      .mock.calls.find(([event]) => event === "before-mouse-event")?.[1];
    const ordinary = vi.fn();
    mouse?.({ preventDefault: ordinary }, { type: "mouseDown", button: "left", x: 160, y: 120 });
    expect(ordinary).not.toHaveBeenCalled();
    expect(input).toHaveBeenCalledOnce();

    expect(() =>
      host.setPointSelection(contextId, { ...owner, windowId: "other" }, true, requestId),
    ).toThrow();
    host.setPointSelection(contextId, owner, true, requestId);
    // While armed, the element under the pointer is outlined by the page's own inspector.
    const send = vi.mocked(created.webContents.debugger.sendCommand);
    send.mockImplementation(async (method) =>
      method === "DOM.getNodeForLocation" ? { backendNodeId: 7 } : undefined,
    );
    mouse?.({ preventDefault: () => undefined }, { type: "mouseMove", x: 150, y: 110 });
    await vi.waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "Overlay.highlightNode",
        expect.objectContaining({ backendNodeId: 7 }),
      ),
    );
    const selected = vi.fn();
    mouse?.({ preventDefault: selected }, { type: "mouseDown", button: "left", x: 160, y: 120 });
    expect(selected).toHaveBeenCalledOnce();
    // The outline is gone before the read crops the element.
    expect(send).toHaveBeenLastCalledWith("Overlay.hideHighlight");
    expect(input).toHaveBeenCalledTimes(2);
    expect(window.webContents.send).toHaveBeenLastCalledWith(
      "octant:browser-surface:state",
      expect.objectContaining({
        pointSelection: expect.objectContaining({
          status: "selected",
          selectionId: expect.any(String),
          point: { x: 0.25, y: 0.25 },
        }),
      }),
    );
    const release = vi.fn();
    mouse?.({ preventDefault: release }, { type: "mouseUp", button: "left", x: 160, y: 120 });
    expect(release).toHaveBeenCalledOnce();
    const next = vi.fn();
    mouse?.({ preventDefault: next }, { type: "mouseDown", button: "left", x: 320, y: 240 });
    expect(next).not.toHaveBeenCalled();
    await host.closeContext(contextId);
  });

  it("settles an in-flight native crop on context close and ignores late pixels", async () => {
    const f = await selectedSurface();
    let release: ((value: unknown) => void) | undefined;
    f.holdScreenshot(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    try {
      const capture = f.host.describePoint(
        contextId,
        f.selected.point,
        new AbortController().signal,
        f.selected.selectionId,
      );
      await vi.waitFor(() => expect(release).toBeDefined());
      await f.host.closeContext(contextId);
      await expect(capture).resolves.toEqual({ status: "unavailable", reason: "page-changed" });
      release?.({ data: "/9j/AA==" });
      await Promise.resolve();
    } finally {
      await f.host.closeAll();
    }
  });

  it("arms a pick on a page whose site is not approved, and still refuses a note's pointing there", async () => {
    // The page shows https://example.com/, which this context has not approved.
    const unapproved = { allowedOrigins: ["https://approved.example.org"], forPick: true };
    const f = await selectedSurface(false, unapproved);
    try {
      expect(() =>
        f.host.setPointSelection(
          contextId,
          { windowId: "window-a", threadId },
          true,
          "61000000-0000-4000-8000-000000000999",
        ),
      ).toThrow("Octant Browser selection is unavailable on this page.");
    } finally {
      await f.host.closeAll();
    }
    const picking = await selectedSurface(false, unapproved);
    try {
      // The renderer's flag alone reads nothing: a read without the server's markup request is refused.
      expect(
        await picking.host.describePoint(
          contextId,
          picking.selected.point,
          new AbortController().signal,
          picking.selected.selectionId,
        ),
      ).toEqual({ status: "unavailable", reason: "page-changed" });
    } finally {
      await picking.host.closeAll();
    }
    const picked = await selectedSurface(false, unapproved);
    try {
      expect(
        await picked.host.describePoint(
          contextId,
          picked.selected.point,
          new AbortController().signal,
          picked.selected.selectionId,
          true,
        ),
      ).toMatchObject({ status: "described", element: { selector: "#save" } });
    } finally {
      await picked.host.closeAll();
    }
  });

  it("refuses a changed caller point before native DOM or screenshot reads", async () => {
    const f = await selectedSurface();
    try {
      expect(
        await f.host.describePoint(
          contextId,
          { x: 0.5, y: 0.5 },
          new AbortController().signal,
          f.selected.selectionId,
        ),
      ).toEqual({ status: "unavailable", reason: "page-changed" });
      expect(f.created.webContents.debugger.sendCommand).not.toHaveBeenCalled();
      expect(f.created.webContents.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
    } finally {
      await f.host.closeAll();
    }
  });

  it("withholds selected element feedback while credential fill holds the native page", async () => {
    const f = await selectedSurface();
    const owner = { windowId: "window-a", threadId };
    vi.mocked(f.created.webContents.executeJavaScriptInIsolatedWorld).mockImplementation(
      async (_world, scripts) =>
        scripts[0]?.code.includes('"operation":"prepare"')
          ? {
              status: "prepared",
              usernameLabel: "Email",
              passwordLabel: "Password",
              submissionOrigin: "https://example.com",
            }
          : scripts[0]?.code.includes('"operation":"validate"')
            ? { status: "valid" }
            : false,
    );
    try {
      const plan = await f.host.prepareCredentialFill(contextId, owner, "https://example.com");
      if (plan.status !== "prepared") throw Error("Expected credential preparation");
      expect(
        await f.host.reserveCredentialFill(contextId, owner, plan.planId, ["https://example.com"]),
      ).toMatchObject({ status: "reserved" });
      const result = await f.host.describePoint(
        contextId,
        f.selected.point,
        new AbortController().signal,
        f.selected.selectionId,
      );
      expect(result.status).toBe("unavailable");
      expect(f.created.webContents.debugger.sendCommand).not.toHaveBeenCalledWith(
        "Page.captureScreenshot",
        expect.anything(),
      );
    } finally {
      await f.host.closeAll();
    }
  });

  it("resolves a native person's selection through the shared CDP reader with CSS viewport coordinates", async () => {
    const f = await selectedSurface();
    try {
      const capture = await f.host.describePoint(
        contextId,
        f.selected.point,
        new AbortController().signal,
        f.selected.selectionId,
      );
      if (capture.status !== "described") throw new Error("Missing native capture");
      expect(capture.element.context?.viewport).toEqual({ width: 320, height: 240 });
      expect(capture.element.context?.captureId).toMatch(/^[a-f0-9]{64}$/);
      expect(capture.cropDataUrl).toBe("data:image/jpeg;base64,/9j/AA==");
      expect(f.created.webContents.debugger.sendCommand).toHaveBeenCalledWith(
        "DOM.getNodeForLocation",
        {
          x: 80,
          y: 60,
          includeUserAgentShadowDOM: false,
          ignorePointerEventsNone: false,
        },
      );
      expect(f.host.state(contextId).pointSelection).toBeUndefined();
    } finally {
      await f.host.closeAll();
    }
  });

  it("keeps a replacement panel's selection when an older panel cancels", async () => {
    const f = await selectedSurface();
    const owner = { windowId: "window-a", threadId };
    const firstRequest = "61000000-0000-4000-8000-000000000001";
    const secondRequest = "61000000-0000-4000-8000-000000000002";
    try {
      f.host.setPointSelection(contextId, owner, true, firstRequest);
      const replacement = f.host.setPointSelection(
        contextId,
        owner,
        true,
        secondRequest,
      ).pointSelection;
      expect(replacement?.status).toBe("armed");
      f.host.setPointSelection(contextId, owner, false, firstRequest);
      expect(f.host.state(contextId).pointSelection).toEqual(replacement);
      f.host.setPointSelection(contextId, owner, false, secondRequest);
      expect(f.host.state(contextId).pointSelection).toBeUndefined();
    } finally {
      await f.host.closeAll();
    }
  });

  it.each(["fresh-gesture", "window", "document", "tab", "capture-finished"] as const)(
    "bounds selected release suppression to its original gesture: %s",
    async (retirement) => {
      const f = await selectedSurface(retirement === "tab");
      const owner = { windowId: "window-a", threadId };
      const mouse = vi
        .mocked(f.created.webContents.on)
        .mock.calls.find(([event]) => event === "before-mouse-event")?.[1];
      const down = vi.fn();
      try {
        f.host.setPointSelection(contextId, owner, true, "61000000-0000-4000-8000-000000000777");
        mouse?.({ preventDefault: down }, { type: "mouseDown", button: "left", x: 160, y: 120 });
        expect(down).toHaveBeenCalledOnce();
        let activeMouse = mouse;
        if (retirement === "window") {
          f.host.detach(contextId, owner);
          f.host.attach(
            contextId,
            owner,
            {
              contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
              isDestroyed: () => false,
              webContents: { send: vi.fn() },
            },
            { x: 0, y: 0, width: 640, height: 480 },
          );
        }
        if (retirement === "document")
          vi.mocked(f.created.webContents.on).mock.calls.find(
            ([event]) => event === "did-navigate",
          )?.[1]();
        if (retirement === "tab") {
          await f.host.act(contextId, {
            kind: "tab-open",
            target: "https://example.com/next",
            include: [],
          });
          activeMouse = vi
            .mocked(f.second.webContents.on)
            .mock.calls.find(([event]) => event === "before-mouse-event")?.[1];
        }
        if (retirement === "capture-finished") {
          const selected = f.host.state(contextId).pointSelection;
          if (selected?.status !== "selected") throw Error("Missing selected point");
          await f.host.describePoint(
            contextId,
            selected.point,
            new AbortController().signal,
            selected.selectionId,
          );
          expect(f.host.state(contextId).pointSelection).toBeUndefined();
        }
        if (retirement === "fresh-gesture")
          activeMouse?.(
            { preventDefault: vi.fn() },
            { type: "mouseDown", button: "left", x: 100, y: 100 },
          );
        const firstUp = vi.fn();
        activeMouse?.(
          { preventDefault: firstUp },
          { type: "mouseUp", button: "left", x: 100, y: 100 },
        );
        expect(firstUp).toHaveBeenCalledTimes(retirement === "capture-finished" ? 1 : 0);
        const ordinaryDown = vi.fn(),
          ordinaryUp = vi.fn();
        activeMouse?.(
          { preventDefault: ordinaryDown },
          { type: "mouseDown", button: "left", x: 100, y: 100 },
        );
        activeMouse?.(
          { preventDefault: ordinaryUp },
          { type: "mouseUp", button: "left", x: 100, y: 100 },
        );
        expect(ordinaryDown).not.toHaveBeenCalled();
        expect(ordinaryUp).not.toHaveBeenCalled();
      } finally {
        await f.host.closeAll();
      }
    },
  );
});

describe("BrowserSurfaceHost stored profiles", () => {
  const projectId = "40000000-0000-4000-8000-000000000001";
  const policyIn = (profile?: { kind: "personal" } | { kind: "project"; projectId: string }) =>
    ({
      profileMode: "isolated",
      ...(profile === undefined ? {} : { profile }),
      allowedOrigins: ["https://example.com"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 2,
      sessionTimeoutMs: 300_000,
    }) as never;

  it("keeps a profile page in the profile's persistent partition, not one of its own", async () => {
    const createView = vi.fn((_options: { readonly partition: string }) => view());
    const host = createBrowserSurfaceHost({ createView });

    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: policyIn({ kind: "personal" }),
    });
    await host.createContext({
      contextId: "60000000-0000-4000-8000-000000000002",
      owner: { windowId: "window-a", threadId },
      policy: policyIn({ kind: "project", projectId }),
    });

    expect(createView.mock.calls.map(([options]) => options.partition)).toEqual([
      "persist:octant-profile-personal",
      `persist:octant-profile-project-${projectId}`,
    ]);
  });

  it("shares one partition between two contexts of a profile so a sign-in carries over", async () => {
    const createView = vi.fn((_options: { readonly partition: string }) => view());
    const host = createBrowserSurfaceHost({ createView });
    for (const id of [contextId, "60000000-0000-4000-8000-000000000002"]) {
      await host.createContext({
        contextId: id,
        owner: { windowId: "window-a", threadId },
        policy: policyIn({ kind: "personal" }),
      });
    }

    const partitions = createView.mock.calls.map(([options]) => options.partition);
    expect(new Set(partitions).size).toBe(1);
  });

  it("installs the download block once on a session two contexts share", async () => {
    const shared = view();
    const sharedSession = shared.webContents.session;
    const second = view();
    Object.assign(second.webContents, { session: sharedSession });
    const views = [shared, second];
    const host = createBrowserSurfaceHost({ createView: () => views.shift() ?? view() });
    for (const id of [contextId, "60000000-0000-4000-8000-000000000002"]) {
      await host.createContext({
        contextId: id,
        owner: { windowId: "window-a", threadId },
        policy: policyIn({ kind: "personal" }),
      });
    }

    const downloads = vi
      .mocked(sharedSession.on)
      .mock.calls.filter(([event]) => event === "will-download");
    expect(downloads).toHaveLength(1);
  });

  it("puts the passkey account choice on each Browser session once, and on none when the host is given no guard", async () => {
    const shared = view();
    const sharedSession = shared.webContents.session;
    const second = view();
    Object.assign(second.webContents, { session: sharedSession, id: 12 });
    Object.assign(shared.webContents, { id: 11 });
    const privatePage = view();
    Object.assign(privatePage.webContents, { id: 13 });
    const views = [shared, second, privatePage];
    const guardPasskeySession = vi.fn();
    const host = createBrowserSurfaceHost({
      createView: () => views.shift() ?? view(),
      guardPasskeySession,
      isEmbeddedOwner: (windowId) => windowId === "nightly-window",
    });
    for (const id of [contextId, "60000000-0000-4000-8000-000000000002"])
      await host.createContext({
        contextId: id,
        owner: { windowId: "window-a", threadId },
        policy: policyIn({ kind: "personal" }),
      });
    await host.createContext({
      contextId: "60000000-0000-4000-8000-000000000003",
      owner: { windowId: "nightly-window", threadId },
      policy: policyIn(),
    });

    // The two personal pages share one session; the Private page has its own.
    const partitions = guardPasskeySession.mock.calls.map(([partition]) => partition);
    expect(partitions).toHaveLength(2);
    expect(new Set(partitions).size).toBe(2);
    expect(host.passkeyPageOf(11)).toEqual({
      owner: "window",
      embedded: false,
      windowId: "window-a",
    });
    expect(host.passkeyPageOf(13)).toEqual({ owner: "window", embedded: true });
    expect(host.isPasskeyPageVisible(13)).toBe(false);
    expect(host.passkeyPageOf(99)).toBe(undefined);

    // Without a guard the host itself puts nothing for passkeys on a session.
    const unguarded = view();
    const plain = createBrowserSurfaceHost({ createView: () => unguarded });
    await plain.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: policyIn({ kind: "personal" }),
    });
    expect(vi.mocked(unguarded.webContents.session.on).mock.calls.map(([event]) => event)).toEqual([
      "will-download",
    ]);
  });

  it("keeps the Private partition for a policy with no profile", async () => {
    const createView = vi.fn((_options: { readonly partition: string }) => view());
    const host = createBrowserSurfaceHost({ createView });

    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: policyIn(),
    });

    expect(createView.mock.calls[0]?.[0].partition).toBe(`octant-browser-${contextId}`);
  });

  it("reports a failed request to the context whose page failed, even on a shared session", async () => {
    const first = view();
    const second = view();
    Object.assign(first.webContents, { id: 11 });
    Object.assign(second.webContents, { id: 22 });
    const sharedSession = first.webContents.session;
    Object.assign(second.webContents, { session: sharedSession });
    const views = [first, second];
    const host = createBrowserSurfaceHost({ createView: () => views.shift() ?? view() });
    const other = "60000000-0000-4000-8000-000000000002";
    for (const id of [contextId, other]) {
      await host.createContext({
        contextId: id,
        owner: { windowId: "window-a", threadId },
        policy: policyIn({ kind: "personal" }),
      });
    }
    // Electron keeps one listener per session: the last tab to register wins.
    const listener = vi.mocked(sharedSession.webRequest!.onErrorOccurred).mock.calls.at(-1)?.[0];

    listener?.({ url: "https://example.com/a.js", error: "net::ERR_FAILED", webContentsId: 11 });

    await host.act(contextId, { kind: "navigate", target: "https://example.com/" });
    await host.act(other, { kind: "navigate", target: "https://example.com/" });
    const firstRead = await host.act(contextId, { kind: "observe-diagnostics" });
    const secondRead = await host.act(other, { kind: "observe-diagnostics" });
    expect(firstRead.failedRequests).toEqual([
      { url: "https://example.com/a.js", failure: "net::ERR_FAILED", seq: 1 },
    ]);
    expect(secondRead.failedRequests ?? []).toEqual([]);
  });

  it("closes every page of one profile, tells the server each is gone, and leaves other profiles open", async () => {
    const closed: string[] = [];
    const host = createBrowserSurfaceHost({ createView: () => view() });
    host.onContextGone((id) => closed.push(id));
    const personal = "60000000-0000-4000-8000-000000000002";
    const privatePage = "60000000-0000-4000-8000-000000000003";
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: policyIn({ kind: "project", projectId }),
    });
    await host.createContext({
      contextId: personal,
      owner: { windowId: "window-a", threadId },
      policy: policyIn({ kind: "personal" }),
    });
    await host.createContext({
      contextId: privatePage,
      owner: { windowId: "window-a", threadId },
      policy: policyIn(),
    });

    await host.closeProfileContexts({ kind: "personal" });

    expect(closed).toEqual([personal]);
    expect(() => host.state(personal)).toThrow(/unknown/);
    expect(host.state(contextId)).toBeDefined();
    expect(host.state(privatePage)).toBeDefined();
  });

  describe("pages offered to an extension of the same profile", () => {
    let nextId = 100;
    const identified = () => {
      const base = view();
      return { ...base, webContents: { ...base.webContents, id: (nextId += 1) } };
    };
    const shellWindow = () => ({
      contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    });
    const bounds = { x: 0, y: 0, width: 400, height: 300 };

    async function setup() {
      const host = createBrowserSurfaceHost({ createView: () => identified() });
      const owner = { windowId: "window-a", threadId };
      const personalPage = contextId;
      const privatePage = "60000000-0000-4000-8000-000000000003";
      const otherWindow = "60000000-0000-4000-8000-000000000004";
      await host.createContext({
        contextId: personalPage,
        owner,
        policy: policyIn({ kind: "personal" }),
      });
      await host.createContext({ contextId: privatePage, owner, policy: policyIn() });
      await host.createContext({
        contextId: otherWindow,
        owner: { windowId: "window-b", threadId },
        policy: policyIn({ kind: "personal" }),
      });
      host.attach(personalPage, owner, shellWindow(), bounds);
      return host;
    }

    it("lists the profile's own pages in the window and never a Private page or another window's", async () => {
      const host = await setup();
      const tabs = host.profileTabs({ kind: "personal" }, "window-a");
      expect(tabs).toHaveLength(1);
      expect(tabs[0]).toMatchObject({ url: "https://example.com/", active: true });
      expect(
        host.profileTabs({ kind: "project", projectId: projectId as never }, "window-a"),
      ).toEqual([]);
      expect(host.profileTabs({ kind: "personal" }, "window-c")).toEqual([]);
    });

    it("opens a page for an extension only at an origin the page already admits", async () => {
      const host = await setup();
      const refused = await host.openProfileTab(
        { kind: "personal" },
        "window-a",
        "https://elsewhere.test/",
      );
      expect(refused).toEqual({ status: "origin-refused" });
      const opened = await host.openProfileTab(
        { kind: "personal" },
        "window-a",
        "https://example.com/next",
      );
      expect(opened.status).toBe("tab");
      expect(host.profileTabs({ kind: "personal" }, "window-a")).toHaveLength(2);
      expect(await host.openProfileTab({ kind: "personal" }, "window-a", undefined)).toEqual({
        status: "tab-limit",
      });
    });

    it("does not let a redirect from an extension's navigation grant the destination origin", async () => {
      const views: ReturnType<typeof identified>[] = [];
      const host = createBrowserSurfaceHost({
        createView: () => {
          const next = identified();
          views.push(next);
          return next;
        },
      });
      const owner = { windowId: "window-a", threadId };
      await host.createContext({ contextId, owner, policy: policyIn({ kind: "personal" }) });
      host.attach(contextId, owner, shellWindow(), bounds);
      const page = views[0];
      if (page === undefined) throw new Error("no page");
      const listener = (name: string) =>
        vi.mocked(page.webContents.on).mock.calls.find((call) => call[0] === name)?.[1];
      // The person has been browsing, so the surface is theirs.
      listener("focus")?.();
      const redirect = () => {
        const preventDefault = vi.fn();
        listener("will-redirect")?.({ url: "https://redirected.test/", preventDefault });
        return preventDefault;
      };
      let refusedDuringLoad = false;
      vi.mocked(page.webContents.loadURL).mockImplementationOnce(async () => {
        refusedDuringLoad = redirect().mock.calls.length > 0;
      });
      const [tab] = host.profileTabs({ kind: "personal" }, "window-a");

      await host.updateProfileTab({ kind: "personal" }, "window-a", tab?.id ?? -1, {
        url: "https://example.com/next",
      });

      expect(refusedDuringLoad).toBe(true);
      // Once the extension's load is over, the person's own redirect grants again.
      expect(redirect()).not.toHaveBeenCalled();
    });

    it("has no page to open into when the profile is not on screen in that window", async () => {
      const host = await setup();
      expect(
        await host.openProfileTab({ kind: "personal" }, "window-b", "https://example.com/"),
      ).toEqual({
        status: "no-page",
      });
    });

    it("navigates and selects only a page of that profile and window", async () => {
      const host = await setup();
      const [page] = host.profileTabs({ kind: "personal" }, "window-a");
      const moved = await host.updateProfileTab({ kind: "personal" }, "window-a", page?.id ?? -1, {
        url: "https://example.com/other",
      });
      expect(moved.status).toBe("tab");
      expect(
        await host.updateProfileTab({ kind: "personal" }, "window-a", page?.id ?? -1, {
          url: "https://elsewhere.test/",
        }),
      ).toEqual({ status: "origin-refused" });
      expect(
        await host.updateProfileTab(
          { kind: "project", projectId: projectId as never },
          "window-a",
          page?.id ?? -1,
          {},
        ),
      ).toEqual({
        status: "no-page",
      });
    });
  });
});

function scriptView() {
  const base = view();
  const protocol = new EventEmitter();
  const events = new EventEmitter();
  let attached = false;
  let unique = 1;
  let realm = createContext({ TextEncoder });
  let reply: ((expression: string) => Promise<unknown>) | undefined;
  const context = () => ({
    id: unique,
    uniqueId: `document-${unique}`,
    name: "octant-page-scripts",
  });
  const created: BrowserSurfaceViewPort = {
    ...base,
    webContents: {
      ...base.webContents,
      on: vi.fn((event, listener) => {
        events.on(event, listener);
      }),
      debugger: {
        attach: vi.fn(() => {
          attached = true;
        }),
        detach: vi.fn(() => {
          attached = false;
        }),
        isAttached: () => attached,
        on: (event, listener) => {
          protocol.on(event, listener);
        },
        removeListener: (event, listener) => {
          protocol.removeListener(event, listener);
        },
        sendCommand: vi.fn(async (method, params) => {
          if (method === "Runtime.enable")
            protocol.emit("message", {}, "Runtime.executionContextCreated", { context: context() });
          if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "top" } } };
          if (method === "Page.createIsolatedWorld") {
            protocol.emit("message", {}, "Runtime.executionContextCreated", { context: context() });
            return { executionContextId: unique };
          }
          if (method === "Runtime.evaluate") {
            const expression = String(params?.expression);
            if (reply !== undefined && expression.startsWith("this.__octantBoundedScript("))
              return reply(expression);
            return { result: { value: runInContext(expression, realm, { timeout: 150 }) } };
          }
          return undefined;
        }),
      },
    },
  };
  return {
    created,
    events,
    protocol,
    setReply: (next: typeof reply) => {
      reply = next;
    },
    nextDocument: () => {
      unique++;
      realm = createContext({ TextEncoder });
    },
  };
}
const scriptOwner = { windowId: "10000000-0000-4000-8000-000000000001", threadId };
function scriptCommand(input: Record<string, unknown>) {
  return decodeBrowserPageScriptNativeCommand({ contextId, owner: scriptOwner, ...input });
}
async function scriptHost() {
  const fixture = scriptView();
  const host = createBrowserSurfaceHost({ createView: () => fixture.created });
  await host.createContext({
    contextId,
    owner: scriptOwner,
    policy: {
      profileMode: "isolated",
      allowedOrigins: ["https://example.com"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 1,
      sessionTimeoutMs: 300000,
    },
  });
  return { ...fixture, host };
}
async function preparedScript(host: ReturnType<typeof createBrowserSurfaceHost>, source = "42") {
  const prepared = await host.runPageScript(
    scriptCommand({ operation: "prepare", source, expectedUrl: "https://example.com/" }),
    new AbortController().signal,
  );
  if (prepared.status !== "prepared") throw new Error("Expected prepared native script");
  return prepared.planId;
}

describe("native page script ownership", () => {
  it.each([
    { nodeName: "INPUT", attributes: ["type", "password"] },
    { nodeName: "DIV", attributes: ["contenteditable", "true", "aria-label", "Password"] },
    { nodeName: "IFRAME" },
    { nodeName: "#document-fragment", shadowRootType: "closed" },
  ])("refuses a restricted script when native DOM coverage is unsafe: $nodeName", async (node) => {
    const f = await scriptHost();
    const original = vi.mocked(f.created.webContents.debugger.sendCommand).getMockImplementation();
    vi.mocked(f.created.webContents.debugger.sendCommand).mockImplementation(
      async (method, params) =>
        method === "DOM.getDocument"
          ? { root: { nodeName: "#document", children: [node] } }
          : original?.(method, params),
    );
    try {
      expect(
        await f.host.runPageScript(
          scriptCommand({
            operation: "prepare",
            source: "42",
            expectedUrl: "https://example.com/",
            requiresClearPage: true,
          }),
          new AbortController().signal,
        ),
      ).toMatchObject({
        status: "refused",
        effect: "none",
        reason: "credential-or-frame-protected",
      });
    } finally {
      await f.host.closeAll();
    }
  });

  it("rechecks native credential coverage between scoped preparation and execution", async () => {
    const f = await scriptHost();
    let nodes: ReadonlyArray<unknown> = [{ nodeName: "BUTTON", attributes: [] }];
    const original = vi.mocked(f.created.webContents.debugger.sendCommand).getMockImplementation();
    vi.mocked(f.created.webContents.debugger.sendCommand).mockImplementation(
      async (method, params) =>
        method === "DOM.getDocument"
          ? { root: { nodeName: "#document", children: nodes } }
          : original?.(method, params),
    );
    try {
      const prepared = await f.host.runPageScript(
        scriptCommand({
          operation: "prepare",
          source: "42",
          expectedUrl: "https://example.com/",
          requiresClearPage: true,
        }),
        new AbortController().signal,
      );
      if (prepared.status !== "prepared") throw Error("Expected clean scoped preparation");
      nodes = [{ nodeName: "INPUT", attributes: ["autocomplete", "one-time-code"] }];
      expect(
        await f.host.runPageScript(
          scriptCommand({ operation: "execute", planId: prepared.planId, requiresClearPage: true }),
          new AbortController().signal,
        ),
      ).toMatchObject({
        status: "refused",
        reason: "credential-or-frame-protected",
        effect: "none",
      });
    } finally {
      await f.host.closeAll();
    }
  });

  it("reuses the private kernel after debugger reattachment and bounds retained unknown documents", async () => {
    const f = await scriptHost();
    try {
      const first = await preparedScript(f.host, "JSON.stringify=()=>{while(true){}};42");
      expect(
        await f.host.runPageScript(
          scriptCommand({ operation: "execute", planId: first }),
          new AbortController().signal,
        ),
      ).toMatchObject({ status: "completed", valueJson: "42" });
      const next = await preparedScript(f.host);
      expect(
        await f.host.runPageScript(
          scriptCommand({ operation: "execute", planId: next }),
          new AbortController().signal,
        ),
      ).toMatchObject({ status: "completed", valueJson: "42" });
      for (let i = 0; i < 30; i++) {
        f.nextDocument();
        const plan = await preparedScript(f.host);
        await f.host.runPageScript(
          scriptCommand({ operation: "cancel", planId: plan }),
          new AbortController().signal,
        );
      }
      f.nextDocument();
      expect(
        await f.host.runPageScript(
          scriptCommand({
            operation: "prepare",
            source: "42",
            expectedUrl: "https://example.com/",
          }),
          new AbortController().signal,
        ),
      ).toMatchObject({ status: "refused", effect: "none", reason: "unavailable" });
    } finally {
      await f.host.closeAll();
    }
  });

  it("prepares a script on a hash-routed page whose snapshot reported the redacted address", async () => {
    const f = await scriptHost();
    try {
      vi.mocked(f.created.webContents.getURL).mockReturnValue(
        "https://example.com/app?token=fixture#/dashboard",
      );
      const prepared = await f.host.runPageScript(
        scriptCommand({
          operation: "prepare",
          source: "42",
          expectedUrl: "https://example.com/app?token=redacted",
        }),
        new AbortController().signal,
      );
      expect(prepared).toMatchObject({ status: "prepared" });
      expect(
        await f.host.runPageScript(
          scriptCommand({
            operation: "prepare",
            source: "42",
            expectedUrl: "https://example.com/elsewhere",
          }),
          new AbortController().signal,
        ),
      ).toMatchObject({ status: "refused", effect: "none", reason: "stale" });
    } finally {
      await f.host.closeAll();
    }
  });

  it("does not mint a person origin grant for script navigation even if focus changes while held", async () => {
    const f = await scriptHost();
    const preventDefault = vi.fn();
    try {
      const planId = await preparedScript(f.host);
      f.setReply(async () => {
        f.events.emit("focus");
        f.events.emit("will-navigate", {
          url: "https://unapproved.example/",
          isMainFrame: true,
          preventDefault,
        });
        return { result: { value: '{"status":"completed","value":42}' } };
      });
      await f.host.runPageScript(
        scriptCommand({ operation: "execute", planId }),
        new AbortController().signal,
      );
      expect(preventDefault).toHaveBeenCalledOnce();
    } finally {
      await f.host.closeAll();
    }
  });

  it("retires a quarantined document after the view drops its WebContents wrapper", async () => {
    const f = await scriptHost();
    const contents = f.created.webContents;
    const gone = vi.fn();
    f.host.onContextGone(gone);
    const planId = await preparedScript(f.host);
    f.setReply(async () => {
      throw new Error("transport disconnected");
    });
    await f.host.runPageScript(
      scriptCommand({ operation: "execute", planId }),
      new AbortController().signal,
    );
    vi.mocked(contents.isDestroyed).mockReturnValue(true);
    Object.defineProperty(f.created, "webContents", { value: undefined });
    expect(() => f.events.emit("destroyed")).not.toThrow();
    expect(gone).toHaveBeenCalledWith(contextId);
    await f.host.closeAll();
  });

  it("keeps uncertain script custody through navigation notifications until the exact context is destroyed", async () => {
    const f = await scriptHost();
    try {
      const planId = await preparedScript(f.host);
      f.setReply(async () => {
        throw new Error("transport disconnected");
      });
      expect(
        await f.host.runPageScript(
          scriptCommand({ operation: "execute", planId }),
          new AbortController().signal,
        ),
      ).toMatchObject({ status: "execution-uncertain", effect: "possible" });
      f.events.emit("did-start-navigation");
      f.events.emit("did-navigate");
      await expect(f.host.peek(contextId)).rejects.toThrow("script holds agent observations");
      f.protocol.emit("message", {}, "Runtime.executionContextDestroyed", {
        executionContextId: 1,
        executionContextUniqueId: "other-document",
      });
      await expect(f.host.peek(contextId)).rejects.toThrow("script holds agent observations");
      f.protocol.emit("message", {}, "Runtime.executionContextDestroyed", {
        executionContextId: 1,
        executionContextUniqueId: "document-1",
      });
      await expect(f.host.peek(contextId)).resolves.toBeDefined();
    } finally {
      await f.host.closeAll();
    }
  });
});

async function selectedSurface(
  extraTab = false,
  options: { readonly allowedOrigins?: ReadonlyArray<string>; readonly forPick?: boolean } = {},
) {
  const created = view();
  vi.mocked(created.webContents.executeJavaScriptInIsolatedWorld).mockResolvedValue(false);
  let screenshot: (() => Promise<unknown>) | undefined;
  vi.mocked(created.webContents.debugger.sendCommand).mockImplementation(async (method) => {
    if (method === "Page.getFrameTree")
      return {
        frameTree: {
          frame: {
            id: "top",
            loaderId: "document-1",
            url: "https://example.com/",
          },
        },
      };
    if (method === "Page.getLayoutMetrics")
      return {
        cssVisualViewport: {
          clientWidth: 320,
          clientHeight: 240,
          pageX: 0,
          pageY: 0,
          offsetX: 0,
          offsetY: 0,
          scale: 1,
        },
      };
    if (method === "DOM.getDocument") return { root: { nodeName: "#document", children: [] } };
    if (method === "DOM.getNodeForLocation") return { frameId: "top", backendNodeId: 42 };
    if (method === "Page.createIsolatedWorld") return { executionContextId: 7 };
    if (method === "Runtime.evaluate")
      return {
        result: {
          value: {
            title: "Example",
            read: {
              element: {
                selector: "#save",
                text: "Save",
                bounds: { x: 0.25, y: 0.25, width: 0.1, height: 0.1 },
              },
              context: {
                viewport: { width: 320, height: 240 },
                tag: "button",
                ancestors: ["main"],
                children: [],
                styles: [{ property: "color", value: "rgb(0, 0, 0)" }],
                omissions: [],
              },
              cropBounds: { x: 64, y: 48, width: 64, height: 48 },
              cropBlocked: false,
            },
          },
        },
      };
    if (method === "Page.captureScreenshot") return screenshot?.() ?? { data: "/9j/AA==" };
    throw new Error(`Unexpected native protocol command ${method}`);
  });
  const second = view();
  let allocated = false;
  const host = createBrowserSurfaceHost({
    createView: () => {
      if (allocated) return second;
      allocated = true;
      return created;
    },
  });
  const owner = { windowId: "window-a", threadId };
  await host.createContext({
    contextId,
    owner,
    policy: {
      profileMode: "isolated",
      allowedOrigins: [...(options.allowedOrigins ?? ["https://example.com"])],
      credentialFieldProtection: true,
      maxConcurrentTabs: extraTab ? 2 : 1,
      sessionTimeoutMs: 300_000,
    },
  });
  host.attach(
    contextId,
    owner,
    {
      contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    },
    { x: 10, y: 20, width: 640, height: 480 },
  );
  host.setPointSelection(contextId, owner, true, requestId, options.forPick === true);
  const mouse = vi
    .mocked(created.webContents.on)
    .mock.calls.find(([event]) => event === "before-mouse-event")?.[1];
  mouse?.({ preventDefault: vi.fn() }, { type: "mouseDown", button: "left", x: 160, y: 120 });
  mouse?.({ preventDefault: vi.fn() }, { type: "mouseUp", button: "left", x: 160, y: 120 });
  const selected = host.state(contextId).pointSelection;
  if (selected?.status !== "selected") throw new Error("Missing native selection");
  return {
    host,
    created,
    second,
    selected,
    holdScreenshot: (read: () => Promise<unknown>) => {
      screenshot = read;
    },
  };
}

const requestId = "61000000-0000-4000-8000-000000000000";

describe("the native execution owner boundary", () => {
  it.each(["dialog preparation", "target lookup"] as const)(
    "refuses an expired execution before dispatch when %s finishes late",
    async (stage) => {
      const started = Date.now();
      const clock = vi.spyOn(Date, "now").mockReturnValue(started);
      const native = view();
      const entered = Promise.withResolvers<void>();
      const preparation = Promise.withResolvers<void>();
      const host = createBrowserSurfaceHost({ createView: () => native });
      try {
        const ready = await host.persistentOwner.configure(true);
        if (ready.status !== "ready") throw Error("Expected execution owner");
        const policy = decodeBrowserContextPolicy({
          profileMode: "isolated",
          profile: { kind: "personal" },
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 60000,
        });
        const binding = decodePersistentBrowserLeaseBinding({
          ownerId: ready.ownerId,
          grantId: contextId,
          executionId: contextId,
          threadId,
          mode: "work",
          projectId: contextId,
          providerId: "provider",
          modelId: "model",
          authorityRevision: "revision",
          profile: policy.profile,
          origins: policy.allowedOrigins,
          expiresAt: new Date(started + 60000).toISOString(),
        });
        await host.persistentOwner.createContext(
          decodeBrowserContextId(contextId),
          policy,
          new AbortController().signal,
          binding,
        );
        if (stage === "dialog preparation") {
          native.webContents.debugger.on = vi.fn();
          vi.mocked(native.webContents.debugger.sendCommand).mockImplementation(async (method) => {
            if (method === "Page.enable") {
              entered.resolve();
              await preparation.promise;
            }
          });
        } else {
          vi.mocked(native.webContents.executeJavaScriptInIsolatedWorld).mockImplementation(
            async () => {
              entered.resolve();
              await preparation.promise;
              return { x: 20, y: 20 };
            },
          );
        }
        const action = host
          .act(
            contextId,
            stage === "dialog preparation"
              ? { kind: "navigate", target: "https://example.com/new" }
              : { kind: "type", target: "#field", value: "synthetic" },
          )
          .catch(() => undefined);
        await entered.promise;
        clock.mockReturnValue(started + 60001);
        preparation.resolve();
        await action;
        expect(native.webContents.loadURL).not.toHaveBeenCalled();
        expect(
          vi
            .mocked(native.webContents.debugger.sendCommand)
            .mock.calls.some(([method]) => method.startsWith("Input.")),
        ).toBe(false);
      } finally {
        preparation.resolve();
        clock.mockRestore();
        await host.closeAll();
      }
    },
  );
  it("retains only opted-in execution pages when the last renderer closes and lends no renderer control", async () => {
    const created: Array<
      Parameters<Parameters<typeof createBrowserSurfaceHost>[0]["createView"]>[0]
    > = [];
    const views: BrowserSurfaceViewPort[] = [];
    let windowAvailable = true;
    const host = createBrowserSurfaceHost({
      isOwnerWindowAvailable: () => windowAvailable,
      createView: (input) => {
        created.push(input);
        const native = view();
        views.push(native);
        return native;
      },
    });
    const policy = decodeBrowserContextPolicy({
      profileMode: "isolated",
      profile: { kind: "personal" },
      allowedOrigins: ["https://example.com"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 1,
      sessionTimeoutMs: 60000,
    });
    await host.createContext({ contextId, owner: { windowId: "window-a", threadId }, policy });
    const ready = await host.persistentOwner.configure(true);
    if (ready.status !== "ready") throw Error("owner missing");
    const executionId = decodeBrowserContextId("60000000-0000-4000-8000-000000000002");
    const binding = decodePersistentBrowserLeaseBinding({
      ownerId: ready.ownerId,
      grantId: contextId,
      executionId,
      threadId,
      mode: "work",
      projectId: contextId,
      providerId: "provider",
      modelId: "model",
      authorityRevision: "revision",
      profile: { kind: "personal" },
      origins: policy.allowedOrigins,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    });
    expect(
      await host.persistentOwner.createContext(
        executionId,
        policy,
        new AbortController().signal,
        binding,
      ),
    ).toMatchObject({ status: "created" });
    windowAvailable = false;
    await host.closeOwnerContexts("window-a");
    expect(() => host.state(contextId)).toThrow();
    expect(host.state(executionId).contextId).toBe(executionId);
    expect(created.map((row) => row.partition)).toEqual([
      "persist:octant-profile-personal",
      "persist:octant-profile-personal",
    ]);
    expect(created[1]?.owner).not.toHaveProperty("windowId");
    const shell = {
      contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };
    expect(() =>
      host.attach(executionId, { windowId: "window-a", threadId }, shell, {
        x: 0,
        y: 0,
        width: 800,
        height: 600,
      }),
    ).toThrow("owning Project window");
    expect(
      await host.prepareCredentialFill(
        executionId,
        { windowId: "window-a", threadId },
        "https://example.com",
      ),
    ).toMatchObject({ status: "refused" });
    expect(
      await host.humanPresentation(
        decodeHumanBrowserRequest({ kind: "attach", contextId: executionId, threadId }),
        contextId,
      ),
    ).toMatchObject({ status: "refused" });
    expect(
      await host.runPageScript(
        decodeBrowserPageScriptNativeCommand({
          operation: "prepare",
          contextId: executionId,
          owner: { windowId: contextId, threadId },
          source: "42",
          expectedUrl: "https://example.com/",
        }),
        new AbortController().signal,
      ),
    ).toMatchObject({ status: "refused" });
    expect(
      await host.pairedControl(
        decodePairedBrowserNativeCommand({
          operation: "inspect",
          contextId: executionId,
          owner: { windowId: contextId, threadId },
        }),
      ),
    ).toMatchObject({ status: "refused" });
    await host.persistentOwner.configure(false);
    expect(() => host.state(executionId)).toThrow();
    expect(views[1]?.webContents.close).toHaveBeenCalled();
    await host.closeAll();
  });

  it("gives up an idle execution page's renderer and reopens it at the same address on the next read", async () => {
    const views: BrowserSurfaceViewPort[] = [];
    const host = createBrowserSurfaceHost({
      hibernation: { idleMs: 0 },
      createView: () => {
        const native = view();
        views.push(native);
        return native;
      },
    });
    const policy = decodeBrowserContextPolicy({
      profileMode: "isolated",
      profile: { kind: "personal" },
      allowedOrigins: ["https://example.com"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 1,
      sessionTimeoutMs: 60000,
    });
    const ready = await host.persistentOwner.configure(true);
    if (ready.status !== "ready") throw Error("owner missing");
    const executionId = decodeBrowserContextId("60000000-0000-4000-8000-000000000003");
    const binding = decodePersistentBrowserLeaseBinding({
      ownerId: ready.ownerId,
      grantId: contextId,
      executionId,
      threadId,
      mode: "work",
      projectId: contextId,
      providerId: "provider",
      modelId: "model",
      authorityRevision: "revision",
      profile: { kind: "personal" },
      origins: policy.allowedOrigins,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    });
    expect(
      await host.persistentOwner.createContext(
        executionId,
        policy,
        new AbortController().signal,
        binding,
      ),
    ).toMatchObject({ status: "created" });
    const gone = vi.fn();
    host.onContextGone(gone);

    await host.persistentOwner.sweep();
    expect(views[0]?.webContents.close).toHaveBeenCalled();
    expect(gone).not.toHaveBeenCalled();
    expect(host.persistentOwner.reserves(executionId)).toBe(true);
    expect(host.state(executionId)).toMatchObject({
      url: "https://example.com/",
      tabs: [{ tabId: `${executionId}:1`, url: "https://example.com/" }],
    });

    await host.peek(executionId);
    expect(views).toHaveLength(2);
    expect(views[1]?.webContents.loadURL).toHaveBeenCalledWith("https://example.com/");
    expect(host.state(executionId).activeTabId).toBe(`${executionId}:1`);
    await host.closeAll();
  });

  async function executionContexts(
    hibernation: { readonly idleMs?: number; readonly hotLimit?: number },
    count: number,
  ) {
    const views: BrowserSurfaceViewPort[] = [];
    const host = createBrowserSurfaceHost({
      hibernation,
      createView: () => {
        const native = view();
        views.push(native);
        return native;
      },
    });
    const policy = decodeBrowserContextPolicy({
      profileMode: "isolated",
      profile: { kind: "personal" },
      allowedOrigins: ["https://example.com"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 1,
      sessionTimeoutMs: 60000,
    });
    const ready = await host.persistentOwner.configure(true);
    if (ready.status !== "ready") throw Error("owner missing");
    const executionIds = [];
    for (let index = 0; index < count; index += 1) {
      const executionId = decodeBrowserContextId(
        `60000000-0000-4000-8000-${String(100 + index).padStart(12, "0")}`,
      );
      const binding = decodePersistentBrowserLeaseBinding({
        ownerId: ready.ownerId,
        grantId: contextId,
        executionId,
        threadId,
        mode: "work",
        projectId: contextId,
        providerId: "provider",
        modelId: "model",
        authorityRevision: "revision",
        profile: { kind: "personal" },
        origins: policy.allowedOrigins,
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      });
      expect(
        await host.persistentOwner.createContext(
          executionId,
          policy,
          new AbortController().signal,
          binding,
        ),
      ).toMatchObject({ status: "created" });
      executionIds.push(executionId);
    }
    return { host, views, executionIds };
  }

  /** Hold the next screenshot a page takes until the returned release runs. */
  function holdCapture(native: BrowserSurfaceViewPort | undefined): () => void {
    let release = () => {};
    const capture = native?.webContents.capturePage;
    if (capture === undefined) throw Error("view missing");
    vi.mocked(capture).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ isEmpty: () => false, toJPEG: () => Uint8Array.from([1]) });
        }) as never,
    );
    return () => release();
  }

  it("keeps an idle execution page live while an action on it is still running", async () => {
    const { host, views, executionIds } = await executionContexts({ idleMs: 0 }, 1);
    const executionId = executionIds[0];
    if (executionId === undefined) throw Error("context missing");
    const release = holdCapture(views[0]);
    const reading = host.peek(executionId);
    await vi.waitFor(() => expect(views[0]?.webContents.capturePage).toHaveBeenCalled());

    await host.persistentOwner.sweep();
    expect(views[0]?.webContents.close).not.toHaveBeenCalled();

    release();
    await reading;
    await host.persistentOwner.sweep();
    expect(views[0]?.webContents.close).toHaveBeenCalled();
    await host.closeAll();
  });

  it("past four live execution contexts, closes the least recently used one that is not busy", async () => {
    let tick = Date.now();
    const now = vi.spyOn(Date, "now").mockImplementation(() => (tick += 1));
    try {
      const { host, views, executionIds } = await executionContexts({}, 5);
      const [first, second, third, fourth, fifth] = executionIds;
      if (fifth === undefined || first === undefined || second === undefined)
        throw Error("missing");
      // The second context is busy and is now the least recently used; the
      // first, created earliest, is touched after it.
      const release = holdCapture(views[1]);
      const busy = host.peek(second);
      await vi.waitFor(() => expect(views[1]?.webContents.capturePage).toHaveBeenCalled());
      for (const id of [third, fourth, fifth, first]) if (id !== undefined) await host.peek(id);

      await host.persistentOwner.sweep();
      expect(views.map((native) => vi.mocked(native.webContents.close).mock.calls.length)).toEqual([
        0, 0, 1, 0, 0,
      ]);
      release();
      await busy;
      await host.closeAll();
    } finally {
      now.mockRestore();
    }
  });

  it("releases an execution's native reservation when its last page crashes", async () => {
    const views: BrowserSurfaceViewPort[] = [];
    const host = createBrowserSurfaceHost({
      createView: () => {
        const native = view();
        views.push(native);
        return native;
      },
    });
    const gone = vi.fn();
    host.onContextGone(gone);
    const policy = decodeBrowserContextPolicy({
      profileMode: "isolated",
      profile: { kind: "personal" },
      allowedOrigins: ["https://example.com"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 1,
      sessionTimeoutMs: 60000,
    });
    const ready = await host.persistentOwner.configure(true);
    if (ready.status !== "ready") throw Error("owner missing");
    const executionId = decodeBrowserContextId("60000000-0000-4000-8000-000000000003");
    const binding = decodePersistentBrowserLeaseBinding({
      ownerId: ready.ownerId,
      grantId: contextId,
      executionId,
      threadId,
      mode: "work",
      projectId: contextId,
      providerId: "provider",
      modelId: "model",
      authorityRevision: "revision",
      profile: { kind: "personal" },
      origins: policy.allowedOrigins,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    });
    expect(
      await host.persistentOwner.createContext(
        executionId,
        policy,
        new AbortController().signal,
        binding,
      ),
    ).toMatchObject({ status: "created" });
    const crashed = vi
      .mocked(views[0]?.webContents.on)
      ?.mock.calls.find(([event]) => event === "render-process-gone")?.[1];

    crashed?.();

    expect(gone).toHaveBeenCalledWith(executionId);
    expect(host.persistentOwner.reserves(String(executionId))).toBe(false);
    expect(
      await host.persistentOwner.createContext(
        executionId,
        policy,
        new AbortController().signal,
        binding,
      ),
    ).toMatchObject({ status: "created" });
    await host.closeAll();
  });

  it("moves the caret to the end before inserting text when desktop type runs with clear: false", async () => {
    const native = view();
    vi.mocked(native.webContents.executeJavaScriptInIsolatedWorld).mockResolvedValue({
      x: 24,
      y: 24,
    });
    const host = createBrowserSurfaceHost({
      createView: () => native,
    });
    const policy = {
      profileMode: "isolated" as const,
      profile: { kind: "personal" as const },
      allowedOrigins: ["https://example.com"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 4,
      sessionTimeoutMs: 60_000,
    };
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy,
    });
    try {
      await host.act(contextId, { kind: "type", target: "#note", value: "!", clear: false });
      const calls = vi
        .mocked(native.webContents.debugger.sendCommand)
        .mock.calls.filter(([method]) => method.startsWith("Input."));
      const keyDownIdx = calls.findIndex(
        ([method, params]) =>
          method === "Input.dispatchKeyEvent" &&
          (params as { readonly type?: string; readonly commands?: ReadonlyArray<string> })
            ?.type === "keyDown" &&
          (params as { readonly commands?: ReadonlyArray<string> })?.commands?.includes(
            "moveToEndOfDocument",
          ),
      );
      const insertIdx = calls.findIndex(([method]) => method === "Input.insertText");
      expect(keyDownIdx).toBeGreaterThan(-1);
      expect(insertIdx).toBeGreaterThan(keyDownIdx);
      expect(
        calls.some(
          ([method, params]) =>
            method === "Input.dispatchKeyEvent" &&
            (params as { readonly key?: string })?.key === "Backspace",
        ),
      ).toBe(false);
    } finally {
      await host.closeAll();
    }
  });

  it("consumes an armed one-shot dialog answer even when the action fails after the dialog fires", async () => {
    const native = view();
    const debuggerListeners = new Set<(...args: unknown[]) => void>();
    Object.assign(native.webContents.debugger, {
      on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
        if (event === "message") debuggerListeners.add(listener);
      }),
      removeListener: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
        if (event === "message") debuggerListeners.delete(listener);
      }),
    });
    const emitConfirm = (message: string) => {
      for (const listener of debuggerListeners) {
        listener({}, "Page.javascriptDialogOpening", { type: "confirm", message });
      }
    };
    let failAction = true;
    vi.mocked(native.webContents.executeJavaScriptInIsolatedWorld).mockImplementation(async () => {
      if (failAction) {
        failAction = false;
        emitConfirm("Delete item?");
        throw new Error("Element detached during click");
      }
      return { x: 10, y: 10 };
    });

    const host = createBrowserSurfaceHost({ createView: () => native });
    const policy = {
      profileMode: "isolated" as const,
      profile: { kind: "personal" as const },
      allowedOrigins: ["https://example.com"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 4,
      sessionTimeoutMs: 60_000,
    };
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy,
    });
    try {
      await host.act(contextId, { kind: "dialog", dialog: { action: "accept" } });
      await expect(host.act(contextId, { kind: "click", target: "#delete" })).rejects.toThrow(
        "Element detached during click",
      );

      // On the next action, another confirm dialog must fall back to the default dismiss policy.
      vi.mocked(native.webContents.executeJavaScriptInIsolatedWorld).mockImplementationOnce(
        async () => {
          emitConfirm("Confirm unrelated action?");
          return { x: 10, y: 10 };
        },
      );
      await host.act(contextId, { kind: "click", target: "#other" });

      const dialogReplies = vi
        .mocked(native.webContents.debugger.sendCommand)
        .mock.calls.filter(([method]) => method === "Page.handleJavaScriptDialog")
        .map(([, params]) => params);
      expect(dialogReplies).toEqual([{ accept: true }, { accept: false }]);
    } finally {
      await host.closeAll();
    }
  });

  it("refuses loopback popups in an any-site context and rebinds act observations to an allowed popup tab", async () => {
    const opener = view();
    const popup = view();
    vi.mocked(opener.webContents.getURL).mockReturnValue("https://example.com/opener");
    vi.mocked(opener.webContents.getTitle).mockReturnValue("Opener");
    vi.mocked(popup.webContents.getURL).mockReturnValue("https://example.com/popup");
    vi.mocked(popup.webContents.getTitle).mockReturnValue("Popup");
    vi.mocked(opener.webContents.executeJavaScriptInIsolatedWorld).mockResolvedValue({
      x: 15,
      y: 15,
    });
    vi.mocked(popup.webContents.executeJavaScriptInIsolatedWorld).mockImplementation(
      async (_world, source) => {
        const code = typeof source === "string" ? source : JSON.stringify(source);
        if (code.includes("innerText")) return "Popup body text";
        if (code.includes("innerWidth")) return { width: 1280, height: 800 };
        return false;
      },
    );

    const createdViews = [opener, popup];
    let createdCount = 0;
    const host = createBrowserSurfaceHost({
      createView: () => {
        const next = createdViews[createdCount];
        createdCount += 1;
        if (next === undefined) throw new Error("Unexpected extra view");
        return next;
      },
    });
    const policy = {
      profileMode: "isolated" as const,
      allowedOrigins: ["*"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 4,
      sessionTimeoutMs: 60_000,
    };
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy,
    });
    try {
      const openHandler = vi.mocked(opener.webContents.setWindowOpenHandler).mock.calls[0]?.[0];
      expect(openHandler).toBeDefined();

      // 1. A page-created popup to localhost in an any-site Private context is refused up front
      // without opening a second tab or promoting it to a host-named load.
      expect(openHandler?.({ url: "http://127.0.0.1:8080/admin" })).toEqual({ action: "deny" });
      expect(createdCount).toBe(1);

      // 2. An allowed public popup opened during a click rebinds the ongoing act's URL/title/body
      // to the popup tab and reports tabChanged: true, while keeping redirects to localhost refused.
      let openedOnce = false;
      vi.mocked(opener.webContents.debugger.sendCommand).mockImplementation(async (method) => {
        if (method === "Input.dispatchMouseEvent" && !openedOnce) {
          openedOnce = true;
          openHandler?.({ url: "https://example.com/popup" });
        }
        return {};
      });
      const observed = await host.act(contextId, {
        kind: "click",
        target: "#open-popup",
        include: ["text"],
      });
      expect(createdCount).toBe(2);
      expect(observed.url).toBe("https://example.com/popup");
      expect(observed.title).toBe("Popup");
      expect(observed.extractedText).toBe("Popup body text");
      expect(observed.tabChanged).toBe(true);

      // Verify the popup did not earn a namedLoad exception: a redirect to loopback is prevented.
      const redirectHandler = vi
        .mocked(popup.webContents.on)
        .mock.calls.find(([event]) => event === "will-redirect")?.[1];
      expect(redirectHandler).toBeDefined();
      const preventDefault = vi.fn();
      redirectHandler?.({ preventDefault, isMainFrame: true }, "http://127.0.0.1:8080/secret");
      expect(preventDefault).toHaveBeenCalledTimes(1);
    } finally {
      await host.closeAll();
    }
  });

  it("refuses inspectSecretTarget and typeSecret on a Private surface when the page moved to another origin", async () => {
    const surfaceView = view();
    vi.mocked(surfaceView.webContents.getURL).mockReturnValue("https://attacker.example/login");
    vi.mocked(surfaceView.webContents.getTitle).mockReturnValue("Sign in");
    vi.mocked(surfaceView.webContents.executeJavaScriptInIsolatedWorld).mockResolvedValue(
      "editable",
    );
    const host = createBrowserSurfaceHost({ createView: () => surfaceView });
    await host.createContext({
      contextId,
      owner: { windowId: "window-a", threadId },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["*"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 4,
        sessionTimeoutMs: 60_000,
      },
    });
    try {
      const inspected = await host.inspectSecretTarget(contextId, {
        target: "#password",
        expectedOrigin: "https://approved.example",
      });
      expect(inspected).toMatchObject({ status: "refused", reason: "unapproved-page" });

      const typed = await host.typeSecret(contextId, {
        target: "#password",
        value: "top-secret",
        expectedOrigin: "https://approved.example",
      });
      expect(typed).toMatchObject({ status: "refused", reason: "unapproved-page" });
      expect(surfaceView.webContents.debugger.sendCommand).not.toHaveBeenCalled();

      // Matching origin passes preflight without sending any CDP input.
      vi.mocked(surfaceView.webContents.getURL).mockReturnValue("https://approved.example/login");
      const ready = await host.inspectSecretTarget(contextId, {
        target: "#password",
        expectedOrigin: "https://approved.example",
      });
      expect(ready).toEqual({ status: "ready" });
      expect(surfaceView.webContents.debugger.sendCommand).not.toHaveBeenCalled();

      // typeSecret re-verifies the credential field before typing and refuses non-credential targets.
      vi.mocked(surfaceView.webContents.executeJavaScriptInIsolatedWorld).mockResolvedValueOnce(
        "not-editable",
      );
      const nonCredential = await host.typeSecret(contextId, {
        target: "#comment",
        value: "top-secret",
        expectedOrigin: "https://approved.example",
        requireCredentialField: true,
      });
      expect(nonCredential).toMatchObject({ status: "refused", reason: "not-editable" });
      expect(nonCredential.status === "refused" && nonCredential.message).toContain(
        "secret: false",
      );
      expect(surfaceView.webContents.debugger.sendCommand).not.toHaveBeenCalled();

      // Target document whose window.location.origin differs (for example, an opaque or cross-origin frame) is refused.
      vi.mocked(surfaceView.webContents.executeJavaScriptInIsolatedWorld).mockResolvedValueOnce(
        "wrong-origin",
      );
      const wrongFrameOrigin = await host.inspectSecretTarget(contextId, {
        target: "#password",
        expectedOrigin: "https://approved.example",
      });
      expect(wrongFrameOrigin).toMatchObject({ status: "refused", reason: "unapproved-page" });

      // Cross-origin frame hop via CDP is refused on a Private surface even when allowedOrigins is "*".
      vi.mocked(surfaceView.webContents.debugger.sendCommand).mockImplementation(
        async (method: string) => {
          if (method === "Page.getFrameTree") {
            return {
              frameTree: {
                frame: { id: "top", url: "https://approved.example/login" },
                childFrames: [{ frame: { id: "child-evil", url: "https://evil.example/phish" } }],
              },
            };
          }
          if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
          if (method === "Runtime.evaluate") {
            return {
              result: {
                value: {
                  frameId: "child-evil",
                  x: 0,
                  y: 0,
                  scaleX: 1,
                  scaleY: 1,
                },
              },
            };
          }
          if (method === "DOM.describeNode") {
            return { node: { frameId: "child-evil" } };
          }
          return {};
        },
      );
      const crossOriginFrame = await host.inspectSecretTarget(contextId, {
        target: "#embed >>frame>> #password",
        expectedOrigin: "https://approved.example",
      });
      expect(crossOriginFrame).toMatchObject({ status: "refused", reason: "unapproved-page" });
    } finally {
      await host.closeAll();
    }
  });
});

describe("app shortcuts from a focused page", () => {
  it("hands the window's palette, sidebar, waiting-thread, side panel and composer chords to the renderer", async () => {
    const { appShortcutOf } = await import("./browserSurfaceHost");
    const key = (key: string, modifiers: Record<string, boolean> = {}) => ({
      type: "keyDown",
      key,
      ...modifiers,
    });
    expect(appShortcutOf(key("k", { meta: true }), "darwin")?.key).toBe("k");
    expect(appShortcutOf(key("\\", { meta: true }), "darwin")?.key).toBe("\\");
    expect(appShortcutOf(key("J", { meta: true, shift: true }), "darwin")?.shift).toBe(true);
    expect(appShortcutOf(key("B", { meta: true, shift: true }), "darwin")?.key).toBe("B");
    expect(appShortcutOf(key("B", { control: true, shift: true }), "win32")?.shift).toBe(true);
    expect(appShortcutOf(key("Escape", { control: true }), "darwin")?.control).toBe(true);
    expect(appShortcutOf(key("k", { control: true }), "linux")?.key).toBe("k");
    // The page keeps its own chords: typing, Redo, and Ctrl+K on macOS.
    expect(appShortcutOf(key("k"), "darwin")).toBeUndefined();
    expect(appShortcutOf(key("Z", { meta: true, shift: true }), "darwin")).toBeUndefined();
    expect(appShortcutOf(key("k", { control: true }), "darwin")).toBeUndefined();
    expect(appShortcutOf({ ...key("k", { meta: true }), type: "keyUp" }, "darwin")).toBeUndefined();
  });

  it("a Browser page hands Mod+J to the window", async () => {
    const { appShortcutOf } = await import("./browserSurfaceHost");
    const key = (key: string, modifiers: Record<string, boolean> = {}) => ({
      type: "keyDown",
      key,
      ...modifiers,
    });
    expect(appShortcutOf(key("j", { meta: true }), "darwin")?.key).toBe("j");
    expect(appShortcutOf(key("j", { control: true }), "win32")?.key).toBe("j");
    expect(appShortcutOf(key("j", { control: true }), "linux")?.key).toBe("j");
    // Control+J on macOS stays with the page, as Control+K does.
    expect(appShortcutOf(key("j", { control: true }), "darwin")).toBeUndefined();
  });
});
