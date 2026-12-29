import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { FolderlessSettings } from "@octant/contracts/folderless-threads";
import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import {
  FolderlessSettingsView,
  type UpdateFolderlessSettingsCommand,
} from "./FolderlessSettingsView";

const now = "2026-07-20T08:00:00.000Z";
const providerA = "10000000-0000-4000-8000-000000000001";
const providerB = "10000000-0000-4000-8000-000000000002";

describe("FolderlessSettingsView", () => {
  it("edits new-thread defaults through one authoritative settings command", async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn<(command: UpdateFolderlessSettingsCommand) => Promise<boolean>>(
      async () => true,
    );
    render(
      <FolderlessSettingsView
        onUpdate={onUpdate}
        providerSnapshot={providerSnapshot()}
        settings={settings()}
      />,
    );

    expect(screen.getByRole("form", { name: "Text conversations" })).toHaveAttribute("novalidate");
    // Every default is a setting row in the open Settings grammar, with the
    // research default as a switch rather than a checkbox.
    expect(screen.getByRole("form", { name: "Text conversations" })).toHaveClass("setgroup");
    // It is one part of the Threads page's fold, so it draws no section of its own.
    expect(screen.getByText("Text conversations")).toHaveClass("setgroup-head");
    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Enable research by default" })).toBeVisible();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    // Settings keep what you change; only the instructions wait for their own
    // Save, as every instructions field does, and it rests until they change.
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Search used for research" })).toHaveTextContent(
      "Automatic",
    );

    expect(screen.queryByRole("option", { name: /Model B Plus/ })).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Default provider and model for text conversations" }),
    );
    await user.type(screen.getByRole("searchbox"), "Model B Plus");
    await user.click(screen.getByRole("option", { name: "Model B Plus" }));
    await user.click(screen.getByLabelText("Enable research by default"));
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Search used for research" }),
      "Octant web search",
    );
    await user.clear(screen.getByLabelText("Instructions for text conversations"));
    await user.type(
      screen.getByLabelText("Instructions for text conversations"),
      "Be calm and precise.",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(onUpdate).toHaveBeenLastCalledWith({
      kind: THREAD_COMMAND.text.updateSettings,
      expectedVersion: 4 as never,
      defaultProviderInstanceId: providerB as never,
      defaultModelId: "model-b-plus" as never,
      defaultResearchEnabled: true,
      defaultResearchRouting: "searxng",
      defaultPersonalityInstructions: "Be calm and precise.",
      providerFallback: {
        providerInstanceId: providerA as never,
        modelId: "model-a" as never,
      },
    });
  }, 15_000);

  it("sends Continue after restart only when the person changes it", async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn<(command: UpdateFolderlessSettingsCommand) => Promise<boolean>>(
      async () => true,
    );
    render(
      <FolderlessSettingsView
        onUpdate={onUpdate}
        providerSnapshot={providerSnapshot()}
        settings={settings()}
      />,
    );

    expect(
      screen.getByRole("switch", { name: "Continue text conversations after restart" }),
    ).toBeChecked();
    await user.click(screen.getByLabelText("Enable research by default"));
    expect(onUpdate).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ restartContinuation: expect.anything() }),
    );
    await user.click(
      screen.getByRole("switch", { name: "Continue text conversations after restart" }),
    );
    expect(onUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: THREAD_COMMAND.text.updateSettings,
        restartContinuation: false,
      }),
    );
  });

  it("carries the stored SearXNG address unchanged, since web search on Settings › Integrations now edits it", async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn<(command: UpdateFolderlessSettingsCommand) => boolean>(() => true);
    render(
      <FolderlessSettingsView
        onUpdate={onUpdate}
        providerSnapshot={providerSnapshot()}
        settings={{ ...settings(), searxngBaseUrl: "https://search.example/" }}
      />,
    );

    expect(screen.queryByLabelText("SearXNG base URL")).not.toBeInTheDocument();
    await user.click(screen.getByLabelText("Enable research by default"));
    expect(onUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ searxngBaseUrl: "https://search.example/" }),
    );
  });
});

function settings(): FolderlessSettings {
  return {
    defaultProviderInstanceId: providerA as never,
    defaultModelId: "model-a" as never,
    defaultResearchEnabled: false,
    defaultResearchRouting: "automatic",
    defaultPersonalityInstructions: "Be calm, direct, and useful.",
    providerFallback: {
      providerInstanceId: providerA as never,
      modelId: "model-a" as never,
    },
    version: 4 as never,
    updatedAt: now as never,
  };
}

function providerSnapshot(): ProviderRegistrySnapshot {
  const capability = "supported" as const;
  return {
    defaults: { permissionPersistence: "current-session", version: 1 as never },
    instances: [
      {
        id: providerA as never,
        displayName: "Provider A",
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1 as never,
        createdAt: now as never,
        updatedAt: now as never,
        driverKind: "opencode",
        configuration: { kind: "opencode-cli", binaryPath: "/usr/local/bin/opencode" },
      },
      {
        id: providerB as never,
        displayName: "Provider B",
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1 as never,
        createdAt: now as never,
        updatedAt: now as never,
        driverKind: "opencode",
        configuration: { kind: "opencode-cli", binaryPath: "/usr/local/bin/opencode" },
      },
    ],
    observedStates: [
      observation(providerA, [model("model-a", "Model A")], capability),
      observation(
        providerB,
        [model("model-b", "Model B"), model("model-b-plus", "Model B Plus")],
        capability,
      ),
    ],
  };
}

function observation(
  instanceId: string,
  models: ReadonlyArray<ReturnType<typeof model>>,
  capability: "supported",
) {
  return {
    instanceId: instanceId as never,
    readiness: "ready" as const,
    processState: "running" as const,
    models,
    capabilities: {
      streaming: capability,
      resume: capability,
      interruption: capability,
      approvals: capability,
      userQuestions: capability,
      reasoning: capability,
      usage: capability,
      toolActivity: capability,
      fileChanges: "unsupported" as const,
      diffs: "unsupported" as const,
      taskProgress: capability,
      nativeChildAgents: "unsupported" as const,
      harnessAutoReview: "unsupported" as const,
      nativeAttachments: capability,
      nativeWebResearch: capability,
      appManagedTools: capability,
      citations: capability,
    },
    observedAt: now as never,
  };
}

function model(id: string, displayName: string) {
  return {
    id: id as never,
    displayName,
    reasoning: "supported" as const,
    inputModalities: ["text"] as const,
    options: [],
    source: "discovered" as const,
    verification: "verified" as const,
  };
}
