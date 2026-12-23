import {
  decodeProviderInstance,
  type ProviderInstanceId,
  type ShellSettings,
} from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { observedProvider } from "../App.test-fixtures";
import { ExperimentalProviderSettings } from "./ExperimentalProviderSettings";
import { settingId } from "./registry";

const base = {
  enabled: true,
  environmentPolicy: "inherit-host",
  version: 1,
  createdAt: "2026-12-09T10:00:00.000Z",
  updatedAt: "2026-12-09T10:00:00.000Z",
};
const claude = decodeProviderInstance({
  ...base,
  id: "80000000-0000-4000-8000-000000000901",
  displayName: "Claude personal",
  driverKind: "claude",
  configuration: {
    kind: "claude-agent-sdk",
    binaryPath: "/usr/local/bin/claude",
    authentication: "subscription",
  },
});
const codex = decodeProviderInstance({
  ...base,
  id: "80000000-0000-4000-8000-000000000902",
  displayName: "Codex work",
  driverKind: "codex",
  configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" },
});

function show(
  settings: Partial<ShellSettings> = {},
  support: "supported" | "unavailable" = "supported",
) {
  const onSettingsChange = vi.fn();
  const setClaudeCodeMode = vi.fn(async () => true);
  const state = observedProvider(codex.id, []);
  const providerController = {
    instances: [claude, codex],
    observedByInstance: new Map([
      [
        codex.id,
        { ...state, capabilities: { ...state.capabilities, backgroundCompaction: support } },
      ],
    ]),
    busy: false,
    probingIds: new Set<ProviderInstanceId>(),
    updatingIds: new Set<ProviderInstanceId>(),
    status: "ready" as const,
    setClaudeCodeMode,
  };
  render(
    <ExperimentalProviderSettings
      focusedSetting={settingId("codex-background-compaction")}
      onOpenProviders={vi.fn()}
      providerController={providerController}
      onSettingsChange={onSettingsChange}
      settings={{ ...defaultShellSettings(), ...settings }}
    />,
  );
  return { onSettingsChange, setClaudeCodeMode };
}

const codexSwitch = () =>
  screen.getByRole("switch", { name: "Codex background compaction for Codex work" });

describe("Experimental provider switches", () => {
  it("offers Providers & Models instead of a switch until there is a configured account", async () => {
    const onOpenProviders = vi.fn();
    render(
      <ExperimentalProviderSettings
        focusedSetting={undefined}
        onOpenProviders={onOpenProviders}
        providerController={undefined}
        onSettingsChange={vi.fn()}
        settings={defaultShellSettings()}
      />,
    );
    expect(screen.queryByRole("switch")).toBeNull();
    for (const [name, reason] of [
      ["Claude Code Mode setting", "Add a Claude Code account in Providers & Models."],
      ["Codex background compaction setting", "Add a Codex account in Providers & Models."],
    ] as const) {
      const row = screen.getByRole("group", { name });
      expect(within(row).getByText(reason)).toBeVisible();
      await userEvent.click(within(row).getByRole("button", { name: "Open Providers & Models" }));
    }
    expect(onOpenProviders).toHaveBeenCalledTimes(2);
  });

  it("keeps both switches off, and says why, while the accounts are out of reach", () => {
    render(
      <ExperimentalProviderSettings
        focusedSetting={undefined}
        onOpenProviders={vi.fn()}
        providerController={{
          instances: [],
          observedByInstance: new Map(),
          busy: false,
          probingIds: new Set(),
          updatingIds: new Set(),
          status: "disconnected",
          setClaudeCodeMode: vi.fn(async () => true),
        }}
        onSettingsChange={vi.fn()}
        settings={defaultShellSettings()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Open Providers & Models" })).toBeNull();
    for (const name of ["Claude Code Mode", "Codex background compaction"]) {
      const control = screen.getByRole("switch", { name });
      expect(control).not.toBeChecked();
      expect(control).toHaveAttribute("aria-disabled", "true");
    }
    expect(
      screen.getAllByText("Reconnect to this computer to manage provider accounts."),
    ).toHaveLength(2);
  });

  it("requires the Code Mode warning and confirmation before changing just the Claude account", async () => {
    const { onSettingsChange, setClaudeCodeMode } = show();
    const user = userEvent.setup();
    const control = screen.getByRole("switch", {
      name: "Enable Claude Code Mode for Claude personal",
    });
    expect(control).not.toBeChecked();
    expect(control).toHaveAccessibleDescription(/outside the command sandbox/);
    await user.click(control);
    expect(await screen.findByRole("dialog")).toHaveTextContent(/outside the command sandbox/);
    expect(setClaudeCodeMode).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Enable Claude Code Mode" }));
    expect(setClaudeCodeMode).toHaveBeenCalledWith(claude.id, true);
    expect(onSettingsChange).not.toHaveBeenCalled();
  });

  it("only changes the Codex account override and leaves other rules and accounts intact", async () => {
    const accountCompaction = {
      [codex.id]: { autoCompactIdleMinutes: 60 },
      [claude.id]: { claudeScheduleCompaction: true },
    };
    const { onSettingsChange } = show({ accountCompaction });
    expect(codexSwitch()).toHaveFocus();
    expect(codexSwitch()).not.toBeChecked();
    await userEvent.click(codexSwitch());
    expect(onSettingsChange).toHaveBeenCalledWith({
      accountCompaction: {
        ...accountCompaction,
        [codex.id]: { autoCompactIdleMinutes: 60, backgroundCompaction: true },
      },
    });
  });

  it("follows the host default until overridden", async () => {
    const { onSettingsChange } = show({ backgroundCompaction: true });
    expect(codexSwitch()).toBeChecked();
    await userEvent.click(codexSwitch());
    expect(onSettingsChange).toHaveBeenCalledWith({
      accountCompaction: { [codex.id]: { backgroundCompaction: false } },
    });
  });

  it("lets a saved Off go back to the host default without leaving an empty record", async () => {
    const { onSettingsChange } = show({
      backgroundCompaction: true,
      accountCompaction: { [codex.id]: { backgroundCompaction: false } },
    });
    expect(codexSwitch()).not.toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Use default for Codex work" }));
    expect(onSettingsChange).toHaveBeenCalledWith({ accountCompaction: {} });
  });

  it("disables enabling when the Codex install cannot prepare summaries", () => {
    show({}, "unavailable");
    expect(codexSwitch()).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText(/Requires Codex 0.177.4/)).toBeVisible();
  });
});
