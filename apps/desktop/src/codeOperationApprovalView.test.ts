import { describe, expect, it, vi } from "vitest";
import {
  decodeCodeOperationApprovalChallenge,
  decodeCodeOperationApprovalRequest,
  type CodeApprovalId,
} from "@octant/contracts";
import {
  CODE_OPERATION_APPROVAL_VIEW_CHANNELS,
  approvalViewHtml,
  codeApprovalBoundsForAnchor,
  createCodeOperationApprovalViewController,
  decodeCodeOperationApprovalPalette,
  type CodeOperationApprovalAnchor,
  type CodeOperationApprovalBounds,
  type CodeOperationApprovalPalette,
  type CodeOperationApprovalViewPort,
} from "./codeOperationApprovalView";

const ids = {
  project: "70000000-0000-4000-8000-000000000001",
  thread: "10000000-0000-4000-8000-000000000001",
  checkout: "20000000-0000-4000-8000-000000000001",
  challenge: "50000000-0000-4000-8000-000000000001",
  approval: "40000000-0000-4000-8000-000000000001",
};

const request = decodeCodeOperationApprovalRequest({
  effect: {
    kind: "change-thread-full-access",
    threadId: ids.thread,
    expectedVersion: 1,
    permissionPersistence: "current-session",
  },
});

const challenge = decodeCodeOperationApprovalChallenge({
  challengeId: ids.challenge,
  effectDigest: "a".repeat(64),
  contextDigest: "b".repeat(64),
  projectId: ids.project,
  threadId: ids.thread,
  threadTitle: "Fix login",
  checkoutId: ids.checkout,
  repositoryId: `repo_${"c".repeat(64)}`,
  checkoutHead: { kind: "detached", oid: "d".repeat(40) },
  message: "Allow Full access?",
  detail: "Project: authoritative\nThread: Fix login",
});

function anchor(): Extract<CodeOperationApprovalAnchor, { readonly kind: "thread" }> {
  return {
    kind: "thread",
    projectId: ids.project,
    threadId: ids.thread,
    bounds: { x: 80, y: 600, width: 640, height: 96 },
  };
}

// The controller expires requests on the wall clock, so an expiry short enough
// to wait for is also one a stalled runner reaches by accident: a 139 ms run of
// a test with a 100 ms expiry retired its active request before the assertion.
// A test about expiry asks for a short one and drives it with fake timers.
function makeFixture(options: { readonly expiryMs?: number } = {}) {
  const sent: Array<[string, unknown]> = [];
  const loaded: string[] = [];
  const view: CodeOperationApprovalViewPort = {
    webContents: {
      id: 41,
      loadURL: vi.fn(async (url: string) => {
        loaded.push(url);
      }),
      send: vi.fn((channel: string, value: unknown) => sent.push([channel, value])),
      close: vi.fn(),
      isDestroyed: vi.fn(() => false),
    },
    setBounds: vi.fn(),
    setVisible: vi.fn(),
    focus: vi.fn(),
  };
  const host = {
    createView: vi.fn(() => view),
    attach: vi.fn(),
    detach: vi.fn(),
    boundsForAnchor: vi.fn(
      (_window: object, value: CodeOperationApprovalAnchor, _pendingCount: number) => value.bounds,
    ),
    fallbackBounds: vi.fn<() => CodeOperationApprovalBounds | undefined>(() => undefined),
    approvalPalette: vi.fn<() => CodeOperationApprovalPalette | undefined>(() => undefined),
    isWindowDestroyed: vi.fn(() => false),
  };
  const prepare = vi.fn(async () => challenge);
  const confirm = vi.fn(async () => ids.approval as CodeApprovalId);
  const cancel = vi.fn(async () => undefined);
  const controller = createCodeOperationApprovalViewController({
    host,
    prepare,
    confirm,
    cancel,
    token: () => "approval-view-token",
    anchorWaitMs: 25,
    expiryMs: options.expiryMs ?? 60_000,
  });
  return { cancel, controller, confirm, host, loaded, prepare, sent, view, window: {} };
}

describe("Code operation approval view controller", () => {
  it("keeps the approval surface static, neutral, bounded, and explicit", () => {
    const html = approvalViewHtml();
    expect(html).toContain("default-src 'none'");
    expect(html).toContain('id="cancel"');
    expect(html).toContain('id="approve"');
    expect(html).toContain("Show authority details");
    expect(html).toContain("Permission requested");
    // What is asked, then the facts, then the answers with the way out first.
    const order = ['id="message"', 'id="detail"', 'id="identity"', 'id="digests"', 'id="cancel"'];
    const places = [...order, 'id="approve"'].map((part) => html.indexOf(part));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((left, right) => left - right));
    expect(html).toContain("overflow-wrap:anywhere");
    expect(html).toContain(".actions{display:flex");
    expect(html).toContain("disabled>Allow</button>");
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('aria-labelledby="message"');
    expect(html).toContain('aria-describedby="detail"');
    expect(html).not.toContain("Approve once");
    expect(html).toContain("prefers-reduced-motion");
    // Enter must never grant. Three things make that true, and each is the
    // mechanism a later edit would most plausibly undo: a form would give the
    // document an implicit submit on Enter, a submit-typed control would be
    // what that submit activates, and an enabled Approve would be activatable
    // before its challenge arrived.
    expect(html).not.toContain("<form");
    expect(html).not.toContain('type="submit"');
    expect(html).not.toContain("autofocus");
    expect(html).toContain('id="approve" type="button" disabled');
    expect(html).not.toContain("http://");
    expect(html).not.toContain("https://");
  });

  it("declares the language the approval surface is written in", () => {
    expect(approvalViewHtml()).toContain('<html lang="en">');
  });

  it("accepts a decision only from the exact approval WebContentsView", async () => {
    const fixture = makeFixture();
    fixture.controller.updateAnchor({
      window: fixture.window,
      windowId: "window-1",
      anchor: anchor(),
    });
    const result = fixture.controller.request({
      window: fixture.window,
      windowId: "window-1",
      windowCapability: "window-capability",
      request,
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(fixture.sent[0]).toEqual([CODE_OPERATION_APPROVAL_VIEW_CHANNELS.challenge, challenge]);
    await expect(
      fixture.controller.decision({
        senderId: 999,
        token: "approval-view-token",
        challengeId: ids.challenge,
        decision: "approve",
      }),
    ).resolves.toBeUndefined();
    expect(fixture.confirm).not.toHaveBeenCalled();
    await expect(
      fixture.controller.decision({
        senderId: 41,
        token: "wrong-token",
        challengeId: ids.challenge,
        decision: "approve",
      }),
    ).resolves.toBeUndefined();
    expect(fixture.confirm).not.toHaveBeenCalled();
    await expect(
      fixture.controller.decision({
        senderId: 41,
        token: "approval-view-token",
        challengeId: ids.challenge,
        decision: "approve",
      }),
    ).resolves.toBe(ids.approval);
    await expect(result).resolves.toBe(ids.approval);
    expect(fixture.host.detach).toHaveBeenCalledWith(fixture.window, fixture.view);
    expect(fixture.view.webContents.close).toHaveBeenCalledOnce();
  });

  it("leaves the window under a renderer overlay and refuses to allow while hidden", async () => {
    const fixture = makeFixture();
    fixture.controller.updateAnchor({
      window: fixture.window,
      windowId: "window-1",
      anchor: anchor(),
    });
    const result = fixture.controller.request({
      window: fixture.window,
      windowId: "window-1",
      windowCapability: "window-capability",
      request,
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(fixture.view.focus).toHaveBeenCalledOnce();

    fixture.controller.setObscured("window-1", true);
    expect(fixture.view.setVisible).toHaveBeenLastCalledWith(false);
    await expect(
      fixture.controller.decision({
        senderId: 41,
        token: "approval-view-token",
        challengeId: ids.challenge,
        decision: "approve",
      }),
    ).resolves.toBeUndefined();
    expect(fixture.confirm).not.toHaveBeenCalled();

    fixture.controller.setObscured("window-1", false);
    expect(fixture.view.setVisible).toHaveBeenLastCalledWith(true);
    expect(fixture.view.focus).toHaveBeenCalledTimes(2);
    await expect(
      fixture.controller.decision({
        senderId: 41,
        token: "approval-view-token",
        challengeId: ids.challenge,
        decision: "approve",
      }),
    ).resolves.toBe(ids.approval);
    await expect(result).resolves.toBe(ids.approval);
  });

  it("expires a request even while the host is still preparing its challenge", async () => {
    vi.useFakeTimers();
    try {
      const fixture = makeFixture({ expiryMs: 100 });
      fixture.prepare.mockImplementation(() => new Promise(() => undefined));
      fixture.controller.updateAnchor({
        window: fixture.window,
        windowId: "window-1",
        anchor: anchor(),
      });
      const settled = vi.fn();
      void fixture.controller
        .request({
          window: fixture.window,
          windowId: "window-1",
          windowCapability: "window-capability",
          request,
        })
        .then(settled);
      await vi.advanceTimersByTimeAsync(101);
      expect(settled).toHaveBeenCalledWith(undefined);
      expect(fixture.host.createView).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not extend request expiry when navigating between approvals", async () => {
    vi.useFakeTimers();
    try {
      const fixture = makeFixture({ expiryMs: 100 });
      fixture.controller.updateAnchor({
        window: fixture.window,
        windowId: "window-1",
        anchor: anchor(),
      });
      const input = {
        window: fixture.window,
        windowId: "window-1",
        windowCapability: "window-capability",
        request,
      };
      const settled = vi.fn();
      const first = fixture.controller.request(input).then(settled);
      const second = fixture.controller.request(input).then(settled);
      await vi.advanceTimersByTimeAsync(60);
      await fixture.controller.decision({
        senderId: 41,
        token: "approval-view-token",
        challengeId: ids.challenge,
        decision: "next",
      });
      await vi.advanceTimersByTimeAsync(41);
      expect(settled).toHaveBeenCalledTimes(2);
      await Promise.all([first, second]);
      expect(fixture.confirm).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps another request from the same composer queued until the first is decided", async () => {
    const fixture = makeFixture();
    fixture.controller.updateAnchor({
      window: fixture.window,
      windowId: "window-1",
      anchor: anchor(),
    });
    const input = {
      window: fixture.window,
      windowId: "window-1",
      windowCapability: "window-capability",
      request,
    };
    const firstSettled = vi.fn();
    const first = fixture.controller.request(input).then(firstSettled);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = fixture.controller.request(input);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(firstSettled).not.toHaveBeenCalled();
    expect(fixture.prepare).toHaveBeenCalledTimes(1);
    fixture.controller.updateAnchor({
      window: fixture.window,
      windowId: "window-1",
      anchor: anchor(),
    });
    expect(fixture.host.boundsForAnchor).toHaveBeenLastCalledWith(fixture.window, anchor(), 2);
    await fixture.controller.decision({
      senderId: 41,
      token: "approval-view-token",
      challengeId: ids.challenge,
      decision: "cancel",
    });
    await first;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fixture.prepare).toHaveBeenCalledTimes(2);
    expect(fixture.host.boundsForAnchor).toHaveBeenLastCalledWith(fixture.window, anchor(), 1);
    fixture.controller.closeWindow("window-1");
    await expect(second).resolves.toBeUndefined();
  });

  it("navigates pending requests without granting and refuses a decision from the retired view", async () => {
    const fixture = makeFixture();
    fixture.host.createView.mockReturnValueOnce(fixture.view).mockReturnValue({
      ...fixture.view,
      webContents: { ...fixture.view.webContents, id: 42 },
    });
    fixture.controller.updateAnchor({
      window: fixture.window,
      windowId: "window-1",
      anchor: anchor(),
    });
    const input = {
      window: fixture.window,
      windowId: "window-1",
      windowCapability: "window-capability",
      request,
    };
    const first = fixture.controller.request(input);
    const second = fixture.controller.request(input);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fixture.controller.decision({
      senderId: 41,
      token: "approval-view-token",
      challengeId: ids.challenge,
      decision: "next",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fixture.prepare).toHaveBeenCalledTimes(2);
    expect(fixture.confirm).not.toHaveBeenCalled();
    await expect(
      fixture.controller.decision({
        senderId: 41,
        token: "approval-view-token",
        challengeId: ids.challenge,
        decision: "approve",
      }),
    ).resolves.toBeUndefined();
    expect(fixture.confirm).not.toHaveBeenCalled();
    fixture.controller.closeWindow("window-1");
    await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined]);
  });

  it("cancels queued approvals if the owner tears down while navigating", async () => {
    const fixture = makeFixture();
    fixture.controller.updateAnchor({
      window: fixture.window,
      windowId: "window-1",
      anchor: anchor(),
    });
    const input = {
      window: fixture.window,
      windowId: "window-1",
      windowCapability: "window-capability",
      request,
    };
    const first = fixture.controller.request(input);
    const second = fixture.controller.request(input);
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.host.detach.mockImplementation(() => {
      throw new Error("Window is destroyed");
    });
    await expect(
      fixture.controller.decision({
        senderId: 41,
        token: "approval-view-token",
        challengeId: ids.challenge,
        decision: "next",
      }),
    ).resolves.toBeUndefined();
    await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined]);
    expect(fixture.cancel).toHaveBeenCalled();
    expect(fixture.confirm).not.toHaveBeenCalled();
    expect(fixture.prepare).toHaveBeenCalledTimes(1);
  });

  it("bounds the approval queue and cancels every retained request when its owner changes", async () => {
    const fixture = makeFixture();
    fixture.controller.updateAnchor({
      window: fixture.window,
      windowId: "window-1",
      anchor: anchor(),
    });
    const input = {
      window: fixture.window,
      windowId: "window-1",
      windowCapability: "window-capability",
      request,
    };
    const retained = Array.from({ length: 8 }, () => fixture.controller.request(input));
    await expect(fixture.controller.request(input)).resolves.toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fixture.prepare).toHaveBeenCalledTimes(1);
    fixture.controller.updateAnchor({
      window: fixture.window,
      windowId: "window-1",
      anchor: { ...anchor(), threadId: "another-thread" },
    });
    expect(await Promise.all(retained)).toEqual(Array(8).fill(undefined));
    expect(fixture.prepare).toHaveBeenCalledTimes(1);
    expect(fixture.confirm).not.toHaveBeenCalled();
    expect(fixture.cancel).toHaveBeenCalledTimes(1);
  });

  it("returns no approval after the owner changes during confirmation", async () => {
    vi.useFakeTimers();
    try {
      const fixture = makeFixture();
      let release: ((value: CodeApprovalId) => void) | undefined;
      fixture.confirm.mockImplementation(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      );
      fixture.controller.updateAnchor({
        window: fixture.window,
        windowId: "window-1",
        anchor: anchor(),
      });
      const result = fixture.controller.request({
        window: fixture.window,
        windowId: "window-1",
        windowCapability: "window-capability",
        request,
      });
      await vi.advanceTimersByTimeAsync(40);
      const decision = fixture.controller.decision({
        senderId: 41,
        token: "approval-view-token",
        challengeId: ids.challenge,
        decision: "approve",
      });
      fixture.controller.updateAnchor({
        window: fixture.window,
        windowId: "window-1",
        anchor: { ...anchor(), threadId: "another-thread" },
      });
      if (release === undefined) throw new Error("Expected confirmation to start.");
      release(ids.approval as CodeApprovalId);
      await expect(decision).resolves.toBeUndefined();
      await expect(result).resolves.toBeUndefined();
      expect(fixture.cancel).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels a server challenge that arrives after the owner closes during preparation", async () => {
    const fixture = makeFixture();
    let release: ((value: typeof challenge) => void) | undefined;
    fixture.prepare.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    fixture.controller.updateAnchor({
      window: fixture.window,
      windowId: "window-1",
      anchor: anchor(),
    });
    const result = fixture.controller.request({
      window: fixture.window,
      windowId: "window-1",
      windowCapability: "window-capability",
      request,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.controller.closeWindow("window-1");
    release?.(challenge);
    await expect(result).resolves.toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fixture.cancel).toHaveBeenCalledWith({
      challengeId: ids.challenge,
      windowId: "window-1",
      windowCapability: "window-capability",
    });
    expect(fixture.host.createView).not.toHaveBeenCalled();
  });

  it("cancels a late challenge when the composer changes threads during preparation", async () => {
    const fixture = makeFixture();
    let release: ((value: typeof challenge) => void) | undefined;
    fixture.prepare.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    fixture.controller.updateAnchor({
      window: fixture.window,
      windowId: "window-1",
      anchor: anchor(),
    });
    const result = fixture.controller.request({
      window: fixture.window,
      windowId: "window-1",
      windowCapability: "window-capability",
      request,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.controller.updateAnchor({
      window: fixture.window,
      windowId: "window-1",
      anchor: { ...anchor(), threadId: "10000000-0000-4000-8000-000000000002" },
    });
    release?.(challenge);
    await expect(result).resolves.toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fixture.cancel).toHaveBeenCalledWith({
      challengeId: ids.challenge,
      windowId: "window-1",
      windowCapability: "window-capability",
    });
    expect(fixture.host.createView).not.toHaveBeenCalled();
  });

  it("cancels by default without calling the confirmation endpoint", async () => {
    const fixture = makeFixture();
    fixture.controller.updateAnchor({
      window: fixture.window,
      windowId: "window-1",
      anchor: anchor(),
    });
    const result = fixture.controller.request({
      window: fixture.window,
      windowId: "window-1",
      windowCapability: "window-capability",
      request,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(
      fixture.controller.decision({
        senderId: 41,
        token: "approval-view-token",
        challengeId: ids.challenge,
        decision: "cancel",
      }),
    ).resolves.toBeUndefined();
    await expect(result).resolves.toBeUndefined();
    expect(fixture.confirm).not.toHaveBeenCalled();
    expect(fixture.cancel).toHaveBeenCalledWith({
      challengeId: ids.challenge,
      windowId: "window-1",
      windowCapability: "window-capability",
    });
  });

  it("expires a request that has no matching live composer anchor", async () => {
    const fixture = makeFixture();
    const result = fixture.controller.request({
      window: fixture.window,
      windowId: "window-1",
      windowCapability: "window-capability",
      request,
    });
    await expect(result).resolves.toBeUndefined();
    expect(fixture.prepare).not.toHaveBeenCalled();
    expect(fixture.host.createView).not.toHaveBeenCalled();
  });

  it("uses an owner-window fallback for dock operations when the composer is unmounted", async () => {
    const fixture = makeFixture();
    fixture.host.fallbackBounds.mockReturnValue({ x: 300, y: 500, width: 500, height: 200 });
    const input = {
      window: fixture.window,
      windowId: "window-1",
      windowCapability: "window-capability",
      request,
    };
    const result = fixture.controller.request(input);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const queued = fixture.controller.request(input);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fixture.host.fallbackBounds).toHaveBeenLastCalledWith(fixture.window, 2);
    await expect(
      fixture.controller.decision({
        senderId: 41,
        token: "approval-view-token",
        challengeId: ids.challenge,
        decision: "cancel",
      }),
    ).resolves.toBeUndefined();
    await expect(result).resolves.toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fixture.host.fallbackBounds).toHaveBeenLastCalledWith(fixture.window, 1);
    fixture.controller.closeWindow("window-1");
    await expect(queued).resolves.toBeUndefined();
    expect(fixture.host.createView).toHaveBeenCalledTimes(2);
  });

  it("revokes a visible approval when the composer moves to another thread", async () => {
    const fixture = makeFixture();
    fixture.controller.updateAnchor({
      window: fixture.window,
      windowId: "window-1",
      anchor: anchor(),
    });
    const result = fixture.controller.request({
      window: fixture.window,
      windowId: "window-1",
      windowCapability: "window-capability",
      request,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.controller.updateAnchor({
      window: fixture.window,
      windowId: "window-1",
      anchor: { ...anchor(), threadId: "10000000-0000-4000-8000-000000000002" },
    });
    await expect(
      fixture.controller.decision({
        senderId: 41,
        token: "approval-view-token",
        challengeId: ids.challenge,
        decision: "approve",
      }),
    ).resolves.toBeUndefined();
    expect(fixture.confirm).not.toHaveBeenCalled();
    await expect(result).resolves.toBeUndefined();
    expect(fixture.view.webContents.close).toHaveBeenCalledOnce();
  });

  it("cancels a pending challenge when its owning window closes", async () => {
    const fixture = makeFixture();
    fixture.controller.updateAnchor({
      window: fixture.window,
      windowId: "window-1",
      anchor: anchor(),
    });
    const result = fixture.controller.request({
      window: fixture.window,
      windowId: "window-1",
      windowCapability: "window-capability",
      request,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.controller.closeWindow("window-1");
    await expect(result).resolves.toBeUndefined();
    expect(fixture.confirm).not.toHaveBeenCalled();
    expect(fixture.view.webContents.close).toHaveBeenCalledOnce();
  });
});

describe("Code operation approval palette", () => {
  const palette: CodeOperationApprovalPalette = {
    mode: "dark",
    surface: "#112233",
    text: "#f0f0f0",
    muted: "#a9a9a9",
    border: "#303030",
    control: "#2b2b2b",
    controlHover: "#333333",
    accent: "#f0f0f0",
    accentForeground: "#171717",
  };

  it("draws the palette its owning window resolved instead of the system's", () => {
    const html = approvalViewHtml(palette);
    expect(html).toContain("--approval-bg:#112233");
    expect(html).toContain("--approval-primary-fg:#171717");
    expect(html).toContain("color-scheme:dark");
    expect(html).not.toContain("prefers-color-scheme");
  });

  it("keeps the system palette when the owning window reported none", () => {
    const html = approvalViewHtml();
    expect(html).toContain("prefers-color-scheme:dark");
    expect(html).toContain("--approval-bg:#ffffff");
  });

  it("loads the approval document in the palette its owning window reported", async () => {
    const fixture = makeFixture();
    fixture.host.approvalPalette.mockReturnValue(palette);
    fixture.controller.updateAnchor({
      window: fixture.window,
      windowId: "window-1",
      anchor: anchor(),
    });
    void fixture.controller.request({
      window: fixture.window,
      windowId: "window-1",
      windowCapability: "window-capability",
      request,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const document = decodeURIComponent(fixture.loaded[0] ?? "");
    expect(document).toContain("--approval-bg:#112233");
    expect(document).not.toContain("prefers-color-scheme");
    // Retires the request so its expiry timer does not outlive the test.
    fixture.controller.closeWindow("window-1");
  });

  it("reads only a complete palette of hex colors", () => {
    expect(decodeCodeOperationApprovalPalette(palette)).toEqual(palette);
    expect(decodeCodeOperationApprovalPalette({ ...palette, extra: "#ffffff" })).toBeUndefined();
    expect(decodeCodeOperationApprovalPalette({ ...palette, mode: "system" })).toBeUndefined();
    expect(
      decodeCodeOperationApprovalPalette({ ...palette, surface: "rgb(1, 2, 3)" }),
    ).toBeUndefined();
    expect(
      decodeCodeOperationApprovalPalette({
        mode: "dark",
        accent: "#f0f0f0",
        accentForeground: "#171717",
        border: "#303030",
        control: "#2b2b2b",
        controlHover: "#333333",
        muted: "#a9a9a9",
        surface: "#112233",
      }),
    ).toBeUndefined();
  });
});

describe("Code operation approval anchor placement under renderer zoom", () => {
  const windowWithZoom = (zoomFactor: number, content = { width: 1200, height: 800 }) => ({
    isDestroyed: () => false,
    getContentBounds: () => content,
    webContents: { getZoomFactor: () => zoomFactor },
  });

  it("scales renderer CSS-pixel anchors to DIPs at zoom < 1, 1, and > 1", () => {
    // At 0.8 zoom, a 1200x800 DIP window has a 1500x1000 CSS viewport.
    const zoomedOut = codeApprovalBoundsForAnchor(
      windowWithZoom(0.8),
      { ...anchor(), bounds: { x: 100, y: 850, width: 1000, height: 100 } },
      1,
    );
    expect(zoomedOut).toEqual({ x: 80, y: 456, width: 560, height: 216 });

    // At 1.0 zoom, DIPs equal CSS pixels.
    const unzoomed = codeApprovalBoundsForAnchor(
      windowWithZoom(1),
      { ...anchor(), bounds: { x: 80, y: 680, width: 800, height: 80 } },
      1,
    );
    expect(unzoomed).toEqual({ x: 80, y: 456, width: 560, height: 216 });

    // At 1.25 zoom, a 1200x800 DIP window has a 960x640 CSS viewport.
    const zoomedIn = codeApprovalBoundsForAnchor(
      windowWithZoom(1.25),
      { ...anchor(), bounds: { x: 80, y: 540, width: 640, height: 80 } },
      1,
    );
    expect(zoomedIn).toEqual({ x: 100, y: 451, width: 560, height: 216 });
  });

  it("clamps zoomed-out top anchors to the 36-DIP inset while still rejecting invalid raw top anchors", () => {
    expect(
      codeApprovalBoundsForAnchor(
        windowWithZoom(0.8),
        { ...anchor(), bounds: { x: 100, y: 36, width: 800, height: 100 } },
        1,
      ),
    ).toEqual({ x: 80, y: 117, width: 560, height: 216 });

    expect(
      codeApprovalBoundsForAnchor(
        windowWithZoom(0.67),
        { ...anchor(), bounds: { x: 100, y: 36, width: 900, height: 100 } },
        1,
      ),
    ).toEqual({ x: 67, y: 99, width: 560, height: 216 });

    expect(
      codeApprovalBoundsForAnchor(
        windowWithZoom(0.8),
        { ...anchor(), bounds: { x: 100, y: 20, width: 800, height: 100 } },
        1,
      ),
    ).toBeUndefined();

    expect(
      codeApprovalBoundsForAnchor(
        windowWithZoom(1),
        { ...anchor(), bounds: { x: 80, y: 35, width: 800, height: 80 } },
        1,
      ),
    ).toBeUndefined();
  });

  it("clamps zoomed-in rounding overshoot at window edges while rejecting out-of-window anchors", () => {
    const nonDivisible = windowWithZoom(1.25, { width: 1202, height: 802 });

    expect(
      codeApprovalBoundsForAnchor(
        nonDivisible,
        { ...anchor(), bounds: { x: 322, y: 562, width: 640, height: 80 } },
        1,
      ),
    ).toEqual({ x: 403, y: 479, width: 560, height: 216 });

    expect(
      codeApprovalBoundsForAnchor(
        nonDivisible,
        { ...anchor(), bounds: { x: 322, y: 562, width: 1000, height: 80 } },
        1,
      ),
    ).toBeUndefined();
  });
});
