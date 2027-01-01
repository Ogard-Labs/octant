import { decodeBrowserAutomationSnapshot } from "@octant/contracts/browser-automation-rpc";
import { decodeBrowserCredentialResult } from "@octant/contracts/browser-credential-use";
import {
  BrowserAutomationClientFailure,
  type BrowserAutomationClient,
} from "@octant/client-runtime/browser-automation-client";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState, type ReactElement } from "react";
import { threadImageOffers } from "../composer/threadImageOffers";
import { BrowserWorkspace } from "./BrowserWorkspace";
import { BrowserPagesContext } from "../shell/browserPages";
import { RENDERER_OVERLAY_SELECTOR } from "./rendererOverlaySelector";
import { boundsInsideViewport } from "./useNativeBrowserSurface";
import { settleBrowserOffer } from "./browserPageStarts";
import {
  addUtilityTabState,
  announcedBrowserSessionsHeld,
  openUtilityTabState,
  updateUtilityTabBrowserContext,
  type ThreadUtilityDockState,
} from "../shell/rightUtilityDockSelection";
import {
  browserTabPageOf,
  publishBrowserTabPage,
  resetBrowserTabPages,
  useBrowserTabPages,
} from "./browserTabPages";
import { rememberCookieImport } from "./cookieImportMemory";

/** The toolbar's trailing more menu holds the actions that have no button of their own. */
async function openMore(): Promise<void> {
  await userEvent.click(await screen.findByRole("button", { name: "More Browser actions" }));
}
async function chooseMoreAction(name: string): Promise<void> {
  await openMore();
  await userEvent.click(await screen.findByRole("menuitem", { name }));
}
// The drawing bar appears after the capture is taken, read and decoded. On a
// slow runner that chain outlasted the one-second default. Stay under the
// package's 15 s test timeout.
const DRAWING_OPENS_WITHIN_MS = 8_000;

/**
 * Choose Draw on page once the page it draws on has settled. The component
 * retires any drawing request still on its way when that page first appears,
 * in an effect that runs after the commit; a choice that lands before that
 * effect is retired with it and no drawing ever opens. A person cannot choose
 * that fast; a test can, and on a slow runner it did. Every test that starts a
 * drawing goes through here so none can skip the flush.
 */
async function chooseDrawOnPage(): Promise<void> {
  await screen.findByRole(
    "button",
    { name: "More Browser actions" },
    { timeout: DRAWING_OPENS_WITHIN_MS },
  );
  await act(async () => {});
  await chooseMoreAction("Draw on page");
}
/** What the more menu offers now; the menu is closed again afterwards. */
async function moreActionNames(): Promise<ReadonlyArray<string>> {
  await openMore();
  const names = (await screen.findAllByRole("menuitem")).map((item) => {
    const labelled = item.getAttribute("aria-labelledby");
    return (
      (labelled === null ? null : document.getElementById(labelled)?.textContent) ??
      item.getAttribute("aria-label") ??
      item.textContent ??
      ""
    );
  });
  await userEvent.keyboard("{Escape}");
  return names;
}

/** The toolbar row's width, as the resize observer reports it. */
function widthOfToolbar(width: number): () => void {
  class FixedObserver {
    constructor(private readonly notify: (entries: ReadonlyArray<never>) => void) {}
    observe(): void {
      this.notify([]);
    }
    unobserve(): void {}
    disconnect(): void {}
  }
  vi.stubGlobal("ResizeObserver", FixedObserver);
  const rect = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      return new DOMRect(0, 0, this.classList.contains("browser-workspace__chrome") ? width : 0, 0);
    });
  return () => {
    rect.mockRestore();
    vi.unstubAllGlobals();
  };
}

const localServers = vi.hoisted(() => ({
  snapshot: undefined as unknown,
  open: async (_listenerId: string): Promise<unknown> => undefined,
}));
vi.mock("../environment/useLocalServersController", () => ({
  useLocalServersController: () => ({
    status: "ready",
    snapshot: localServers.snapshot,
    open: (listenerId: string) => localServers.open(listenerId),
  }),
}));

const pointing = vi.hoisted(() => ({
  armed: false,
  lastReason: undefined as string | undefined,
}));
vi.mock("./useBrowserFeedbackPointing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./useBrowserFeedbackPointing")>();
  return {
    ...actual,
    useBrowserFeedbackPointing: (
      input: Parameters<typeof actual.useBrowserFeedbackPointing>[0],
    ) => {
      pointing.lastReason = input.unavailableReason;
      const real = actual.useBrowserFeedbackPointing(input);
      return pointing.armed ? { ...real, pointing: true } : real;
    },
  };
});

// jsdom has no 2D canvas, so the export is stood in for; its plan and painting
// are tested in markupExport.test.ts.
vi.mock("./markupExport", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./markupExport")>();
  return {
    ...actual,
    exportMarkedPicture: vi.fn(async () => new Blob(["png"], { type: "image/png" })),
  };
});

const threadId = "10000000-0000-4000-8000-000000000001";
const authority = {
  hostId: "20000000-0000-4000-8000-000000000001",
  mode: "work",
  projectId: "30000000-0000-4000-8000-000000000001",
  rootId: "40000000-0000-4000-8000-000000000001",
  providerInstanceId: "50000000-0000-4000-8000-000000000001",
  extension: { kind: "core" as const },
};
const context = {
  contextId: "60000000-0000-4000-8000-000000000001",
  threadId,
  actionId: "70000000-0000-4000-8000-000000000001",
  correlationId: "80000000-0000-4000-8000-000000000001",
  authority,
  policy: {
    profileMode: "isolated" as const,
    allowedOrigins: ["https://example.com"],
    credentialFieldProtection: true,
    maxConcurrentTabs: 1,
    sessionTimeoutMs: 300_000,
  },
  state: "active" as const,
  createdAt: "2026-07-27T20:00:00.000Z",
};

function client(): BrowserAutomationClient {
  return {
    resolve: vi.fn(async () => ({ threadId, authority }) as any),
    create: vi.fn(async () => ({ status: "running", threadId, context, evidence: [] }) as any),
    inspect: vi.fn(async () => ({ status: "running", threadId, context, evidence: [] }) as any),
    inspectThread: vi.fn(async () => ({ status: "ready", threadId, evidence: [] }) as any),
    releaseThread: vi.fn(async () => ({ status: "ready", threadId, evidence: [] }) as any),
    act: vi.fn(
      async () =>
        ({
          status: "running",
          threadId,
          context,
          observation: {
            contextId: context.contextId,
            actionId: context.actionId,
            correlationId: context.correlationId,
            authority,
            url: "https://example.com/start",
            title: "Example",
            contentHash: "a".repeat(64),
            extractedText: "A bounded view of the current page.",
            revision: 8,
            screenshotDataUrl: "data:image/png;base64,AQID",
            observedAt: "2026-07-27T20:01:00.000Z",
            stale: false,
          },
          evidence: [{ reference: "browser-observation-evidence" }],
        }) as any,
    ),
    cancel: vi.fn(async () => ({ status: "interrupted", threadId, context, evidence: [] }) as any),
    stop: vi.fn(async () => ({ status: "ready", threadId, context, evidence: [] }) as any),
  };
}

const nativeSurfaceState = {
  contextId: context.contextId,
  url: "https://example.com/",
  title: "Example",
  loading: false,
  canGoBack: false,
  canGoForward: false,
  control: "idle" as const,
};

function stubNativeSurfaceDom(): () => void {
  class NoopObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  vi.stubGlobal("ResizeObserver", NoopObserver);
  vi.stubGlobal("IntersectionObserver", NoopObserver);
  const rects = vi
    .spyOn(HTMLElement.prototype, "getClientRects")
    .mockReturnValue({ length: 1 } as unknown as DOMRectList);
  return () => {
    rects.mockRestore();
    vi.unstubAllGlobals();
  };
}

describe("BrowserWorkspace", () => {
  it("says once, in plain words, that this window can't use the thread's browser", async () => {
    const browser = client();
    vi.mocked(browser.inspectThread).mockRejectedValue(
      new BrowserAutomationClientFailure(
        "unauthorized",
        "Browser thread is not owned by this window authority.",
      ),
    );
    const tab = {
      kind: "browser",
      id: "90000000-0000-4000-8000-000000000011",
      mode: "work",
      title: "Browser",
      threadId,
    } as const;
    render(<BrowserWorkspace client={browser} tab={tab as never} />);
    const state = await screen.findByRole("alert");
    expect(
      within(state).getByRole("heading", { name: "This window can't use this thread's browser" }),
    ).toBeVisible();
    expect(state).toHaveTextContent(
      "The thread may have moved to another Project, or this window no longer has access to it.",
    );
    // No start screen that cannot start, and none of the host's own words.
    expect(screen.queryByRole("textbox", { name: "Browser URL" })).toBeNull();
    expect(screen.queryByText(/authority/)).toBeNull();
  });

  it("keeps the dock's name for a tab while its pane is still loading", () => {
    resetBrowserTabPages();
    const browser = client();
    browser.inspectThread = vi.fn(() => new Promise<never>(() => undefined)) as never;
    const tab = {
      kind: "browser",
      id: "90000000-0000-4000-8000-000000000010",
      mode: "work",
      title: "Browser",
      threadId,
    } as const;
    publishBrowserTabPage(String(threadId), "dock-tab", {
      title: "Earned",
      url: "https://www.example.org/",
    });
    const view = render(
      <BrowserWorkspace client={browser} dockTabId="dock-tab" tab={tab as never} />,
    );
    const stored = renderHook(() => useBrowserTabPages());
    expect(browserTabPageOf(stored.result.current, String(threadId), "dock-tab")?.title).toBe(
      "Earned",
    );
    view.unmount();
    resetBrowserTabPages();
  });

  // Opening a page records it as recent; a later test must not start from it.
  afterEach(() => globalThis.localStorage.clear());

  it("discards a prior host's availability before the replacement host answers", async () => {
    const browser = client();
    vi.mocked(browser.inspectThread).mockResolvedValue(
      decodeBrowserAutomationSnapshot({
        status: "ready",
        threadId,
        evidence: [],
        agentAvailability: { status: "available", readOnly: false },
      }),
    );
    const tab = {
      kind: "browser",
      id: "90000000-0000-4000-8000-000000000010",
      mode: "work",
      title: "Browser",
      threadId,
    } as const;
    const view = render(<BrowserWorkspace client={browser} tab={tab as never} />);
    // With no page open the sentence rides on the profile icon's tooltip.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Browser profile/ })).toHaveAttribute(
        "title",
        expect.stringContaining("Agent can use this Browser."),
      ),
    );
    expect(screen.queryByRole("img", { name: /idle/ })).toBeNull();
    const disconnected = client();
    vi.mocked(disconnected.inspectThread).mockRejectedValue(new Error("disconnected"));
    view.rerender(<BrowserWorkspace client={disconnected} tab={tab as never} />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Browser profile/ })).toHaveAttribute(
        "title",
        expect.stringContaining("Browser availability is unknown."),
      ),
    );
  });
  it("keeps an invalid host response inside polling failure handling", async () => {
    const browser = client();
    vi.mocked(browser.inspectThread).mockResolvedValue(undefined as never);
    render(
      <BrowserWorkspace
        client={browser}
        tab={{ kind: "browser", id: threadId, mode: "work", title: "Browser", threadId } as never}
      />,
    );
    expect(await screen.findByRole("button", { name: /^Browser profile/ })).toHaveAttribute(
      "title",
      expect.stringContaining("Browser availability is unknown."),
    );
    await waitFor(() => expect(browser.inspectThread).toHaveBeenCalled());
    expect(screen.getByRole("region", { name: "Browser automation" })).toBeVisible();
  });
  it("keeps compact browser chrome ahead of the live or remote page surface", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/browser-workspace.css"), "utf8");

    expect(styles.indexOf(".browser-workspace__chrome")).toBeGreaterThan(-1);
    expect(styles.indexOf(".browser-workspace__chrome")).toBeLessThan(
      styles.indexOf(".browser-workspace__native"),
    );
  });

  it("keeps tabs, notices, notes and the tool band at their own heights while the page fills the rest", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/browser-feedback.css"), "utf8");
    const workspace = readFileSync(
      resolve(process.cwd(), "src/styles/browser-workspace.css"),
      "utf8",
    );
    expect(workspace).toMatch(
      /\.browser-workspace \{[^}]*display: flex;\s*flex-direction: column;/,
    );
    expect(workspace).toMatch(/\.browser-workspace > \* \{\s*flex: none;/);
    for (const surface of ["start", "native", "remote", "markup-page"]) {
      expect(workspace).toMatch(
        new RegExp(`\\.browser-workspace__${surface}[^{}]*\\{\\s*flex: 1 1 0;`),
      );
    }
    const band = styles.match(/\n\.browser-annotate \{([^}]*)\}/)?.[1] ?? "";
    // One height whatever is armed or said, so a live page never resizes for a tool.
    expect(band).toMatch(/height:\s*var\(--oct-tool-bar-h\)/);
    expect(band).toMatch(/flex:\s*0 0 auto/);
    const row = styles.match(/(?:^|\n)\.product-feedback \{([^}]*)\}/)?.[1] ?? "";
    expect(row).toMatch(/flex:\s*0 0 auto/);
    expect(row).toMatch(/max-height:\s*min\(45%, 420px\)/);
  });

  it("stands a thread's recovery state in the middle of the pane", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
    expect(styles).toMatch(
      /:is\(\.checkout-workspace, \.folder-workspace, \.conversation-workspace\)\s*> \.shell-state:not\(\.shell-state--page, \[data-state="loading"\]\) \{\s*margin: auto;/,
    );
  });

  it("gives the address and page tabs separate rows while preserving the address width floor", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/browser-workspace.css"), "utf8");
    const field = styles.match(/\.browser-workspace__field \{([^}]*)\}/)?.[1] ?? "";

    // The address row and the find row are a tool's one slim bar, as every other.
    for (const row of ["browser-workspace__chrome", "browser-find"]) {
      expect(styles).toMatch(
        new RegExp(`\\.${row} \\{[^}]*[^-]height:\\s*var\\(--oct-tool-bar-h\\)`),
      );
    }
    expect(styles).toMatch(/\.browser-page-row > \.panel-tabs \{[^}]*height:\s*36px/);
    expect(field).toMatch(/min-width:\s*120px/);
    expect(field).toMatch(/height:\s*28px/);
    // One line stands under the whole head, and none between its rows.
    const head = styles.match(/\.browser-workspace__head \{([^}]*)\}/)?.[1] ?? "";
    expect(head).toMatch(/box-shadow:\s*inset 0 -1px 0/);
    for (const row of [
      "browser-workspace__chrome",
      "browser-page-row",
      "browser-workspace__agent-line",
    ]) {
      const body = styles.match(new RegExp(`\\n\\.${row} \\{([^}]*)\\}`))?.[1] ?? "";
      expect(body).toMatch(/height:/);
      expect(body).not.toMatch(/box-shadow|border-bottom/);
    }
  });

  it("reattaches the authoritative current thread context without renderer-local identity", async () => {
    const browser = client();
    vi.mocked(browser.inspectThread).mockResolvedValueOnce({
      status: "running",
      threadId: threadId as any,
      context: context as any,
      evidence: [],
    });
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000010" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );

    expect(await screen.findByRole("button", { name: "More Browser actions" })).toBeVisible();
    expect(browser.inspectThread).toHaveBeenCalledWith({ threadId }, expect.any(AbortSignal));
    expect(browser.inspect).not.toHaveBeenCalled();
  });

  it("shows the one context its tab was opened for, not the thread's current one", async () => {
    // A Local servers tab is bound to the context that Open created,
    // so a later Open for another server cannot take this tab's page away.
    const browser = client();
    const ownContext = { ...context, contextId: "60000000-0000-4000-8000-000000000002" };
    vi.mocked(browser.inspect).mockResolvedValue({
      status: "running",
      threadId: threadId as any,
      context: ownContext as any,
      evidence: [],
    });
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000011" as any,
          mode: "code",
          title: "Browser",
          threadId: threadId as any,
          contextId: ownContext.contextId as any,
        }}
      />,
    );

    await waitFor(() =>
      expect(browser.inspect).toHaveBeenCalledWith(
        { contextId: ownContext.contextId, threadId },
        expect.any(AbortSignal),
      ),
    );
    expect(browser.inspectThread).not.toHaveBeenCalled();
  });

  it("starts a repeated Browser tab fresh and reports the context it creates", async () => {
    const browser = client();
    const onContextCreated = vi.fn();
    vi.mocked(browser.inspectThread).mockResolvedValue(
      decodeBrowserAutomationSnapshot({
        status: "running",
        threadId,
        context,
        evidence: [],
        agentAvailability: { status: "omitted", reason: "no-tool-transport" },
      }),
    );
    render(
      <BrowserWorkspace
        client={browser}
        onContextCreated={onContextCreated}
        startFresh
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000099" as any,
          mode: "code",
          title: "Browser 2",
          threadId: threadId as any,
        }}
      />,
    );

    await act(async () => undefined);
    expect(await screen.findByText(/provider has no supported tool transport/)).toBeVisible();
    expect(browser.inspectThread).toHaveBeenCalledWith(
      { threadId, freshPicture: false },
      expect.any(AbortSignal),
    );
    expect(screen.getByRole("button", { name: "Start browser" })).toHaveAccessibleDescription(
      /Only you use this page/,
    );
    expect(screen.getByRole("textbox", { name: "Browser URL" })).toHaveAccessibleDescription(
      /Only you use this page/,
    );
    expect(onContextCreated).not.toHaveBeenCalled();
    enterAddress("https://example.com");
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    await waitFor(() => expect(onContextCreated).toHaveBeenCalledWith(context.contextId));
  });

  it("makes the first Browser tab the thread's shared page and gives the next its own page, address and title", async () => {
    // A stand-in that answers as the host does: an ordinary Open returns the
    // thread's shared page when it has one, and only an Open that asks for a
    // page of its own gets a new one. A page moves only to a site it was
    // opened for.
    type Page = { readonly context: typeof context; url?: string; title?: string };
    const pages = new Map<string, Page>();
    let shared: string | undefined;
    const snapshotOf = (contextId: string, failure?: object) => {
      const page = pages.get(contextId)!;
      return {
        status: failure === undefined ? "running" : "failed",
        threadId,
        context: page.context,
        ...(page.url === undefined
          ? {}
          : {
              observation: {
                contextId,
                actionId: context.actionId,
                correlationId: context.correlationId,
                authority,
                url: page.url,
                title: page.title,
                observedAt: "2026-07-27T20:01:00.000Z",
                stale: false,
              },
            }),
        ...(failure === undefined ? {} : { failure }),
        evidence: [],
      } as any;
    };
    const browser = client();
    vi.mocked(browser.create).mockImplementation(async (input) => {
      const own =
        input.dedicated === true || (input.ownPageWhenShared === true && shared !== undefined);
      if (!own && shared !== undefined) return snapshotOf(shared);
      const contextId = `60000000-0000-4000-8000-00000000010${String(pages.size + 1)}`;
      pages.set(contextId, { context: { ...context, contextId, policy: input.policy as any } });
      if (!own) shared = contextId;
      return snapshotOf(contextId);
    });
    vi.mocked(browser.act).mockImplementation(async (request) => {
      const contextId = String(request.contextId);
      const page = pages.get(contextId)!;
      if (request.kind !== "navigate" || request.target === undefined) return snapshotOf(contextId);
      const target = new URL(request.target);
      const admits = page.context.policy.allowedOrigins;
      if (!admits.includes("*") && !admits.includes(target.origin)) {
        return snapshotOf(contextId, {
          category: "policy-denied",
          reason: "origin-not-approved",
          message: "The requested site is outside this page's approved origins.",
        });
      }
      page.url = target.href;
      page.title = `Page on port ${target.port}`;
      return snapshotOf(contextId);
    });
    vi.mocked(browser.inspect).mockImplementation(async (input) =>
      snapshotOf(String(input.contextId)),
    );
    vi.mocked(browser.inspectThread).mockImplementation(async () =>
      shared === undefined
        ? ({ status: "ready", threadId, evidence: [] } as any)
        : snapshotOf(shared),
    );
    const onContextCreated = vi.fn();
    // Both start fresh, as every tab opened from the tool row does.
    const first = render(
      <BrowserWorkspace
        client={browser}
        startFresh
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000001" as any,
          mode: "code",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );
    const second = render(
      <BrowserWorkspace
        client={browser}
        onContextCreated={onContextCreated}
        startFresh
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000099" as any,
          mode: "code",
          title: "Browser 2",
          threadId: threadId as any,
        }}
      />,
    );
    const open = async (pane: typeof first, address: string) => {
      const view = within(pane.container);
      fireEvent.change(view.getByRole("textbox", { name: "Browser URL" }), {
        target: { value: address },
      });
      fireEvent.click(await view.findByRole("button", { name: "Start browser" }));
    };

    await open(first, "http://127.0.0.1:4101/");
    await within(first.container).findByText("Page on port 4101");
    await open(second, "http://127.0.0.1:4102/");
    await within(second.container).findByText("Page on port 4102");

    // The first tab opened the thread's shared page, the one the agent's tool
    // uses; the second asked for a page of its own and is bound to it.
    // This pane has no desktop Browser, so each page holds the site typed: the
    // headless Browser cannot keep a typed address's redirect off this
    // computer's network.
    expect(
      vi.mocked(browser.create).mock.calls.map(([input]) => input.policy.allowedOrigins),
    ).toEqual([["http://127.0.0.1:4101"], ["http://127.0.0.1:4102"]]);
    // Both asked the host to choose; neither chose for itself.
    expect(
      vi
        .mocked(browser.create)
        .mock.calls.map(([input]) => [input.ownPageWhenShared, input.dedicated]),
    ).toEqual([
      [true, undefined],
      [true, undefined],
    ]);
    expect(pages.size).toBe(2);
    const own = [...pages.keys()].find((contextId) => contextId !== shared);
    expect(onContextCreated).toHaveBeenCalledWith(own);
    // Each tab shows its own page: address, title, and no refusal over either.
    for (const [pane, port, other] of [
      [first, "4101", "4102"],
      [second, "4102", "4101"],
    ] as const) {
      const view = within(pane.container);
      expect(view.getByRole("textbox", { name: "Browser URL" })).toHaveValue(
        `http://127.0.0.1:${port}/`,
      );
      expect(view.getByText(`Page on port ${port}`)).toBeInTheDocument();
      expect(view.queryByText(`Page on port ${other}`)).toBeNull();
      expect(view.queryByText(/approved origins/)).toBeNull();
    }
  });

  it.each([
    {
      name: "a move to another site",
      failure: {
        category: "policy-denied",
        reason: "origin-not-approved",
        refusedOrigin: "https://www.elsewhere.example",
        message:
          "The page moved to https://www.elsewhere.example, which is outside this page's approved origins. Call stop, then navigate to the intended URL, keeping the same profile argument if one was used, to request that site's approval. For SSO in the Octant app's Browser, call sign-in so the person can finish signing in.",
      },
      shown:
        "This address leads to www.elsewhere.example, a different site, so it was not opened. To go there, type www.elsewhere.example in the address bar.",
    },
    {
      name: "a request for another site",
      failure: {
        category: "policy-denied",
        reason: "origin-not-approved",
        message:
          "The requested site is outside this page's approved origins. Call stop, then navigate to the intended URL, keeping the same profile argument if one was used, to request that site's approval. For SSO in the Octant app's Browser, call sign-in so the person can finish signing in.",
      },
      shown:
        "This page is open for one site only, so a request for another site was refused. To browse another site here, type its address in the address bar.",
    },
  ])("tells the person about $name in their own words, never the agent's", async (row) => {
    const browser = client();
    vi.mocked(browser.inspectThread).mockResolvedValue(
      decodeBrowserAutomationSnapshot({
        status: "failed",
        threadId,
        context,
        failure: row.failure,
        evidence: [],
      }),
    );
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000001" as any,
          mode: "code",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );

    expect(await screen.findByText(row.shown)).toBeVisible();
    expect(screen.queryByText(/Call stop|approved origins|call sign-in/)).toBeNull();
  });

  it("typing an address on a Private page loads it in the same page and opens no other page", async () => {
    const browser = client();
    const privatePage = { ...context, policy: { ...context.policy, allowedOrigins: ["*"] } };
    vi.mocked(browser.inspect).mockResolvedValue({
      status: "running",
      threadId,
      context: privatePage,
      evidence: [],
    } as any);
    const onContextCreated = vi.fn();
    render(
      <BrowserWorkspace
        client={browser}
        onContextCreated={onContextCreated}
        startFresh
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000021" as any,
          mode: "code",
          title: "Browser",
          threadId: threadId as any,
          contextId: privatePage.contextId as any,
        }}
      />,
    );
    await screen.findByRole("button", { name: "More Browser actions" });

    enterAddress("https://elsewhere.example/news");
    fireEvent.submit(screen.getByRole("textbox", { name: "Browser URL" }));

    await waitFor(() =>
      expect(browser.act).toHaveBeenCalledWith(
        expect.objectContaining({
          contextId: privatePage.contextId,
          kind: "navigate",
          target: "https://elsewhere.example/news",
        }),
      ),
    );
    expect(browser.create).not.toHaveBeenCalled();
    expect(browser.stop).not.toHaveBeenCalled();
    expect(onContextCreated).not.toHaveBeenCalled();
  });

  it("two Browser tabs keep their own addresses when one navigates", async () => {
    const host = standInHost();
    const first = renderTab(host.browser, "90000000-0000-4000-8000-000000000031");
    const second = renderTab(host.browser, "90000000-0000-4000-8000-000000000032");
    await openIn(first.pane, "http://127.0.0.1:4101/");
    await within(first.pane.container).findByText("Page on port 4101");
    await openIn(second.pane, "http://127.0.0.1:4102/");
    await within(second.pane.container).findByText("Page on port 4102");
    const secondPage = second.reported();

    const firstPage = first.reported();

    // The headless page holds the one site it was opened for; typing another
    // site in the first tab changes only that tab's page.
    navigateIn(first.pane, "http://127.0.0.1:4103/");
    await within(first.pane.container).findByText("Page on port 4103");

    expect(host.browser.stop).not.toHaveBeenCalled();
    expect(host.pages.size).toBe(2);
    expect(first.reported()).toBe(firstPage);
    expect(host.pages.get(String(firstPage))?.url).toBe("http://127.0.0.1:4103/");
    expect(second.reported()).toBe(secondPage);
    expect(host.pages.get(String(secondPage))?.url).toBe("http://127.0.0.1:4102/");
    const view = within(second.pane.container);
    expect(view.getByRole("textbox", { name: "Browser URL" })).toHaveValue(
      "http://127.0.0.1:4102/",
    );
    expect(view.getByText("Page on port 4102")).toBeInTheDocument();
    expect(view.queryByText("Page on port 4103")).toBeNull();
  });

  it("a Browser tab names its page to the dock before the page finishes loading", async () => {
    // The host announces a page a tab opens, as it announces an agent's
    // session, and the dock opens the thread's shared Browser tab for any page
    // no tab is bound to. A tab that told the dock its page only once the page
    // had loaded left that announcement unbound, so a second tab opened on the
    // same page. The tab reports the page as soon as the host has opened it.
    const host = standInHost();
    let finishLoading: () => void = () => undefined;
    const loads = vi.mocked(host.browser.act).getMockImplementation()!;
    vi.mocked(host.browser.act).mockImplementation(
      (request) =>
        new Promise((resolve) => {
          finishLoading = () => void loads(request).then(resolve);
        }) as any,
    );
    const first = renderTab(host.browser, "90000000-0000-4000-8000-000000000041");

    await openIn(first.pane, "http://127.0.0.1:4101/");
    await waitFor(() => expect(host.pages.size).toBe(1));
    const opened = [...host.pages.keys()][0];

    // Still loading: the dock already knows the page is this tab's.
    await waitFor(() => expect(first.reported()).toBe(opened));
    expect(host.shared).toBe(opened);
    await act(async () => finishLoading());
    await within(first.pane.container).findByText("Page on port 4101");
    expect(first.onContextCreated).toHaveBeenCalledOnce();
  });

  it("opens no second dock tab when the host announces a page before its open has answered", async () => {
    // The host lists a page while it is still opening, and the thread's
    // activity read announces it; a cold headless start outlasts that read.
    const browser = client();
    let answerOpen: () => void = () => undefined;
    vi.mocked(browser.create).mockImplementation(
      () =>
        new Promise((resolve) => {
          answerOpen = () => resolve({ status: "running", threadId, context, evidence: [] } as any);
        }) as any,
    );
    const tabId = "90000000-0000-4000-8000-000000000071";
    let dock: ThreadUtilityDockState = addUtilityTabState({ tabs: [] }, "browser", tabId);
    render(
      <BrowserWorkspace
        client={browser}
        onContextCreated={(contextId) => {
          dock = updateUtilityTabBrowserContext(dock, tabId, String(contextId));
        }}
        startFresh
        tab={{
          kind: "browser",
          id: tabId as any,
          mode: "code",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );
    await act(async () => undefined);
    enterAddress("https://example.com/");
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    await waitFor(() => expect(browser.create).toHaveBeenCalled());

    // The announcement reaches the dock first, as App's offer handler settles it.
    settleBrowserOffer({
      threadId,
      sessionIds: [context.contextId],
      held: () => announcedBrowserSessionsHeld(dock, [context.contextId]),
      wants: () => true,
      open: () => {
        dock = openUtilityTabState(dock, "browser");
      },
    });
    await act(async () => answerOpen());
    await waitFor(() => expect(browser.act).toHaveBeenCalled());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(dock.tabs).toEqual([
      { id: tabId, surface: "browser", browserContextId: context.contextId },
    ]);
  });

  it("opens the shared Browser tab for an agent's page once a tab's open that failed has settled", async () => {
    const browser = client();
    let failOpen: () => void = () => undefined;
    vi.mocked(browser.create).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failOpen = () => reject(new Error("The browser could not start."));
        }) as any,
    );
    const tabId = "90000000-0000-4000-8000-000000000072";
    let dock: ThreadUtilityDockState = addUtilityTabState({ tabs: [] }, "browser", tabId);
    render(
      <BrowserWorkspace
        client={browser}
        onContextCreated={(contextId) => {
          dock = updateUtilityTabBrowserContext(dock, tabId, String(contextId));
        }}
        startFresh
        tab={{
          kind: "browser",
          id: tabId as any,
          mode: "code",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );
    await act(async () => undefined);
    enterAddress("https://example.com/");
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    await waitFor(() => expect(browser.create).toHaveBeenCalled());

    const agentPage = "60000000-0000-4000-8000-000000000072";
    settleBrowserOffer({
      threadId,
      sessionIds: [agentPage],
      held: () => announcedBrowserSessionsHeld(dock, [agentPage]),
      wants: () => true,
      open: () => {
        dock = openUtilityTabState(dock, "browser");
      },
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(dock.tabs.map((tab) => tab.id)).toEqual([tabId]);

    await act(async () => failOpen());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(dock.tabs.map((tab) => tab.id)).toEqual([tabId, "browser"]);
  });

  it("sends no address to the thread's page when it opened in another profile than the one chosen", async () => {
    // The tab last read no page; the agent opened one in the Personal profile
    // since, and an ordinary Open answers with it.
    const browser = client();
    const agentPage = {
      ...context,
      policy: { ...context.policy, profile: { kind: "personal" as const } },
    };
    vi.mocked(browser.create).mockResolvedValue({
      status: "running",
      threadId,
      context: agentPage,
      evidence: [],
    } as any);
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "browser" as any,
          mode: "code",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );
    await act(async () => undefined);
    enterAddress("https://typed.example/");
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));

    expect(
      await screen.findByText(
        "This thread's page is open in the Personal profile, so the address was not opened there.",
      ),
    ).toBeVisible();
    expect(vi.mocked(browser.create).mock.calls[0]?.[0].policy).not.toHaveProperty("profile");
    expect(browser.act).not.toHaveBeenCalled();
  });

  it.each([
    { name: "the headless Browser's page", policy: { allowedOrigins: ["https://example.com"] } },
    {
      name: "a Project profile page",
      policy: {
        allowedOrigins: ["https://example.com"],
        profile: { kind: "project", projectId: authority.projectId },
      },
    },
    {
      name: "a Personal profile page",
      policy: { allowedOrigins: ["https://example.com"], profile: { kind: "personal" } },
    },
    {
      name: "a local server's page in the desktop Browser",
      policy: { allowedOrigins: ["https://localhost:3000"], acceptsLocalCertificate: true },
      presentation: "native-live",
    },
  ])(
    "typing a new site on a page that holds one site navigates that page in place and admits only the typed site ($name)",
    async (row) => {
      const browser = client();
      const page = {
        ...context,
        policy: { ...context.policy, ...row.policy },
        ...("presentation" in row ? { presentation: row.presentation } : {}),
      };
      vi.mocked(browser.inspect).mockResolvedValue({
        status: "running",
        threadId,
        context: page,
        evidence: [],
      } as any);
      render(
        <BrowserWorkspace
          client={browser}
          startFresh
          tab={{
            kind: "browser",
            id: "90000000-0000-4000-8000-000000000051" as any,
            mode: "code",
            title: "Browser",
            threadId: threadId as any,
            contextId: page.contextId as any,
          }}
        />,
      );
      await screen.findByRole("button", { name: "More Browser actions" });

      enterAddress("https://typed.example/news");
      fireEvent.submit(screen.getByRole("textbox", { name: "Browser URL" }));

      // The host adds the typed site to this page; the pane asks for nothing else.
      await waitFor(() =>
        expect(browser.act).toHaveBeenCalledWith(
          expect.objectContaining({
            contextId: page.contextId,
            kind: "navigate",
            target: "https://typed.example/news",
          }),
        ),
      );
      expect(browser.stop).not.toHaveBeenCalled();
      expect(browser.create).not.toHaveBeenCalled();
    },
  );

  it("replaces a headless local server's page in the same tab when another site is typed", async () => {
    // That page ignores certificate errors for everything it loads, so it
    // gains no site; the address opens as an ordinary page in its place.
    const browser = client();
    const page = {
      ...context,
      presentation: "headless" as const,
      policy: {
        ...context.policy,
        allowedOrigins: ["https://localhost:3000"],
        acceptsLocalCertificate: true,
      },
    };
    const replacement = { ...context, contextId: "60000000-0000-4000-8000-000000000061" };
    vi.mocked(browser.inspect).mockImplementation(
      async (input) =>
        ({
          status: "running",
          threadId,
          context: String(input.contextId) === replacement.contextId ? replacement : page,
          evidence: [],
        }) as any,
    );
    vi.mocked(browser.create).mockResolvedValue({
      status: "running",
      threadId,
      context: replacement,
      evidence: [],
    } as any);
    const onContextCreated = vi.fn();
    render(
      <BrowserWorkspace
        client={browser}
        onContextCreated={onContextCreated}
        startFresh
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000061" as any,
          mode: "code",
          title: "Browser",
          threadId: threadId as any,
          contextId: page.contextId as any,
        }}
      />,
    );
    await screen.findByRole("button", { name: "More Browser actions" });

    enterAddress("https://github.com/");
    fireEvent.submit(screen.getByRole("textbox", { name: "Browser URL" }));

    await waitFor(() =>
      expect(browser.act).toHaveBeenCalledWith(
        expect.objectContaining({
          contextId: replacement.contextId,
          kind: "navigate",
          target: "https://github.com/",
        }),
      ),
    );
    expect(browser.stop).toHaveBeenCalledWith({ contextId: page.contextId, threadId });
    expect(browser.create).toHaveBeenCalledOnce();
    const opened = vi.mocked(browser.create).mock.calls[0]?.[0];
    expect(opened?.policy.allowedOrigins).toEqual(["https://github.com"]);
    expect(opened?.policy).not.toHaveProperty("acceptsLocalCertificate");
    expect(opened?.policy).not.toHaveProperty("profile");
    // The new page is this tab's: the dock binds it here and opens no other tab.
    expect(onContextCreated).toHaveBeenCalledOnce();
    expect(onContextCreated).toHaveBeenCalledWith(replacement.contextId);
    expect(browser.act).not.toHaveBeenCalledWith(
      expect.objectContaining({ contextId: page.contextId, kind: "navigate" }),
    );
  });

  it("refreshes when an agent creates or changes the thread-owned Browser context", async () => {
    const browser = client();
    vi.mocked(browser.inspectThread)
      .mockResolvedValueOnce({ status: "ready", threadId: threadId as any, evidence: [] })
      .mockResolvedValue({
        status: "running",
        threadId: threadId as any,
        context: context as any,
        observation: {
          contextId: context.contextId,
          actionId: context.actionId,
          correlationId: context.correlationId,
          authority,
          title: "Agent-updated page",
          url: "https://example.com/agent-updated",
          observedAt: "2026-07-27T20:01:00.000Z",
          stale: false,
        },
        evidence: [],
      } as any);

    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000012" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );

    expect(await screen.findByText("Agent-updated page", {}, { timeout: 2_000 })).toBeVisible();
    await waitFor(() =>
      expect(screen.getByLabelText("Browser URL")).toHaveValue("https://example.com/agent-updated"),
    );
    expect(browser.inspectThread).toHaveBeenCalledTimes(2);
  });

  it("offers the checkout's running servers and opens the one the person picks as the host prepared it", async () => {
    const listener = (port: number, extra: object) => ({
      listenerId: `lsn_${String(port).padStart(32, "0")}`,
      port,
      url: `http://localhost:${port}/`,
      processName: "node",
      attribution: "current-checkout",
      startSource: "terminal",
      bindScope: "loopback",
      health: "listening",
      openAvailable: true,
      stop: { kind: "unavailable" },
      ...extra,
    });
    localServers.snapshot = {
      threadId,
      projectId: authority.projectId,
      currentCheckout: [
        listener(5173, { framework: "vite", workspaceLabel: "web" }),
        listener(9229, { health: "unresponsive", openAvailable: false }),
      ],
      // An HTTPS dev server on a self-signed localhost certificate.
      other: [listener(3000, { framework: "next", url: "https://localhost:3000/" })],
      observedAt: "2026-07-27T20:00:00.000Z",
    };
    const opened: string[] = [];
    localServers.open = async (listenerId) => {
      opened.push(listenerId);
      return {
        url: "https://localhost:3000/",
        allowedOrigin: "https://localhost:3000",
        acceptsLocalCertificate: true,
      };
    };
    const browser = client();
    try {
      render(
        <BrowserWorkspace
          client={browser}
          projectId={authority.projectId as any}
          tab={{
            kind: "browser",
            id: "90000000-0000-4000-8000-000000000040" as any,
            mode: "code",
            title: "Browser",
            threadId: threadId as any,
          }}
        />,
      );

      // The servers are offered below, not written into the field as if loaded.
      expect(screen.getByRole("textbox", { name: "Browser URL" })).toHaveValue("");
      const servers = screen.getByRole("list", { name: "Running servers" });
      expect(
        Array.from(servers.querySelectorAll("button"), (row) => row.getAttribute("aria-label")),
      ).toEqual(["Open Vite · web at localhost:5173", "Open Next.js at localhost:3000"]);

      fireEvent.click(screen.getByRole("button", { name: "Open Next.js at localhost:3000" }));
      await waitFor(() =>
        expect(browser.create).toHaveBeenCalledWith(
          expect.objectContaining({
            policy: expect.objectContaining({
              allowedOrigins: ["https://localhost:3000"],
              acceptsLocalCertificate: true,
            }),
          }),
        ),
      );
      expect(opened).toEqual([`lsn_${"3000".padStart(32, "0")}`]);
    } finally {
      localServers.snapshot = undefined;
      localServers.open = async () => undefined;
    }
  });

  it("names two servers of one command by their folder, or by their port when they share it", async () => {
    const listener = (port: number, workingDirectory: string) => ({
      listenerId: `lsn_${String(port).padStart(32, "0")}`,
      port,
      url: `http://localhost:${port}/`,
      processName: "bun",
      workingDirectory,
      workspaceLabel: "server",
      attribution: "current-checkout",
      startSource: "terminal",
      bindScope: "loopback",
      health: "listening",
      openAvailable: true,
      stop: { kind: "unavailable" },
    });
    localServers.snapshot = {
      threadId,
      projectId: authority.projectId,
      currentCheckout: [
        listener(4100, "/repo/apps/server"),
        listener(4200, "/repo/apps/server"),
        listener(4300, "/repo/tools/server"),
      ],
      other: [],
      observedAt: "2026-07-27T20:00:00.000Z",
    };
    try {
      render(
        <BrowserWorkspace
          client={client()}
          projectId={authority.projectId as any}
          tab={{
            kind: "browser",
            id: "90000000-0000-4000-8000-000000000041" as any,
            mode: "code",
            title: "Browser",
            threadId: threadId as any,
          }}
        />,
      );
      const servers = screen.getByRole("list", { name: "Running servers" });
      expect(
        Array.from(servers.querySelectorAll("button"), (row) => row.getAttribute("aria-label")),
      ).toEqual([
        "Open bun · server at localhost:4100",
        "Open bun · server at localhost:4200",
        "Open bun · tools/server at localhost:4300",
      ]);
      // Where only the port tells two rows apart, it is their name, said once.
      expect(
        Array.from(servers.querySelectorAll("button"), (row) =>
          [
            row.querySelector(".browser-workspace__server-name")?.textContent,
            row.querySelector(".browser-workspace__server-meta")?.textContent,
          ].join(" / "),
        ),
      ).toEqual([
        "Port 4100 / bun · server",
        "Port 4200 / bun · server",
        "bun · tools/server / localhost:4300",
      ]);
    } finally {
      localServers.snapshot = undefined;
    }
  });

  it("renders unavailable truthfully when the tab has no owning thread", () => {
    render(
      <BrowserWorkspace
        client={client()}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000001" as any,
          mode: "work",
          title: "Browser",
        }}
      />,
    );
    // One line and one muted line, with no eyebrow over them.
    expect(screen.getByText("Browser needs a thread")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Open it from a thread with folder access. A page is isolated to the thread that owns it.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Browser unavailable")).not.toBeInTheDocument();
  });

  it("creates a server-owned context and navigates through the normalized client", async () => {
    const browser = client();
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000001" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );
    fireEvent.change(screen.getByLabelText("Browser URL"), {
      target: { value: "https://example.com/deeply/nested/start" },
    });
    const address = screen.getByTitle("https://example.com/deeply/nested/start");
    expect(address.querySelector(".kept-end__head")).toHaveAttribute(
      "data-text",
      "https://example.com/deeply/nested/",
    );
    expect(address.querySelector(".kept-end__tail")).toHaveAttribute("data-text", "start");
    expect(screen.getByRole("textbox", { name: "Browser URL" })).toHaveValue(
      "https://example.com/deeply/nested/start",
    );
    expect(screen.getByRole("textbox", { name: "Browser URL" }).closest("form")).toHaveAttribute(
      "novalidate",
    );
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    await waitFor(() => expect(browser.create).toHaveBeenCalledOnce());
    await waitFor(() => expect(browser.act).toHaveBeenCalledOnce());
    expect(screen.getByText("Browser running")).toBeInTheDocument();
    // The committed page is what a later Browser offers under Recent.
    await waitFor(() =>
      expect(
        JSON.parse(globalThis.localStorage.getItem("octant.browser.recent-pages.v1") ?? "[]"),
      ).toEqual([expect.objectContaining({ url: expect.stringMatching(/^https?:/) })]),
    );
    expect(screen.getByText("Example")).toBeInTheDocument();
    fireEvent.submit(screen.getByRole("textbox", { name: "Browser URL" }).closest("form")!);
    await waitFor(() => expect(browser.act).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("Selector")).not.toBeInTheDocument();
    expect(screen.queryByText("Value")).not.toBeInTheDocument();
  });

  it("offers the pages opened before on its start page and opens the one the person picks", async () => {
    globalThis.localStorage.setItem(
      "octant.browser.recent-pages.v1",
      JSON.stringify([
        {
          url: "https://example.com/docs",
          title: "Example Docs",
          openedAt: "2026-10-22T08:00:00.000Z",
        },
      ]),
    );
    const browser = client();
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000001" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );
    const recent = screen.getByRole("region", { name: "Recent pages" });
    expect(within(recent).getByText("Example Docs")).toBeVisible();
    fireEvent.click(within(recent).getByRole("button", { name: "Open example.com/docs" }));
    await waitFor(() => expect(browser.create).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(browser.act).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "navigate", target: "https://example.com/docs" }),
      ),
    );
  });

  it("shows security for the committed page instead of the editable address", async () => {
    const browser = client();
    vi.mocked(browser.inspectThread).mockResolvedValueOnce({
      status: "running",
      threadId: threadId as any,
      context: context as any,
      observation: {
        contextId: context.contextId,
        actionId: context.actionId,
        correlationId: context.correlationId,
        authority,
        url: "https://example.com/",
        observedAt: "2026-07-27T20:01:00.000Z",
        stale: false,
      },
      evidence: [],
    } as any);
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000016" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );
    expect(await screen.findByLabelText("Secure HTTPS")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Browser URL"), {
      target: { value: "http://example.com" },
    });
    expect(screen.getByLabelText("Secure HTTPS")).toBeInTheDocument();
    expect(screen.queryByLabelText("Not secure HTTP")).not.toBeInTheDocument();
  });

  it("names the open page's host first, and takes the whole address on the first click", async () => {
    const browser = client();
    vi.mocked(browser.inspectThread).mockResolvedValueOnce({
      status: "running",
      threadId: threadId as any,
      context: context as any,
      observation: {
        contextId: context.contextId,
        actionId: context.actionId,
        correlationId: context.correlationId,
        authority,
        url: "https://shop.example/orders/1042?tab=history",
        observedAt: "2026-07-27T20:01:00.000Z",
        stale: false,
      },
      evidence: [],
    } as any);
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000017" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );
    await screen.findByLabelText("Secure HTTPS");
    const address = screen.getByRole<HTMLInputElement>("textbox", { name: "Browser URL" });
    const atRest = () => document.querySelector(".browser-workspace__address-preview");
    // The field takes the open page's address just after the page is known.
    await waitFor(() =>
      expect(atRest()?.querySelector(".browser-address__host")).toHaveTextContent("shop.example"),
    );
    expect(atRest()).toHaveTextContent("shop.example/orders/1042?tab=history");
    // The field itself holds the whole address, which the first click takes.
    expect(address).toHaveValue("https://shop.example/orders/1042?tab=history");
    const person = userEvent.setup();
    await person.click(address);
    expect([address.selectionStart, address.selectionEnd]).toEqual([0, address.value.length]);
    // The next click puts the caret where it is pressed.
    await person.pointer({ target: address, offset: 8, keys: "[MouseLeft]" });
    expect([address.selectionStart, address.selectionEnd]).toEqual([8, 8]);
    // A text that is only written is no page's address yet, and is drawn as it is written.
    await person.clear(address);
    await person.type(address, "http://other.example/a");
    expect(atRest()).toHaveTextContent("http://other.example/a");
    expect(atRest()?.querySelector(".browser-address__host")).toBeNull();
  });

  it("renders the host-owned screenshot preview inside the Browser tab", async () => {
    const browser = client();
    vi.mocked(browser.inspectThread).mockResolvedValueOnce({
      status: "running",
      threadId: threadId as any,
      context: context as any,
      observation: {
        contextId: context.contextId,
        actionId: context.actionId,
        correlationId: context.correlationId,
        authority,
        url: "https://example.com/start",
        title: "Example",
        contentHash: "a".repeat(64),
        screenshotDataUrl: "data:image/png;base64,AQID",
        observedAt: "2026-07-27T20:01:00.000Z",
        stale: false,
      },
      evidence: [],
    } as any);
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000010" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );

    expect(await screen.findByRole("img", { name: "Example browser preview" })).toHaveAttribute(
      "src",
      "data:image/png;base64,AQID",
    );
  });

  it("renders the authoritative headless fallback when native routing was unavailable", async () => {
    const browser = client();
    const attachBrowserSurface = vi.fn(async () => ({}) as any);
    vi.mocked(browser.inspectThread).mockResolvedValueOnce({
      status: "running",
      threadId: threadId as any,
      context: { ...context, presentation: "headless" } as any,
      observation: {
        contextId: context.contextId,
        actionId: context.actionId,
        correlationId: context.correlationId,
        authority,
        revision: 1,
        screenshotDataUrl: "data:image/png;base64,AQID",
        observedAt: "2026-07-27T20:01:00.000Z",
        stale: false,
      },
      evidence: [],
    } as any);
    render(
      <BrowserWorkspace
        client={browser}
        hostBridge={
          {
            attachBrowserSurface,
            detachBrowserSurface: vi.fn(async () => undefined),
            getHostCapabilities: vi.fn(async () => ({ liveBrowserSupported: true }) as any),
            updateBrowserSurfaceBounds: vi.fn(async () => undefined),
          } as any
        }
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000019" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );

    expect(
      await screen.findByRole("application", { name: "Interactive headless Browser preview" }),
    ).toBeVisible();
    expect(attachBrowserSurface).not.toHaveBeenCalled();
  });

  it("routes web preview pointer, keyboard, and wheel input through the owned context", async () => {
    const browser = client();
    vi.mocked(browser.inspectThread).mockResolvedValueOnce({
      status: "running",
      threadId: threadId as any,
      context: context as any,
      observation: {
        contextId: context.contextId,
        actionId: context.actionId,
        correlationId: context.correlationId,
        authority,
        url: "https://example.com/start",
        title: "Example",
        revision: 7,
        screenshotDataUrl: "data:image/png;base64,AQID",
        observedAt: "2026-07-27T20:01:00.000Z",
        stale: false,
      },
      evidence: [],
    } as any);
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000018" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );

    const preview = await screen.findByRole("img", { name: "Example browser preview" });
    Object.defineProperties(preview, {
      naturalWidth: { configurable: true, value: 1280 },
      naturalHeight: { configurable: true, value: 720 },
    });
    vi.spyOn(preview, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 640,
      bottom: 360,
      width: 640,
      height: 360,
      toJSON: () => undefined,
    });
    const surface = screen.getByRole("application", {
      name: "Interactive headless Browser preview",
    });

    fireEvent.click(preview, { clientX: 320, clientY: 180 });
    await waitFor(() =>
      expect(browser.act).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "click",
          point: { x: 0.5, y: 0.5 },
          expectedObservationRevision: 7,
        }),
      ),
    );

    fireEvent.keyDown(surface, { key: "h" });
    fireEvent.keyDown(surface, { key: "Enter" });
    fireEvent.wheel(surface, { deltaY: 240 });
    await waitFor(() => {
      expect(browser.act).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "type", value: "h" }),
      );
      expect(browser.act).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "press", value: "Enter" }),
      );
      expect(browser.act).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "scroll", deltaY: 240 }),
      );
    });
  });

  it("reloads the headless page through the authoritative Browser action", async () => {
    const browser = client();
    vi.mocked(browser.inspectThread).mockResolvedValueOnce({
      status: "running",
      threadId: threadId as any,
      context: context as any,
      evidence: [],
    } as any);
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000015" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );

    expect(await screen.findByRole("button", { name: "More Browser actions" })).toBeVisible();
    enterAddress("https://example.com");
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() =>
      expect(browser.act).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "navigate", target: "https://example.com/" }),
      ),
    );
  });

  describe("Screenshot control", () => {
    const tab = {
      kind: "browser" as const,
      id: "90000000-0000-4000-8000-000000000031" as any,
      mode: "work" as const,
      title: "Browser",
      threadId: threadId as any,
    };
    const observation = (extra: object = {}) => ({
      contextId: context.contextId,
      actionId: context.actionId,
      correlationId: context.correlationId,
      authority,
      url: "https://example.com/current",
      observedAt: "2026-07-27T20:01:00.000Z",
      stale: false,
      ...extra,
    });

    function withContext(takeCapture?: BrowserAutomationClient["takeCapture"]) {
      const browser = client();
      vi.mocked(browser.inspectThread).mockResolvedValue({
        status: "running",
        threadId: threadId as any,
        context: { ...context, presentation: "headless" } as any,
        observation: observation() as any,
        evidence: [],
      } as any);
      if (takeCapture !== undefined) browser.takeCapture = takeCapture;
      return browser;
    }

    it("keeps a capture through takeCapture and leaves Refresh preview as an ordinary action", async () => {
      const takeCapture = vi.fn(
        async () =>
          ({
            status: "running",
            threadId,
            context,
            observation: observation({
              capture: { status: "kept", captureId: "a0000000-0000-4000-8000-000000000001" },
            }),
            evidence: [],
          }) as any,
      );
      const browser = withContext(takeCapture);
      render(<BrowserWorkspace client={browser} tab={tab} />);

      await chooseMoreAction("Screenshot");
      await waitFor(() =>
        expect(takeCapture).toHaveBeenCalledWith({
          threadId,
          request: expect.objectContaining({ kind: "screenshot", contextId: context.contextId }),
        }),
      );
      expect(browser.act).not.toHaveBeenCalled();

      fireEvent.click(await screen.findByRole("button", { name: "Refresh preview" }));
      await waitFor(() =>
        expect(browser.act).toHaveBeenCalledWith(expect.objectContaining({ kind: "screenshot" })),
      );
      expect(takeCapture).toHaveBeenCalledOnce();
    });

    it("says why a screenshot was not kept without blocking the page", async () => {
      const takeCapture = vi.fn(
        async () =>
          ({
            status: "running",
            threadId,
            context,
            observation: observation({ capture: { status: "not-kept", reason: "too-large" } }),
            evidence: [],
          }) as any,
      );
      render(<BrowserWorkspace client={withContext(takeCapture)} tab={tab} />);
      await chooseMoreAction("Screenshot");
      expect(
        await screen.findByText("This screenshot could not be kept: the picture is too large."),
      ).toBeVisible();
      expect(
        screen.getByRole("application", { name: "Interactive headless Browser preview" }),
      ).toBeVisible();
      expect(await moreActionNames()).toContain("Screenshot");
    });

    it("records from More and from a Shift-click on Screenshot", async () => {
      const takeCapture = vi.fn(
        async () =>
          ({
            status: "running",
            threadId,
            context,
            observation: observation(),
            evidence: [],
          }) as any,
      );
      render(<BrowserWorkspace client={withContext(takeCapture)} tab={tab} />);
      await chooseMoreAction("Record");
      await waitFor(() =>
        expect(takeCapture).toHaveBeenLastCalledWith({
          threadId,
          request: expect.objectContaining({ kind: "record-start", contextId: context.contextId }),
        }),
      );
      await openMore();
      const screenshot = await screen.findByRole("menuitem", { name: "Screenshot" });
      expect(screenshot).toHaveAccessibleDescription("Shift-click or Shift+Enter to record");
      // A pointer click reports its click count; a click the keyboard makes does not.
      fireEvent.click(screenshot, { shiftKey: true, detail: 1 });
      await waitFor(() => expect(takeCapture).toHaveBeenCalledTimes(2));
      expect(takeCapture).toHaveBeenLastCalledWith({
        threadId,
        request: expect.objectContaining({ kind: "record-start" }),
      });
    });

    it("keeps the host's words when a screenshot fails on a page that did load", async () => {
      const takeCapture = vi.fn(async () => {
        throw new BrowserAutomationClientFailure("failed", "Storage write failed.");
      });
      render(<BrowserWorkspace client={withContext(takeCapture)} tab={tab} />);
      await chooseMoreAction("Screenshot");
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Storage write failed.");
      expect(alert).not.toHaveTextContent("Nothing answered");
      // Try again loads the page anew, which a failed screenshot must not offer.
      expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    });

    it("keeps the host's words when it answers a failed screenshot with the page", async () => {
      const takeCapture = vi.fn(
        async () =>
          ({
            status: "failed",
            threadId,
            context,
            observation: observation(),
            failure: { category: "failed", message: "The browser action failed." },
            evidence: [],
          }) as any,
      );
      render(<BrowserWorkspace client={withContext(takeCapture)} tab={tab} />);
      await chooseMoreAction("Screenshot");
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("The browser action failed.");
      expect(alert).not.toHaveTextContent("Nothing answered");
      expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    });

    it("records from the keyboard alone, through More > Record and Shift+Enter on Screenshot", async () => {
      const takeCapture = vi.fn(
        async () =>
          ({
            status: "running",
            threadId,
            context,
            observation: observation(),
            evidence: [],
          }) as any,
      );
      render(<BrowserWorkspace client={withContext(takeCapture)} tab={tab} />);
      const trigger = await screen.findByRole("button", { name: "More Browser actions" });
      const chooseByKeyboard = async (name: string, keys: string) => {
        trigger.focus();
        await userEvent.keyboard("{Enter}");
        const item = await screen.findByRole("menuitem", { name });
        while (document.activeElement !== item) await userEvent.keyboard("{ArrowDown}");
        await userEvent.keyboard(keys);
      };
      await chooseByKeyboard("Record", "{Enter}");
      await waitFor(() =>
        expect(takeCapture).toHaveBeenLastCalledWith({
          threadId,
          request: expect.objectContaining({ kind: "record-start" }),
        }),
      );
      await chooseByKeyboard("Screenshot", "{Shift>}{Enter}{/Shift}");
      await waitFor(() => expect(takeCapture).toHaveBeenCalledTimes(2));
      expect(takeCapture).toHaveBeenLastCalledWith({
        threadId,
        request: expect.objectContaining({ kind: "record-start" }),
      });
      await chooseByKeyboard("Screenshot", "{Enter}");
      await waitFor(() => expect(takeCapture).toHaveBeenCalledTimes(3));
      expect(takeCapture).toHaveBeenLastCalledWith({
        threadId,
        request: expect.objectContaining({ kind: "screenshot" }),
      });
      // Shift+Enter that opens the menu is not a Shift on the item chosen
      // after it, here by a screen reader's click, which carries no modifier.
      trigger.focus();
      await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
      fireEvent.click(await screen.findByRole("menuitem", { name: "Screenshot" }), { detail: 0 });
      await waitFor(() => expect(takeCapture).toHaveBeenCalledTimes(4));
      expect(takeCapture).toHaveBeenLastCalledWith({
        threadId,
        request: expect.objectContaining({ kind: "screenshot" }),
      });
    });

    it("shows Stop recording in the toolbar while the person records, and stops there", async () => {
      let recording = true;
      const answer = () =>
        ({
          status: "running",
          threadId,
          context: { ...context, presentation: "headless" },
          observation: observation(),
          evidence: [],
          ...(recording
            ? {
                recording: { by: "person", startedAt: new Date(Date.now() - 65_000).toISOString() },
              }
            : {}),
        }) as any;
      const takeCapture = vi.fn(async () => {
        recording = false;
        return {
          ...answer(),
          observation: observation({
            capture: { status: "kept", captureId: "a0000000-0000-4000-8000-000000000003" },
          }),
        } as any;
      });
      const browser = withContext(takeCapture);
      vi.mocked(browser.inspectThread).mockImplementation(async () => answer());
      render(<BrowserWorkspace client={browser} tab={tab} />);
      const stop = await screen.findByRole("button", { name: "Stop recording" });
      // Counted from when this client read it running: a host start a minute
      // behind this client's clock adds no minute the recording does not have.
      expect(stop).toHaveAttribute("title", expect.stringMatching(/^Stop recording \(0:0\d\)$/));
      expect(await moreActionNames()).toContain("Stop recording");
      expect(await moreActionNames()).not.toContain("Record");
      await userEvent.click(stop);
      await waitFor(() =>
        expect(takeCapture).toHaveBeenCalledWith({
          threadId,
          request: expect.objectContaining({ kind: "record-stop" }),
        }),
      );
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Stop recording" })).not.toBeInTheDocument(),
      );
      expect(await moreActionNames()).toContain("Record");
    });

    it("stops counting and says why when a recording ended on its own, and saves it there", async () => {
      const startedAt = new Date(Date.now() - 600_000);
      const answer = () =>
        ({
          status: "running",
          threadId,
          context: { ...context, presentation: "headless" },
          observation: observation(),
          evidence: [],
          recording: {
            by: "person",
            startedAt: startedAt.toISOString(),
            ended: {
              at: new Date(startedAt.getTime() + 42_000).toISOString(),
              reason: "size-limit",
            },
          },
        }) as any;
      const takeCapture = vi.fn(async () => answer());
      const browser = withContext(takeCapture);
      vi.mocked(browser.inspectThread).mockImplementation(async () => answer());
      render(<BrowserWorkspace client={browser} tab={tab} />);
      const save = await screen.findByRole("button", { name: "Save recording" });
      // Ten minutes after it started, the length is still the 42 seconds it ran.
      expect(save).toHaveAttribute(
        "title",
        "Recording ended at 0:42: it reached its size limit. Save recording",
      );
      expect(screen.queryByRole("button", { name: "Stop recording" })).not.toBeInTheDocument();
      await userEvent.click(save);
      await waitFor(() =>
        expect(takeCapture).toHaveBeenCalledWith({
          threadId,
          request: expect.objectContaining({ kind: "record-stop" }),
        }),
      );
    });

    it("says a recording was lost when the Browser that held it exited, and offers no save", async () => {
      const startedAt = new Date(Date.now() - 600_000);
      const answer = () =>
        ({
          status: "stale",
          threadId,
          context: { ...context, presentation: "headless", state: "stopped" },
          observation: observation(),
          evidence: [],
          failure: {
            category: "stale",
            message: "The owned browser process exited and this context is no longer usable.",
          },
          recording: {
            by: "person",
            startedAt: startedAt.toISOString(),
            ended: {
              at: new Date(startedAt.getTime() + 42_000).toISOString(),
              reason: "browser-exited",
            },
          },
        }) as any;
      const browser = withContext(vi.fn(async () => answer()));
      vi.mocked(browser.inspectThread).mockImplementation(async () => answer());
      render(<BrowserWorkspace client={browser} tab={tab} />);
      expect(
        await screen.findByLabelText(
          /Recording ended at 0:42: the Browser stopped, and nothing of it was kept/,
        ),
      ).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Save recording" })).not.toBeInTheDocument();
    });

    it("shows a running recording as ended once a later read says it stopped, though the page stayed the same", async () => {
      const startedAt = new Date(Date.now() - 5_000).toISOString();
      const sameObservation = observation();
      let ended = false;
      const answer = () =>
        ({
          status: "running",
          threadId,
          context: { ...context, presentation: "headless" },
          observation: sameObservation,
          evidence: [],
          recording: {
            by: "person",
            startedAt,
            ...(ended ? { ended: { at: startedAt, reason: "viewport-changed" } } : {}),
          },
        }) as any;
      const browser = withContext(vi.fn(async () => answer()));
      vi.mocked(browser.inspectThread).mockImplementation(async () => answer());
      render(<BrowserWorkspace client={browser} tab={tab} />);
      expect(await screen.findByRole("button", { name: "Stop recording" })).toBeVisible();
      ended = true;
      expect(
        await screen.findByRole("button", { name: "Save recording" }, { timeout: 3_000 }),
      ).toHaveAttribute("title", "Recording ended at 0:00: the page changed size. Save recording");
    });

    it("is absent when the client cannot keep a capture", async () => {
      render(<BrowserWorkspace client={withContext()} tab={tab} />);
      expect(await screen.findByRole("button", { name: "More Browser actions" })).toBeVisible();
      expect(await moreActionNames()).not.toContain("Screenshot");
    });
    describe("Draw on page", () => {
      const captureId = "a0000000-0000-4000-8000-000000000002";
      const pictureUrl = "data:image/png;base64,iVBORw0KGgo=";
      const originalImage = globalThis.Image;

      class LoadedImage {
        naturalWidth = 400;
        naturalHeight = 200;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_value: string) {
          queueMicrotask(() => this.onload?.());
        }
      }

      afterEach(() => {
        globalThis.Image = originalImage;
        pointing.armed = false;
      });

      function keptCapture() {
        return vi.fn(
          async () =>
            ({
              status: "running",
              threadId,
              context,
              observation: observation({ capture: { status: "kept", captureId } }),
              evidence: [],
            }) as any,
        );
      }

      function drawable(takeCapture: BrowserAutomationClient["takeCapture"] = keptCapture()) {
        globalThis.Image = LoadedImage as unknown as typeof Image;
        const browser = withContext(takeCapture);
        browser.readCapture = vi.fn(async () => ({ captureId, dataUrl: pictureUrl }) as any);
        return browser;
      }

      async function openDrawing(browser: BrowserAutomationClient) {
        render(<BrowserWorkspace canDrawOnPage client={browser} tab={tab} />);
        await chooseDrawOnPage();
        return screen.findByRole(
          "toolbar",
          { name: "Drawing tools" },
          { timeout: DRAWING_OPENS_WITHIN_MS },
        );
      }

      it("opens the drawing on the tool chosen in the page's toolbar, and ends it from there", async () => {
        render(<BrowserWorkspace canDrawOnPage client={drawable()} tab={tab} />);
        const tools = await screen.findByRole(
          "toolbar",
          { name: "Page tools" },
          { timeout: DRAWING_OPENS_WITHIN_MS },
        );
        // Nothing is armed, so there is nothing to cancel.
        expect(within(tools).getByRole("button", { name: "Cancel" })).toBeDisabled();
        await act(async () => {});
        fireEvent.click(within(tools).getByRole("button", { name: "Box on page" }));
        const drawing = await screen.findByRole(
          "toolbar",
          { name: "Drawing tools" },
          { timeout: DRAWING_OPENS_WITHIN_MS },
        );
        expect(within(drawing).getByRole("button", { name: "Box" })).toHaveAttribute(
          "aria-pressed",
          "true",
        );
        // One drawing at a time: the band's drawing tools wait for this one.
        expect(within(tools).getByRole("button", { name: "Draw on page" })).toBeDisabled();
        fireEvent.click(within(tools).getByRole("button", { name: "Discard the drawing" }));
        await waitFor(() =>
          expect(screen.queryByRole("toolbar", { name: "Drawing tools" })).toBeNull(),
        );
      });

      function drag(layer: Element, from: [number, number], to: [number, number]) {
        vi.spyOn(layer, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 200));
        const event = (type: string, [x, y]: [number, number]) =>
          fireEvent(
            layer,
            new MouseEvent(type, {
              clientX: x,
              clientY: y,
              button: 0,
              bubbles: true,
              cancelable: true,
            }),
          );
        event("pointerdown", from);
        event("pointermove", [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 + 12]);
        event("pointermove", to);
        event("pointerup", to);
      }

      it("takes a capture and shows the still with the drawing bar", async () => {
        const takeCapture = keptCapture();
        const browser = drawable(takeCapture);
        const bar = await openDrawing(browser);
        expect(takeCapture).toHaveBeenCalledWith({
          threadId,
          request: expect.objectContaining({ kind: "screenshot", contextId: context.contextId }),
        });
        expect(browser.readCapture).toHaveBeenCalledWith({ threadId, captureId });
        expect(within(bar).getByRole("button", { name: "Pen" })).toHaveAttribute(
          "aria-pressed",
          "true",
        );
        expect(within(bar).getByRole("button", { name: "Add to thread" })).toBeEnabled();
        const layer = screen.getByRole("application", { name: "Page capture to draw on" });
        expect(layer).toBeVisible();
        // Drawing opens ready for keys, not with focus left on the page body.
        // Focus lands a frame after the layer mounts, so a slow runner read it
        // before it arrived.
        await waitFor(() => expect(layer).toHaveFocus());
        // The page's own click-through preview is not mounted while the picture is drawn on.
        expect(
          screen.queryByRole("article", { name: "Interactive headless Browser preview" }),
        ).toBeNull();
      });

      it("says why a screenshot was not kept and shows no drawing bar", async () => {
        const takeCapture = vi.fn(
          async () =>
            ({
              status: "running",
              threadId,
              context,
              observation: observation({ capture: { status: "not-kept", reason: "no-picture" } }),
              evidence: [],
            }) as any,
        );
        const browser = drawable(takeCapture);
        render(<BrowserWorkspace canDrawOnPage client={browser} tab={tab} />);
        await chooseDrawOnPage();
        expect(
          await screen.findByText(
            "There is nothing to draw on: the Browser gave no picture of this page. A page with a sign-in field is never pictured.",
          ),
        ).toBeVisible();
        expect(screen.queryByRole("toolbar", { name: "Drawing tools" })).toBeNull();
        expect(browser.readCapture).not.toHaveBeenCalled();
      });

      it("takes the native page out of the window while the picture is drawn on and brings it back after", async () => {
        const browser = drawable();
        await openDrawing(browser);
        expect(document.querySelector(RENDERER_OVERLAY_SELECTOR)).not.toBeNull();
        expect(document.querySelector(".browser-markup")).not.toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Discard drawing" }));
        await waitFor(() => expect(document.querySelector(RENDERER_OVERLAY_SELECTOR)).toBeNull());
      });

      it("adds a pen mark for a drag and removes it again with Undo", async () => {
        const browser = drawable();
        const bar = await openDrawing(browser);
        const layer = screen.getByRole("application", { name: "Page capture to draw on" });
        expect(within(bar).getByRole("button", { name: "Undo" })).toBeDisabled();
        drag(layer, [20, 20], [120, 60]);
        expect(layer.querySelectorAll("polyline")).toHaveLength(1);
        fireEvent.click(within(bar).getByRole("button", { name: "Undo" }));
        expect(layer.querySelectorAll("polyline")).toHaveLength(0);
        fireEvent.click(within(bar).getByRole("button", { name: "Redo" }));
        expect(layer.querySelectorAll("polyline")).toHaveLength(1);
      });

      it("offers one PNG to this thread's message and leaves drawing mode", async () => {
        const taken = vi.fn((_file: File) => ({ status: "accepted" as const }));
        const unsubscribe = threadImageOffers.subscribe(`work:${threadId}`, taken);
        try {
          const browser = drawable();
          const bar = await openDrawing(browser);
          drag(
            screen.getByRole("application", { name: "Page capture to draw on" }),
            [20, 20],
            [120, 60],
          );
          fireEvent.click(within(bar).getByRole("button", { name: "Add to thread" }));
          await waitFor(() => expect(taken).toHaveBeenCalledOnce());
          const [file] = taken.mock.calls[0] as [File];
          expect(file.type).toBe("image/png");
          expect(file.name).toBe("browser-markup.png");
          const added = await screen.findByText("Added to the message");
          expect(added).toBeVisible();
          // A confirmation, not a warning: a status in the success tone.
          expect(added.closest("[data-tone]")).toHaveAttribute("data-tone", "success");
          expect(added.closest("[role]")).toHaveAttribute("role", "status");
          expect(screen.queryByRole("toolbar", { name: "Drawing tools" })).toBeNull();
          expect(document.querySelector(RENDERER_OVERLAY_SELECTOR)).toBeNull();
        } finally {
          unsubscribe();
        }
      });

      it("discards the drawing on Close without offering anything", async () => {
        const taken = vi.fn((_file: File) => ({ status: "accepted" as const }));
        const unsubscribe = threadImageOffers.subscribe(`work:${threadId}`, taken);
        try {
          const browser = drawable();
          await openDrawing(browser);
          fireEvent.click(screen.getByRole("button", { name: "Discard drawing" }));
          expect(screen.queryByRole("toolbar", { name: "Drawing tools" })).toBeNull();
          expect(taken).not.toHaveBeenCalled();
        } finally {
          unsubscribe();
        }
      });

      it("leaves drawing mode when the person uses a navigation control", async () => {
        const browser = drawable();
        await openDrawing(browser);
        fireEvent.click(screen.getByRole("button", { name: "Reload" }));
        await waitFor(() =>
          expect(screen.queryByRole("toolbar", { name: "Drawing tools" })).toBeNull(),
        );
      });

      it("stays in drawing mode with the marks and says why when the composer refuses the picture", async () => {
        const unsubscribe = threadImageOffers.subscribe(`work:${threadId}`, () => ({
          status: "refused" as const,
          reason: "Choose an image-capable model to attach images.",
        }));
        try {
          const browser = drawable();
          const bar = await openDrawing(browser);
          const layer = screen.getByRole("application", { name: "Page capture to draw on" });
          drag(layer, [20, 20], [120, 60]);
          fireEvent.click(within(bar).getByRole("button", { name: "Add to thread" }));
          expect(
            await screen.findByText(
              "The picture was not added to the message: Choose an image-capable model to attach images.",
            ),
          ).toBeVisible();
          expect(screen.getByRole("toolbar", { name: "Drawing tools" })).toBeVisible();
          expect(layer.querySelectorAll("polyline")).toHaveLength(1);
          expect(screen.queryByText("Added to the message")).toBeNull();
          // The refusal is announced, and the keys still work: focus is back on the layer.
          expect(screen.getByRole("alert")).toHaveTextContent("The picture was not added");
          await waitFor(() => expect(layer).toHaveFocus());
          // It sits in the stage, so it does not move the still.
          expect(screen.getByRole("alert").closest(".browser-markup")).not.toBeNull();
          await waitFor(() =>
            expect(within(bar).getByRole("button", { name: "Add to thread" })).toBeEnabled(),
          );
        } finally {
          unsubscribe();
        }
      });

      it("leaves a new drawing alone when an earlier picture's hand-off finishes", async () => {
        let answer: (verdict: { status: "accepted" }) => void = () => undefined;
        const unsubscribe = threadImageOffers.subscribe(
          `work:${threadId}`,
          () =>
            new Promise<{ status: "accepted" }>((resolve) => {
              answer = resolve;
            }),
        );
        try {
          const browser = drawable();
          const bar = await openDrawing(browser);
          fireEvent.click(within(bar).getByRole("button", { name: "Add to thread" }));
          // The composer is still uploading; the person discards and draws again.
          fireEvent.click(screen.getByRole("button", { name: "Discard drawing" }));
          await chooseDrawOnPage();
          // The second drawing opens through the same capture, read and decode
          // as the first, so it gets the same time and not the one-second default.
          await screen.findByRole(
            "toolbar",
            { name: "Drawing tools" },
            { timeout: DRAWING_OPENS_WITHIN_MS },
          );
          const layer = screen.getByRole("application", { name: "Page capture to draw on" });
          drag(layer, [20, 20], [120, 60]);
          answer({ status: "accepted" });
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(screen.getByRole("toolbar", { name: "Drawing tools" })).toBeVisible();
          expect(layer.querySelectorAll("polyline")).toHaveLength(1);
          expect(screen.queryByText("Added to the message")).toBeNull();
        } finally {
          unsubscribe();
        }
      });

      it("says the picture waits for the thread when its composer is not open", async () => {
        const browser = drawable();
        const bar = await openDrawing(browser);
        fireEvent.click(within(bar).getByRole("button", { name: "Add to thread" }));
        expect(
          await screen.findByText("Added to the message when you open this thread"),
        ).toBeVisible();
        expect(screen.queryByRole("toolbar", { name: "Drawing tools" })).toBeNull();
        await waitFor(() =>
          expect(screen.getByRole("button", { name: "More Browser actions" })).toHaveFocus(),
        );
        // Leave nothing waiting for the next test's thread composer.
        threadImageOffers.subscribe(`work:${threadId}`, () => ({ status: "accepted" as const }))();
      });

      it("returns focus to the more menu that opened drawing when the drawing is discarded", async () => {
        const browser = drawable();
        await openDrawing(browser);
        fireEvent.click(screen.getByRole("button", { name: "Discard drawing" }));
        await waitFor(() =>
          expect(screen.getByRole("button", { name: "More Browser actions" })).toHaveFocus(),
        );
      });

      it("does not open drawing over a page the person left while the capture was being taken", async () => {
        let finish: (value: unknown) => void = () => undefined;
        const takeCapture = vi.fn(
          () =>
            new Promise((resolve) => {
              finish = resolve;
            }) as any,
        );
        const browser = drawable(takeCapture);
        render(<BrowserWorkspace canDrawOnPage client={browser} tab={tab} />);
        await chooseDrawOnPage();
        await waitFor(() => expect(takeCapture).toHaveBeenCalledOnce());
        fireEvent.click(screen.getByRole("button", { name: "Reload" }));
        await waitFor(() => expect(browser.act).toHaveBeenCalled());
        await act(async () => {
          finish({
            status: "running",
            threadId,
            context,
            observation: observation({ capture: { status: "kept", captureId } }),
            evidence: [],
          });
        });
        expect(screen.queryByRole("toolbar", { name: "Drawing tools" })).toBeNull();
        expect(browser.readCapture).not.toHaveBeenCalled();
      });

      it("is absent where the Screenshot control is absent and where the thread has no composer", async () => {
        globalThis.Image = LoadedImage as unknown as typeof Image;
        const without = withContext();
        without.readCapture = vi.fn(async () => ({ captureId, dataUrl: pictureUrl }) as any);
        const first = render(<BrowserWorkspace canDrawOnPage client={without} tab={tab} />);
        expect(await screen.findByRole("button", { name: "More Browser actions" })).toBeVisible();
        expect(await moreActionNames()).not.toContain("Draw on page");
        first.unmount();

        const noComposer = drawable();
        render(<BrowserWorkspace client={noComposer} tab={tab} />);
        const offered = await moreActionNames();
        expect(offered).toContain("Screenshot");
        expect(offered).not.toContain("Draw on page");
      });

      it("cannot be started while an element is being pointed at, and pointing is refused while drawing", async () => {
        pointing.armed = true;
        const browser = drawable();
        render(<BrowserWorkspace canDrawOnPage client={browser} tab={tab} />);
        await openMore();
        const draw = await screen.findByRole("menuitem", { name: "Draw on page" });
        expect(draw).toHaveAttribute("aria-disabled", "true");
        // It says why, as the item's description.
        expect(draw).toHaveAccessibleDescription(
          "Finish or cancel pointing at an element before drawing on the page",
        );
        await userEvent.keyboard("{Escape}");
        cleanup();

        pointing.armed = false;
        await openDrawing(drawable());
        expect(pointing.lastReason).toBe(
          "Finish or discard the drawing before choosing an element.",
        );
      });
    });
  });

  it("hands the committed HTTP address to the desktop default browser", async () => {
    const browser = client();
    const openBrowserExternal = vi.fn(async () => undefined);
    vi.mocked(browser.inspectThread).mockResolvedValueOnce({
      status: "running",
      threadId: threadId as any,
      context: context as any,
      observation: {
        contextId: context.contextId,
        actionId: context.actionId,
        correlationId: context.correlationId,
        authority,
        url: "https://example.com/current",
        observedAt: "2026-07-27T20:01:00.000Z",
        stale: false,
      },
      evidence: [],
    } as any);
    render(
      <BrowserWorkspace
        client={browser}
        hostBridge={{ openBrowserExternal } as any}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000017" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );

    await chooseMoreAction("Open in default browser");
    await waitFor(() =>
      expect(openBrowserExternal).toHaveBeenCalledWith("https://example.com/current"),
    );
  });

  it("creates only one browser context while startup is in flight", async () => {
    const browser = client();
    let release!: (scope: { threadId: string; authority: typeof authority }) => void;
    vi.mocked(browser.resolve).mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }) as never,
    );
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000002" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );

    enterAddress("https://example.com");
    const start = screen.getByRole("button", { name: "Start browser" });
    fireEvent.click(start);
    fireEvent.click(start);
    // One ask for the thread's Project when the tab opened, and one for the start
    // that the second click did not duplicate.
    await waitFor(() => expect(browser.resolve).toHaveBeenCalledTimes(2));

    release({ threadId, authority });
    await waitFor(() => expect(browser.create).toHaveBeenCalledOnce());
  });

  it("surfaces invalid addresses without starting or throwing from the event handler", async () => {
    const browser = client();
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000018" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );
    fireEvent.change(screen.getByLabelText("Browser URL"), {
      target: { value: "https://exa mple.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter a valid HTTP or HTTPS address.",
    );
    expect(browser.create).not.toHaveBeenCalled();
  });

  it("keeps cleanup controls available after an action fails closed", async () => {
    const browser = client();
    vi.mocked(browser.act).mockRejectedValueOnce(
      new BrowserAutomationClientFailure(
        "credential-protected",
        "Octant will not type into a sensitive or credential field.",
      ),
    );
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000001" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );
    enterAddress("https://example.com");
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    await screen.findByText("Browser failed");
    expect(screen.getByRole("button", { name: "More Browser actions" })).toBeInTheDocument();
  });

  it("shows its start page without a warning when the page it held has closed", async () => {
    // After a restart the tab still names a context the host no longer has.
    const browser = client();
    vi.mocked(browser.inspectThread).mockRejectedValue(
      new BrowserAutomationClientFailure("stale", "Browser context is stale or no longer owned."),
    );
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000001" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );

    await waitFor(() => expect(browser.inspectThread).toHaveBeenCalled());
    expect(await screen.findByRole("button", { name: "Start browser" })).toBeVisible();
    expect(screen.queryByText(/stale or no longer owned/)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("backs off instead of re-asking every half second while the context refuses", async () => {
    const browser = client();
    vi.mocked(browser.inspectThread).mockRejectedValue(new Error("Browser context is stale."));
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000014" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );

    await waitFor(() => expect(browser.inspectThread).toHaveBeenCalledTimes(1), { timeout: 1_500 });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2_500));
    });
    // 0 s, 0.5 s, 1.5 s in a backed-off loop; a fixed interval would already be at six.
    expect(vi.mocked(browser.inspectThread).mock.calls.length).toBeLessThanOrEqual(3);
  });

  it("preserves a failed start message across background inspection polling", async () => {
    const browser = client();
    vi.mocked(browser.create).mockRejectedValueOnce(
      new BrowserAutomationClientFailure("unavailable", "The host browser could not start."),
    );
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000013" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );

    enterAddress("https://example.com");
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The host browser could not start.");
    await waitFor(() => expect(browser.inspectThread).toHaveBeenCalledTimes(2), { timeout: 2_000 });
    expect(screen.getByRole("alert")).toHaveTextContent("The host browser could not start.");
    expect(screen.getByText("Browser unavailable")).toBeVisible();
  });

  it("tells the person an expired page in their words and opens it again from the last address", async () => {
    const browser = client();
    vi.mocked(browser.create).mockRejectedValueOnce(
      new BrowserAutomationClientFailure(
        "context-expired",
        "The Browser page expired. It used the Private profile. Call navigate with the intended URL to open a new Private page.",
      ),
    );
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000014" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );

    enterAddress("https://example.com");
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This Private page expired.");
    expect(screen.queryByText(/Call navigate/)).not.toBeInTheDocument();
    expect(vi.mocked(browser.create)).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "Open again" }));
    await waitFor(() => expect(vi.mocked(browser.create)).toHaveBeenCalledTimes(2));
    expect(vi.mocked(browser.create).mock.calls[1]?.[0].policy.allowedOrigins).toEqual(
      vi.mocked(browser.create).mock.calls[0]?.[0].policy.allowedOrigins,
    );
    expect(screen.queryByText("This Private page expired.")).not.toBeInTheDocument();
  });

  it("names the address a page did not load from and tries it again", async () => {
    const browser = client();
    vi.mocked(browser.create).mockRejectedValueOnce(
      new BrowserAutomationClientFailure("failed", "The browser action failed."),
    );
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000015" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );

    enterAddress("http://127.0.0.1:9/");
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Nothing answered at 127.0.0.1:9. Check the address, or that its server is running.",
    );
    expect(alert).not.toHaveTextContent("The browser action failed.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(vi.mocked(browser.create)).toHaveBeenCalledTimes(2));
  });

  it("opens a headless page at the size of the pane that shows it", async () => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640);
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(900);
    try {
      const browser = client();
      render(
        <BrowserWorkspace
          client={browser}
          tab={{
            kind: "browser",
            id: "90000000-0000-4000-8000-000000000016" as any,
            mode: "work",
            title: "Browser",
            threadId: threadId as any,
          }}
        />,
      );

      enterAddress("http://127.0.0.1:9/");
      fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
      await waitFor(() => expect(vi.mocked(browser.create)).toHaveBeenCalled());
      expect(vi.mocked(browser.create).mock.calls[0]?.[0].viewport).toEqual({
        width: 640,
        height: 900,
      });
    } finally {
      width.mockRestore();
      height.mockRestore();
    }
  });

  it("takes the person to the address field when Start browser is pressed with no address", async () => {
    const browser = client();
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000031" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );

    const startButton = screen.getByRole("button", { name: "Start browser" });
    expect(startButton).toBeEnabled();
    // Every tool's empty state draws its one action as the ordinary button.
    expect(startButton).toHaveAttribute("data-variant", "secondary");
    await userEvent.click(startButton);
    expect(screen.getByRole("textbox", { name: "Browser URL" })).toHaveFocus();
    expect(vi.mocked(browser.create)).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("still names the address a page did not load from when the tab is shown again", async () => {
    const browser = client();
    const blank = {
      contextId: context.contextId,
      actionId: context.actionId,
      correlationId: context.correlationId,
      authority,
      url: "about:blank",
      title: "",
      contentHash: "b".repeat(64),
      extractedText: "",
      revision: 2,
      observedAt: "2026-07-27T20:01:00.000Z",
      stale: false,
    };
    // The host keeps the failure on the page and words it without the
    // address; only the action that failed knew it was a load.
    const failed = {
      status: "failed",
      threadId,
      context,
      observation: blank,
      failure: { category: "failed", message: "The browser action failed." },
      evidence: [],
    } as any;
    vi.mocked(browser.act).mockResolvedValueOnce(failed);
    vi.mocked(browser.inspect).mockResolvedValue(failed);
    const tab = {
      kind: "browser" as const,
      id: "90000000-0000-4000-8000-000000000032" as any,
      mode: "work" as const,
      title: "Browser",
      threadId: threadId as any,
    };
    const first = render(<BrowserWorkspace client={browser} tab={tab} />);
    enterAddress("http://127.0.0.1:9/");
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing answered at 127.0.0.1:9.");
    first.unmount();

    // Another tool was shown, then the Browser again: the tab now reads its page.
    render(
      <BrowserWorkspace client={browser} tab={{ ...tab, contextId: context.contextId as any }} />,
    );
    await waitFor(() => expect(vi.mocked(browser.inspect)).toHaveBeenCalled());
    const alert = await screen.findByRole("alert");
    await waitFor(() =>
      expect(alert).toHaveTextContent(
        "Nothing answered at 127.0.0.1:9. Check the address, or that its server is running.",
      ),
    );
    expect(alert).not.toHaveTextContent("The browser action failed.");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeVisible();

    // Try again asks for the address the notice names, not for the page the
    // field holds after the tab came back (here none, "about:blank").
    const asked = vi.mocked(browser.act).mock.calls.length;
    await userEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(vi.mocked(browser.act)).toHaveBeenCalledTimes(asked + 1));
    expect(vi.mocked(browser.act)).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "navigate", target: "http://127.0.0.1:9/" }),
    );
  });

  it("does not name the person's failed address for a later failure on another page", async () => {
    const browser = client();
    const page = (revision: number, address: string) => ({
      contextId: context.contextId,
      actionId: context.actionId,
      correlationId: context.correlationId,
      authority,
      url: address,
      title: "",
      contentHash: "c".repeat(64),
      extractedText: "",
      revision,
      observedAt: "2026-07-27T20:02:00.000Z",
      stale: false,
    });
    const failedOn = (observation: ReturnType<typeof page>) =>
      ({
        status: "failed",
        threadId,
        context,
        observation,
        failure: { category: "failed", message: "The browser action failed." },
        evidence: [],
      }) as any;
    vi.mocked(browser.act).mockResolvedValueOnce(failedOn(page(2, "about:blank")));
    // While another tool was shown the agent loaded a page of its own, then
    // one of its actions on that page failed.
    vi.mocked(browser.inspect).mockResolvedValue(failedOn(page(5, "http://127.0.0.1:5173/")));
    const tab = {
      kind: "browser" as const,
      id: "90000000-0000-4000-8000-000000000033" as any,
      mode: "work" as const,
      title: "Browser",
      threadId: threadId as any,
    };
    const first = render(<BrowserWorkspace client={browser} tab={tab} />);
    enterAddress("http://127.0.0.1:9/");
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing answered at 127.0.0.1:9.");
    first.unmount();

    render(
      <BrowserWorkspace client={browser} tab={{ ...tab, contextId: context.contextId as any }} />,
    );
    await waitFor(() => expect(vi.mocked(browser.inspect)).toHaveBeenCalled());
    const alert = await screen.findByRole("alert");
    await waitFor(() => expect(alert).toHaveTextContent("The browser action failed."));
    expect(alert).not.toHaveTextContent("127.0.0.1:9");
  });

  it("lays a Browser notice out as a quiet row with no tinted box", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/browser-workspace.css"), "utf8");
    const rule = styles.slice(styles.indexOf(".browser-workspace__message {"));
    const body = rule.slice(0, rule.indexOf("}"));
    expect(body).not.toMatch(/background|border/);
  });

  it("clears a local failure when an agent advances the authoritative Browser context", async () => {
    const browser = client();
    vi.mocked(browser.inspectThread)
      .mockResolvedValueOnce({ status: "ready", threadId: threadId as any, evidence: [] } as any)
      .mockResolvedValue({
        status: "running",
        threadId: threadId as any,
        context: context as any,
        observation: {
          contextId: context.contextId,
          actionId: context.actionId,
          correlationId: context.correlationId,
          authority,
          title: "Agent recovered page",
          observedAt: "2026-07-27T20:02:00.000Z",
          stale: false,
        },
        evidence: [{ reference: "agent-recovery" }],
      } as any);
    vi.mocked(browser.act)
      .mockResolvedValueOnce({
        status: "running",
        threadId: threadId as any,
        context: context as any,
        evidence: [],
      } as any)
      .mockRejectedValueOnce(
        new BrowserAutomationClientFailure("failed", "The local Browser action failed."),
      );
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000014" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );
    enterAddress("https://example.com");
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    await screen.findByText("Browser running");
    fireEvent.submit(screen.getByRole("textbox", { name: "Browser URL" }).closest("form")!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing answered at example.com.");

    expect(await screen.findByText("Agent recovered page", {}, { timeout: 2_000 })).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(screen.getByText("Browser running")).toBeVisible();
  });

  it("says a page did not load when an address fails over a page already drawn", async () => {
    const browser = client();
    const drawn = {
      contextId: context.contextId,
      actionId: context.actionId,
      correlationId: context.correlationId,
      authority,
      url: "https://example.com/start",
      title: "Example",
      contentHash: "a".repeat(64),
      extractedText: "A bounded view of the current page.",
      revision: 8,
      screenshotDataUrl: "data:image/png;base64,AQID",
      observedAt: "2026-07-27T20:01:00.000Z",
      stale: false,
    };
    // The host answers a load that failed with the page as it stands: the
    // earlier page is still in the answer, beside the failure.
    vi.mocked(browser.act)
      .mockResolvedValueOnce({
        status: "running",
        threadId,
        context,
        observation: drawn,
        evidence: [],
      } as any)
      .mockResolvedValueOnce({
        status: "failed",
        threadId,
        context,
        observation: drawn,
        failure: { category: "failed", message: "The browser action failed." },
        evidence: [],
      } as any);
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000024" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );
    enterAddress("https://example.com");
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    await screen.findByText("Browser running");
    fireEvent.submit(screen.getByRole("textbox", { name: "Browser URL" }).closest("form")!);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Nothing answered at example.com.");
    expect(alert).not.toHaveTextContent("The browser action failed.");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeVisible();
    expect(vi.mocked(browser.act)).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "navigate" }),
    );
  });

  it("refuses element selection in an embedded native-client presentation", async () => {
    const restoreDom = stubNativeSurfaceDom();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ notes: [] }), {
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    try {
      const browser = client();
      vi.mocked(browser.inspectThread).mockResolvedValue({
        status: "running",
        threadId,
        context,
        evidence: [],
      } as any);
      render(
        <BrowserWorkspace
          client={browser}
          serverUrl="http://localhost:9999"
          windowCapability="local-capability"
          hostBridge={
            {
              getHostCapabilities: async () => ({
                liveBrowserSupported: true,
                embeddedBrowserSupported: true,
              }),
              presentBrowser: async () => ({ status: "refused" }),
            } as any
          }
          tab={{
            kind: "browser",
            id: "90000000-0000-4000-8000-000000000020" as any,
            mode: "work",
            title: "Browser",
            threadId: threadId as any,
          }}
        />,
      );
      // The reason is the tool's own tooltip: a line of its own under the page
      // would resize the page.
      const point = await screen.findByRole("button", { name: "Point at something" });
      await waitFor(() => expect(point).toBeDisabled());
      expect(point).toHaveAttribute(
        "title",
        "Point at something. Element selection is not available in this embedded Browser presentation yet.",
      );
    } finally {
      restoreDom();
    }
  });

  it("detaches the native surface when an in-flight attach resolves after unmount", async () => {
    const restoreDom = stubNativeSurfaceDom();
    try {
      const browser = client();
      vi.mocked(browser.inspectThread).mockResolvedValue({
        status: "running",
        threadId: threadId as any,
        context: context as any,
        evidence: [],
      } as any);
      const attachResolvers: Array<(state: unknown) => void> = [];
      const attachBrowserSurface = vi.fn(
        () =>
          new Promise((resolve) => {
            attachResolvers.push(resolve);
          }),
      );
      const detachBrowserSurface = vi.fn(async () => undefined);
      const view = render(
        <BrowserWorkspace
          client={browser}
          hostBridge={
            {
              attachBrowserSurface,
              detachBrowserSurface,
              getHostCapabilities: vi.fn(async () => ({ liveBrowserSupported: true }) as any),
              updateBrowserSurfaceBounds: vi.fn(async () => undefined),
            } as any
          }
          tab={{
            kind: "browser",
            id: "90000000-0000-4000-8000-000000000020" as any,
            mode: "work",
            title: "Browser",
            threadId: threadId as any,
          }}
        />,
      );

      await waitFor(() => expect(attachBrowserSurface).toHaveBeenCalled());
      view.unmount();
      expect(detachBrowserSurface).not.toHaveBeenCalled();

      for (const resolve of attachResolvers) resolve(nativeSurfaceState);
      await waitFor(() =>
        expect(detachBrowserSurface).toHaveBeenCalledWith({
          contextId: context.contextId,
          threadId,
        }),
      );
    } finally {
      restoreDom();
    }
  });

  it("shows the current idle interval and distinguishes the person's finite hold", async () => {
    const browser = client();
    vi.mocked(browser.inspectThread).mockResolvedValue({
      status: "running",
      threadId,
      context,
      evidence: [],
      waitingForPerson: "take-over",
    } as any);
    const { unmount } = render(
      <BrowserWorkspace
        client={browser}
        tab={
          {
            kind: "browser",
            id: "90000000-0000-4000-8000-000000000022",
            mode: "work",
            title: "Browser",
            threadId,
          } as any
        }
      />,
    );
    expect(await screen.findByRole("img", { name: /· Person hold/ })).toBeInTheDocument();
    unmount();
    vi.mocked(browser.inspectThread).mockResolvedValue({
      status: "running",
      threadId,
      context,
      evidence: [],
    } as any);
    render(
      <BrowserWorkspace
        client={browser}
        tab={
          {
            kind: "browser",
            id: "90000000-0000-4000-8000-000000000023",
            mode: "work",
            title: "Browser",
            threadId,
          } as any
        }
      />,
    );
    expect(await screen.findByRole("img", { name: /· 5m idle/ })).toBeInTheDocument();
  });

  it("says that the person's own Private page is open until they close it", async () => {
    const browser = client();
    vi.mocked(browser.inspectThread).mockResolvedValue({
      status: "running",
      threadId,
      context,
      staysOpen: true,
      evidence: [],
    } as any);
    render(
      <BrowserWorkspace
        client={browser}
        tab={
          {
            kind: "browser",
            id: "90000000-0000-4000-8000-000000000023",
            mode: "work",
            title: "Browser",
            threadId,
          } as any
        }
      />,
    );
    expect(
      await screen.findByRole("img", { name: /· open until you close it/ }),
    ).toBeInTheDocument();
  });

  it.each([
    ["personal", { kind: "personal" }, "The agent is using this page with the Personal profile"],
    [
      "project",
      { kind: "project", projectId: "40000000-0000-4000-8000-000000000001" },
      "The agent is using this page with the Project profile",
    ],
    ["private", { kind: "private" }, "The agent is using this page"],
  ])(
    "names the %s profile in the line that says the agent is using the page",
    async (_name, profile, expected) => {
      const restoreDom = stubNativeSurfaceDom();
      try {
        const browser = client();
        vi.mocked(browser.inspectThread).mockResolvedValue({
          status: "running",
          threadId: threadId as any,
          context: { ...context, policy: { ...context.policy, profile } } as any,
          evidence: [],
        } as any);
        render(
          <BrowserWorkspace
            client={browser}
            hostBridge={
              {
                attachBrowserSurface: vi.fn(async () => ({
                  ...nativeSurfaceState,
                  control: "agent" as const,
                })),
                detachBrowserSurface: vi.fn(async () => undefined),
                getHostCapabilities: vi.fn(async () => ({ liveBrowserSupported: true }) as any),
                updateBrowserSurfaceBounds: vi.fn(async () => undefined),
              } as any
            }
            tab={{
              kind: "browser",
              id: "90000000-0000-4000-8000-000000000022" as any,
              mode: "work",
              title: "Browser",
              threadId: threadId as any,
            }}
          />,
        );

        expect(await screen.findByText(expected)).toBeInTheDocument();
        // Said once: the toolbar keeps no mark of its own for it.
        expect(screen.queryByRole("img", { name: /Agent active/ })).toBeNull();
      } finally {
        restoreDom();
      }
    },
  );

  describe("find and zoom on the page", () => {
    function findBridge(extra: Readonly<Record<string, unknown>> = {}) {
      const listeners = new Set<(event: unknown) => void>();
      const findInBrowserSurface = vi.fn(async () => undefined);
      const bridge = {
        attachBrowserSurface: vi.fn(async () => nativeSurfaceState),
        detachBrowserSurface: vi.fn(async () => undefined),
        getHostCapabilities: vi.fn(async () => ({ liveBrowserSupported: true }) as any),
        updateBrowserSurfaceBounds: vi.fn(async () => undefined),
        findInBrowserSurface,
        zoomBrowserSurface: vi.fn(async () => undefined),
        subscribeBrowserSurfaceFind: vi.fn((listener: (event: unknown) => void) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        }),
        ...extra,
      };
      return {
        bridge,
        findInBrowserSurface,
        emit: (event: unknown) =>
          act(() => {
            for (const listener of listeners) listener(event);
          }),
      };
    }

    function renderPane(browser: BrowserAutomationClient, hostBridge: unknown) {
      return render(
        <BrowserWorkspace
          client={browser}
          hostBridge={hostBridge as any}
          tab={{
            kind: "browser",
            id: "90000000-0000-4000-8000-000000000041" as any,
            mode: "work",
            title: "Browser",
            threadId: threadId as any,
          }}
        />,
      );
    }

    function runningClient(snapshot: Readonly<Record<string, unknown>> = {}) {
      const browser = client();
      vi.mocked(browser.inspectThread).mockResolvedValue({
        status: "running",
        threadId,
        context,
        evidence: [],
        ...snapshot,
      } as any);
      return browser;
    }

    it("opens the find row from More, shows the count the host reports, steps with Enter and closes on Escape", async () => {
      const restoreDom = stubNativeSurfaceDom();
      try {
        const { bridge, findInBrowserSurface, emit } = findBridge();
        renderPane(runningClient(), bridge);
        await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalled());
        await chooseMoreAction("Find on page");
        const field = await screen.findByRole("textbox", { name: "Find on page" });
        await waitFor(() => expect(field).toHaveFocus());
        expect(field).toHaveAttribute("maxLength", "512");
        const sent = (find: unknown) => ({ contextId: context.contextId, threadId, find });

        await userEvent.type(field, "oct");
        expect(findInBrowserSurface).toHaveBeenLastCalledWith(
          sent({ kind: "search", text: "oct", forward: true, next: false }),
        );
        await emit({ contextId: context.contextId, kind: "matches", active: 1, total: 3 });
        expect(screen.getByText("1 of 3")).toBeVisible();
        // A count for another page never shows here.
        await emit({
          contextId: "60000000-0000-4000-8000-000000000999",
          kind: "matches",
          active: 2,
          total: 9,
        });
        expect(screen.getByText("1 of 3")).toBeVisible();

        await userEvent.keyboard("{Enter}");
        expect(findInBrowserSurface).toHaveBeenLastCalledWith(
          sent({ kind: "search", text: "oct", forward: true, next: true }),
        );
        await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
        expect(findInBrowserSurface).toHaveBeenLastCalledWith(
          sent({ kind: "search", text: "oct", forward: false, next: true }),
        );
        await emit({ contextId: context.contextId, kind: "matches", active: 0, total: 0 });
        expect(screen.getByText("No matches")).toBeVisible();
        expect(screen.getByRole("button", { name: "Previous match" })).toBeDisabled();
        expect(screen.getByRole("button", { name: "Next match" })).toBeDisabled();
        const calls = findInBrowserSurface.mock.calls.length;
        await userEvent.keyboard("{Enter}{Shift>}{Enter}{/Shift}");
        expect(findInBrowserSurface).toHaveBeenCalledTimes(calls);

        await userEvent.keyboard("{Escape}");
        expect(findInBrowserSurface).toHaveBeenLastCalledWith(sent({ kind: "stop" }));
        expect(screen.queryByRole("textbox", { name: "Find on page" })).toBeNull();
        expect(screen.getByRole("button", { name: "More Browser actions" })).toHaveFocus();

        // Find pressed with focus in the pane opens the same row.
        fireEvent.keyDown(screen.getByRole("button", { name: "More Browser actions" }), {
          key: "f",
          ctrlKey: true,
        });
        const reopened = await screen.findByRole("textbox", { name: "Find on page" });
        await waitFor(() => expect(reopened).toHaveFocus());
      } finally {
        restoreDom();
      }
    });

    it("opens the find row when Find is pressed inside this page, and not for another page", async () => {
      const restoreDom = stubNativeSurfaceDom();
      try {
        const { bridge, emit } = findBridge();
        renderPane(runningClient(), bridge);
        await waitFor(() => expect(bridge.subscribeBrowserSurfaceFind).toHaveBeenCalled());
        await emit({ contextId: "60000000-0000-4000-8000-000000000999", kind: "open" });
        expect(screen.queryByRole("textbox", { name: "Find on page" })).toBeNull();
        await emit({ contextId: context.contextId, kind: "open" });
        const field = await screen.findByRole("textbox", { name: "Find on page" });
        await waitFor(() => expect(field).toHaveFocus());
      } finally {
        restoreDom();
      }
    });

    it("ends the search and keeps the row open when the field is emptied", async () => {
      const restoreDom = stubNativeSurfaceDom();
      try {
        const { bridge, findInBrowserSurface } = findBridge();
        renderPane(runningClient(), bridge);
        await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalled());
        await chooseMoreAction("Find on page");
        const field = await screen.findByRole("textbox", { name: "Find on page" });
        await waitFor(() => expect(field).toHaveFocus());
        await userEvent.type(field, "o");
        await userEvent.clear(field);
        expect(findInBrowserSurface).toHaveBeenLastCalledWith({
          contextId: context.contextId,
          threadId,
          find: { kind: "stop" },
        });
        expect(screen.getByRole("textbox", { name: "Find on page" })).toBeVisible();
      } finally {
        restoreDom();
      }
    });

    it("clears the match count and searches again on the next step after the page reloads at the same address, and keeps the count when only the address changes within the page", async () => {
      const restoreDom = stubNativeSurfaceDom();
      try {
        const listeners = new Set<(state: unknown) => void>();
        const publish = (state: unknown) => {
          for (const listener of listeners) listener(state);
        };
        const { bridge, findInBrowserSurface, emit } = findBridge({
          subscribeBrowserSurfaceState: (listener: (state: unknown) => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        });
        renderPane(runningClient(), bridge);
        await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalled());
        await chooseMoreAction("Find on page");
        const field = await screen.findByRole("textbox", { name: "Find on page" });
        // The row focuses and selects its field two frames after it opens. On
        // a slow runner that select landed mid-word and the rest of the word
        // typed over the start ("ct", "t"), so typing waits for it.
        await waitFor(() => expect(field).toHaveFocus());
        await userEvent.type(field, "oct");
        await emit({ contextId: context.contextId, kind: "matches", active: 1, total: 3 });
        // An address change within the page keeps the search and its count.
        await act(() =>
          publish({ ...nativeSurfaceState, url: `${String(nativeSurfaceState.url)}#part` }),
        );
        expect(screen.getByText("1 of 3")).toBeVisible();
        // A reload at the same address ends it; the host says so.
        await emit({ contextId: context.contextId, kind: "ended" });
        expect(screen.queryByText("1 of 3")).toBeNull();
        expect(field).toHaveValue("oct");
        await userEvent.click(screen.getByRole("button", { name: "Next match" }));
        expect(findInBrowserSurface).toHaveBeenLastCalledWith({
          contextId: context.contextId,
          threadId,
          find: { kind: "search", text: "oct", forward: true, next: false },
        });
      } finally {
        restoreDom();
      }
    });

    it("closes a find row opened from inside the page onto the More button, not onto a field an earlier search was opened from", async () => {
      const restoreDom = stubNativeSurfaceDom();
      try {
        const { bridge, emit } = findBridge();
        renderPane(runningClient(), bridge);
        await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalled());
        const address = screen.getByRole("textbox", { name: "Browser URL" });
        address.focus();
        fireEvent.keyDown(address, { key: "f", ctrlKey: true });
        const field = await screen.findByRole("textbox", { name: "Find on page" });
        await waitFor(() => expect(field).toHaveFocus());
        await emit({ contextId: context.contextId, kind: "open" });
        await userEvent.click(screen.getByRole("button", { name: "Close find" }));
        expect(screen.getByRole("button", { name: "More Browser actions" })).toHaveFocus();
      } finally {
        restoreDom();
      }
    });

    it("leaves the find row closed when Find is pressed inside a dialog or menu opened from the Browser pane", async () => {
      const restoreDom = stubNativeSurfaceDom();
      try {
        const { bridge } = findBridge();
        renderPane(runningClient(), bridge);
        await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalled());
        await openMore();
        const item = await screen.findByRole("menuitem", { name: "Find on page" });
        fireEvent.keyDown(item, { key: "f", ctrlKey: true });
        await userEvent.keyboard("{Escape}");
        expect(screen.queryByRole("textbox", { name: "Find on page" })).toBeNull();
      } finally {
        restoreDom();
      }
    });

    it("opens the find row once the page is reclaimed when Find was pressed inside a page a paired device held", async () => {
      const restoreDom = stubNativeSurfaceDom();
      try {
        const held = runningClient({
          remoteHolder: {
            deviceId: "device-phone-1",
            deviceName: "Synthetic paired phone",
            leaseId: "90000000-0000-4000-8000-000000000099",
            expiresAt: "2026-11-04T12:01:00.000Z",
          },
        });
        held.takeOver = vi.fn(
          async () => ({ status: "running", threadId, context, evidence: [] }) as any,
        );
        vi.mocked(held.inspectThread).mockResolvedValueOnce({
          status: "running",
          threadId,
          context,
          evidence: [],
          remoteHolder: {
            deviceId: "device-phone-1",
            deviceName: "Synthetic paired phone",
            leaseId: "90000000-0000-4000-8000-000000000099",
            expiresAt: "2026-11-04T12:01:00.000Z",
          },
        } as any);
        const { bridge, emit } = findBridge();
        renderPane(held, bridge);
        const reclaim = await screen.findByRole("button", { name: "Reclaim locally" });
        await waitFor(() => expect(bridge.subscribeBrowserSurfaceFind).toHaveBeenCalled());
        await emit({ contextId: context.contextId, kind: "open" });
        expect(screen.queryByRole("textbox", { name: "Find on page" })).toBeNull();
        await userEvent.click(reclaim);
        const field = await screen.findByRole("textbox", { name: "Find on page" });
        await waitFor(() => expect(field).toHaveFocus());
      } finally {
        restoreDom();
      }
    });

    it("does not open the find row or take focus when a page held by a paired device is released long after Find was pressed inside it", async () => {
      const restoreDom = stubNativeSurfaceDom();
      const now = vi.spyOn(Date, "now");
      try {
        const held = runningClient({
          remoteHolder: {
            deviceId: "device-phone-1",
            deviceName: "Synthetic paired phone",
            leaseId: "90000000-0000-4000-8000-000000000099",
            expiresAt: "2026-11-04T12:01:00.000Z",
          },
        });
        held.takeOver = vi.fn(
          async () => ({ status: "running", threadId, context, evidence: [] }) as any,
        );
        vi.mocked(held.inspectThread).mockResolvedValueOnce({
          status: "running",
          threadId,
          context,
          evidence: [],
          remoteHolder: {
            deviceId: "device-phone-1",
            deviceName: "Synthetic paired phone",
            leaseId: "90000000-0000-4000-8000-000000000099",
            expiresAt: "2026-11-04T12:01:00.000Z",
          },
        } as any);
        const { bridge, emit } = findBridge();
        renderPane(held, bridge);
        const reclaim = await screen.findByRole("button", { name: "Reclaim locally" });
        await waitFor(() => expect(bridge.subscribeBrowserSurfaceFind).toHaveBeenCalled());
        const pressedAt = Date.now();
        now.mockReturnValue(pressedAt);
        await emit({ contextId: context.contextId, kind: "open" });
        // The page is released well after the key, past the slowest poll.
        now.mockReturnValue(pressedAt + 60_000);
        await userEvent.click(reclaim);
        await waitFor(() => expect(held.takeOver).toHaveBeenCalled());
        // Wait for the release itself, so the row is not found closed only
        // because the page had not come back yet.
        await waitFor(() =>
          expect(screen.queryByRole("button", { name: "Reclaim locally" })).toBeNull(),
        );
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
        expect(screen.queryByRole("textbox", { name: "Find on page" })).toBeNull();
      } finally {
        now.mockRestore();
        restoreDom();
      }
    });

    it("moves focus to the More button when a paired device takes the page while the find field has focus", async () => {
      const restoreDom = stubNativeSurfaceDom();
      try {
        const browser = runningClient();
        browser.takeOver = vi.fn(async () => ({}) as any);
        const { bridge } = findBridge();
        renderPane(browser, bridge);
        await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalled());
        await chooseMoreAction("Find on page");
        const field = await screen.findByRole("textbox", { name: "Find on page" });
        await waitFor(() => expect(field).toHaveFocus());
        vi.mocked(browser.inspectThread).mockResolvedValue({
          status: "running",
          threadId,
          context,
          evidence: [],
          remoteHolder: {
            deviceId: "device-phone-1",
            deviceName: "Synthetic paired phone",
            leaseId: "90000000-0000-4000-8000-000000000099",
            expiresAt: "2026-11-04T12:01:00.000Z",
          },
        } as any);
        await waitFor(
          () => expect(screen.queryByRole("textbox", { name: "Find on page" })).toBeNull(),
          { timeout: 8_000 },
        );
        // Focus moves in an effect after the row leaves the page; on a slow
        // runner the check ran between the two and found the body focused.
        await waitFor(() =>
          expect(screen.getByRole("button", { name: "More Browser actions" })).toHaveFocus(),
        );
      } finally {
        restoreDom();
      }
    });

    it("offers no Find or zoom when the desktop bridge cannot report find results", async () => {
      const restoreDom = stubNativeSurfaceDom();
      try {
        const { bridge } = findBridge({ subscribeBrowserSurfaceFind: undefined });
        renderPane(runningClient(), bridge);
        await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalled());
        const names = await moreActionNames();
        expect(names).not.toContain("Find on page");
        expect(names).not.toContain("Zoom in");
      } finally {
        restoreDom();
      }
    });

    it("announces Page zoom 100% when a zoomed page is reset, and says nothing about zoom for a page that never left 100%", async () => {
      const restoreDom = stubNativeSurfaceDom();
      try {
        const listeners = new Set<(state: unknown) => void>();
        const publish = (state: unknown) => {
          for (const listener of listeners) listener(state);
        };
        const { bridge } = findBridge({
          subscribeBrowserSurfaceState: (listener: (state: unknown) => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        });
        renderPane(runningClient(), bridge);
        await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalled());
        await act(() => publish({ ...nativeSurfaceState, zoomFactor: 1 }));
        expect(screen.queryByText(/^Page zoom/)).toBeNull();
        await act(() => publish({ ...nativeSurfaceState, zoomFactor: 1.1 }));
        expect(screen.getByText("Page zoom 110%")).toBeInTheDocument();
        await act(() => publish({ ...nativeSurfaceState, zoomFactor: 1 }));
        expect(screen.getByText("Page zoom 100%")).toBeInTheDocument();
      } finally {
        restoreDom();
      }
    });

    it("names the page's zoom in More and offers Reset only off 100%", async () => {
      const restoreDom = stubNativeSurfaceDom();
      try {
        const listeners = new Set<(state: unknown) => void>();
        const publish = (state: unknown) => {
          for (const listener of listeners) listener(state);
        };
        const zoomBrowserSurface = vi.fn(async () => undefined);
        const { bridge } = findBridge({
          zoomBrowserSurface,
          subscribeBrowserSurfaceState: (listener: (state: unknown) => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        });
        renderPane(runningClient(), bridge);
        await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalled());
        const names = await moreActionNames();
        expect(names).toEqual(expect.arrayContaining(["Zoom in", "Zoom out"]));
        expect(names.some((name) => name.startsWith("Reset zoom"))).toBe(false);

        await chooseMoreAction("Zoom in");
        expect(zoomBrowserSurface).toHaveBeenCalledWith({
          contextId: context.contextId,
          threadId,
          zoom: "in",
        });
        await act(() => publish({ ...nativeSurfaceState, zoomFactor: 1.25 }));
        expect(await moreActionNames()).toContain("Reset zoom (125%)");
        // The level is announced in the pane's live region.
        expect(screen.getByText("Page zoom 125%")).toBeInTheDocument();
        await chooseMoreAction("Reset zoom (125%)");
        expect(zoomBrowserSurface).toHaveBeenLastCalledWith({
          contextId: context.contextId,
          threadId,
          zoom: "reset",
        });

        // At 500% Zoom in is disabled; Zoom out still steps.
        await act(() => publish({ ...nativeSurfaceState, zoomFactor: 5 }));
        await openMore();
        expect(await screen.findByRole("menuitem", { name: "Zoom in" })).toHaveAttribute(
          "aria-disabled",
          "true",
        );
        expect(screen.getByRole("menuitem", { name: "Zoom out" })).not.toHaveAttribute(
          "aria-disabled",
          "true",
        );
        await userEvent.keyboard("{Escape}");
      } finally {
        restoreDom();
      }
    });

    it("offers no Find or zoom on a headless page, a paired hold, a page a paired device holds, or the embedded presentation", async () => {
      const restoreDom = stubNativeSurfaceDom();
      const assertNoFind = async () => {
        await screen.findByRole("button", { name: "More Browser actions" });
        const names = await moreActionNames();
        expect(names).not.toContain("Find on page");
        expect(names).not.toContain("Zoom in");
        fireEvent.keyDown(screen.getByRole("button", { name: "More Browser actions" }), {
          key: "f",
          ctrlKey: true,
        });
        expect(screen.queryByRole("textbox", { name: "Find on page" })).toBeNull();
        cleanup();
      };
      try {
        // A headless page is drawn from pictures; there is no page to search.
        renderPane(
          runningClient({ context: { ...context, presentation: "headless" } }),
          findBridge().bridge,
        );
        await assertNoFind();

        // A paired device holds the page this window shows.
        const held = runningClient({
          remoteHolder: {
            deviceId: "device-phone-1",
            deviceName: "Synthetic paired phone",
            leaseId: "90000000-0000-4000-8000-000000000099",
            expiresAt: "2026-11-04T12:01:00.000Z",
          },
        });
        held.takeOver = vi.fn(async () => ({}) as any);
        renderPane(held, findBridge().bridge);
        await screen.findByRole("button", { name: "Reclaim locally" });
        await assertNoFind();

        // The embedded presentation draws the page in the renderer.
        renderPane(
          runningClient(),
          findBridge({
            getHostCapabilities: async () => ({
              liveBrowserSupported: true,
              embeddedBrowserSupported: true,
            }),
            presentBrowser: async () => ({ status: "refused" }),
          }).bridge,
        );
        await assertNoFind();

        // This device holds the page through a paired lease.
        const leaseId = "90000000-0000-4000-8000-000000000098";
        const paired: BrowserAutomationClient = {
          ...runningClient(),
          pairedControl: {
            send: vi.fn(),
            sendInput: vi.fn(),
            release: vi.fn(),
            handBack: vi.fn(),
            uploadFile: vi.fn(),
            stream: vi.fn(async () => ({ status: "ended" as const })),
            watch: vi.fn(() => new Promise<never>(() => undefined)),
          } as any,
        };
        paired.takeOver = vi.fn(
          async () =>
            ({
              status: "running",
              threadId,
              context,
              evidence: [],
              waitingForPerson: "sign-in",
              pairedLease: {
                leaseId,
                expiresAt: "2026-11-04T12:01:00.000Z",
                target: {
                  threadId,
                  contextId: context.contextId,
                  tabId: "tab-1",
                  documentVersion: "a".repeat(64),
                  profileKind: "private",
                  originPolicyVersion: "v1",
                },
              },
            }) as any,
        );
        // The full desktop bridge: only the paired lease keeps Find out of More.
        renderPane(paired, findBridge().bridge);
        await waitFor(async () => expect(await moreActionNames()).toContain("Find on page"));
        await userEvent.click(await screen.findByRole("button", { name: "Take over" }));
        await waitFor(() => expect(paired.takeOver).toHaveBeenCalled());
        await waitFor(async () => expect(await moreActionNames()).not.toContain("Find on page"));
        await assertNoFind();
      } finally {
        restoreDom();
      }
    });
  });

  describe("taking the page over from the agent", () => {
    /** A host that holds the page once asked and releases it when handed back. */
    function holdingClient() {
      const browser = client();
      let held: "take-over" | undefined;
      const answer = () =>
        ({
          status: "running",
          threadId,
          context,
          evidence: [],
          ...(held === undefined ? {} : { waitingForPerson: held }),
        }) as any;
      vi.mocked(browser.inspectThread).mockImplementation(async () => answer());
      browser.takeOver = vi.fn(async () => {
        held = "take-over";
        return answer();
      });
      browser.handBack = vi.fn(async () => {
        held = undefined;
        return answer();
      });
      return browser;
    }

    async function renderHeadless(browser: BrowserAutomationClient) {
      render(
        <BrowserWorkspace
          client={browser}
          tab={{
            kind: "browser",
            id: "90000000-0000-4000-8000-000000000031" as any,
            mode: "work",
            title: "Browser",
            threadId: threadId as any,
          }}
        />,
      );
      await screen.findByRole("button", { name: "More Browser actions" });
    }

    it("draws one row: history icons, the address field, then the trailing buttons", async () => {
      await renderHeadless(holdingClient());
      const row = document.querySelector<HTMLElement>(".browser-workspace__chrome");
      if (row === null) throw new Error("The toolbar row is missing.");
      const order = [...row.querySelectorAll("button, input")].map((control) =>
        control.getAttribute("aria-label"),
      );
      const profile = order.findIndex((name) => name?.startsWith("Browser profile") === true);
      const navigation = within(row).getByRole("group", { name: "Page navigation" });
      expect(within(navigation).getAllByRole("button")).toHaveLength(3);
      // Keyboard order is the visual order: history, the address, Take over, the
      // profile icon, then the more menu.
      expect(order.slice(0, 4)).toEqual(["Back", "Forward", "Reload", "Browser URL"]);
      expect(order.indexOf("Take over")).toBe(4);
      expect(profile).toBe(5);
      expect(order.at(-1)).toBe("More Browser actions");
      expect(within(row).queryByText("Preview")).toBeNull();
    });

    it("draws an empty address field and no status icon while no page is open", async () => {
      render(
        <BrowserWorkspace
          client={client()}
          tab={{ kind: "browser", id: threadId, mode: "work", title: "Browser", threadId } as never}
        />,
      );
      const profile = await screen.findByRole("button", { name: /^Browser profile/ });
      const row = document.querySelector<HTMLElement>(".browser-workspace__chrome");
      expect(row?.querySelector(".browser-workspace__field [role=img]")).toBeNull();
      expect(row?.querySelector("[role=img]")).toBeNull();
      expect(screen.queryByRole("button", { name: "More Browser actions" })).toBeNull();
      expect(screen.getByRole("textbox", { name: "Browser URL" })).toHaveAccessibleDescription(
        /You and this thread's agent share the page/,
      );
      expect(profile).toBeVisible();
    });

    it("draws the status icon after the address while a page is open", async () => {
      await renderHeadless(holdingClient());
      const row = document.querySelector<HTMLElement>(".browser-workspace__chrome");
      if (row === null) throw new Error("The toolbar row is missing.");
      const field = row.querySelector(".browser-workspace__field");
      expect(field?.querySelector("[role=img]")).toBeNull();
      const status = within(row).getByRole("img", { name: /idle/ });
      expect(
        status.compareDocumentPosition(screen.getByRole("button", { name: "Take over" })),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it("keeps every other action reachable from the more menu", async () => {
      await renderHeadless(holdingClient());
      expect(await moreActionNames()).toEqual(["Stop this Browser session"]);
    });

    it("moves the status and Take over into the more menu when the row is too narrow for the address beside them", async () => {
      const restore = widthOfToolbar(314);
      try {
        await renderHeadless(holdingClient());
        expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
        expect(screen.queryByRole("img", { name: /idle/ })).toBeNull();
        expect(await moreActionNames()).toEqual(
          expect.arrayContaining(["Take over", "Stop this Browser session"]),
        );
        expect(screen.getByRole("button", { name: "Back" })).toBeVisible();
        expect(screen.getByRole("textbox", { name: "Browser URL" })).toBeVisible();
        expect(screen.getByRole("button", { name: /^Browser profile/ })).toBeVisible();
      } finally {
        restore();
      }
    });

    it("keeps the status and Take over beside the address when the row is wide", async () => {
      const restore = widthOfToolbar(640);
      try {
        await renderHeadless(holdingClient());
        expect(screen.getByRole("button", { name: "Take over" })).toBeVisible();
        expect(screen.getByRole("img", { name: /idle/ })).toBeVisible();
        expect(await moreActionNames()).not.toContain("Take over");
      } finally {
        restore();
      }
    });

    it("offers Take over on the tab that holds the thread's shared page, and not on a tab with a page of its own", async () => {
      const restore = widthOfToolbar(640);
      try {
        // Every tab opened from the tool row starts fresh. This one holds the
        // page the thread shares with its agent.
        const browser = holdingClient();
        const shared = render(
          <BrowserWorkspace
            client={browser}
            startFresh
            tab={{
              kind: "browser",
              id: "90000000-0000-4000-8000-000000000032" as any,
              mode: "work",
              title: "Browser",
              threadId: threadId as any,
              contextId: context.contextId as any,
            }}
          />,
        );
        expect(await screen.findByRole("button", { name: "Take over" })).toBeVisible();
        shared.unmount();

        // This one holds a page of its own, which no agent reaches.
        const ownContext = { ...context, contextId: "60000000-0000-4000-8000-000000000077" };
        vi.mocked(browser.inspect).mockResolvedValue({
          status: "running",
          threadId,
          context: ownContext,
          evidence: [],
        } as any);
        render(
          <BrowserWorkspace
            client={browser}
            startFresh
            tab={{
              kind: "browser",
              id: "90000000-0000-4000-8000-000000000033" as any,
              mode: "work",
              title: "Browser 2",
              threadId: threadId as any,
              contextId: ownContext.contextId as any,
            }}
          />,
        );
        await screen.findByRole("button", { name: "More Browser actions" });
        await act(async () => {});
        expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
        expect(await moreActionNames()).not.toContain("Take over");
        expect(browser.takeOver).not.toHaveBeenCalled();
      } finally {
        restore();
      }
    });

    it("takes the page from the more menu when the row is narrow", async () => {
      const restore = widthOfToolbar(300);
      try {
        const browser = holdingClient();
        await renderHeadless(browser);
        await chooseMoreAction("Take over");
        expect(browser.takeOver).toHaveBeenCalledWith({ threadId });
      } finally {
        restore();
      }
    });

    it("keeps the profile choices reachable from the more menu at the narrowest page-open row", async () => {
      const restore = widthOfToolbar(288);
      try {
        await renderHeadless(holdingClient());
        expect(screen.queryByRole("button", { name: /^Browser profile/ })).toBeNull();
        expect(await moreActionNames()).toEqual(
          expect.arrayContaining([
            "Profile: Private (current)",
            "Profile: Project",
            "Profile: Personal",
          ]),
        );
        expect(screen.getByRole("textbox", { name: "Browser URL" })).toBeVisible();
      } finally {
        restore();
      }
    });

    it("takes the page on one click, says so, and hands it back on one click", async () => {
      const browser = holdingClient();
      await renderHeadless(browser);

      await userEvent.click(await screen.findByRole("button", { name: "Take over" }));
      expect(browser.takeOver).toHaveBeenCalledWith({ threadId });
      expect(await screen.findByRole("img", { name: /You have the page/ })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Take over" })).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Hand back" }));
      expect(browser.handBack).toHaveBeenCalledWith({ threadId });
      await waitFor(() =>
        expect(screen.queryByRole("img", { name: /You have the page/ })).not.toBeInTheDocument(),
      );
      expect(screen.getByRole("button", { name: "Take over" })).toBeInTheDocument();
    });

    it("shows a take-over made in another window of the same thread", async () => {
      const browser = holdingClient();
      vi.mocked(browser.inspectThread).mockResolvedValue({
        status: "running",
        threadId,
        context,
        evidence: [],
        waitingForPerson: "take-over",
      } as any);
      await renderHeadless(browser);
      expect(await screen.findByRole("button", { name: "Hand back" })).toBeInTheDocument();
      expect(screen.getByRole("img", { name: /You have the page/ })).toBeInTheDocument();
    });

    it("names the active paired device and reclaims locally without handing the page back to the agent", async () => {
      const browser = holdingClient();
      const local = decodeBrowserAutomationSnapshot({
        status: "running",
        threadId,
        context,
        evidence: [],
        waitingForPerson: "take-over",
      });
      const leaseId = "90000000-0000-4000-8000-000000000099";
      vi.mocked(browser.inspectThread).mockResolvedValue(
        decodeBrowserAutomationSnapshot({
          ...local,
          remoteHolder: {
            deviceId: "device-phone-1",
            deviceName: "Synthetic paired phone",
            leaseId,
            expiresAt: "2026-11-04T12:01:00.000Z",
          },
        }),
      );
      browser.takeOver = vi.fn(async () => {
        vi.mocked(browser.inspectThread).mockResolvedValue(local);
        return local;
      });
      await renderHeadless(browser);
      expect(
        await screen.findByRole("img", { name: /Held from Synthetic paired phone/ }),
      ).toBeInTheDocument();
      // The one action the person needs while a paired device holds the page is
      // the trailing button; Hand back is in the more menu.
      expect(screen.queryByRole("button", { name: "Hand back" })).toBeNull();
      expect(await moreActionNames()).toContain("Hand back");
      await userEvent.click(screen.getByRole("button", { name: "Reclaim locally" }));
      expect(browser.takeOver).toHaveBeenCalledWith({ threadId });
      expect(await screen.findByRole("img", { name: /You have the page/ })).toBeInTheDocument();
      expect(browser.handBack).not.toHaveBeenCalled();
    });

    it("opens the paired hold stage when take over returns a paired lease and offers Sign in here under sign-in", async () => {
      const connection = Promise.withResolvers<{ status: "ended" }>();
      const stream = vi.fn(() => connection.promise);
      const pairedControl = {
        send: vi.fn(),
        sendInput: vi.fn(),
        release: vi.fn(),
        handBack: vi.fn(),
        uploadFile: vi.fn(),
        stream,
        watch: vi.fn(() => new Promise<never>(() => undefined)),
      };
      const browser = {
        ...holdingClient(),
        pairedControl,
      };
      const signInSnap = decodeBrowserAutomationSnapshot({
        status: "running",
        threadId,
        context,
        evidence: [],
        waitingForPerson: "sign-in",
      });
      const leaseId = "90000000-0000-4000-8000-000000000098";
      const leased = decodeBrowserAutomationSnapshot({
        status: "running",
        threadId,
        context,
        evidence: [],
        waitingForPerson: "sign-in",
        remoteHolder: {
          deviceId: "device-phone-1",
          deviceName: "My iPhone",
          leaseId,
          expiresAt: "2026-11-04T12:01:00.000Z",
        },
        pairedLease: {
          leaseId,
          expiresAt: "2026-11-04T12:01:00.000Z",
          target: {
            threadId,
            contextId: context.contextId,
            tabId: "tab-1",
            documentVersion: "a".repeat(64),
            profileKind: "private",
            originPolicyVersion: "v1",
          },
        },
      });
      vi.mocked(browser.inspectThread).mockResolvedValue(signInSnap);
      browser.takeOver = vi.fn(async () => leased);
      await renderHeadless(browser);
      const signInButton = await screen.findByRole("button", { name: "Sign in here" });
      await userEvent.click(signInButton);
      expect(await screen.findByLabelText("Paired remote Browser control")).toBeInTheDocument();
      expect(stream).toHaveBeenCalledTimes(1);
      await act(async () => connection.resolve({ status: "ended" }));
      expect(screen.queryByLabelText("Paired remote Browser control")).toBeNull();
      expect(screen.getByText(/Remote control disconnected/)).toBeInTheDocument();
    });

    it("offers no Take over without a page, with a client that cannot, or under the agent's sign-in ask", async () => {
      const bare = client();
      vi.mocked(bare.inspectThread).mockResolvedValue({
        status: "ready",
        threadId,
        evidence: [],
      } as any);
      const { unmount } = render(
        <BrowserWorkspace
          client={bare}
          tab={{
            kind: "browser",
            id: "90000000-0000-4000-8000-000000000032" as any,
            mode: "work",
            title: "Browser",
            threadId: threadId as any,
          }}
        />,
      );
      expect(screen.queryByRole("button", { name: "Take over" })).not.toBeInTheDocument();
      unmount();

      const signingIn = holdingClient();
      vi.mocked(signingIn.inspectThread).mockResolvedValue({
        status: "running",
        threadId,
        context,
        evidence: [],
        waitingForPerson: "sign-in",
      } as any);
      await renderHeadless(signingIn);
      expect(screen.queryByRole("button", { name: "Take over" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Hand back" })).not.toBeInTheDocument();
    });

    it("draws a held headless page from a paired browser without offering Login permission", async () => {
      const leaseId = "90000000-0000-4000-8000-000000000097";
      const browser: BrowserAutomationClient = {
        ...holdingClient(),
        manageCredentialUse: vi.fn(async () =>
          decodeBrowserCredentialResult({ kind: "browser-credential-grants", grants: [] }),
        ),
        pairedControl: {
          send: vi.fn(),
          sendInput: vi.fn(),
          release: vi.fn(),
          handBack: vi.fn(),
          uploadFile: vi.fn(),
          stream: vi.fn(() => new Promise(() => undefined)),
          watch: vi.fn(() => new Promise<never>(() => undefined)),
        } as any,
      };
      const headless = { ...context, presentation: "headless" as const };
      vi.mocked(browser.inspectThread).mockResolvedValue(
        decodeBrowserAutomationSnapshot({
          status: "running",
          threadId,
          context: headless,
          evidence: [],
        }),
      );
      browser.takeOver = vi.fn(async () =>
        decodeBrowserAutomationSnapshot({
          status: "running",
          threadId,
          context: headless,
          evidence: [],
          waitingForPerson: "take-over",
          pairedLease: {
            leaseId,
            expiresAt: "2026-11-04T12:01:00.000Z",
            target: {
              threadId,
              contextId: context.contextId,
              tabId: "t1",
              documentVersion: "a".repeat(64),
              profileKind: "private",
              originPolicyVersion: "v1",
            },
          },
        }),
      );
      await renderHeadless(browser);
      await userEvent.click(await screen.findByRole("button", { name: "Take over" }));
      expect(await screen.findByLabelText("Paired remote Browser control")).toBeInTheDocument();
      expect(await moreActionNames()).not.toContain("Login permission");
    });

    it("shows a headless page live while the pane is visible, and the still when the watch drops", async () => {
      const dropped = Promise.withResolvers<{ readonly status: "ended" }>();
      const watch = vi.fn<NonNullable<BrowserAutomationClient["pairedControl"]>["watch"]>(
        async ({ onEvent }) => {
          onEvent({
            kind: "frame",
            frameId: 1,
            documentVersion: "a".repeat(64) as never,
            viewport: { width: 1280, height: 800 },
            devicePixelRatio: 1,
            jpegBase64: "BBBB",
          });
          return dropped.promise;
        },
      );
      const browser: BrowserAutomationClient = {
        ...holdingClient(),
        pairedControl: {
          send: vi.fn(),
          sendInput: vi.fn(),
          release: vi.fn(),
          handBack: vi.fn(),
          uploadFile: vi.fn(),
          stream: vi.fn(),
          watch,
        } as any,
      };
      const still = (await browser.act({} as any)) as any;
      vi.mocked(browser.inspectThread).mockResolvedValue({
        ...still,
        context: { ...context, presentation: "headless" },
      });
      await renderHeadless(browser);
      const preview = await screen.findByRole("img", { name: "Example browser preview" });
      await waitFor(() => expect(preview).toHaveAttribute("src", "data:image/jpeg;base64,BBBB"));
      expect(watch).toHaveBeenCalledWith(
        expect.objectContaining({ threadId, contextId: context.contextId }),
      );
      dropped.resolve({ status: "ended" });
      await waitFor(() => expect(preview).toHaveAttribute("src", "data:image/png;base64,AQID"));
    });

    it("says a take-over waits for the agent's current step", async () => {
      const browser = holdingClient();
      const step = Promise.withResolvers<void>();
      const takeOver = browser.takeOver;
      if (takeOver === undefined) throw new Error("Expected a client that takes over");
      browser.takeOver = vi.fn(async (input) => {
        await step.promise;
        return takeOver.call(browser, input);
      });
      await renderHeadless(browser);
      await userEvent.click(await screen.findByRole("button", { name: "Take over" }));
      expect(
        await screen.findByRole("img", { name: /Taking over after the agent's current step/ }),
      ).toBeInTheDocument();
      step.resolve();
      await waitFor(() =>
        expect(
          screen.queryByRole("img", { name: /Taking over after the agent's current step/ }),
        ).not.toBeInTheDocument(),
      );
    });

    it("says why when the host refuses", async () => {
      const browser = holdingClient();
      browser.takeOver = vi.fn(async () => {
        throw new BrowserAutomationClientFailure("unavailable", "There is no page to take over.");
      });
      await renderHeadless(browser);
      await userEvent.click(await screen.findByRole("button", { name: "Take over" }));
      expect(await screen.findByText("There is no page to take over.")).toBeInTheDocument();
    });
  });

  it.each([
    "workspace-drag-preview",
    "workspace-drop-overlay",
    "octant-dialog__backdrop",
    "octant-sheet__backdrop",
  ])(
    "detaches the native surface while the .%s renderer overlay is present",
    async (overlayClass) => {
      const restoreDom = stubNativeSurfaceDom();
      const overlay = document.createElement("div");
      try {
        let notifyOverlayMutation: (() => void) | undefined;
        class ControlledMutationObserver {
          constructor(callback: MutationCallback) {
            notifyOverlayMutation = () => callback([], this as unknown as MutationObserver);
          }
          observe(): void {}
          disconnect(): void {}
          takeRecords(): MutationRecord[] {
            return [];
          }
        }
        vi.stubGlobal("MutationObserver", ControlledMutationObserver);
        const browser = client();
        vi.mocked(browser.inspectThread).mockResolvedValue({
          status: "running",
          threadId: threadId as any,
          context: context as any,
          evidence: [],
        } as any);
        const attachResolvers: Array<(state: unknown) => void> = [];
        const attachBrowserSurface = vi.fn(
          () =>
            new Promise((resolve) => {
              attachResolvers.push(resolve);
            }),
        );
        const detachBrowserSurface = vi.fn(async () => undefined);
        render(
          <BrowserWorkspace
            client={browser}
            hostBridge={
              {
                attachBrowserSurface,
                detachBrowserSurface,
                getHostCapabilities: vi.fn(async () => ({ liveBrowserSupported: true }) as any),
                updateBrowserSurfaceBounds: vi.fn(async () => undefined),
              } as any
            }
            tab={{
              kind: "browser",
              id: "90000000-0000-4000-8000-000000000021" as any,
              mode: "work",
              title: "Browser",
              threadId: threadId as any,
            }}
          />,
        );

        expect(await screen.findByRole("img", { name: /Shared live page/ })).toBeInTheDocument();
        await waitFor(() => expect(attachBrowserSurface).toHaveBeenCalled());
        overlay.className = overlayClass;
        await act(async () => {
          document.body.appendChild(overlay);
          notifyOverlayMutation?.();
          await Promise.resolve();
        });
        for (const resolve of attachResolvers) resolve(nativeSurfaceState);
        await waitFor(() =>
          expect(detachBrowserSurface).toHaveBeenCalledWith({
            contextId: context.contextId,
            threadId,
          }),
        );
      } finally {
        overlay.remove();
        restoreDom();
      }
    },
  );

  it("reloads the committed headless address instead of the draft omnibox value", async () => {
    const browser = client();
    vi.mocked(browser.inspectThread).mockResolvedValue({
      status: "running",
      threadId: threadId as any,
      context: context as any,
      observation: {
        contextId: context.contextId,
        actionId: context.actionId,
        correlationId: context.correlationId,
        authority,
        url: "https://example.com/committed",
        observedAt: "2026-07-27T20:01:00.000Z",
        stale: false,
      },
      evidence: [],
    } as any);
    render(
      <BrowserWorkspace
        client={browser}
        tab={{
          kind: "browser",
          id: "90000000-0000-4000-8000-000000000022" as any,
          mode: "work",
          title: "Browser",
          threadId: threadId as any,
        }}
      />,
    );

    expect(await screen.findByRole("button", { name: "More Browser actions" })).toBeVisible();
    fireEvent.change(screen.getByLabelText("Browser URL"), {
      target: { value: "https://example.com/draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() =>
      expect(browser.act).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "navigate", target: "https://example.com/committed" }),
      ),
    );
  });

  it("keeps native surface bounds inside the window even when the pane edges are fractional", () => {
    // Rounding left up and width up used to overflow the window by one pixel,
    // which the host rejects as bounds outside the owning window.
    expect(
      boundsInsideViewport({ left: 1146.5, top: 60.5, right: 2000, bottom: 982 }, 2000, 982),
    ).toEqual({ x: 1146, y: 60, width: 854, height: 922 });
    // A pane flush with the top stays below the host's reserved strip.
    const top = boundsInsideViewport({ left: 0, top: 10, right: 800, bottom: 600 }, 800, 600);
    expect(top).toEqual({ x: 0, y: 36, width: 800, height: 564 });
    // Overflowing edges are clamped rather than reported past the window.
    const over = boundsInsideViewport({ left: 10, top: 40, right: 810.7, bottom: 620 }, 800, 600);
    expect(over.x + over.width).toBe(800);
    expect(over.y + over.height).toBe(600);
  });

  describe("New page in the toolbar", () => {
    const tab = {
      kind: "browser",
      id: "90000000-0000-4000-8000-000000000061",
      mode: "work",
      title: "Browser",
      threadId,
    } as never;
    const one = [{ id: "page", title: "Example" }];

    function openPageClient(): BrowserAutomationClient {
      const browser = client();
      vi.mocked(browser.inspectThread).mockImplementation(
        async () => ({ status: "running", threadId, context, evidence: [] }) as any,
      );
      return browser;
    }

    /** The pane as the side panel's Browser shows it, with the pages the panel reports. */
    function Pane(props: {
      readonly browser: BrowserAutomationClient;
      readonly pages: ReadonlyArray<{ readonly id: string; readonly title: string }>;
      readonly startPage?: string;
      readonly onNew?: () => void;
      readonly keyboardInAddress?: { current: boolean };
    }) {
      const [keyboardInRow] = useState(() => ({ current: false }));
      const [keyboardInAddress] = useState(() => props.keyboardInAddress ?? { current: false });
      return (
        <BrowserPagesContext.Provider
          value={{
            pages: props.pages,
            ...(props.startPage === undefined ? {} : { startPage: props.startPage }),
            front: "page",
            onSelect: vi.fn(),
            onClose: vi.fn(),
            onNew: props.onNew ?? vi.fn(),
            keyboardInRow,
            keyboardInAddress,
            keyboardInSideBySide: { current: false },
          }}
        >
          <BrowserWorkspace client={props.browser} tab={tab} />
        </BrowserPagesContext.Provider>
      );
    }

    it("adds a page from the toolbar while the Browser holds one page", async () => {
      const restore = widthOfToolbar(640);
      try {
        const onNew = vi.fn();
        render(<Pane browser={openPageClient()} onNew={onNew} pages={one} />);
        await screen.findByRole("button", { name: "More Browser actions" });
        const row = document.querySelector<HTMLElement>(".browser-workspace__chrome");
        if (row === null) throw new Error("The toolbar row is missing.");
        const order = [...row.querySelectorAll("button, input")].map((control) =>
          control.getAttribute("aria-label"),
        );
        // After the page's own icons, before the profile and the more menu.
        const profile = order.findIndex((name) => name?.startsWith("Browser profile") === true);
        expect(order.indexOf("New page")).toBeGreaterThan(order.indexOf("Browser URL"));
        expect(order.indexOf("New page")).toBe(profile - 1);
        expect(await moreActionNames()).not.toContain("New page");
        await userEvent.click(within(row).getByRole("button", { name: "New page" }));
        expect(onNew).toHaveBeenCalledTimes(1);
      } finally {
        restore();
      }
    });

    it("leaves New page to the page row once the Browser holds two pages", async () => {
      const restore = widthOfToolbar(640);
      try {
        render(
          <Pane browser={openPageClient()} pages={[...one, { id: "other", title: "Other" }]} />,
        );
        await screen.findByRole("button", { name: "More Browser actions" });
        const pageRow = document.querySelector<HTMLElement>(".browser-page-row");
        if (pageRow === null) throw new Error("The page row is missing.");
        expect(within(pageRow).getByRole("button", { name: "New page" })).toBeVisible();
        expect(screen.getAllByRole("button", { name: "New page" })).toHaveLength(1);
        expect(await moreActionNames()).not.toContain("New page");
      } finally {
        restore();
      }
    });

    it("offers none on a page still waiting for an address, or outside the side panel", async () => {
      const restore = widthOfToolbar(640);
      try {
        const waiting = render(<Pane browser={client()} pages={one} startPage="page" />);
        await screen.findByRole("button", { name: /^Browser profile/ });
        expect(screen.queryByRole("button", { name: "New page" })).toBeNull();
        waiting.unmount();

        render(<BrowserWorkspace client={openPageClient()} tab={tab} />);
        await screen.findByRole("button", { name: "More Browser actions" });
        expect(screen.queryByRole("button", { name: "New page" })).toBeNull();
        expect(await moreActionNames()).not.toContain("New page");
      } finally {
        restore();
      }
    });

    it("moves New page into the more menu when the row is too narrow for it", async () => {
      const restore = widthOfToolbar(314);
      try {
        const onNew = vi.fn();
        render(<Pane browser={openPageClient()} onNew={onNew} pages={one} />);
        await screen.findByRole("button", { name: "More Browser actions" });
        expect(screen.queryByRole("button", { name: "New page" })).toBeNull();
        expect(screen.getByRole("button", { name: /^Browser profile/ })).toBeVisible();
        await chooseMoreAction("New page");
        expect(onNew).toHaveBeenCalledTimes(1);
      } finally {
        restore();
      }
    });

    it("takes the keyboard in the address of the page New page opened", async () => {
      const asked = { current: true };
      render(
        <Pane
          browser={client()}
          keyboardInAddress={asked}
          pages={[{ id: "first", title: "Example" }, ...one]}
          startPage="page"
        />,
      );
      await waitFor(() =>
        expect(screen.getByRole("textbox", { name: "Browser URL" })).toHaveFocus(),
      );
      expect(asked.current).toBe(false);
    });

    it("leaves the keyboard where it is on a start page nobody asked for", async () => {
      render(<Pane browser={client()} pages={one} startPage="page" />);
      await screen.findByRole("button", { name: /^Browser profile/ });
      expect(screen.getByRole("textbox", { name: "Browser URL" })).not.toHaveFocus();
    });
  });

  describe("Browser profiles", () => {
    const tab = {
      kind: "browser" as const,
      id: "90000000-0000-4000-8000-000000000050" as any,
      mode: "work" as const,
      title: "Browser",
      threadId: threadId as any,
    };
    const nativeBridge = {
      getHostCapabilities: vi.fn(async () => ({ liveBrowserSupported: true }) as any),
    } as any;

    it("keeps the folded profile choices disabled until the task default is read, then lets them work", async () => {
      const restore = widthOfToolbar(288);
      try {
        const browser = client();
        vi.mocked(browser.inspectThread).mockResolvedValue({
          status: "running",
          threadId: threadId as any,
          context: { ...context, presentation: "headless" } as any,
          evidence: [],
        } as any);
        let release: (state: any) => void = () => undefined;
        browser.readTaskProfile = vi.fn(() => new Promise((resolve) => (release = resolve)) as any);
        browser.selectTaskProfile = vi.fn();
        render(<BrowserWorkspace client={browser} hostBridge={nativeBridge} tab={tab} />);
        await openMore();
        const personal = await screen.findByRole("menuitem", { name: /Profile: Personal/ });
        expect(personal).toHaveAttribute("aria-disabled", "true");
        await userEvent.click(personal);
        expect(browser.stop).not.toHaveBeenCalled();
        expect(browser.create).not.toHaveBeenCalled();
        await userEvent.keyboard("{Escape}");

        await act(async () => {
          release({
            threadId,
            mode: "work",
            version: 1,
            profile: "private",
            contextId: context.contextId,
          });
        });
        await openMore();
        await waitFor(() =>
          expect(screen.getByRole("menuitem", { name: /Profile: Personal/ })).not.toHaveAttribute(
            "aria-disabled",
            "true",
          ),
        );
        await userEvent.click(screen.getByRole("menuitem", { name: /Profile: Personal/ }));
        expect(
          await screen.findByText("Change this thread’s default Browser profile?"),
        ).toBeVisible();
        expect(browser.stop).not.toHaveBeenCalled();
      } finally {
        restore();
      }
    });

    it("offers an explicit one-off Private open when task-default controls refuse the read", async () => {
      const browser = client();
      browser.readTaskProfile = vi.fn(async () => {
        throw new BrowserAutomationClientFailure("unauthorized", "Local window only");
      });
      browser.selectTaskProfile = vi.fn();
      globalThis.localStorage.setItem(`octant.browser.profile.${authority.projectId}`, "personal");
      render(<BrowserWorkspace client={browser} tab={tab} />);
      const user = userEvent.setup();
      await screen.findByText(/thread.*default could not be loaded/i);
      enterAddress("https://example.com/private");
      fireEvent.submit(screen.getByRole("textbox", { name: "Browser URL" }).closest("form")!);
      expect(browser.create).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Open Private page" }));
      await waitFor(() => expect(browser.create).toHaveBeenCalledOnce());
      expect(vi.mocked(browser.create).mock.calls[0]?.[0].policy.profile).toBeUndefined();
      expect(browser.selectTaskProfile).not.toHaveBeenCalled();
      expect(globalThis.localStorage.getItem(`octant.browser.profile.${authority.projectId}`)).toBe(
        "personal",
      );
    });

    it.each(["client", "thread", "mode"] as const)(
      "does not reuse a ready task default while a new %s scope read is held",
      async (changed) => {
        const browser = client();
        const initial = { threadId, mode: "work", version: 1, profile: "personal" } as any;
        browser.readTaskProfile = vi.fn(async () => initial);
        browser.selectTaskProfile = vi.fn();
        const rendered = render(<BrowserWorkspace client={browser} tab={tab} />);
        await screen.findByRole("button", {
          name: "Default browser profile for this thread: Personal",
        });
        let finish!: (selection: typeof initial) => void;
        const held = new Promise<typeof initial>((resolve) => {
          finish = resolve;
        });
        const next = changed === "client" ? client() : browser;
        next.readTaskProfile = vi.fn(() => held);
        next.selectTaskProfile = vi.fn();
        const nextTab = {
          ...tab,
          threadId:
            changed === "thread" ? ("10000000-0000-4000-8000-000000000002" as any) : tab.threadId,
          mode: changed === "mode" ? ("code" as const) : tab.mode,
        };
        rendered.rerender(<BrowserWorkspace client={next} tab={nextTab} />);
        await waitFor(() => expect(next.readTaskProfile).toHaveBeenCalled());
        expect(screen.getByRole("button", { name: "Browser profile: Private" })).toBeDisabled();
        enterAddress("https://example.com/scoped");
        fireEvent.submit(screen.getByRole("textbox", { name: "Browser URL" }).closest("form")!);
        expect(next.create).not.toHaveBeenCalled();
        expect(next.selectTaskProfile).not.toHaveBeenCalled();
        await act(async () =>
          finish({
            ...initial,
            threadId: nextTab.threadId,
            mode: nextTab.mode,
            profile: "private",
          }),
        );
        expect(
          await screen.findByRole("button", {
            name: "Default browser profile for this thread: Private",
          }),
        ).toBeEnabled();
      },
    );

    it("saves the task default without changing the Project page preference", async () => {
      const browser = client();
      browser.readTaskProfile = vi.fn(
        async () => ({ threadId, mode: "work", version: 1, profile: "private" }) as any,
      );
      browser.selectTaskProfile = vi.fn(
        async (input) =>
          ({
            selection: { ...input, version: 2 },
            browser: { status: "ready", threadId, evidence: [] },
          }) as any,
      );
      render(<BrowserWorkspace client={browser} hostBridge={nativeBridge} tab={tab} />);
      const user = userEvent.setup();
      const control = await screen.findByRole("button", {
        name: "Default browser profile for this thread: Private",
      });
      await waitFor(() => expect(control).toBeEnabled());
      await user.click(control);
      await user.click(await screen.findByRole("menuitemradio", { name: "Personal" }));
      await waitFor(() =>
        expect(browser.selectTaskProfile).toHaveBeenCalledWith({
          threadId,
          mode: "work",
          expectedVersion: 1,
          profile: "personal",
        }),
      );
      expect(browser.stop).not.toHaveBeenCalled();
      expect(browser.create).not.toHaveBeenCalled();
      expect(
        globalThis.localStorage.getItem(`octant.browser.profile.${authority.projectId}`),
      ).toBeNull();
    });

    it.each([false, true])(
      "confirms a live shared page switch and preserves it on failure=%s",
      async (fails) => {
        const browser = client();
        const current = { status: "running", threadId, context, evidence: [] } as any;
        vi.mocked(browser.inspectThread).mockResolvedValue(current);
        vi.mocked(browser.inspect).mockResolvedValue(current);
        const selection = {
          threadId,
          mode: "work",
          version: 1,
          profile: "private",
          contextId: context.contextId,
        };
        browser.readTaskProfile = vi.fn(
          async () =>
            ({
              ...selection,
              version: fails && vi.mocked(browser.selectTaskProfile!).mock.calls.length > 0 ? 2 : 1,
            }) as any,
        );
        const replacement = {
          ...current,
          context: {
            ...context,
            contextId: "60000000-0000-4000-8000-000000000002",
            policy: { ...context.policy, profile: { kind: "personal" } },
          },
        };
        browser.selectTaskProfile = vi.fn(async () => {
          if (fails)
            throw new BrowserAutomationClientFailure("stale", "Task changed. Original page kept.");
          vi.mocked(browser.inspect).mockResolvedValue(replacement);
          vi.mocked(browser.inspectThread).mockResolvedValue(replacement);
          browser.readTaskProfile = vi.fn(
            async () =>
              ({
                ...selection,
                profile: "personal",
                version: 2,
                contextId: replacement.context.contextId,
              }) as any,
          );
          return {
            selection: {
              ...selection,
              profile: "personal",
              version: 2,
              contextId: replacement.context.contextId,
            },
            browser: replacement,
          } as any;
        });
        const created = vi.fn();
        render(
          <BrowserWorkspace
            client={browser}
            hostBridge={nativeBridge}
            tab={tab}
            onContextCreated={created}
          />,
        );
        const user = userEvent.setup();
        const control = await screen.findByRole("button", {
          name: "Default browser profile for this thread: Private",
        });
        await waitFor(() => expect(control).toBeEnabled());
        await user.click(control);
        await user.click(await screen.findByRole("menuitemradio", { name: "Personal" }));
        expect(
          await screen.findByText(/Unsaved form entries on this page will be lost/),
        ).toBeVisible();
        expect(browser.selectTaskProfile).not.toHaveBeenCalled();
        await user.click(screen.getByRole("button", { name: "Change profile" }));
        await waitFor(() => expect(browser.selectTaskProfile).toHaveBeenCalledOnce());
        expect(browser.stop).not.toHaveBeenCalled();
        expect(browser.create).not.toHaveBeenCalled();
        if (fails) {
          expect(await screen.findByText("Task changed. Original page kept.")).toBeVisible();
          expect(created).not.toHaveBeenCalled();
          expect(
            screen.getByRole("button", {
              name: "Default browser profile for this thread: Private",
            }),
          ).toBeVisible();
          await user.click(
            screen.getByRole("button", {
              name: "Default browser profile for this thread: Private",
            }),
          );
          await user.click(await screen.findByRole("menuitemradio", { name: "Personal" }));
          await user.click(screen.getByRole("button", { name: "Change profile" }));
          await waitFor(() => expect(browser.selectTaskProfile).toHaveBeenCalledTimes(2));
          expect(vi.mocked(browser.selectTaskProfile!).mock.calls[1]?.[0].expectedVersion).toBe(2);
        } else {
          expect(created).not.toHaveBeenCalled();
          const next = {
            ...replacement,
            context: { ...replacement.context, contextId: "60000000-0000-4000-8000-000000000003" },
          };
          vi.mocked(browser.inspectThread).mockResolvedValue(next);
          await waitFor(() => expect(browser.inspectThread).toHaveBeenCalledTimes(2), {
            timeout: 2000,
          });
          expect(browser.inspect).not.toHaveBeenCalled();
        }
      },
    );

    it.each(["native-live", "headless"] as const)(
      "offers Login permission in the more menu only on the native Browser consumer, and opens its review there, not on the %s fallback",
      async (presentation) => {
        const browser = client();
        browser.manageCredentialUse = vi.fn(async () =>
          decodeBrowserCredentialResult({ kind: "browser-credential-grants", grants: [] }),
        );
        vi.mocked(browser.inspectThread).mockResolvedValue(
          decodeBrowserAutomationSnapshot({
            status: "running",
            threadId,
            context: { ...context, presentation },
            evidence: [],
            waitingForPerson: "sign-in",
          }),
        );
        render(<BrowserWorkspace client={browser} hostBridge={nativeBridge} tab={tab} />);
        await screen.findByRole("button", { name: "More Browser actions" });
        if (presentation === "headless")
          expect(await moreActionNames()).not.toContain("Login permission");
        else {
          expect(await moreActionNames()).toContain("Login permission");
          await chooseMoreAction("Login permission");
          expect(
            await screen.findByRole("dialog", { name: "Browser login permission" }),
          ).toBeTruthy();
          expect(browser.manageCredentialUse).toHaveBeenCalledWith(
            expect.objectContaining({
              kind: "list-browser-credential-grants",
              contextId: context.contextId,
              threadId,
              mode: "work",
            }),
            expect.any(AbortSignal),
          );
        }
      },
    );

    it("opens a new page Private unless the person chose a profile", async () => {
      const browser = client();
      render(<BrowserWorkspace client={browser} tab={tab} />);
      await act(async () => undefined);

      enterAddress("https://example.com");
      fireEvent.click(screen.getByRole("button", { name: "Start browser" }));

      await waitFor(() => expect(browser.create).toHaveBeenCalled());
      const policy = vi.mocked(browser.create).mock.calls[0]?.[0].policy;
      expect(policy?.profile).toBeUndefined();
      expect(screen.getByRole("button", { name: "Browser profile: Private" })).toBeVisible();
    });

    describe("importing cookies", () => {
      const fromChrome = {
        browser: "chrome",
        browserLabel: "Google Chrome",
        sourceProfile: "Default",
        sourceProfileLabel: "Person 1",
      } as const;

      /** A host with Chrome to import from, answering the import itself with `count` cookies. */
      function importing(browser: BrowserAutomationClient, count: number) {
        const manageProfiles = vi.fn(async (command: { readonly kind: string }) =>
          command.kind === "import-sources"
            ? {
                kind: "browser-cookie-sources",
                sources: [
                  {
                    browser: "chrome",
                    label: "Google Chrome",
                    profiles: [{ id: "Default", label: "Person 1" }],
                  },
                ],
              }
            : command.kind === "import-cookies"
              ? {
                  kind: "browser-cookies-imported",
                  profile: { kind: "personal" },
                  browser: "chrome",
                  sourceProfile: "Default",
                  imported: count,
                  skipped: 0,
                }
              : { kind: "browser-profiles", profiles: [] },
        );
        browser.manageProfiles = manageProfiles as any;
        return manageProfiles;
      }

      it("imports from a Private page into a stored profile and says how the page comes to use them", async () => {
        const browser = client();
        const manageProfiles = importing(browser, 12);
        render(<BrowserWorkspace client={browser} hostBridge={nativeBridge} tab={tab} />);
        await act(async () => undefined);
        const user = userEvent.setup();

        await user.click(screen.getByRole("button", { name: "Browser profile: Private" }));
        await user.click(await screen.findByRole("menuitem", { name: "Import cookies…" }));
        // A Private page keeps no cookies: Personal takes them unless the person picks another.
        expect(await screen.findByText("Import cookies into Personal")).toBeVisible();
        expect(
          await screen.findByRole("combobox", { name: "Octant profile to import into" }),
        ).toBeVisible();
        await user.click(screen.getByRole("button", { name: "Import cookies" }));

        await waitFor(() =>
          expect(manageProfiles).toHaveBeenCalledWith({
            kind: "import-cookies",
            profile: { kind: "personal" },
            browser: "chrome",
            sourceProfile: "Default",
          }),
        );
        expect(
          await screen.findByText(
            "Imported 12 cookies from Google Chrome into Personal. Switch this page to that profile to use them.",
          ),
        ).toBeVisible();
      });

      it("repeats the profile's last whole import in one press and says what arrived", async () => {
        rememberCookieImport({ kind: "personal" }, { ...fromChrome, whole: true });
        const browser = client();
        const manageProfiles = importing(browser, 7);
        render(<BrowserWorkspace client={browser} hostBridge={nativeBridge} tab={tab} />);
        await act(async () => undefined);
        const user = userEvent.setup();

        // A Private page has no profile of its own whose import could be repeated.
        await user.click(screen.getByRole("button", { name: "Browser profile: Private" }));
        await screen.findByRole("menuitem", { name: "Import cookies…" });
        expect(screen.queryByRole("menuitem", { name: /^Import again/ })).toBeNull();
        await user.click(screen.getByRole("menuitemradio", { name: "Personal" }));

        await user.click(await screen.findByRole("button", { name: "Browser profile: Personal" }));
        await user.click(
          await screen.findByRole("menuitem", {
            name: "Import again from Google Chrome · Person 1",
          }),
        );

        await waitFor(() =>
          expect(manageProfiles).toHaveBeenCalledWith({
            kind: "import-cookies",
            profile: { kind: "personal" },
            browser: "chrome",
            sourceProfile: "Default",
          }),
        );
        expect(
          await screen.findByText("Imported 7 cookies from Google Chrome into Personal."),
        ).toBeVisible();
        // No dialog opened and no list of browsers was read for it.
        expect(manageProfiles).not.toHaveBeenCalledWith({ kind: "import-sources" });
      });

      it("opens the dialog on Full Disk Access when the host refuses a repeated import for it", async () => {
        rememberCookieImport(
          { kind: "personal" },
          {
            browser: "safari",
            browserLabel: "Safari",
            sourceProfile: "Default",
            sourceProfileLabel: "Default",
            whole: true,
          },
        );
        const browser = client();
        // The list calls Safari ready; the import itself is what macOS refuses.
        const manageProfiles = vi.fn(async (command: { readonly kind: string }) =>
          command.kind === "import-sources"
            ? {
                kind: "browser-cookie-sources",
                sources: [
                  {
                    browser: "safari",
                    label: "Safari",
                    profiles: [{ id: "Default", label: "Default" }],
                  },
                ],
              }
            : command.kind === "import-cookies"
              ? {
                  kind: "browser-profiles-refused",
                  reason: "full-disk-access-required",
                  message: "Safari's cookies need Full Disk Access.",
                }
              : { kind: "browser-profiles", profiles: [] },
        );
        browser.manageProfiles = manageProfiles as any;
        render(<BrowserWorkspace client={browser} hostBridge={nativeBridge} tab={tab} />);
        await act(async () => undefined);
        const user = userEvent.setup();

        await user.click(screen.getByRole("button", { name: "Browser profile: Private" }));
        await user.click(await screen.findByRole("menuitemradio", { name: "Personal" }));
        await user.click(await screen.findByRole("button", { name: "Browser profile: Personal" }));
        await user.click(
          await screen.findByRole("menuitem", { name: "Import again from Safari · Default" }),
        );

        // The dialog opens saying why nothing arrived, and how to allow it.
        expect(await screen.findByRole("button", { name: "Open System Settings" })).toBeVisible();
        expect(screen.queryByRole("button", { name: "Import cookies" })).toBeNull();
      });

      it("offers no repeat of an import that took one website only", async () => {
        rememberCookieImport({ kind: "personal" }, { ...fromChrome, whole: false });
        const browser = client();
        importing(browser, 3);
        render(<BrowserWorkspace client={browser} hostBridge={nativeBridge} tab={tab} />);
        await act(async () => undefined);
        const user = userEvent.setup();

        await user.click(screen.getByRole("button", { name: "Browser profile: Private" }));
        await user.click(await screen.findByRole("menuitemradio", { name: "Personal" }));
        await user.click(await screen.findByRole("button", { name: "Browser profile: Personal" }));
        await screen.findByRole("menuitem", { name: "Import cookies…" });
        expect(screen.queryByRole("menuitem", { name: /^Import again/ })).toBeNull();
      });
    });

    it("puts the page in the profile the person picked, and keeps that pick for the Project", async () => {
      const browser = client();
      const { unmount } = render(
        <BrowserWorkspace client={browser} hostBridge={nativeBridge} tab={tab} />,
      );
      await act(async () => undefined);
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: "Browser profile: Private" }));
      await user.click(await screen.findByRole("menuitemradio", { name: "Personal" }));
      enterAddress("https://example.com");
      fireEvent.click(screen.getByRole("button", { name: "Start browser" }));

      await waitFor(() => expect(browser.create).toHaveBeenCalled());
      expect(vi.mocked(browser.create).mock.calls[0]?.[0].policy.profile).toEqual({
        kind: "personal",
      });

      unmount();
      render(<BrowserWorkspace client={client()} hostBridge={nativeBridge} tab={tab} />);
      expect(
        await screen.findByRole("button", { name: "Browser profile: Personal" }),
      ).toBeVisible();
    });

    it("maps Project to this thread's own Project from the host's scope, never from the renderer", async () => {
      const browser = client();
      render(<BrowserWorkspace client={browser} hostBridge={nativeBridge} tab={tab} />);
      await act(async () => undefined);
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: "Browser profile: Private" }));
      await user.click(await screen.findByRole("menuitemradio", { name: "Project" }));
      enterAddress("https://example.com");
      fireEvent.click(screen.getByRole("button", { name: "Start browser" }));

      await waitFor(() => expect(browser.create).toHaveBeenCalled());
      expect(vi.mocked(browser.create).mock.calls[0]?.[0].policy.profile).toEqual({
        kind: "project",
        projectId: authority.projectId,
      });
    });

    it("reopens the same address in the chosen profile as a new context when the page is open", async () => {
      const browser = client();
      vi.mocked(browser.inspectThread).mockResolvedValue({
        status: "running",
        threadId: threadId as any,
        context: context as any,
        observation: {
          contextId: context.contextId,
          actionId: context.actionId,
          correlationId: context.correlationId,
          authority,
          url: "https://example.com/start",
          revision: 1,
          observedAt: "2026-07-27T20:01:00.000Z",
          stale: false,
        } as any,
        evidence: [],
      });
      // The host opens the new page in the profile asked for.
      vi.mocked(browser.create).mockImplementation(
        async (input) =>
          ({
            status: "running",
            threadId,
            context: { ...context, policy: input.policy },
            evidence: [],
          }) as any,
      );
      render(<BrowserWorkspace client={browser} hostBridge={nativeBridge} tab={tab} />);
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "Browser profile: Private" }));
      await user.click(await screen.findByRole("menuitemradio", { name: "Personal" }));

      await waitFor(() => expect(browser.stop).toHaveBeenCalled());
      await waitFor(() => expect(browser.create).toHaveBeenCalled());
      expect(vi.mocked(browser.create).mock.calls[0]?.[0].policy.profile).toEqual({
        kind: "personal",
      });
      expect(vi.mocked(browser.act).mock.calls.at(-1)?.[0]).toMatchObject({
        kind: "navigate",
        target: expect.stringContaining("example.com"),
      });
    });

    it("remembers the choice per Project, so another Project's new tab starts Private", async () => {
      const first = client();
      const { unmount } = render(
        <BrowserWorkspace client={first} hostBridge={nativeBridge} tab={tab} />,
      );
      await act(async () => undefined);
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "Browser profile: Private" }));
      await user.click(await screen.findByRole("menuitemradio", { name: "Personal" }));
      expect(screen.getByRole("button", { name: "Browser profile: Personal" })).toBeVisible();
      unmount();

      const otherProject = client();
      vi.mocked(otherProject.resolve).mockResolvedValue({
        threadId,
        authority: { ...authority, projectId: "30000000-0000-4000-8000-0000000000ff" },
      } as any);
      render(<BrowserWorkspace client={otherProject} hostBridge={nativeBridge} tab={tab} />);

      await waitFor(() => expect(otherProject.resolve).toHaveBeenCalled());
      await act(async () => undefined);
      expect(screen.getByRole("button", { name: "Browser profile: Private" })).toBeVisible();

      // The first Project still remembers its own choice.
      const again = client();
      render(<BrowserWorkspace client={again} hostBridge={nativeBridge} tab={tab} />);
      expect(
        (await screen.findAllByRole("button", { name: "Browser profile: Personal" })).length,
      ).toBeGreaterThan(0);
    });

    it("follows a tab bound to one context onto the replacement a profile switch creates", async () => {
      const browser = client();
      const replacement = { ...context, contextId: "60000000-0000-4000-8000-0000000000aa" };
      vi.mocked(browser.inspect).mockImplementation(
        async ({ contextId }: { contextId: string }) =>
          ({
            status: "running",
            threadId,
            context: contextId === context.contextId ? context : replacement,
            observation: {
              contextId,
              actionId: context.actionId,
              correlationId: context.correlationId,
              authority,
              url: "https://example.com/start",
              revision: 1,
              observedAt: "2026-07-27T20:01:00.000Z",
              stale: false,
            },
            evidence: [],
          }) as any,
      );
      vi.mocked(browser.create).mockResolvedValue({
        status: "running",
        threadId,
        context: replacement,
        evidence: [],
      } as any);
      const onContextCreated = vi.fn();
      render(
        <BrowserWorkspace
          client={browser}
          hostBridge={nativeBridge}
          onContextCreated={onContextCreated}
          tab={{ ...tab, contextId: context.contextId as any }}
        />,
      );
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "Browser profile: Private" }));
      await user.click(await screen.findByRole("menuitemradio", { name: "Personal" }));

      await waitFor(() => expect(browser.create).toHaveBeenCalled());
      // The replacement is its own context: it never takes over the thread's shared one.
      expect(vi.mocked(browser.create).mock.calls[0]?.[0].dedicated).toBe(true);
      expect(onContextCreated).toHaveBeenCalledWith(replacement.contextId);
      vi.mocked(browser.inspect).mockClear();
      await waitFor(() => expect(browser.inspect).toHaveBeenCalled(), { timeout: 3_000 });
      // Every later poll asks for the replacement, never the stopped context.
      const asked = vi.mocked(browser.inspect).mock.calls.map(([input]) => input.contextId);
      expect(new Set(asked)).toEqual(new Set([replacement.contextId]));
    });

    it("keeps a tool-row tab's page the thread's shared page across a profile switch", async () => {
      // The tab holds the shared page; switching profile stops it, so the
      // thread has no shared page when the replacement opens.
      const browser = client();
      const replacement = { ...context, contextId: "60000000-0000-4000-8000-0000000000ab" };
      vi.mocked(browser.inspect).mockImplementation(
        async ({ contextId }: { contextId: string }) =>
          ({
            status: "running",
            threadId,
            context: contextId === context.contextId ? context : replacement,
            observation: {
              contextId,
              actionId: context.actionId,
              correlationId: context.correlationId,
              authority,
              url: "https://example.com/start",
              revision: 1,
              observedAt: "2026-07-27T20:01:00.000Z",
              stale: false,
            },
            evidence: [],
          }) as any,
      );
      vi.mocked(browser.create).mockResolvedValue({
        status: "running",
        threadId,
        context: replacement,
        evidence: [],
      } as any);
      render(
        <BrowserWorkspace
          client={browser}
          hostBridge={nativeBridge}
          startFresh
          tab={{ ...tab, contextId: context.contextId as any }}
        />,
      );
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "Browser profile: Private" }));
      await user.click(await screen.findByRole("menuitemradio", { name: "Personal" }));

      await waitFor(() => expect(browser.create).toHaveBeenCalled());
      // The host decides, as for any tool-row tab: the tab does not ask for a
      // page of its own because it is switching profile.
      expect(vi.mocked(browser.create).mock.calls[0]?.[0]).toMatchObject({
        ownPageWhenShared: true,
      });
      expect(vi.mocked(browser.create).mock.calls[0]?.[0].dedicated).toBeUndefined();
    });

    it("says in words when the host refuses a profile page", async () => {
      const browser = client();
      vi.mocked(browser.create).mockResolvedValueOnce({
        status: "failed",
        threadId: threadId as any,
        evidence: [],
        failure: {
          category: "unavailable",
          reason: "profile-unavailable",
          message: "Signed-in pages open only in the Octant app's own Browser.",
        },
      } as any);
      globalThis.localStorage.setItem(`octant.browser.profile.${authority.projectId}`, "personal");
      render(<BrowserWorkspace client={browser} hostBridge={nativeBridge} tab={tab} />);
      await act(async () => undefined);

      enterAddress("https://example.com");
      fireEvent.click(screen.getByRole("button", { name: "Start browser" }));

      expect(
        await screen.findByText("Signed-in pages open only in the Octant app's own Browser."),
      ).toBeVisible();
    });
  });

  it("resets the pending start state when the thread scope changes while starting and ignores the stale completion", async () => {
    const otherThreadId = "10000000-0000-4000-8000-000000000002";
    const browser = client();
    const pendingResolves: Array<
      (value: Awaited<ReturnType<BrowserAutomationClient["resolve"]>>) => void
    > = [];
    browser.resolve = vi.fn(
      () =>
        new Promise<Awaited<ReturnType<BrowserAutomationClient["resolve"]>>>((resolve) => {
          pendingResolves.push(resolve);
        }),
    );
    const firstTab = {
      kind: "browser",
      id: "90000000-0000-4000-8000-000000000010",
      mode: "work",
      title: "Browser",
      threadId,
    } as const;
    const secondTab = {
      ...firstTab,
      threadId: otherThreadId,
    } as const;

    const view = render(
      <BrowserWorkspace
        client={browser}
        projectId={authority.projectId as never}
        tab={firstTab as never}
      />,
    );
    await act(async () => undefined);

    enterAddress("https://example.com/");
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    await waitFor(() => expect(browser.resolve).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Starting…" })).toBeDisabled();

    // Switching threads while the first start is still awaiting must re-enable Open page controls.
    view.rerender(
      <BrowserWorkspace
        client={browser}
        projectId={authority.projectId as never}
        tab={secondTab as never}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Start browser" })).toBeEnabled(),
    );

    // Starting in the new thread must work even before the stale request settles.
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    await waitFor(() => expect(browser.resolve).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "Starting…" })).toBeDisabled();

    // Settling the stale first-thread request must not open a page or clear the new thread's starting state.
    const resolveFirst = pendingResolves[0];
    const resolveSecond = pendingResolves[1];
    expect(resolveFirst).toBeDefined();
    expect(resolveSecond).toBeDefined();
    await act(async () => {
      resolveFirst?.({ threadId, authority } as Awaited<
        ReturnType<BrowserAutomationClient["resolve"]>
      >);
    });
    expect(browser.create).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Starting…" })).toBeDisabled();

    // Settling the active second-thread request creates and navigates the page for the new thread.
    await act(async () => {
      resolveSecond?.({ threadId: otherThreadId, authority } as Awaited<
        ReturnType<BrowserAutomationClient["resolve"]>
      >);
    });
    await waitFor(() =>
      expect(browser.create).toHaveBeenCalledWith(
        expect.objectContaining({ threadId: otherThreadId }),
      ),
    );
    expect(browser.create).toHaveBeenCalledTimes(1);
  });
});

/**
 * A stand-in that answers as the host does: an ordinary Open returns the
 * thread's shared page when it has one; an Open that asks for a page of its own
 * gets the shared page only when the thread has none. A typed address's site
 * joins that page's own sites, and a stopped page is no longer the shared one.
 */
function standInHost() {
  type Page = { readonly context: typeof context; url?: string; title?: string };
  const pages = new Map<string, Page>();
  const state: { shared: string | undefined } = { shared: undefined };
  const snapshotOf = (contextId: string, failure?: object) => {
    const page = pages.get(contextId);
    if (page === undefined) throw new Error(`no page ${contextId}`);
    return {
      status: failure === undefined ? "running" : "failed",
      threadId,
      context: page.context,
      ...(page.url === undefined
        ? {}
        : {
            observation: {
              contextId,
              actionId: context.actionId,
              correlationId: context.correlationId,
              authority,
              url: page.url,
              title: page.title,
              observedAt: "2026-07-27T20:01:00.000Z",
              stale: false,
            },
          }),
      ...(failure === undefined ? {} : { failure }),
      evidence: [],
    } as any;
  };
  const browser = client();
  vi.mocked(browser.create).mockImplementation(async (input) => {
    const own =
      input.dedicated === true || (input.ownPageWhenShared === true && state.shared !== undefined);
    if (!own && state.shared !== undefined) return snapshotOf(state.shared);
    const contextId = `60000000-0000-4000-8000-0000000002${String(pages.size + 1).padStart(2, "0")}`;
    pages.set(contextId, { context: { ...context, contextId, policy: input.policy as any } });
    if (!own) state.shared = contextId;
    return snapshotOf(contextId);
  });
  vi.mocked(browser.act).mockImplementation(async (request) => {
    const contextId = String(request.contextId);
    const page = pages.get(contextId);
    if (page === undefined) throw new Error(`no page ${contextId}`);
    if (request.kind !== "navigate" || request.target === undefined) return snapshotOf(contextId);
    // Every navigate here is the person's typing: the host adds its site to
    // this page's own sites.
    const target = new URL(request.target);
    const admits = page.context.policy.allowedOrigins;
    if (!admits.includes("*") && !admits.includes(target.origin)) {
      const policy = { ...page.context.policy, allowedOrigins: [...admits, target.origin] };
      pages.set(contextId, { ...page, context: { ...page.context, policy } });
    }
    const moved = pages.get(contextId) ?? page;
    moved.url = target.href;
    moved.title = `Page on port ${target.port}`;
    return snapshotOf(contextId);
  });
  vi.mocked(browser.stop).mockImplementation(async (input) => {
    const contextId = String(input.contextId);
    const page = pages.get(contextId);
    if (page === undefined) throw new Error(`no page ${contextId}`);
    pages.set(contextId, { ...page, context: { ...page.context, state: "stopped" as any } });
    if (state.shared === contextId) state.shared = undefined;
    return snapshotOf(contextId);
  });
  vi.mocked(browser.inspect).mockImplementation(async (input) =>
    snapshotOf(String(input.contextId)),
  );
  vi.mocked(browser.inspectThread).mockImplementation(async () =>
    state.shared === undefined
      ? ({ status: "ready", threadId, evidence: [] } as any)
      : snapshotOf(state.shared),
  );
  return {
    browser,
    pages,
    get shared() {
      return state.shared;
    },
  };
}

/**
 * A tool-row Browser tab as the dock holds it: it starts fresh, and the page it
 * reports becomes the page the dock remembers for it and hands back to it.
 */
function renderTab(browser: BrowserAutomationClient, id: string) {
  const onContextCreated = vi.fn();
  const tab = (contextId?: string) => ({
    kind: "browser" as const,
    id: id as any,
    mode: "code" as const,
    title: "Browser",
    threadId: threadId as any,
    ...(contextId === undefined ? {} : { contextId: contextId as any }),
  });
  const element = (contextId?: string): ReactElement => (
    <BrowserWorkspace
      client={browser}
      onContextCreated={(created) => {
        onContextCreated(created);
        pane.rerender(element(String(created)));
      }}
      startFresh
      tab={tab(contextId)}
    />
  );
  const pane = render(element());
  return {
    pane,
    onContextCreated,
    /** The page the dock remembers for this tab: the last one reported, or an earlier one. */
    reported: (index?: number): string | undefined => {
      const calls = onContextCreated.mock.calls;
      const call = index === undefined ? calls.at(-1) : calls[index];
      return call === undefined ? undefined : String(call[0]);
    },
  };
}

async function openIn(pane: ReturnType<typeof render>, address: string): Promise<void> {
  const view = within(pane.container);
  fireEvent.change(view.getByRole("textbox", { name: "Browser URL" }), {
    target: { value: address },
  });
  fireEvent.click(await view.findByRole("button", { name: "Start browser" }));
}

function navigateIn(pane: ReturnType<typeof render>, address: string): void {
  const field = within(pane.container).getByRole("textbox", { name: "Browser URL" });
  fireEvent.change(field, { target: { value: address } });
  fireEvent.submit(field);
}

function enterAddress(value: string): void {
  fireEvent.change(screen.getByRole("textbox", { name: "Browser URL" }), { target: { value } });
}

describe("BrowserWorkspace reopening a page a restart took", () => {
  const pageId = "61000000-0000-4000-8000-000000000001";
  const tab = {
    kind: "browser",
    id: "90000000-0000-4000-8000-000000000001" as any,
    mode: "work",
    title: "Browser",
    threadId: threadId as any,
  } as const;
  afterEach(() => globalThis.localStorage.clear());

  function offered(status: "offered" | "profile-gone" | "profile-unchecked" = "offered") {
    const browser = client();
    // The host keeps offering the page to the window that holds it.
    browser.inspectThread = vi.fn(
      async () =>
        ({
          status: "ready",
          threadId,
          evidence: [],
          reopenOffer: { pageId, status, profile: { kind: "personal" } },
        }) as any,
    );
    browser.claimPageOffer = vi.fn(async () => ({
      status: "claimed" as const,
      profile: { kind: "personal" as const },
    }));
    browser.dismissPageOffer = vi.fn(async () => ({ status: "dismissed" as const }));
    browser.releasePageOffer = vi.fn(async () => ({ status: "released" as const }));
    return browser;
  }

  it("offers Reopen page on the start page when a restart took the page", async () => {
    render(<BrowserWorkspace client={offered()} tab={tab} />);
    expect(await screen.findByRole("button", { name: "Reopen page" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Browser URL" })).toBeVisible();
  });

  it("offers nothing when the host sent no offer", async () => {
    const browser = client();
    render(<BrowserWorkspace client={browser} tab={tab} />);
    await waitFor(() => expect(browser.inspectThread).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Reopen page" })).not.toBeInTheDocument();
  });

  it("reserves once, moves focus to the address, preselects the profile, and opens the next page there naming the page", async () => {
    const browser = offered();
    render(<BrowserWorkspace client={browser} tab={tab} />);
    fireEvent.click(await screen.findByRole("button", { name: "Reopen page" }));
    await waitFor(() =>
      expect(browser.claimPageOffer).toHaveBeenCalledWith({ threadId, mode: "work", pageId }),
    );
    expect(browser.claimPageOffer).toHaveBeenCalledOnce();
    expect(browser.create).not.toHaveBeenCalled();
    expect(await screen.findByText(/Enter an address to open a page in Personal/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Reopen page" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Browser URL")).toHaveFocus());
    fireEvent.change(screen.getByLabelText("Browser URL"), {
      target: { value: "https://example.com/" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    await waitFor(() => expect(browser.create).toHaveBeenCalledOnce());
    expect(vi.mocked(browser.create).mock.calls[0]?.[0]).toMatchObject({
      policy: { profile: { kind: "personal" } },
      reopenPageId: pageId,
    });
  });

  it("gives the reservation back and keeps the offer when the open fails or is declined", async () => {
    const browser = offered();
    browser.create = vi.fn(async () => {
      throw new Error("The site was declined.");
    });
    render(<BrowserWorkspace client={browser} tab={tab} />);
    fireEvent.click(await screen.findByRole("button", { name: "Reopen page" }));
    await screen.findByText(/Enter an address to open a page in Personal/);
    fireEvent.change(screen.getByLabelText("Browser URL"), {
      target: { value: "https://example.com/" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    await waitFor(() =>
      expect(browser.releasePageOffer).toHaveBeenCalledWith({ threadId, mode: "work", pageId }),
    );
    // The offer is back, and a second try reserves the page again.
    expect(await screen.findByRole("button", { name: "Reopen page" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reopen page" }));
    await waitFor(() => expect(browser.claimPageOffer).toHaveBeenCalledTimes(2));
  });

  it("shows the offer again when the open answered with a failure and the next read returns the same offer", async () => {
    const browser = offered();
    browser.create = vi.fn(
      async () =>
        ({
          status: "failed",
          threadId,
          evidence: [],
          failure: {
            category: "unavailable",
            message: "Another window or device is reopening it.",
          },
        }) as any,
    );
    // A thread of its own: a held choice is kept per thread across mounts.
    render(
      <BrowserWorkspace
        client={browser}
        tab={{ ...tab, threadId: "21000000-0000-4000-8000-0000000000cc" as any }}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Reopen page" }));
    await screen.findByText(/Enter an address to open a page in Personal/);
    fireEvent.change(screen.getByLabelText("Browser URL"), {
      target: { value: "https://example.com/" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    await waitFor(() => expect(browser.releasePageOffer).toHaveBeenCalled());
    // The poll's snapshot is unchanged, yet the offer the failure replaced is back,
    // carrying the failure, with what the person typed still in the address.
    expect(await screen.findByRole("button", { name: "Reopen page" })).toBeInTheDocument();
    expect(screen.getByText(/can still be reopened/)).toBeVisible();
    expect(screen.getByLabelText("Browser URL")).toHaveValue("https://example.com/");
  });

  it("says why when another window took the page, keeps what the person typed and keeps the offer", async () => {
    const browser = offered();
    browser.create = vi.fn(async () => {
      throw new BrowserAutomationClientFailure(
        "unavailable",
        "Another window or device is reopening this page. Try again once it has finished.",
      );
    });
    render(
      <BrowserWorkspace
        client={browser}
        tab={{ ...tab, threadId: "21000000-0000-4000-8000-0000000000dd" as any }}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Reopen page" }));
    await screen.findByText(/Enter an address to open a page in Personal/);
    fireEvent.change(screen.getByLabelText("Browser URL"), {
      target: { value: "https://example.com/typed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start browser" }));
    expect(
      await screen.findByText(/Another window or device is reopening this page/),
    ).toBeVisible();
    expect(screen.getByLabelText("Browser URL")).toHaveValue("https://example.com/typed");
    expect(await screen.findByRole("button", { name: "Reopen page" })).toBeInTheDocument();
  });

  it("does not move focus in the new thread when a late answer arrives after a thread switch", async () => {
    const otherThread = "21000000-0000-4000-8000-0000000000bb";
    const browser = offered();
    let answer: (value: { status: "dismissed" }) => void = () => undefined;
    browser.dismissPageOffer = vi.fn(
      () =>
        new Promise<{ status: "dismissed" }>((resolve) => {
          answer = resolve;
        }),
    );
    const { rerender } = render(<BrowserWorkspace client={browser} tab={tab} />);
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(browser.dismissPageOffer).toHaveBeenCalledOnce());
    rerender(<BrowserWorkspace client={browser} tab={{ ...tab, threadId: otherThread as any }} />);
    await screen.findByLabelText("Browser URL");
    (document.activeElement as HTMLElement | null)?.blur();
    answer({ status: "dismissed" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByLabelText("Browser URL")).not.toHaveFocus();
  });

  it("dismisses the offer without opening anything and moves focus to the address", async () => {
    const browser = offered();
    render(<BrowserWorkspace client={browser} tab={tab} />);
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(browser.dismissPageOffer).toHaveBeenCalledOnce());
    expect(screen.queryByRole("button", { name: "Reopen page" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Browser URL")).toHaveFocus());
    expect(browser.claimPageOffer).not.toHaveBeenCalled();
    expect(browser.create).not.toHaveBeenCalled();
  });

  it("says the profile is gone instead of offering to reopen, and still lets the person dismiss", async () => {
    render(<BrowserWorkspace client={offered("profile-gone")} tab={tab} />);
    expect(await screen.findByText(/profile it was in no longer exists/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Reopen page" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeInTheDocument();
  });

  it("keeps Reopen when the profile could not be checked now, and says so", async () => {
    render(<BrowserWorkspace client={offered("profile-unchecked")} tab={tab} />);
    expect(await screen.findByText(/could not be checked now/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Reopen page" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeInTheDocument();
  });

  it("says so when another window already holds the page", async () => {
    const browser = offered();
    browser.claimPageOffer = vi.fn(async () => ({
      status: "refused" as const,
      reason: "not-offered" as const,
    }));
    render(<BrowserWorkspace client={browser} tab={tab} />);
    fireEvent.click(await screen.findByRole("button", { name: "Reopen page" }));
    expect(await screen.findByText("That page was already reopened or dismissed.")).toBeVisible();
    expect(browser.create).not.toHaveBeenCalled();
  });

  it("leaves another thread's offer alone when an answer lands after a thread switch", async () => {
    const otherThread = "21000000-0000-4000-8000-0000000000bb";
    const browser = offered();
    const base = browser.inspectThread;
    browser.inspectThread = vi.fn(async (input) =>
      String(input.threadId) === otherThread
        ? ({
            status: "ready",
            threadId: otherThread,
            evidence: [],
            reopenOffer: {
              pageId: "61000000-0000-4000-8000-000000000002",
              status: "offered",
              profile: { kind: "personal" },
            },
          } as any)
        : base(input),
    );
    let answer: (value: { status: "dismissed" }) => void = () => undefined;
    browser.dismissPageOffer = vi.fn(
      () =>
        new Promise<{ status: "dismissed" }>((resolve) => {
          answer = resolve;
        }),
    );
    const { rerender } = render(<BrowserWorkspace client={browser} tab={tab} />);
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(browser.dismissPageOffer).toHaveBeenCalledOnce());
    rerender(<BrowserWorkspace client={browser} tab={{ ...tab, threadId: otherThread as any }} />);
    await waitFor(() =>
      expect(browser.inspectThread).toHaveBeenCalledWith(
        expect.objectContaining({ threadId: otherThread }),
        expect.anything(),
      ),
    );
    expect(await screen.findByRole("button", { name: "Reopen page" })).toBeInTheDocument();
    answer({ status: "dismissed" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByRole("button", { name: "Reopen page" })).toBeInTheDocument();
  });

  it("keeps the chosen profile across a thread switch and never shows one thread's offer or choice in another", async () => {
    const otherThread = "21000000-0000-4000-8000-0000000000bb";
    const browser = offered();
    const base = browser.inspectThread;
    browser.inspectThread = vi.fn(async (input) =>
      String(input.threadId) === otherThread
        ? ({ status: "ready", threadId: otherThread, evidence: [] } as any)
        : base(input),
    );
    const { rerender } = render(<BrowserWorkspace client={browser} tab={tab} />);
    fireEvent.click(await screen.findByRole("button", { name: "Reopen page" }));
    await screen.findByText(/Enter an address to open a page in Personal/);
    rerender(<BrowserWorkspace client={browser} tab={{ ...tab, threadId: otherThread as any }} />);
    await waitFor(() =>
      expect(browser.inspectThread).toHaveBeenCalledWith(
        expect.objectContaining({ threadId: otherThread }),
        expect.anything(),
      ),
    );
    expect(
      screen.queryByText(/Enter an address to open a page in Personal/),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reopen page" })).not.toBeInTheDocument();
    rerender(<BrowserWorkspace client={browser} tab={tab} />);
    expect(await screen.findByText(/Enter an address to open a page in Personal/)).toBeVisible();
  });
});
