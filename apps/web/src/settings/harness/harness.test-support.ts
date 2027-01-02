import {
  decodeProviderInstance,
  decodeProviderObservedState,
  type HiddenProviderModelRef,
  type ProviderInstance,
  type ProviderModel,
  type ProviderObservedState,
} from "@octant/contracts";
import { defaultOctantHarnessSettings } from "@octant/domain/octant-harness-policy";
import { vi } from "vitest";
import type { ProviderController } from "../../providers/useProviderController";
import type { OctantHarnessControl } from "./harnessPage";

/** Octant Harness with endpoints a computer could really hold, for the tests of its screens. */

const NOW = "2026-12-30T09:00:00.000Z";

const CAPABILITIES = {
  streaming: "supported",
  resume: "supported",
  interruption: "supported",
  approvals: "supported",
  userQuestions: "supported",
  reasoning: "supported",
  usage: "supported",
  toolActivity: "supported",
  fileChanges: "unavailable",
  diffs: "unavailable",
  taskProgress: "supported",
  nativeChildAgents: "unavailable",
  harnessAutoReview: "unsupported",
  nativeAttachments: "unavailable",
  nativeWebResearch: "unavailable",
  appManagedTools: "unsupported",
  citations: "unavailable",
} as const;

function instance(
  id: string,
  displayName: string,
  driverKind: ProviderInstance["driverKind"],
  configuration: object,
): ProviderInstance {
  return decodeProviderInstance({
    id,
    displayName,
    driverKind,
    configuration,
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  });
}

export const GATEWAY = instance(
  "44444444-4444-4444-8444-444444444401",
  "Gateway",
  "openai-compatible",
  {
    kind: "openai-compatible-http",
    baseUrl: "https://gateway.example/v1",
    authentication: "bearer",
    protocol: "auto",
    manualModelIds: [],
  },
);

export const PLAN = instance(
  "44444444-4444-4444-8444-444444444404",
  "ChatGPT plan",
  "openai-compatible",
  {
    kind: "openai-compatible-http",
    baseUrl: "https://api.openai.com/v1",
    authentication: "bearer",
    oauthDescriptorId: "chatgpt-plan",
    protocol: "responses",
    manualModelIds: [],
  },
);

export const LOCAL = instance("44444444-4444-4444-8444-444444444402", "Local models", "ollama", {
  kind: "ollama-native-http",
  baseUrl: "http://127.0.0.1:11434",
});

export const CODEX = instance("44444444-4444-4444-8444-444444444403", "Codex", "codex", {
  kind: "codex-cli",
  binaryPath: "codex",
});

export function model(id: string, displayName: string, facts: object = {}) {
  return {
    id,
    displayName,
    source: "discovered",
    verification: "verified",
    reasoning: "unavailable",
    inputModalities: ["text"],
    options: [],
    ...facts,
  };
}

/** An account as the host last saw it: ready, unless said otherwise. */
export function seen(
  account: ProviderInstance,
  models: ReadonlyArray<ReturnType<typeof model>>,
  facts: object = {},
): ProviderObservedState {
  return decodeProviderObservedState({
    instanceId: account.id,
    readiness: "ready",
    processState: "stopped",
    models,
    capabilities: CAPABILITIES,
    verifiedToolModelIds: models.map((entry) => entry.id),
    observedAt: NOW,
    ...facts,
  });
}

export const GATEWAY_SEEN = seen(GATEWAY, [
  model("big-model", "Big model", { contextLimit: 200_000 }),
  model("small-model", "Small model", {
    contextLimit: 32_768,
    priceOverride: { input: 0.6, output: 2.5 },
  }),
]);

export const LOCAL_SEEN = seen(LOCAL, [
  model("coder", "Coder", { contextLimit: 32_768, inputModalities: ["text", "image"] }),
]);

export const modelOf = (state: ProviderObservedState, id: string): ProviderModel => {
  const found = state.models.find((entry) => String(entry.id) === id);
  if (found === undefined) throw new Error(`No model ${id}`);
  return found;
};

/** A computer's providers as the app's controller hands them to a page, every action a spy. */
export function harnessProviders(
  input: {
    readonly instances?: ReadonlyArray<ProviderInstance>;
    readonly seen?: ReadonlyArray<ProviderObservedState>;
    readonly hiddenModels?: ReadonlyArray<HiddenProviderModelRef>;
    readonly status?: ProviderController["status"];
  } = {},
) {
  const observed = new Map(
    (input.seen ?? [GATEWAY_SEEN, LOCAL_SEEN]).map((state) => [state.instanceId, state] as const),
  );
  const spies = {
    checkModelTools: vi.fn(async () => ({ outcome: "supported" as const })),
    createOllama: vi.fn(async () => true),
    createOpenAiCompatible: vi.fn(async () => true),
    probe: vi.fn(async () => undefined),
    refresh: vi.fn(async () => undefined),
    setEnabled: vi.fn(async () => true),
    setModelContextWindow: vi.fn(async () => true),
    setModelPrice: vi.fn(async (..._saved: ReadonlyArray<unknown>) => true),
    updateHiddenModels: vi.fn(async () => true),
    verifyModelTools: vi.fn(async () => "supported" as const),
  };
  const controller = {
    status: input.status ?? "ready",
    snapshot: undefined,
    instances: input.instances ?? [GATEWAY, LOCAL],
    defaults: {
      permissionPersistence: "current-session",
      hiddenModels: input.hiddenModels ?? [],
      version: 0,
    },
    observedByInstance: observed,
    presentationObservedByInstance: observed,
    busy: false,
    probingIds: new Set(),
    updatingIds: new Set(),
    probeFailures: new Map(),
    credentialManagementAvailable: true,
    providerCredentialStatus: async () => "stored",
    ...spies,
  } as unknown as ProviderController;
  return { controller, ...spies };
}

/** The harness's switch and limits, with what a screen asks of them. */
export function harnessControl(enabled = true, facts: Partial<OctantHarnessControl> = {}) {
  const onChange = vi.fn<OctantHarnessControl["onChange"]>(async () => true);
  const settings = defaultOctantHarnessSettings(enabled);
  const control: OctantHarnessControl = {
    settings,
    opening: false,
    busy: false,
    onChange,
    ...facts,
  };
  return { control, settings, onChange };
}

/** The harness on a computer older than its switch. */
export const OLDER_HARNESS = harnessControl(true, { settings: undefined }).control;
