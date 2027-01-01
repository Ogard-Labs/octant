import { ProviderInstanceId, type OpenAiCompatibleProviderInstance } from "@octant/contracts";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VoiceSetupGuide } from "./VoiceSetupGuide";

afterEach(() => {
  cleanup();
});

function mistralInstance(): OpenAiCompatibleProviderInstance {
  return {
    id: ProviderInstanceId.make("11111111-1111-4111-8111-111111111111"),
    driverKind: "openai-compatible",
    displayName: "Mistral",
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as never,
    createdAt: "2026-12-30T00:00:00.000Z" as never,
    updatedAt: "2026-12-30T00:00:00.000Z" as never,
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "https://api.mistral.ai/v1",
      authentication: "bearer",
      protocol: "chat-completions",
      manualModelIds: [],
    },
  };
}

describe("VoiceSetupGuide", () => {
  it("offers local first with zero billing gate, requires explicit billing acknowledgement for Mistral Voxtral 3, and saves Lars voice without touching coding agent", async () => {
    const onApply = vi.fn();
    const user = userEvent.setup();
    render(
      <VoiceSetupGuide
        codexSignedIn
        instances={[mistralInstance()]}
        localEngine={{ status: "ready", language: "nb-NO" as never }}
        onApplySettings={onApply}
        settings={{}}
      />,
    );

    // Local path works immediately without billing consent.
    const applySection = screen.getByLabelText("Selected voice route disclosure");
    expect(within(applySection).getByRole("button", { name: "Use this computer" })).toBeEnabled();
    expect(screen.getByText(/Codex sign-in native voice/)).toBeVisible();

    // Selecting connected Mistral Voxtral 3 discloses destination + billing and disables apply until confirmed.
    const connectedGroup = screen.getByRole("group", { name: "2. Use a connected account" });
    await user.click(within(connectedGroup).getByRole("button", { name: "Mistral (Voxtral 3)" }));
    const applyMistral = screen.getByRole("button", { name: "Use Mistral (Voxtral 3)" });
    expect(applyMistral).toBeDisabled();

    await user.click(
      screen.getByRole("checkbox", { name: /I understand audio goes to Mistral API/ }),
    );
    expect(applyMistral).toBeEnabled();
    await user.click(applyMistral);

    expect(onApply).toHaveBeenCalledWith({
      transcription: {
        providerInstanceId: "11111111-1111-4111-8111-111111111111",
        modelId: "voxtral-mini-transcribe-3-0",
      },
      synthesis: {
        providerInstanceId: "11111111-1111-4111-8111-111111111111",
        modelId: "voxtral-mini-tts-3-0",
        voice: "voice_3134",
      },
    });
  });

  it("clears cloud transcription and synthesis when choosing Use this computer on hosts without Apple Speech", async () => {
    const hadSpeechSynthesis = "speechSynthesis" in window;
    const originalSpeechSynthesis = (window as { speechSynthesis?: unknown }).speechSynthesis;
    Object.defineProperty(window, "speechSynthesis", {
      value: { getVoices: () => [] },
      configurable: true,
    });
    try {
      const onApply = vi.fn();
      const user = userEvent.setup();
      render(
        <VoiceSetupGuide
          instances={[mistralInstance()]}
          localEngine={{ status: "unsupported", reason: "Linux host" }}
          onApplySettings={onApply}
          settings={{
            transcription: {
              providerInstanceId: ProviderInstanceId.make("11111111-1111-4111-8111-111111111111"),
              modelId: "voxtral-mini-transcribe-3-0" as never,
            },
            synthesis: {
              providerInstanceId: ProviderInstanceId.make("11111111-1111-4111-8111-111111111111"),
              modelId: "voxtral-mini-tts-3-0" as never,
              voice: "voice_3134" as never,
            },
            language: "nb" as never,
          }}
        />,
      );

      const applySection = screen.getByLabelText("Selected voice route disclosure");
      expect(applySection).toHaveTextContent(/Input: Off/);
      await user.click(within(applySection).getByRole("button", { name: "Use this computer" }));
      expect(onApply).toHaveBeenCalledWith({ language: "nb" });
    } finally {
      if (hadSpeechSynthesis) {
        Object.defineProperty(window, "speechSynthesis", {
          value: originalSpeechSynthesis,
          configurable: true,
        });
      } else {
        delete (window as { speechSynthesis?: unknown }).speechSynthesis;
      }
    }
  });

  it("loads real ElevenLabs voices, never saves alloy, and lets Mistral select live streaming dictation", async () => {
    const elevenLabs: OpenAiCompatibleProviderInstance = {
      ...mistralInstance(),
      id: ProviderInstanceId.make("22222222-2222-4222-8222-222222222222"),
      displayName: "ElevenLabs",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: "https://api.elevenlabs.io/v1",
        authentication: "bearer",
        protocol: "auto",
        manualModelIds: [],
      },
    };
    const onApply = vi.fn();
    const user = userEvent.setup();
    const listProviderVoices = vi.fn(async () => [
      {
        id: "el_voice_nord",
        name: "Nord",
        language: "nb",
        accent: "norwegian",
        requiresSampleConfirmation: true,
      },
    ]);
    render(
      <VoiceSetupGuide
        instances={[mistralInstance(), elevenLabs]}
        localEngine={{ status: "ready", language: "nb-NO" as never }}
        onApplySettings={onApply}
        settings={{}}
        speechClient={{ listProviderVoices } as never}
      />,
    );

    const connectedGroup = screen.getByRole("group", { name: "2. Use a connected account" });
    await user.click(within(connectedGroup).getByRole("button", { name: /ElevenLabs/ }));
    expect(listProviderVoices).toHaveBeenCalledWith(
      "22222222-2222-4222-8222-222222222222",
      expect.any(AbortSignal),
    );
    const applySection = screen.getByLabelText("Selected voice route disclosure");
    await within(applySection).findByText("Nord (nb, norwegian)");
    await user.click(
      within(applySection).getByRole("checkbox", { name: /I understand audio goes to ElevenLabs/ }),
    );
    await user.click(within(applySection).getByRole("button", { name: /Use ElevenLabs/ }));

    expect(onApply).toHaveBeenLastCalledWith({
      transcription: {
        providerInstanceId: "22222222-2222-4222-8222-222222222222",
        modelId: "scribe_v2",
      },
      synthesis: {
        providerInstanceId: "22222222-2222-4222-8222-222222222222",
        modelId: "eleven_multilingual_v2",
        voice: "el_voice_nord",
      },
    });

    // Also verify Mistral can select live streaming dictation model (voxtral-mini-transcribe-realtime-3-0).
    await user.click(within(connectedGroup).getByRole("button", { name: "Mistral (Voxtral 3)" }));
    await user.click(
      within(applySection).getByRole("checkbox", { name: /Use live streaming dictation/ }),
    );
    await user.click(
      within(applySection).getByRole("checkbox", { name: /I understand audio goes to Mistral/ }),
    );
    await user.click(within(applySection).getByRole("button", { name: "Use Mistral (Voxtral 3)" }));
    expect(onApply).toHaveBeenLastCalledWith({
      transcription: {
        providerInstanceId: "11111111-1111-4111-8111-111111111111",
        modelId: "voxtral-mini-transcribe-realtime-3-0",
      },
      synthesis: {
        providerInstanceId: "11111111-1111-4111-8111-111111111111",
        modelId: "voxtral-mini-tts-3-0",
        voice: "voice_3134",
      },
    });
  });

  it("refuses applying Hugging Face without explicit models and preserves local dictation when only output is entered", async () => {
    const hf: OpenAiCompatibleProviderInstance = {
      ...mistralInstance(),
      id: ProviderInstanceId.make("33333333-3333-4333-8333-333333333333"),
      displayName: "Hugging Face",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: "https://router.huggingface.co/v1",
        authentication: "bearer",
        protocol: "auto",
        manualModelIds: [],
      },
    };
    const onApply = vi.fn();
    const user = userEvent.setup();
    render(
      <VoiceSetupGuide
        instances={[mistralInstance(), hf]}
        localEngine={{ status: "ready", language: "nb-NO" as never }}
        onApplySettings={onApply}
        settings={{
          transcriptionEngine: "apple-speech",
          transcription: {
            providerInstanceId: ProviderInstanceId.make("11111111-1111-4111-8111-111111111111"),
            modelId: "voxtral-mini-transcribe-3-0" as never,
          },
        }}
      />,
    );

    const connectedGroup = screen.getByRole("group", { name: "2. Use a connected account" });
    await user.click(within(connectedGroup).getByRole("button", { name: /Hugging Face/ }));
    const applySection = screen.getByLabelText("Selected voice route disclosure");
    await user.click(within(applySection).getByRole("checkbox"));
    // Still disabled without any explicit model ID.
    expect(within(applySection).getByRole("button", { name: /Use Hugging Face/ })).toBeDisabled();

    await user.type(within(applySection).getByLabelText("Read-aloud model ID"), "kokoro-tts");
    await user.type(within(applySection).getByLabelText("Read-aloud voice ID"), "af_heart");
    await user.click(within(applySection).getByRole("button", { name: /Use Hugging Face/ }));

    // Preserves Apple Speech local dictation and never reactivates dormant Mistral transcription.
    expect(onApply).toHaveBeenCalledWith({
      transcriptionEngine: "apple-speech",
      synthesis: {
        providerInstanceId: "33333333-3333-4333-8333-333333333333",
        modelId: "kokoro-tts",
        voice: "af_heart",
      },
    });
  });
});
