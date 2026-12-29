import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  decodeProviderInstanceId,
  type AcpAgentProviderInstance,
  type ProviderInstance,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import {
  AcpAgentConfigurationForm,
  HttpConfigurationForm,
  ProviderCreateForm,
  type ProviderCreateFormProps,
} from "./ProviderSettingsConfiguration";

function props(overrides: Partial<ProviderCreateFormProps> = {}): ProviderCreateFormProps {
  const callback = vi.fn(async () => true);
  return {
    busy: false,
    credentialManagementAvailable: true,
    onCreate: callback,
    onCreateAnthropicCompatible: callback,
    onCreateAzureFoundry: callback,
    onCreateBflImage: callback,
    onCreateAcpAgent: callback,
    onCreateClaude: callback,
    onCreateGeminiImage: callback,
    onCreateVideo: callback,
    onCreateIdeogramImage: callback,
    onCreateOllama: callback,
    onCreateOpenAiCompatible: callback,
    onCreateOpenAiImage: callback,
    ...overrides,
  };
}

describe("ProviderCreateForm presentation limits", () => {
  it("offers dedicated and custom HTTP image providers without coding agents", async () => {
    const user = userEvent.setup();
    render(
      <ProviderCreateForm
        {...props()}
        allowedProviderTypes={[
          "openai-image",
          "gemini-native-image",
          "bfl-image",
          "ideogram-image",
          "openai-compatible",
        ]}
        initialProviderType="openai-image"
        triggerLabel="Add image provider"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Add image provider" }));
    expect(screen.getByRole("heading", { name: "Custom endpoint or program" })).toBeVisible();
    expect(screen.getByLabelText("Default model")).toBeVisible();

    await user.click(screen.getByLabelText("Provider type"));
    expect(screen.getAllByText("OpenAI Image").length).toBeGreaterThanOrEqual(2);
    expect(await screen.findByRole("option", { name: "Gemini Image" })).toBeVisible();
    expect(await screen.findByRole("option", { name: "Black Forest Labs Image" })).toBeVisible();
    expect(await screen.findByRole("option", { name: "Ideogram Image" })).toBeVisible();
    expect(screen.queryByText("OpenCode")).not.toBeInTheDocument();
    expect(await screen.findByRole("option", { name: "OpenAI-compatible HTTP" })).toBeVisible();
  });

  it("says a browser cannot add an image provider instead of drawing a form to fill in", async () => {
    const user = userEvent.setup();
    render(
      <ProviderCreateForm
        {...props({ credentialManagementAvailable: false })}
        allowedProviderTypes={["openai-image"]}
        initialProviderType="openai-image"
        triggerLabel="Add image provider"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Add image provider" }));
    expect(screen.getByTestId("provider-keys-desktop-only")).toHaveTextContent(
      "Add this provider in the desktop app.",
    );
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByLabelText("API key")).toBeNull();
  });

  it("passes the image configuration and transient credential to the existing create lifecycle", async () => {
    const user = userEvent.setup();
    const onCreateOpenAiImage = vi.fn<ProviderCreateFormProps["onCreateOpenAiImage"]>(
      async (_name, configuration, credential) => {
        expect(configuration.defaultModel).toBe("gpt-image-2");
        expect(configuration.modelAllowlist).toEqual(["gpt-image-2", "gpt-image-1"]);
        expect(credential.value).toBe("secret");
        credential.clear();
        return true;
      },
    );
    render(
      <ProviderCreateForm
        {...props({ onCreateOpenAiImage })}
        allowedProviderTypes={["openai-image"]}
        initialProviderType="openai-image"
        triggerLabel="Add image provider"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Add image provider" }));
    await user.type(screen.getByLabelText("Provider name"), "OpenAI Images");
    const allowlistField = screen.getByLabelText("Models to offer");
    await user.clear(allowlistField);
    await user.type(allowlistField, "gpt-image-2, gpt-image-1");
    const defaultModelField = screen.getByLabelText("Default model");
    await user.clear(defaultModelField);
    await user.type(defaultModelField, "gpt-image-2");
    await user.type(screen.getByLabelText("API key"), "secret");
    await user.click(screen.getByRole("button", { name: "Add OpenAI image provider" }));

    expect(onCreateOpenAiImage).toHaveBeenCalledTimes(1);
  });

  it("keeps image provider drafts when the authorized create operation fails", async () => {
    const user = userEvent.setup();
    const onCreateOpenAiImage = vi.fn<ProviderCreateFormProps["onCreateOpenAiImage"]>(
      async () => false,
    );
    render(
      <ProviderCreateForm
        {...props({ onCreateOpenAiImage })}
        allowedProviderTypes={["openai-image"]}
        initialProviderType="openai-image"
        triggerLabel="Add image provider"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Add image provider" }));
    const name = screen.getByLabelText("Provider name");
    await user.type(name, "Unfinished image provider");
    const allowlistField = screen.getByLabelText("Models to offer");
    await user.clear(allowlistField);
    await user.type(allowlistField, "gpt-image-2");
    const defaultModelField = screen.getByLabelText("Default model");
    await user.clear(defaultModelField);
    await user.type(defaultModelField, "gpt-image-2");
    await user.type(screen.getByLabelText("API key"), "secret");
    await user.click(screen.getByRole("button", { name: "Add OpenAI image provider" }));

    expect(onCreateOpenAiImage).toHaveBeenCalledTimes(1);
    expect(name).toHaveValue("Unfinished image provider");
    expect(screen.getByLabelText("API key")).toHaveValue("secret");
  });

  it("keeps fx creation disabled when host credential storage is unavailable", async () => {
    const user = userEvent.setup();
    const onCreateAcpAgent = vi.fn(async () => true);
    render(
      <ProviderCreateForm
        {...props({ onCreateAcpAgent, credentialManagementAvailable: false })}
        allowedProviderTypes={["fx"]}
        initialProviderType="fx"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Add provider manually" }));

    // fx has no provider-owned posture, so a host without credential storage
    // can never complete the create form, and says why before it is filled in.
    expect(screen.getByRole("button", { name: "Add fx" })).toBeDisabled();
    expect(screen.getByTestId("provider-keys-desktop-only")).toHaveTextContent(
      "fx needs an API key, and this browser cannot store one.",
    );
    expect(onCreateAcpAgent).not.toHaveBeenCalled();
  });
});

describe("AcpAgentConfigurationForm", () => {
  it("submits the api-key posture without offering a provider-owned login", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn(async () => true);
    const instance: AcpAgentProviderInstance = {
      id: decodeProviderInstanceId("80000000-0000-4000-8000-0000000000f1"),
      displayName: "fx local",
      driverKind: "fx",
      configuration: {
        kind: "fx-acp",
        binaryPath: "/Users/example/.local/bin/fx",
        authentication: "api-key",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1 as never,
      createdAt: "2026-07-14T10:00:00.000Z" as never,
      updatedAt: "2026-07-14T10:00:00.000Z" as never,
    };

    render(
      <AcpAgentConfigurationForm
        credentialManagementAvailable
        disabled={false}
        instance={instance}
        onChange={onChange}
      />,
    );

    // fx's configuration carries exactly one authentication literal, so the
    // shared selector would submit a value the server refuses to decode.
    expect(screen.queryByLabelText("fx authentication for fx local")).toBeNull();
    await user.clear(screen.getByLabelText("fx program path for fx local"));
    await user.type(screen.getByLabelText("fx program path for fx local"), "/opt/homebrew/bin/fx");
    await user.type(
      screen.getByLabelText(/Vercel AI Gateway API key.*for fx local/),
      "gateway-key",
    );
    await user.click(screen.getByRole("button", { name: "Save fx settings for fx local" }));

    expect(onChange).toHaveBeenCalledWith(
      instance.id,
      {
        kind: "fx-acp",
        binaryPath: "/opt/homebrew/bin/fx",
        authentication: "api-key",
      },
      expect.anything(),
    );
  });

  function antigravityInstance(
    configuration: Partial<AcpAgentProviderInstance["configuration"]> = {},
  ): AcpAgentProviderInstance {
    return {
      id: decodeProviderInstanceId("80000000-0000-4000-8000-0000000000a9"),
      displayName: "Antigravity",
      driverKind: "antigravity",
      configuration: {
        kind: "antigravity-acp",
        binaryPath: "/opt/homebrew/bin/agy",
        ...configuration,
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1 as never,
      createdAt: "2026-07-14T10:00:00.000Z" as never,
      updatedAt: "2026-07-14T10:00:00.000Z" as never,
    };
  }

  it("opens an Antigravity instance saved without a sign-in on the personal Google sign-in", () => {
    render(
      <AcpAgentConfigurationForm
        credentialManagementAvailable
        disabled={false}
        instance={antigravityInstance()}
        onChange={vi.fn(async () => true)}
      />,
    );
    expect(
      screen.getByLabelText("Google Antigravity authentication for Antigravity"),
    ).toHaveTextContent("Personal Google sign-in");
    expect(screen.queryByLabelText(/Gemini API key/)).toBeNull();
    expect(screen.queryByLabelText(/Google Cloud project/)).toBeNull();
  });

  it("switches Antigravity to a Gemini API key with a write-only key", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn(async () => true);
    const instance = antigravityInstance();
    render(
      <AcpAgentConfigurationForm
        credentialManagementAvailable
        disabled={false}
        instance={instance}
        onChange={onChange}
      />,
    );

    await chooseSelectFieldOption(
      user,
      screen.getByLabelText("Google Antigravity authentication for Antigravity"),
      "Gemini API key",
    );
    await user.type(screen.getByLabelText("Gemini API key for Antigravity"), "gemini-key");
    await user.click(
      screen.getByRole("button", { name: "Save Google Antigravity settings for Antigravity" }),
    );

    expect(onChange).toHaveBeenCalledWith(
      instance.id,
      { kind: "antigravity-acp", binaryPath: "/opt/homebrew/bin/agy", authentication: "api-key" },
      expect.objectContaining({ value: "gemini-key" }),
    );
  });

  it("switches Antigravity to Agent Platform with its Google Cloud project and location", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn(async () => true);
    const instance = antigravityInstance({ authentication: "provider-owned" });
    render(
      <AcpAgentConfigurationForm
        credentialManagementAvailable
        disabled={false}
        instance={instance}
        onChange={onChange}
      />,
    );

    await chooseSelectFieldOption(
      user,
      screen.getByLabelText("Google Antigravity authentication for Antigravity"),
      "Agent Platform (Google Cloud project)",
    );
    expect(screen.queryByLabelText(/Gemini API key/)).toBeNull();
    await user.type(
      screen.getByLabelText("Google Cloud project for Antigravity"),
      "octant-example-1",
    );
    await user.type(screen.getByLabelText("Google Cloud location for Antigravity"), "us-central1");
    await user.click(
      screen.getByRole("button", { name: "Save Google Antigravity settings for Antigravity" }),
    );

    expect(onChange).toHaveBeenCalledWith(
      instance.id,
      {
        kind: "antigravity-acp",
        binaryPath: "/opt/homebrew/bin/agy",
        authentication: "agent-platform",
        googleCloud: { project: "octant-example-1", location: "us-central1" },
      },
      expect.objectContaining({ value: "" }),
    );
  });

  it("does not save Agent Platform without a Google Cloud project, says why, and focuses the project", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn(async () => true);
    render(
      <AcpAgentConfigurationForm
        credentialManagementAvailable
        disabled={false}
        instance={antigravityInstance()}
        onChange={onChange}
      />,
    );

    await chooseSelectFieldOption(
      user,
      screen.getByLabelText("Google Antigravity authentication for Antigravity"),
      "Agent Platform (Google Cloud project)",
    );
    await user.type(screen.getByLabelText("Google Cloud location for Antigravity"), "us-central1");
    await user.click(
      screen.getByRole("button", { name: "Save Google Antigravity settings for Antigravity" }),
    );

    expect(onChange).not.toHaveBeenCalled();
    const project = screen.getByLabelText("Google Cloud project for Antigravity");
    // The refusal is the field's own line, under it and named by it.
    expect(screen.getByRole("alert")).toHaveTextContent("Google Cloud project is required.");
    expect(project).toHaveFocus();
    expect(project).toHaveAttribute("aria-invalid", "true");
    expect(project).toHaveAccessibleDescription("Google Cloud project is required.");

    await user.type(project, "octant-dev");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(project).not.toHaveAttribute("aria-invalid");
  });

  it("does not add Antigravity on Agent Platform without its Google Cloud project, and says why", async () => {
    const user = userEvent.setup();
    const onCreateAcpAgent = vi.fn(async () => true);
    render(
      <ProviderCreateForm
        {...props({ onCreateAcpAgent })}
        allowedProviderTypes={["antigravity"]}
        initialProviderType="antigravity"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Add provider manually" }));
    await chooseSelectFieldOption(
      user,
      screen.getByLabelText("Google Antigravity authentication"),
      "Agent Platform (Google Cloud project)",
    );
    await user.type(screen.getByLabelText("Provider name"), "Antigravity");
    const binary = screen.getByLabelText(/program$/);
    await user.clear(binary);
    await user.type(binary, "/opt/homebrew/bin/agy");
    await user.type(screen.getByLabelText("Google Cloud location"), "us-central1");
    await user.click(screen.getByRole("button", { name: /^Add Google Antigravity/ }));

    expect(onCreateAcpAgent).not.toHaveBeenCalled();
    expect(screen.getByText("Google Cloud project is required.")).toBeVisible();
    expect(screen.getByLabelText("Google Cloud project")).toHaveFocus();
  });

  it("renders the binary path inside a setting row", () => {
    const instance: AcpAgentProviderInstance = {
      id: decodeProviderInstanceId("80000000-0000-4000-8000-0000000000d1"),
      displayName: "Devin local",
      driverKind: "devin",
      configuration: {
        kind: "devin-acp",
        binaryPath: "/Users/example/.local/bin/devin",
        authentication: "subscription",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1 as never,
      createdAt: "2026-07-14T10:00:00.000Z" as never,
      updatedAt: "2026-07-14T10:00:00.000Z" as never,
    };
    const onChange = vi.fn(async () => true);

    render(
      <AcpAgentConfigurationForm
        credentialManagementAvailable
        disabled={false}
        instance={instance}
        onChange={onChange}
      />,
    );

    const row = document.querySelector(
      `[data-setting-id="provider-${String(instance.id)}-binary-path"]`,
    );
    expect(row).not.toBeNull();
    if (row === null) throw new Error("expected the Devin binary-path setting row");
    expect(row).toContainElement(screen.getByLabelText("devin program path for Devin local"));
    // Devin's profile lists one posture, so there is nothing to choose.
    expect(screen.queryByLabelText("Devin authentication for Devin local")).toBeNull();
  });
});

describe("HttpConfigurationForm sign-in offer", () => {
  function httpInstance(
    baseUrl: string,
  ): Extract<ProviderInstance, { driverKind: "openai-compatible" }> {
    return {
      id: decodeProviderInstanceId("80000000-0000-4000-8000-0000000000a1"),
      displayName: "Direct endpoint",
      driverKind: "openai-compatible",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl,
        authentication: "bearer",
        protocol: "responses",
        manualModelIds: [],
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1 as never,
      createdAt: "2026-07-14T10:00:00.000Z" as never,
      updatedAt: "2026-07-14T10:00:00.000Z" as never,
    };
  }

  function renderAt(baseUrl: string) {
    const onProviderOAuth = vi.fn(async () => ({
      kind: "signed-out" as const,
      termsRequired: false,
    }));
    render(
      <HttpConfigurationForm
        credential={{ status: "missing", beginMutation: () => 1, finishMutation: () => undefined }}
        credentialManagementAvailable
        disabled={false}
        instance={httpInstance(baseUrl)}
        onChange={vi.fn(async () => true)}
        onClearCredential={vi.fn(async () => true)}
        onProviderOAuth={onProviderOAuth}
      />,
    );
    return onProviderOAuth;
  }

  it.each([
    ["https://api.openai.com/v1", "chatgpt-plan"],
    ["https://api.openai.com/", "chatgpt-plan"],
    ["https://openrouter.ai/api/v1", "openrouter"],
  ])("offers the sign-in whose endpoint shares the origin of %s", async (baseUrl, descriptorId) => {
    const onProviderOAuth = renderAt(baseUrl);
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(onProviderOAuth).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "status", descriptorId }),
    );
    expect(onProviderOAuth).not.toHaveBeenCalledWith(
      expect.objectContaining({
        descriptorId: descriptorId === "chatgpt-plan" ? "openrouter" : "chatgpt-plan",
      }),
    );
  });

  it("saves a sign-in endpoint's other settings without changing its fixed URL or sign-in", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn(async () => true);
    const bound = httpInstance("https://api.openai.com/v1");
    render(
      <HttpConfigurationForm
        credential={{ status: "missing", beginMutation: () => 1, finishMutation: () => undefined }}
        credentialManagementAvailable
        disabled={false}
        instance={{
          ...bound,
          configuration: {
            kind: "openai-compatible-http",
            baseUrl: bound.configuration.baseUrl,
            authentication: "bearer",
            protocol: "responses",
            manualModelIds: [],
            oauthDescriptorId: "chatgpt-plan" as never,
          },
        }}
        onChange={onChange}
        onClearCredential={vi.fn(async () => true)}
      />,
    );

    expect(screen.queryByLabelText("API base URL for Direct endpoint")).toBeNull();
    expect(screen.queryByRole("button", { name: /Clear stored API key/ })).toBeNull();
    await user.type(screen.getByLabelText("Manual model IDs for Direct endpoint"), "gpt-5");
    await user.click(
      screen.getByRole("button", { name: "Save HTTP settings for Direct endpoint" }),
    );
    expect(onChange).toHaveBeenCalledWith(
      bound.id,
      expect.objectContaining({
        baseUrl: "https://api.openai.com/v1",
        authentication: "bearer",
        manualModelIds: ["gpt-5"],
        oauthDescriptorId: "chatgpt-plan",
      }),
      expect.objectContaining({ value: "" }),
    );
  });

  it("offers no sign-in for an endpoint no sign-in names", () => {
    const onProviderOAuth = renderAt("https://gateway.example/v1");
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(onProviderOAuth).not.toHaveBeenCalled();
  });
});
