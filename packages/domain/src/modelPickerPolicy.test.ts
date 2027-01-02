import {
  decodeProviderInstance,
  decodeProviderModel,
  decodeProviderModelId,
  type ProviderInstance,
  type ProviderModel,
  type ProviderObservedState,
  type UtcTimestamp,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  buildModelPickerGroups,
  chosenModelWaits,
  driverLabel,
  endpointHostOf,
  filterModelPickerGroups,
  findPickerModel,
  modelBadges,
  modelCatalog,
  pickerCatalogs,
  pickerGroupCarriesAppManagedTools,
  startedConversationPickerGroups,
  startedCheckoutThreadPickerGroups,
  startedThreadPickerGroups,
  type ModelPickerInput,
} from "./modelPickerPolicy";
import { isDraftSelectionSelectable, resolveDraftProviderSelection } from "./modelPickerPolicy";
import { modelCanTakeDelegatedWork } from "./modelPickerPolicy";

const now = "2026-07-21T10:00:00.000Z" as UtcTimestamp;

function openAiInstance(overrides: {
  id: string;
  displayName: string;
  baseUrl?: string;
  enabled?: boolean;
  manualModelIds?: string[];
}): ProviderInstance {
  return decodeProviderInstance({
    id: overrides.id,
    displayName: overrides.displayName,
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: overrides.baseUrl ?? "https://gateway.example/v1/",
      authentication: "none",
      protocol: "responses",
      manualModelIds: overrides.manualModelIds ?? [],
    },
    enabled: overrides.enabled ?? true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function codexInstance(id: string, displayName: string, enabled = true): ProviderInstance {
  return decodeProviderInstance({
    id,
    displayName,
    driverKind: "codex",
    configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" },
    enabled,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function openAiImageInstance(id: string, displayName: string): ProviderInstance {
  return decodeProviderInstance({
    id,
    displayName,
    driverKind: "openai-image",
    configuration: {
      kind: "openai-image-http",
      modelAllowlist: ["gpt-image-2"],
      defaultModel: "gpt-image-2",
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function geminiImageInstance(id: string, displayName: string): ProviderInstance {
  return decodeProviderInstance({
    id,
    displayName,
    driverKind: "gemini-native-image",
    configuration: {
      kind: "gemini-native-image-http",
      modelAllowlist: ["gemini-3.1-flash-image"],
      defaultModel: "gemini-3.1-flash-image",
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function bflImageInstance(id: string, displayName: string): ProviderInstance {
  return decodeProviderInstance({
    id,
    displayName,
    driverKind: "bfl-image",
    configuration: {
      kind: "bfl-image-http",
      modelAllowlist: ["flux-pro-1.1"],
      defaultModel: "flux-pro-1.1",
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function ideogramImageInstance(id: string, displayName: string): ProviderInstance {
  return decodeProviderInstance({
    id,
    displayName,
    driverKind: "ideogram-image",
    configuration: {
      kind: "ideogram-image-http",
      modelAllowlist: ["ideogram-v3"],
      defaultModel: "ideogram-v3",
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function foundryInstance(id: string, displayName: string): ProviderInstance {
  return decodeProviderInstance({
    id,
    displayName,
    driverKind: "azure-foundry",
    configuration: {
      kind: "azure-foundry-openai-http",
      baseUrl: "https://foundry.example.openai.azure.com/openai/v1/",
      authentication: "api-key",
      protocol: "responses",
      manualModelIds: ["deployment-a"],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function model(
  input: Omit<Partial<ProviderModel>, "id"> & {
    id: string;
    displayName: string;
  },
): ProviderModel {
  return decodeProviderModel({
    source: "discovered",
    verification: "verified",
    reasoning: "unavailable",
    inputModalities: ["text"],
    options: [],
    ...input,
  });
}

function observed(
  instanceId: string,
  models: ReadonlyArray<ProviderModel>,
  overrides: Partial<ProviderObservedState> = {},
): ProviderObservedState {
  return {
    instanceId: instanceId as ProviderObservedState["instanceId"],
    readiness: "ready",
    processState: "running",
    models,
    capabilities: {
      streaming: "supported",
      resume: "unavailable",
      interruption: "supported",
      approvals: "supported",
      userQuestions: "supported",
      reasoning: "unavailable",
      usage: "supported",
      toolActivity: "supported",
      fileChanges: "unavailable",
      diffs: "unavailable",
      taskProgress: "supported",
      nativeChildAgents: "unavailable",
      harnessAutoReview: "unsupported",
      nativeAttachments: "unavailable",
      nativeWebResearch: "unavailable",
      appManagedTools: "supported",
      citations: "unavailable",
    },
    observedAt: now,
    ...overrides,
  } as ProviderObservedState;
}

function toolEvidence(support: "supported" | "unsupported" | "unavailable") {
  return [
    {
      capability: "tool-calling" as const,
      support,
      source: "endpoint-observation" as const,
      confidence: "high" as const,
      protocol: "responses" as const,
      observedAt: now,
      invalidated: false,
    },
  ];
}

function input(
  overrides: Partial<ModelPickerInput> & { instances: ReadonlyArray<ProviderInstance> },
): ModelPickerInput {
  return {
    observedByInstance: new Map(),
    mode: "chat",
    ...overrides,
  };
}

describe("model picker policy", () => {
  describe("driverLabel", () => {
    it("labels every driver kind without implying authority from branding", () => {
      expect(driverLabel("codex")).toBe("Codex");
      expect(driverLabel("claude")).toBe("Claude Code");
      expect(driverLabel("openai-compatible")).toBe("OpenAI-compatible HTTP");
      expect(driverLabel("anthropic-compatible")).toBe("Anthropic-compatible HTTP");
      expect(driverLabel("azure-foundry")).toBe("Azure AI Foundry");
      expect(driverLabel("openai-image")).toBe("OpenAI Image");
      expect(driverLabel("gemini-native-image")).toBe("Gemini Image");
      expect(driverLabel("bfl-image")).toBe("Black Forest Labs Image");
      expect(driverLabel("ideogram-image")).toBe("Ideogram Image");
      expect(driverLabel("ollama")).toBe("Ollama");
      expect(driverLabel("opencode")).toBe("OpenCode");
      expect(driverLabel("kimi-code")).toBe("Kimi Code ACP");
      expect(driverLabel("kilo")).toBe("Kilo ACP");
      expect(driverLabel("devin")).toBe("Devin ACP");
      expect(driverLabel("pi")).toBe("Pi RPC");
      expect(driverLabel("mistral-vibe")).toBe("Mistral Vibe ACP");
      expect(driverLabel("grok")).toBe("Grok Build ACP");
      expect(driverLabel("goose")).toBe("Goose ACP");
      expect(driverLabel("glm")).toBe("GLM Agent ACP");
      expect(driverLabel("gemini")).toBe("Gemini CLI ACP");
      expect(driverLabel("copilot")).toBe("GitHub Copilot ACP");
      expect(driverLabel("cline")).toBe("Cline ACP");
      expect(driverLabel("qwen")).toBe("Qwen Code ACP");
    });
  });

  describe("endpointHostOf", () => {
    it("extracts the host from HTTP provider base URLs", () => {
      expect(
        endpointHostOf(
          openAiInstance({
            id: "00000000-0000-4000-8000-000000000001",
            displayName: "A",
            baseUrl: "https://gateway.example/v1/",
          }),
        ),
      ).toBe("gateway.example");
    });
    it("returns undefined for CLI providers", () => {
      expect(
        endpointHostOf(codexInstance("00000000-0000-4000-8000-000000000002", "A")),
      ).toBeUndefined();
    });
  });

  describe("modelBadges", () => {
    it("emits a Tools badge only for verified tool-calling evidence", () => {
      const withTools = model({
        id: "t",
        displayName: "T",
        toolCalling: "supported",
        capabilityEvidence: toolEvidence("supported"),
      });
      const without = model({ id: "n", displayName: "N", toolCalling: "unavailable" });
      expect(modelBadges(withTools).some((b) => b.kind === "tools")).toBe(true);
      expect(modelBadges(without).some((b) => b.kind === "tools")).toBe(false);
    });
    it("emits a Vision badge when image input is supported", () => {
      const vision = model({ id: "v", displayName: "V", inputModalities: ["text", "image"] });
      expect(modelBadges(vision).some((b) => b.kind === "vision")).toBe(true);
    });
    it("emits a Reasoning badge when reasoning is supported", () => {
      const reasoning = model({ id: "r", displayName: "R", reasoning: "supported" });
      expect(modelBadges(reasoning).some((b) => b.kind === "reasoning")).toBe(true);
    });
    it("emits a context-limit badge when a context limit is present", () => {
      const ctx = model({ id: "c", displayName: "C", contextLimit: 128_000 });
      const badge = modelBadges(ctx).find((b) => b.kind === "context-limit");
      expect(badge).toBeDefined();
      expect(badge?.label).toContain("128");
    });
    it("keeps badges sparse and never invents capabilities", () => {
      const plain = model({ id: "p", displayName: "P" });
      expect(modelBadges(plain)).toEqual([]);
    });
  });

  describe("buildModelPickerGroups", () => {
    it("groups models by provider instance in explicit user order", () => {
      const zulu = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "Zulu gateway",
      });
      const alpha = openAiInstance({
        id: "00000000-0000-4000-8000-000000000102",
        displayName: "Alpha gateway",
      });
      const observedByInstance = new Map([
        [zulu.id, observed(zulu.id, [model({ id: "z1", displayName: "Z1" })])],
        [alpha.id, observed(alpha.id, [model({ id: "a1", displayName: "A1" })])],
      ]);
      const groups = buildModelPickerGroups(
        input({
          instances: [zulu, alpha],
          observedByInstance,
          providerOrder: [alpha.id, zulu.id],
        }),
      );
      expect(groups.map((g) => g.instance.displayName)).toEqual(["Alpha gateway", "Zulu gateway"]);
    });

    it("falls back to natural ordering when no provider order is set", () => {
      const zulu = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "Zulu gateway",
      });
      const alpha = openAiInstance({
        id: "00000000-0000-4000-8000-000000000102",
        displayName: "Alpha gateway",
      });
      const observedByInstance = new Map([
        [zulu.id, observed(zulu.id, [model({ id: "z1", displayName: "Z1" })])],
        [alpha.id, observed(alpha.id, [model({ id: "a1", displayName: "A1" })])],
      ]);
      const groups = buildModelPickerGroups(
        input({ instances: [zulu, alpha], observedByInstance }),
      );
      expect(groups.map((g) => g.instance.displayName)).toEqual(["Alpha gateway", "Zulu gateway"]);
    });

    it("keeps a historical selection visible without offering a retired driver's cached models", () => {
      const instance = decodeProviderInstance({
        ...openAiInstance({ id: "00000000-0000-4000-8000-000000000201", displayName: "Legacy" }),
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
          modelIds: ["m"],
        },
      });
      const stale = input({
        instances: [instance],
        observedByInstance: new Map([
          [instance.id, observed(instance.id, [model({ id: "m", displayName: "M" })])],
        ]),
      });
      expect(buildModelPickerGroups(stale)).toEqual([]);
      const modelId = decodeProviderModelId("m");
      expect(
        buildModelPickerGroups({
          ...stale,
          currentSelection: { providerInstanceId: instance.id, modelId },
        }),
      ).toMatchObject([
        {
          readiness: "unavailable",
          sections: [],
          unavailableCurrent: { model: { id: modelId }, toolCapable: false },
        },
      ]);
    });

    it("omits image profiles from every Chat, Work, and Code picker", () => {
      const chat = openAiInstance({
        id: "00000000-0000-4000-8000-000000000201",
        displayName: "Chat gateway",
      });
      const openAiImage = openAiImageInstance("00000000-0000-4000-8000-000000000202", "GPT Image");
      const geminiImage = geminiImageInstance(
        "00000000-0000-4000-8000-000000000203",
        "Gemini Image",
      );
      const bflImage = bflImageInstance("00000000-0000-4000-8000-000000000204", "FLUX");
      const ideogramImage = ideogramImageInstance(
        "00000000-0000-4000-8000-000000000205",
        "Ideogram",
      );
      const imageModel = model({ id: "gpt-image-2", displayName: "GPT Image 2" });
      const geminiModel = model({
        id: "gemini-3.1-flash-image",
        displayName: "Gemini 3.1 Flash Image",
      });
      const bflModel = model({ id: "flux-pro-1.1", displayName: "FLUX Pro 1.1" });
      const ideogramModel = model({ id: "ideogram-v3", displayName: "Ideogram v3" });
      const observedByInstance = new Map([
        [chat.id, observed(chat.id, [model({ id: "chat-1", displayName: "Chat 1" })])],
        [openAiImage.id, observed(openAiImage.id, [imageModel])],
        [geminiImage.id, observed(geminiImage.id, [geminiModel])],
        [bflImage.id, observed(bflImage.id, [bflModel])],
        [ideogramImage.id, observed(ideogramImage.id, [ideogramModel])],
      ]);
      const pickerInput = {
        instances: [chat, openAiImage, geminiImage, bflImage, ideogramImage],
        observedByInstance,
      };

      for (const mode of ["chat", "work", "code"] as const) {
        const groups = buildModelPickerGroups(input({ ...pickerInput, mode }));
        expect(groups.map((group) => group.instance.driverKind)).toEqual(["openai-compatible"]);
        expect(groups.some((group) => group.instance.driverKind === "openai-image")).toBe(false);
        expect(groups.some((group) => group.instance.driverKind === "gemini-native-image")).toBe(
          false,
        );
        expect(groups.some((group) => group.instance.driverKind === "bfl-image")).toBe(false);
        expect(groups.some((group) => group.instance.driverKind === "ideogram-image")).toBe(false);
      }
    });

    it("keeps duplicate model IDs distinct by provider instance", () => {
      const a = openAiInstance({ id: "00000000-0000-4000-8000-000000000101", displayName: "A" });
      const b = openAiInstance({ id: "00000000-0000-4000-8000-000000000102", displayName: "B" });
      const observedByInstance = new Map([
        [a.id, observed(a.id, [model({ id: "shared", displayName: "Shared" })])],
        [b.id, observed(b.id, [model({ id: "shared", displayName: "Shared" })])],
      ]);
      const groups = buildModelPickerGroups(input({ instances: [a, b], observedByInstance }));
      expect(groups).toHaveLength(2);
      expect(groups[0]!.sections[0]!.models[0]!.model.id).toBe("shared");
      expect(groups[1]!.sections[0]!.models[0]!.model.id).toBe("shared");
    });

    it("preserves manual model order, then provider hints, then natural fallback", () => {
      const instance = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "G",
        manualModelIds: ["manual-b", "manual-a"],
      });
      const models = [
        model({ id: "zeta", displayName: "Zeta" }),
        model({ id: "hinted", displayName: "Hinted", orderHint: 0 }),
        model({
          id: "manual-b",
          displayName: "Manual B",
          source: "manual",
          verification: "unverified",
        }),
        model({
          id: "manual-a",
          displayName: "Manual A",
          source: "manual",
          verification: "unverified",
        }),
      ];
      const observedByInstance = new Map([[instance.id, observed(instance.id, models)]]);
      const groups = buildModelPickerGroups(input({ instances: [instance], observedByInstance }));
      const ids = groups[0]!.sections[0]!.models.map((m) => String(m.model.id));
      expect(ids).toEqual(["manual-b", "manual-a", "hinted", "zeta"]);
    });

    it("exposes driver label, endpoint host, execution host, and readiness per group", () => {
      const instance = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "G",
        baseUrl: "https://gateway.example/v1/",
      });
      const observedByInstance = new Map([
        [
          instance.id,
          observed(instance.id, [model({ id: "m", displayName: "M" })], { readiness: "degraded" }),
        ],
      ]);
      const groups = buildModelPickerGroups(input({ instances: [instance], observedByInstance }));
      expect(groups[0]!.driverLabel).toBe("OpenAI-compatible HTTP");
      expect(groups[0]!.endpointHost).toBe("gateway.example");
      expect(groups[0]!.executionHost).toBeDefined();
      expect(groups[0]!.readiness).toBe("degraded");
    });

    it("sections Work/Code into tool-capable and without-tools", () => {
      const instance = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "G",
      });
      const toolModel = model({
        id: "tool",
        displayName: "Tool",
        toolCalling: "supported",
        capabilityEvidence: toolEvidence("supported"),
      });
      const chatModel = model({ id: "chat", displayName: "Chat", toolCalling: "unavailable" });
      const observedByInstance = new Map([
        [instance.id, observed(instance.id, [chatModel, toolModel])],
      ]);
      const groups = buildModelPickerGroups(
        input({ instances: [instance], observedByInstance, mode: "code" }),
      );
      const sections = groups[0]!.sections.map((s) => s.id);
      expect(sections).toContain("tool-capable");
      expect(sections).toContain("without-tools");
      const toolSection = groups[0]!.sections.find((s) => s.id === "tool-capable")!;
      expect(toolSection.models.map((m) => String(m.model.id))).toEqual(["tool"]);
      const chatSection = groups[0]!.sections.find((s) => s.id === "without-tools")!;
      expect(chatSection.models.map((m) => String(m.model.id))).toEqual(["chat"]);
      expect(chatSection.models[0]!.unavailableReason).toBeDefined();
    });

    it("offers a per-deployment verified Azure Foundry model for Work", () => {
      const instance = foundryInstance("00000000-0000-4000-8000-000000000103", "Foundry");
      const deployment = model({ id: "deployment-a", displayName: "Deployment A" });
      const observedByInstance = new Map([
        [
          instance.id,
          observed(instance.id, [deployment], {
            capabilities: {
              ...observed(instance.id, []).capabilities,
              appManagedTools: "unsupported",
            },
            verifiedToolModelIds: [deployment.id],
          }),
        ],
      ]);

      const groups = buildModelPickerGroups(
        input({ instances: [instance], observedByInstance, mode: "work" }),
      );
      expect(groups[0]!.sections.find((section) => section.id === "tool-capable")?.models).toEqual([
        expect.objectContaining({ model: deployment, toolCapable: true }),
      ]);
    });

    it("offers a verified Azure Foundry deployment as tool-capable in the Code picker while discovery is degraded", () => {
      // A real Foundry /models lists base models, not deployments, so the
      // profile reports degraded; the deployment must still be offered as
      // tool-capable once a person verified it.
      const instance = foundryInstance("00000000-0000-4000-8000-000000000107", "Foundry");
      const deployment = model({
        id: "deployment-a",
        displayName: "Deployment A",
        source: "manual",
        verification: "unverified",
      });
      const observedByInstance = new Map([
        [
          instance.id,
          observed(instance.id, [deployment], {
            readiness: "degraded",
            capabilities: {
              ...observed(instance.id, []).capabilities,
              appManagedTools: "unsupported",
            },
            verifiedToolModelIds: [deployment.id],
          }),
        ],
      ]);

      const groups = buildModelPickerGroups(
        input({ instances: [instance], observedByInstance, mode: "code" }),
      );

      expect(groups[0]!.sections.map((section) => section.id)).toEqual(["tool-capable"]);
      expect(groups[0]!.sections[0]!.models[0]).toMatchObject({
        toolCapable: true,
        badges: expect.arrayContaining([{ kind: "tools", label: "Tools" }]),
      });
      expect(groups[0]!.sections[0]!.models[0]!.unavailableReason).toBeUndefined();
    });

    it("offers a verified OpenAI-compatible model for Work and leaves its unverified sibling Chat-only with a way to verify", () => {
      const instance = openAiInstance({
        id: "00000000-0000-4000-8000-000000000104",
        displayName: "Gateway",
      });
      const verified = model({ id: "verified", displayName: "Verified" });
      const unverified = model({ id: "unverified", displayName: "Unverified" });
      const observedByInstance = new Map([
        [
          instance.id,
          observed(instance.id, [verified, unverified], {
            capabilities: {
              ...observed(instance.id, []).capabilities,
              appManagedTools: "unsupported",
            },
            verifiedToolModelIds: [verified.id],
          }),
        ],
      ]);

      const groups = buildModelPickerGroups(
        input({ instances: [instance], observedByInstance, mode: "work" }),
      );
      const toolSection = groups[0]!.sections.find((section) => section.id === "tool-capable");
      expect(toolSection?.models).toEqual([
        expect.objectContaining({ model: verified, toolCapable: true }),
      ]);
      expect(toolSection?.models[0]!.toolsVerifiable).toBeUndefined();
      const withoutTools = groups[0]!.sections.find((section) => section.id === "without-tools");
      expect(withoutTools?.models).toEqual([
        expect.objectContaining({ model: unverified, toolCapable: false, toolsVerifiable: true }),
      ]);
      expect(withoutTools?.models[0]!.unavailableReason).toMatch(/verify tools/i);
    });

    it("does not offer tool verification for a runtime that supplies its own tools", () => {
      const instance = codexInstance("00000000-0000-4000-8000-000000000105", "Codex");
      const observedByInstance = new Map([
        [
          instance.id,
          observed(instance.id, [
            model({ id: "m", displayName: "M", source: "manual", verification: "unverified" }),
          ]),
        ],
      ]);
      const groups = buildModelPickerGroups(
        input({ instances: [instance], observedByInstance, mode: "work" }),
      );
      const models = groups[0]!.sections.flatMap((section) => section.models);
      expect(models.every((picker) => picker.toolsVerifiable === undefined)).toBe(true);
    });

    it("marks an unverified model on a provider without tool support as verifiable in Chat", () => {
      const instance = openAiInstance({
        id: "00000000-0000-4000-8000-000000000106",
        displayName: "Gateway",
      });
      const observedByInstance = new Map([
        [
          instance.id,
          observed(instance.id, [model({ id: "m", displayName: "M" })], {
            capabilities: {
              ...observed(instance.id, []).capabilities,
              appManagedTools: "unsupported",
            },
          }),
        ],
      ]);
      const groups = buildModelPickerGroups(
        input({ instances: [instance], observedByInstance, mode: "chat" }),
      );
      expect(groups[0]!.sections[0]!.models[0]).toMatchObject({ toolsVerifiable: true });
      expect(groups[0]!.sections[0]!.models[0]!.unavailableReason).toBeUndefined();
    });

    it("does not section Chat into tool/chat-only buckets", () => {
      const instance = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "G",
      });
      const observedByInstance = new Map([
        [instance.id, observed(instance.id, [model({ id: "m", displayName: "M" })])],
      ]);
      const groups = buildModelPickerGroups(
        input({ instances: [instance], observedByInstance, mode: "chat" }),
      );
      expect(groups[0]!.sections).toHaveLength(1);
      expect(groups[0]!.sections[0]!.id).toBe("all-models");
    });

    it("retains an unavailable current selection with an actionable status", () => {
      const instance = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "G",
      });
      const observedByInstance = new Map([
        [instance.id, observed(instance.id, [model({ id: "m", displayName: "M" })])],
      ]);
      const groups = buildModelPickerGroups(
        input({
          instances: [instance],
          observedByInstance,
          currentSelection: {
            providerInstanceId: instance.id,
            modelId: decodeProviderModelId("gone"),
          },
        }),
      );
      expect(groups[0]!.unavailableCurrent).toBeDefined();
      expect(groups[0]!.unavailableCurrent?.unavailableReason).toBeDefined();
    });

    it("carries the host's own reason for a group that cannot serve models", () => {
      const instance = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "G",
      });
      const observedByInstance = new Map([
        [
          instance.id,
          observed(instance.id, [model({ id: "m", displayName: "M" })], {
            readiness: "incompatible",
            message: "Provider configuration is incompatible.",
          }),
        ],
      ]);
      const groups = buildModelPickerGroups(
        input({
          instances: [instance],
          observedByInstance,
          currentSelection: {
            providerInstanceId: instance.id,
            modelId: decodeProviderModelId("m"),
          },
        }),
      );
      expect(groups[0]!.readiness).toBe("incompatible");
      expect(groups[0]!.readinessReason).toBe("Provider configuration is incompatible.");
    });

    it("hides configured models while keeping a hidden current selection bound", () => {
      const instance = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "G",
      });
      const visible = model({ id: "visible", displayName: "Visible" });
      const hidden = model({ id: "hidden", displayName: "Hidden" });
      const observedByInstance = new Map([[instance.id, observed(instance.id, [visible, hidden])]]);
      const hiddenSelection = {
        providerInstanceId: instance.id,
        modelId: decodeProviderModelId("hidden"),
      };
      const groups = buildModelPickerGroups(
        input({
          instances: [instance],
          observedByInstance,
          hiddenModels: [hiddenSelection],
          currentSelection: hiddenSelection,
        }),
      );
      expect(groups[0]!.sections.flatMap((section) => section.models)).toEqual([
        expect.objectContaining({ model: visible }),
      ]);
      expect(groups[0]!.hiddenCurrent).toEqual(expect.objectContaining({ model: hidden }));
      expect(findPickerModel(groups, hiddenSelection)).toEqual(
        expect.objectContaining({ model: hidden }),
      );
      expect(isDraftSelectionSelectable(groups, hiddenSelection)).toBe(false);
      expect(resolveDraftProviderSelection(groups, hiddenSelection)).toBeUndefined();
    });

    it("leaves a provider group with no selectable models when all are hidden", () => {
      const instance = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "G",
      });
      const hidden = model({ id: "hidden", displayName: "Hidden" });
      const observedByInstance = new Map([[instance.id, observed(instance.id, [hidden])]]);
      const groups = buildModelPickerGroups(
        input({
          instances: [instance],
          observedByInstance,
          hiddenModels: [{ providerInstanceId: instance.id, modelId: hidden.id }],
        }),
      );
      expect(groups).toHaveLength(1);
      expect(groups[0]!.sections).toEqual([]);
      expect(groups[0]!.hiddenCurrent).toBeUndefined();
    });

    it("leaves endpoints out while Octant Harness is off, and says so on a thread already on one", () => {
      const endpoint = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "Gateway",
      });
      const codex = codexInstance("00000000-0000-4000-8000-000000000102", "Codex");
      const models = [model({ id: "m", displayName: "M" })];
      const observedByInstance = new Map([
        [
          endpoint.id,
          { ...observed(endpoint.id, models), threadsOff: "octant-harness-off" as const },
        ],
        [codex.id, observed(codex.id, models)],
      ]);
      const off = { instances: [endpoint, codex], observedByInstance };

      expect(buildModelPickerGroups(input(off)).map((group) => group.instance.id)).toEqual([
        codex.id,
      ]);
      const groups = buildModelPickerGroups(
        input({
          ...off,
          currentSelection: {
            providerInstanceId: endpoint.id,
            modelId: decodeProviderModelId("m"),
          },
        }),
      );
      const held = groups.find((group) => group.instance.id === endpoint.id);
      expect(held).toMatchObject({ keptBack: true, sections: [] });
      expect(held?.unavailableCurrent?.unavailableReason).toMatch(/Octant Harness is off/);
      expect(chosenModelWaits(groups, endpoint.id)).toBe(true);
      expect(chosenModelWaits(groups, codex.id)).toBe(false);
      expect(chosenModelWaits(groups, undefined)).toBe(false);
    });

    it("says a chosen model waits only while Octant Harness is what keeps it back", () => {
      const endpoint = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "Gateway",
      });
      const models = [model({ id: "m", displayName: "M" })];
      const chosen = (state: Partial<ProviderObservedState>, withThreadsOff?: true) =>
        buildModelPickerGroups(
          input({
            instances: [endpoint],
            observedByInstance: new Map([
              [endpoint.id, { ...observed(endpoint.id, models), ...state }],
            ]),
            currentSelection: {
              providerInstanceId: endpoint.id,
              modelId: decodeProviderModelId("m"),
            },
            ...(withThreadsOff === undefined ? {} : { withThreadsOff }),
          }),
        );

      expect(chosenModelWaits(chosen({}), endpoint.id)).toBe(false);
      // Signed out is the account's own trouble, with its own words.
      const signedOut = chosen({ readiness: "unauthenticated" });
      expect(signedOut[0]?.unavailableCurrent).toBeDefined();
      expect(chosenModelWaits(signedOut, endpoint.id)).toBe(false);
      // A model asked for one answer goes on working while the harness is off.
      expect(
        chosenModelWaits(chosen({ threadsOff: "octant-harness-off" }, true), endpoint.id),
      ).toBe(false);
      expect(chosenModelWaits(chosen({ threadsOff: "octant-harness-off" }), endpoint.id)).toBe(
        true,
      );
      // An endpoint that is also down waits for the harness first.
      const down = chosen({
        models: [],
        readiness: "unavailable",
        threadsOff: "octant-harness-off",
      });
      expect(chosenModelWaits(down, endpoint.id)).toBe(true);
      expect(down[0]?.unavailableCurrent?.unavailableReason).toMatch(/Octant Harness is off/);
    });

    it("lists an endpoint Octant Harness keeps back, and marks it, only where that was asked for", () => {
      const endpoint = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "Gateway",
      });
      const switchedOff = openAiInstance({
        id: "00000000-0000-4000-8000-000000000103",
        displayName: "Switched off itself",
        enabled: false,
      });
      const codex = codexInstance("00000000-0000-4000-8000-000000000102", "Codex");
      const models = [model({ id: "m", displayName: "M" })];
      const keptBack = (id: typeof endpoint.id) =>
        [id, { ...observed(id, models), threadsOff: "octant-harness-off" as const }] as const;
      const groups = buildModelPickerGroups(
        input({
          instances: [endpoint, switchedOff, codex],
          observedByInstance: new Map([
            keptBack(endpoint.id),
            keptBack(switchedOff.id),
            [codex.id, observed(codex.id, models)],
          ]),
          withThreadsOff: true,
        }),
      );

      const listed = new Map(groups.map((group) => [group.instance.id, group]));
      expect(new Set(listed.keys())).toEqual(new Set([endpoint.id, codex.id]));
      expect(listed.get(endpoint.id)?.threadsOff).toBe(true);
      expect(listed.get(codex.id)?.threadsOff).toBeUndefined();
      expect(listed.get(endpoint.id)?.sections.flatMap(({ models: of }) => of)).toHaveLength(1);
    });

    it("retains the current selection when its provider is disabled", () => {
      const disabled = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "D",
        enabled: false,
      });
      const observedByInstance = new Map([
        [disabled.id, observed(disabled.id, [model({ id: "m", displayName: "M" })])],
      ]);
      const groups = buildModelPickerGroups(
        input({
          instances: [disabled],
          observedByInstance,
          currentSelection: {
            providerInstanceId: disabled.id,
            modelId: decodeProviderModelId("m"),
          },
        }),
      );
      const unavailable = groups.find((g) => g.instance.id === disabled.id);
      expect(unavailable?.unavailableCurrent).toBeDefined();
    });

    it("retains the current selection when its provider reports unavailable", () => {
      const ready = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "Ready",
      });
      const down = openAiInstance({
        id: "00000000-0000-4000-8000-000000000102",
        displayName: "Down",
      });
      const observedByInstance = new Map([
        [ready.id, observed(ready.id, [model({ id: "ready-m", displayName: "Ready M" })])],
        [
          down.id,
          observed(down.id, [model({ id: "down-m", displayName: "Down M" })], {
            readiness: "unavailable",
          }),
        ],
      ]);
      const dropped = buildModelPickerGroups(
        input({ instances: [ready, down], observedByInstance }),
      );
      expect(dropped.map((group) => group.instance.displayName)).toEqual(["Ready"]);
      expect(
        resolveDraftProviderSelection(dropped, {
          providerInstanceId: down.id,
          modelId: decodeProviderModelId("down-m"),
        }),
      ).toBeUndefined();

      const kept = buildModelPickerGroups(
        input({
          instances: [ready, down],
          observedByInstance,
          currentSelection: {
            providerInstanceId: down.id,
            modelId: decodeProviderModelId("down-m"),
          },
        }),
      );
      const unavailable = kept.find((group) => group.instance.id === down.id);
      expect(unavailable?.unavailableCurrent).toBeDefined();
      expect(
        resolveDraftProviderSelection(kept, {
          providerInstanceId: down.id,
          modelId: decodeProviderModelId("down-m"),
        }),
      ).toBeUndefined();
    });

    it("only includes enabled, ready or degraded providers as selectable groups", () => {
      const ready = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "Ready",
      });
      const unauth = openAiInstance({
        id: "00000000-0000-4000-8000-000000000102",
        displayName: "Unauth",
      });
      const observedByInstance = new Map([
        [ready.id, observed(ready.id, [model({ id: "m", displayName: "M" })])],
        [
          unauth.id,
          observed(unauth.id, [model({ id: "m2", displayName: "M2" })], {
            readiness: "unauthenticated",
          }),
        ],
      ]);
      const groups = buildModelPickerGroups(
        input({ instances: [ready, unauth], observedByInstance }),
      );
      expect(groups.map((g) => g.instance.displayName)).toEqual(["Ready"]);
    });
  });

  describe("startedConversationPickerGroups", () => {
    const codex = codexInstance("00000000-0000-4000-8000-000000000121", "Codex");
    const gateway = openAiInstance({
      id: "00000000-0000-4000-8000-000000000122",
      displayName: "Gateway",
    });
    const foundry = foundryInstance("00000000-0000-4000-8000-000000000123", "Foundry");
    const models = [model({ id: "m-a", displayName: "A" }), model({ id: "m-b", displayName: "B" })];
    const groups = buildModelPickerGroups(
      input({
        instances: [codex, gateway, foundry],
        observedByInstance: new Map([
          [codex.id, observed(codex.id, models)],
          [gateway.id, observed(gateway.id, models)],
          [foundry.id, observed(foundry.id, models)],
        ]),
      }),
    );
    const providers = (picked: ReturnType<typeof startedConversationPickerGroups>) =>
      picked.map((group) => group.instance.displayName);

    it("keeps a native thread on its own model unless the provider can carry the session over", () => {
      const picked = startedConversationPickerGroups(groups, {
        providerInstanceId: codex.id,
        modelId: decodeProviderModelId("m-a"),
      });
      expect(
        picked
          .find((group) => group.instance.displayName === "Codex")
          ?.sections.flatMap((section) => section.models),
      ).toHaveLength(1);
    });

    it("keeps every other provider for a native thread, since a switch hands its conversation over", () => {
      expect(
        providers(
          startedConversationPickerGroups(groups, {
            providerInstanceId: codex.id,
            modelId: decodeProviderModelId("m-a"),
          }),
        ).toSorted(),
      ).toEqual(["Codex", "Foundry", "Gateway"]);
    });

    it("still offers every provider when the thread's own provider is gone", () => {
      expect(
        providers(
          startedConversationPickerGroups(groups, {
            providerInstanceId: "00000000-0000-4000-8000-000000000199" as never,
            modelId: decodeProviderModelId("m-a"),
          }),
        ).toSorted(),
      ).toEqual(["Codex", "Foundry", "Gateway"]);
    });

    it("lets a host-held conversation move to a provider that keeps its own session", () => {
      const picked = startedConversationPickerGroups(groups, {
        providerInstanceId: gateway.id,
        modelId: decodeProviderModelId("m-a"),
      });
      expect(providers(picked).toSorted()).toEqual(["Codex", "Foundry", "Gateway"]);
      // Its own provider stays fully open: the host rebuilds the history.
      expect(
        picked
          .find((group) => group.instance.displayName === "Gateway")
          ?.sections.flatMap((section) => section.models),
      ).toHaveLength(2);
    });
  });

  describe("startedThreadPickerGroups", () => {
    const switching = openAiInstance({
      id: "00000000-0000-4000-8000-000000000111",
      displayName: "Switching",
    });
    const fixed = openAiInstance({
      id: "00000000-0000-4000-8000-000000000112",
      displayName: "Fixed",
    });
    const models = [model({ id: "m-a", displayName: "A" }), model({ id: "m-b", displayName: "B" })];
    const groups = buildModelPickerGroups(
      input({
        instances: [switching, fixed],
        observedByInstance: new Map([
          [
            switching.id,
            observed(switching.id, models, {
              capabilities: {
                ...observed(switching.id, []).capabilities,
                modelSwitch: "supported",
              },
            }),
          ],
          [fixed.id, observed(fixed.id, models)],
        ]),
      }),
    );
    const modelIds = (picked: ReturnType<typeof startedThreadPickerGroups>) =>
      picked.flatMap((group) =>
        group.sections.flatMap((section) =>
          section.models.map((picker) => `${group.instance.displayName}:${picker.model.id}`),
        ),
      );

    it("offers every model of the thread's provider when it can carry the session over", () => {
      expect(
        modelIds(
          startedThreadPickerGroups(groups, {
            providerInstanceId: switching.id,
            modelId: decodeProviderModelId("m-a"),
          }),
        ),
      ).toEqual(["Switching:m-a", "Switching:m-b"]);
    });

    it("keeps only the thread's own model when its provider cannot carry the session over", () => {
      expect(
        modelIds(
          startedThreadPickerGroups(groups, {
            providerInstanceId: fixed.id,
            modelId: decodeProviderModelId("m-b"),
          }),
        ),
      ).toEqual(["Fixed:m-b"]);
    });

    it("keeps every other provider for a started checkout thread, since a switch hands its conversation over", () => {
      expect(
        modelIds(
          startedCheckoutThreadPickerGroups(groups, {
            providerInstanceId: fixed.id,
            modelId: decodeProviderModelId("m-b"),
          }),
        ),
      ).toEqual(["Fixed:m-b", "Switching:m-a", "Switching:m-b"]);
    });

    it("still offers the other providers when the checkout thread's own provider is gone", () => {
      expect(
        modelIds(
          startedCheckoutThreadPickerGroups(groups, {
            providerInstanceId: "00000000-0000-4000-8000-000000000199" as never,
            modelId: decodeProviderModelId("m-a"),
          }),
        ),
      ).toEqual(["Fixed:m-a", "Fixed:m-b", "Switching:m-a", "Switching:m-b"]);
    });
  });

  describe("pickerGroupCarriesAppManagedTools", () => {
    it("stays permissive while a draft has no settled provider, but not once one is absent", () => {
      expect(pickerGroupCarriesAppManagedTools([], undefined)).toBe(true);
      expect(
        pickerGroupCarriesAppManagedTools([], {
          providerInstanceId: "00000000-0000-4000-8000-000000000199" as never,
          modelId: decodeProviderModelId("m"),
        }),
      ).toBe(false);
    });

    it("reads the probe's tool support so an incapable provider is never offered a tool", () => {
      const capable = openAiInstance({
        id: "00000000-0000-4000-8000-000000000101",
        displayName: "Capable",
      });
      const incapable = openAiInstance({
        id: "00000000-0000-4000-8000-000000000102",
        displayName: "Incapable",
      });
      const observedByInstance = new Map([
        [capable.id, observed(capable.id, [model({ id: "m", displayName: "M" })])],
        [
          incapable.id,
          observed(incapable.id, [model({ id: "m", displayName: "M" })], {
            capabilities: {
              ...observed(incapable.id, []).capabilities,
              appManagedTools: "unsupported",
            },
          }),
        ],
      ]);
      const groups = buildModelPickerGroups(
        input({ instances: [capable, incapable], observedByInstance }),
      );
      expect(groups.find((g) => g.instance.id === incapable.id)?.appManagedTools).toBe(
        "unsupported",
      );
      expect(
        pickerGroupCarriesAppManagedTools(groups, {
          providerInstanceId: incapable.id,
          modelId: decodeProviderModelId("m"),
        }),
      ).toBe(false);
      expect(
        pickerGroupCarriesAppManagedTools(groups, {
          providerInstanceId: capable.id,
          modelId: decodeProviderModelId("m"),
        }),
      ).toBe(true);
    });

    it("lets a per-model verification carry the tool when the provider reports none", () => {
      const foundry = foundryInstance("00000000-0000-4000-8000-000000000103", "Foundry");
      const observedByInstance = new Map([
        [
          foundry.id,
          observed(
            foundry.id,
            [
              model({ id: "deployment-a", displayName: "A" }),
              model({ id: "deployment-b", displayName: "B" }),
            ],
            {
              capabilities: {
                ...observed(foundry.id, []).capabilities,
                appManagedTools: "unsupported",
              },
              verifiedToolModelIds: [decodeProviderModelId("deployment-a")],
            },
          ),
        ],
      ]);
      const groups = buildModelPickerGroups(input({ instances: [foundry], observedByInstance }));
      expect(
        pickerGroupCarriesAppManagedTools(groups, {
          providerInstanceId: foundry.id,
          modelId: decodeProviderModelId("deployment-a"),
        }),
      ).toBe(true);
      expect(
        pickerGroupCarriesAppManagedTools(groups, {
          providerInstanceId: foundry.id,
          modelId: decodeProviderModelId("deployment-b"),
        }),
      ).toBe(false);
    });
  });

  describe("filterModelPickerGroups", () => {
    const a = openAiInstance({
      id: "00000000-0000-4000-8000-000000000101",
      displayName: "DeepSeek Production",
    });
    const b = codexInstance("00000000-0000-4000-8000-000000000102", "Work account");
    const observedByInstance = new Map([
      [a.id, observed(a.id, [model({ id: "deepseek-chat", displayName: "DeepSeek Chat" })])],
      [b.id, observed(b.id, [model({ id: "gpt-5", displayName: "GPT-5" })])],
    ]);
    const groups = buildModelPickerGroups(input({ instances: [a, b], observedByInstance }));

    it("matches provider display name", () => {
      expect(
        filterModelPickerGroups(groups, "deepseek").map((g) => g.instance.displayName),
      ).toEqual(["DeepSeek Production"]);
    });
    it("matches driver/protocol label", () => {
      expect(filterModelPickerGroups(groups, "codex").map((g) => g.instance.displayName)).toEqual([
        "Work account",
      ]);
    });
    it("matches endpoint host", () => {
      expect(
        filterModelPickerGroups(groups, "gateway.example").map((g) => g.instance.displayName),
      ).toEqual(["DeepSeek Production"]);
    });
    it("matches model display name", () => {
      expect(filterModelPickerGroups(groups, "gpt-5").map((g) => g.instance.displayName)).toEqual([
        "Work account",
      ]);
    });
    it("matches model ID", () => {
      expect(
        filterModelPickerGroups(groups, "deepseek-chat").map((g) => g.instance.displayName),
      ).toEqual(["DeepSeek Production"]);
    });
    it("is case-insensitive and trims whitespace", () => {
      expect(filterModelPickerGroups(groups, "  GPT  ").map((g) => g.instance.displayName)).toEqual(
        ["Work account"],
      );
    });
    it("returns all groups for an empty query", () => {
      expect(filterModelPickerGroups(groups, "  ").map((g) => g.instance.displayName)).toHaveLength(
        2,
      );
    });
    it("drops groups whose models all fall outside the query", () => {
      expect(filterModelPickerGroups(groups, "nonexistent")).toEqual([]);
    });
  });
});

describe("draft selection selectability", () => {
  it("accepts a selectable draft pair and rejects stale or unavailable ones", () => {
    const gateway = openAiInstance({
      id: "00000000-0000-4000-8000-000000000201",
      displayName: "Gateway",
    });
    const toolModel = model({
      id: "tool-model",
      displayName: "Tool model",
      capabilityEvidence: toolEvidence("supported"),
    });
    const withoutTools = model({ id: "chat-only", displayName: "Chat only" });
    const codeGroups = buildModelPickerGroups(
      input({
        mode: "code",
        instances: [gateway],
        observedByInstance: new Map([
          [gateway.id, observed(gateway.id, [toolModel, withoutTools])],
        ]),
      }),
    );
    const chatGroups = buildModelPickerGroups(
      input({
        mode: "chat",
        instances: [gateway],
        observedByInstance: new Map([
          [gateway.id, observed(gateway.id, [toolModel, withoutTools])],
        ]),
      }),
    );
    const selection = (modelId: string) => ({
      providerInstanceId: gateway.id,
      modelId: decodeProviderModelId(modelId),
    });
    expect(isDraftSelectionSelectable(chatGroups, selection("chat-only"))).toBe(true);
    expect(isDraftSelectionSelectable(codeGroups, selection("chat-only"))).toBe(false);
    expect(isDraftSelectionSelectable(codeGroups, selection("gone"))).toBe(false);
    expect(isDraftSelectionSelectable(codeGroups, undefined)).toBe(true);
    expect(resolveDraftProviderSelection(codeGroups, selection("gone"))).toBeUndefined();
    expect(resolveDraftProviderSelection(codeGroups, selection("tool-model"))).toEqual(
      selection("tool-model"),
    );
  });
});

describe("upstream catalogs behind one provider", () => {
  it("names the catalog a namespaced model came from and leaves plain ids uncategorized", () => {
    expect(modelCatalog(decodeProviderModelId("anthropic/claude-sonnet-4"))).toBe("Anthropic");
    expect(modelCatalog(decodeProviderModelId("openai/gpt-5"))).toBe("OpenAI");
    expect(modelCatalog(decodeProviderModelId("github-copilot/gpt-5"))).toBe("GitHub Copilot");
    expect(modelCatalog(decodeProviderModelId("alibaba/qwen3-14b"))).toBe("Alibaba");
    expect(modelCatalog(decodeProviderModelId("claude-sonnet-4"))).toBeUndefined();
    expect(modelCatalog(decodeProviderModelId("/leading-slash"))).toBeUndefined();
  });

  it("lists a provider's catalogs in reading order so the picker can split its models", () => {
    const gateway = openAiInstance({
      id: "00000000-0000-4000-8000-000000000301",
      displayName: "Router",
    });
    const groups = buildModelPickerGroups(
      input({
        mode: "chat",
        instances: [gateway],
        observedByInstance: new Map([
          [
            gateway.id,
            observed(gateway.id, [
              model({ id: "openai/gpt-5", displayName: "GPT-5" }),
              model({ id: "alibaba/qwen3-14b", displayName: "Qwen3 14B" }),
              model({ id: "openai/gpt-5-mini", displayName: "GPT-5 mini" }),
              model({ id: "house-model", displayName: "House model" }),
            ]),
          ],
        ]),
      }),
    );
    const group = groups[0]!;
    expect(pickerCatalogs(group)).toEqual(["Alibaba", "OpenAI"]);
    expect(
      group.sections[0]!.models.map((picker) => [picker.model.displayName, picker.catalog]),
    ).toEqual([
      ["GPT-5", "OpenAI"],
      ["Qwen3 14B", "Alibaba"],
      ["GPT-5 mini", "OpenAI"],
      ["House model", undefined],
    ]);
  });

  it("reports no catalogs when a provider serves a single un-namespaced catalog", () => {
    const direct = openAiInstance({
      id: "00000000-0000-4000-8000-000000000302",
      displayName: "Direct",
    });
    const groups = buildModelPickerGroups(
      input({
        mode: "chat",
        instances: [direct],
        observedByInstance: new Map([
          [direct.id, observed(direct.id, [model({ id: "gpt-5", displayName: "GPT-5" })])],
        ]),
      }),
    );
    expect(pickerCatalogs(groups[0]!)).toEqual([]);
  });
});

describe("delegated work eligibility", () => {
  const flash = decodeProviderModelId("flash");
  const observed = (
    readiness: "ready" | "degraded",
    verified: boolean,
  ): Pick<ProviderObservedState, "readiness" | "models" | "verifiedToolModelIds"> => ({
    readiness,
    models: [
      decodeProviderModel({
        id: "flash",
        displayName: "flash",
        source: "manual",
        verification: "unverified",
        reasoning: "unsupported",
        inputModalities: ["text"],
        options: [],
      }),
    ],
    ...(verified ? { verifiedToolModelIds: [flash] } : {}),
  });

  it("admits a degraded endpoint deployment only once its tools are verified", () => {
    expect(modelCanTakeDelegatedWork("azure-foundry", observed("degraded", true), flash)).toBe(
      true,
    );
    expect(modelCanTakeDelegatedWork("azure-foundry", observed("degraded", false), flash)).toBe(
      false,
    );
    expect(modelCanTakeDelegatedWork("azure-foundry", observed("ready", false), flash)).toBe(false);
  });

  it("withholds a verified endpoint model while Octant Harness is off", () => {
    const off = { ...observed("ready", true), threadsOff: "octant-harness-off" as const };
    expect(modelCanTakeDelegatedWork("openai-compatible", observed("ready", true), flash)).toBe(
      true,
    );
    expect(modelCanTakeDelegatedWork("openai-compatible", off, flash)).toBe(false);
  });

  it("keeps an agent runtime to ready providers that list the model", () => {
    const carrying = (readiness: "ready" | "degraded") => ({
      ...observed(readiness, false),
      capabilities: { appManagedTools: "supported" as const },
    });
    expect(modelCanTakeDelegatedWork("codex", carrying("ready"), flash)).toBe(true);
    expect(modelCanTakeDelegatedWork("codex", carrying("degraded"), flash)).toBe(false);
  });

  it("withholds an agent runtime that cannot carry Octant's tools, which would refuse the start", () => {
    const acp = {
      ...observed("ready", false),
      capabilities: { appManagedTools: "unsupported" as const },
    };
    expect(modelCanTakeDelegatedWork("gemini", acp, flash)).toBe(false);
    expect(modelCanTakeDelegatedWork("codex", observed("ready", false), flash)).toBe(false);
  });

  it("offers a runtime whose tools are mixed only to a child that runs at Full access", () => {
    const openCode = {
      ...observed("ready", false),
      capabilities: {
        appManagedTools: "unsupported" as const,
        appManagedToolsAtFullAccess: "mixed" as const,
      },
    };
    expect(modelCanTakeDelegatedWork("opencode", openCode, flash)).toBe(false);
    expect(
      modelCanTakeDelegatedWork("opencode", openCode, flash, { executionPolicy: "full-access" }),
    ).toBe(true);
    expect(
      modelCanTakeDelegatedWork("opencode", openCode, flash, { executionPolicy: "approval-gated" }),
    ).toBe(false);
  });
});
