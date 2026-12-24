import type { SettingsScope, SettingsSectionEntry } from "./registry";

export interface SettingsPageScopeEntry {
  /** What the page's settings apply to, or what most of them do. */
  readonly scope: SettingsScope;
  /** One line for under the title, naming what differs; a page of one place has none. */
  readonly line?: string;
}

/** Rows that run something, choose what the page shows, or name the place they are about. */
const SAYS_ITSELF: ReadonlySet<string> = new Set([
  "browser-computer-address",
  "code-worktree-cleanup-run-now",
  "computer-use-test",
  "compaction-computer",
  "computer-use-update-check",
  "coordinators-computer",
  "data-folder",
  "data-folder-previous",
  "harness-computer",
  "paired-host-updates-select",
  "providers-computer",
  "reset-layout",
  "reset-window-bounds",
  "threads-computer",
]);

/**
 * Rows drawn only in some windows, or once something else is set up: a second
 * ready image or video profile, the desktop app, linked computers. The page
 * cannot name them, since most people would look for a row that is not there.
 */
const NOT_ALWAYS_DRAWN: ReadonlySet<string> = new Set([
  "desktop-local-environment",
  "image-profile-full-access",
  "placement-enabled",
  "video-profile-full-access",
]);

const WHERE = { app: "this app", host: "this computer" } as const;
/** How many rows the line names before it counts the rest. */
const NAMED = 3;

/**
 * What a page's settings apply to, read from its rows: with several
 * computers, a choice belongs either to this app or to the computer. The page
 * says it once, under its title, and only where its rows differ.
 */
export function settingsPageScope(section: SettingsSectionEntry): SettingsPageScopeEntry {
  const rows = (scope: keyof typeof WHERE) =>
    section.settings.filter((setting) => setting.scope === scope && !SAYS_ITSELF.has(setting.id));
  const app = rows("app");
  const host = rows("host");
  if (app.length === 0 && host.length === 0) return { scope: section.scope };
  const mostly =
    app.length === host.length ? section.scope : app.length > host.length ? "app" : "host";
  const common = mostly === "app" ? "app" : "host";
  const differing = (common === "app" ? host : app).filter(
    (row) => row.partOf === undefined && !NOT_ALWAYS_DRAWN.has(row.id),
  );
  if (differing.length === 0) return { scope: common };
  const names = differing.map((row) => row.label);
  const said = names.length > NAMED ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  const list =
    said.length === 1 ? said.join("") : `${said.slice(0, -1).join(", ")} and ${said.at(-1)}`;
  return {
    scope: common,
    line: `Applies to ${WHERE[common]}, except ${list}, which ${names.length === 1 ? "applies" : "apply"} to ${WHERE[common === "app" ? "host" : "app"]}.`,
  };
}
