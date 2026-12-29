import type { AgentRunSettingsClient } from "@octant/client-runtime/agent-run-settings-client";
import { decodeCodeToolchainInventory, DEFAULT_HOST_RESOURCE_POLICY } from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import type { ComponentProps } from "react";
import { SettingsView } from "../shell/SettingsView";
import { drawn } from "./surfaceScenes";

const noop = () => {};

const LIMITS: AgentRunSettingsClient = {
  current: async () =>
    ({
      creationPosture: "off",
      resourcePolicy: DEFAULT_HOST_RESOURCE_POLICY,
      version: 1,
      updatedAt: "2026-08-17T21:30:00.000Z",
    }) as never,
  update: async () => {
    throw new Error("This scene saves nothing.");
  },
};

const languageServer = (id: string, displayName: string, executablePath?: string) => ({
  id,
  source: "preset",
  displayName,
  languages: ["python"],
  launchClass: "static",
  ...(executablePath === undefined ? {} : { executablePath }),
  args: [],
  available: executablePath !== undefined,
  enabled: true,
});

const debugAdapter = (id: string, displayName: string) => ({
  id,
  adapterId: `10000000-0000-4000-8000-00000000d001/${id}`,
  source: "preset",
  displayName,
  runtimes: ["go"],
  importTypes: ["go"],
  args: [],
  available: false,
  enabled: true,
  declaration: {
    runtimes: ["go"],
    importTypes: ["go"],
    debugPorts: 0,
    launchArguments: { program: "{{program}}" },
  },
});

/** One known language server is on this computer, and one the person added; no debug adapter is. */
const TOOLCHAINS = decodeCodeToolchainInventory({
  bundledTypeScript: { enabled: true, available: true, languages: ["typescript"] },
  languageServers: [
    languageServer("pyright", "Pyright (Python)"),
    languageServer("rust-analyzer", "rust-analyzer (Rust)"),
    languageServer("gopls", "gopls (Go)"),
    languageServer("sourcekit-lsp", "sourcekit-lsp (Swift)", "/usr/bin/sourcekit-lsp"),
    {
      ...languageServer(
        "20000000-0000-4000-8000-000000000001",
        "Lua",
        "/opt/homebrew/bin/lua-language-server",
      ),
      source: "custom",
    },
  ],
  debugAdapters: [
    debugAdapter("python-debugpy", "Python (debugpy)"),
    debugAdapter("node-js-debug", "Node.js (js-debug)"),
    debugAdapter("go-delve", "Go (Delve)"),
    debugAdapter("lldb-dap", "LLDB (lldb-dap)"),
  ],
});

const CODE_SETTINGS = {
  bootstrap: {
    settings: {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      worktrees: { cleanup: {} },
      version: 1,
      updatedAt: "2026-08-17T21:30:00.000Z",
    },
  },
  readCodeToolchains: async () => TOOLCHAINS,
  updateSettings: async () => true,
} as never;

function Settings(props: Partial<ComponentProps<typeof SettingsView>>) {
  return (
    <SettingsView
      nativeBoundsAvailable
      onResetLayout={noop}
      onResetNativeBounds={noop}
      onSearchChange={noop}
      onSettingsChange={noop}
      search=""
      settings={defaultShellSettings()}
      sidebarVibrancySupported
      {...props}
    />
  );
}

/** Types one more command than is saved, as a person does before pressing Save. */
async function limitEdited(): Promise<void> {
  const field = '.setgroup:not([data-loading]) [data-setting-id="resource-maxCommands"] input';
  await drawn(field)();
  const input = document.querySelector<HTMLInputElement>(field);
  if (input === null) throw new Error("Expected the commands field.");
  // React hears a value set through the element's own setter, not through its wrapper.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "6");
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

export const HOST_SETTINGS_RENDERERS = [
  {
    id: "settings-computer-limits",
    render: () => (
      <Settings agentRunSettingsClient={LIMITS} initialDeepLink={{ section: "host" }} />
    ),
    settled: limitEdited,
  },
  {
    id: "settings-code-tools",
    render: () => (
      <Settings checkoutThreadController={CODE_SETTINGS} initialDeepLink={{ section: "editor" }} />
    ),
    settled: drawn('[data-setting-id^="code-toolchains-language-servers"] [role="switch"]'),
  },
];
