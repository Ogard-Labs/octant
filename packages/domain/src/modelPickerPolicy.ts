import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  acpAgentProfile,
  isAcpAgentKind,
  type AcpAgentKind,
} from "@octant/contracts/acp-agent-profiles";
import { isRetiredProviderDriverKind, type ProviderDriverKind } from "@octant/contracts/providers";
import type { HiddenProviderModelRef, ProviderInstance } from "@octant/contracts/providers";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts/providers";
import type { ProviderModelOptionValues } from "@octant/contracts/providers";
import type { ProviderModel } from "@octant/contracts/providers";
import type { ProviderCapabilitySupport } from "@octant/contracts/providers";
import type { ProviderObservedState } from "@octant/contracts/providers";
import type { ProviderReadiness } from "@octant/contracts/providers";
import {
  carriesThreadTools,
  threadAppToolSupport,
  type AppToolCapabilities,
  type AppToolThreadLevel,
} from "./browserAgentAvailability";
import {
  hasVerifiedToolAuthority,
  hasWorkToolAuthority,
  orderProviderInstances,
  orderProviderModels,
  resolveCapabilitySupport,
} from "./modelCatalogPolicy";
import { amazonBedrockRuntimeHost } from "./cloudIamSignIn";
import { OCTANT_HARNESS_OFF_MESSAGE, reportedProviderRunsThreads } from "./octantHarnessPolicy";
import {
  isMediaProfileDriverKind,
  isNativeHarnessDriverKind,
  providerKeepsConversation,
} from "./providerPolicy";

const driverLabels: Readonly<Record<Exclude<ProviderDriverKind, AcpAgentKind>, string>> = {
  codex: "Codex",
  claude: "Claude Code",
  opencode: "OpenCode",
  pi: "Pi RPC",
  "oh-my-pi": "Oh My Pi",
  ollama: "Ollama",
  "openai-compatible": "OpenAI-compatible HTTP",
  "anthropic-compatible": "Anthropic-compatible HTTP",
  "azure-foundry": "Azure AI Foundry",
  "amazon-bedrock": "Amazon Bedrock",
  "openai-image": "OpenAI Image",
  "gemini-native-image": "Gemini Image",
  "bfl-image": "Black Forest Labs Image",
  "ideogram-image": "Ideogram Image",
  "gemini-video": "Gemini Video",
  "runway-video": "Runway",
  "fal-video": "fal",
  // A bundled kind's name is never borrowed: an outside instance is labelled
  // as what it is, beside its package's own display name.
  "outside-harness-endpoint": "Outside driver",
  "outside-image": "Outside image driver",
  "outside-video": "Outside video driver",
  "acp-agent": "Added ACP agent",
};

export function driverLabel(driverKind: ProviderDriverKind): string {
  return isAcpAgentKind(driverKind)
    ? `${acpAgentProfile(driverKind).name} ACP`
    : driverLabels[driverKind];
}

export function endpointHostOf(instance: ProviderInstance): string | undefined {
  switch (instance.configuration.kind) {
    case "openai-compatible-http":
    case "anthropic-compatible-http":
    case "azure-foundry-openai-http":
    case "ollama-native-http":
      try {
        return new URL(instance.configuration.baseUrl).host;
      } catch {
        return undefined;
      }
    case "amazon-bedrock-converse-http":
      return amazonBedrockRuntimeHost(instance.configuration.region);
    default:
      return undefined;
  }
}

const localExecutionHost = "This computer";

export interface ModelBadge {
  readonly kind: "tools" | "vision" | "reasoning" | "local" | "context-limit";
  readonly label: string;
}

export function modelBadges(
  model: ProviderModel,
  driverKind?: ProviderDriverKind | undefined,
  verifiedToolModelIds: ReadonlyArray<ProviderModelId> = [],
): ReadonlyArray<ModelBadge> {
  const badges: ModelBadge[] = [];
  const toolSupport = resolveCapabilitySupport(
    (model.capabilityEvidence ?? []).filter(({ capability }) => capability === "tool-calling"),
  );
  const providerVerified =
    driverKind !== undefined &&
    isNativeHarnessDriverKind(driverKind) &&
    verifiedToolModelIds.some((id) => String(id) === String(model.id));
  if (
    (toolSupport === "supported" || providerVerified) &&
    (driverKind === undefined
      ? hasVerifiedToolAuthority(model)
      : hasWorkToolAuthority(driverKind, model, verifiedToolModelIds))
  ) {
    badges.push({ kind: "tools", label: "Tools" });
  }
  if (model.inputModalities.includes("image")) {
    badges.push({ kind: "vision", label: "Vision" });
  }
  if (model.reasoning === "supported") {
    badges.push({ kind: "reasoning", label: "Reasoning" });
  }
  if (model.contextLimit !== undefined) {
    badges.push({ kind: "context-limit", label: formatContextLimit(model.contextLimit) });
  }
  return badges;
}

function formatContextLimit(contextLimit: number): string {
  if (contextLimit >= 1_000_000) {
    return `${(contextLimit / 1_000_000).toFixed(contextLimit % 1_000_000 === 0 ? 0 : 1)}M context`;
  }
  if (contextLimit >= 1_000) {
    return `${Math.round(contextLimit / 1_000)}K context`;
  }
  return `${contextLimit} context`;
}

export interface PickerModel {
  readonly model: ProviderModel;
  readonly badges: ReadonlyArray<ModelBadge>;
  readonly toolCapable: boolean;
  /**
   * The model is Chat-only for Octant tools today, and a person can prove
   * otherwise: Octant drives this endpoint itself, so one explicit paid
   * request ("Verify tools") records whether the model calls a tool. Absent
   * for models that are already tool-capable and for runtimes that supply
   * their own tools.
   */
  readonly toolsVerifiable?: true;
  readonly unavailableReason?: string;
  /**
   * The upstream catalog the model came from, when the provider namespaces its
   * model ids. One OpenCode or router instance fronts many catalogs and reports
   * `anthropic/claude-sonnet-4` or `alibaba/qwen3-14b`, while its display name
   * carries only the bare model, so without this the picker shows a hundred
   * models with no way to tell who serves them. Absent when the id is not
   * namespaced. Unrelated to `MultiModelRoutingVendorId`, which names the
   * driver a turn routes through, not where the weights came from.
   */
  readonly catalog?: string;
}

const catalogLabels: Readonly<Record<string, string>> = {
  ai21: "AI21",
  "amazon-bedrock": "Amazon Bedrock",
  deepinfra: "DeepInfra",
  deepseek: "DeepSeek",
  "fireworks-ai": "Fireworks AI",
  "github-copilot": "GitHub Copilot",
  "github-models": "GitHub Models",
  "google-vertex": "Google Vertex",
  "google-vertex-anthropic": "Google Vertex",
  huggingface: "Hugging Face",
  lmstudio: "LM Studio",
  "meta-llama": "Meta Llama",
  moonshotai: "Moonshot AI",
  openai: "OpenAI",
  opencode: "OpenCode",
  openrouter: "OpenRouter",
  togetherai: "Together AI",
  xai: "xAI",
  "z-ai": "Z.ai",
  zai: "Z.ai",
  "zai-coding-plan": "Z.ai Coding Plan",
  zhipuai: "Zhipu AI",
};

/**
 * The catalog segment of a namespaced model id, presented for reading. Ids
 * without a namespace ("claude-sonnet-4", "llama3.1:8b") have no catalog: the
 * provider serves one catalog and naming it would invent a fact.
 */
export function modelCatalog(modelId: ProviderModelId): string | undefined {
  const raw = String(modelId);
  const separator = raw.indexOf("/");
  if (separator < 1) return undefined;
  const segment = raw.slice(0, separator).toLowerCase();
  const known = catalogLabels[segment];
  if (known !== undefined) return known;
  return segment
    .split(/[-_.]/)
    .filter((word) => word !== "")
    .map((word) => `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`)
    .join(" ");
}

/**
 * Every catalog a provider's models come from, in reading order. Empty when the
 * provider does not namespace its ids, which is how a surface decides whether
 * grouping by catalog would tell the user anything.
 */
export function pickerCatalogs(group: PickerGroup): ReadonlyArray<string> {
  const seen = new Set<string>();
  for (const section of group.sections) {
    for (const picker of section.models) {
      if (picker.catalog !== undefined) seen.add(picker.catalog);
    }
  }
  return [...seen].sort((a, b) => a.localeCompare(b));
}

export type PickerSectionId = "tool-capable" | "without-tools" | "all-models";

export interface PickerSection {
  readonly id: PickerSectionId;
  readonly label: string;
  readonly models: ReadonlyArray<PickerModel>;
}

/**
 * Who runs the agent loop for a group's models. Endpoint providers run under
 * Octant Harness and are shown together as that one provider; a coding CLI
 * brings its own loop and stands on its own.
 */
export type PickerRuntime = "octant-harness" | "provider";

export interface PickerGroup {
  readonly instance: ProviderInstance;
  readonly runtime: PickerRuntime;
  readonly readiness: ProviderReadiness;
  /**
   * The host's own sentence behind the readiness — the probe or configuration
   * message the observation already carries. Surfaces render it on groups a
   * person cannot use, so an "Incompatible" or "Degraded" badge states why
   * instead of sitting as a dead end.
   */
  readonly readinessReason?: string | undefined;
  /**
   * The host runs no thread or agent on this account now, because Octant
   * Harness is off. Set only where such accounts were asked for
   * (`withThreadsOff`): one request still gets an answer from their models.
   */
  readonly threadsOff?: true;
  /**
   * Octant Harness is off, so no model here can be chosen for a thread. The
   * account is in the list only to name the one chosen before, and a picker
   * draws it nowhere else.
   */
  readonly keptBack?: true;
  readonly driverLabel: string;
  readonly endpointHost: string | undefined;
  readonly executionHost: string;
  readonly sections: ReadonlyArray<PickerSection>;
  /**
   * Whether the provider can carry Octant-managed tools at all. Absent when
   * the instance was never probed; a surface that offers an app-managed tool
   * (like the Browser tool) reads this so the offer never precedes a refusal.
   */
  readonly appManagedTools?: ProviderCapabilitySupport;
  /**
   * Whether the runtime runs a server Project's turn on the server itself.
   * Absent when it was never probed or does not say, which reads as no.
   */
  readonly serverPlacement?: ProviderCapabilitySupport;
  /**
   * Models individually verified for Octant-managed tools on a provider that
   * leaves the flag unset per deployment (Foundry). Same rule the server
   * applies when a turn ships tools.
   */
  readonly verifiedToolModelIds?: ReadonlyArray<ProviderModelId>;
  /**
   * Whether the provider can carry a started thread's native session on to
   * another of its models. Absent when the instance was never probed.
   */
  readonly modelSwitch?: ProviderCapabilitySupport;
  readonly forceStop?: ProviderCapabilitySupport;
  /** The provider's own slash commands its runtime last listed; absent when none. */
  readonly providerCommands?: ProviderObservedState["commands"];
  /** The provider's own skills and plugins its runtime last listed; absent when none. */
  readonly providerMentions?: ProviderObservedState["mentions"];
  /**
   * Whether this account's threads may choose the runtime's own artifact tool
   * instead of a Canvas, per mode. Absent when the instance was never probed
   * or has no such tool.
   */
  readonly nativeArtifacts?: ProviderObservedState["capabilities"]["nativeArtifacts"];
  /**
   * Whether the provider has a reviewer of its own that can answer approval
   * prompts, which a thread at Auto needs. Absent when never probed.
   */
  readonly harnessAutoReview?: ProviderCapabilitySupport;
  readonly unavailableCurrent?: PickerModel;
  /**
   * A model hidden in Settings but still bound to an existing draft/thread.
   * It remains valid for that binding while staying out of the selectable rows.
   */
  readonly hiddenCurrent?: PickerModel;
  /**
   * Why none of this provider's models can be chosen in this composer, shown
   * above its list. A row's own reason is only its tooltip and a short badge,
   * so a reason the person acts on (a command to run) is spelled out here.
   */
  readonly unavailableNote?: string;
}

export interface ModelPickerSelection {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly modelOptionValues?: ProviderModelOptionValues;
}

export function findPickerModel(
  groups: ReadonlyArray<PickerGroup>,
  selection: ModelPickerSelection | undefined,
): PickerModel | undefined {
  if (selection === undefined) return undefined;
  const group = groups.find((candidate) => candidate.instance.id === selection.providerInstanceId);
  if (group === undefined) return undefined;
  for (const section of group.sections) {
    const model = section.models.find((candidate) => candidate.model.id === selection.modelId);
    if (model !== undefined) return model;
  }
  if (group.hiddenCurrent?.model.id === selection.modelId) return group.hiddenCurrent;
  return undefined;
}

/** Whether a chosen model waits for Octant Harness, in a list built with that choice. */
export function chosenModelWaits(
  groups: ReadonlyArray<PickerGroup>,
  providerInstanceId: ProviderInstanceId | undefined,
): boolean {
  return groups.some(
    (group) => group.keptBack === true && group.instance.id === providerInstanceId,
  );
}

export function isDraftSelectionSelectable(
  groups: ReadonlyArray<PickerGroup>,
  selection: ModelPickerSelection | undefined,
): boolean {
  if (selection === undefined) return true;
  const model = findPickerModel(groups, selection);
  const group = groups.find((candidate) => candidate.instance.id === selection.providerInstanceId);
  // Hidden models remain discoverable for rendering an existing thread's
  // binding, but a draft must never carry an auto-selected hidden model into a
  // new thread. The composer can then choose another visible model.
  return (
    model !== undefined &&
    model.unavailableReason === undefined &&
    group?.hiddenCurrent?.model.id !== selection.modelId
  );
}

// A retained draft pair may become stale while the draft stays open (provider
// disabled, unready, or no longer reporting the model). Re-validate it against
// the current picker groups before it is submitted so the server never rejects
// a selection the UI could no longer offer.
export function resolveDraftProviderSelection(
  groups: ReadonlyArray<PickerGroup>,
  selection: ModelPickerSelection | undefined,
): ModelPickerSelection | undefined {
  return isDraftSelectionSelectable(groups, selection) ? selection : undefined;
}

export interface ModelPickerInput {
  readonly instances: ReadonlyArray<ProviderInstance>;
  readonly observedByInstance: ReadonlyMap<ProviderInstanceId, ProviderObservedState>;
  readonly providerOrder?: ReadonlyArray<ProviderInstanceId> | undefined;
  readonly mode: ThreadRoute;
  readonly currentSelection?: ModelPickerSelection | undefined;
  readonly hiddenModels?: ReadonlyArray<HiddenProviderModelRef> | undefined;
  readonly hostId?: string | undefined;
  /**
   * Lists the accounts that run no threads now as well, each marked
   * `threadsOff`. For a surface that names or sets up a model without starting
   * a thread on it; every other list leaves them out.
   */
  readonly withThreadsOff?: boolean | undefined;
}

const readyReadiness: ReadonlySet<ProviderReadiness> = new Set(["ready", "degraded"]);

/**
 * Can this provider answer with `modelId` right now?
 *
 * `degraded` is not a refusal: a provider whose discovery or streaming is
 * partial still answers with the models it did report (a Foundry profile whose
 * `/models` call confirmed no deployment, for example, still serves its
 * manually configured deployments). Chat therefore accepts a degraded provider
 * whenever the selected model is still in the probed catalog, and every surface
 * that tells the user whether Chat can answer must decide it the same way, so
 * onboarding never calls a provider unusable that Chat would happily use.
 */
export function providerCanServeModel(
  observed: Pick<ProviderObservedState, "readiness" | "models">,
  modelId: ProviderModelId,
): boolean {
  return (
    readyReadiness.has(observed.readiness) &&
    observed.models.some((model) => String(model.id) === String(modelId))
  );
}

/**
 * Can this provider answer with any model it reported? The user has not picked
 * a model yet during first run, so the question is whether some choice exists
 * that {@link providerCanServeModel} would accept.
 */
export function providerCanServeAnyModel(
  observed: Pick<ProviderObservedState, "readiness" | "models">,
): boolean {
  return observed.models.some((model) => providerCanServeModel(observed, model.id));
}

export function buildModelPickerGroups(input: ModelPickerInput): ReadonlyArray<PickerGroup> {
  const ordered = orderProviderInstances(input.instances, input.providerOrder ?? []);
  const hiddenKeys = new Set(
    (input.hiddenModels ?? []).map((ref) => `${ref.providerInstanceId}:${ref.modelId}`),
  );
  const groups: PickerGroup[] = [];
  for (const instance of ordered) {
    if (isRetiredProviderDriverKind(instance.driverKind)) {
      maybeAppendUnavailableCurrent(groups, instance, input, undefined);
      continue;
    }
    if (isMediaProfileDriverKind(instance.driverKind)) continue;
    const observed = input.observedByInstance.get(instance.id);
    if (observed === undefined) {
      maybeAppendUnavailableCurrent(groups, instance, input, observed);
      continue;
    }
    const offered =
      input.withThreadsOff === true
        ? instance.enabled
        : reportedProviderRunsThreads(instance, observed);
    if (!offered || !readyReadiness.has(observed.readiness)) {
      maybeAppendUnavailableCurrent(groups, instance, input, observed);
      continue;
    }
    const orderedModels = orderProviderModels(observed.models, manualModelOrderOf(instance));
    const visibleModels = orderedModels.filter(
      (model) => !hiddenKeys.has(`${instance.id}:${model.id}`),
    );
    const sections = sectionModels(
      visibleModels,
      input.mode,
      instance.driverKind,
      observed.verifiedToolModelIds ?? [],
      observed.capabilities.appManagedTools === "supported",
    );
    const currentSelection = input.currentSelection;
    const hiddenCurrentModel =
      currentSelection !== undefined &&
      currentSelection.providerInstanceId === instance.id &&
      hiddenKeys.has(`${instance.id}:${currentSelection.modelId}`)
        ? orderedModels.find((model) => model.id === currentSelection.modelId)
        : undefined;
    const hiddenCurrent =
      hiddenCurrentModel === undefined
        ? undefined
        : sectionModels(
            [hiddenCurrentModel],
            input.mode,
            instance.driverKind,
            observed.verifiedToolModelIds ?? [],
            observed.capabilities.appManagedTools === "supported",
          )
            .flatMap((section) => section.models)
            .at(0);
    const unavailableCurrent =
      currentSelection !== undefined &&
      currentSelection.providerInstanceId === instance.id &&
      hiddenCurrent === undefined &&
      !orderedModels.some((m) => m.id === currentSelection.modelId)
        ? unavailableCurrentModel(
            currentSelection.modelId,
            observed,
            instance.driverKind,
            observed.verifiedToolModelIds ?? [],
          )
        : undefined;
    groups.push({
      instance,
      runtime: isNativeHarnessDriverKind(instance.driverKind) ? "octant-harness" : "provider",
      readiness: observed.readiness,
      ...(observed.message === undefined ? {} : { readinessReason: observed.message }),
      ...(observed.threadsOff === undefined ? {} : { threadsOff: true as const }),
      driverLabel: driverLabel(instance.driverKind),
      endpointHost: endpointHostOf(instance),
      executionHost: input.hostId ?? localExecutionHost,
      sections,
      appManagedTools: observed.capabilities.appManagedTools,
      ...(observed.capabilities.serverPlacement === undefined
        ? {}
        : { serverPlacement: observed.capabilities.serverPlacement }),
      ...(observed.commands === undefined ? {} : { providerCommands: observed.commands }),
      ...(observed.mentions === undefined ? {} : { providerMentions: observed.mentions }),
      ...(observed.capabilities.forceStop === undefined
        ? {}
        : { forceStop: observed.capabilities.forceStop }),
      ...(observed.capabilities.modelSwitch === undefined
        ? {}
        : { modelSwitch: observed.capabilities.modelSwitch }),
      ...(observed.capabilities.nativeArtifacts === undefined
        ? {}
        : { nativeArtifacts: observed.capabilities.nativeArtifacts }),
      harnessAutoReview: observed.capabilities.harnessAutoReview,
      ...(observed.verifiedToolModelIds === undefined
        ? {}
        : { verifiedToolModelIds: observed.verifiedToolModelIds }),
      ...(unavailableCurrent === undefined ? {} : { unavailableCurrent }),
      ...(hiddenCurrent === undefined ? {} : { hiddenCurrent }),
    });
  }
  return groups;
}

function manualModelOrderOf(instance: ProviderInstance): ReadonlyArray<ProviderModelId> {
  switch (instance.configuration.kind) {
    case "openai-compatible-http":
    case "anthropic-compatible-http":
    case "azure-foundry-openai-http":
    case "amazon-bedrock-converse-http":
      return instance.configuration.manualModelIds;
    default:
      return [];
  }
}

function sectionModels(
  models: ReadonlyArray<ProviderModel>,
  mode: ThreadRoute,
  driverKind: ProviderDriverKind,
  verifiedToolModelIds: ReadonlyArray<ProviderModelId>,
  providerCarriesTools: boolean,
): ReadonlyArray<PickerSection> {
  if (mode === THREAD_ROUTE.text) {
    // A folderless turn on a provider that already carries Octant tools needs no
    // per-model proof, so only the others are offered one.
    const allModels = models.map((model) =>
      toPickerModel(model, driverKind, verifiedToolModelIds, providerCarriesTools),
    );
    return allModels.length === 0 ? [] : [{ id: "all-models", label: "Models", models: allModels }];
  }
  const toolCapable: PickerModel[] = [];
  const withoutTools: PickerModel[] = [];
  for (const model of models) {
    const picker = toPickerModel(model, driverKind, verifiedToolModelIds, false);
    if (picker.toolCapable) {
      toolCapable.push(picker);
    } else {
      withoutTools.push({
        ...picker,
        unavailableReason: toolsUnavailableReason(model, picker.toolsVerifiable === true),
      });
    }
  }
  const sections: PickerSection[] = [];
  if (toolCapable.length > 0) {
    sections.push({ id: "tool-capable", label: "Tool-capable", models: toolCapable });
  }
  if (withoutTools.length > 0) {
    sections.push({
      id: "without-tools",
      label: "Conversation and analysis only",
      models: withoutTools,
    });
  }
  return sections;
}

function toPickerModel(
  model: ProviderModel,
  driverKind: ProviderDriverKind,
  verifiedToolModelIds: ReadonlyArray<ProviderModelId>,
  providerCarriesTools: boolean,
): PickerModel {
  const catalog = modelCatalog(model.id);
  const toolCapable = hasWorkToolAuthority(driverKind, model, verifiedToolModelIds);
  return {
    model,
    badges: modelBadges(model, driverKind, verifiedToolModelIds),
    toolCapable,
    ...(!toolCapable && !providerCarriesTools && isNativeHarnessDriverKind(driverKind)
      ? { toolsVerifiable: true as const }
      : {}),
    ...(catalog === undefined ? {} : { catalog }),
  };
}

function toolsUnavailableReason(model: ProviderModel, verifiable: boolean): string {
  const toolSupport = resolveCapabilitySupport(
    (model.capabilityEvidence ?? []).filter(({ capability }) => capability === "tool-calling"),
  );
  if (toolSupport === "unsupported") {
    return verifiable
      ? "This model was reported without tool calling. It can chat and analyze; verify tools to check it yourself."
      : "This model can chat and analyze, but cannot use tools.";
  }
  if (toolSupport === "unavailable") {
    return verifiable
      ? "Tool calling has not been verified for this model. Verify tools before using them."
      : "Tool calling has not been verified for this model. Run a capability check before using it for tool work.";
  }
  return verifiable
    ? "Tool calling has not been verified for this model. Verify tools before using them."
    : "Tool calling is not verified for this provider instance. It can chat and analyze only.";
}

function unavailableCurrentModel(
  modelId: ProviderModelId,
  observed: ProviderObservedState | undefined,
  driverKind: ProviderDriverKind,
  verifiedToolModelIds: ReadonlyArray<ProviderModelId>,
): PickerModel {
  const catalog = modelCatalog(modelId);
  const existing = observed?.models.find((m) => m.id === modelId);
  // The switch comes first, whatever else is wrong with the endpoint: nothing
  // runs on it before the harness is on.
  const waits = observed?.threadsOff !== undefined;
  if (existing !== undefined) {
    return {
      model: existing,
      badges: modelBadges(existing, driverKind, verifiedToolModelIds),
      toolCapable: hasWorkToolAuthority(driverKind, existing, verifiedToolModelIds),
      unavailableReason: waits
        ? OCTANT_HARNESS_OFF_MESSAGE
        : "This selection is not available from the provider right now.",
      ...(catalog === undefined ? {} : { catalog }),
    };
  }
  const placeholder = placeholderModel(modelId);
  return {
    model: placeholder,
    badges: [],
    toolCapable: false,
    unavailableReason: waits
      ? OCTANT_HARNESS_OFF_MESSAGE
      : "This model is no longer listed by the provider. Choose a current model.",
    ...(catalog === undefined ? {} : { catalog }),
  };
}

function placeholderModel(modelId: ProviderModelId): ProviderModel {
  return {
    id: modelId,
    displayName: String(modelId),
    orderHint: undefined,
    contextLimit: undefined,
    maxOutputTokens: undefined,
    reasoning: "unavailable",
    toolCalling: undefined,
    parallelTools: undefined,
    structuredOutput: undefined,
    streaming: undefined,
    inputModalities: ["text"],
    options: [],
    capabilityEvidence: undefined,
    source: "manual",
    verification: "unverified",
  } as unknown as ProviderModel;
}

function maybeAppendUnavailableCurrent(
  groups: PickerGroup[],
  instance: ProviderInstance,
  input: ModelPickerInput,
  observed: ProviderObservedState | undefined,
): void {
  if (
    input.currentSelection === undefined ||
    input.currentSelection.providerInstanceId !== instance.id
  ) {
    return;
  }
  groups.push({
    instance,
    runtime: isNativeHarnessDriverKind(instance.driverKind) ? "octant-harness" : "provider",
    readiness: observed?.readiness ?? "unavailable",
    ...(observed?.message === undefined ? {} : { readinessReason: observed.message }),
    ...(observed?.threadsOff === undefined ? {} : { keptBack: true as const }),
    driverLabel: driverLabel(instance.driverKind),
    endpointHost: endpointHostOf(instance),
    executionHost: input.hostId ?? localExecutionHost,
    sections: [],
    ...(observed === undefined
      ? {}
      : {
          appManagedTools: observed.capabilities.appManagedTools,
          ...(observed.capabilities.forceStop === undefined
            ? {}
            : { forceStop: observed.capabilities.forceStop }),
        }),
    ...(observed?.capabilities.modelSwitch === undefined
      ? {}
      : { modelSwitch: observed.capabilities.modelSwitch }),
    ...(observed?.capabilities.nativeArtifacts === undefined
      ? {}
      : { nativeArtifacts: observed.capabilities.nativeArtifacts }),
    ...(observed === undefined
      ? {}
      : { harnessAutoReview: observed.capabilities.harnessAutoReview }),
    ...(observed?.verifiedToolModelIds === undefined
      ? {}
      : { verifiedToolModelIds: observed.verifiedToolModelIds }),
    unavailableCurrent: unavailableCurrentModel(
      input.currentSelection.modelId,
      observed,
      instance.driverKind,
      observed?.verifiedToolModelIds ?? [],
    ),
  });
}

/**
 * Can the selected provider and model carry an Octant-managed tool surface
 * such as the Browser? Mirroring the server's send-time check —
 * provider-level `supported`, or a per-model verification for providers that
 * gate tools per deployment — keeps a composer from offering what the turn
 * would only refuse. An unresolved selection stays permissive: the offer
 * would otherwise vanish while a draft's default provider is still settling.
 * A settled selection whose provider is absent — unprobed, disabled, or
 * unready — is refused instead: the host will not carry its tool.
 */
export function pickerGroupCarriesAppManagedTools(
  groups: ReadonlyArray<PickerGroup>,
  selection: ModelPickerSelection | undefined,
): boolean {
  if (selection === undefined) return true;
  const group = groups.find(
    (candidate) => String(candidate.instance.id) === String(selection.providerInstanceId),
  );
  if (group === undefined) return false;
  return (
    group.appManagedTools === "supported" ||
    (group.verifiedToolModelIds?.some((id) => String(id) === String(selection.modelId)) ?? false)
  );
}

/**
 * Whether Octant will send tools to this model: the provider carries them for
 * every model, or a person verified this one. The same rule the server applies
 * when a turn ships tools, so a settings page can say "Chat only" before the
 * agent finds out.
 */
export function modelCarriesAppManagedTools(
  observed: Pick<ProviderObservedState, "capabilities" | "verifiedToolModelIds">,
  modelId: ProviderModelId,
): boolean {
  return (
    observed.capabilities.appManagedTools === "supported" ||
    (observed.verifiedToolModelIds?.some((id) => String(id) === String(modelId)) ?? false)
  );
}

/**
 * Can a delegated child run on `model`? One rule for advertising a target and
 * for admitting a child on it, so the two cannot disagree. Every child carries
 * Octant's tools (its `octant_*` set and the child-run report), so the model
 * must carry them on every runtime: provider-wide support, a person's Verify
 * tools, or, for a runtime that reports `mixed` at Full access, a child that
 * runs at Full access (`level`). An agent runtime must also be `ready` and list
 * the model. A direct endpoint may be `degraded`, because a Foundry deployment
 * that `/models` does not list still serves its manual deployments
 * (`providerCanServeModel`).
 *
 * Rationale: an ACP agent that never negotiated tools, or an OpenCode runtime
 * below Full access, was advertised by `capabilities` and then refused at
 * start with `tools-unsupported`, so the model chose a target that could not run.
 */
export function modelCanTakeDelegatedWork(
  driverKind: ProviderDriverKind,
  observed: Pick<ProviderObservedState, "readiness" | "models"> &
    Partial<Pick<ProviderObservedState, "verifiedToolModelIds" | "threadsOff">> & {
      readonly capabilities?: AppToolCapabilities;
    },
  modelId: ProviderModelId,
  level?: AppToolThreadLevel,
): boolean {
  // A child is a thread of its own, and the host says this account runs none now.
  if (observed.threadsOff !== undefined) return false;
  const carriesTools =
    observed.capabilities?.appManagedTools === "supported" ||
    (observed.verifiedToolModelIds?.some((id) => String(id) === String(modelId)) ?? false) ||
    (level !== undefined &&
      observed.capabilities !== undefined &&
      carriesThreadTools(threadAppToolSupport(observed.capabilities, level)));
  if (!carriesTools) return false;
  if (!isNativeHarnessDriverKind(driverKind)) {
    return (
      observed.readiness === "ready" &&
      observed.models.some((model) => String(model.id) === String(modelId))
    );
  }
  return providerCanServeModel(observed, modelId);
}

/**
 * The choices a started checkout thread can actually take. Its conversation lives
 * in the provider session it opened, so the host refuses a turn on another
 * provider, and on another model unless the provider can carry the session
 * over. Offering those choices let a person switch and then have every later
 * message refused; the picker keeps only what the next turn will accept.
 */
export function startedThreadPickerGroups(
  groups: ReadonlyArray<PickerGroup>,
  selection: ModelPickerSelection,
): ReadonlyArray<PickerGroup> {
  const group = groups.find(
    (candidate) => String(candidate.instance.id) === String(selection.providerInstanceId),
  );
  if (group === undefined) return [];
  if (group.modelSwitch === "supported") return [group];
  const sections = group.sections
    .map((section) => ({
      ...section,
      models: section.models.filter(
        (picker) => String(picker.model.id) === String(selection.modelId),
      ),
    }))
    .filter((section) => section.models.length > 0);
  return [{ ...group, sections }];
}

/**
 * The choices a started checkout thread can take. Its own provider keeps the
 * session, so only the models that provider can carry the session on to are
 * offered from it. Any other provider starts a new session with a disclosed
 * text handoff of the thread's own conversation, so every other provider
 * stays offered, including when the thread's own provider is gone.
 */
export function startedCheckoutThreadPickerGroups(
  groups: ReadonlyArray<PickerGroup>,
  selection: ModelPickerSelection,
): ReadonlyArray<PickerGroup> {
  const current = startedThreadPickerGroups(groups, selection);
  return groups.flatMap((group) =>
    String(group.instance.id) === String(selection.providerInstanceId) ? current : [group],
  );
}

/**
 * The choices a started text or folder thread can take. A provider that keeps
 * the conversation itself holds the thread's session, so only the models it
 * can carry that session on to are offered from it. Every other provider is
 * offered: one that keeps its own session starts a new session with a
 * disclosed text handoff, and one whose history the host holds is sent the
 * history again, as it is every turn. That includes a thread whose own
 * provider is gone.
 */
export function startedConversationPickerGroups(
  groups: ReadonlyArray<PickerGroup>,
  selection: ModelPickerSelection,
): ReadonlyArray<PickerGroup> {
  const current = groups.find(
    (candidate) => String(candidate.instance.id) === String(selection.providerInstanceId),
  );
  if (current !== undefined && providerKeepsConversation(current.instance.driverKind)) {
    return startedCheckoutThreadPickerGroups(groups, selection);
  }
  return groups;
}

export function filterModelPickerGroups(
  groups: ReadonlyArray<PickerGroup>,
  query: string,
): ReadonlyArray<PickerGroup> {
  const trimmed = query.trim().toLowerCase();
  if (trimmed === "") return groups;
  const filtered: PickerGroup[] = [];
  for (const group of groups) {
    const groupText = [
      group.instance.displayName,
      group.driverLabel,
      group.endpointHost ?? "",
      group.executionHost,
    ]
      .join(" ")
      .toLowerCase();
    const providerMatch = groupText.includes(trimmed);
    const matchingSections = group.sections
      .map((section) => ({
        ...section,
        models: section.models.filter((picker) => {
          const modelText = `${picker.model.displayName} ${String(picker.model.id)}`.toLowerCase();
          return providerMatch || modelText.includes(trimmed);
        }),
      }))
      .filter((section) => section.models.length > 0);
    if (matchingSections.length > 0) {
      filtered.push({ ...group, sections: matchingSections });
    } else if (
      providerMatch &&
      group.sections.length === 0 &&
      (group.unavailableCurrent !== undefined || group.hiddenCurrent !== undefined)
    ) {
      filtered.push(group);
    }
  }
  return filtered;
}
