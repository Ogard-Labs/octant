import { describe, expect, it, vi } from "vitest";
import {
  createRendererNavigationPolicy,
  installRendererNavigationGuards,
  NAVIGATOR_PANEL_WINDOW_NAME,
  navigatorPanelWindowOptions,
  type NavigatorPanelWindowOptions,
  PRESENT_AUDIENCE_WINDOW_NAME,
  presentAudienceWindowOptions,
} from "./rendererNavigationPolicy";

describe("renderer navigation policy", () => {
  it("confines packaged navigation to the exact renderer asset", () => {
    const policy = createRendererNavigationPolicy({
      packagedRendererPath:
        "/Applications/Octant.app/Contents/Resources/app/apps/web/dist/index.html",
    });

    expect(
      policy.allows(
        "file:///Applications/Octant.app/Contents/Resources/app/apps/web/dist/index.html?windowId=one",
      ),
    ).toBe(true);
    expect(
      policy.allows(
        "file:///Applications/Octant.app/Contents/Resources/app/apps/web/dist/other.html",
      ),
    ).toBe(false);
    expect(policy.allows("https://attacker.example/")).toBe(false);
    expect(policy.allows("not a URL")).toBe(false);
  });

  it("allows only the configured development origin", () => {
    const policy = createRendererNavigationPolicy({
      developmentUrl: "http://127.0.0.1:5173/",
      packagedRendererPath: "/unused/index.html",
    });

    expect(policy.allows("http://127.0.0.1:5173/settings")).toBe(true);
    expect(policy.allows("http://127.0.0.1:5174/settings")).toBe(false);
    expect(policy.allows("https://127.0.0.1:5173/settings")).toBe(false);
  });

  it("refuses arbitrary navigation and popups while preserving trusted loads", () => {
    const preventNavigate = vi.fn();
    const preventRedirect = vi.fn();
    const on = vi.fn();
    let openHandler:
      | ((details: { readonly url: string }) => { action: "allow" | "deny" })
      | undefined;
    const webContents = {
      on,
      setWindowOpenHandler: (handler: typeof openHandler) => {
        openHandler = handler;
      },
    };
    installRendererNavigationGuards(webContents, {
      developmentUrl: "http://localhost:5173/",
      packagedRendererPath: "/unused/index.html",
    });

    const navigateGuard = on.mock.calls.find(([event]) => event === "will-navigate")?.[1] as
      | ((event: { preventDefault: () => void }, details: { url: string }) => void)
      | undefined;
    const redirectGuard = on.mock.calls.find(([event]) => event === "will-redirect")?.[1] as
      | ((event: { preventDefault: () => void }, details: { url: string }) => void)
      | undefined;
    navigateGuard?.({ preventDefault: preventNavigate }, { url: "https://attacker.example/" });
    redirectGuard?.({ preventDefault: preventRedirect }, { url: "http://localhost:5174/" });
    navigateGuard?.({ preventDefault: vi.fn() }, { url: "http://localhost:5173/settings" });

    expect(preventNavigate).toHaveBeenCalledOnce();
    expect(preventRedirect).toHaveBeenCalledOnce();
    expect(openHandler?.({ url: "https://attacker.example/" })).toEqual({ action: "deny" });
    // Even the renderer's own address is refused a popup. Electron would build
    // that child window itself, out of reach of the guards installed above, and
    // it could then navigate anywhere.
    expect(openHandler?.({ url: "http://localhost:5173/help" })).toEqual({ action: "deny" });
  });
});

describe("guarded blank windows", () => {
  type OpenHandler = (details: { readonly url: string; readonly frameName?: string }) => unknown;
  const port = (takeNavigatorPanel?: () => NavigatorPanelWindowOptions | undefined) => {
    let openHandler: OpenHandler | undefined;
    const children: Array<{
      on: ReturnType<typeof vi.fn>;
      open: () => OpenHandler | undefined;
    }> = [];
    let childListener: ((child: never) => void) | undefined;
    const webContents = {
      on: vi.fn(),
      setWindowOpenHandler: (handler: OpenHandler) => {
        openHandler = handler;
      },
      blankChildren: {
        ...(takeNavigatorPanel === undefined ? {} : { takeNavigatorPanel }),
        audienceWindowOptions: () =>
          presentAudienceWindowOptions(
            [
              { id: 1, bounds: { x: 0, y: 0, width: 1512, height: 982 } },
              { id: 2, bounds: { x: 1512, y: 0, width: 1920, height: 1080 } },
            ],
            1,
          ),
        onChildWindow: (listener: (child: never) => void) => {
          childListener = listener;
        },
      },
    };
    installRendererNavigationGuards(webContents as never, {
      developmentUrl: "http://localhost:5173/",
      packagedRendererPath: "/unused/index.html",
    });
    const openChild = () => {
      let handler: OpenHandler | undefined;
      const child = {
        on: vi.fn(),
        setWindowOpenHandler: (next: OpenHandler) => {
          handler = next;
        },
      };
      childListener?.(child as never);
      children.push({ on: child.on, open: () => handler });
      return children.at(-1);
    };
    return { open: (details: Parameters<OpenHandler>[0]) => openHandler?.(details), openChild };
  };

  it("opens only a blank page under the audience's name, filling the other display", () => {
    const { open } = port();
    expect(open({ url: "about:blank", frameName: PRESENT_AUDIENCE_WINDOW_NAME })).toEqual({
      action: "allow",
      overrideBrowserWindowOptions: expect.objectContaining({
        x: 1512,
        y: 0,
        width: 1920,
        height: 1080,
        fullscreen: true,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      }),
    });
    // Any address, or a blank page under any other name, is still refused.
    expect(
      open({ url: "http://localhost:5173/", frameName: PRESENT_AUDIENCE_WINDOW_NAME }),
    ).toEqual({ action: "deny" });
    expect(open({ url: "about:blank", frameName: "elsewhere" })).toEqual({ action: "deny" });
    expect(open({ url: "about:blank" })).toEqual({ action: "deny" });
  });

  const tray = { x: 500, y: 0, width: 32, height: 24 };
  const workArea = { x: 0, y: 24, width: 1512, height: 900 };
  const panel = navigatorPanelWindowOptions(tray, workArea);

  it("requires the exact blank Navigator request and a fresh grant for each panel", () => {
    const request = { url: "about:blank", frameName: NAVIGATOR_PANEL_WINDOW_NAME };
    expect(port().open(request)).toEqual({ action: "deny" });
    const take = vi.fn<() => NavigatorPanelWindowOptions | undefined>().mockReturnValueOnce(panel);
    const { open } = port(take);
    for (const url of ["about:blank#other", "http://localhost:5173/", "https://example.org/"]) {
      expect(open({ ...request, url })).toEqual({ action: "deny" });
    }
    expect(open({ ...request, frameName: "octant-navigator" })).toEqual({ action: "deny" });
    expect(take).not.toHaveBeenCalled();
    expect(open(request)).toEqual({ action: "allow", overrideBrowserWindowOptions: panel });
    expect(open(request)).toEqual({ action: "deny" });
    expect(take).toHaveBeenCalledTimes(2);
  });

  it("places a hidden, sandboxed Navigator panel just below the tray icon", () => {
    expect(panel).toEqual({
      x: 318,
      y: 28,
      width: 396,
      height: 212,
      type: "panel",
      title: "Navigator",
      frame: false,
      show: false,
      skipTaskbar: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
  });

  it("keeps the panel within an offset display and shrinks it on a tiny work area", () => {
    const area = { x: -1440, y: -276, width: 1440, height: 860 };
    expect(navigatorPanelWindowOptions({ ...tray, x: -1440, y: -310 }, area)).toMatchObject({
      x: -1440,
      y: -276,
    });
    expect(navigatorPanelWindowOptions({ ...tray, x: -32, y: -300 }, area)).toMatchObject({
      x: -396,
      y: -272,
    });
    const tiny = { x: 30, y: 30, width: 280, height: 170 };
    expect(navigatorPanelWindowOptions(tray, tiny)).toMatchObject(tiny);
  });

  it.each([PRESENT_AUDIENCE_WINDOW_NAME, NAVIGATOR_PANEL_WINDOW_NAME])(
    "keeps %s on its blank page and lets it open nothing",
    (frameName) => {
      const { open, openChild } = port(() => panel);
      expect(open({ url: "", frameName })).toMatchObject({ action: "allow" });
      const child = openChild();
      const prevent = vi.fn();
      for (const [event, listener] of child?.on.mock.calls ?? []) {
        expect(["will-navigate", "will-redirect"]).toContain(event);
        (listener as (event: { preventDefault: () => void }, details: { url: string }) => void)(
          { preventDefault: prevent },
          { url: "http://localhost:5173/" },
        );
      }
      expect(prevent).toHaveBeenCalledTimes(2);
      for (const name of [PRESENT_AUDIENCE_WINDOW_NAME, NAVIGATOR_PANEL_WINDOW_NAME]) {
        expect(child?.open()?.({ url: "about:blank", frameName: name })).toEqual({
          action: "deny",
        });
      }
    },
  );

  it("opens beside the app on the one display there is", () => {
    expect(
      presentAudienceWindowOptions(
        [{ id: 1, bounds: { x: 0, y: 0, width: 1512, height: 982 } }],
        1,
      ),
    ).toMatchObject({ x: 116, y: 131, width: 1280, height: 720, fullscreen: false });
  });
});

it("keeps a worktree shell bound to its own random origin and entry point", async () => {
  const { isWorktreePage } = await import("./worktreeFrontendPolicy");
  const origin = "octant-worktree://" + "a".repeat(48);
  expect(isWorktreePage(origin, origin + "/?windowId=one#project")).toBe(true);
  for (const value of [
    origin + "b/",
    origin + ":80/",
    origin + "/file.js",
    origin + "/index.html",
    "https://example.org/",
    origin.replace("://", "://user@") + "/",
    "file:///tmp/index.html",
    "invalid",
  ]) {
    expect(isWorktreePage(origin, value)).toBe(false);
  }
  expect(isWorktreePage("https://example.org", "https://example.org/")).toBe(false);
  expect(
    createRendererNavigationPolicy({ packagedRendererPath: "/bundle/index.html" }).allows(
      origin + "/",
    ),
  ).toBe(false);
});
