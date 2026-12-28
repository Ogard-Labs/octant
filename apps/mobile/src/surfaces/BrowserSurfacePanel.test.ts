// @vitest-environment jsdom
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { BrowserSurfacePanel, pairedControlEndedMessage } from "./BrowserSurfacePanel";

const { appStateListeners, appState } = vi.hoisted(() => {
  const listeners = new Set<(state: string) => void>();
  return {
    appStateListeners: listeners,
    appState: {
      currentState: "active",
      addEventListener: (_type: string, listener: (state: string) => void) => {
        listeners.add(listener);
        return {
          remove: () => {
            listeners.delete(listener);
          },
        };
      },
    },
  };
});

vi.mock("react-native", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("react-native-web");
  return {
    ...actual,
    AppState: appState,
  };
});
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassChip")),
  ...(await import("../../design-system/GlassSurface")),
}));
vi.mock("expo-file-system", () => ({ File: vi.fn(), Paths: {} }));
vi.mock("../ui/ImagePreviewModal", () => ({ ImagePreviewModal: () => null }));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const threadId = "00000000-0000-4000-8000-000000000020";
const contextId = "00000000-0000-4000-8000-000000000021";
const actionId = "00000000-0000-4000-8000-000000000022";
const correlationId = "00000000-0000-4000-8000-000000000023";
const leaseId = "00000000-0000-4000-8000-000000000024";
const roots: Root[] = [];

afterEach(() => {
  appState.currentState = "active";
  appStateListeners.clear();
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => {
      root?.unmount();
    });
  }
  document.body.replaceChildren();
});

function createTransport(options?: {
  readonly downloads?: ReadonlyArray<unknown>;
  readonly waitingForPerson?: "sign-in" | "take-over";
  readonly presentation?: "native-live" | "headless";
  /** Holds the take-over answer until this settles, as the agent's running step does. */
  readonly takeOverAfter?: Promise<void>;
  /** Serves a live watch of the headless page. */
  readonly watch?: boolean;
}) {
  const sentInputs: Array<unknown> = [];
  const credentialCommands: Array<unknown> = [];
  let handedBack = false;
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  let watchController: ReadableStreamDefaultController<Uint8Array> | undefined;
  const watchRequests: Array<unknown> = [];
  let tookOver = false;

  const authority = {
    hostId: "30000000-0000-4000-8000-000000000001",
    mode: "code",
    projectId: "40000000-0000-4000-8000-000000000001",
    rootId: "50000000-0000-4000-8000-000000000001",
    providerInstanceId: "60000000-0000-4000-8000-000000000001",
    extension: { kind: "core" },
  };
  const baseSnapshot = {
    status: "running",
    threadId,
    context: {
      contextId,
      threadId,
      actionId,
      correlationId,
      authority,
      state: "active",
      presentation: options?.presentation ?? "native-live",
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 600_000,
      },
      createdAt: "2026-11-20T10:00:00.000Z",
    },
    observation: {
      contextId,
      actionId,
      correlationId,
      authority,
      revision: 1,
      url: "https://example.com/login",
      title: "Example Login",
      observedAt: "2026-11-20T10:00:00.000Z",
      stale: false,
      screenshotDataUrl: `data:image/png;base64,${"A".repeat(24)}=`,
    },
    evidence: [],
    ...(options?.waitingForPerson === undefined
      ? {}
      : { waitingForPerson: options.waitingForPerson }),
  };

  const transport: MobileRemoteTransport = {
    hostId: "00000000-0000-4000-8000-0000000000aa",
    authenticatedFetch: async ({ path, body }) => {
      if (path === "/api/browser/downloads")
        return Response.json({ downloads: options?.downloads ?? [] });
      if (path === "/api/browser/scope") {
        return Response.json({ threadId, authority });
      }
      if (path === "/api/browser/contexts/current") {
        return Response.json(baseSnapshot);
      }
      if (path === "/api/browser/contexts/take-over") {
        tookOver = true;
        await options?.takeOverAfter;
        return Response.json({
          ...baseSnapshot,
          waitingForPerson: options?.waitingForPerson ?? "take-over",
          remoteHolder: {
            deviceId: "device-phone-1",
            deviceName: "My iPhone",
            leaseId,
            expiresAt: "2026-11-20T10:01:00.000Z",
          },
          pairedLease: {
            leaseId,
            expiresAt: "2026-11-20T10:01:00.000Z",
            target: {
              threadId,
              contextId,
              tabId: "tab-1",
              documentVersion: "a".repeat(64),
              profileKind: "private",
              originPolicyVersion: "v1",
            },
          },
        });
      }
      if (path === "/api/browser/credential-use") {
        credentialCommands.push(JSON.parse(String(body)));
        return Response.json({
          kind: "browser-credential-candidates",
          topOrigin: "https://example.com",
          candidates: [],
          truncated: false,
        });
      }
      if (path === "/api/browser/contexts/hand-back") {
        handedBack = true;
        return Response.json({
          ...baseSnapshot,
        });
      }
      if (path === "/api/browser/remote-control/stream") {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            streamController = controller;
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "content-type": "application/x-ndjson" },
        });
      }
      if (path === "/api/browser/remote-control/watch" && options?.watch === true) {
        watchRequests.push(JSON.parse(String(body)));
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            watchController = controller;
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "content-type": "application/x-ndjson" },
        });
      }
      if (path === "/api/browser/remote-control/input") {
        sentInputs.push(JSON.parse(String(body)));
        return Response.json({
          status: "input",
          lastAcceptedSequence: sentInputs.length,
          effect: "completed",
        });
      }
      return Response.json({}, { status: 404 });
    },
  };

  const emitStream = (event: unknown) => {
    streamController?.enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`));
  };

  const emitWatch = (event: unknown) => {
    watchController?.enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`));
  };
  const dropWatch = () => watchController?.close();

  return {
    transport,
    sentInputs,
    credentialCommands,
    emitStream,
    emitWatch,
    dropWatch,
    watchRequests,
    tookOver: () => tookOver,
    wasHandedBack: () => handedBack,
  };
}

async function mountPanel(props: {
  readonly transport: MobileRemoteTransport;
  readonly actsAsHostPerson: boolean;
  readonly checkoutId?: string;
}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(BrowserSurfacePanel, {
          actsAsHostPerson: props.actsAsHostPerson,
          downloadScope: props.checkoutId
            ? { mode: "code", checkoutId: props.checkoutId }
            : undefined,
          mode: "code",
          reach: "interactive",
          threadId,
          transport: props.transport,
        }),
      ),
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return container;
}

describe("what the panel says once the phone no longer holds the page", () => {
  it("does not say whether a sign-in was answered, nor tell the person to finish it elsewhere", () => {
    expect(pairedControlEndedMessage("agent-sign-in")).toBe(
      "The sign-in request ended, so this phone no longer holds the page.",
    );
    expect(pairedControlEndedMessage("disconnected")).toContain("take over again");
  });
});

describe("BrowserSurfacePanel paired hold", () => {
  it("reveals the selected folder and all download receipts without navigating or disturbing the page", async () => {
    const saved = {
      kind: "saved",
      threadId,
      origin: "https://example.com",
      path: "downloads/file.csv",
      sizeBytes: 2048,
      mediaType: "text/csv",
      sha256: "a".repeat(64),
      savedAt: "2026-11-20T10:00:00.000Z",
    };
    const { transport, sentInputs } = createTransport({
      downloads: [
        {
          ...saved,
          destination: {
            approvedFolderId: `folder_${"a".repeat(64)}`,
            label: "Invoices",
            pathBase: "selected-root",
          },
        },
        {
          kind: "refused",
          threadId,
          origin: saved.origin,
          name: "install.bin",
          reason: "executable",
          refusedAt: saved.savedAt,
        },
        ...Array.from({ length: 7 }, () => saved),
        { ...saved, threadId: leaseId, path: "downloads/other-thread.csv" },
      ],
    });
    const container = await mountPanel({ transport, actsAsHostPerson: true, checkoutId: actionId });
    const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const browser = find("mobile-browser-surface");
    if (!browser) throw new Error("Expected a browser page");
    browser.scrollTop = 32;
    expect(find("mobile-browser-download-refused-1")?.textContent).toContain(
      "installers are blocked",
    );
    expect(find("mobile-browser-download-8")).toBeNull();
    expect(find("mobile-browser-download-preview-0")).toBeNull();
    expect(find("mobile-browser-download-preview-1")).toBeNull();
    expect(find("mobile-browser-download-preview-2")).toBeTruthy();
    await act(async () => find("mobile-browser-download-preview-2")?.click());
    expect(find("mobile-browser-download-path-2")?.textContent).toContain("downloads/file.csv");
    expect(find("mobile-browser-download-path-2")?.textContent).toContain(
      "Files could not be read",
    );
    await act(async () => find("mobile-browser-download-0")?.click());
    expect(find("mobile-browser-download-path-0")?.textContent).toContain("Invoices");
    expect(find("mobile-browser-download-path-0")?.textContent).toContain("downloads/file.csv");
    await act(async () => find("mobile-browser-download-0")?.click());
    expect(find("mobile-browser-download-path-0")).toBeNull();
    await act(async () => find("mobile-browser-downloads-toggle")?.click());
    await act(async () => find("mobile-browser-download-8")?.click());
    expect(find("mobile-browser-download-path-8")?.textContent).toContain("workspace");
    expect(browser.textContent).not.toContain("other-thread");
    expect(find("mobile-browser-surface")).toBe(browser);
    expect(browser.scrollTop).toBe(32);
    expect(sentInputs).toEqual([]);
  });

  it("hides take-over controls on a restricted device", async () => {
    const { transport } = createTransport({ waitingForPerson: "sign-in" });
    const container = await mountPanel({ transport, actsAsHostPerson: false });
    expect(container.querySelector('[data-testid="mobile-browser-surface-take-over"]')).toBeNull();
  });

  it("lets a person-paired phone take over a sign-in page, send touch/key input, blank on background, and hand back", async () => {
    const { transport, sentInputs, emitStream, wasHandedBack } = createTransport({
      waitingForPerson: "sign-in",
    });
    const container = await mountPanel({ transport, actsAsHostPerson: true });

    const takeOverButton = container.querySelector(
      '[data-testid="mobile-browser-surface-take-over"]',
    );
    expect(takeOverButton?.textContent).toContain("Sign in here");

    await act(async () => {
      takeOverButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await act(async () => {
      emitStream({
        kind: "frame",
        frameId: 3,
        documentVersion: "a".repeat(64),
        viewport: { width: 1200, height: 800 },
        devicePixelRatio: 2,
        jpegBase64: "QkJC",
      });
      await Promise.resolve();
    });

    const enterButton = container.querySelector('[data-testid="mobile-browser-surface-key-enter"]');
    expect(enterButton).not.toBeNull();
    await act(async () => {
      enterButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(sentInputs).toContainEqual({
      kind: "input",
      leaseId,
      sequence: 1,
      events: [
        { kind: "key", phase: "down", key: "Enter", code: "Enter" },
        { kind: "key", phase: "up", key: "Enter", code: "Enter" },
      ],
    });

    // Backgrounding the app immediately hides the live frame so the OS app switcher
    // does not capture a signed-in page.
    await act(async () => {
      appState.currentState = "background";
      for (const listener of appStateListeners) listener("background");
    });
    expect(container.textContent).toContain("Live frame hidden while app is inactive.");

    const handBackButton = container.querySelector(
      '[data-testid="mobile-browser-surface-hand-back"]',
    );
    await act(async () => {
      handBackButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(wasHandedBack()).toBe(true);
  });

  it("offers a saved login only while this phone holds the page", async () => {
    const { transport, credentialCommands } = createTransport({ waitingForPerson: "sign-in" });
    const container = await mountPanel({ transport, actsAsHostPerson: true });
    const savedLogin = () =>
      container.querySelector('[data-testid="mobile-browser-surface-saved-login"]');
    expect(savedLogin()).toBeNull();
    await act(async () => {
      container
        .querySelector('[data-testid="mobile-browser-surface-take-over"]')
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(savedLogin()?.textContent).toBe("Sign in with a saved login");
    await act(async () => {
      savedLogin()?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await vi.waitFor(() =>
      expect(credentialCommands).toContainEqual({
        kind: "list-browser-credential-candidates",
        contextId,
        threadId,
        mode: "code",
      }),
    );
  });

  it("holds a headless page from the phone without offering a saved login", async () => {
    const { transport, emitStream } = createTransport({ presentation: "headless" });
    const container = await mountPanel({ transport, actsAsHostPerson: true });
    await act(async () => {
      container
        .querySelector('[data-testid="mobile-browser-surface-take-over"]')
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await act(async () => {
      emitStream({
        kind: "frame",
        frameId: 1,
        documentVersion: "a".repeat(64),
        viewport: { width: 1280, height: 720 },
        devicePixelRatio: 1,
        jpegBase64: "QkJC",
      });
      await Promise.resolve();
    });
    expect(
      container.querySelector('[data-testid="mobile-browser-surface-hand-back"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-testid="mobile-browser-surface-saved-login"]'),
    ).toBeNull();
  });

  it("shows a headless page live on the phone without taking it over", async () => {
    const { transport, emitWatch, dropWatch, watchRequests, tookOver } = createTransport({
      presentation: "headless",
      watch: true,
    });
    const container = await mountPanel({ transport, actsAsHostPerson: true });
    expect(watchRequests).toEqual([{ threadId }]);
    await act(async () => {
      emitWatch({
        kind: "frame",
        frameId: 1,
        documentVersion: "a".repeat(64),
        viewport: { width: 1280, height: 720 },
        devicePixelRatio: 1,
        jpegBase64: "Q0ND",
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.innerHTML).toContain("data:image/jpeg;base64,Q0ND");
    expect(tookOver()).toBe(false);
    expect(
      container.querySelector('[data-testid="mobile-browser-surface-take-over"]'),
    ).not.toBeNull();

    await act(async () => {
      dropWatch();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.innerHTML).not.toContain("data:image/jpeg;base64,Q0ND");
    expect(container.innerHTML).toContain("data:image/png;base64,");
  });

  it("says a take-over waits for the agent's current step", async () => {
    const step = Promise.withResolvers<void>();
    const { transport } = createTransport({ takeOverAfter: step.promise });
    const container = await mountPanel({ transport, actsAsHostPerson: true });
    const note = () =>
      container.querySelector('[data-testid="mobile-browser-surface-taking-over"]');
    await act(async () => {
      container
        .querySelector('[data-testid="mobile-browser-surface-take-over"]')
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(note()?.textContent).toBe("Taking over after the agent's current step");
    await act(async () => {
      step.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(note()).toBeNull();
    expect(
      container.querySelector('[data-testid="mobile-browser-surface-hand-back"]'),
    ).not.toBeNull();
  });
});
