import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { ExtensionSnapshot } from "@octant/contracts/extension-rpc";
import {
  BOARD_EXTENSION_ID,
  GITHUB_EXTENSION_ID,
  GITLAB_EXTENSION_ID,
  ZEN_EXTENSION_ID,
} from "@octant/plugin-host/first-party-plugins";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BuiltInIntegrationsSection, BuiltInWorkspacesSection } from "./BuiltInFeatureSwitches";

function switchSnapshot(overrides: Readonly<Record<string, boolean>> = {}): ExtensionSnapshot {
  return {
    sequence: 1 as never,
    snapshotAt: "2026-12-25T12:00:00.000Z" as never,
    packages: [],
    bundledFeatureSwitches: [
      {
        extensionId: GITHUB_EXTENSION_ID as never,
        slug: "github" as never,
        displayName: "GitHub",
        componentId: "github-integration" as never,
        stateVersion: 2 as never,
        desired: overrides[GITHUB_EXTENSION_ID] ?? true,
      },
      {
        extensionId: GITLAB_EXTENSION_ID as never,
        slug: "gitlab" as never,
        displayName: "GitLab",
        componentId: "gitlab-integration" as never,
        stateVersion: 0 as never,
        desired: overrides[GITLAB_EXTENSION_ID] ?? true,
      },
      {
        extensionId: BOARD_EXTENSION_ID as never,
        slug: "board" as never,
        displayName: "Thread board",
        componentId: "board" as never,
        stateVersion: 1 as never,
        desired: overrides[BOARD_EXTENSION_ID] ?? true,
      },
      {
        extensionId: ZEN_EXTENSION_ID as never,
        slug: "zen" as never,
        displayName: "Zen workspace",
        componentId: "zen" as never,
        stateVersion: 0 as never,
        desired: overrides[ZEN_EXTENSION_ID] ?? false,
      },
    ],
    collisions: [],
  };
}

describe("BuiltInFeatureSwitches", () => {
  it("toggles GitHub and GitLab through set-plugin-desired with the exact expectedStateVersion", async () => {
    const execute = vi.fn(async (command: { readonly desired: boolean }) => ({
      kind: "extension-state-updated" as const,
      snapshot: switchSnapshot({ [GITHUB_EXTENSION_ID]: command.desired }),
    }));
    const client = {
      snapshot: vi.fn(async () => switchSnapshot()),
      execute,
    } as unknown as ExtensionClient;

    render(<BuiltInIntegrationsSection client={client} focusedSetting={undefined} />);

    const github = await screen.findByRole("switch", { name: "GitHub" });
    await waitFor(() => expect(github).toBeChecked());
    fireEvent.click(github);

    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith({
        kind: "set-plugin-desired",
        commandVersion: 1,
        extensionId: GITHUB_EXTENSION_ID,
        expectedStateVersion: 2,
        desired: false,
      }),
    );
    await waitFor(() => expect(screen.getByRole("switch", { name: "GitHub" })).not.toBeChecked());
  });

  it("renders Thread board and Zen switches from bundledFeatureSwitches", async () => {
    const client = {
      snapshot: vi.fn(async () => switchSnapshot()),
      execute: vi.fn(),
    } as unknown as ExtensionClient;

    render(<BuiltInWorkspacesSection client={client} focusedSetting={undefined} />);

    await waitFor(() => {
      expect(screen.getByRole("switch", { name: "Thread board" })).toBeChecked();
      expect(screen.getByRole("switch", { name: "Zen workspace" })).not.toBeChecked();
    });
  });
});
