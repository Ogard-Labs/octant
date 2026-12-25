import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import type { ShellSettings } from "@octant/contracts/shell";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { NavigatorAssistantSettingsView } from "./NavigatorAssistantSettingsView";

const now = "2026-08-15T08:00:00.000Z";
const providerA = "10000000-0000-4000-8000-000000000001";

describe("NavigatorAssistantSettingsView", () => {
  it("uses the same open preference-section grammar as Appearance", () => {
    render(<NavigatorAssistantSettingsView onSettingsChange={vi.fn()} settings={{}} />);

    expect(
      screen.getByRole("heading", { name: "Navigator" }).closest(".settings-card-section"),
    ).toHaveClass("settings-card-section--open");
  });

  it("persists the default model through one shell settings patch", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    render(
      <NavigatorAssistantSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot()}
        settings={{}}
      />,
    );

    expect(
      screen.getByText("Navigator never picks one for you, so it stays off until you do."),
    ).toBeVisible();

    expect(screen.queryByRole("option", { name: /Model A/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Navigator default model" }));
    await user.click(screen.getByRole("option", { name: "Model A" }));

    expect(onSettingsChange).toHaveBeenCalledWith({
      navigatorAssistant: {
        defaultProvider: { providerInstanceId: providerA as never, modelId: "model-a" as never },
      },
    });
  });

  it("hides the unimplemented vision reviewer control and its misleading status copy while preserving any stored field", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const configured = {
      defaultProvider: { providerInstanceId: providerA as never, modelId: "model-a" as never },
      visionReviewer: { providerInstanceId: providerA as never, modelId: "model-a" as never },
    } as const;
    render(
      <NavigatorAssistantSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot()}
        settings={configured}
      />,
    );

    expect(screen.queryByText("Vision reviewer")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Navigator vision reviewer" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Images are described by the vision reviewer", { exact: false }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Images are refused when the default model cannot read them", {
        exact: false,
      }),
    ).not.toBeInTheDocument();

    // Clearing the default model keeps any persisted visionReviewer untouched for compatibility.
    await user.click(screen.getByRole("button", { name: "Clear default model" }));
    expect(onSettingsChange).toHaveBeenCalledWith({
      navigatorAssistant: { visionReviewer: configured.visionReviewer },
    });
  });

  it("states honestly that no providers are available instead of rendering an empty picker", () => {
    const onOpenProviders = vi.fn();
    render(
      <NavigatorAssistantSettingsView
        onOpenProviders={onOpenProviders}
        onSettingsChange={vi.fn()}
        settings={{}}
      />,
    );

    // The one way on stands where the choice would be.
    expect(
      screen.queryByRole("button", { name: "Navigator default model" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Set up a provider" }));
    expect(onOpenProviders).toHaveBeenCalledOnce();
    expect(
      screen.queryByText("No image reviewer is set.", { exact: false }),
    ).not.toBeInTheDocument();
  });
});

function providerSnapshot(
  model: { readonly imageInput?: "supported" | "unsupported" } = {},
): ProviderRegistrySnapshot {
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
    ],
    observedStates: [
      {
        instanceId: providerA as never,
        readiness: "ready" as const,
        processState: "running" as const,
        models: [
          {
            id: "model-a" as never,
            displayName: "Model A",
            reasoning: "supported" as const,
            inputModalities: ["text"] as const,
            ...(model.imageInput === undefined ? {} : { imageInput: model.imageInput }),
            options: [],
            source: "discovered" as const,
            verification: "verified" as const,
          },
        ],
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
      },
    ],
  };
}
