import {
  MISTRAL_VOXTRAL_3_SYNTHESIS_PRESETS,
  MISTRAL_VOXTRAL_3_TRANSCRIPTION_PRESETS,
  MISTRAL_VOXTRAL_VOICE_PRESETS,
  type OpenAiCompatibleProviderInstance,
  type ProviderInstance,
  type ProviderModelId,
  type SpeechEndpointRef,
  type SpeechLocalEngineStatus,
  type SpeechSynthesisEndpointRef,
  type VoiceSettings,
} from "@octant/contracts";
import {
  isElevenLabsApiBaseUrl,
  isHuggingFaceRouterBaseUrl,
  isOpenAiApiBaseUrl,
  isOpenRouterApiBaseUrl,
  isSpeechEligibleInstance,
  openAiSpeechAuthenticationProblem,
  resolveSpeechEndpoint,
  resolveTranscriptionEndpoint,
} from "./speechPolicy";
import { streamingTranscriptionRouteOf } from "./streamingDictationPolicy";
import {
  huggingFaceSubscriptionOAuthOffer,
  subscriptionDescriptorIdOf,
} from "./subscriptionOAuthCatalog";

/** 2027-04-30T00:00:00.000Z — Mistral's announced retirement of Voxtral 2 models. */
export const MISTRAL_VOXTRAL_2_RETIREMENT_AT_MS = Date.UTC(2027, 3, 30, 0, 0, 0);
export const MISTRAL_VOXTRAL_2_RETIREMENT_DATE_LABEL = "April 30, 2027";

const RETIRING_MISTRAL_VOXTRAL_2_PATTERN =
  /^(?:voxtral-mini-latest|voxtral-small-latest|voxtral-mini-2507|voxtral-small-2507|voxtral-mini-transcribe-2(?:-[a-z0-9._-]+)?|voxtral-mini-tts-2603)$/i;

export type VoiceOperationKind =
  | "clip-transcription"
  | "live-transcription"
  | "read-aloud"
  | "file-narration"
  | "live-call";

export type VoiceCapabilityAvailability =
  | "available"
  | "setup-needed"
  | "unknown"
  | "exhausted"
  | "unavailable";

export interface VoiceOperationCapability {
  readonly operation: VoiceOperationKind;
  readonly availability: VoiceCapabilityAvailability;
  readonly destination: string;
  readonly billingPrincipal: string;
  readonly mayIncurCharges: boolean;
  readonly billingConsentRequired: boolean;
  readonly reason: string;
}

export interface VoiceSetupPathOption {
  readonly path: "local" | "connected-account" | "connect-provider";
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly availability: VoiceCapabilityAvailability;
  readonly audioDestination: string;
  readonly billingDisclosure: string;
  readonly mayIncurCharges: boolean;
  readonly billingConsentRequired: boolean;
  readonly instanceId?: ProviderInstance["id"] | undefined;
  readonly suggestedTranscriptionModel?: string | undefined;
  readonly suggestedLiveTranscriptionModel?: string | undefined;
  readonly suggestedSynthesisModel?: string | undefined;
  readonly suggestedVoiceId?: string | undefined;
  readonly suggestedVoiceLabel?: string | undefined;
  readonly reason: string;
}

export interface VoiceRouteDisclosure {
  readonly audioDestination: string;
  readonly billingAccount: string;
  readonly mayIncurCharges: boolean;
  readonly keepsCodingAgentUnchanged: true;
  readonly summary: string;
}

export interface CodexNativeVoiceFeasibility {
  readonly available: false;
  readonly inspectedCliVersion: string;
  readonly reason: string;
  readonly blockingConstraints: ReadonlyArray<string>;
}

export interface MistralVoxtralRetirement {
  readonly status: "retiring" | "retired";
  readonly modelId: ProviderModelId;
  readonly retiresAtMs: number;
  readonly reason: string;
}

function hostnameOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname.toLowerCase().replace(/\.+$/, "");
  } catch {
    return "";
  }
}

export function isMistralApiBaseUrl(baseUrl: string): boolean {
  return hostnameOf(baseUrl) === "api.mistral.ai";
}

export function isMistralApiSpeechEndpoint(
  instance: ProviderInstance,
): instance is OpenAiCompatibleProviderInstance {
  return (
    isSpeechEligibleInstance(instance) &&
    isMistralApiBaseUrl(instance.configuration.baseUrl) &&
    instance.configuration.authentication === "bearer"
  );
}

export function isRetiringMistralVoxtral2ModelId(modelId: string): boolean {
  return RETIRING_MISTRAL_VOXTRAL_2_PATTERN.test(modelId.trim().toLowerCase());
}

/**
 * Checks whether a saved transcription or synthesis reference targets a
 * retiring Mistral Voxtral 2 model on `api.mistral.ai`. Private compatible
 * servers reusing those IDs are unaffected.
 */
export function mistralVoxtralRetirementFor(
  ref: SpeechEndpointRef | SpeechSynthesisEndpointRef | undefined,
  instances: ReadonlyArray<ProviderInstance>,
  now: number = Date.now(),
): MistralVoxtralRetirement | undefined {
  if (ref === undefined) return undefined;
  const instance = instances.find(
    (candidate) => String(candidate.id) === String(ref.providerInstanceId),
  );
  if (instance === undefined || !isMistralApiSpeechEndpoint(instance)) return undefined;
  if (!isRetiringMistralVoxtral2ModelId(String(ref.modelId))) return undefined;
  if (now >= MISTRAL_VOXTRAL_2_RETIREMENT_AT_MS) {
    return {
      status: "retired",
      modelId: ref.modelId,
      retiresAtMs: MISTRAL_VOXTRAL_2_RETIREMENT_AT_MS,
      reason: `Mistral retired ${String(ref.modelId)} on ${MISTRAL_VOXTRAL_2_RETIREMENT_DATE_LABEL}. Switch to Voxtral 3 (${MISTRAL_VOXTRAL_3_TRANSCRIPTION_PRESETS[0]} / ${MISTRAL_VOXTRAL_3_SYNTHESIS_PRESETS[0]}) in Settings › Voice, images & video.`,
    };
  }
  return {
    status: "retiring",
    modelId: ref.modelId,
    retiresAtMs: MISTRAL_VOXTRAL_2_RETIREMENT_AT_MS,
    reason: `Mistral is retiring ${String(ref.modelId)} on ${MISTRAL_VOXTRAL_2_RETIREMENT_DATE_LABEL}. Upgrade to Voxtral 3 before then.`,
  };
}

/**
 * Documents the evaluated feasibility of using a signed-in Codex CLI account's
 * experimental `thread/realtime/*` WebRTC surface for Octant voice calls.
 * Always fails closed until a non-autonomous, Octant-delegated protocol is
 * verified so native Codex voice never bypasses Octant approvals or blocks
 * provider-independent calls.
 */
export function codexNativeVoiceFeasibility(options?: {
  readonly codexSignedIn?: boolean;
}): CodexNativeVoiceFeasibility {
  const signedInNote =
    options?.codexSignedIn === true ? "Your Codex sign-in works for coding turns, but " : "";
  return {
    available: false,
    inspectedCliVersion: "0.180.0",
    reason: `${signedInNote}Codex's subscription-backed realtime voice requires conversational mode that can start tasks on its own and paraphrase output, so Octant keeps it off to protect permissions and approvals. Use local speech, Mistral Voxtral 3, or an API key while keeping Codex as your coding agent.`,
    blockingConstraints: [
      "Subscription-backed WebRTC requires conversational mode rather than isolated transcription or Octant-controlled delegation.",
      "Spoken output can paraphrase verbatim replies, violating editable dictation and approval-card boundaries.",
      "OpenAI's third-party Sign in with ChatGPT excludes audio input and transcription.",
    ],
  };
}

/**
 * Builds the honest per-operation capability matrix for the current host,
 * voice settings, local speech engine, and provider instances. Never infers
 * speech eligibility from a chat model list.
 */
export function voiceCapabilityMatrixOf(input: {
  readonly settings: VoiceSettings;
  readonly instances: ReadonlyArray<ProviderInstance>;
  readonly localEngine?: SpeechLocalEngineStatus | undefined;
  readonly systemSpeechAvailable?: boolean | undefined;
  readonly now?: number | undefined;
}): ReadonlyArray<VoiceOperationCapability> {
  const now = input.now ?? Date.now();
  const localChosen = input.settings.transcriptionEngine === "apple-speech";
  const sttRes = resolveTranscriptionEndpoint(input.settings, input.instances);
  const ttsRes = resolveSpeechEndpoint(input.settings.synthesis, input.instances, { now });
  const streamRoute = streamingTranscriptionRouteOf(
    input.settings,
    input.instances,
    input.localEngine,
  );

  const clipStt: VoiceOperationCapability = localChosen
    ? input.localEngine?.status === "ready"
      ? {
          operation: "clip-transcription",
          availability: "available",
          destination: "This Mac (Apple Speech on-device)",
          billingPrincipal: "No API account (on-device)",
          mayIncurCharges: false,
          billingConsentRequired: false,
          reason: "On-device Apple Speech is ready.",
        }
      : {
          operation: "clip-transcription",
          availability:
            input.localEngine?.status === "not-downloaded" ? "setup-needed" : "unavailable",
          destination: "This Mac (Apple Speech on-device)",
          billingPrincipal: "No API account (on-device)",
          mayIncurCharges: false,
          billingConsentRequired: false,
          reason:
            input.localEngine?.status === "not-downloaded"
              ? "Download Apple's on-device speech model in Voice settings."
              : "Apple Speech is not ready on this computer.",
        }
    : sttRes.status === "ready"
      ? {
          operation: "clip-transcription",
          availability: "available",
          destination: `${sttRes.instance.displayName} (${String(sttRes.modelId)})`,
          billingPrincipal: billingLabelForInstance(sttRes.instance),
          mayIncurCharges: sttRes.instance.configuration.authentication === "bearer",
          billingConsentRequired: sttRes.instance.configuration.authentication === "bearer",
          reason: `Dictation sends audio clips to ${sttRes.instance.displayName}.`,
        }
      : {
          operation: "clip-transcription",
          availability: sttRes.status === "unconfigured" ? "setup-needed" : "unavailable",
          destination: "Not configured",
          billingPrincipal: "None",
          mayIncurCharges: false,
          billingConsentRequired: false,
          reason:
            sttRes.status === "unavailable"
              ? sttRes.reason
              : "Choose Apple Speech on this Mac or a transcription endpoint.",
        };

  const liveStt: VoiceOperationCapability = streamRoute.supported
    ? {
        operation: "live-transcription",
        availability: "available",
        destination:
          streamRoute.route === "local"
            ? "This Mac (Apple Speech on-device)"
            : `${streamRoute.instance.displayName} (${String(streamRoute.modelId)})`,
        billingPrincipal:
          streamRoute.route === "local"
            ? "No API account (on-device)"
            : billingLabelForInstance(streamRoute.instance),
        mayIncurCharges: streamRoute.route === "cloud",
        billingConsentRequired: streamRoute.route === "cloud",
        reason: streamRoute.disclosure,
      }
    : {
        operation: "live-transcription",
        availability: clipStt.availability === "available" ? "unavailable" : "setup-needed",
        destination: clipStt.destination,
        billingPrincipal: clipStt.billingPrincipal,
        mayIncurCharges: clipStt.mayIncurCharges,
        billingConsentRequired: clipStt.billingConsentRequired,
        reason: streamRoute.reason,
      };

  const readAloud: VoiceOperationCapability =
    ttsRes.status === "ready"
      ? {
          operation: "read-aloud",
          availability: "available",
          destination: `${ttsRes.instance.displayName} (${String(ttsRes.modelId)})`,
          billingPrincipal: billingLabelForInstance(ttsRes.instance),
          mayIncurCharges: ttsRes.instance.configuration.authentication === "bearer",
          billingConsentRequired: ttsRes.instance.configuration.authentication === "bearer",
          reason: `Replies are synthesized by ${ttsRes.instance.displayName}.`,
        }
      : input.settings.synthesis !== undefined
        ? {
            operation: "read-aloud",
            availability: "unavailable",
            destination: "Saved provider voice unavailable",
            billingPrincipal: "Saved voice (paused)",
            mayIncurCharges: false,
            billingConsentRequired: false,
            reason:
              ttsRes.status === "unavailable"
                ? ttsRes.reason
                : "Your saved provider voice cannot play right now.",
          }
        : input.systemSpeechAvailable === true
          ? {
              operation: "read-aloud",
              availability: "available",
              destination: "This computer's speech voices",
              billingPrincipal: "No API account (system voice)",
              mayIncurCharges: false,
              billingConsentRequired: false,
              reason: "Uses this computer's own voices without an API key.",
            }
          : {
              operation: "read-aloud",
              availability: "setup-needed",
              destination: "Not configured",
              billingPrincipal: "None",
              mayIncurCharges: false,
              billingConsentRequired: false,
              reason: "Configure a speech voice or use a browser with system speech.",
            };

  const fileNarration: VoiceOperationCapability =
    ttsRes.status === "ready" && !isElevenLabsApiBaseUrl(ttsRes.instance.configuration.baseUrl)
      ? {
          operation: "file-narration",
          availability: "available",
          destination: `${ttsRes.instance.displayName} (${String(ttsRes.modelId)})`,
          billingPrincipal: billingLabelForInstance(ttsRes.instance),
          mayIncurCharges: ttsRes.instance.configuration.authentication === "bearer",
          billingConsentRequired: ttsRes.instance.configuration.authentication === "bearer",
          reason: "Agent narration writes audio files through your configured provider voice.",
        }
      : {
          operation: "file-narration",
          availability: "unavailable",
          destination:
            ttsRes.status === "ready" &&
            isElevenLabsApiBaseUrl(ttsRes.instance.configuration.baseUrl)
              ? "ElevenLabs (file narration disabled until verified)"
              : "Requires a provider synthesis endpoint",
          billingPrincipal: "None",
          mayIncurCharges: false,
          billingConsentRequired: false,
          reason:
            ttsRes.status === "ready" &&
            isElevenLabsApiBaseUrl(ttsRes.instance.configuration.baseUrl)
              ? "ElevenLabs file narration stays disabled unless separately verified."
              : "File narration requires a working provider voice endpoint.",
        };

  const liveCallReady =
    clipStt.availability === "available" && readAloud.availability === "available";
  const liveCall: VoiceOperationCapability = {
    operation: "live-call",
    availability: liveCallReady ? "available" : "setup-needed",
    destination: liveCallReady
      ? `Input: ${clipStt.destination} · Output: ${readAloud.destination}`
      : "Requires both microphone transcription and read-aloud",
    billingPrincipal:
      clipStt.mayIncurCharges || readAloud.mayIncurCharges
        ? `${clipStt.billingPrincipal} / ${readAloud.billingPrincipal}`
        : "No separate speech API charges (on-device / system)",
    mayIncurCharges: clipStt.mayIncurCharges || readAloud.mayIncurCharges,
    billingConsentRequired: clipStt.mayIncurCharges || readAloud.mayIncurCharges,
    reason: liveCallReady
      ? "Hands-free agent calls run through your chosen text agent using these speech routes."
      : "Set up both speech input and read-aloud to start hands-free agent calls.",
  };

  return [clipStt, liveStt, readAloud, fileNarration, liveCall];
}

/**
 * Produces the three guided setup paths in recommended order:
 * 1. Use this computer (on-device, no API key)
 * 2. Use a connected account (existing verified Mistral / OpenAI API / custom compatible endpoints,
 *    with honest exclusions for ChatGPT plan, OpenCode Go, and Codex native voice)
 * 3. Connect a provider (guided API key or sign-in setup with explicit billing disclosure)
 */
export function voiceSetupPathsOf(input: {
  readonly instances: ReadonlyArray<ProviderInstance>;
  readonly localEngine?: SpeechLocalEngineStatus | undefined;
  readonly systemSpeechAvailable?: boolean | undefined;
  readonly codexSignedIn?: boolean | undefined;
  readonly huggingFaceClientId?: string | undefined;
}): ReadonlyArray<VoiceSetupPathOption> {
  const options: Array<VoiceSetupPathOption> = [];

  // Path 1: Use this computer
  const localReady = input.localEngine?.status === "ready";
  const localNeedsDownload = input.localEngine?.status === "not-downloaded";
  const localSupported =
    input.localEngine !== undefined && input.localEngine.status !== "unsupported";
  options.push({
    path: "local",
    id: "this-computer",
    title: "Use this computer",
    subtitle: localSupported
      ? "Apple Speech on this Mac + local system voices"
      : "Local system voices for read-aloud",
    availability:
      localReady || input.systemSpeechAvailable === true
        ? localNeedsDownload
          ? "setup-needed"
          : "available"
        : localNeedsDownload
          ? "setup-needed"
          : "unavailable",
    audioDestination: "Stays on this computer",
    billingDisclosure: "Free on-device processing. No API key or speech charges.",
    mayIncurCharges: false,
    billingConsentRequired: false,
    reason: localReady
      ? "On-device Apple Speech and system voices are ready."
      : localNeedsDownload
        ? "Apple's on-device speech model needs a one-time download (explicit button press)."
        : input.systemSpeechAvailable === true
          ? "System voices can read replies aloud locally; add an endpoint for dictation."
          : "On-device dictation needs macOS 26 or later.",
  });

  // Path 2: Use a connected account (inspect existing endpoints honestly)
  for (const instance of input.instances) {
    if (!isSpeechEligibleInstance(instance)) continue;
    const host = hostnameOf(instance.configuration.baseUrl);
    const oauthId = subscriptionDescriptorIdOf(instance.configuration);

    if (host === "opencode.ai" && instance.configuration.baseUrl.includes("/go/")) {
      options.push({
        path: "connected-account",
        id: `connected:${String(instance.id)}`,
        title: instance.displayName,
        subtitle: "OpenCode Go subscription",
        availability: "unavailable",
        audioDestination: "Not supported for audio",
        billingDisclosure: "OpenCode Go excludes speech endpoints.",
        mayIncurCharges: false,
        billingConsentRequired: false,
        instanceId: instance.id,
        reason:
          "OpenCode Go covers chat models only and excludes audio transcription and synthesis.",
      });
      continue;
    }

    if (isOpenAiApiBaseUrl(instance.configuration.baseUrl) && oauthId === "chatgpt-plan") {
      options.push({
        path: "connected-account",
        id: `connected:${String(instance.id)}`,
        title: instance.displayName,
        subtitle: "Sign in with ChatGPT",
        availability: "unavailable",
        audioDestination: "Excluded by OpenAI ChatGPT sign-in",
        billingDisclosure:
          "ChatGPT plan sign-in excludes audio endpoints. Eligible Pro/Business plans include claimable API credits via an OpenAI API key.",
        mayIncurCharges: false,
        billingConsentRequired: false,
        instanceId: instance.id,
        reason: openAiSpeechAuthenticationProblem(instance) ?? "ChatGPT sign-in excludes speech.",
      });
      continue;
    }

    if (
      isMistralApiBaseUrl(instance.configuration.baseUrl) &&
      instance.configuration.authentication === "bearer"
    ) {
      options.push({
        path: "connected-account",
        id: `connected:${String(instance.id)}`,
        title: `${instance.displayName} (Voxtral 3)`,
        subtitle: "Norwegian & English dictation + Lars voice",
        availability: instance.enabled ? "available" : "unavailable",
        audioDestination: "Mistral API (api.mistral.ai)",
        billingDisclosure:
          "Paid Mistral Pro, Max, and Team plans include a separate API allowance; usage beyond any included allowance is billed by Mistral.",
        mayIncurCharges: true,
        billingConsentRequired: true,
        instanceId: instance.id,
        suggestedTranscriptionModel: MISTRAL_VOXTRAL_3_TRANSCRIPTION_PRESETS[0],
        suggestedLiveTranscriptionModel: MISTRAL_VOXTRAL_3_TRANSCRIPTION_PRESETS[1],
        suggestedSynthesisModel: MISTRAL_VOXTRAL_3_SYNTHESIS_PRESETS[0],
        suggestedVoiceId: MISTRAL_VOXTRAL_VOICE_PRESETS[0].id,
        suggestedVoiceLabel: MISTRAL_VOXTRAL_VOICE_PRESETS[0].label,
        reason: instance.enabled
          ? "Ready with Voxtral 3 transcription and speech synthesis."
          : "Enable this Mistral endpoint under Octant Harness to use it for voice.",
      });
      continue;
    }

    if (
      isOpenAiApiBaseUrl(instance.configuration.baseUrl) &&
      openAiSpeechAuthenticationProblem(instance) === undefined
    ) {
      options.push({
        path: "connected-account",
        id: `connected:${String(instance.id)}`,
        title: `${instance.displayName} (API key)`,
        subtitle: "Dictation & live transcription",
        availability: instance.enabled ? "available" : "unavailable",
        audioDestination: "OpenAI API (api.openai.com)",
        billingDisclosure:
          "Billed to your OpenAI API organization (eligible Pro/Business accounts can activate included monthly API credits; overage uses purchased credits).",
        mayIncurCharges: true,
        billingConsentRequired: true,
        instanceId: instance.id,
        suggestedTranscriptionModel: "gpt-transcribe",
        suggestedLiveTranscriptionModel: "gpt-live-transcribe",
        reason: instance.enabled
          ? "Ready for OpenAI transcription; pair with local voices or Mistral for read-aloud."
          : "Enable this OpenAI endpoint under Octant Harness to use it.",
      });
      continue;
    }

    if (
      isElevenLabsApiBaseUrl(instance.configuration.baseUrl) &&
      instance.configuration.authentication === "bearer"
    ) {
      options.push({
        path: "connected-account",
        id: `connected:${String(instance.id)}`,
        title: `${instance.displayName} (Scribe & Voices)`,
        subtitle:
          "Multilingual Scribe STT + ElevenLabs voices (credits balance not queried automatically)",
        availability: instance.enabled ? "available" : "unavailable",
        audioDestination: "ElevenLabs API (api.elevenlabs.io)",
        billingDisclosure:
          "Uses ElevenLabs subscription credits via your stored API key; remaining balance is unknown here and paid overage follows your ElevenLabs plan. Sample previews require explicit confirmation.",
        mayIncurCharges: true,
        billingConsentRequired: true,
        instanceId: instance.id,
        suggestedTranscriptionModel: "scribe_v2",
        suggestedLiveTranscriptionModel: "scribe_v3_live",
        suggestedSynthesisModel: "eleven_multilingual_v2",
        reason: instance.enabled
          ? "Ready for direct ElevenLabs Scribe transcription and voice playback (file narration and paired routes stay off)."
          : "Enable this ElevenLabs endpoint under Octant Harness to use it for voice.",
      });
      continue;
    }

    if (isHuggingFaceRouterBaseUrl(instance.configuration.baseUrl)) {
      const signedIn = oauthId === "huggingface";
      options.push({
        path: "connected-account",
        id: `connected:${String(instance.id)}`,
        title: `${instance.displayName} (${signedIn ? "OAuth" : "Token"})`,
        subtitle: "Routed speech via router.huggingface.co",
        availability: instance.enabled ? "available" : "unavailable",
        audioDestination:
          "Hugging Face Inference Router (router.huggingface.co) -> external inference providers",
        billingDisclosure:
          "Draws from shared Hugging Face PRO compute credits (remaining balance is not guaranteed positive); usage beyond included credits bills your Hugging Face account and routes audio to external inference providers.",
        mayIncurCharges: true,
        billingConsentRequired: true,
        instanceId: instance.id,
        reason: instance.enabled
          ? "Configured for /v1/audio/transcriptions and /v1/audio/speech on router.huggingface.co (model availability depends on the selected upstream inference provider)."
          : "Enable this Hugging Face endpoint under Octant Harness to use it for voice.",
      });
      continue;
    }

    if (isOpenRouterApiBaseUrl(instance.configuration.baseUrl)) {
      options.push({
        path: "connected-account",
        id: `connected:${String(instance.id)}`,
        title: `${instance.displayName} (Credit-funded API)`,
        subtitle: "Credit-funded API account (distinct from included subscriptions)",
        availability: instance.enabled ? "available" : "unavailable",
        audioDestination: instance.configuration.baseUrl,
        billingDisclosure:
          "OpenRouter is a credit-funded API account, not an included subscription. Audio requests bill your OpenRouter credit balance.",
        mayIncurCharges: true,
        billingConsentRequired: true,
        instanceId: instance.id,
        reason:
          "OpenRouter stays credit-funded and separate from included subscription allowances.",
      });
      continue;
    }

    if (instance.enabled) {
      const metered = instance.configuration.authentication === "bearer";
      options.push({
        path: "connected-account",
        id: `connected:${String(instance.id)}`,
        title: instance.displayName,
        subtitle: metered
          ? "Connected compatible API endpoint"
          : "Local or private compatible server",
        availability: "available",
        audioDestination: instance.configuration.baseUrl,
        billingDisclosure: metered
          ? `Audio is sent to ${instance.displayName} and billed under that provider account.`
          : `Audio stays on ${instance.configuration.baseUrl} with no API key.`,
        mayIncurCharges: metered,
        billingConsentRequired: metered,
        instanceId: instance.id,
        reason: "Compatible OpenAI-shaped speech endpoint ready to assign.",
      });
    }
  }

  // Always show honest Codex sign-in feasibility card when Codex is signed in
  // (never silently enabling unverified subscription WebRTC).
  if (input.codexSignedIn === true) {
    const codex = codexNativeVoiceFeasibility({ codexSignedIn: true });
    options.push({
      path: "connected-account",
      id: "connected:codex-native-voice",
      title: "Codex sign-in native voice",
      subtitle: "Evaluated — unavailable for Octant-governed calls",
      availability: "unavailable",
      audioDestination: "Not enabled",
      billingDisclosure: "No voice charges incurred.",
      mayIncurCharges: false,
      billingConsentRequired: false,
      reason: codex.reason,
    });
  }

  // Path 3: Connect a provider
  options.push(
    {
      path: "connect-provider",
      id: "preset:mistral",
      title: "Mistral (Voxtral 3)",
      subtitle: "Norwegian & English STT + TTS, included API allowance on paid plans",
      availability: "setup-needed",
      audioDestination: "Mistral API (api.mistral.ai)",
      billingDisclosure:
        "Requires a Mistral API key. Paid plans include an API allowance; additional usage is billed by Mistral.",
      mayIncurCharges: true,
      billingConsentRequired: true,
      suggestedTranscriptionModel: MISTRAL_VOXTRAL_3_TRANSCRIPTION_PRESETS[0],
      suggestedLiveTranscriptionModel: MISTRAL_VOXTRAL_3_TRANSCRIPTION_PRESETS[1],
      suggestedSynthesisModel: MISTRAL_VOXTRAL_3_SYNTHESIS_PRESETS[0],
      suggestedVoiceId: MISTRAL_VOXTRAL_VOICE_PRESETS[0].id,
      suggestedVoiceLabel: MISTRAL_VOXTRAL_VOICE_PRESETS[0].label,
      reason: "Add a Mistral endpoint under Octant Harness to enable Voxtral 3.",
    },
    {
      path: "connect-provider",
      id: "preset:openai-api",
      title: "OpenAI API",
      subtitle: "Transcription & GPT-Live (eligible Pro/Business API credits after activation)",
      availability: "setup-needed",
      audioDestination: "OpenAI API (api.openai.com)",
      billingDisclosure:
        "Requires an OpenAI API key. Activated Pro/Business API credits may cover usage; overage uses purchased credits.",
      mayIncurCharges: true,
      billingConsentRequired: true,
      suggestedTranscriptionModel: "gpt-transcribe",
      suggestedLiveTranscriptionModel: "gpt-live-transcribe",
      reason: "Add an OpenAI API key under Octant Harness.",
    },
    {
      path: "connect-provider",
      id: "preset:elevenlabs",
      title: "ElevenLabs",
      subtitle: "Multilingual Scribe STT & expressive voices",
      availability: "setup-needed",
      audioDestination: "ElevenLabs API (api.elevenlabs.io)",
      billingDisclosure:
        "Uses ElevenLabs subscription credits via an API key; overage or paid tiers follow your ElevenLabs plan.",
      mayIncurCharges: true,
      billingConsentRequired: true,
      suggestedTranscriptionModel: "scribe_v2",
      suggestedLiveTranscriptionModel: "scribe_v3_live",
      suggestedSynthesisModel: "eleven_multilingual_v2",
      reason: "Add an ElevenLabs API key under Octant Harness.",
    },
    {
      path: "connect-provider",
      id: "preset:huggingface",
      title: "Hugging Face",
      subtitle:
        huggingFaceSubscriptionOAuthOffer(input.huggingFaceClientId) !== undefined
          ? "Sign in with Hugging Face (PKCE) or paste a manual token"
          : "Manual token ready (Sign in with Hugging Face unavailable until OAuth client registration is configured)",
      availability: "setup-needed",
      audioDestination: "Hugging Face Inference Router (router.huggingface.co)",
      billingDisclosure:
        "Uses shared PRO compute credits or paid inference routing; remaining balance is not guaranteed positive and external inference providers may process audio.",
      mayIncurCharges: true,
      billingConsentRequired: true,
      reason:
        huggingFaceSubscriptionOAuthOffer(input.huggingFaceClientId) !== undefined
          ? "Sign in with Hugging Face (openid, profile, inference-api) or paste a token under Octant Harness."
          : "OAuth registration is unavailable on this host; add a Hugging Face token under Octant Harness instead.",
    },
    {
      path: "connect-provider",
      id: "preset:google-gemini",
      title: "Google Gemini",
      subtitle: "Gemini Live & Google speech (eligible AI Pro/Ultra developer credits)",
      availability: "setup-needed",
      audioDestination: "Google Generative Language API (generativelanguage.googleapis.com)",
      billingDisclosure:
        "Requires a Google API key and linked project. Eligible Google AI developer credits require manual activation; overage bills the Google Cloud project.",
      mayIncurCharges: true,
      billingConsentRequired: true,
      suggestedLiveTranscriptionModel: "gemini-transcribe-live-1",
      reason: "Add a Google Gemini API key under Octant Harness.",
    },
  );

  return options;
}

/** Plain disclosure of where audio goes and who pays for the current Voice settings. */
export function voiceRouteDisclosureOf(
  settings: VoiceSettings,
  instances: ReadonlyArray<ProviderInstance>,
  localEngine?: SpeechLocalEngineStatus,
): VoiceRouteDisclosure {
  const localStt = settings.transcriptionEngine === "apple-speech";
  const sttRes = resolveTranscriptionEndpoint(settings, instances);
  const ttsRes = resolveSpeechEndpoint(settings.synthesis, instances);

  const inDest = localStt
    ? localEngine?.status === "ready"
      ? "This Mac (on-device)"
      : "This Mac (model not downloaded)"
    : sttRes.status === "ready"
      ? `${sttRes.instance.displayName} (${String(sttRes.modelId)})`
      : "Off";

  const outDest =
    ttsRes.status === "ready"
      ? `${ttsRes.instance.displayName} (${String(ttsRes.modelId)})`
      : settings.synthesis !== undefined
        ? "Saved provider voice unavailable"
        : "This computer's voices";

  const meteredIn =
    !localStt &&
    sttRes.status === "ready" &&
    sttRes.instance.configuration.authentication === "bearer";
  const meteredOut =
    ttsRes.status === "ready" && ttsRes.instance.configuration.authentication === "bearer";
  const mayIncurCharges = meteredIn || meteredOut;

  const billingParts: Array<string> = [];
  if (meteredIn && sttRes.status === "ready")
    billingParts.push(billingLabelForInstance(sttRes.instance));
  if (meteredOut && ttsRes.status === "ready") {
    const label = billingLabelForInstance(ttsRes.instance);
    if (!billingParts.includes(label)) billingParts.push(label);
  }
  const billingAccount =
    billingParts.length > 0 ? billingParts.join(" · ") : "No API charges (local / system)";

  return {
    audioDestination: `Input: ${inDest} · Output: ${outDest}`,
    billingAccount,
    mayIncurCharges,
    keepsCodingAgentUnchanged: true,
    summary: mayIncurCharges
      ? `Audio goes to ${inDest} / ${outDest} (${billingAccount}). Your coding agent stays unchanged.`
      : `Speech stays local (${inDest} / ${outDest}) with no API charges. Your coding agent stays unchanged.`,
  };
}

function billingLabelForInstance(instance: OpenAiCompatibleProviderInstance): string {
  if (instance.configuration.authentication !== "bearer") {
    return `${instance.displayName} (no API key)`;
  }
  if (isMistralApiBaseUrl(instance.configuration.baseUrl)) {
    return `${instance.displayName} (included plan allowance / API billing)`;
  }
  if (
    isOpenAiApiBaseUrl(instance.configuration.baseUrl) &&
    openAiSpeechAuthenticationProblem(instance) === undefined
  ) {
    return `${instance.displayName} (API key / activated credits)`;
  }
  if (isElevenLabsApiBaseUrl(instance.configuration.baseUrl)) {
    return `${instance.displayName} (ElevenLabs credits / plan billing)`;
  }
  if (isHuggingFaceRouterBaseUrl(instance.configuration.baseUrl)) {
    return `${instance.displayName} (shared PRO credits / routed inference billing)`;
  }
  if (isOpenRouterApiBaseUrl(instance.configuration.baseUrl)) {
    return `${instance.displayName} (credit-funded API)`;
  }
  return `${instance.displayName} (API billing)`;
}
