import type { SettingsScope, SettingsSectionEntry } from "./registry";

export interface SettingsPageScopeEntry {
  /** What the page's settings apply to, or what most of them do. */
  readonly scope: SettingsScope;
  /** One line for the page's foot, naming what differs; a page of one place has none. */
  readonly line?: string;
}

/** Rows that run something, choose what the page shows, or name the place they are about. */
const SAYS_ITSELF: ReadonlySet<string> = new Set([
  "browser-computer-address",
  "code-worktree-cleanup-run-now",
  "computer-use-test",
  "compaction-computer",
  "computer-use-update-check",
  "data-folder",
  "data-folder-previous",
  "harness-computer",
  "navigator-computer",
  "orchestration-computer",
  "paired-host-updates-select",
  "providers-computer",
  "reset-layout",
  "reset-window-bounds",
  "threads-computer",
]);

/**
 * Rows drawn only in some windows, or once something else is set up: a second
 * ready image or video profile, the desktop app, linked computers, a worktree
 * that cleanup removed. The page cannot name them, since most people would
 * look for a row that is not there.
 */
const NOT_ALWAYS_DRAWN: ReadonlySet<string> = new Set([
  "cleaned-up-worktrees",
  "desktop-local-environment",
  "image-profile-full-access",
  "placement-enabled",
  "video-profile-full-access",
]);

/**
 * Sections of a page whose rows differ from the rest together, by the heading
 * the page draws over them. The line names the heading once: "Agents, Agents
 * at once in one thread and 7 more" named one section row by row and counted
 * most of it.
 */
const SECTIONS: ReadonlyArray<{ readonly heading: string; readonly rows: ReadonlyArray<string> }> =
  [
    {
      heading: "Agents",
      rows: [
        "subagent-creation-posture",
        "subagent-concurrency-per-thread",
        "subagent-concurrency-on-host",
        "subagent-working-minutes",
        "subagent-no-limit-full-access",
        "subagent-provider-wait-minutes",
      ],
    },
    {
      heading: "Coordinator playbooks",
      rows: ["playbook-steps", "playbook-count", "playbook-result-bytes"],
    },
  ];

const WHERE = { app: "this app", host: "this computer" } as const;
/** How many rows the line names before it counts the rest. */
const NAMED = 3;

/** What the line calls the rows that differ: a whole section by its heading, any other by its label. */
function namesOf(rows: SettingsSectionEntry["settings"]): ReadonlyArray<string> {
  const ids = new Set<string>(rows.map((row) => row.id));
  const whole = SECTIONS.filter((section) => section.rows.every((id) => ids.has(id)));
  const headingOf = (id: string) => whole.find((section) => section.rows.includes(id))?.heading;
  return [...new Set(rows.map((row) => headingOf(row.id) ?? row.label))];
}

/**
 * What a page's settings apply to, read from its rows: with several
 * computers, a choice belongs either to this app or to the computer. The page
 * says it once, at its foot, and only where its rows differ.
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
  const names = namesOf(differing);
  const said = names.length > NAMED ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  const list =
    said.length === 1 ? said.join("") : `${said.slice(0, -1).join(", ")} and ${said.at(-1)}`;
  return {
    scope: common,
    line: `Applies to ${WHERE[common]}, except ${list}, which ${names.length === 1 ? "applies" : "apply"} to ${WHERE[common === "app" ? "host" : "app"]}.`,
  };
}
