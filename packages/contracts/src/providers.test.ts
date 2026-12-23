import { MAX_PROVIDER_TOOLS } from "./providers";
import { MAX_THREAD_PUBLISHED_SNAPSHOT_BYTES } from "./threadToolSteps";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  decodeThreadNativeSetupRequest,
  decodeThreadProviderMentionsResult,
} from "./threadNativeSetup";
import {
  ProviderCapabilitySupport,
  ProviderDriverKind,
  decodeProviderDefaults,
  decodeProviderFailure,
  decodeProviderInstance,
  decodeProviderInstanceCreated,
  decodeProviderInstanceBinaryChanged,
  decodeProviderInstanceConfigurationChanged,
  decodeProviderInstanceDriverQuarantined,
  decodeProviderInstanceDriverRebound,
  decodeOllamaHistoryRecorded,
  decodeProviderModel,
  decodeProviderModelOptionValues,
  decodeProviderObservedState,
  decodeProviderProbeResult,
  decodeProviderRuntimeEvent,
  decodeProviderToolAnswer,
  decodeProviderTurnInput,
} from "./providers";
import {
  decodeProviderRegistryCommand,
  decodeProviderRegistryCommandResult,
} from "./providerCommands";
import * as providerContracts from "./providers";

const ids = {
  instance: "00000000-0000-4000-8000-000000000901",
  session: "00000000-0000-4000-8000-000000000902",
  correlation: "00000000-0000-4000-8000-000000000903",
} as const;

const occurredAt = "2026-07-14T10:00:00.000Z";

describe("provider registry contracts", () => {
  it.each([
    "codex",
    "claude",
    "opencode",
    "kilo",
    "pi",
    "oh-my-pi",
    "devin",
    "mistral-vibe",
    "ollama",
    "kimi-code",
    "grok",
    "goose",
    "glm",
    "gemini",
    "copilot",
    "cline",
    "qwen",
    "openai-compatible",
    "anthropic-compatible",
    "azure-foundry",
    "openai-image",
    "gemini-native-image",
    "bfl-image",
    "ideogram-image",
  ] as const)("decodes the %s driver kind", (driverKind) => {
    expect(Schema.decodeUnknownSync(ProviderDriverKind)(driverKind)).toBe(driverKind);
  });

  it("decodes an OpenCode instance without accepting provider secrets", () => {
    const instance = decodeProviderInstance({
      id: ids.instance,
      displayName: "OpenCode local",
      driverKind: "opencode",
      configuration: { kind: "opencode-cli", binaryPath: "/opt/homebrew/bin/opencode" },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    });
    expect(instance.driverKind).toBe("opencode");
    expect(JSON.stringify(instance)).not.toMatch(/password|token|apiKey/i);
    expect(() => decodeProviderInstance({ ...instance, serverUrl: "http://remote" })).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, token: "secret" },
      }),
    ).toThrow();
  });

  it("decodes only non-secret OpenAI-compatible configuration", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000401",
      displayName: "Private gateway",
      driverKind: "openai-compatible",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: "https://gateway.example/v1/",
        authentication: "bearer",
        protocol: "auto",
        manualModelIds: ["model-a"],
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-15T10:00:00.000Z",
      updatedAt: "2026-07-15T10:00:00.000Z",
    });

    expect(instance.driverKind).toBe("openai-compatible");
    expect(JSON.stringify(instance)).not.toMatch(/api.?key|credential|token/i);
    expect(() => decodeProviderInstance({ ...instance, apiKey: "secret" })).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, token: "secret" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, endpoint: "https://unsafe.example" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, manualModelIds: ["model-a", "model-a"] },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        driverKind: "opencode",
      }),
    ).toThrow();
    expect(decodeProviderInstanceConfigurationChanged({ instance })).toEqual({ instance });
    expect(() => decodeProviderInstanceBinaryChanged({ instance })).toThrow();

    const openCode = decodeProviderInstance({
      id: ids.instance,
      displayName: "OpenCode local",
      driverKind: "opencode",
      configuration: { kind: "opencode-cli", binaryPath: "/opt/homebrew/bin/opencode" },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    });
    expect(() => decodeProviderInstanceConfigurationChanged({ instance: openCode })).toThrow();
  });

  it("decodes only non-secret Anthropic-compatible configuration", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000411",
      displayName: "Anthropic direct",
      driverKind: "anthropic-compatible",
      configuration: {
        kind: "anthropic-compatible-http",
        baseUrl: "https://api.anthropic.example/v1/",
        authentication: "bearer",
        protocol: "auto",
        protocolVersion: "2023-06-01",
        manualModelIds: ["claude-fixture"],
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-19T10:00:00.000Z",
      updatedAt: "2026-07-19T10:00:00.000Z",
    });

    expect(instance.driverKind).toBe("anthropic-compatible");
    expect(JSON.stringify(instance)).not.toMatch(/credential|token|secret/i);
    expect(() => decodeProviderInstance({ ...instance, apiKey: "secret" })).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, token: "secret" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, headers: { "x-custom": "value" } },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, manualModelIds: ["m", "m"] },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        driverKind: "opencode",
      }),
    ).toThrow();
    expect(decodeProviderInstanceConfigurationChanged({ instance })).toEqual({ instance });
    expect(() => decodeProviderInstanceBinaryChanged({ instance })).toThrow();

    const apiKeyInstance = decodeProviderInstance({
      ...instance,
      id: "80000000-0000-4000-8000-000000000412",
      configuration: { ...instance.configuration, authentication: "api-key" },
    });
    if (apiKeyInstance.configuration.kind !== "anthropic-compatible-http") {
      throw new Error("expected anthropic-compatible configuration");
    }
    expect(apiKeyInstance.configuration.authentication).toBe("api-key");
    expect(() =>
      decodeProviderInstance({
        ...apiKeyInstance,
        configuration: { ...apiKeyInstance.configuration, authentication: "oauth" as never },
      }),
    ).toThrow();
  });

  it("decodes only non-secret Azure AI Foundry configuration", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000421",
      displayName: "Azure Foundry Work",
      driverKind: "azure-foundry",
      configuration: {
        kind: "azure-foundry-openai-http",
        baseUrl: "https://foundry.example.openai.azure.com/openai/v1/",
        authentication: "api-key",
        protocol: "auto",
        manualModelIds: ["deployment-fixture"],
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-19T10:00:00.000Z",
      updatedAt: "2026-07-19T10:00:00.000Z",
    });

    expect(instance.driverKind).toBe("azure-foundry");
    expect(JSON.stringify(instance)).not.toMatch(/credential|token|secret/i);
    expect(() => decodeProviderInstance({ ...instance, apiKey: "secret" })).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, token: "secret" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, headers: { "x-custom": "value" } },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, manualModelIds: ["m", "m"] },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, authentication: "bearer" as never },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        driverKind: "opencode",
      }),
    ).toThrow();
    expect(decodeProviderInstanceConfigurationChanged({ instance })).toEqual({ instance });
    expect(() => decodeProviderInstanceBinaryChanged({ instance })).toThrow();
  });

  it("decodes an Azure AI Foundry directory sign-in only with the organization's own tenant and client ids", () => {
    const base = {
      id: "80000000-0000-4000-8000-000000000422",
      displayName: "Azure Foundry Entra",
      driverKind: "azure-foundry",
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-10-26T10:00:00.000Z",
      updatedAt: "2026-10-26T10:00:00.000Z",
    } as const;
    const configuration = {
      kind: "azure-foundry-openai-http",
      baseUrl: "https://foundry.example.openai.azure.com/openai/v1/",
      authentication: "directory-oauth",
      protocol: "auto",
      manualModelIds: ["deployment-fixture"],
      directory: {
        tenantId: "6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
        clientId: "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d",
      },
    } as const;

    const instance = decodeProviderInstance({ ...base, configuration });
    expect(instance.configuration).toEqual(configuration);
    expect(JSON.stringify(instance)).not.toMatch(/credential|token|secret/i);
    expect(
      decodeProviderRegistryCommand({
        kind: "create-azure-foundry-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Azure Foundry Entra",
        configuration,
      }),
    ).toMatchObject({ configuration });

    const refused = (candidate: Record<string, unknown>) =>
      expect(() => decodeProviderInstance({ ...base, configuration: candidate })).toThrow();
    // A directory sign-in names its tenant and client; without them the
    // broker would have to guess an authority.
    const { directory: _directory, ...withoutDirectory } = configuration;
    refused(withoutDirectory);
    // Multi-tenant aliases and domain names would let any tenant's account
    // answer; only one tenant's GUID binds the sign-in.
    for (const tenantId of [
      "common",
      "organizations",
      "consumers",
      "contoso.onmicrosoft.com",
      "6F1C2D3E-4A5B-4C6D-8E7F-9A0B1C2D3E4F",
    ]) {
      refused({ ...configuration, directory: { ...configuration.directory, tenantId } });
    }
    refused({ ...configuration, directory: { ...configuration.directory, clientId: "octant" } });
    // Configuration holds no secret: a client secret is not a field.
    refused({
      ...configuration,
      directory: { ...configuration.directory, clientSecret: "secret" },
    });
    // An API-key instance carries no directory binding.
    refused({ ...configuration, authentication: "api-key" });
  });

  it("binds an Amazon Bedrock instance to one commercial region, one portal, account, and role, and no address or secret", () => {
    const base = {
      id: "80000000-0000-4000-8000-000000000431",
      displayName: "Contoso Bedrock",
      driverKind: "amazon-bedrock",
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-10-27T10:00:00.000Z",
      updatedAt: "2026-10-27T10:00:00.000Z",
    } as const;
    const configuration = {
      kind: "amazon-bedrock-converse-http",
      region: "us-west-2",
      authentication: "cloud-iam",
      cloudIam: {
        startUrl: "https://contoso.awsapps.com/start",
        ssoRegion: "us-east-1",
        accountId: "123456789012",
        roleName: "BedrockInvoke",
      },
      manualModelIds: ["anthropic.claude-sonnet-4-20250514-v1:0"],
    } as const;
    expect(decodeProviderInstance({ ...base, configuration })).toMatchObject({ configuration });
    expect(
      decodeProviderInstance({
        ...base,
        configuration: {
          ...configuration,
          cloudIam: {
            ...configuration.cloudIam,
            startUrl: "https://ssoins-0123456789abcdef.portal.eu-west-1.app.aws",
          },
        },
      }),
    ).toBeDefined();

    const refused = (candidate: Record<string, unknown>) =>
      expect(() => decodeProviderInstance({ ...base, configuration: candidate })).toThrow();
    // Other partitions sign under other hosts and keys.
    for (const region of ["us-gov-west-1", "cn-north-1", "us-iso-east-1", "eusc-de-east-1"]) {
      refused({ ...configuration, region });
      refused({ ...configuration, cloudIam: { ...configuration.cloudIam, ssoRegion: region } });
    }
    // The portal is the cloud's own host, never a look-alike.
    for (const startUrl of [
      "https://contoso.awsapps.com.evil.example/start",
      "http://contoso.awsapps.com/start",
      "https://contoso.awsapps.com/start/../evil",
      "https://contoso.example/start",
    ]) {
      refused({ ...configuration, cloudIam: { ...configuration.cloudIam, startUrl } });
    }
    refused({ ...configuration, cloudIam: { ...configuration.cloudIam, accountId: "12345" } });
    // The region picks the host; configuration names no address, key, or secret.
    refused({ ...configuration, baseUrl: "https://bedrock-runtime.us-west-2.amazonaws.com" });
    refused({
      ...configuration,
      cloudIam: { ...configuration.cloudIam, secretAccessKey: "secret" },
    });
    refused({ ...configuration, authentication: "api-key" });
    refused({ ...configuration, manualModelIds: [] });
    // A spawning runtime cannot name a cloud sign-in at all.
    expect(() =>
      decodeProviderInstance({
        ...base,
        driverKind: "codex",
        configuration: {
          kind: "codex-cli",
          binaryPath: "/usr/bin/codex",
          authentication: "cloud-iam",
        },
      }),
    ).toThrow();
  });

  it("keeps a signing scope to the service's own host in its own region", () => {
    const scope = {
      partition: "aws",
      region: "us-west-2",
      service: "bedrock",
      host: "bedrock-runtime.us-west-2.amazonaws.com",
      pathPrefix: "/model/",
      method: "POST",
    } as const;
    const is = Schema.is(providerContracts.CloudIamSigningScope);
    expect(is(scope)).toBe(true);
    expect(is({ ...scope, host: "bedrock-runtime.us-east-1.amazonaws.com" })).toBe(false);
    expect(is({ ...scope, host: "sts.amazonaws.com" })).toBe(false);
    expect(is({ ...scope, service: "sts" })).toBe(false);
    expect(is({ ...scope, method: "GET" })).toBe(false);
    expect(is({ ...scope, pathPrefix: "/" })).toBe(false);
  });

  it("records an Azure AI Foundry device-code sign-in only as an organization sign-in's explicit opt-in", () => {
    const base = {
      id: "80000000-0000-4000-8000-000000000423",
      displayName: "Azure Foundry headless",
      driverKind: "azure-foundry",
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-10-26T10:00:00.000Z",
      updatedAt: "2026-10-26T10:00:00.000Z",
    } as const;
    const configuration = {
      kind: "azure-foundry-openai-http",
      baseUrl: "https://foundry.example.openai.azure.com/openai/v1/",
      authentication: "directory-oauth",
      protocol: "auto",
      manualModelIds: ["deployment-fixture"],
      directory: {
        tenantId: "6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
        clientId: "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d",
      },
      deviceCodeSignIn: true,
    } as const;

    expect(decodeProviderInstance({ ...base, configuration }).configuration).toEqual(configuration);
    // Off is the absence of the opt-in; one spelling only.
    expect(() =>
      decodeProviderInstance({
        ...base,
        configuration: { ...configuration, deviceCodeSignIn: false },
      }),
    ).toThrow();
    // An API-key endpoint has no organization sign-in to begin with a code.
    const { directory: _directory, ...withoutDirectory } = configuration;
    expect(() =>
      decodeProviderInstance({
        ...base,
        configuration: { ...withoutDirectory, authentication: "api-key" },
      }),
    ).toThrow();
  });

  it("decodes a gateway's organization sign-in only with its own issuer, client, and one resource scope", () => {
    const base = {
      displayName: "Gateway",
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-10-26T10:00:00.000Z",
      updatedAt: "2026-10-26T10:00:00.000Z",
    } as const;
    const directory = {
      issuer: "https://login.example.test/oauth2/gateway",
      clientId: "0oa1octantDesktop",
      scope: "gateway.models",
    } as const;
    const openAi = {
      kind: "openai-compatible-http",
      baseUrl: "https://llm.example.test/v1/",
      authentication: "directory-oauth",
      protocol: "auto",
      manualModelIds: [],
      directory,
    } as const;
    const anthropic = {
      kind: "anthropic-compatible-http",
      baseUrl: "https://llm.example.test/anthropic/v1/",
      authentication: "directory-oauth",
      protocol: "auto",
      protocolVersion: "2023-06-01",
      manualModelIds: [],
      directory,
    } as const;
    const instances = [
      {
        ...base,
        id: "80000000-0000-4000-8000-000000000423",
        driverKind: "openai-compatible",
        configuration: openAi,
      },
      {
        ...base,
        id: "80000000-0000-4000-8000-000000000424",
        driverKind: "anthropic-compatible",
        configuration: anthropic,
      },
    ] as const;

    for (const instance of instances) {
      const decoded = decodeProviderInstance(instance);
      expect(decoded.configuration).toEqual(instance.configuration);
      expect(JSON.stringify(decoded)).not.toMatch(/secret|token/i);
      const refused = (configuration: Record<string, unknown>) =>
        expect(() => decodeProviderInstance({ ...instance, configuration })).toThrow();
      const { directory: _directory, ...withoutDirectory } = instance.configuration;
      refused(withoutDirectory);
      // The issuer is where the person types their password, so it must be
      // an https address the identity token's issuer can equal exactly.
      for (const issuer of [
        "http://login.example.test",
        "https://person:secret@login.example.test",
        "https://login.example.test/?tenant=a",
        "https://login.example.test/#a",
        "login.example.test",
      ]) {
        refused({ ...instance.configuration, directory: { ...directory, issuer } });
      }
      // One resource scope, never an identity scope or a list.
      for (const scope of ["openid", "offline_access", "a b", ""]) {
        refused({ ...instance.configuration, directory: { ...directory, scope } });
      }
      refused({ ...instance.configuration, directory: { ...directory, clientId: "a/b" } });
      // Configuration holds no secret.
      refused({
        ...instance.configuration,
        directory: { ...directory, clientSecret: "secret" },
      });
      // A bearer or keyless instance names no directory, and a directory
      // instance is not also a catalog subscription sign-in.
      refused({ ...instance.configuration, authentication: "bearer" });
      refused({ ...instance.configuration, oauthDescriptorId: "openrouter" });
      // Device-code sign-in is Azure AI Foundry's opt-in alone.
      refused({ ...instance.configuration, deviceCodeSignIn: true });
    }
  });

  it("records which issuer a gateway probe checked, beside a tenant probe's binding", () => {
    const observed = {
      instanceId: ids.instance,
      readiness: "incompatible",
      processState: "stopped",
      models: [],
      capabilities: {
        streaming: "unavailable",
        resume: "unsupported",
        interruption: "unsupported",
        approvals: "unsupported",
        userQuestions: "unsupported",
        reasoning: "unavailable",
        usage: "unavailable",
        toolActivity: "unsupported",
        fileChanges: "unsupported",
        diffs: "unsupported",
        taskProgress: "unsupported",
        nativeChildAgents: "unsupported",
        harnessAutoReview: "unsupported",
        nativeAttachments: "unsupported",
        nativeWebResearch: "unsupported",
        appManagedTools: "unsupported",
        citations: "unsupported",
      },
      observedAt: "2026-10-26T10:00:00.000Z",
    } as const;
    const issuerBinding = {
      issuer: "https://login.example.test/oauth2/gateway",
      clientId: "0oa1octantDesktop",
      endpointOrigin: "https://llm.example.test",
    };
    expect(
      decodeProviderObservedState({ ...observed, directoryBinding: issuerBinding }),
    ).toMatchObject({ directoryBinding: issuerBinding });
    expect(() =>
      decodeProviderObservedState({
        ...observed,
        directoryBinding: { ...issuerBinding, tenantId: "6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f" },
      }),
    ).toThrow();
  });

  it("decodes an OpenAI image profile without a base URL or secret", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000431",
      displayName: "GPT Image",
      driverKind: "openai-image",
      configuration: {
        kind: "openai-image-http",
        modelAllowlist: ["gpt-image-2", "gpt-image-1"],
        defaultModel: "gpt-image-2",
        quality: "high",
        size: "1024x1024",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-08-28T10:00:00.000Z",
      updatedAt: "2026-08-28T10:00:00.000Z",
    });

    expect(instance.driverKind).toBe("openai-image");
    expect(JSON.stringify(instance)).not.toMatch(/api.?key|credential|token|baseUrl/i);
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, baseUrl: "https://api.openai.com" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, defaultModel: "gpt-image-1-mini" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: {
          ...instance.configuration,
          modelAllowlist: ["gpt-image-2", "gpt-image-2"],
        },
      }),
    ).toThrow();
    expect(decodeProviderInstanceConfigurationChanged({ instance })).toEqual({ instance });
    expect(() => decodeProviderInstanceBinaryChanged({ instance })).toThrow();
  });

  it("decodes a Gemini image profile without a base URL or secret", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000432",
      displayName: "Gemini Image",
      driverKind: "gemini-native-image",
      configuration: {
        kind: "gemini-native-image-http",
        modelAllowlist: ["gemini-3.1-flash-image", "gemini-2.5-flash-image"],
        defaultModel: "gemini-3.1-flash-image",
        aspectRatio: "16:9",
        resolution: "2K",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-08-28T10:00:00.000Z",
      updatedAt: "2026-08-28T10:00:00.000Z",
    });

    expect(instance.driverKind).toBe("gemini-native-image");
    expect(JSON.stringify(instance)).not.toMatch(/api.?key|credential|token|baseUrl/i);
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: {
          ...instance.configuration,
          baseUrl: "https://generativelanguage.googleapis.com",
        },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, defaultModel: "gemini-3-pro-image" },
      }),
    ).toThrow();
    expect(decodeProviderInstanceConfigurationChanged({ instance })).toEqual({ instance });
  });

  it("decodes a BFL image profile without a secret, and with or without a base URL", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000433",
      displayName: "FLUX",
      driverKind: "bfl-image",
      configuration: {
        kind: "bfl-image-http",
        modelAllowlist: ["flux-pro-1.1", "flux-dev"],
        defaultModel: "flux-pro-1.1",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-08-28T10:00:00.000Z",
      updatedAt: "2026-08-28T10:00:00.000Z",
    });

    expect(instance.driverKind).toBe("bfl-image");
    expect(JSON.stringify(instance)).not.toMatch(/api.?key|credential|token|baseUrl/i);
    expect(
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, baseUrl: "https://proxy.example.test/" },
      }).configuration,
    ).toMatchObject({ baseUrl: "https://proxy.example.test/" });
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, baseUrl: "" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, defaultModel: "flux-kontext-pro" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, modelAllowlist: ["flux-dev", "flux-dev"] },
      }),
    ).toThrow();
    expect(decodeProviderInstanceConfigurationChanged({ instance })).toEqual({ instance });
    expect(() => decodeProviderInstanceBinaryChanged({ instance })).toThrow();
  });

  it("decodes an Ideogram image profile without a secret, and with or without a base URL", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000434",
      displayName: "Ideogram",
      driverKind: "ideogram-image",
      configuration: {
        kind: "ideogram-image-http",
        modelAllowlist: ["ideogram-v3", "ideogram-v4"],
        defaultModel: "ideogram-v3",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-08-28T10:00:00.000Z",
      updatedAt: "2026-08-28T10:00:00.000Z",
    });

    expect(instance.driverKind).toBe("ideogram-image");
    expect(JSON.stringify(instance)).not.toMatch(/api.?key|credential|token|baseUrl/i);
    expect(
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, baseUrl: "https://proxy.example.test/" },
      }).configuration,
    ).toMatchObject({ baseUrl: "https://proxy.example.test/" });
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, baseUrl: "" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: { ...instance.configuration, defaultModel: "ideogram-v2" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...instance,
        configuration: {
          ...instance.configuration,
          modelAllowlist: ["ideogram-v4", "ideogram-v4"],
        },
      }),
    ).toThrow();
    expect(decodeProviderInstanceConfigurationChanged({ instance })).toEqual({ instance });
    expect(() => decodeProviderInstanceBinaryChanged({ instance })).toThrow();
  });

  it("decodes a strict non-secret Codex instance and creation command", () => {
    const codex = {
      id: ids.instance,
      displayName: "Codex local",
      driverKind: "codex",
      configuration: { kind: "codex-cli", binaryPath: "/opt/homebrew/bin/codex" },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(codex)).toEqual(codex);
    expect(
      decodeProviderRegistryCommand({
        kind: "create-codex-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Codex local",
        binaryPath: "/opt/homebrew/bin/codex",
        enabled: false,
      }),
    ).toMatchObject({ kind: "create-codex-provider", enabled: false });

    expect(() =>
      decodeProviderInstance({
        ...codex,
        driverKind: "opencode",
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...codex,
        configuration: { kind: "opencode-cli", binaryPath: "/opt/homebrew/bin/opencode" },
      }),
    ).toThrow();

    for (const excessField of ["account", "token", "experimentalApi"] as const) {
      expect(() => decodeProviderInstance({ ...codex, [excessField]: "must-not-cross" })).toThrow();
    }
    expect(
      decodeProviderInstance({
        ...codex,
        configuration: {
          ...codex.configuration,
          codexHome: "/Users/example/.codex-accounts/11111111-1111-4111-8111-111111111111",
          accent: "teal",
        },
      }).configuration,
    ).toMatchObject({
      kind: "codex-cli",
      codexHome: "/Users/example/.codex-accounts/11111111-1111-4111-8111-111111111111",
      accent: "teal",
    });
    expect(() =>
      decodeProviderInstance({
        ...codex,
        configuration: { ...codex.configuration, codexHome: "/Users/example/.codex/auth.json" },
      }),
    ).toThrow();
    expect(
      decodeProviderRegistryCommand({
        kind: "change-codex-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: {
          kind: "codex-cli",
          binaryPath: "/opt/homebrew/bin/codex",
          codexHome: "/Users/example/.codex-accounts/11111111-1111-4111-8111-111111111111",
          accent: "violet",
        },
        reassignAccountDirectory: true,
      }),
    ).toMatchObject({
      kind: "change-codex-configuration",
      reassignAccountDirectory: true,
      configuration: {
        kind: "codex-cli",
        accent: "violet",
      },
    });
  });

  it("decodes only strict non-secret Claude instances, events, and commands", () => {
    const claude = {
      id: ids.instance,
      displayName: "Claude local",
      driverKind: "claude",
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/opt/homebrew/bin/claude",
        authentication: "subscription",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(claude)).toEqual(claude);
    expect(decodeProviderInstanceConfigurationChanged({ instance: claude })).toEqual({
      instance: claude,
    });
    expect(() => decodeProviderInstanceBinaryChanged({ instance: claude })).toThrow();
    expect(
      decodeProviderRegistryCommand({
        kind: "create-claude-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Claude local",
        configuration: claude.configuration,
        enabled: false,
      }),
    ).toMatchObject({ kind: "create-claude-provider", enabled: false });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-claude-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: { ...claude.configuration, authentication: "api-key" },
      }),
    ).toMatchObject({ kind: "change-claude-configuration" });
    const isolated = {
      ...claude,
      configuration: {
        ...claude.configuration,
        configDirectory: "/Users/example/.claude-accounts/00000000-0000-4000-8000-000000000001",
        accent: "teal" as const,
      },
    };
    expect(decodeProviderInstance(isolated)).toEqual(isolated);
    expect(() =>
      decodeProviderInstance({
        ...claude,
        configuration: {
          ...claude.configuration,
          configDirectory: "/Users/example/.claude/.credentials.json",
        },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...claude,
        configuration: {
          ...claude.configuration,
          configDirectory: "/Users/example/.claude/.credentials.json////",
        },
      }),
    ).toThrow();
    expect(
      decodeProviderInstance({
        ...claude,
        configuration: {
          ...claude.configuration,
          configDirectory: "C:\\Users\\example\\.claude-accounts\\work",
        },
      }).configuration,
    ).toMatchObject({
      configDirectory: "C:\\Users\\example\\.claude-accounts\\work",
    });
    expect(() =>
      decodeProviderInstance({
        ...claude,
        configuration: { ...claude.configuration, accent: "magenta" },
      }),
    ).toThrow();

    for (const excessField of [
      "oauthToken",
      "apiKey",
      "account",
      "configPath",
      "sessionId",
      "sdkOptions",
    ] as const) {
      expect(() =>
        decodeProviderInstance({ ...claude, [excessField]: "must-not-cross" }),
      ).toThrow();
      expect(() =>
        decodeProviderInstance({
          ...claude,
          configuration: { ...claude.configuration, [excessField]: "must-not-cross" },
        }),
      ).toThrow();
    }
    expect(() =>
      decodeProviderInstance({
        ...claude,
        configuration: { ...claude.configuration, authentication: "oauth" },
      }),
    ).toThrow();
  });

  it("decodes only strict non-secret Mistral Vibe instances, events, and commands", () => {
    const vibe = {
      id: ids.instance,
      displayName: "Mistral Vibe local",
      driverKind: "mistral-vibe",
      configuration: {
        kind: "mistral-vibe-acp",
        binaryPath: "/Users/example/.local/bin/vibe-acp",
        authentication: "subscription",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(vibe)).toEqual(vibe);
    expect(decodeProviderInstanceConfigurationChanged({ instance: vibe })).toEqual({
      instance: vibe,
    });
    expect(() => decodeProviderInstanceBinaryChanged({ instance: vibe })).toThrow();
    expect(
      decodeProviderRegistryCommand({
        kind: "create-mistral-vibe-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: vibe.displayName,
        configuration: vibe.configuration,
      }),
    ).toMatchObject({ kind: "create-mistral-vibe-provider" });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-mistral-vibe-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: { ...vibe.configuration, authentication: "api-key" },
      }),
    ).toMatchObject({ kind: "change-mistral-vibe-configuration" });
    expect(
      decodeProviderRegistryCommand({
        kind: "begin-provider-authentication",
        instanceId: ids.instance,
      }),
    ).toMatchObject({ kind: "begin-provider-authentication" });
    expect(
      decodeProviderRegistryCommand({
        kind: "begin-provider-authentication",
        instanceId: ids.instance,
        expectedVersion: 2,
      }),
    ).toMatchObject({ expectedVersion: 2 });
    expect(
      decodeProviderRegistryCommand({
        kind: "complete-provider-authentication",
        instanceId: ids.instance,
        attemptId: "provider-attempt-1",
      }),
    ).toMatchObject({ kind: "complete-provider-authentication" });
    expect(
      decodeProviderRegistryCommandResult({
        kind: "provider-authentication-started",
        instanceId: ids.instance,
        attempt: {
          attemptId: "provider-attempt-1",
          signInUrl: "https://auth.mistral.example/attempt",
          expiresAt: "2026-07-17T11:00:00.000Z",
        },
      }),
    ).toMatchObject({ kind: "provider-authentication-started" });
    expect(() =>
      decodeProviderRegistryCommandResult({
        kind: "provider-authentication-started",
        instanceId: ids.instance,
        attempt: {
          attemptId: "provider-attempt-1",
          signInUrl: "https://auth.mistral.example/attempt",
          expiresAt: "2026-07-17T11:00:00.000Z",
          oauthToken: "must-not-cross",
        },
      }),
    ).toThrow();

    for (const excessField of [
      "apiKey",
      "oauthToken",
      "account",
      "vibeHome",
      "configPath",
      "sessionId",
      "rawAcp",
    ] as const) {
      expect(() => decodeProviderInstance({ ...vibe, [excessField]: "must-not-cross" })).toThrow();
      expect(() =>
        decodeProviderInstance({
          ...vibe,
          configuration: { ...vibe.configuration, [excessField]: "must-not-cross" },
        }),
      ).toThrow();
    }
    expect(() =>
      decodeProviderInstance({
        ...vibe,
        configuration: { ...vibe.configuration, binaryPath: "bin/vibe-acp" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...vibe,
        configuration: { ...vibe.configuration, authentication: "automatic" },
      }),
    ).toThrow();
  });

  it("pairs a device code only with its verification page and never with a paste-back field", () => {
    const attempt = {
      attemptId: "provider-attempt-1",
      signInUrl: "https://auth.openai.com/codex/device",
      userCode: "ABCD-12345",
      expiresAt: "2026-07-17T11:00:00.000Z",
    };
    const result = { kind: "provider-authentication-started", instanceId: ids.instance, attempt };
    expect(decodeProviderRegistryCommandResult(result)).toEqual(result);
    for (const extra of [
      { userCode: "arbitrary" },
      { signInUrl: "https://accounts.x.ai/oauth2/device", userCode: "ABCD-12345" },
      {
        signInUrl: "https://www.kimi.com/code/authorize_device?user_code=ABCD-1234",
        userCode: "EFGH-1234",
      },
      { signInUrl: "https://uts.kiloapps.io/device?redirect_uri=other", userCode: "EFGH-1234" },
      { signInUrl: "https://accounts.x.ai/oauth2/device", userCode: "ABCD-1234", codeEntry: true },
      { codeEntry: true },
      { signInUrl: "https://other.example" },
    ]) {
      expect(() =>
        decodeProviderRegistryCommandResult({ ...result, attempt: { ...attempt, ...extra } }),
      ).toThrow();
    }
  });

  it.each([
    "https://accounts.x.ai/oauth2/device",
    "https://www.kimi.com/code/authorize_device?user_code=ABCD-1234",
    "https://www.kimi.ai/code/authorize_device?user_code=ABCD-1234",
    "https://uts.kiloapps.io/device",
  ])(
    "admits the provider's own verification page with its matching device code (%s)",
    (signInUrl) => {
      const attempt = {
        attemptId: "provider-attempt-1",
        signInUrl,
        userCode: "ABCD-1234",
        expiresAt: "2026-07-17T11:00:00.000Z",
      };
      const result = { kind: "provider-authentication-started", instanceId: ids.instance, attempt };
      expect(decodeProviderRegistryCommandResult(result)).toEqual(result);
    },
  );

  it("decodes only strict non-secret Grok instances, events, and commands", () => {
    const grok = {
      id: ids.instance,
      displayName: "Grok Build local",
      driverKind: "grok",
      configuration: {
        kind: "grok-acp",
        binaryPath: "/Users/example/.local/bin/grok",
        authentication: "subscription",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(grok)).toEqual(grok);
    expect(decodeProviderInstanceConfigurationChanged({ instance: grok })).toEqual({
      instance: grok,
    });
    expect(() => decodeProviderInstanceBinaryChanged({ instance: grok })).toThrow();
    expect(
      decodeProviderRegistryCommand({
        kind: "create-grok-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: grok.displayName,
        configuration: grok.configuration,
      }),
    ).toMatchObject({ kind: "create-grok-provider" });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-grok-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: { ...grok.configuration, authentication: "api-key" },
      }),
    ).toMatchObject({ kind: "change-grok-configuration" });

    for (const excessField of [
      "apiKey",
      "oauthToken",
      "account",
      "grokHome",
      "sessionId",
    ] as const) {
      expect(() => decodeProviderInstance({ ...grok, [excessField]: "must-not-cross" })).toThrow();
      expect(() =>
        decodeProviderInstance({
          ...grok,
          configuration: { ...grok.configuration, [excessField]: "must-not-cross" },
        }),
      ).toThrow();
    }
    expect(() =>
      decodeProviderInstance({
        ...grok,
        configuration: { ...grok.configuration, binaryPath: "bin/grok" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...grok,
        configuration: { ...grok.configuration, authentication: "automatic" },
      }),
    ).toThrow();
  });

  it("distinguishes CLI update outcomes without carrying raw updater output", () => {
    expect(
      decodeProviderRegistryCommandResult({
        kind: "provider-cli-updated",
        instanceId: ids.instance,
        status: "updated",
        previousVersion: "1.0.0",
        currentVersion: "1.1.0",
      }),
    ).toMatchObject({ status: "updated" });
    expect(
      decodeProviderRegistryCommandResult({
        kind: "provider-cli-updated",
        instanceId: ids.instance,
        status: "already-current",
        previousVersion: "1.1.0",
        currentVersion: "1.1.0",
      }),
    ).toMatchObject({ status: "already-current" });
    expect(
      decodeProviderRegistryCommandResult({
        kind: "provider-cli-updated",
        instanceId: ids.instance,
        status: "version-unknown",
      }),
    ).toMatchObject({ status: "version-unknown" });
    expect(
      decodeProviderRegistryCommandResult({
        kind: "provider-cli-updated",
        instanceId: ids.instance,
        status: "probe-failed",
        previousVersion: "1.0.0",
        currentVersion: "1.1.0",
        diagnostic: {
          stage: "post-update-probe",
          kind: "protocol-failed",
          stderrContext: "Provider process rejected its configured arguments.",
        },
      }),
    ).toMatchObject({
      status: "probe-failed",
      diagnostic: { stage: "post-update-probe", kind: "protocol-failed" },
    });
    expect(() =>
      decodeProviderRegistryCommandResult({
        kind: "provider-cli-updated",
        instanceId: ids.instance,
        status: "updated",
        output: "secret-token-value",
      }),
    ).toThrow();
  });

  it("decodes only strict non-secret Goose instances, events, and commands", () => {
    const goose = {
      id: ids.instance,
      displayName: "Goose local",
      driverKind: "goose",
      configuration: {
        kind: "goose-acp",
        binaryPath: "/Users/example/.local/bin/goose",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(goose)).toEqual(goose);
    expect(decodeProviderInstanceConfigurationChanged({ instance: goose })).toEqual({
      instance: goose,
    });
    expect(
      decodeProviderRegistryCommand({
        kind: "create-goose-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: goose.displayName,
        configuration: goose.configuration,
      }),
    ).toMatchObject({ kind: "create-goose-provider" });
    expect(() =>
      decodeProviderInstance({
        ...goose,
        configuration: { ...goose.configuration, binaryPath: "bin/goose" },
      }),
    ).toThrow();
  });

  it("decodes only strict non-secret GLM instances, events, and commands", () => {
    const glm = {
      id: ids.instance,
      displayName: "GLM local",
      driverKind: "glm",
      configuration: {
        kind: "glm-acp",
        binaryPath: "/Users/example/.local/bin/glm-acp-agent",
        authentication: "api-key",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(glm)).toEqual(glm);
    expect(decodeProviderInstanceConfigurationChanged({ instance: glm })).toEqual({
      instance: glm,
    });
    expect(
      decodeProviderRegistryCommand({
        kind: "create-glm-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: glm.displayName,
        configuration: glm.configuration,
      }),
    ).toMatchObject({ kind: "create-glm-provider" });
    expect(() =>
      decodeProviderInstance({
        ...glm,
        configuration: { ...glm.configuration, authentication: "subscription" },
      }),
    ).toThrow();
  });

  it("decodes only strict non-secret Gemini instances, events, and commands", () => {
    const gemini = {
      id: ids.instance,
      displayName: "Gemini local",
      driverKind: "gemini",
      configuration: {
        kind: "gemini-acp",
        binaryPath: "/Users/example/.local/bin/gemini",
        authentication: "api-key",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(gemini)).toEqual(gemini);
    expect(decodeProviderInstanceConfigurationChanged({ instance: gemini })).toEqual({
      instance: gemini,
    });
    expect(
      decodeProviderRegistryCommand({
        kind: "create-gemini-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: gemini.displayName,
        configuration: gemini.configuration,
      }),
    ).toMatchObject({ kind: "create-gemini-provider" });
  });

  it("decodes an Antigravity instance on each sign-in, and Agent Platform only with its project and location", () => {
    const antigravity = {
      id: ids.instance,
      displayName: "Antigravity",
      driverKind: "antigravity",
      configuration: { kind: "antigravity-acp", binaryPath: "/opt/homebrew/bin/agy" },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;
    const signedIn = (configuration: Record<string, unknown>) => ({
      ...antigravity,
      configuration: { ...antigravity.configuration, ...configuration },
    });

    // An instance saved before the choice existed carries no sign-in: the
    // person's own Google sign-in, which is still the default.
    expect(decodeProviderInstance(antigravity)).toEqual(antigravity);
    for (const authentication of ["provider-owned", "api-key"]) {
      expect(decodeProviderInstance(signedIn({ authentication }))).toEqual(
        signedIn({ authentication }),
      );
    }
    const agentPlatform = signedIn({
      authentication: "agent-platform",
      googleCloud: { project: "octant-example-1", location: "us-central1" },
    });
    expect(decodeProviderInstance(agentPlatform)).toEqual(agentPlatform);
    expect(decodeProviderInstanceConfigurationChanged({ instance: agentPlatform })).toEqual({
      instance: agentPlatform,
    });

    expect(() => decodeProviderInstance(signedIn({ authentication: "agent-platform" }))).toThrow();
    expect(() =>
      decodeProviderInstance(
        signedIn({
          authentication: "api-key",
          googleCloud: { project: "octant-example-1", location: "us-central1" },
        }),
      ),
    ).toThrow();
    expect(() =>
      decodeProviderInstance(
        signedIn({
          authentication: "agent-platform",
          googleCloud: { project: "octant example\n", location: "us-central1" },
        }),
      ),
    ).toThrow();
    expect(() => decodeProviderInstance(signedIn({ authentication: "subscription" }))).toThrow();
    // No other agent takes a Google Cloud project.
    expect(() =>
      decodeProviderInstance({
        ...antigravity,
        driverKind: "gemini",
        configuration: {
          kind: "gemini-acp",
          binaryPath: "/opt/homebrew/bin/gemini",
          authentication: "agent-platform",
          googleCloud: { project: "octant-example-1", location: "us-central1" },
        },
      }),
    ).toThrow();
  });

  it("decodes only strict non-secret Copilot instances, events, and commands", () => {
    const copilot = {
      id: ids.instance,
      displayName: "Copilot local",
      driverKind: "copilot",
      configuration: {
        kind: "copilot-acp",
        binaryPath: "/Users/example/.local/bin/copilot",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(copilot)).toEqual(copilot);
    expect(decodeProviderInstanceConfigurationChanged({ instance: copilot })).toEqual({
      instance: copilot,
    });
    expect(
      decodeProviderRegistryCommand({
        kind: "create-copilot-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: copilot.displayName,
        configuration: copilot.configuration,
      }),
    ).toMatchObject({ kind: "create-copilot-provider" });
  });

  it("decodes only strict non-secret Cline instances, events, and commands", () => {
    const cline = {
      id: ids.instance,
      displayName: "Cline local",
      driverKind: "cline",
      configuration: {
        kind: "cline-acp",
        binaryPath: "/Users/example/.local/bin/cline",
        authentication: "api-key",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(cline)).toEqual(cline);
    expect(decodeProviderInstanceConfigurationChanged({ instance: cline })).toEqual({
      instance: cline,
    });
    expect(
      decodeProviderRegistryCommand({
        kind: "create-cline-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: cline.displayName,
        configuration: cline.configuration,
      }),
    ).toMatchObject({ kind: "create-cline-provider" });
  });

  it("decodes only strict non-secret Qwen instances, events, and commands", () => {
    const qwen = {
      id: ids.instance,
      displayName: "Qwen local",
      driverKind: "qwen",
      configuration: {
        kind: "qwen-acp",
        binaryPath: "/Users/example/.local/bin/qwen",
        authentication: "api-key",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(qwen)).toEqual(qwen);
    expect(decodeProviderInstanceConfigurationChanged({ instance: qwen })).toEqual({
      instance: qwen,
    });
    expect(
      decodeProviderRegistryCommand({
        kind: "create-qwen-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: qwen.displayName,
        configuration: qwen.configuration,
      }),
    ).toMatchObject({ kind: "create-qwen-provider" });
  });

  it("decodes only strict subscription-backed Devin instances, events, and commands", () => {
    const devin = {
      id: ids.instance,
      displayName: "Devin local",
      driverKind: "devin",
      configuration: {
        kind: "devin-acp",
        binaryPath: "/Users/example/.local/bin/devin",
        authentication: "subscription",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(devin)).toEqual(devin);
    expect(decodeProviderInstanceConfigurationChanged({ instance: devin })).toEqual({
      instance: devin,
    });
    expect(() => decodeProviderInstanceBinaryChanged({ instance: devin })).toThrow();
    expect(
      decodeProviderRegistryCommand({
        kind: "create-devin-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: devin.displayName,
        configuration: devin.configuration,
      }),
    ).toMatchObject({ kind: "create-devin-provider" });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-devin-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: devin.configuration,
      }),
    ).toMatchObject({ kind: "change-devin-configuration" });

    for (const excessField of [
      "apiKey",
      "oauthToken",
      "account",
      "team",
      "configPath",
      "rules",
      "processId",
      "sessionId",
      "cloudSessionId",
      "rawAcp",
    ] as const) {
      expect(() => decodeProviderInstance({ ...devin, [excessField]: "must-not-cross" })).toThrow();
      expect(() =>
        decodeProviderInstance({
          ...devin,
          configuration: { ...devin.configuration, [excessField]: "must-not-cross" },
        }),
      ).toThrow();
    }
    expect(() =>
      decodeProviderInstance({
        ...devin,
        configuration: { ...devin.configuration, binaryPath: "bin/devin" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...devin,
        configuration: { ...devin.configuration, authentication: "api-key" },
      }),
    ).toThrow();
  });

  it("decodes only strict non-secret Kilo instances, events, and commands", () => {
    const kilo = {
      id: ids.instance,
      displayName: "Kilo local",
      driverKind: "kilo",
      configuration: {
        kind: "kilo-acp",
        binaryPath: "/opt/homebrew/bin/kilo",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(kilo)).toEqual(kilo);
    expect(decodeProviderInstanceConfigurationChanged({ instance: kilo })).toEqual({
      instance: kilo,
    });
    expect(() => decodeProviderInstanceBinaryChanged({ instance: kilo })).toThrow();
    expect(
      decodeProviderRegistryCommand({
        kind: "create-kilo-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: kilo.displayName,
        configuration: kilo.configuration,
      }),
    ).toMatchObject({ kind: "create-kilo-provider" });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-kilo-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: kilo.configuration,
      }),
    ).toMatchObject({ kind: "change-kilo-configuration" });

    for (const excessField of [
      "apiKey",
      "oauthToken",
      "account",
      "configPath",
      "kiloHome",
      "plugins",
      "skills",
      "rawAcp",
    ] as const) {
      expect(() => decodeProviderInstance({ ...kilo, [excessField]: "must-not-cross" })).toThrow();
      expect(() =>
        decodeProviderInstance({
          ...kilo,
          configuration: { ...kilo.configuration, [excessField]: "must-not-cross" },
        }),
      ).toThrow();
    }
    expect(() =>
      decodeProviderInstance({
        ...kilo,
        configuration: { ...kilo.configuration, binaryPath: "bin/kilo" },
      }),
    ).toThrow();
  });

  it("decodes only a strict non-secret Pi RPC instance and commands", () => {
    const pi = {
      id: ids.instance,
      displayName: "Pi local",
      driverKind: "pi",
      configuration: {
        kind: "pi-rpc",
        binaryPath: "/opt/homebrew/bin/pi",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(pi)).toEqual(pi);
    expect(decodeProviderInstanceConfigurationChanged({ instance: pi })).toEqual({ instance: pi });
    expect(() => decodeProviderInstanceBinaryChanged({ instance: pi })).toThrow();
    expect(
      decodeProviderRegistryCommand({
        kind: "create-pi-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: pi.displayName,
        configuration: pi.configuration,
      }),
    ).toMatchObject({ kind: "create-pi-provider" });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-pi-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: pi.configuration,
      }),
    ).toMatchObject({ kind: "change-pi-configuration" });

    for (const excessField of [
      "apiKey",
      "oauthToken",
      "account",
      "provider",
      "model",
      "configPath",
      "sessionId",
      "rawRpc",
    ] as const) {
      expect(() => decodeProviderInstance({ ...pi, [excessField]: "must-not-cross" })).toThrow();
      expect(() =>
        decodeProviderInstance({
          ...pi,
          configuration: { ...pi.configuration, [excessField]: "must-not-cross" },
        }),
      ).toThrow();
    }
    expect(() =>
      decodeProviderInstance({
        ...pi,
        configuration: { ...pi.configuration, binaryPath: "bin/pi" },
      }),
    ).toThrow();
  });

  it("decodes only a strict non-secret Oh My Pi RPC instance and commands", () => {
    const omp = {
      id: ids.instance,
      displayName: "Oh My Pi local",
      driverKind: "oh-my-pi",
      configuration: {
        kind: "oh-my-pi-rpc",
        binaryPath: "/Users/example/.bun/bin/omp",
        supportedVersion: "17.2.1",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(omp)).toEqual(omp);
    expect(
      decodeProviderRegistryCommand({
        kind: "create-oh-my-pi-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: omp.displayName,
        configuration: omp.configuration,
      }),
    ).toMatchObject({ kind: "create-oh-my-pi-provider" });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-oh-my-pi-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: omp.configuration,
      }),
    ).toMatchObject({ kind: "change-oh-my-pi-configuration" });
    for (const excessField of ["apiKey", "oauthToken", "rawRpc", "sessionId"] as const) {
      expect(() => decodeProviderInstance({ ...omp, [excessField]: "must-not-cross" })).toThrow();
      expect(() =>
        decodeProviderInstance({
          ...omp,
          configuration: { ...omp.configuration, [excessField]: "must-not-cross" },
        }),
      ).toThrow();
    }
  });

  it("decodes only a strict non-secret Ollama native HTTP instance and commands", () => {
    const ollama = {
      id: ids.instance,
      displayName: "Ollama local",
      driverKind: "ollama",
      configuration: {
        kind: "ollama-native-http",
        baseUrl: "http://127.0.0.1:11434",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(ollama)).toEqual(ollama);
    expect(decodeProviderInstanceConfigurationChanged({ instance: ollama })).toEqual({
      instance: ollama,
    });
    expect(
      decodeProviderRegistryCommand({
        kind: "create-ollama-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: ollama.displayName,
        configuration: ollama.configuration,
      }),
    ).toMatchObject({ kind: "create-ollama-provider" });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-ollama-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: ollama.configuration,
      }),
    ).toMatchObject({ kind: "change-ollama-configuration" });
    for (const excessField of [
      "apiKey",
      "authorization",
      "account",
      "model",
      "history",
      "prompt",
      "response",
      "rawNdjson",
    ] as const) {
      expect(() => decodeProviderInstance({ ...ollama, [excessField]: "forbidden" })).toThrow();
      expect(() =>
        decodeProviderInstance({
          ...ollama,
          configuration: { ...ollama.configuration, [excessField]: "forbidden" },
        }),
      ).toThrow();
    }
  });

  it("refuses an added ACP agent that is on before it is installed, or a local one that carries an environment", () => {
    const added = {
      id: ids.instance,
      displayName: "Cursor",
      driverKind: "acp-agent",
      configuration: {
        kind: "acp-agent",
        source: {
          kind: "registry",
          registryId: "cursor",
          version: "2026.11.13",
          distribution: "binary",
        },
        args: ["acp"],
        install: {
          executable: "/data/acp-agent-installs/cursor/dist-package/cursor-agent",
          integrity: "unverified-download",
        },
        trusted: false,
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 3,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;
    // On and untrusted is a state the host keeps after trust is taken back.
    expect(decodeProviderInstance(added)).toEqual(added);
    expect(decodeProviderInstanceConfigurationChanged({ instance: added })).toEqual({
      instance: added,
    });
    const { install: _install, ...notInstalled } = added.configuration;
    expect(() => decodeProviderInstance({ ...added, configuration: notInstalled })).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...added,
        enabled: false,
        configuration: { ...notInstalled, trusted: true },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...added,
        configuration: {
          kind: "acp-agent",
          source: { kind: "local", command: "/opt/agent" },
          args: [],
          environment: { OPENAI_API_KEY: "sk-secret" },
          install: { executable: "/opt/agent", integrity: "local-command" },
          trusted: false,
        },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "add-acp-agent",
        instanceId: ids.instance,
        expectedVersion: 0,
        source: { kind: "registry", registryId: "cursor", archive: "https://elsewhere.example/a" },
      }),
    ).toThrow();
  });

  it("decodes journaled ACP install-script run records and rejects mismatched outcome reasons", () => {
    const succeeded = {
      instanceId: ids.instance,
      registryId: "factory-droid",
      version: "1.12.1",
      distribution: "npx",
      outcome: "succeeded",
      sandboxed: true,
      completedAt: occurredAt,
    } as const;
    const failed = {
      ...succeeded,
      outcome: "failed",
      sandboxed: false,
      reason: "script-failed",
    } as const;
    expect(providerContracts.decodeProviderAcpAgentInstallScriptsRan(succeeded)).toEqual(succeeded);
    expect(providerContracts.decodeProviderAcpAgentInstallScriptsRan(failed)).toEqual(failed);
    expect(() =>
      providerContracts.decodeProviderAcpAgentInstallScriptsRan({
        ...succeeded,
        reason: "script-failed",
      }),
    ).toThrow();
    expect(() =>
      providerContracts.decodeProviderAcpAgentInstallScriptsRan({
        ...succeeded,
        outcome: "failed",
      }),
    ).toThrow();
  });

  it("decodes an outside driver instance only with the exact package it binds", () => {
    const outside = {
      id: ids.instance,
      displayName: "Local chat server",
      driverKind: "outside-harness-endpoint",
      configuration: {
        kind: "outside-harness-endpoint",
        driver: {
          extensionId: "00000000-0000-4000-8000-000000000911",
          packageId: "00000000-0000-4000-8000-000000000912",
          componentId: "provider-driver",
          version: "1.2.0",
          digest: `sha256:${"a".repeat(64)}`,
        },
        baseUrl: "http://127.0.0.1:8080/",
        key: { header: "authorization", scheme: "Bearer" },
        modelIds: ["local-model"],
      },
      enabled: false,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(outside)).toEqual(outside);
    expect(decodeProviderInstanceCreated({ instance: outside })).toEqual({ instance: outside });

    const { digest: _digest, ...withoutDigest } = outside.configuration.driver;
    for (const driver of [
      withoutDigest,
      { ...outside.configuration.driver, digest: "sha256:abc" },
      { ...outside.configuration.driver, version: "latest" },
      { ...outside.configuration.driver, componentId: "Provider Driver" },
      { ...outside.configuration.driver, entryPoint: "index.js" },
    ]) {
      expect(() =>
        decodeProviderInstance({
          ...outside,
          configuration: { ...outside.configuration, driver },
        }),
      ).toThrow();
    }
    for (const excessField of ["apiKey", "authorization", "binaryPath", "capabilities"] as const) {
      expect(() =>
        decodeProviderInstance({
          ...outside,
          configuration: { ...outside.configuration, [excessField]: "forbidden" },
        }),
      ).toThrow();
    }
    // The family cannot borrow a bundled kind, and a bundled kind cannot carry
    // a package reference.
    expect(() => decodeProviderInstance({ ...outside, driverKind: "ollama" })).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...outside,
        configuration: { kind: "ollama-native-http", baseUrl: "http://127.0.0.1:11434" },
      }),
    ).toThrow();
    // The person's change of its address, key placement, or models is a configuration change.
    expect(decodeProviderInstanceConfigurationChanged({ instance: outside })).toEqual({
      instance: outside,
    });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-outside-harness-endpoint-configuration",
        instanceId: outside.id,
        expectedVersion: 1,
        configuration: outside.configuration,
      }),
    ).toMatchObject({ kind: "change-outside-harness-endpoint-configuration" });
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "change-outside-harness-endpoint-configuration",
        instanceId: outside.id,
        expectedVersion: 1,
        configuration: { ...outside.configuration, enabled: true },
      }),
    ).toThrow();
    // The host's move to a newly trusted digest has its own event, for outside instances only.
    expect(decodeProviderInstanceDriverRebound({ instance: outside })).toEqual({
      instance: outside,
    });
    expect(() =>
      decodeProviderInstanceDriverRebound({
        instance: {
          ...outside,
          driverKind: "ollama",
          configuration: { kind: "ollama-native-http", baseUrl: "http://127.0.0.1:11434" },
        },
      }),
    ).toThrow();
    // A crash-limit hold is journaled on the instance at the digest that
    // crashed, by its own event, and only an outside instance carries one.
    const driverQuarantine = {
      reason: "crash-limit",
      digest: outside.configuration.driver.digest,
      quarantinedAt: occurredAt,
    } as const;
    const held = { ...outside, driverQuarantine };
    expect(decodeProviderInstance(held)).toEqual(held);
    expect(decodeProviderInstanceDriverQuarantined({ instance: held })).toEqual({
      instance: held,
    });
    expect(() => decodeProviderInstanceDriverQuarantined({ instance: outside })).toThrow();
    for (const hold of [
      { ...driverQuarantine, reason: "person" },
      { ...driverQuarantine, digest: "sha256:abc" },
      { ...driverQuarantine, stderr: "driver text" },
    ]) {
      expect(() => decodeProviderInstance({ ...outside, driverQuarantine: hold })).toThrow();
    }
    expect(() =>
      decodeProviderInstance({
        ...outside,
        driverKind: "ollama",
        configuration: { kind: "ollama-native-http", baseUrl: "http://127.0.0.1:11434" },
        driverQuarantine,
      }),
    ).toThrow();
  });

  it("adds an outside driver provider off, with only the models listed and a key header the person chose", () => {
    const configuration = {
      kind: "outside-harness-endpoint",
      driver: {
        extensionId: "00000000-0000-4000-8000-000000000911",
        packageId: "00000000-0000-4000-8000-000000000912",
        componentId: "driver",
        version: "0.1.0",
        digest: `sha256:${"b".repeat(64)}`,
      },
      baseUrl: "https://models.example.test/v1/",
      key: { header: "x-api-key" },
      modelIds: ["model-a", "model-b"],
    } as const;
    const command = {
      kind: "create-outside-harness-endpoint-provider",
      instanceId: ids.instance,
      expectedVersion: 0,
      displayName: "Team models",
      configuration,
    } as const;
    expect(decodeProviderRegistryCommand(command)).toEqual(command);
    const { key: _key, ...withoutKey } = configuration;
    expect(decodeProviderRegistryCommand({ ...command, configuration: withoutKey })).toEqual({
      ...command,
      configuration: withoutKey,
    });
    // Created off: the command has no switch to start it on.
    expect(() => decodeProviderRegistryCommand({ ...command, enabled: true })).toThrow();
    for (const invalid of [
      { ...configuration, modelIds: [] },
      { ...configuration, modelIds: ["model-a", "model-a"] },
      { ...configuration, key: { header: "proxy-authorization" } },
      { ...configuration, key: { header: "cookie" } },
      { ...configuration, key: { header: "Host" } },
      { ...configuration, key: { header: "X-Api-Key" } },
      { ...configuration, key: { header: "x-api-key", scheme: "Basic" } },
      { ...configuration, key: { header: "x-api-key", value: "secret" } },
      { ...configuration, apiKey: "secret" },
    ]) {
      expect(() => decodeProviderRegistryCommand({ ...command, configuration: invalid })).toThrow();
    }
  });

  it("reports a driver the activation ladder does not admit as a closed refusal with no models", () => {
    const blocked = {
      instanceId: ids.instance,
      readiness: "unavailable",
      processState: "stopped",
      models: [],
      capabilities: Object.fromEntries(
        [
          "streaming",
          "resume",
          "interruption",
          "approvals",
          "userQuestions",
          "reasoning",
          "usage",
          "toolActivity",
          "fileChanges",
          "diffs",
          "taskProgress",
          "nativeChildAgents",
          "harnessAutoReview",
          "nativeAttachments",
          "nativeWebResearch",
          "appManagedTools",
          "citations",
        ].map((capability) => [capability, "unavailable"]),
      ),
      reason: "driver-not-admitted",
      observedAt: occurredAt,
    } as const;
    expect(decodeProviderObservedState(blocked)).toMatchObject({
      reason: "driver-not-admitted",
      models: [],
    });
  });

  it("decodes bounded Octant-owned Ollama history snapshots for journal replay", () => {
    const recorded = {
      snapshot: {
        instanceId: ids.instance,
        sessionId: ids.session,
        root: "/tmp/octant-ollama",
        mode: "code",
        modelId: "qwen3:latest",
        history: [
          { role: "user", text: "hello" },
          { role: "assistant", text: "hi" },
        ],
      },
    } as const;
    expect(decodeOllamaHistoryRecorded(recorded)).toEqual(recorded);
    expect(() =>
      decodeOllamaHistoryRecorded({
        ...recorded,
        snapshot: { ...recorded.snapshot, history: Array(257).fill({ role: "user", text: "x" }) },
      }),
    ).toThrow();
  });

  it("decodes only a strict non-secret Kimi Code instance and creation command", () => {
    const kimi = {
      id: ids.instance,
      displayName: "Kimi Code local",
      driverKind: "kimi-code",
      configuration: {
        kind: "kimi-code-acp",
        binaryPath: "/opt/homebrew/bin/kimi",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(decodeProviderInstance(kimi)).toEqual(kimi);
    // Binary changes the journal recorded before Kimi Code took configuration
    // commands still replay.
    expect(decodeProviderInstanceBinaryChanged({ instance: kimi })).toEqual({ instance: kimi });
    expect(decodeProviderInstanceConfigurationChanged({ instance: kimi })).toEqual({
      instance: kimi,
    });
    expect(
      decodeProviderRegistryCommand({
        kind: "create-kimi-code-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Kimi Code local",
        configuration: kimi.configuration,
      }),
    ).toMatchObject({ kind: "create-kimi-code-provider" });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-kimi-code-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: kimi.configuration,
      }),
    ).toMatchObject({ kind: "change-kimi-code-configuration" });

    expect(() =>
      decodeProviderRegistryCommand({
        kind: "create-kimi-code-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Kimi Code local",
        configuration: { ...kimi.configuration, binaryPath: "bin/kimi" },
      }),
    ).toThrow();
    // The bare binary path the command once carried is refused.
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "create-kimi-code-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Kimi Code local",
        binaryPath: "/opt/homebrew/bin/kimi",
      }),
    ).toThrow();

    for (const excessField of [
      "oauthToken",
      "apiKey",
      "account",
      "configRoot",
      "processId",
      "sessionId",
      "transcript",
      "rawAcp",
    ] as const) {
      expect(() => decodeProviderInstance({ ...kimi, [excessField]: "must-not-cross" })).toThrow();
      expect(() =>
        decodeProviderInstance({
          ...kimi,
          configuration: { ...kimi.configuration, [excessField]: "must-not-cross" },
        }),
      ).toThrow();
    }
  });

  it("refuses an ACP agent instance or command whose configuration names another agent", () => {
    const qwen = {
      id: ids.instance,
      displayName: "Qwen local",
      driverKind: "qwen",
      configuration: {
        kind: "qwen-acp",
        binaryPath: "/Users/example/.local/bin/qwen",
        authentication: "provider-owned",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;
    const fxConfiguration = {
      kind: "fx-acp",
      binaryPath: "/Users/example/.local/bin/fx",
      authentication: "api-key",
    } as const;

    expect(decodeProviderInstance(qwen)).toEqual(qwen);
    expect(() => decodeProviderInstance({ ...qwen, configuration: fxConfiguration })).toThrow();
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "create-qwen-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Qwen local",
        configuration: fxConfiguration,
      }),
    ).toThrow();
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "change-qwen-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: fxConfiguration,
      }),
    ).toThrow();
    // Only Kimi Code ever recorded a binary change.
    expect(() => decodeProviderInstanceBinaryChanged({ instance: qwen })).toThrow();
  });

  it("refuses a posture an ACP agent's profile does not list, and one on an agent that lists none", () => {
    const base = {
      id: ids.instance,
      displayName: "Agent local",
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    expect(() =>
      decodeProviderInstance({
        ...base,
        driverKind: "fx",
        configuration: { kind: "fx-acp", binaryPath: "/bin/fx", authentication: "provider-owned" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...base,
        driverKind: "qwen",
        configuration: { kind: "qwen-acp", binaryPath: "/bin/qwen" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderInstance({
        ...base,
        driverKind: "kilo",
        configuration: { kind: "kilo-acp", binaryPath: "/bin/kilo", authentication: "api-key" },
      }),
    ).toThrow();
  });

  it("refuses a driver kind that neither a profile nor a native driver names", () => {
    expect(() => Schema.decodeUnknownSync(ProviderDriverKind)("probe-agent")).toThrow();
    expect(() =>
      decodeProviderInstance({
        id: ids.instance,
        displayName: "Probe local",
        driverKind: "probe-agent",
        configuration: { kind: "probe-agent-acp", binaryPath: "/bin/probe-agent" },
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1,
        createdAt: occurredAt,
        updatedAt: occurredAt,
      }),
    ).toThrow();
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "create-probe-agent-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Probe local",
        configuration: { kind: "probe-agent-acp", binaryPath: "/bin/probe-agent" },
      }),
    ).toThrow();
  });

  it("allows only bounded provider-specific creation commands", () => {
    expect(
      decodeProviderRegistryCommand({
        kind: "create-opencode-provider",
        instanceId: ids.instance,
        displayName: "OpenCode local",
        binaryPath: "/opt/homebrew/bin/opencode",
        expectedVersion: 0,
      }),
    ).toMatchObject({ kind: "create-opencode-provider" });
    expect(
      decodeProviderRegistryCommand({
        kind: "create-opencode-provider",
        instanceId: ids.instance,
        displayName: "OpenCode local",
        binaryPath: "/opt/homebrew/bin/opencode",
        expectedVersion: 0,
        enabled: false,
      }),
    ).toMatchObject({ kind: "create-opencode-provider", enabled: false });

    const configuration = {
      kind: "openai-compatible-http",
      baseUrl: "https://gateway.example/v1/",
      authentication: "bearer",
      protocol: "responses",
      manualModelIds: ["model-a"],
    } as const;
    expect(
      decodeProviderRegistryCommand({
        kind: "create-openai-compatible-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Private gateway",
        configuration,
      }),
    ).toMatchObject({ kind: "create-openai-compatible-provider", configuration });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-openai-compatible-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: { ...configuration, protocol: "chat-completions" },
      }),
    ).toMatchObject({ kind: "change-openai-compatible-configuration" });

    const anthropicConfiguration = {
      kind: "anthropic-compatible-http",
      baseUrl: "https://api.anthropic.example/v1/",
      authentication: "api-key",
      protocol: "auto",
      protocolVersion: "2023-06-01",
      manualModelIds: ["claude-fixture"],
    } as const;
    expect(
      decodeProviderRegistryCommand({
        kind: "create-anthropic-compatible-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Anthropic direct",
        configuration: anthropicConfiguration,
      }),
    ).toMatchObject({
      kind: "create-anthropic-compatible-provider",
      configuration: anthropicConfiguration,
    });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-anthropic-compatible-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: { ...anthropicConfiguration, protocol: "messages" },
      }),
    ).toMatchObject({ kind: "change-anthropic-compatible-configuration" });
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "create-anthropic-compatible-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Anthropic direct",
        configuration: { ...anthropicConfiguration, headers: { "x-custom": "value" } },
      }),
    ).toThrow();

    const foundryConfiguration = {
      kind: "azure-foundry-openai-http",
      baseUrl: "https://foundry.example.openai.azure.com/openai/v1/",
      authentication: "api-key",
      protocol: "auto",
      manualModelIds: ["deployment-fixture"],
    } as const;
    expect(
      decodeProviderRegistryCommand({
        kind: "create-azure-foundry-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Azure Foundry Work",
        configuration: foundryConfiguration,
      }),
    ).toMatchObject({
      kind: "create-azure-foundry-provider",
      configuration: foundryConfiguration,
    });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-azure-foundry-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: { ...foundryConfiguration, protocol: "chat-completions" },
      }),
    ).toMatchObject({ kind: "change-azure-foundry-configuration" });
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "create-azure-foundry-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Azure Foundry Work",
        configuration: { ...foundryConfiguration, headers: { "x-custom": "value" } },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "create-azure-foundry-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Azure Foundry Work",
        configuration: { ...foundryConfiguration, authentication: "bearer" as never },
      }),
    ).toThrow();

    const openAiImageConfiguration = {
      kind: "openai-image-http",
      modelAllowlist: ["gpt-image-2"],
      defaultModel: "gpt-image-2",
    } as const;
    expect(
      decodeProviderRegistryCommand({
        kind: "create-openai-image-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "GPT Image",
        configuration: openAiImageConfiguration,
      }),
    ).toMatchObject({
      kind: "create-openai-image-provider",
      configuration: openAiImageConfiguration,
    });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-openai-image-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: { ...openAiImageConfiguration, quality: "high" },
      }),
    ).toMatchObject({ kind: "change-openai-image-configuration" });
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "create-openai-image-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "GPT Image",
        configuration: { ...openAiImageConfiguration, baseUrl: "https://api.openai.com" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "create-openai-image-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "GPT Image",
        configuration: { ...openAiImageConfiguration, defaultModel: "gpt-image-1" },
      }),
    ).toThrow();

    const bflImageConfiguration = {
      kind: "bfl-image-http",
      modelAllowlist: ["flux-pro-1.1"],
      defaultModel: "flux-pro-1.1",
    } as const;
    expect(
      decodeProviderRegistryCommand({
        kind: "create-bfl-image-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "FLUX",
        configuration: bflImageConfiguration,
      }),
    ).toMatchObject({
      kind: "create-bfl-image-provider",
      configuration: bflImageConfiguration,
    });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-bfl-image-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: { ...bflImageConfiguration, defaultModel: "flux-pro-1.1" },
      }),
    ).toMatchObject({ kind: "change-bfl-image-configuration" });
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "create-bfl-image-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "FLUX",
        configuration: { ...bflImageConfiguration, baseUrl: " " },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "create-bfl-image-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "FLUX",
        configuration: { ...bflImageConfiguration, defaultModel: "flux-dev" },
      }),
    ).toThrow();

    const ideogramImageConfiguration = {
      kind: "ideogram-image-http",
      modelAllowlist: ["ideogram-v3"],
      defaultModel: "ideogram-v3",
    } as const;
    expect(
      decodeProviderRegistryCommand({
        kind: "create-ideogram-image-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Ideogram",
        configuration: ideogramImageConfiguration,
      }),
    ).toMatchObject({
      kind: "create-ideogram-image-provider",
      configuration: ideogramImageConfiguration,
    });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-ideogram-image-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: { ...ideogramImageConfiguration, defaultModel: "ideogram-v3" },
      }),
    ).toMatchObject({ kind: "change-ideogram-image-configuration" });
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "create-ideogram-image-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Ideogram",
        configuration: { ...ideogramImageConfiguration, baseUrl: " " },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "create-ideogram-image-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Ideogram",
        configuration: { ...ideogramImageConfiguration, defaultModel: "ideogram-v4" },
      }),
    ).toThrow();

    const geminiImageConfiguration = {
      kind: "gemini-native-image-http",
      modelAllowlist: ["gemini-3.1-flash-image"],
      defaultModel: "gemini-3.1-flash-image",
    } as const;
    expect(
      decodeProviderRegistryCommand({
        kind: "create-gemini-native-image-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Gemini Image",
        configuration: geminiImageConfiguration,
      }),
    ).toMatchObject({
      kind: "create-gemini-native-image-provider",
      configuration: geminiImageConfiguration,
    });
    expect(
      decodeProviderRegistryCommand({
        kind: "change-gemini-native-image-configuration",
        instanceId: ids.instance,
        expectedVersion: 1,
        configuration: { ...geminiImageConfiguration, aspectRatio: "1:1" },
      }),
    ).toMatchObject({ kind: "change-gemini-native-image-configuration" });
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "create-gemini-native-image-provider",
        instanceId: ids.instance,
        expectedVersion: 0,
        displayName: "Gemini Image",
        configuration: {
          ...geminiImageConfiguration,
          baseUrl: "https://generativelanguage.googleapis.com",
        },
      }),
    ).toThrow();

    expect(() =>
      decodeProviderRegistryCommand({
        kind: "create-provider",
        instanceId: ids.instance,
        driverKind: "openai-compatible",
        endpoint: "https://example.invalid",
        expectedVersion: 0,
      }),
    ).toThrow();
  });

  it("defaults registry permission persistence to the current session", () => {
    expect(
      decodeProviderDefaults({ permissionPersistence: "current-session", version: 0 }),
    ).toEqual({
      permissionPersistence: "current-session",
      version: 0,
    });
  });

  it("decodes the Settings-defined agent-eligible model defaults", () => {
    const defaults = {
      permissionPersistence: "current-session",
      agentEligibleModels: [
        { providerInstanceId: ids.instance, modelId: "gpt-5.2" },
        { providerInstanceId: ids.instance, modelId: "gpt-5.2-mini" },
      ],
      version: 3,
    } as const;
    expect(decodeProviderDefaults(defaults)).toEqual(defaults);
    expect(
      decodeProviderDefaults({ permissionPersistence: "current-session", version: 0 })
        .agentEligibleModels,
    ).toBeUndefined();
  });

  it("decodes hidden model defaults and preserves an absent override", () => {
    const defaults = {
      permissionPersistence: "current-session",
      hiddenModels: [{ providerInstanceId: ids.instance, modelId: "gpt-5.2" }],
      version: 3,
    } as const;
    expect(decodeProviderDefaults(defaults)).toEqual(defaults);
    expect(
      decodeProviderDefaults({ permissionPersistence: "current-session", version: 0 }).hiddenModels,
    ).toBeUndefined();
  });

  it("rejects duplicate hidden model defaults and accepts them on updates", () => {
    const entry = { providerInstanceId: ids.instance, modelId: "gpt-5.2" } as const;
    expect(() =>
      decodeProviderDefaults({
        permissionPersistence: "current-session",
        hiddenModels: [entry, entry],
        version: 1,
      }),
    ).toThrow();
    const command = decodeProviderRegistryCommand({
      kind: "update-provider-defaults",
      expectedVersion: 2,
      permissionPersistence: "project-default",
      hiddenModels: [entry],
    });
    expect(command.kind).toBe("update-provider-defaults");
    if (command.kind === "update-provider-defaults") expect(command.hiddenModels).toEqual([entry]);
  });

  it("rejects duplicate or oversized agent-eligible model defaults", () => {
    const entry = { providerInstanceId: ids.instance, modelId: "gpt-5.2" } as const;
    expect(() =>
      decodeProviderDefaults({
        permissionPersistence: "current-session",
        agentEligibleModels: [entry, entry],
        version: 1,
      }),
    ).toThrow();
    expect(() =>
      decodeProviderDefaults({
        permissionPersistence: "current-session",
        agentEligibleModels: Array.from({ length: 17 }, (_, index) => ({
          providerInstanceId: ids.instance,
          modelId: `model-${index}`,
        })),
        version: 1,
      }),
    ).toThrow();
    expect(() =>
      decodeProviderDefaults({
        permissionPersistence: "current-session",
        agentEligibleModels: [{ ...entry, extra: true }],
        version: 1,
      }),
    ).toThrow();
  });

  it("accepts agent-eligible model defaults on the update-provider-defaults command", () => {
    const command = decodeProviderRegistryCommand({
      kind: "update-provider-defaults",
      expectedVersion: 2,
      permissionPersistence: "project-default",
      agentEligibleModels: [{ providerInstanceId: ids.instance, modelId: "gpt-5.2" }],
    });
    expect(command.kind).toBe("update-provider-defaults");
    if (command.kind === "update-provider-defaults") {
      expect(command.agentEligibleModels).toEqual([
        { providerInstanceId: ids.instance, modelId: "gpt-5.2" },
      ]);
    }
    expect(() =>
      decodeProviderRegistryCommand({
        kind: "update-provider-defaults",
        expectedVersion: 2,
        permissionPersistence: "project-default",
        agentEligibleModels: [
          { providerInstanceId: ids.instance, modelId: "gpt-5.2" },
          { providerInstanceId: ids.instance, modelId: "gpt-5.2" },
        ],
      }),
    ).toThrow();
  });

  it("decodes a versioned catalog snapshot with ordering and invalidation state", () => {
    const snapshot = {
      instanceId: ids.instance,
      version: 1,
      models: [],
      manualModelOrder: ["manual-model"],
      invalidated: false,
      updatedAt: occurredAt,
    } as const;

    expect(providerContracts.decodeProviderCatalogSnapshot(snapshot)).toEqual(snapshot);
    expect(() =>
      providerContracts.decodeProviderCatalogSnapshot({
        ...snapshot,
        manualModelOrder: ["manual-model", "manual-model"],
      }),
    ).toThrow();
    const model = {
      id: "duplicate-model",
      displayName: "Duplicate model",
      source: "discovered",
      verification: "verified",
      reasoning: "unavailable",
      inputModalities: ["text"],
      options: [],
    } as const;
    expect(() =>
      providerContracts.decodeProviderCatalogSnapshot({
        ...snapshot,
        models: [model, model],
      }),
    ).toThrow();
  });

  it("allows two provider instances to expose the same model ID without collision", () => {
    const sharedModel = {
      id: "shared-model",
      displayName: "Shared model",
      source: "discovered",
      verification: "verified",
      reasoning: "supported",
      inputModalities: ["text"],
      options: [],
    } as const;
    const first = providerContracts.decodeProviderCatalogSnapshot({
      instanceId: "00000000-0000-4000-8000-000000000201",
      version: 1,
      models: [sharedModel],
      manualModelOrder: [],
      invalidated: false,
      updatedAt: occurredAt,
    });
    const second = providerContracts.decodeProviderCatalogSnapshot({
      instanceId: "00000000-0000-4000-8000-000000000202",
      version: 1,
      models: [sharedModel],
      manualModelOrder: [],
      invalidated: false,
      updatedAt: occurredAt,
    });

    expect(first.models[0]?.id).toBe("shared-model");
    expect(second.models[0]?.id).toBe("shared-model");
    expect(first.instanceId).not.toBe(second.instanceId);
    expect(
      providerContracts.decodeProviderRegistrySnapshot({
        instances: [],
        defaults: { permissionPersistence: "current-session", version: 0 },
        observedStates: [],
        catalogs: [first, second],
      }),
    ).toMatchObject({ catalogs: [first, second] });
  });

  it.each(["supported", "unsupported", "unavailable"] as const)(
    "decodes %s capability support",
    (support) => {
      expect(Schema.decodeUnknownSync(ProviderCapabilitySupport)(support)).toBe(support);
    },
  );

  it("decodes normalized models and rejects retained provider payloads", () => {
    const model = {
      id: "octant-normalized-model",
      displayName: "Normalized model",
      source: "discovered",
      verification: "verified",
      contextLimit: 128_000,
      reasoning: "supported",
      inputModalities: ["text", "image"],
      options: [
        {
          id: "reasoning-effort",
          displayName: "Reasoning effort",
          kind: "selection",
          values: ["low", "medium", "high"],
        },
      ],
    } as const;

    expect(decodeProviderModel(model)).toEqual(model);
    expect(() => decodeProviderModel({ ...model, verification: "unverified" })).toThrow();
    expect(
      decodeProviderModel({ ...model, source: "manual", verification: "unverified" }),
    ).toMatchObject({ source: "manual", verification: "unverified" });
    expect(() => decodeProviderModel({ ...model, raw: { providerID: "private" } })).toThrow();
    expect(() => decodeProviderModel({ ...model, inputModalities: ["text", "text"] })).toThrow();
    expect(() =>
      decodeProviderModel({ ...model, inputModalities: ["text", "executable"] }),
    ).toThrow();
    expect(() => decodeProviderModel({ ...model, inputModalities: [] })).toThrow();
  });

  it("carries normalized model configuration choices without provider payloads or duplicate axes", () => {
    const model = {
      id: "paired-model",
      displayName: "Paired model",
      source: "discovered",
      verification: "verified",
      reasoning: "supported",
      inputModalities: ["text"],
      options: [],
      configuration: {
        family: "Fusion",
        choices: [
          { id: "lead", displayName: "Lead", value: "Frontier" },
          { id: "sidekick", displayName: "Sidekick", value: "Executor" },
        ],
      },
    };
    expect(decodeProviderModel(model)).toEqual(model);
    expect(() =>
      decodeProviderModel({ ...model, configuration: { ...model.configuration, raw: {} } }),
    ).toThrow();
    expect(() =>
      decodeProviderModel({
        ...model,
        configuration: {
          family: "Fusion",
          choices: [model.configuration.choices[0], model.configuration.choices[0]],
        },
      }),
    ).toThrow();
  });

  it("keeps image input a driver-reported tri-state that defaults to absent", () => {
    const model = {
      id: "image-capable-model",
      displayName: "Image-capable model",
      source: "discovered",
      verification: "verified",
      reasoning: "unsupported",
      inputModalities: ["text"],
      options: [],
    } as const;

    // A driver that reports nothing leaves the field absent: consumers must
    // normalize absence to "unknown" and never treat it as supported.
    expect(decodeProviderModel(model).imageInput).toBeUndefined();
    expect(decodeProviderModel({ ...model, imageInput: "supported" }).imageInput).toBe("supported");
    expect(decodeProviderModel({ ...model, imageInput: "unsupported" }).imageInput).toBe(
      "unsupported",
    );
    expect(decodeProviderModel({ ...model, imageInput: "unknown" }).imageInput).toBe("unknown");
    expect(() => decodeProviderModel({ ...model, imageInput: "probably" })).toThrow();
  });

  it("decodes model capability evidence, tool metadata, limits, and ordering hints", () => {
    const model = {
      id: "evidence-backed-model",
      displayName: "Evidence-backed model",
      source: "discovered",
      verification: "verified",
      orderHint: 2,
      contextLimit: 128_000,
      maxOutputTokens: 16_384,
      reasoning: "supported",
      toolCalling: "supported",
      parallelTools: "unsupported",
      structuredOutput: "supported",
      inputModalities: ["text"],
      options: [],
      capabilityEvidence: [
        {
          capability: "tool-calling",
          support: "supported",
          source: "endpoint-observation",
          confidence: "high",
          protocol: "responses",
          observedAt: occurredAt,
          invalidated: false,
        },
      ],
    } as const;

    expect(decodeProviderModel(model)).toEqual(model);
    expect(() => decodeProviderModel({ ...model, maxOutputTokens: 0 })).toThrow();
    expect(() =>
      decodeProviderModel({
        ...model,
        capabilityEvidence: [{ ...model.capabilityEvidence[0], source: "unreviewed" }],
      }),
    ).toThrow();
  });

  it("decodes bounded provider-neutral chat turn inputs without provider payload leakage", () => {
    const turn = {
      sessionId: ids.session,
      prompt: "Compare the attached image with current sources.",
      context: [
        { kind: "instructions", text: "Stay concise." },
        { kind: "user-message", text: "What did we decide?" },
        { kind: "assistant-message", text: "We chose the local-first path." },
        { kind: "project-memory", text: "The Project prefers explicit authority." },
        { kind: "work-item", text: "Verify provider context delivery." },
      ],
      attachments: [
        {
          attachmentId: "attachment-1",
          displayName: "diagram.png",
          mediaType: "image/png",
          bytes: new Uint8Array([1, 2, 3]),
        },
      ],
      tools: [
        {
          name: "octant_web_research",
          description: "Research the web with app-managed authority.",
          inputSchema: {
            type: "object",
            properties: { query: { type: "string" } },
            required: ["query"],
          },
        },
      ],
    } as const;

    expect(decodeProviderTurnInput(turn)).toEqual(turn);
    expect(JSON.stringify(turn)).not.toMatch(/codex|claude|openai|providerPayload/i);
    expect(() =>
      decodeProviderTurnInput({
        ...turn,
        attachments: [{ ...turn.attachments[0], providerPayload: { private: true } }],
      }),
    ).toThrow();
    expect(() => decodeProviderTurnInput({ ...turn, prompt: "" })).toThrow();
    expect(() =>
      decodeProviderTurnInput({
        ...turn,
        context: [{ kind: "provider-payload", text: "private" }],
      }),
    ).toThrow();
    expect(() =>
      decodeProviderTurnInput({
        ...turn,
        context: [{ kind: "instructions", text: "" }],
      }),
    ).toThrow();
    expect(() =>
      decodeProviderTurnInput({
        ...turn,
        context: Array.from({ length: 257 }, () => ({
          kind: "user-message",
          text: "bounded",
        })),
      }),
    ).toThrow();
    expect(() =>
      decodeProviderTurnInput({
        ...turn,
        attachments: Array.from({ length: 29 }, (_, index) => ({
          ...turn.attachments[0],
          attachmentId: `attachment-${index}`,
        })),
      }),
    ).toThrow();
    expect(() =>
      decodeProviderTurnInput({
        ...turn,
        tools: [{ ...turn.tools[0], description: "x".repeat(2_049) }],
      }),
    ).toThrow();
    expect(() =>
      decodeProviderTurnInput({
        ...turn,
        tools: Array.from({ length: MAX_PROVIDER_TOOLS + 1 }, (_, index) => ({
          ...turn.tools[0],
          name: `tool-${index}`,
        })),
      }),
    ).toThrow();
    expect(() =>
      decodeProviderTurnInput({
        ...turn,
        tools: [{ ...turn.tools[0], inputSchema: { ["x".repeat(129)]: true } }],
      }),
    ).toThrow();
    expect(() =>
      decodeProviderTurnInput({
        ...turn,
        tools: [{ ...turn.tools[0], inputSchema: { description: "x".repeat(4_097) } }],
      }),
    ).toThrow();
    expect(() =>
      decodeProviderTurnInput({
        ...turn,
        tools: [{ ...turn.tools[0], inputSchema: { values: Array(257).fill(null) } }],
      }),
    ).toThrow();
    expect(() =>
      decodeProviderTurnInput({
        ...turn,
        tools: [{ ...turn.tools[0], inputSchema: { value: undefined } }],
      }),
    ).toThrow();
    expect(() =>
      decodeProviderTurnInput({
        ...turn,
        tools: [
          {
            ...turn.tools[0],
            inputSchema: Object.fromEntries(
              Array.from({ length: 20 }, (_, index) => [`field-${index}`, "x".repeat(4_096)]),
            ),
          },
        ],
      }),
    ).toThrow();
    let deeplyNestedSchema: Record<string, unknown> = { value: true };
    for (let depth = 0; depth < 17; depth += 1) {
      deeplyNestedSchema = { nested: deeplyNestedSchema };
    }
    expect(() =>
      decodeProviderTurnInput({
        ...turn,
        tools: [{ ...turn.tools[0], inputSchema: deeplyNestedSchema }],
      }),
    ).toThrow();
    const cyclicSchema: Record<string, unknown> = {};
    cyclicSchema.self = cyclicSchema;
    expect(() =>
      decodeProviderTurnInput({
        ...turn,
        tools: [{ ...turn.tools[0], inputSchema: cyclicSchema }],
      }),
    ).toThrow();
  });

  it("decodes bounded provider tool answers without provider payload leakage", () => {
    const answer = {
      sessionId: ids.session,
      requestId: "tool-request-1",
      resultJson: JSON.stringify({ sources: [] }),
      isError: false,
    } as const;

    expect(decodeProviderToolAnswer(answer)).toEqual(answer);
    expect(() =>
      decodeProviderToolAnswer({ ...answer, providerPayload: { private: true } }),
    ).toThrow();
    expect(() => decodeProviderToolAnswer({ ...answer, requestId: "" })).toThrow();
    expect(() => decodeProviderToolAnswer({ ...answer, resultJson: "not-json" })).toThrow();
  });

  it("decodes capability observations without accepting raw diagnostics", () => {
    const observed = {
      instanceId: ids.instance,
      readiness: "ready",
      processState: "running",
      detectedVersion: "1.17.19",
      observedProtocol: "responses",
      credentialStatus: "stored",
      models: [],
      capabilities: {
        streaming: "supported",
        resume: "supported",
        interruption: "supported",
        approvals: "supported",
        userQuestions: "supported",
        reasoning: "supported",
        usage: "supported",
        toolActivity: "supported",
        fileChanges: "supported",
        diffs: "supported",
        taskProgress: "supported",
        nativeChildAgents: "unavailable",
        harnessAutoReview: "unsupported",
        nativeAttachments: "supported",
        nativeWebResearch: "unsupported",
        appManagedTools: "supported",
        citations: "supported",
      },
      observedAt: occurredAt,
    } as const;

    expect(decodeProviderObservedState(observed)).toEqual(observed);
    expect(decodeProviderProbeResult(observed)).toEqual(observed);
    expect(
      decodeProviderObservedState({
        ...observed,
        capabilities: { ...observed.capabilities, acpClientCapabilities: "supported" },
      }),
    ).toMatchObject({ capabilities: { acpClientCapabilities: "supported" } });
    // A driver that never mentions model switching still decodes; the host
    // reads the missing field as unsupported.
    expect(decodeProviderObservedState(observed).capabilities.modelSwitch).toBeUndefined();
    expect(
      decodeProviderObservedState({
        ...observed,
        capabilities: { ...observed.capabilities, modelSwitch: "supported" },
      }),
    ).toMatchObject({ capabilities: { modelSwitch: "supported" } });
    // Session compaction is reported for each mode, and absent reads as unsupported.
    expect(decodeProviderObservedState(observed).capabilities.sessionCompaction).toBeUndefined();
    const sessionCompaction = { chat: "unsupported", work: "unsupported", code: "supported" };
    expect(
      decodeProviderObservedState({
        ...observed,
        capabilities: { ...observed.capabilities, sessionCompaction },
      }).capabilities.sessionCompaction,
    ).toEqual(sessionCompaction);
    expect(() =>
      decodeProviderObservedState({
        ...observed,
        capabilities: { ...observed.capabilities, sessionCompaction: "supported" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderObservedState({ ...observed, rawDiagnostics: { port: 1234 } }),
    ).toThrow();
  });

  it("carries a runtime's integration and refuses one that claims tools without a transport or an unknown context fact", () => {
    const observed = {
      instanceId: ids.instance,
      readiness: "ready",
      processState: "stopped",
      models: [],
      capabilities: {
        streaming: "supported",
        resume: "supported",
        interruption: "supported",
        approvals: "supported",
        userQuestions: "supported",
        reasoning: "supported",
        usage: "supported",
        toolActivity: "supported",
        fileChanges: "supported",
        diffs: "supported",
        taskProgress: "supported",
        nativeChildAgents: "unavailable",
        harnessAutoReview: "unsupported",
        nativeAttachments: "supported",
        nativeWebResearch: "unsupported",
        appManagedTools: "supported",
        citations: "supported",
      },
      observedAt: occurredAt,
    } as const;
    const integration = {
      tools: { status: "available", transport: "session-mcp-bridge" },
      activity: { source: "session", observes: ["replies", "tool-calls"] },
      resume: "precise",
      context: { usage: "not-reported", compaction: "none" },
    } as const;

    expect(decodeProviderObservedState({ ...observed, integration })).toMatchObject({
      integration,
    });
    expect(
      decodeProviderObservedState({
        ...observed,
        integration: {
          tools: { status: "unavailable", reason: "no-transport" },
          activity: { source: "none" },
          resume: "none",
          context: { usage: "not-confirmed", compaction: "octant" },
        },
      }).integration?.tools,
    ).toEqual({ status: "unavailable", reason: "no-transport" });
    expect(() =>
      decodeProviderObservedState({
        ...observed,
        integration: { ...integration, tools: { status: "available" } },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderObservedState({
        ...observed,
        integration: { ...integration, activity: { source: "screen" } },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderObservedState({
        ...observed,
        integration: { ...integration, resume: "maybe" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderObservedState({
        ...observed,
        integration: { ...integration, context: { usage: "estimated", compaction: "none" } },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderObservedState({
        ...observed,
        integration: { ...integration, context: undefined },
      }),
    ).toThrow();
  });
});

describe("provider model option values", () => {
  it("decodes bounded option-id to value records and rejects oversized ones", () => {
    expect(decodeProviderModelOptionValues({})).toEqual({});
    expect(decodeProviderModelOptionValues({ effort: "high" })).toEqual({ effort: "high" });
    expect(() => decodeProviderModelOptionValues({ effort: "" })).toThrow();
    expect(() => decodeProviderModelOptionValues({ "": "high" })).toThrow();
    expect(() =>
      decodeProviderModelOptionValues(
        Object.fromEntries(
          Array.from(
            { length: providerContracts.MAX_PROVIDER_MODEL_OPTION_VALUES + 1 },
            (_, index) => [`option-${index}`, "value"],
          ),
        ),
      ),
    ).toThrow();
  });
});

describe("provider runtime contracts", () => {
  const common = {
    instanceId: ids.instance,
    sessionId: ids.session,
    sequence: 1,
    correlationId: ids.correlation,
    occurredAt,
  } as const;

  it.each([
    { kind: "text-delta", text: "Hello" },
    { kind: "reasoning-delta", text: "Consider" },
    { kind: "tool-start", toolCallId: "tool-1", toolName: "read" },
    {
      kind: "outside-content-read",
      toolCallId: "tool-2",
      toolName: "webSearch",
      source: "web-search",
      target: "release notes",
    },
    {
      kind: "outside-content-read",
      toolCallId: "tool-3",
      toolName: "WebFetch",
      source: "web-fetch",
    },
    {
      kind: "outside-content-read",
      toolCallId: "tool-4",
      toolName: "web_search",
      source: "hosted-tool",
    },
    { kind: "tool-progress", toolCallId: "tool-1", message: "Reading" },
    { kind: "tool-success", toolCallId: "tool-1", summary: "Read file" },
    { kind: "tool-failure", toolCallId: "tool-1", message: "Denied" },
    { kind: "usage", inputTokens: 10, outputTokens: 4 },
    {
      kind: "usage",
      inputTokens: 10,
      outputTokens: 4,
      contextTokens: 120_000,
      autoCompactThreshold: 167_000,
    },
    {
      kind: "usage",
      inputTokens: 10,
      outputTokens: 4,
      requestStartedAt: "2026-07-23T10:00:00.000Z",
    },
    {
      kind: "rate-limit-bucket",
      bucket: "requests",
      limit: 1000,
      remaining: 999,
      resetsAt: "2026-07-15T10:01:00.000Z",
    },
    { kind: "retrying", attempt: 2, maxAttempts: 5, delayMs: 4000, reason: "unavailable" },
    { kind: "file-change", path: "src/index.ts", change: "modified" },
    { kind: "diff", diff: "@@ -1 +1 @@" },
    { kind: "task-progress", taskId: "task-1", status: "in-progress", summary: "Working" },
    {
      kind: "child-agent-activity",
      childAgentId: "agent-1",
      status: "running",
      summary: "Checking",
    },
    {
      kind: "approval-request",
      requestId: "approval-1",
      action: "write-file",
      description: "Update src/index.ts",
    },
    {
      kind: "user-input-request",
      requestId: "input-1",
      prompt: "Choose a target",
      options: [{ label: "A" }, { label: "B", description: "The second target" }],
      questionIndex: 1,
      questionCount: 2,
    },
    { kind: "interrupted", message: "Stopped by user" },
    { kind: "waiting", message: "Provider must reconnect" },
    {
      kind: "failed",
      failure: { category: "provider-failed", message: "Provider stopped" },
    },
    {
      kind: "completed",
      resumeCursor: { driverKind: "opencode", value: "opaque-session-reference" },
    },
    {
      kind: "completed",
      resumeCursor: { driverKind: "codex", value: "opaque-thread-id" },
    },
    {
      kind: "completed",
      stopReason: "max-tokens",
    },
    {
      kind: "completed",
      stopReason: "content-filter",
    },
    {
      kind: "tool-request",
      requestId: "tool-request-1",
      toolName: "octant_web_research",
      inputJson: JSON.stringify({ query: "current sources" }),
    },
    {
      kind: "citation",
      citationId: "citation-1",
      sourceTitle: "Example source",
      sourceUrl: "https://example.com/source",
      snippet: "A normalized snippet.",
    },
    {
      kind: "research-started",
      researchId: "research-1",
      query: "current sources",
      backend: "provider-native",
    },
    {
      kind: "research-completed",
      researchId: "research-1",
      sourceCount: 1,
    },
    {
      kind: "context-compacted",
      trigger: "requested",
      tokensBefore: 48_000,
      tokensAfter: 6_000,
    },
    { kind: "context-compacted", trigger: "automatic" },
  ] as const)("decodes a strict $kind event", (event) => {
    expect(decodeProviderRuntimeEvent({ ...common, ...event })).toMatchObject(event);
    expect(() =>
      decodeProviderRuntimeEvent({ ...common, ...event, providerPayload: { private: true } }),
    ).toThrow();
  });

  it("says it can keep a call for the session only where it keeps one", () => {
    const ask = {
      ...common,
      kind: "approval-request",
      requestId: "approval-1",
      action: "write-file",
      description: "Update src/index.ts",
    } as const;
    for (const sessionAnswer of ["offered", "only"] as const)
      expect(decodeProviderRuntimeEvent({ ...ask, sessionAnswer })).toMatchObject({
        sessionAnswer,
      });
    expect(decodeProviderRuntimeEvent(ask)).not.toHaveProperty("sessionAnswer");
    expect(() => decodeProviderRuntimeEvent({ ...ask, sessionAnswer: "always" })).toThrow();
  });

  it("carries a published page only as a plain https address, never a script or credentialed link", () => {
    const success = {
      ...common,
      kind: "tool-success",
      toolCallId: "tool-1",
      summary: "Published to claude.ai.",
    } as const;
    const page = { url: "https://claude.ai/artifact/abc123", title: "Quarterly report" };
    expect(decodeProviderRuntimeEvent({ ...success, published: page })).toMatchObject({
      published: page,
    });
    for (const url of [
      "javascript:alert(1)",
      "http://claude.ai/artifact/abc123",
      "https://person:secret@claude.ai/artifact/abc123",
      `https://claude.ai/${"a".repeat(2_048)}`,
    ]) {
      expect(() => decodeProviderRuntimeEvent({ ...success, published: { url } })).toThrow();
    }
    expect(() =>
      decodeProviderRuntimeEvent({ ...success, published: { ...page, html: "<script>" } }),
    ).toThrow();
    // The host's snapshot of the published file is bounded and only HTML or Markdown.
    const snapshot = { format: "html", content: "<h1>Report</h1>" } as const;
    expect(
      decodeProviderRuntimeEvent({ ...success, published: { ...page, snapshot } }),
    ).toMatchObject({ published: { snapshot } });
    for (const refused of [
      { format: "html", content: "a".repeat(MAX_THREAD_PUBLISHED_SNAPSHOT_BYTES + 1) },
      { format: "pdf", content: "%PDF" },
      { format: "markdown", content: "" },
    ]) {
      expect(() =>
        decodeProviderRuntimeEvent({ ...success, published: { ...page, snapshot: refused } }),
      ).toThrow();
    }
  });

  it("refuses an outside-content read of an unknown source or with an unbounded target", () => {
    const read = {
      ...common,
      kind: "outside-content-read",
      toolCallId: "tool-1",
      toolName: "webSearch",
    } as const;
    expect(() => decodeProviderRuntimeEvent({ ...read, source: "shell" })).toThrow();
    expect(() =>
      decodeProviderRuntimeEvent({ ...read, source: "web-search", target: "q".repeat(1_025) }),
    ).toThrow();
  });

  it("refuses a completed event whose stop reason is not one Octant normalizes", () => {
    expect(() =>
      decodeProviderRuntimeEvent({
        ...common,
        kind: "completed",
        stopReason: "end_turn",
      }),
    ).toThrow();
  });

  it.each([0, -1, 0.835, Number.NaN])(
    "refuses a usage event whose compaction point is %s tokens",
    (autoCompactThreshold) => {
      expect(() =>
        decodeProviderRuntimeEvent({
          ...common,
          kind: "usage",
          inputTokens: 10,
          outputTokens: 4,
          autoCompactThreshold,
        }),
      ).toThrow();
    },
  );

  it("carries what fills the window on a usage event, with how exact each part is", () => {
    const event = {
      ...common,
      kind: "usage",
      inputTokens: 10,
      outputTokens: 4,
      contextTokens: 36_000,
      contextBreakdown: {
        parts: [
          { kind: "system-prompt", tokens: 142, accuracy: "provider-reported" },
          { kind: "mcp-tools", tokens: 900, accuracy: "provider-reported", count: 12 },
          { kind: "octant-tools", tokens: 410, accuracy: "conservative-heuristic", count: 5 },
        ],
        deferred: [{ kind: "system-tools", count: 14 }, { kind: "mcp-tools" }],
      },
    } as const;
    expect(decodeProviderRuntimeEvent(event)).toMatchObject({
      contextBreakdown: event.contextBreakdown,
    });
  });

  it.each([
    ["a kind no surface names", { kind: "dreams", tokens: 1, accuracy: "provider-reported" }],
    ["a fractional token count", { kind: "skills", tokens: 1.5, accuracy: "provider-reported" }],
    ["a negative token count", { kind: "skills", tokens: -1, accuracy: "provider-reported" }],
    ["an accuracy nobody defined", { kind: "skills", tokens: 1, accuracy: "guess" }],
    ["a part without its accuracy", { kind: "skills", tokens: 1 }],
    [
      "a field the contract does not know",
      { kind: "skills", tokens: 1, accuracy: "provider-reported", path: "/x" },
    ],
  ])("refuses a context breakdown with %s", (_name, part) => {
    expect(() =>
      decodeProviderRuntimeEvent({
        ...common,
        kind: "usage",
        inputTokens: 10,
        outputTokens: 4,
        contextBreakdown: { parts: [part] },
      }),
    ).toThrow();
  });

  it("carries what the runtime keeps of each turn's prompt and whether Octant counted what it sent", () => {
    const event = {
      ...common,
      kind: "usage",
      inputTokens: 10,
      outputTokens: 4,
      promptRetention: "compacted",
      contextBreakdown: {
        parts: [
          { kind: "octant-instructions", tokens: 200, accuracy: "conservative-heuristic" },
          { kind: "attachments", tokens: 1_600, accuracy: "conservative-heuristic" },
        ],
        sentContext: { status: "uncounted", reason: "compacted" },
      },
    } as const;
    expect(decodeProviderRuntimeEvent(event)).toMatchObject(event);
    expect(() => decodeProviderRuntimeEvent({ ...event, promptRetention: "forgotten" })).toThrow();
    expect(() =>
      decodeProviderRuntimeEvent({
        ...event,
        contextBreakdown: { parts: [], sentContext: { status: "uncounted" } },
      }),
    ).toThrow();
  });

  it("refuses a deferred part that claims a share of the window", () => {
    expect(() =>
      decodeProviderRuntimeEvent({
        ...common,
        kind: "usage",
        inputTokens: 10,
        outputTokens: 4,
        contextBreakdown: { parts: [], deferred: [{ kind: "mcp-tools", count: 3, tokens: 900 }] },
      }),
    ).toThrow();
  });

  it("refuses a rate-limit bucket whose remaining count exceeds its limit", () => {
    expect(() =>
      decodeProviderRuntimeEvent({
        ...common,
        kind: "rate-limit-bucket",
        bucket: "tokens",
        limit: 10,
        remaining: 11,
      }),
    ).toThrow();
  });

  it("refuses a retry notice for an attempt past the last one", () => {
    expect(() =>
      decodeProviderRuntimeEvent({
        ...common,
        kind: "retrying",
        attempt: 6,
        maxAttempts: 5,
        delayMs: 500,
        reason: "unavailable",
      }),
    ).toThrow();
  });

  it("rejects malformed normalized tool JSON and non-HTTP citation URLs", () => {
    expect(() =>
      decodeProviderRuntimeEvent({
        ...common,
        kind: "tool-request",
        requestId: "tool-request-1",
        toolName: "octant_web_research",
        inputJson: "not-json",
      }),
    ).toThrow();
    expect(() =>
      decodeProviderRuntimeEvent({
        ...common,
        kind: "citation",
        citationId: "citation-1",
        sourceTitle: "Unsafe source",
        sourceUrl: "javascript:alert(1)",
      }),
    ).toThrow();
  });

  it("keeps resume state opaque", () => {
    expect(() =>
      decodeProviderRuntimeEvent({
        ...common,
        kind: "completed",
        resumeCursor: {
          driverKind: "opencode",
          value: "opaque-session-reference",
          providerSessionId: "must-not-cross-the-boundary",
        },
      }),
    ).toThrow();
  });

  it.each([
    "unavailable",
    "unauthenticated",
    "unsupported",
    "unauthorized",
    "interrupted",
    "stale-resume",
    "invalid-configuration",
    "protocol",
    "rate-limited",
    "provider-failed",
  ] as const)("decodes the %s failure category", (category) => {
    expect(decodeProviderFailure({ category, message: "Actionable failure" })).toEqual({
      category,
      message: "Actionable failure",
    });
  });

  it("decodes bounded provider process diagnostics without accepting raw output", () => {
    const diagnostic = {
      stage: "version-check",
      kind: "version-mismatch",
      exitCode: 78,
      signal: "SIGTERM",
      detectedVersion: "18.0.10",
      supportedVersion: "17.2.1",
      stderrContext: "Provider reported an incompatible installed version.",
    } as const;

    expect(
      decodeProviderFailure({
        category: "incompatible",
        message: "The installed provider version is incompatible.",
        diagnostic,
      }),
    ).toMatchObject({ diagnostic });
    expect(() =>
      decodeProviderFailure({
        category: "provider-failed",
        message: "Provider failed.",
        diagnostic: { ...diagnostic, rawStderr: "secret-token-value" },
      }),
    ).toThrow();
    expect(() =>
      decodeProviderFailure({
        category: "provider-failed",
        message: "Provider failed.",
        diagnostic: { ...diagnostic, stderrContext: "/Users/example/private.txt" },
      }),
    ).toThrow();
  });

  it("rejects arbitrary private prose in provider diagnostics", () => {
    expect(() =>
      decodeProviderFailure({
        category: "provider-failed",
        message: "Provider failed.",
        diagnostic: {
          stage: "update",
          kind: "exited",
          stderrContext: "Customer Alice private project Acme",
        },
      }),
    ).toThrow();
  });

  it("decodes bounded retry timing only", () => {
    expect(
      decodeProviderFailure({
        category: "rate-limited",
        message: "Retry later",
        retryAfterMs: 3_600_000,
      }),
    ).toEqual({ category: "rate-limited", message: "Retry later", retryAfterMs: 3_600_000 });
    expect(() =>
      decodeProviderFailure({ category: "rate-limited", message: "Retry later", retryAfterMs: 0 }),
    ).toThrow();
    expect(() =>
      decodeProviderFailure({
        category: "rate-limited",
        message: "Retry later",
        retryAfterMs: 3_600_001,
      }),
    ).toThrow();
  });

  it("decodes a closed Octant-authored probe refusal reason without accepting free-form driver text", () => {
    expect(
      decodeProviderFailure({
        category: "incompatible",
        message: "private provider diagnostic",
        reason: "runtime-incompatible",
        diagnostic: {
          stage: "model-discovery",
          kind: "version-mismatch",
          detectedVersion: "0.0.0-beta-18721",
        },
      }),
    ).toMatchObject({
      category: "incompatible",
      reason: "runtime-incompatible",
      diagnostic: { detectedVersion: "0.0.0-beta-18721" },
    });
    expect(() =>
      decodeProviderFailure({
        category: "incompatible",
        message: "private provider diagnostic",
        reason: "OpenCode 2 preview is discovery-only",
      }),
    ).toThrow();
  });

  it("decodes thread and draft provider mention requests and project-scoped mentions strictly", () => {
    const threadId = "80000000-0000-4000-8000-000000000440";
    const projectId = "80000000-0000-4000-8000-000000000441";
    expect(decodeThreadNativeSetupRequest({ kind: "mentions", threadId, mode: "code" })).toEqual({
      kind: "mentions",
      threadId,
      mode: "code",
    });
    expect(
      decodeThreadNativeSetupRequest({
        kind: "draft-mentions",
        projectId,
        mode: "work",
        providerInstanceId: ids.instance,
      }),
    ).toMatchObject({ kind: "draft-mentions", projectId, mode: "work" });
    expect(() =>
      decodeThreadNativeSetupRequest({ kind: "mentions", threadId, mode: "chat" }),
    ).toThrow();
    expect(
      decodeThreadProviderMentionsResult({
        mentions: [
          { kind: "skill", name: "local", scope: "project", description: "Deploy" },
          { kind: "skill", name: "tidy" },
          { kind: "plugin", name: "docs", scope: "account" },
        ],
      }),
    ).toEqual({
      mentions: [
        { kind: "skill", name: "local", scope: "project", description: "Deploy" },
        { kind: "skill", name: "tidy" },
        { kind: "plugin", name: "docs", scope: "account" },
      ],
    });
    expect(() =>
      decodeThreadProviderMentionsResult({
        mentions: [{ kind: "skill", name: "local", scope: "repo" }],
      }),
    ).toThrow();
  });

  it("accepts POSIX and Windows absolute paths for provider binaries and account directories while refusing invalid paths", () => {
    const pi = {
      id: ids.instance,
      displayName: "Pi local",
      driverKind: "pi",
      configuration: { kind: "pi-rpc", binaryPath: "/opt/homebrew/bin/pi" },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;
    const codex = {
      id: ids.instance,
      displayName: "Codex local",
      driverKind: "codex",
      configuration: { kind: "codex-cli", binaryPath: "/opt/homebrew/bin/codex" },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;
    const claude = {
      id: ids.instance,
      displayName: "Claude local",
      driverKind: "claude",
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/opt/homebrew/bin/claude",
        authentication: "subscription",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    } as const;

    for (const binaryPath of [
      "/opt/homebrew/bin/pi",
      "C:\\Users\\example\\.local\\bin\\pi.exe",
      "C:/Program Files/Pi/pi.exe",
      "\\\\fileserver\\tools\\bin\\pi.exe",
    ]) {
      expect(
        decodeProviderInstance({ ...pi, configuration: { ...pi.configuration, binaryPath } }),
      ).toMatchObject({ configuration: { binaryPath } });
      expect(
        decodeProviderInstance({
          id: ids.instance,
          displayName: "Added local agent",
          driverKind: "acp-agent",
          configuration: {
            kind: "acp-agent",
            source: { kind: "local", command: binaryPath },
            args: [],
            install: { executable: binaryPath, integrity: "local-command" },
            trusted: true,
          },
          enabled: true,
          environmentPolicy: "inherit-host",
          version: 1,
          createdAt: occurredAt,
          updatedAt: occurredAt,
        }),
      ).toMatchObject({ configuration: { source: { command: binaryPath } } });
    }

    const invalidAbsolutePaths = [
      "",
      "   ",
      "bin/pi",
      "./pi",
      "..\\bin\\pi.exe",
      "C:",
      "C:\\",
      "C:/",
      "C:\\\\",
      "C:bin\\pi.exe",
      "\\bin\\pi.exe",
      "\\\\",
      "\\\\server",
      "\\\\server\\",
      "\\\\?\\C:\\tools\\pi.exe",
      "\\\\.\\pipe\\pi",
      "/usr/bin\0/pi",
      "C:\\tools\\pi\0.exe",
    ];
    for (const binaryPath of invalidAbsolutePaths) {
      expect(() =>
        decodeProviderInstance({ ...pi, configuration: { ...pi.configuration, binaryPath } }),
      ).toThrow();
    }

    for (const codexHome of [
      "/Users/example/.codex-accounts/work",
      "C:\\Users\\example\\.codex-accounts\\work",
      "C:/Users/example/.codex-accounts/work",
      "\\\\fileserver\\profiles\\.codex-accounts\\work",
    ]) {
      expect(
        decodeProviderInstance({ ...codex, configuration: { ...codex.configuration, codexHome } }),
      ).toMatchObject({ configuration: { codexHome } });
    }
    for (const codexHome of [
      ...invalidAbsolutePaths,
      "/Users/example/.codex/auth.json",
      "/Users/example/.codex/.auth.json",
      "C:\\Users\\example\\.codex\\auth.json",
      "C:\\Users\\example\\.codex\\AUTH.JSON\\\\",
      "C:/Users/example/.codex/.auth.json//",
      "\\\\fileserver\\profiles\\.codex\\.auth.json",
    ]) {
      expect(() =>
        decodeProviderInstance({ ...codex, configuration: { ...codex.configuration, codexHome } }),
      ).toThrow();
    }

    for (const configDirectory of [
      "/Users/example/.claude-accounts/work",
      "C:\\Users\\example\\.claude-accounts\\work",
      "C:/Users/example/.claude-accounts/work",
      "\\\\fileserver\\profiles\\.claude-accounts\\work",
    ]) {
      expect(
        decodeProviderInstance({
          ...claude,
          configuration: { ...claude.configuration, configDirectory },
        }),
      ).toMatchObject({ configuration: { configDirectory } });
    }
    for (const configDirectory of [
      ...invalidAbsolutePaths,
      "/Users/example/.claude/.credentials.json",
      "C:\\Users\\example\\.claude\\.credentials.json",
      "C:\\Users\\example\\.claude\\.CREDENTIALS.JSON\\\\",
      "C:/Users/example/.claude/.credentials.json//",
      "\\\\fileserver\\profiles\\.claude\\.credentials.json",
    ]) {
      expect(() =>
        decodeProviderInstance({
          ...claude,
          configuration: { ...claude.configuration, configDirectory },
        }),
      ).toThrow();
    }
  });

  it("decodes structured provider-proposed plans on exit-plan level-change approvals and rejects malformed proposals", () => {
    const validEvent = {
      kind: "approval-request",
      instanceId: ids.instance,
      sessionId: ids.session,
      correlationId: ids.correlation,
      sequence: 4,
      occurredAt,
      requestId: "req-plan-1",
      action: "ExitPlanMode",
      description: "Approve the proposed plan before leaving Plan.",
      levelChange: {
        kind: "exit-plan",
        structuredPlan: {
          title: "Roll out structured plan approval",
          steps: [
            {
              title: "Add structuredPlan to ProviderLevelChangeRequest",
              rationale: "Carries a validated step list into ThreadPlan.",
            },
            { title: "Verify approval card transition and feedback" },
          ],
        },
      },
    } as const;
    expect(decodeProviderRuntimeEvent(validEvent)).toEqual(validEvent);

    expect(() =>
      decodeProviderRuntimeEvent({
        ...validEvent,
        levelChange: {
          kind: "exit-plan",
          structuredPlan: {
            title: "Empty plan",
            steps: [],
          },
        },
      }),
    ).toThrow();

    expect(() =>
      decodeProviderRuntimeEvent({
        ...validEvent,
        levelChange: {
          kind: "exit-plan",
          structuredPlan: {
            title: "Plan with extra status claim",
            steps: [{ title: "Step", status: "done" }],
          },
        },
      }),
    ).toThrow();
  });
});
