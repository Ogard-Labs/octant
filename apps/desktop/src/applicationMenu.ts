import { OCTANT_KEYBINDING_ACTIONS, parseChord, ringForVersion } from "@octant/domain";
import type { AppVersion } from "@octant/contracts/app-updates";
import type { MenuItemConstructorOptions } from "electron";

/**
 * Whether Octant keeps Chromium's developer tools: in development builds and
 * in Preview and candidate builds, but not in a packaged stable release (a
 * version with no prerelease tag). Their shortcut lives only on the menu, so
 * one decision covers both.
 */
export function developerToolsAllowed(build: {
  readonly packaged: boolean;
  readonly version: string;
}): boolean {
  return !build.packaged || ringForVersion(build.version as AppVersion) !== "stable";
}

/** The View menu's window commands, each run by the focused window's own command. */
export const VIEW_MENU_COMMANDS = [
  "toggle-sidebar",
  "toggle-terminal",
  "toggle-environment",
] as const;
export type ViewMenuCommand = (typeof VIEW_MENU_COMMANDS)[number];

/**
 * The chords the View menu shows: the sidebar's and the terminal's (Settings ›
 * Keybindings). Environment has none, so the menu names none rather than
 * inventing one. The window reports the person's chords, so a rebound one
 * shows its own.
 */
export interface ViewMenuShortcuts {
  readonly "toggle-sidebar"?: string | undefined;
  readonly "toggle-terminal"?: string | undefined;
}

export const DEFAULT_VIEW_MENU_SHORTCUTS: ViewMenuShortcuts = {
  "toggle-sidebar": OCTANT_KEYBINDING_ACTIONS.find((action) => action.id === "toggle-sidebar")
    ?.defaultChord,
  "toggle-terminal": OCTANT_KEYBINDING_ACTIONS.find((action) => action.id === "terminal-toggle")
    ?.defaultChord,
};

const NAMED_ACCELERATOR_KEYS: Readonly<Record<string, string>> = {
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  escape: "Escape",
  enter: "Enter",
  space: "Space",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
};

/**
 * An Octant chord (`Mod+\`) as a menu accelerator (`CmdOrCtrl+\`), or
 * undefined for a chord that cannot be read or a key a menu cannot show. The
 * menu only shows it: the item does not register it (`registerAccelerator:
 * false`), so the window's own listener alone runs the chord. On macOS the page
 * takes a key before the menu does, but on Windows and Linux a registered
 * accelerator can fire beside the page's listener and toggle twice.
 */
export function chordAccelerator(chord: string | undefined): string | undefined {
  if (chord === undefined) return undefined;
  const parsed = parseChord(chord);
  if (parsed.status !== "ok") return undefined;
  const { key } = parsed.chord;
  const named = NAMED_ACCELERATOR_KEYS[key];
  const acceleratorKey =
    named ??
    (key.length === 1
      ? key.toUpperCase()
      : /^f([1-9]|1[0-9]|2[0-4])$/.test(key)
        ? key.toUpperCase()
        : undefined);
  if (acceleratorKey === undefined) return undefined;
  return [
    ...(parsed.chord.mod ? ["CmdOrCtrl"] : []),
    ...(parsed.chord.alt ? ["Alt"] : []),
    ...(parsed.chord.shift ? ["Shift"] : []),
    acceleratorKey,
  ].join("+");
}

export type WorktreeMenu =
  | { readonly kind: "bundled"; readonly select: () => void }
  | {
      readonly kind: "preview";
      readonly name: string;
      readonly newBuild: boolean;
      readonly reload: () => void;
      readonly restore: () => void;
    };

function worktreeItems(options: ApplicationMenuOptions): MenuItemConstructorOptions[] {
  const menu = options.worktree;
  if (menu === undefined) return [];
  const whenActive = (run: () => void) => () => {
    if (!options.pageIsInert?.()) run();
  };
  if (menu.kind === "bundled") {
    return [
      { label: "Preview Worktree Frontend…", click: whenActive(menu.select) },
      { type: "separator" },
    ];
  }
  return [
    {
      label: `Worktree Preview — ${menu.name}${menu.newBuild ? " (New build ready)" : ""}`,
      enabled: false,
    },
    {
      label: "Reload Worktree Frontend",
      accelerator: "CmdOrCtrl+R",
      click: whenActive(menu.reload),
    },
    // This escape must also work when a renderer question is stuck.
    { label: "Restore Bundled UI", click: menu.restore },
    { type: "separator" },
  ];
}

function viewMenu(options: ApplicationMenuOptions): MenuItemConstructorOptions {
  const shortcuts = options.viewShortcuts ?? DEFAULT_VIEW_MENU_SHORTCUTS;
  const sidebarAccelerator = chordAccelerator(shortcuts["toggle-sidebar"]);
  const terminalAccelerator = chordAccelerator(shortcuts["toggle-terminal"]);
  const command = (id: ViewMenuCommand, label: string, accelerator?: string) => ({
    label,
    click: () => options.onViewCommand(id),
    ...(accelerator === undefined ? {} : { accelerator, registerAccelerator: false }),
  });
  return {
    label: "View",
    submenu: [
      command("toggle-sidebar", "Show or hide the sidebar", sidebarAccelerator),
      command("toggle-terminal", "Show or hide the terminal", terminalAccelerator),
      command("toggle-environment", "Show or hide Environment"),
      { type: "separator" },
      ...worktreeItems(options),
      ...(options.developerTools && options.worktree?.kind !== "preview"
        ? ([
            { role: "reload" },
            { role: "forceReload" },
            { role: "toggleDevTools" },
            { type: "separator" },
          ] as const)
        : []),
      { role: "resetZoom" },
      { role: "zoomIn" },
      { role: "zoomOut" },
      { type: "separator" },
      ...(options.worktree?.kind === "preview" ? [] : [{ role: "togglefullscreen" } as const]),
    ],
  };
}

export interface ApplicationMenuOptions {
  readonly appName: string;
  readonly worktree?: WorktreeMenu;
  readonly onOpenSettings: () => void;
  /** `viaShortcut` is true only when the ⌘Q key press chose Quit. */
  readonly onQuit: (request: { readonly viaShortcut: boolean }) => void;
  /**
   * Whether View keeps Reload and Toggle Developer Tools. A packaged Octant
   * Nightly client passes false: its window holds a host lease, and those
   * items would let anyone at the keyboard reload it away or script it.
   */
  readonly developerTools: boolean;
  /** View's window commands, sent to the focused window. */
  readonly onViewCommand: (command: ViewMenuCommand) => void;
  /** The chords the focused window reports; the defaults until it has. */
  readonly viewShortcuts?: ViewMenuShortcuts;
  /**
   * Whether a question stands open in a window and the page under it is
   * inert. While it does, the items that act on the page (Settings, View's
   * commands) and the ⌘Q accelerator do nothing: a menu accelerator fires
   * before the page sees the key, so the page's own shortcut guard cannot stop
   * them.
   */
  readonly pageIsInert?: () => boolean;
}

/** Standard macOS application menu plus Octant's shared Settings surface. */
export function buildApplicationMenuTemplate(
  menuOptions: ApplicationMenuOptions,
): MenuItemConstructorOptions[] {
  const inert = menuOptions.pageIsInert ?? (() => false);
  const options: ApplicationMenuOptions = {
    ...menuOptions,
    onOpenSettings: () => {
      if (!inert()) menuOptions.onOpenSettings();
    },
    onViewCommand: (command) => {
      if (!inert()) menuOptions.onViewCommand(command);
    },
    onQuit: (request) => {
      // The quit question is already open: a second press has nothing to add.
      if (!(inert() && request.viaShortcut)) menuOptions.onQuit(request);
    },
  };
  return [
    {
      label: options.appName,
      submenu: [
        { role: "about" },
        { type: "separator" },
        {
          accelerator: "CommandOrControl+,",
          click: options.onOpenSettings,
          label: "Settings…",
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        // An explicit item (not the `quit` role) marks the quit as interactive
        // so the active-work confirmation can tell it apart from signal- or
        // event-driven termination that nobody can answer.
        {
          accelerator: "CmdOrCtrl+Q",
          // Electron reports every choice that is not a mouse click as an
          // accelerator, so an accessibility press (VoiceOver, System Events)
          // or keyboard navigation of the menu looked like a first ⌘Q: the
          // second-press guard held it and Quit seemed to do nothing (packaged
          // app, 2026-12-16). Only the ⌘Q key press holds Command.
          click: (_item, _window, event) =>
            options.onQuit({
              viaShortcut: event?.triggeredByAccelerator === true && event.metaKey === true,
            }),
          label: `Quit ${options.appName}`,
        },
      ],
    },
    { role: "fileMenu" },
    { role: "editMenu" },
    viewMenu(options),
    { role: "windowMenu" },
  ];
}

/**
 * The Windows and Linux menu bar: no application menu exists there, so File
 * carries Settings…, Prepare to shut down…, and Quit, the last through the same
 * interactive quit (and its active-work confirmation) as the macOS item. Edit,
 * View and Window stay, because removing the menu would also take away zoom,
 * fullscreen and the Edit roles' clipboard shortcuts.
 */
export function buildWindowsLinuxMenuTemplate(
  options: ApplicationMenuOptions,
): MenuItemConstructorOptions[] {
  const [appMenu, , ...rest] = buildApplicationMenuTemplate(options);
  const appItems = Array.isArray(appMenu?.submenu) ? appMenu.submenu : [];
  const carried = (label: string) => appItems.filter((item) => item.label === label);
  // Drop CmdOrCtrl+Q on Windows and Linux so Ctrl+Q does not hijack terminal or
  // editor flow; File -> Quit and Alt+F4 remain available. File -> Close is an
  // item of its own rather than the `close` role for the same reason: the role
  // registers Ctrl+W, which deletes a word in a shell.
  const quitItems = carried(`Quit ${options.appName}`).map(
    ({ accelerator: _dropped, ...item }) => item,
  );
  return [
    {
      label: "File",
      submenu: [
        ...carried("Settings…"),
        { type: "separator" },
        { label: "Close", click: (_item, window) => window?.close() },
        ...quitItems,
      ],
    },
    ...rest,
  ];
}
