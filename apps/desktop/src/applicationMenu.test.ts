import { describe, expect, it, vi } from "vitest";
import {
  buildApplicationMenuTemplate,
  buildWindowsLinuxMenuTemplate,
  developerToolsAllowed,
} from "./applicationMenu";

describe("native application menu", () => {
  it("keeps Settings in the Octant menu and invokes the shared settings action", () => {
    const onOpenSettings = vi.fn();
    const template = buildApplicationMenuTemplate({
      appName: "Octant",
      onOpenSettings,
      onQuit: vi.fn(),
      developerTools: true,
      onViewCommand: vi.fn(),
    });
    const appMenu = template[0];

    expect(appMenu?.label).toBe("Octant");
    expect(appMenu?.submenu).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Settings…", accelerator: "CommandOrControl+," }),
      ]),
    );

    const settings = Array.isArray(appMenu?.submenu)
      ? appMenu.submenu.find((item) => item.label === "Settings…")
      : undefined;
    expect(settings?.click).toBeTypeOf("function");
    settings?.click?.({} as never, {} as never, {} as never);
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });

  it("marks menu quit as interactive so the active-work confirmation can show", () => {
    const onQuit = vi.fn();
    const template = buildApplicationMenuTemplate({
      appName: "Octant",
      onOpenSettings: vi.fn(),
      onQuit,
      developerTools: true,
      onViewCommand: vi.fn(),
    });
    const appMenu = template[0];
    const quit = Array.isArray(appMenu?.submenu)
      ? appMenu.submenu.find((item) => item.label === "Quit Octant")
      : undefined;
    expect(quit?.accelerator).toBe("CmdOrCtrl+Q");
    quit?.click?.({} as never, {} as never, {} as never);
    quit?.click?.(
      {} as never,
      {} as never,
      { triggeredByAccelerator: true, metaKey: true } as never,
    );
    expect(onQuit).toHaveBeenNthCalledWith(1, { viaShortcut: false });
    expect(onQuit).toHaveBeenNthCalledWith(2, { viaShortcut: true });
  });

  it("choosing Quit without the ⌘ key quits at once, even when Electron reports the choice as an accelerator", () => {
    // On macOS Electron sets triggeredByAccelerator for any menu choice whose
    // current event is not a mouse click: an accessibility press (VoiceOver,
    // System Events) or keyboard navigation of the menu. Only ⌘Q holds ⌘.
    const onQuit = vi.fn();
    const template = buildApplicationMenuTemplate({
      appName: "Octant",
      onOpenSettings: vi.fn(),
      onQuit,
      developerTools: true,
      onViewCommand: vi.fn(),
    });
    const appMenu = template[0];
    const quit = Array.isArray(appMenu?.submenu)
      ? appMenu.submenu.find((item) => item.label === "Quit Octant")
      : undefined;
    const choose = (event: { triggeredByAccelerator: boolean; metaKey: boolean }) =>
      quit?.click?.({} as never, {} as never, event as never);

    choose({ triggeredByAccelerator: true, metaKey: false });
    choose({ triggeredByAccelerator: true, metaKey: true });
    choose({ triggeredByAccelerator: false, metaKey: false });

    expect(onQuit).toHaveBeenNthCalledWith(1, { viaShortcut: false });
    expect(onQuit).toHaveBeenNthCalledWith(2, { viaShortcut: true });
    expect(onQuit).toHaveBeenNthCalledWith(3, { viaShortcut: false });
  });

  it("does nothing from Settings, View or the quit shortcut while a window question holds the page inert", () => {
    let inert = true;
    const onOpenSettings = vi.fn();
    const onViewCommand = vi.fn();
    const onQuit = vi.fn();
    const template = buildApplicationMenuTemplate({
      appName: "Octant",
      onOpenSettings,
      onQuit,
      developerTools: true,
      onViewCommand,
      pageIsInert: () => inert,
    });
    const items = (label: string) => {
      const menu = template.find((entry) => entry.label === label);
      return Array.isArray(menu?.submenu) ? menu.submenu : [];
    };
    const settings = items("Octant").find((item) => item.label === "Settings…");
    const quit = items("Octant").find((item) => item.label === "Quit Octant");
    const sidebar = items("View").find((item) => item.label === "Show or hide the sidebar");
    const press = () => {
      settings?.click?.({} as never, {} as never, {} as never);
      sidebar?.click?.({} as never, {} as never, {} as never);
      quit?.click?.(
        {} as never,
        {} as never,
        { triggeredByAccelerator: true, metaKey: true } as never,
      );
    };

    press();
    expect(onOpenSettings).not.toHaveBeenCalled();
    expect(onViewCommand).not.toHaveBeenCalled();
    expect(onQuit).not.toHaveBeenCalled();

    inert = false;
    press();
    expect(onOpenSettings).toHaveBeenCalledOnce();
    expect(onViewCommand).toHaveBeenCalledWith("toggle-sidebar");
    expect(onQuit).toHaveBeenCalledWith({ viaShortcut: true });
  });

  it("retains the standard File, Edit, View, and Window menus", () => {
    const template = buildApplicationMenuTemplate({
      appName: "Octant",
      onOpenSettings: vi.fn(),
      onQuit: vi.fn(),
      developerTools: true,
      onViewCommand: vi.fn(),
    });
    expect(template.slice(1).map((item) => item.role ?? item.label)).toEqual([
      "fileMenu",
      "editMenu",
      "View",
      "windowMenu",
    ]);
    const view = template.find((item) => item.label === "View");
    const roles = Array.isArray(view?.submenu) ? view.submenu.map((item) => item.role) : [];
    for (const role of ["reload", "toggleDevTools", "zoomIn", "togglefullscreen"])
      expect(roles).toContain(role);
  });

  it("shows or hides the sidebar, the terminal and Environment from View, with the sidebar's and the terminal's chords", () => {
    const onViewCommand = vi.fn();
    for (const template of [
      buildApplicationMenuTemplate({
        appName: "Octant",
        onOpenSettings: vi.fn(),
        onQuit: vi.fn(),
        developerTools: false,
        onViewCommand,
      }),
      buildWindowsLinuxMenuTemplate({
        appName: "Octant",
        onOpenSettings: vi.fn(),
        onQuit: vi.fn(),
        developerTools: false,
        onViewCommand,
      }),
    ]) {
      const view = template.find((item) => item.label === "View");
      const items = Array.isArray(view?.submenu) ? view.submenu : [];
      expect(items.slice(0, 3).map((item) => [item.label, item.accelerator])).toEqual([
        ["Show or hide the sidebar", "CmdOrCtrl+\\"],
        ["Show or hide the terminal", "CmdOrCtrl+J"],
        ["Show or hide Environment", undefined],
      ]);
      // Shown, never registered: the page's listener alone runs the chord, so
      // a menu accelerator on Windows and Linux cannot toggle it a second time.
      expect(items[0]?.registerAccelerator).toBe(false);
      expect(items[1]?.registerAccelerator).toBe(false);
      for (const item of items.slice(0, 3)) item.click?.({} as never, {} as never, {} as never);
    }
    expect(onViewCommand.mock.calls.map(([command]) => command)).toEqual([
      "toggle-sidebar",
      "toggle-terminal",
      "toggle-environment",
      "toggle-sidebar",
      "toggle-terminal",
      "toggle-environment",
    ]);
  });

  it("shows the sidebar chord the person set, and none for one a menu cannot show", () => {
    const sidebarAccelerator = (chord: string) => {
      const template = buildApplicationMenuTemplate({
        appName: "Octant",
        onOpenSettings: vi.fn(),
        onQuit: vi.fn(),
        developerTools: false,
        onViewCommand: vi.fn(),
        viewShortcuts: { "toggle-sidebar": chord },
      });
      const view = template.find((item) => item.label === "View");
      return Array.isArray(view?.submenu) ? view.submenu[0]?.accelerator : undefined;
    };
    expect(sidebarAccelerator("Mod+Shift+B")).toBe("CmdOrCtrl+Shift+B");
    expect(sidebarAccelerator("Mod+Alt+ArrowLeft")).toBe("CmdOrCtrl+Alt+Left");
    expect(sidebarAccelerator("not a chord")).toBeUndefined();
  });

  it("leaves Reload and developer tools out of View when they are not offered", () => {
    const template = buildApplicationMenuTemplate({
      appName: "Octant Nightly",
      onOpenSettings: vi.fn(),
      onQuit: vi.fn(),
      developerTools: false,
      onViewCommand: vi.fn(),
    });
    expect(template[0]?.label).toBe("Octant Nightly");
    const view = template.find((item) => item.label === "View");
    expect(view?.role).toBeUndefined();
    const roles = Array.isArray(view?.submenu) ? view.submenu.map((item) => item.role) : [];
    expect(roles).toContain("togglefullscreen");
    for (const role of ["toggleDevTools", "reload", "forceReload"])
      expect(roles).not.toContain(role);
    expect(template.map((item) => item.role)).not.toContain("viewMenu");
  });
});

describe("developer tools by build", () => {
  it("keeps developer tools in development, candidate and preview builds and hides them in a stable release", () => {
    expect(developerToolsAllowed({ packaged: false, version: "0.2.0" })).toBe(true);
    expect(developerToolsAllowed({ packaged: true, version: "0.2.0-candidate.3" })).toBe(true);
    expect(developerToolsAllowed({ packaged: true, version: "0.2.0-preview.5" })).toBe(true);
    expect(developerToolsAllowed({ packaged: true, version: "0.2.0" })).toBe(false);
  });
});

describe("Windows and Linux menu", () => {
  it("keeps zoom, fullscreen and the Edit menu and offers neither reload nor developer tools in a stable release", () => {
    const template = buildWindowsLinuxMenuTemplate({
      appName: "Octant",
      onOpenSettings: vi.fn(),
      onQuit: vi.fn(),
      developerTools: false,
      onViewCommand: vi.fn(),
    });
    const roles = JSON.stringify(template);
    expect(template.map((item) => item.role ?? item.label)).toEqual([
      "File",
      "editMenu",
      "View",
      "windowMenu",
    ]);
    for (const role of ["zoomIn", "zoomOut", "resetZoom", "togglefullscreen"]) {
      expect(roles).toContain(`"${role}"`);
    }
    for (const role of ["reload", "forceReload", "toggleDevTools", "viewMenu"]) {
      expect(roles).not.toContain(`"${role}"`);
    }
  });

  it("moves Settings and the guarded Quit into File", () => {
    const onOpenSettings = vi.fn();
    const onQuit = vi.fn();
    const template = buildWindowsLinuxMenuTemplate({
      appName: "Octant",
      onOpenSettings,
      onQuit,
      developerTools: false,
      onViewCommand: vi.fn(),
    });
    const file = Array.isArray(template[0]?.submenu) ? template[0].submenu : [];
    const item = (label: string) => file.find((entry) => entry.label === label);
    expect(item("Settings…")?.accelerator).toBe("CommandOrControl+,");
    expect(file.map((entry) => entry.label).filter(Boolean)).toEqual([
      "Settings…",
      "Close",
      "Quit Octant",
    ]);
    item("Settings…")?.click?.({} as never, {} as never, {} as never);
    // File › Quit carries no accelerator here, so choosing it from the
    // keyboard (Alt+F, Q) is never the quit shortcut.
    item("Quit Octant")?.click?.(
      {} as never,
      {} as never,
      { triggeredByAccelerator: true, metaKey: false } as never,
    );
    expect(onOpenSettings).toHaveBeenCalledOnce();
    expect(onQuit).toHaveBeenCalledWith({ viaShortcut: false });
  });

  it("on Windows and Linux, File › Close registers no Control+W", () => {
    const template = buildWindowsLinuxMenuTemplate({
      appName: "Octant",
      onOpenSettings: vi.fn(),
      onQuit: vi.fn(),
      developerTools: false,
      onViewCommand: vi.fn(),
    });
    const file = Array.isArray(template[0]?.submenu) ? template[0].submenu : [];
    const close = file.find((entry) => entry.label === "Close");
    // The `close` role would register Ctrl+W, which a shell reads as "delete
    // the word before the caret".
    expect(close?.role).toBeUndefined();
    expect(close?.accelerator).toBeUndefined();
    const window = { close: vi.fn() };
    close?.click?.({} as never, window as never, {} as never);
    expect(window.close).toHaveBeenCalledOnce();
  });
});

describe("Nightly worktree commands", () => {
  const view = (preview: boolean, inert = false) => {
    const select = vi.fn();
    const reload = vi.fn();
    const restore = vi.fn();
    const items = buildWindowsLinuxMenuTemplate({
      appName: "Octant Nightly",
      onOpenSettings: vi.fn(),
      onQuit: vi.fn(),
      developerTools: true,
      onViewCommand: vi.fn(),
      pageIsInert: () => inert,
      worktree: preview
        ? { kind: "preview", name: "example", newBuild: true, reload, restore }
        : { kind: "bundled", select },
    }).find(({ label }) => label === "View")?.submenu;
    if (!Array.isArray(items)) throw new Error("View menu unavailable");
    const click = (name: string) =>
      items.find(({ label }) => label === name)?.click?.({} as never, {} as never, {} as never);
    return { items, click, select, restore, reload };
  };

  it("offers selection only from the native menu and respects a modal question", () => {
    const regular = view(false);
    regular.click("Preview Worktree Frontend…");
    expect(regular.select).toHaveBeenCalledOnce();
    const busy = view(false, true);
    busy.click("Preview Worktree Frontend…");
    expect(busy.select).not.toHaveBeenCalled();
  });

  it("keeps restore reachable while the page is inert and replaces unguarded reload and fullscreen", () => {
    const preview = view(true, true);
    expect(preview.items.map((item) => item.role)).not.toEqual(expect.arrayContaining(["reload"]));
    expect(
      preview.items.some(({ role }) => role === "forceReload" || role === "togglefullscreen"),
    ).toBe(false);
    expect(preview.items.some(({ label }) => label?.includes("New build ready"))).toBe(true);
    preview.click("Reload Worktree Frontend");
    expect(preview.reload).not.toHaveBeenCalled();
    preview.click("Restore Bundled UI");
    expect(preview.restore).toHaveBeenCalledOnce();
    const active = view(true);
    active.click("Reload Worktree Frontend");
    expect(active.reload).toHaveBeenCalledOnce();
  });
});
