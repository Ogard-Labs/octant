import {
  MAX_NATIVE_HARNESS_SLOT_CANDIDATES,
  NATIVE_HARNESS_BUILT_IN_SLOTS,
  nativeHarnessSlotCandidateKey,
  type NativeHarnessRoutingConfiguration,
  type NativeHarnessSlot,
  type NativeHarnessSlotCandidate,
  type NativeHarnessSlotId,
  type ProviderModel,
} from "@octant/contracts";
import type { VoiceModelHint } from "./voiceModels";

/** The kinds of endpoint Add endpoint connects, in the order it offers them. */
export type EndpointKind =
  | "azure-foundry"
  | "amazon-bedrock"
  | "openai-compatible"
  | "anthropic-compatible"
  | "ollama";

export interface EndpointKindPresentation {
  readonly kind: EndpointKind;
  readonly title: string;
  readonly detail: string;
  /** Whether the endpoint takes a key: Azure always does, Ollama never does. */
  readonly key: "required" | "optional" | "none";
  readonly urlLabel: string;
  readonly urlPlaceholder: string;
  readonly urlHint: string;
  readonly defaultName?: string;
  readonly defaultUrl?: string;
}

export const ENDPOINT_KINDS: ReadonlyArray<EndpointKindPresentation> = [
  {
    kind: "azure-foundry",
    title: "Azure AI Foundry",
    detail: "Your Azure deployments, by name.",
    key: "required",
    urlLabel: "Foundry address",
    urlPlaceholder: "https://<resource>.openai.azure.com/openai/v1/",
    urlHint: "Ends in /openai/v1/. The key is sent as the api-key header.",
  },
  {
    // Signs in at the organization's single sign-on portal, never with a key;
    // its address is built from the region, so the form asks for none.
    kind: "amazon-bedrock",
    title: "Amazon Bedrock",
    detail: "Your organization's AWS account and role, through its single sign-on portal.",
    key: "none",
    urlLabel: "Access portal",
    urlPlaceholder: "https://<name>.awsapps.com/start",
    urlHint: "Your organization's AWS access portal address, as IAM Identity Center shows it.",
    defaultName: "Amazon Bedrock",
  },
  {
    kind: "openai-compatible",
    title: "OpenAI-compatible",
    detail: "Any service that speaks the OpenAI API: a gateway, a router, or a local server.",
    key: "optional",
    urlLabel: "Address",
    urlPlaceholder: "https://gateway.example/v1",
    urlHint: "Usually ends in /v1. Remote addresses need HTTPS.",
  },
  {
    kind: "anthropic-compatible",
    title: "Anthropic-compatible",
    detail: "A service that speaks the Anthropic Messages API.",
    key: "optional",
    urlLabel: "Address",
    urlPlaceholder: "https://api.anthropic.com/v1",
    urlHint: "Usually ends in /v1. Remote addresses need HTTPS.",
    // Filled in, not left as grey placeholder text that reads as already typed.
    defaultUrl: "https://api.anthropic.com/v1",
  },
  {
    kind: "ollama",
    title: "Local (Ollama)",
    detail: "Models already installed in Ollama, on this computer or your network. No key.",
    key: "none",
    urlLabel: "Ollama address",
    urlPlaceholder: "http://127.0.0.1:11434",
    urlHint:
      "Octant connects to Ollama you already run; it doesn't install or start it. Another computer on your network works over HTTP; a public address needs HTTPS.",
    defaultName: "Ollama",
    defaultUrl: "http://127.0.0.1:11434",
  },
];

export function endpointKindPresentation(kind: EndpointKind): EndpointKindPresentation {
  const found = ENDPOINT_KINDS.find((entry) => entry.kind === kind);
  if (found === undefined) throw new Error(`Unknown endpoint kind ${kind}`);
  return found;
}

/**
 * A service Add endpoint offers by name beside the sign-ins: the person pastes
 * a key and the address, protocol and name are already right. A preset makes
 * an ordinary endpoint of its kind; nothing about it reaches the host.
 */
export interface EndpointPreset {
  readonly id: string;
  readonly kind: "openai-compatible";
  readonly displayName: string;
  /** One line under the name: what the service is and what the key costs. */
  readonly detail: string;
  /** The logo mark's key in the provider logo set. */
  readonly glyph: string;
  readonly baseUrl: string;
  readonly protocol: "auto" | "responses" | "chat-completions";
  /** Where the person creates the key, named as a page they can open. */
  readonly keyPage: { readonly label: string; readonly url: string };
  /** Voice models the service serves, so the endpoint can offer them to Voice settings. */
  readonly voice?: VoiceModelHint;
  /** It serves nothing but voice, so no thread can run on its endpoint. */
  readonly voiceOnly?: true;
}

/**
 * Addresses were probed on 2026-10-20: each one answers `/models` with the
 * OpenAI list shape (or 401 without a key, for Mistral) and serves
 * `/chat/completions`. OpenCode's `/inference/openai/v1` base, the one its SDK
 * examples use, does not list models, so the presets use the `/inference/v1`
 * bases, which serve the models route and both OpenAI protocols.
 */
export const ENDPOINT_PRESETS: ReadonlyArray<EndpointPreset> = [
  {
    id: "openai-api",
    kind: "openai-compatible",
    displayName: "OpenAI API",
    detail: "OpenAI models billed through your API account.",
    // OpenAI's own mark, the one its ChatGPT sign-in shows too.
    glyph: "openai-image",
    baseUrl: "https://api.openai.com/v1",
    protocol: "responses",
    keyPage: { label: "the OpenAI API platform", url: "https://platform.openai.com/api-keys" },
    // OpenAI retires its classic /audio/speech models (Jan 6, 2027) and legacy
    // /audio/transcriptions models (Jan 20 / Feb 26, 2027), so only
    // gpt-transcribe is suggested here.
    voice: { transcription: "gpt-transcribe" },
  },
  {
    id: "openrouter-api",
    kind: "openai-compatible",
    displayName: "OpenRouter API",
    detail: "Models from multiple providers with an OpenRouter API key.",
    glyph: "openai-compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    protocol: "chat-completions",
    keyPage: { label: "OpenRouter API keys", url: "https://openrouter.ai/settings/keys" },
  },
  {
    id: "opencode-go",
    kind: "openai-compatible",
    displayName: "OpenCode Go",
    detail: "Open models on the OpenCode Go subscription. Needs the Go plan and its key.",
    glyph: "opencode",
    baseUrl: "https://opencode.ai/inference/go/v1",
    protocol: "auto",
    keyPage: { label: "the OpenCode console", url: "https://opencode.ai/console/go" },
  },
  {
    id: "opencode-zen",
    kind: "openai-compatible",
    displayName: "OpenCode Zen",
    detail: "OpenCode's model gateway, paid per request from your console credits.",
    glyph: "opencode",
    baseUrl: "https://opencode.ai/inference/v1",
    protocol: "auto",
    keyPage: { label: "the OpenCode console", url: "https://opencode.ai/console" },
  },
  {
    id: "mistral",
    kind: "openai-compatible",
    displayName: "Mistral",
    detail: "Mistral's models with a Mistral API key, the same key Vibe uses.",
    glyph: "mistral-vibe",
    baseUrl: "https://api.mistral.ai/v1",
    protocol: "chat-completions",
    keyPage: { label: "Mistral Studio", url: "https://console.mistral.ai/api-keys" },
    // Voxtral 3: transcription over the OpenAI-shaped audio route; speech over
    // Mistral's own dialect (voice_id, base64 reply), which the host speaks.
    voice: { transcription: "voxtral-mini-transcribe-3-0", speech: "voxtral-mini-tts-3-0" },
  },
  {
    id: "xai-api",
    kind: "openai-compatible",
    displayName: "xAI API",
    detail: "Grok models billed through your xAI API account.",
    glyph: "grok",
    baseUrl: "https://api.x.ai/v1",
    protocol: "chat-completions",
    keyPage: { label: "the xAI Console", url: "https://console.x.ai" },
  },
  {
    id: "requesty",
    kind: "openai-compatible",
    displayName: "Requesty",
    detail: "One key for many models, billed by Requesty.",
    glyph: "model-endpoint",
    baseUrl: "https://router.requesty.ai/v1",
    protocol: "chat-completions",
    keyPage: { label: "the Requesty app", url: "https://app.requesty.ai" },
  },
  {
    id: "elevenlabs",
    kind: "openai-compatible",
    displayName: "ElevenLabs",
    detail: "Scribe transcription and multilingual voices billed against your ElevenLabs credits.",
    glyph: "model-endpoint",
    baseUrl: "https://api.elevenlabs.io/v1",
    protocol: "auto",
    keyPage: { label: "ElevenLabs API keys", url: "https://elevenlabs.io/app/settings/api-keys" },
    voice: { transcription: "scribe_v2", speech: "eleven_multilingual_v2" },
    voiceOnly: true,
  },
  {
    id: "huggingface",
    kind: "openai-compatible",
    displayName: "Hugging Face",
    detail:
      "Routed speech and models via router.huggingface.co (shared PRO credits or paid inference).",
    glyph: "model-endpoint",
    baseUrl: "https://router.huggingface.co/v1",
    protocol: "chat-completions",
    keyPage: {
      label: "Hugging Face access tokens",
      url: "https://huggingface.co/settings/tokens",
    },
  },
];

/** The preset whose address an endpoint uses, so its page can offer what the preset knows. */
export function endpointPresetForUrl(baseUrl: string): EndpointPreset | undefined {
  const normalize = (url: string) => url.trim().replace(/\/+$/, "").toLowerCase();
  const wanted = normalize(baseUrl);
  return ENDPOINT_PRESETS.find((entry) => normalize(entry.baseUrl) === wanted);
}

export function endpointPreset(id: string): EndpointPreset {
  const found = ENDPOINT_PRESETS.find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`Unknown endpoint preset ${id}`);
  return found;
}

/**
 * Azure AI Foundry hosts its OpenAI v1 API under these domains. An address on
 * one of them entered as a plain OpenAI-compatible endpoint would miss the
 * api-key header and the deployment list, so Add endpoint suggests switching.
 */
const AZURE_HOST =
  /\.(?:openai\.azure\.com|services\.ai\.azure\.com|cognitiveservices\.azure\.com)$/i;

export function looksLikeAzureFoundry(url: string): boolean {
  try {
    return AZURE_HOST.test(new URL(url.trim()).hostname);
  } catch {
    return false;
  }
}

/** The Foundry OpenAI v1 base an Azure address belongs to: its origin plus /openai/v1/. */
export function azureFoundryBaseUrl(url: string): string {
  try {
    return `${new URL(url.trim()).origin}/openai/v1/`;
  } catch {
    return url;
  }
}

/** A catalogue longer than this is searched rather than listed whole. */
export const MODEL_LIST_LIMIT = 8;

/**
 * The models a search shows, at most `limit` of them, so a catalogue of
 * hundreds never floods the dialog. Chosen models stay listed first so a pick
 * does not vanish when the search changes.
 */
export function modelsToList(
  models: ReadonlyArray<ProviderModel>,
  query: string,
  chosen: ReadonlySet<string>,
  limit: number = MODEL_LIST_LIMIT,
): { readonly listed: ReadonlyArray<ProviderModel>; readonly more: number } {
  const search = query.trim().toLowerCase();
  const matching = models.filter((model) =>
    `${model.displayName} ${String(model.id)}`.toLowerCase().includes(search),
  );
  const ordered = [
    ...matching.filter((model) => chosen.has(String(model.id))),
    ...matching.filter((model) => !chosen.has(String(model.id))),
  ];
  return { listed: ordered.slice(0, limit), more: Math.max(0, ordered.length - limit) };
}

/** What one model's tool check found while Add endpoint was open. */
export type ToolCheck =
  | { readonly kind: "waiting" }
  | { readonly kind: "running" }
  | { readonly kind: "verified" }
  | { readonly kind: "without-tools"; readonly reason: string; readonly retry: boolean };

/**
 * Only a model Octant has seen call its tools may take a harness role or be
 * offered to helper agents: a role or helper runs Octant's tools, so a Chat
 * only model fails closed, even for a job that would send no tools.
 */
export function mayTakeAgentWork(check: ToolCheck | undefined): boolean {
  return check?.kind === "verified";
}

/**
 * The Octant Harness roles Add endpoint can give a verified model, by the
 * names Model roles uses. Reading images is offered only to a model that
 * reads them.
 */
export const ASSIGNABLE_ROLES: ReadonlyArray<{
  readonly id: NativeHarnessSlotId;
  readonly label: string;
  readonly needsImages?: true;
}> = [
  { id: NATIVE_HARNESS_BUILT_IN_SLOTS.default, label: "Builder" },
  { id: NATIVE_HARNESS_BUILT_IN_SLOTS.deep, label: "Hard problems" },
  { id: NATIVE_HARNESS_BUILT_IN_SLOTS.slow, label: "Reviewer" },
  { id: NATIVE_HARNESS_BUILT_IN_SLOTS.task, label: "Scout" },
  { id: NATIVE_HARNESS_BUILT_IN_SLOTS.quick, label: "Quick edit" },
  { id: NATIVE_HARNESS_BUILT_IN_SLOTS.vision, label: "Sees images", needsImages: true },
  { id: NATIVE_HARNESS_BUILT_IN_SLOTS.advisor, label: "Advisor" },
];

/**
 * Makes `candidate` a role's first choice. The models the role already had
 * stay on as its backups, so assigning from Add endpoint never drops a choice
 * the person made before; the list keeps the routing table's ceiling.
 */
export function withFirstChoice(
  configuration: NativeHarnessRoutingConfiguration,
  slotId: NativeHarnessSlotId,
  candidate: NativeHarnessSlotCandidate,
): NativeHarnessRoutingConfiguration {
  const key = nativeHarnessSlotCandidateKey(candidate);
  const existing = configuration.slots.find((slot) => String(slot.id) === String(slotId));
  const others = (existing?.candidates ?? []).filter(
    (entry) => nativeHarnessSlotCandidateKey(entry) !== key,
  );
  const candidates = [candidate, ...others].slice(0, MAX_NATIVE_HARNESS_SLOT_CANDIDATES);
  // The overflow promotion may not repeat a model in the chain, so one that
  // just became the first choice stops being the promotion. The role's own
  // flags are the person's and stay as they were.
  const { overflowPromotion: promotion, ...kept } = existing ?? { id: slotId };
  const slot: NativeHarnessSlot = {
    ...kept,
    id: slotId,
    candidates,
    ...(promotion === undefined || nativeHarnessSlotCandidateKey(promotion) === key
      ? {}
      : { overflowPromotion: promotion }),
  };
  return {
    ...configuration,
    slots: [...configuration.slots.filter((entry) => String(entry.id) !== String(slotId)), slot],
  };
}
