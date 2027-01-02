import {
  MISTRAL_VOXTRAL_VOICE_PRESETS,
  ProviderInstanceId,
  ProviderModelId,
  type OpenAiCompatibleProviderInstance,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  codexNativeVoiceFeasibility,
  MISTRAL_VOXTRAL_2_RETIREMENT_AT_MS,
  mistralVoxtralRetirementFor,
  voiceCapabilityMatrixOf,
  voiceRouteDisclosureOf,
  voiceSetupPathsOf,
} from "./voiceSetupPolicy";

function makeInstance(options: {
  readonly id: string;
  readonly displayName: string;
  readonly baseUrl: string;
  readonly enabled?: boolean;
  readonly authentication?: "bearer" | "none";
  readonly oauthDescriptorId?: string;
}): OpenAiCompatibleProviderInstance {
  return {
    id: ProviderInstanceId.make(options.id),
    driverKind: "openai-compatible",
    displayName: options.displayName,
    enabled: options.enabled ?? true,
    createdAt: "2026-12-30T00:00:00.000Z",
    updatedAt: "2026-12-30T00:00:00.000Z",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: options.baseUrl,
      authentication: options.authentication ?? "bearer",
      protocol: "auto",
      manualModelIds: [],
      ...(options.oauthDescriptorId === undefined
        ? {}
        : { oauthDescriptorId: options.oauthDescriptorId }),
    },
  } as unknown as OpenAiCompatibleProviderInstance;
}

describe("voiceSetupPolicy", () => {
  it("evaluates Mistral Voxtral 2 April 30, 2027 retirement on api.mistral.ai while preserving Voxtral 3 and custom hosts", () => {
    const mistral = makeInstance({
      id: "11111111-1111-4111-8111-111111111111",
      displayName: "Mistral",
      baseUrl: "https://api.mistral.ai/v1",
    });
    const custom = makeInstance({
      id: "22222222-2222-4222-8222-222222222222",
      displayName: "Local gateway",
      baseUrl: "http://127.0.0.1:8080/v1",
      authentication: "none",
    });

    const retiring = mistralVoxtralRetirementFor(
      {
        providerInstanceId: mistral.id,
        modelId: ProviderModelId.make("voxtral-mini-tts-2603"),
      },
      [mistral],
      MISTRAL_VOXTRAL_2_RETIREMENT_AT_MS - 1,
    );
    expect(retiring?.status).toBe("retiring");

    const retired = mistralVoxtralRetirementFor(
      {
        providerInstanceId: mistral.id,
        modelId: ProviderModelId.make("voxtral-mini-latest"),
      },
      [mistral],
      MISTRAL_VOXTRAL_2_RETIREMENT_AT_MS,
    );
    expect(retired?.status).toBe("retired");
    expect(retired?.reason).toContain("April 30, 2027");

    // Voxtral 3 and custom compatible hosts are never flagged as retiring.
    expect(
      mistralVoxtralRetirementFor(
        {
          providerInstanceId: mistral.id,
          modelId: ProviderModelId.make("voxtral-mini-tts-3-0"),
        },
        [mistral],
        MISTRAL_VOXTRAL_2_RETIREMENT_AT_MS,
      ),
    ).toBeUndefined();
    expect(
      mistralVoxtralRetirementFor(
        {
          providerInstanceId: custom.id,
          modelId: ProviderModelId.make("voxtral-mini-tts-2603"),
        },
        [custom],
        MISTRAL_VOXTRAL_2_RETIREMENT_AT_MS,
      ),
    ).toBeUndefined();
  });

  it("produces three guided setup paths with honest plan exclusions, Voxtral 3 Lars voice, and Codex feasibility refusal", () => {
    const mistral = makeInstance({
      id: "11111111-1111-4111-8111-111111111111",
      displayName: "Mistral",
      baseUrl: "https://api.mistral.ai/v1",
    });
    const chatGptPlan = makeInstance({
      id: "22222222-2222-4222-8222-222222222222",
      displayName: "ChatGPT plan",
      baseUrl: "https://api.openai.com/v1",
      oauthDescriptorId: "chatgpt-plan",
    });
    const openCodeGo = makeInstance({
      id: "33333333-3333-4333-8333-333333333333",
      displayName: "OpenCode Go",
      baseUrl: "https://opencode.ai/inference/go/v1",
    });

    const paths = voiceSetupPathsOf({
      instances: [mistral, chatGptPlan, openCodeGo],
      localEngine: { status: "ready", language: "nb-NO" as never },
      systemSpeechAvailable: true,
      codexSignedIn: true,
    });

    expect(paths[0]).toMatchObject({
      path: "local",
      availability: "available",
      mayIncurCharges: false,
      billingConsentRequired: false,
    });

    const mistralPath = paths.find((p) => p.id === `connected:${String(mistral.id)}`);
    expect(mistralPath).toMatchObject({
      availability: "available",
      suggestedTranscriptionModel: "voxtral-mini-transcribe-3-0",
      suggestedLiveTranscriptionModel: "voxtral-mini-transcribe-realtime-3-0",
      suggestedSynthesisModel: "voxtral-mini-tts-3-0",
      suggestedVoiceId: MISTRAL_VOXTRAL_VOICE_PRESETS[0].id,
      billingConsentRequired: true,
    });

    expect(paths.find((p) => p.id === `connected:${String(chatGptPlan.id)}`)?.availability).toBe(
      "unavailable",
    );
    expect(paths.find((p) => p.id === `connected:${String(openCodeGo.id)}`)?.availability).toBe(
      "unavailable",
    );
    expect(paths.find((p) => p.id === "connected:codex-native-voice")).toMatchObject({
      availability: "unavailable",
    });

    const codex = codexNativeVoiceFeasibility({ codexSignedIn: true });
    expect(codex.available).toBe(false);
    expect(codex.blockingConstraints.length).toBeGreaterThanOrEqual(2);
  });

  it("discloses destination, billing principal, and unchanged coding agent across local and metered routes", () => {
    const mistral = makeInstance({
      id: "11111111-1111-4111-8111-111111111111",
      displayName: "Mistral",
      baseUrl: "https://api.mistral.ai/v1",
    });

    const localMatrix = voiceCapabilityMatrixOf({
      settings: { transcriptionEngine: "apple-speech" },
      instances: [],
      localEngine: { status: "ready", language: "nb-NO" as never },
      systemSpeechAvailable: true,
    });
    expect(localMatrix.find((op) => op.operation === "live-call")).toMatchObject({
      availability: "available",
      mayIncurCharges: false,
    });
    expect(localMatrix.find((op) => op.operation === "file-narration")?.availability).toBe(
      "unavailable",
    );

    const meteredDisclosure = voiceRouteDisclosureOf(
      {
        transcription: {
          providerInstanceId: mistral.id,
          modelId: ProviderModelId.make("voxtral-mini-transcribe-3-0"),
        },
        synthesis: {
          providerInstanceId: mistral.id,
          modelId: ProviderModelId.make("voxtral-mini-tts-3-0"),
          voice: "voice_3134" as never,
        },
      },
      [mistral],
    );
    expect(meteredDisclosure.mayIncurCharges).toBe(true);
    expect(meteredDisclosure.keepsCodingAgentUnchanged).toBe(true);
    expect(meteredDisclosure.audioDestination).toContain("Mistral");
    expect(meteredDisclosure.billingAccount).toContain("Mistral");
  });

  it("distinguishes ElevenLabs credits, Hugging Face OAuth availability and routing, and credit-funded OpenRouter", () => {
    const eleven = makeInstance({
      id: "66666666-6666-4666-8666-666666666666",
      displayName: "ElevenLabs",
      baseUrl: "https://api.elevenlabs.io/v1",
    });
    const hf = makeInstance({
      id: "77777777-7777-4777-8777-777777777777",
      displayName: "Hugging Face",
      baseUrl: "https://router.huggingface.co/v1",
      oauthDescriptorId: "huggingface",
    });
    const openRouter = makeInstance({
      id: "88888888-8888-4888-8888-888888888888",
      displayName: "OpenRouter",
      baseUrl: "https://openrouter.ai/api/v1",
    });

    const withoutRegistration = voiceSetupPathsOf({
      instances: [eleven, hf, openRouter],
      systemSpeechAvailable: true,
    });
    const elOpt = withoutRegistration.find((o) => o.id === `connected:${String(eleven.id)}`);
    const hfOpt = withoutRegistration.find((o) => o.id === `connected:${String(hf.id)}`);
    const orOpt = withoutRegistration.find((o) => o.id === `connected:${String(openRouter.id)}`);
    const hfPreset = withoutRegistration.find((o) => o.id === "preset:huggingface");

    expect(elOpt?.billingDisclosure).toContain("remaining balance is unknown");
    expect(hfOpt?.billingDisclosure).toContain("external inference providers");
    expect(orOpt?.billingDisclosure).toContain("credit-funded API");
    expect(hfPreset?.subtitle).toContain("unavailable until OAuth client registration");

    const withRegistration = voiceSetupPathsOf({
      instances: [],
      huggingFaceClientId: "hf-client-99",
    });
    expect(withRegistration.find((o) => o.id === "preset:huggingface")?.subtitle).toContain("PKCE");

    // ElevenLabs file narration remains unavailable until separately verified.
    const elMatrix = voiceCapabilityMatrixOf({
      settings: {
        synthesis: {
          providerInstanceId: eleven.id,
          modelId: ProviderModelId.make("eleven_multilingual_v2"),
          voice: "voice_1" as never,
        },
      },
      instances: [eleven],
    });
    expect(elMatrix.find((op) => op.operation === "read-aloud")?.availability).toBe("available");
    expect(elMatrix.find((op) => op.operation === "file-narration")?.availability).toBe(
      "unavailable",
    );
  });
});
