import type { SceneMeta } from "./sceneList";

/**
 * The scenes for the menus and small dialogs a person opens every day, kept
 * apart from the components that draw them so the check, which runs in Node,
 * can read the list without importing a stylesheet.
 */
export const MENU_SCENES: ReadonlyArray<SceneMeta> = [
  { id: "menu-account", open: '[aria-label^="Account menu"]', waitFor: ".rail-usage-ring" },
  { id: "menu-add", open: '[aria-label="Add attachment or thread action"]' },
  { id: "menu-thread-info" },
  { id: "menu-message", open: '[aria-label="More actions"]' },
  { id: "menu-palette", narrow: true },
  { id: "dialog-snooze" },
  { id: "dialog-delete", narrow: true },
  { id: "dialog-context-inspector" },
];
