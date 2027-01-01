import type { ImageGenerationSettings } from "@octant/contracts";
import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import type { ShellSettings } from "@octant/contracts/shell";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ProviderController } from "../providers/useProviderController";
import { ImageGenerationSettingsView } from "./ImageGenerationSettingsView";
import { settingId } from "./registry";

const now = "2026-09-05T10:00:00.000Z";
const compatibleId = "00000000-0000-4000-8000-00000000c001";
const imageId = "00000000-0000-4000-8000-00000000c003";

function providerController(snapshot?: ProviderRegistrySnapshot): ProviderController {
  return {
    status: "ready",
    snapshot,
    instances: snapshot?.instances ?? [],
    observedByInstance: new Map(
      (snapshot?.observedStates ?? []).map((state) => [state.instanceId, state]),
    ),
    defaults: { permissionPersistence: "current-session", version: 0 as never },
    busy: false,
    probingIds: new Set(),
    updatingIds: new Set(),
    credentialManagementAvailable: false,
    retry: vi.fn(async () => true),
  } as unknown as ProviderController;
}

function providerSnapshot(options: { readonly enabled?: boolean } = {}): ProviderRegistrySnapshot {
  return {
    defaults: { permissionPersistence: "current-session", version: 1 as never },
    instances: [
      {
        id: compatibleId as never,
        displayName: "Recraft",
        enabled: options.enabled ?? true,
        environmentPolicy: "inherit-host",
        version: 1 as never,
        createdAt: now as never,
        updatedAt: now as never,
        driverKind: "openai-compatible",
        configuration: {
          kind: "openai-compatible-http",
          baseUrl: "https://api.recraft.ai/v1",
          authentication: "bearer",
          protocol: "auto",
          manualModelIds: [],
        },
      },
      {
        id: imageId as never,
        displayName: "OpenAI Image",
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1 as never,
        createdAt: now as never,
        updatedAt: now as never,
        driverKind: "openai-image",
        configuration: {
          kind: "openai-image-http",
          modelAllowlist: ["gpt-image-2" as never],
          defaultModel: "gpt-image-2" as never,
        },
      },
    ],
    observedStates: [],
  };
}

describe("ImageGenerationSettingsView", () => {
  it("shows the provider controller's message instead of silently resetting the form", () => {
    render(
      <ImageGenerationSettingsView
        onSettingsChange={vi.fn()}
        providerController={{ ...providerController(), message: "Provider could not be created." }}
        settings={{ customSources: [] }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Provider could not be created.");
  });

  it("explains how to add a provider when no image endpoint is configured", async () => {
    const onOpenModelEndpoints = vi.fn();
    render(
      <ImageGenerationSettingsView
        onOpenModelEndpoints={onOpenModelEndpoints}
        onSettingsChange={vi.fn()}
        providerController={providerController()}
        settings={{ customSources: [] }}
      />,
    );
    expect(
      screen.getByText("Add the service under Octant Harness › Endpoints first."),
    ).toBeVisible();
    // The way to add the first one is the whole of the empty list.
    expect(screen.queryByText(/No image provider/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add image provider" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add image source" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open Octant Harness" }));
    expect(onOpenModelEndpoints).toHaveBeenCalledOnce();
  });

  it("keeps the image source guidance when a provider is available", () => {
    render(
      <ImageGenerationSettingsView
        onSettingsChange={vi.fn()}
        providerSnapshot={providerSnapshot()}
        settings={{ customSources: [] }}
      />,
    );
    expect(
      screen.getByText(
        "Make images with another service, such as Recraft, with your own API key for it.",
      ),
    ).toBeVisible();
    expect(screen.getByText("None added yet.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Add image source" })).toBeVisible();
  });

  it("does not count a configured image profile as needing setup", () => {
    const snapshot = providerSnapshot();
    render(
      <ImageGenerationSettingsView
        onSettingsChange={vi.fn()}
        providerController={providerController(snapshot)}
        providerSnapshot={snapshot}
        settings={{ customSources: [] }}
      />,
    );

    // The image profile has no runtime observation to grade (probing one is
    // refused); the summary's one setup-needed row is the custom endpoint.
    expect(screen.getByRole("status", { name: "Provider readiness summary" })).toHaveTextContent(
      "1 needs setup",
    );
  });

  it("shows no readiness summary when every enabled row is an image profile", () => {
    const full = providerSnapshot();
    const snapshot = {
      ...full,
      instances: full.instances.filter((instance) => instance.driverKind === "openai-image"),
    };
    render(
      <ImageGenerationSettingsView
        onSettingsChange={vi.fn()}
        providerController={providerController(snapshot)}
        providerSnapshot={snapshot}
        settings={{ customSources: [] }}
      />,
    );

    expect(
      screen.queryByRole("status", { name: "Provider readiness summary" }),
    ).not.toBeInTheDocument();
  });

  it("lists the OpenAI image profile and offers it first when adding an image provider", async () => {
    const user = userEvent.setup();
    const snapshot = providerSnapshot();
    render(
      <ImageGenerationSettingsView
        onSettingsChange={vi.fn()}
        providerController={providerController(snapshot)}
        providerSnapshot={snapshot}
        settings={{ customSources: [] }}
      />,
    );

    expect(screen.getByRole("article", { name: "OpenAI Image" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Add image provider" }));
    expect(screen.getByRole("form", { name: "Add OpenAI image provider" })).toBeVisible();
  });

  it("does not claim a custom HTTP provider is required when a dedicated image provider is ready", () => {
    const snapshot = providerSnapshot();
    render(
      <ImageGenerationSettingsView
        onSettingsChange={vi.fn()}
        providerSnapshot={{
          ...snapshot,
          instances: snapshot.instances.filter(
            (instance) => instance.driverKind === "openai-image",
          ),
        }}
        settings={{ customSources: [] }}
      />,
    );

    expect(screen.queryByText(/No image provider is on/)).not.toBeInTheDocument();
    expect(
      screen.getByText("Add the service under Octant Harness › Endpoints first."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add image source" })).not.toBeInTheDocument();
  });

  it("adds a custom image source through one shell settings patch", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    render(
      <ImageGenerationSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot()}
        settings={{ customSources: [] }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Add image source" }));
    const form = screen.getByRole("form", { name: "Add image source" });
    // The note on what a saved profile chooses is in the dialog's sentence.
    expect(within(form).getByText(/Choose the service you added/)).toBeVisible();

    await user.click(within(form).getByRole("button", { name: "Add image source" }));
    expect(within(form).getByRole("alert").textContent).toBe("Enter a label.");
    // Said under the label field, which is marked invalid until it changes.
    const labelField = within(form).getByRole("textbox", { name: "Image source label" });
    expect(labelField).toHaveAttribute("aria-invalid", "true");
    expect(labelField).toHaveAccessibleDescription("Enter a label.");
    expect(onSettingsChange).not.toHaveBeenCalled();

    await user.type(within(form).getByRole("textbox", { name: "Image source label" }), "Recraft");
    await user.type(within(form).getByRole("textbox", { name: "Image source model" }), "recraftv3");
    await user.click(within(form).getByRole("button", { name: "Add image source" }));

    expect(onSettingsChange).toHaveBeenCalledWith({
      imageGeneration: {
        customSources: [
          { providerInstanceId: compatibleId, modelId: "recraftv3", label: "Recraft" },
        ],
      },
    });
  });

  it("rejects a duplicate provider and model pair before calling onSettingsChange", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const settings: ImageGenerationSettings = {
      customSources: [
        {
          providerInstanceId: compatibleId as never,
          modelId: "recraftv3" as never,
          label: "Recraft",
        },
      ],
    };
    render(
      <ImageGenerationSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot()}
        settings={settings}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Add image source" }));
    const form = screen.getByRole("form", { name: "Add image source" });
    await user.type(within(form).getByRole("textbox", { name: "Image source label" }), "Again");
    await user.type(within(form).getByRole("textbox", { name: "Image source model" }), "recraftv3");
    await user.click(within(form).getByRole("button", { name: "Add image source" }));

    expect(within(form).getByRole("alert").textContent).toBe(
      "This provider and model is already a custom image source.",
    );
    expect(onSettingsChange).not.toHaveBeenCalled();
  });

  it("removes a custom image source", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const settings: ImageGenerationSettings = {
      customSources: [
        {
          providerInstanceId: compatibleId as never,
          modelId: "recraftv3" as never,
          label: "Recraft",
        },
      ],
    };
    render(
      <ImageGenerationSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot()}
        settings={settings}
      />,
    );
    expect(screen.getByText("Runs Recraft with recraftv3.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Remove Recraft" }));
    expect(onSettingsChange).toHaveBeenCalledWith({ imageGeneration: { customSources: [] } });
  });

  it("lands a link to the custom sources on Add image source", () => {
    render(
      <ImageGenerationSettingsView
        focusedSetting={settingId("custom-image-sources")}
        onSettingsChange={vi.fn()}
        providerSnapshot={providerSnapshot()}
        settings={{ customSources: [] }}
      />,
    );
    expect(screen.getByRole("button", { name: "Add image source" })).toHaveFocus();
  });

  it("lands the link on the list when there is nothing to add from", () => {
    const settings: ImageGenerationSettings = {
      customSources: [
        {
          providerInstanceId: "00000000-0000-4000-8000-00000000cfff" as never,
          modelId: "recraftv3" as never,
          label: "Stale",
        },
      ],
    };
    render(
      <ImageGenerationSettingsView
        focusedSetting={settingId("custom-image-sources")}
        onSettingsChange={vi.fn()}
        settings={settings}
      />,
    );
    expect(screen.getByRole("button", { name: "Remove Stale" })).toHaveFocus();
  });

  it("leaves the focus where it is when a source can be added later", () => {
    const settings: ImageGenerationSettings = {
      customSources: [
        {
          providerInstanceId: "00000000-0000-4000-8000-00000000cfff" as never,
          modelId: "recraftv3" as never,
          label: "Stale",
        },
      ],
    };
    const view = render(
      <ImageGenerationSettingsView
        focusedSetting={settingId("custom-image-sources")}
        onSettingsChange={vi.fn()}
        settings={settings}
      />,
    );
    expect(screen.getByRole("button", { name: "Remove Stale" })).toHaveFocus();
    // An endpoint arrives while the person is still on the page.
    view.rerender(
      <ImageGenerationSettingsView
        focusedSetting={settingId("custom-image-sources")}
        onSettingsChange={vi.fn()}
        providerSnapshot={providerSnapshot()}
        settings={settings}
      />,
    );
    expect(screen.getByRole("button", { name: "Add image source" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove Stale" })).toHaveFocus();
  });

  it("shows an unavailable status for a source whose provider is gone", () => {
    const settings: ImageGenerationSettings = {
      customSources: [
        {
          providerInstanceId: "00000000-0000-4000-8000-00000000cfff" as never,
          modelId: "recraftv3" as never,
          label: "Stale",
        },
      ],
    };
    render(<ImageGenerationSettingsView onSettingsChange={vi.fn()} settings={settings} />);
    expect(screen.getByText("Unavailable: The chosen provider no longer exists.")).toBeVisible();
  });
});
