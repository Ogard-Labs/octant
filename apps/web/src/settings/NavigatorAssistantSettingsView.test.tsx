import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import type { ShellSettings } from "@octant/contracts/shell";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

  it("lets someone choose an avatar before setting up a provider", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    render(
      <NavigatorAssistantSettingsView
        focusedSetting="navigator-avatar"
        onSettingsChange={onSettingsChange}
        settings={{}}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Navigator avatar, Robot" });
    expect(trigger).toHaveFocus();
    await user.click(trigger);
    const grid = within(await screen.findByRole("listbox", { name: "Navigator avatar" }));
    expect(grid.getAllByRole("option")).toHaveLength(41);
    expect(grid.getByRole("option", { selected: true })).toHaveAccessibleName("Robot");
    await user.click(grid.getByRole("option", { name: "Scout" }));
    expect(onSettingsChange).toHaveBeenCalledExactlyOnceWith({
      navigatorAssistant: { avatar: "scout" },
    });
    await user.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("finds the last avatar by typing and reopens on the saved choice", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const { rerender } = render(
      <NavigatorAssistantSettingsView onSettingsChange={onSettingsChange} settings={{}} />,
    );

    await user.click(screen.getByRole("button", { name: "Navigator avatar, Robot" }));
    const robot = await screen.findByRole("option", { name: "Robot" });
    await waitFor(() => expect(robot).toHaveFocus());
    await user.keyboard("sprout");
    const sprout = screen.getByRole("option", { name: "Sprout" });
    expect(sprout).toHaveFocus();
    expect(onSettingsChange).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(onSettingsChange).toHaveBeenCalledExactlyOnceWith({
      navigatorAssistant: { avatar: "sprout" },
    });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(sprout).not.toBeInTheDocument());

    rerender(
      <NavigatorAssistantSettingsView
        onSettingsChange={onSettingsChange}
        settings={{ avatar: "sprout" }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Navigator avatar, Sprout" }));
    const selected = await screen.findByRole("option", { name: "Sprout", selected: true });
    await waitFor(() => expect(selected).toHaveFocus());
    await user.keyboard("{Home}{End}");
    expect(selected).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(onSettingsChange).toHaveBeenCalledOnce();
  });

  it("previews a color across the grid and lets the shape and color change independently", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const view = (settings: ShellSettings["navigatorAssistant"]) => (
      <NavigatorAssistantSettingsView onSettingsChange={onSettingsChange} settings={settings} />
    );
    const { rerender } = render(view({ avatar: "iris" }));
    await user.click(screen.getByRole("button", { name: "Navigator avatar, Iris" }));
    const colors = within(await screen.findByRole("radiogroup", { name: "Avatar color" }));
    expect(colors.getAllByRole("radio")).toHaveLength(9);
    expect(colors.getByRole("radio", { name: "Automatic" })).toBeChecked();
    await user.click(colors.getByRole("radio", { name: "Teal" }));
    const teal = { avatar: "iris", avatarColor: "teal" } as const;
    expect(onSettingsChange).toHaveBeenLastCalledWith({ navigatorAssistant: teal });
    rerender(view(teal));
    expect(colors.getByRole("radio", { name: "Teal" })).toBeChecked();
    const grid = screen.getByRole("listbox", { name: "Navigator avatar" });
    expect(grid.querySelectorAll('[data-avatar-color="teal"]')).toHaveLength(41);
    await user.click(within(grid).getByRole("option", { name: "Robot" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({
      navigatorAssistant: { avatar: null, avatarColor: "teal" },
    });
    rerender(view({ avatar: null, avatarColor: "teal" }));
    await user.click(colors.getByRole("radio", { name: "Teal" }));
    await user.keyboard("{Home}");
    expect(onSettingsChange).toHaveBeenLastCalledWith({
      navigatorAssistant: { avatar: null, avatarColor: null },
    });
  });

  it("starts on the saved avatar and leaves both model choices alone on reset", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const model = { providerInstanceId: providerA as never, modelId: "model-a" as never };
    render(
      <NavigatorAssistantSettingsView
        onSettingsChange={onSettingsChange}
        settings={{ avatar: "iris", defaultProvider: model, visionReviewer: model }}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Navigator avatar, Iris" });
    trigger.focus();
    await user.keyboard("{Enter}");
    const iris = await screen.findByRole("option", { name: "Iris", selected: true });
    await waitFor(() => expect(iris).toHaveFocus());
    // Model a six-column grid in the test DOM, which has no layout.
    screen.getAllByRole("option").forEach((option, index) => {
      Object.defineProperty(option, "offsetLeft", { value: (index % 6) * 72 });
    });
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { name: "Puck" })).toHaveFocus();
    await user.keyboard("{ArrowUp}{ArrowLeft}");
    expect(screen.getByRole("option", { name: "Scout" })).toHaveFocus();
    expect(onSettingsChange).not.toHaveBeenCalled();
    await user.keyboard("{Home}{Enter}");
    expect(onSettingsChange).toHaveBeenCalledExactlyOnceWith({
      navigatorAssistant: { avatar: null, defaultProvider: model, visionReviewer: model },
    });
  });

  it("persists the default model through one shell settings patch", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    render(
      <NavigatorAssistantSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot()}
        settings={{ avatar: "pixel" }}
      />,
    );

    expect(
      screen.getByText("The model Navigator answers with; Navigator is off until you choose one."),
    ).toBeVisible();

    expect(screen.queryByRole("option", { name: /Model A/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Navigator default model" }));
    await user.click(screen.getByRole("option", { name: "Model A" }));

    expect(onSettingsChange).toHaveBeenCalledWith({
      navigatorAssistant: {
        avatar: "pixel",
        defaultProvider: { providerInstanceId: providerA as never, modelId: "model-a" as never },
      },
    });
  });

  it("hides the unimplemented vision reviewer control and its misleading status copy while preserving any stored field", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const configured = {
      avatar: "echo",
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
      navigatorAssistant: { avatar: "echo", visionReviewer: configured.visionReviewer },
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
