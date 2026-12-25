import type { ComponentProps } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  decodeProviderInstance,
  type OutsideProviderDriverListing,
  type ProviderInstance,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { chooseSelectFieldOption } from "../../test/chooseSelectFieldOption.test-support";
import {
  OutsideDriverConfigurationForm,
  OutsideImageDriverConfigurationForm,
  OutsideVideoDriverConfigurationForm,
} from "./OutsideDriverConfigurationForm";

const driver = {
  extensionId: "00000000-0000-4000-8000-000000000911",
  packageId: "00000000-0000-4000-8000-000000000912",
  componentId: "provider-driver",
  version: "1.2.0",
  digest: `sha256:${"a".repeat(64)}`,
};

function outside() {
  const instance: ProviderInstance = decodeProviderInstance({
    id: "80000000-0000-4000-8000-000000000011",
    displayName: "Team models",
    driverKind: "outside-harness-endpoint",
    configuration: {
      kind: "outside-harness-endpoint",
      driver,
      baseUrl: "https://models.example.test/v1/",
      key: { header: "authorization", scheme: "Bearer" },
      modelIds: ["model-a", "model-b"],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 3,
    createdAt: "2026-10-28T10:00:00.000Z",
    updatedAt: "2026-10-28T10:00:00.000Z",
  });
  if (instance.driverKind !== "outside-harness-endpoint") throw new Error("fixture");
  return instance;
}

type ChangeHandler = ComponentProps<typeof OutsideDriverConfigurationForm>["onChange"];

function changeHandler(result: boolean) {
  return vi.fn<ChangeHandler>(async () => result);
}

function setup(onChange = changeHandler(true)) {
  render(
    <OutsideDriverConfigurationForm
      credentialManagementAvailable
      disabled={false}
      instance={outside()}
      onChange={onChange}
    />,
  );
  return onChange;
}

describe("OutsideDriverConfigurationForm", () => {
  it("opens prefilled with the saved address, key placement, and models", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("button", { name: "Edit connection for Team models" }));

    expect(screen.getByLabelText("Address for Team models")).toHaveValue(
      "https://models.example.test/v1/",
    );
    expect(screen.getByLabelText("Model IDs for Team models")).toHaveValue("model-a, model-b");
    expect(screen.getByLabelText("API key for Team models")).toHaveValue("");
    expect(screen.getByText("Leave empty to keep the saved key.")).toBeVisible();
  });

  it("saves new models on the same address without asking for the key again", async () => {
    const user = userEvent.setup();
    const onChange = setup();
    await user.click(screen.getByRole("button", { name: "Edit connection for Team models" }));
    await user.clear(screen.getByLabelText("Model IDs for Team models"));
    await user.type(screen.getByLabelText("Model IDs for Team models"), "model-c model-d");
    await user.click(screen.getByRole("button", { name: "Save connection for Team models" }));

    expect(onChange).toHaveBeenCalledTimes(1);
    const [instanceId, configuration, credential] = onChange.mock.calls[0] ?? [];
    expect(instanceId).toBe("80000000-0000-4000-8000-000000000011");
    expect(configuration).toMatchObject({
      driver,
      baseUrl: "https://models.example.test/v1/",
      key: { header: "authorization", scheme: "Bearer" },
      modelIds: ["model-c", "model-d"],
    });
    expect(credential?.value).toBe("");
  });

  it("asks for the key again when the address changes and sends it with the change", async () => {
    const user = userEvent.setup();
    const onChange = setup();
    await user.click(screen.getByRole("button", { name: "Edit connection for Team models" }));
    await user.clear(screen.getByLabelText("Address for Team models"));
    await user.type(
      screen.getByLabelText("Address for Team models"),
      "https://other.example.test/v1",
    );

    expect(screen.getByText(/saved key is forgotten/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save connection for Team models" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText(/Enter the key again/)).toBeVisible();

    await user.type(screen.getByLabelText("API key for Team models"), "sk-new");
    await user.click(screen.getByRole("button", { name: "Save connection for Team models" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const [, configuration, credential] = onChange.mock.calls[0] ?? [];
    expect(configuration?.baseUrl).toBe("https://other.example.test/v1");
    expect(credential?.value).toBe("sk-new");
  });

  it("stays open when the host refuses the change, and closes when it accepts", async () => {
    const user = userEvent.setup();
    const onChange = changeHandler(false);
    setup(onChange);
    await user.click(screen.getByRole("button", { name: "Edit connection for Team models" }));
    // Save waits for a change, so a press always has something to send.
    expect(screen.getByRole("button", { name: "Save connection for Team models" })).toBeDisabled();
    const modelIds = screen.getByLabelText("Model IDs for Team models");
    await user.type(modelIds, ", another-model");
    await user.click(screen.getByRole("button", { name: "Save connection for Team models" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Address for Team models")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Edit connection for Team models" })).toBeVisible();
  });

  it("discards unsaved edits on Cancel and syncs refreshed configuration while closed", async () => {
    const user = userEvent.setup();
    const initial = outside();
    const onChange = changeHandler(true);
    const { rerender } = render(
      <OutsideDriverConfigurationForm
        credentialManagementAvailable
        disabled={false}
        instance={initial}
        onChange={onChange}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit connection for Team models" }));
    await user.clear(screen.getByLabelText("Address for Team models"));
    await user.type(
      screen.getByLabelText("Address for Team models"),
      "https://discarded.example.test/v1",
    );
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    const refreshed = {
      ...initial,
      version: 4 as typeof initial.version,
      configuration: {
        ...initial.configuration,
        baseUrl: "https://updated.example.test/v1",
      },
    };
    rerender(
      <OutsideDriverConfigurationForm
        credentialManagementAvailable
        disabled={false}
        instance={refreshed}
        onChange={onChange}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Edit connection for Team models" }));
    expect(screen.getByLabelText("Address for Team models")).toHaveValue(
      "https://updated.example.test/v1",
    );
  });

  it("edits an outside image profile's models, default model, and address", async () => {
    const user = userEvent.setup();
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000012",
      displayName: "Studio image",
      driverKind: "outside-image",
      configuration: {
        kind: "outside-image",
        driver,
        baseUrl: "https://images.example.test/v1",
        key: { header: "authorization", scheme: "Bearer" },
        modelAllowlist: ["studio-fast"],
        defaultModel: "studio-fast",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 2,
      createdAt: "2026-10-28T10:00:00.000Z",
      updatedAt: "2026-10-28T10:00:00.000Z",
    });
    if (instance.driverKind !== "outside-image") throw new Error("fixture");
    const listing = {
      driver,
      displayName: "Studio image",
      imageGeneration: {
        models: [
          { modelId: "studio-fast", usdMicrosPerImage: 20_000 },
          { modelId: "studio-pro", usdMicrosPerImage: 80_000 },
        ],
      },
    } as unknown as OutsideProviderDriverListing;
    const onChange = vi.fn<ComponentProps<typeof OutsideImageDriverConfigurationForm>["onChange"]>(
      async () => true,
    );

    render(
      <OutsideImageDriverConfigurationForm
        credentialManagementAvailable
        disabled={false}
        instance={instance}
        listing={listing}
        onChange={onChange}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit connection for Studio image" }));
    await user.click(screen.getByRole("checkbox", { name: /studio-pro/ }));
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Default model for Studio image" }),
      "studio-pro",
    );
    await user.click(screen.getByRole("button", { name: "Save connection for Studio image" }));

    expect(onChange).toHaveBeenCalledTimes(1);
    const [, configuration] = onChange.mock.calls[0] ?? [];
    expect(configuration).toMatchObject({
      kind: "outside-image",
      baseUrl: "https://images.example.test/v1",
      modelAllowlist: ["studio-fast", "studio-pro"],
      defaultModel: "studio-pro",
    });
  });

  it("edits an outside video profile's address and asks for the key again", async () => {
    const user = userEvent.setup();
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000013",
      displayName: "Studio video",
      driverKind: "outside-video",
      configuration: {
        kind: "outside-video",
        driver,
        baseUrl: "https://video.example.test/v1",
        key: { header: "authorization", scheme: "Bearer" },
        modelAllowlist: ["clip-v1"],
        defaultModel: "clip-v1",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 2,
      createdAt: "2026-10-28T10:00:00.000Z",
      updatedAt: "2026-10-28T10:00:00.000Z",
    });
    if (instance.driverKind !== "outside-video") throw new Error("fixture");
    const onChange = vi.fn<ComponentProps<typeof OutsideVideoDriverConfigurationForm>["onChange"]>(
      async () => true,
    );

    render(
      <OutsideVideoDriverConfigurationForm
        credentialManagementAvailable
        disabled={false}
        instance={instance}
        onChange={onChange}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit connection for Studio video" }));
    await user.clear(screen.getByLabelText("Address for Studio video"));
    await user.type(
      screen.getByLabelText("Address for Studio video"),
      "https://video-v2.example.test/v1",
    );
    await user.type(screen.getByLabelText("API key for Studio video"), "sk-video");
    await user.click(screen.getByRole("button", { name: "Save connection for Studio video" }));

    expect(onChange).toHaveBeenCalledTimes(1);
    const [, configuration, credential] = onChange.mock.calls[0] ?? [];
    expect(configuration).toMatchObject({
      kind: "outside-video",
      baseUrl: "https://video-v2.example.test/v1",
      modelAllowlist: ["clip-v1"],
      defaultModel: "clip-v1",
    });
    expect(credential?.value).toBe("sk-video");
  });
});
