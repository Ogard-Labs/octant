import type { SettingsSectionEntry } from "./registry";

/**
 * Labels and availability needed before the Settings window loads. Saved
 * links are decoded to these section identifiers before navigation.
 */
export const octantSettingsNavigation = {
  general: { id: "general", label: "General", scope: "app" },
  notifications: { id: "notifications", label: "Notifications", scope: "app" },
  appearance: { id: "appearance", label: "Appearance", scope: "app" },
  text: { id: "text", label: "Text", scope: "app" },
  sidebar: { id: "sidebar", label: "Sidebar", scope: "app" },
  keybindings: { id: "keybindings", label: "Keybindings", scope: "app" },
  providers: { id: "providers", label: "Providers & Models", scope: "app" },
  harness: { id: "harness", label: "Octant Harness", scope: "host" },
  navigator: { id: "navigator", label: "Navigator & background tasks", scope: "app" },
  voice: { id: "voice", label: "Voice, images & video", scope: "app" },
  usage: { id: "usage", label: "Usage", scope: "host" },
  threads: { id: "threads", label: "Threads", scope: "app" },
  instructions: { id: "instructions", label: "Instructions", scope: "app" },
  orchestration: { id: "orchestration", label: "Orchestration", scope: "app" },
  compaction: { id: "compaction", label: "Compaction", scope: "host" },
  worktrees: { id: "worktrees", label: "Worktrees", scope: "app" },
  editor: { id: "editor", label: "Editor & terminal", scope: "app" },
  storage: { id: "storage", label: "Storage", scope: "host", nativeRequired: "storageAvailable" },
  connectors: { id: "connectors", label: "Connectors", scope: "host" },
  "mcp-servers": { id: "mcp-servers", label: "MCP servers", scope: "host" },
  skills: { id: "skills", label: "Skills", scope: "host" },
  integrations: { id: "integrations", label: "Integrations", scope: "host" },
  "claude-codex": { id: "claude-codex", label: "Claude and Codex", scope: "host" },
  browser: { id: "browser", label: "Browser", scope: "host" },
  "computer-use": { id: "computer-use", label: "Computer use", scope: "host" },
  permissions: { id: "permissions", label: "Permissions", scope: "host" },
  limits: { id: "limits", label: "Limits", scope: "host" },
  "secret-stores": { id: "secret-stores", label: "Password manager", scope: "host" },
  memory: { id: "memory", label: "Memory", scope: "host" },
  "remote-access": { id: "remote-access", label: "Computers & devices", scope: "host" },
  host: { id: "host", label: "This computer", scope: "host" },
  data: { id: "data", label: "Data & storage", scope: "host" },
  diagnostics: { id: "diagnostics", label: "Diagnostics", scope: "host" },
  experimental: { id: "experimental", label: "Experimental", scope: "host" },
} as const satisfies Record<
  string,
  Pick<SettingsSectionEntry, "id" | "label" | "scope" | "nativeRequired">
>;

type SettingsPageId = keyof typeof octantSettingsNavigation;

/**
 * The pages each page took in. A person still types "Settings: GitHub" or
 * "to-dos" into the command palette, so the page that holds those settings now
 * answers to the old name. A name that was a plugin's page says which section
 * the plugin contributes, and goes when the plugin is off.
 */
const PAGES_TAKEN_IN: Readonly<
  Partial<
    Record<
      SettingsPageId,
      ReadonlyArray<{ readonly label: string; readonly contributedSection?: string }>
    >
  >
> = {
  appearance: [{ label: "Background" }],
  sidebar: [{ label: "Thread folders" }],
  threads: [
    { label: "Code" },
    { label: "Chat" },
    { label: "Work" },
    { label: "Chat & Work" },
    { label: "Threads & files" },
  ],
  instructions: [{ label: "Instructions & replies" }],
  orchestration: [{ label: "Agents" }, { label: "Agents & coordinators" }, { label: "Model jobs" }],
  "remote-access": [{ label: "Remote access" }, { label: "Octant Connect" }, { label: "Sync" }],
  "computer-use": [{ label: "Device tools" }],
  integrations: [
    { label: "Web search" },
    { label: "GitHub", contributedSection: "github" },
    { label: "Linear", contributedSection: "linear" },
  ],
  data: [{ label: "Notebook" }, { label: "To-dos" }],
  experimental: [{ label: "Public entrance" }, { label: "Workflows" }, { label: "WebMCP" }],
  connectors: [{ label: "MCP & Connectors" }, { label: "Skills & Extensions" }],
  "mcp-servers": [{ label: "MCP" }],
  "claude-codex": [{ label: "Plugins" }],
  skills: [{ label: "Agent skills" }],
};

export interface SettingsCommandPage extends Pick<
  SettingsSectionEntry,
  "id" | "label" | "nativeRequired"
> {
  /** The names of the pages this one took in that are still on offer. */
  readonly alsoFoundAs: ReadonlyArray<string>;
}

/**
 * The Settings pages the command palette offers. A switched-off plugin's page
 * name is not offered, so the palette never names a section that is not there.
 * Octant Harness has no page until it is on, so its name leads to its switch.
 */
export function settingsCommandPages(
  isContributedSectionPresent: (contributedSection: string) => boolean,
  harnessListed: boolean,
): ReadonlyArray<SettingsCommandPage> {
  const { harness } = octantSettingsNavigation;
  return Object.values(octantSettingsNavigation)
    .filter((page) => harnessListed || page.id !== harness.id)
    .map((page) => ({
      ...page,
      alsoFoundAs: [
        ...(PAGES_TAKEN_IN[page.id] ?? [])
          .filter(
            (taken) =>
              taken.contributedSection === undefined ||
              isContributedSectionPresent(taken.contributedSection),
          )
          .map((taken) => taken.label),
        ...(page.id === "experimental" && !harnessListed ? [harness.label] : []),
      ],
    }));
}
