import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import type { ShellSettings } from "@octant/contracts/shell";
import type { SpeechLocalEngineStatus, VoiceSettings } from "@octant/contracts";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SpeechCapabilityProvider } from "../voice/SpeechCapabilityContext";
import { fakeSpeechClient } from "../voice/speechTestSupport";
import { VoiceSettingsView } from "./VoiceSettingsView";

const now = "2026-09-05T10:00:00.000Z";
const compatibleId = "00000000-0000-4000-8000-00000000c001";
const imageId = "00000000-0000-4000-8000-00000000c003";
const groqId = "00000000-0000-4000-8000-00000000c004";
const mistralId = "00000000-0000-4000-8000-00000000c005";
const customId = "00000000-0000-4000-8000-00000000c006";
const chatGptPlanId = "00000000-0000-4000-8000-00000000c007";

afterEach(() => {
  vi.useRealTimers();
});

function providerSnapshot(
  options: {
    readonly enabled?: boolean;
    readonly withGroq?: boolean;
    readonly withMistral?: boolean;
    readonly withCustom?: boolean;
    readonly withChatGptPlan?: boolean;
  } = {},
): ProviderRegistrySnapshot {
  const groq = {
    id: groqId as never,
    displayName: "Groq",
    enabled: true,
    environmentPolicy: "inherit-host" as const,
    version: 1 as never,
    createdAt: now as never,
    updatedAt: now as never,
    driverKind: "openai-compatible" as const,
    configuration: {
      kind: "openai-compatible-http" as const,
      baseUrl: "https://api.groq.com/openai/v1",
      authentication: "bearer" as const,
      protocol: "chat-completions" as const,
      manualModelIds: [],
    },
  };
  const mistral = {
    id: mistralId as never,
    displayName: "Mistral",
    enabled: true,
    environmentPolicy: "inherit-host" as const,
    version: 1 as never,
    createdAt: now as never,
    updatedAt: now as never,
    driverKind: "openai-compatible" as const,
    configuration: {
      kind: "openai-compatible-http" as const,
      baseUrl: "https://api.mistral.ai/v1",
      authentication: "bearer" as const,
      protocol: "chat-completions" as const,
      manualModelIds: [],
    },
  };
  const custom = {
    id: customId as never,
    displayName: "Local TTS",
    enabled: true,
    environmentPolicy: "inherit-host" as const,
    version: 1 as never,
    createdAt: now as never,
    updatedAt: now as never,
    driverKind: "openai-compatible" as const,
    configuration: {
      kind: "openai-compatible-http" as const,
      baseUrl: "http://127.0.0.1:8080/v1",
      authentication: "none" as const,
      protocol: "auto" as const,
      manualModelIds: [],
    },
  };
  const chatGptPlan = {
    id: chatGptPlanId as never,
    displayName: "ChatGPT plan",
    enabled: true,
    environmentPolicy: "inherit-host" as const,
    version: 1 as never,
    createdAt: now as never,
    updatedAt: now as never,
    driverKind: "openai-compatible" as const,
    configuration: {
      kind: "openai-compatible-http" as const,
      baseUrl: "https://api.openai.com/v1",
      authentication: "bearer" as const,
      oauthDescriptorId: "chatgpt-plan" as never,
      protocol: "responses" as const,
      manualModelIds: [],
    },
  };
  return {
    defaults: { permissionPersistence: "current-session", version: 1 as never },
    instances: [
      {
        id: compatibleId as never,
        displayName: "OpenAI",
        enabled: options.enabled ?? true,
        environmentPolicy: "inherit-host",
        version: 1 as never,
        createdAt: now as never,
        updatedAt: now as never,
        driverKind: "openai-compatible",
        configuration: {
          kind: "openai-compatible-http",
          baseUrl: "https://api.openai.com/v1",
          authentication: "bearer",
          protocol: "auto",
          manualModelIds: [],
        },
      },
      {
        id: imageId as never,
        displayName: "OpenAI Image",
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1 as never,
        createdAt: now as never,
        updatedAt: now as never,
        driverKind: "openai-image",
        configuration: {
          kind: "openai-image-http",
          modelAllowlist: ["gpt-image-2" as never],
          defaultModel: "gpt-image-2" as never,
        },
      },
      ...(options.withGroq === true ? [groq] : []),
      ...(options.withMistral === true ? [mistral] : []),
      ...(options.withCustom === true ? [custom] : []),
      ...(options.withChatGptPlan === true ? [chatGptPlan] : []),
    ],
    // Groq lists its models; the OpenAI endpoint has not been checked yet, so
    // its preset's known transcription model stands in.
    observedStates:
      options.withGroq === true
        ? [
            {
              instanceId: groqId,
              models: [{ id: "llama-3.3-70b" }, { id: "whisper-large-v3" }],
            } as never,
          ]
        : [],
  };
}

function transcriptionRow(): HTMLElement {
  return screen.getByLabelText("Transcribe with setting");
}

describe("VoiceSettingsView", () => {
  it("explains how to add a provider when no voice endpoint is configured", async () => {
    const onOpenModelEndpoints = vi.fn();
    render(
      <VoiceSettingsView
        onOpenModelEndpoints={onOpenModelEndpoints}
        onSettingsChange={vi.fn()}
        settings={{}}
      />,
    );
    // One row says it for every part of speech, with what would change it.
    expect(
      screen.getByText(
        "Add a Mistral API key or another compatible endpoint for dictation and provider voices, or an OpenAI API key for dictation.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Text to speech" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Transcribe with" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Open Model endpoints" }));
    expect(onOpenModelEndpoints).toHaveBeenCalledOnce();
  });

  it("lists every endpoint that can transcribe and saves the one picked without a save button", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    render(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot({ withGroq: true })}
        settings={{}}
      />,
    );
    const menu = screen.getByRole("combobox", { name: "Transcribe with" });
    expect(menu.textContent).toContain("Off");
    expect(within(transcriptionRow()).getByRole("status").textContent).toBe(
      "Dictation is off, so microphone controls stay hidden.",
    );

    await user.click(menu);
    const options = (await screen.findAllByRole("option")).map((option) => option.textContent);
    expect(options).toEqual([
      "Off",
      "gpt-transcribe on OpenAI",
      "whisper-large-v3 on Groq",
      "Other model…",
    ]);
    await user.click(screen.getByRole("option", { name: "whisper-large-v3 on Groq" }));

    expect(onSettingsChange).toHaveBeenCalledWith({
      voice: { transcription: { providerInstanceId: groqId, modelId: "whisper-large-v3" } },
    });
    expect(screen.queryByRole("button", { name: /Save transcription/ })).toBeNull();
  });

  it("confirms account, effective model, and pricing before switching dictation to OpenAI gpt-transcribe", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    render(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot()}
        settings={{
          transcription: {
            providerInstanceId: compatibleId as never,
            modelId: "gpt-4o-mini-transcribe" as never,
          },
        }}
      />,
    );

    await user.click(screen.getByRole("combobox", { name: "Transcribe with" }));
    await user.click(await screen.findByRole("option", { name: "gpt-transcribe on OpenAI" }));
    const dialog = screen.getByRole("form", { name: "Confirm dictation model" });
    expect(dialog.textContent).toContain("OpenAI");
    expect(dialog.textContent).toContain("gpt-transcribe");
    expect(dialog.textContent).toContain("$0.0045/min");
    expect(dialog.textContent).toContain("50% more");
    expect(onSettingsChange).not.toHaveBeenCalled();

    // Cancelling changes nothing.
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(onSettingsChange).not.toHaveBeenCalled();

    // Confirming saves gpt-transcribe explicitly.
    await user.click(screen.getByRole("combobox", { name: "Transcribe with" }));
    await user.click(await screen.findByRole("option", { name: "gpt-transcribe on OpenAI" }));
    const confirmDialog = screen.getByRole("form", { name: "Confirm dictation model" });
    await user.click(within(confirmDialog).getByRole("button", { name: "Use gpt-transcribe" }));
    expect(onSettingsChange).toHaveBeenCalledWith({
      voice: {
        transcription: {
          providerInstanceId: compatibleId,
          modelId: "gpt-transcribe",
        },
      },
    });
  });

  it("turning transcription off clears the setting and keeps speech", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const synthesis = {
      providerInstanceId: compatibleId as never,
      modelId: "gpt-4o-mini-tts" as never,
      voice: "coral" as never,
    };
    render(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot()}
        settings={{
          transcription: {
            providerInstanceId: compatibleId as never,
            modelId: "gpt-4o-mini-transcribe" as never,
          },
          synthesis,
        }}
      />,
    );
    const menu = screen.getByRole("combobox", { name: "Transcribe with" });
    expect(menu.textContent).toContain("gpt-4o-mini-transcribe on OpenAI");

    await user.click(menu);
    await user.click(await screen.findByRole("option", { name: "Off" }));
    expect(onSettingsChange).toHaveBeenCalledWith({ voice: { synthesis } });
  });

  it("keeps a typed model id reachable under Other model and names a saved one no endpoint lists", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(Date.parse("2027-01-10T12:00:00.000Z"));
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const { rerender } = render(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot()}
        settings={{}}
      />,
    );
    await user.click(screen.getByRole("combobox", { name: "Transcribe with" }));
    await user.click(await screen.findByRole("option", { name: "Other model…" }));

    const form = screen.getByRole("form", { name: "Model for dictation" });
    expect(within(form).queryByText("OpenAI Image")).toBeNull();
    await user.click(within(form).getByRole("button", { name: "Save dictation model" }));
    expect(within(form).getByRole("alert").textContent).toBe("Enter a model ID.");
    // Said under the model field, which is marked invalid until it changes.
    const model = within(form).getByRole("textbox", { name: "Dictation model" });
    expect(model).toHaveAttribute("aria-invalid", "true");
    expect(model).toHaveAccessibleDescription("Enter a model ID.");
    expect(onSettingsChange).not.toHaveBeenCalled();

    await user.type(within(form).getByRole("textbox", { name: "Dictation model" }), "whisper-1");
    await user.click(within(form).getByRole("button", { name: "Save dictation model" }));
    const saved = { providerInstanceId: compatibleId, modelId: "whisper-1" };
    expect(onSettingsChange).toHaveBeenCalledWith({ voice: { transcription: saved } });

    rerender(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot()}
        settings={{ transcription: saved as never }}
      />,
    );
    expect(screen.getByRole("combobox", { name: "Transcribe with" }).textContent).toContain(
      "whisper-1 on OpenAI",
    );
    expect(within(transcriptionRow()).getByRole("status").textContent).toBe(
      "Dictation uses whisper-1 on OpenAI.",
    );
  });

  it("requires a voice for speech and keeps the other direction untouched", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(Date.parse("2027-01-05T12:00:00.000Z"));
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const transcription = {
      providerInstanceId: compatibleId as never,
      modelId: "whisper-1" as never,
    };
    render(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot({ withMistral: true })}
        settings={{ transcription }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Choose a voice…" }));
    const form = screen.getByRole("form", { name: "Voice for reading aloud" });
    await user.type(
      within(form).getByRole("textbox", { name: "Voice model" }),
      "voxtral-mini-tts-2603",
    );
    await user.click(within(form).getByRole("button", { name: "Save voice" }));
    expect(within(form).getByRole("alert").textContent).toBe("Enter a voice.");

    await user.type(within(form).getByRole("textbox", { name: "Voice" }), "lars");
    await user.click(within(form).getByRole("button", { name: "Save voice" }));

    expect(onSettingsChange).toHaveBeenCalledWith({
      voice: {
        transcription,
        synthesis: {
          providerInstanceId: compatibleId,
          modelId: "voxtral-mini-tts-2603",
          voice: "lars",
        },
      },
    });
  });

  it("shows what the host will do, including a chosen provider that is now disabled", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const transcription = {
      providerInstanceId: compatibleId as never,
      modelId: "whisper-1" as never,
    };
    render(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot({ enabled: false })}
        settings={{ transcription }}
      />,
    );
    expect(within(transcriptionRow()).getByRole("status").textContent).toBe(
      "Dictation is unavailable: The chosen provider is disabled.",
    );

    await user.click(screen.getByRole("combobox", { name: "Transcribe with" }));
    await user.click(await screen.findByRole("option", { name: "Off" }));
    expect(onSettingsChange).toHaveBeenCalledWith({ voice: {} });
  });

  it("distinguishes no selection from a saved voice that cannot play", () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(Date.parse("2027-01-05T12:00:00.000Z"));
    const synthesis = {
      providerInstanceId: compatibleId as never,
      modelId: "gpt-4o-mini-tts" as never,
      voice: "coral" as never,
    };
    const page = (settings: VoiceSettings, enabled: boolean) => (
      <VoiceSettingsView
        onSettingsChange={vi.fn()}
        providerSnapshot={providerSnapshot({ enabled })}
        settings={settings}
      />
    );
    const { rerender } = render(page({}, true));
    expect(
      screen.getByText("No provider voice is chosen, so Read aloud uses this computer's voices."),
    ).toBeVisible();
    rerender(page({ synthesis }, true));
    expect(
      screen.getByText("Read aloud uses gpt-4o-mini-tts on OpenAI with the voice coral."),
    ).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /retiring gpt-4o-mini-tts on January 6, 2027/,
    );
    rerender(page({ synthesis }, false));
    expect(
      screen.getByText(
        "Saved voice unavailable: The chosen provider is disabled. Paired read-aloud and file narration stay unavailable until you change it.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /retiring gpt-4o-mini-tts on January 6, 2027/,
    );
  });

  it("handles OpenAI TTS shutdown around the January 6 cutoff for imported settings, disabled instances, and custom hosts", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(Date.parse("2027-01-05T23:59:59.000Z"));
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const importedOpenAiVoice = {
      providerInstanceId: compatibleId as never,
      modelId: "gpt-4o-mini-tts-2025-12-15" as never,
      voice: "coral" as never,
    };
    const snapshot = providerSnapshot({
      withMistral: true,
      withCustom: true,
      withChatGptPlan: true,
    });
    const { rerender } = render(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={snapshot}
        settings={{ synthesis: importedOpenAiVoice }}
      />,
    );

    // Before cutoff: still usable, warns clearly, offers Change voice and explicit local playback.
    expect(
      screen.getByText(
        "Read aloud uses gpt-4o-mini-tts-2025-12-15 on OpenAI with the voice coral.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /OpenAI is retiring gpt-4o-mini-tts-2025-12-15 on January 6, 2027/,
    );
    expect(screen.getByRole("button", { name: "Change voice" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Use this computer's voices" })).toBeVisible();

    // Crossing the January 6 cutoff transitions to retired unavailability without reload.
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    expect(
      screen.getByText(
        /Saved voice unavailable: OpenAI retired gpt-4o-mini-tts-2025-12-15 on January 6, 2027/,
      ),
    ).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /OpenAI retired gpt-4o-mini-tts-2025-12-15 on January 6, 2027\. Octant blocks requests/,
    );

    // Opening Change voice omits OpenAI's retired TTS suggestions, excludes ChatGPT plan,
    // refuses saving the retired OpenAI model, and lets the user switch to Mistral.
    await user.click(screen.getByRole("button", { name: "Change voice" }));
    const form = screen.getByRole("form", { name: "Voice for reading aloud" });
    expect(form.textContent).not.toContain("Suggested models: gpt-4o-mini-tts");
    expect(within(form).queryByText("ChatGPT plan")).toBeNull();
    await user.click(within(form).getByRole("button", { name: "Save voice" }));
    expect(within(form).getByRole("alert")).toHaveTextContent(
      /OpenAI retired gpt-4o-mini-tts-2025-12-15 on January 6, 2027/,
    );
    expect(onSettingsChange).not.toHaveBeenCalled();

    // Switching explicitly to local voices clears the retired provider voice only on user click.
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Use this computer's voices" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ voice: {} });

    // A disabled OpenAI instance still checks provider availability independently of date while keeping the retirement warning.
    rerender(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot({ enabled: false })}
        settings={{ synthesis: importedOpenAiVoice }}
      />,
    );
    expect(
      screen.getByText(
        "Saved voice unavailable: The chosen provider is disabled. Paired read-aloud and file narration stay unavailable until you change it.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /OpenAI retired gpt-4o-mini-tts-2025-12-15/,
    );

    // A custom/private compatible host reusing the exact same model ID remains ready after cutoff with no warning.
    rerender(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={snapshot}
        settings={{
          synthesis: {
            providerInstanceId: customId as never,
            modelId: "gpt-4o-mini-tts" as never,
            voice: "alloy" as never,
          },
        }}
      />,
    );
    expect(
      screen.getByText("Read aloud uses gpt-4o-mini-tts on Local TTS with the voice alloy."),
    ).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Change…" })).toBeVisible();

    // Even with no saved voice yet, choosing a retired OpenAI model after the cutoff is refused.
    onSettingsChange.mockClear();
    rerender(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={snapshot}
        settings={{}}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Choose a voice…" }));
    const freshForm = screen.getByRole("form", { name: "Voice for reading aloud" });
    expect(freshForm.textContent).toContain(
      "OpenAI retired its classic text-to-speech models on January 6, 2027.",
    );
    await user.type(within(freshForm).getByRole("textbox", { name: "Voice model" }), "tts-1");
    await user.type(within(freshForm).getByRole("textbox", { name: "Voice" }), "alloy");
    await user.click(within(freshForm).getByRole("button", { name: "Save voice" }));
    expect(within(freshForm).getByRole("alert")).toHaveTextContent(
      /OpenAI retired tts-1 on January 6, 2027/,
    );
    expect(onSettingsChange).not.toHaveBeenCalled();
  });

  it("handles OpenAI transcription retirement at Jan 20 and Feb 26 cutoffs without silent reassignment", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(Date.parse("2027-01-19T23:59:59.000Z"));
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const snapshot = providerSnapshot({ withCustom: true, withMistral: true });

    const snapshotModel = {
      providerInstanceId: compatibleId as never,
      modelId: "gpt-4o-mini-transcribe-2025-03-20" as never,
    };
    const { rerender } = render(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={snapshot}
        settings={{ transcription: snapshotModel }}
      />,
    );

    // Before Jan 20 cutoff: saved snapshot stays ready and warns with Change dictation model.
    expect(within(transcriptionRow()).getByRole("status").textContent).toBe(
      "Dictation uses gpt-4o-mini-transcribe-2025-03-20 on OpenAI.",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      /OpenAI is retiring gpt-4o-mini-transcribe-2025-03-20 on January 20, 2027/,
    );
    expect(screen.getByRole("button", { name: "Change dictation model" })).toBeVisible();
    expect(onSettingsChange).not.toHaveBeenCalled();

    // Crossing Jan 20 transitions to retired unavailability live.
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    expect(within(transcriptionRow()).getByRole("status").textContent).toMatch(
      /Dictation is unavailable: OpenAI retired gpt-4o-mini-transcribe-2025-03-20 on January 20, 2027/,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      /OpenAI retired gpt-4o-mini-transcribe-2025-03-20 on January 20, 2027\. Octant blocks requests/,
    );

    // Opening Change dictation model refuses saving the retired snapshot and shows gpt-transcribe pricing.
    await user.click(screen.getByRole("button", { name: "Change dictation model" }));
    const form = screen.getByRole("form", { name: "Model for dictation" });
    expect(form.textContent).toContain("Suggested models: gpt-transcribe.");
    await user.click(within(form).getByRole("button", { name: "Save dictation model" }));
    expect(within(form).getByRole("alert")).toHaveTextContent(
      /OpenAI retired gpt-4o-mini-transcribe-2025-03-20 on January 20, 2027/,
    );
    expect(onSettingsChange).not.toHaveBeenCalled();
    await user.click(within(form).getByRole("button", { name: "Cancel" }));

    // After Feb 26, whisper-1 on OpenAI is blocked while a custom server reusing whisper-1 stays ready.
    vi.setSystemTime(Date.parse("2027-02-26T00:00:01.000Z"));
    rerender(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={snapshot}
        settings={{
          transcription: {
            providerInstanceId: compatibleId as never,
            modelId: "whisper-1" as never,
          },
        }}
      />,
    );
    expect(within(transcriptionRow()).getByRole("status").textContent).toMatch(
      /OpenAI retired whisper-1 on February 26, 2027/,
    );

    rerender(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={snapshot}
        settings={{
          transcription: {
            providerInstanceId: customId as never,
            modelId: "whisper-1" as never,
          },
        }}
      />,
    );
    expect(within(transcriptionRow()).getByRole("status").textContent).toBe(
      "Dictation uses whisper-1 on Local TTS.",
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("saves bilingual languages while keeping primary language populated, and warns on unsupported or over-limit dictionary terms", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const gptTranscribe = {
      providerInstanceId: compatibleId as never,
      modelId: "gpt-transcribe" as never,
    };
    const { rerender } = render(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot({ withCustom: true })}
        settings={{ transcription: gptTranscribe, language: "no" }}
      />,
    );

    await user.click(screen.getByRole("combobox", { name: "Additional dictation language" }));
    await user.click(await screen.findByRole("option", { name: "English" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({
      voice: {
        transcription: gptTranscribe,
        language: "no",
        languages: ["no", "en"],
      },
    });

    // Removing the second language collapses back to language-only (no `languages` field).
    rerender(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot({ withCustom: true })}
        settings={{
          transcription: gptTranscribe,
          language: "no",
          languages: ["no", "en"],
          dictionary: ["Octant", "<bad>"],
        }}
      />,
    );
    expect(screen.getByText(/Skipped by OpenAI gpt-transcribe.*<bad>/)).toBeVisible();
    await user.type(screen.getByLabelText("Words to add"), "<component>");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(
      screen.getByText(/OpenAI gpt-transcribe keywords cannot contain <, >, or line breaks/),
    ).toBeVisible();
    await user.clear(screen.getByLabelText("Words to add"));
    await user.click(screen.getByRole("button", { name: "Remove English" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({
      voice: {
        transcription: gptTranscribe,
        language: "no",
        dictionary: ["Octant", "<bad>"],
      },
    });

    // Non-OpenAI destinations still allow angle-bracket terms in the dictionary.
    rerender(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot({ withCustom: true })}
        settings={{
          transcription: {
            providerInstanceId: customId as never,
            modelId: "whisper-1" as never,
          },
          dictionary: ["Octant"],
        }}
      />,
    );
    await user.type(screen.getByLabelText("Words to add"), "<component>");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({
      voice: {
        transcription: {
          providerInstanceId: customId,
          modelId: "whisper-1",
        },
        dictionary: ["Octant", "<component>"],
      },
    });

    // Legacy prompt endpoint explicitly warns when terms exceed the 800-character prompt limit.
    const longDictionary = Array.from({ length: 100 }, (_, i) => `term-number-${String(i)}`);
    rerender(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot({ withCustom: true })}
        settings={{
          transcription: {
            providerInstanceId: customId as never,
            modelId: "whisper-1" as never,
          },
          dictionary: longDictionary,
        }}
      />,
    );
    expect(screen.getByText(/800-character prompt limit and will not be sent/)).toBeVisible();
  });

  it("compares OpenAI gpt-transcribe pricing against a prior whisper-1 only when the prior endpoint was OpenAI", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const snapshot = providerSnapshot({ withCustom: true });
    const { rerender } = render(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={snapshot}
        settings={{
          transcription: {
            providerInstanceId: customId as never,
            modelId: "whisper-1" as never,
          },
        }}
      />,
    );

    await user.click(screen.getByRole("combobox", { name: "Transcribe with" }));
    await user.click(await screen.findByRole("option", { name: "gpt-transcribe on OpenAI" }));
    let dialog = screen.getByRole("dialog", { name: "Confirm dictation model" });
    expect(dialog.textContent).toContain(
      "Dictation will bill OpenAI using gpt-transcribe at $0.0045/min.",
    );
    expect(dialog.textContent).not.toContain("25% less");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    rerender(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={snapshot}
        settings={{
          transcription: {
            providerInstanceId: compatibleId as never,
            modelId: "whisper-1" as never,
          },
        }}
      />,
    );
    await user.click(screen.getByRole("combobox", { name: "Transcribe with" }));
    await user.click(await screen.findByRole("option", { name: "gpt-transcribe on OpenAI" }));
    dialog = screen.getByRole("dialog", { name: "Confirm dictation model" });
    expect(dialog.textContent).toContain("25% less than whisper-1 at $0.006/min");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    // When Apple Speech is currently active, do not compare OpenAI pricing against an inactive saved OpenAI whisper-1.
    rerender(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={snapshot}
        settings={{
          transcription: {
            providerInstanceId: compatibleId as never,
            modelId: "whisper-1" as never,
          },
          transcriptionEngine: "apple-speech",
        }}
      />,
    );
    await user.click(screen.getByRole("combobox", { name: "Transcribe with" }));
    await user.click(await screen.findByRole("option", { name: "gpt-transcribe on OpenAI" }));
    dialog = screen.getByRole("dialog", { name: "Confirm dictation model" });
    expect(dialog.textContent).toContain(
      "Dictation will bill OpenAI using gpt-transcribe at $0.0045/min.",
    );
    expect(dialog.textContent).not.toContain("25% less");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    // Returning from Apple Speech to a saved dated gpt-transcribe snapshot also confirms first.
    rerender(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={snapshot}
        settings={{
          transcription: {
            providerInstanceId: compatibleId as never,
            modelId: "gpt-transcribe-2026-10-01" as never,
          },
          transcriptionEngine: "apple-speech",
        }}
      />,
    );
    await user.click(screen.getByRole("combobox", { name: "Transcribe with" }));
    await user.click(
      await screen.findByRole("option", { name: "gpt-transcribe-2026-10-01 on OpenAI" }),
    );
    dialog = screen.getByRole("dialog", { name: "Confirm dictation model" });
    expect(dialog.textContent).toContain(
      "Dictation will bill OpenAI using gpt-transcribe-2026-10-01 at $0.0045/min.",
    );
    expect(onSettingsChange).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Use gpt-transcribe-2026-10-01" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({
      voice: {
        transcription: {
          providerInstanceId: compatibleId,
          modelId: "gpt-transcribe-2026-10-01",
        },
      },
    });
  });

  it("saves the dictation language, and Automatic removes it", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const { rerender } = render(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot()}
        settings={{}}
      />,
    );
    const menu = screen.getByRole("combobox", { name: "Dictation language" });
    expect(menu.textContent).toContain("Automatic");
    await user.click(menu);
    await user.click(await screen.findByRole("option", { name: "Swedish" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ voice: { language: "sv" } });

    rerender(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot()}
        settings={{ language: "sv" }}
      />,
    );
    await user.click(screen.getByRole("combobox", { name: "Dictation language" }));
    await user.click(await screen.findByRole("option", { name: "Automatic" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ voice: {} });
  });

  it("adds comma-separated terms to the dictionary and removes one", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const { rerender } = render(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot()}
        settings={{}}
      />,
    );
    const field = screen.getByRole("textbox", { name: "Words to add" });
    // Add waits for a word.
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
    await user.type(field, " , ");
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
    await user.clear(field);
    await user.type(field, "Octant, OAuth,octant");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({
      voice: { dictionary: ["Octant", "OAuth"] },
    });
    expect(field).toHaveValue("");

    rerender(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot()}
        settings={{ dictionary: ["Octant", "OAuth"] }}
      />,
    );
    await user.type(screen.getByRole("textbox", { name: "Words to add" }), "oauth");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole("alert").textContent).toBe(
      "Those terms are already in your dictionary.",
    );

    await user.click(screen.getByRole("button", { name: "Remove OAuth" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ voice: { dictionary: ["Octant"] } });
  });
});

describe("Apple Speech in Voice settings", () => {
  const endpoint = {
    providerInstanceId: compatibleId as never,
    modelId: "gpt-4o-mini-transcribe" as never,
  };

  async function show(
    settings: VoiceSettings,
    engine: SpeechLocalEngineStatus,
    options: { readonly withEndpoint?: boolean } = {},
  ) {
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const localEngine = vi.fn(async () => engine);
    const downloadLocalModel = vi.fn(async (): Promise<SpeechLocalEngineStatus> => ({
      status: "downloading",
      language: "fr-FR" as never,
      fraction: 0,
    }));
    const status = vi.fn(async () => {
      throw new Error("not under test");
    });
    render(
      <SpeechCapabilityProvider
        client={{ ...fakeSpeechClient().client, status, localEngine, downloadLocalModel }}
        instances={[]}
        settings={settings}
      >
        <VoiceSettingsView
          onSettingsChange={onSettingsChange}
          settings={settings}
          {...(options.withEndpoint === false ? {} : { providerSnapshot: providerSnapshot() })}
        />
      </SpeechCapabilityProvider>,
    );
    await act(async () => undefined);
    return { onSettingsChange, localEngine, downloadLocalModel, status };
  }

  const pick = async (name: string) => {
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox", { name: "Transcribe with" }));
    await user.click(await screen.findByRole("option", { name }));
  };
  const said = () => within(transcriptionRow()).getByRole("status").textContent;

  it("is offered beside the endpoints and keeps the saved one when it is picked", async () => {
    const { onSettingsChange, downloadLocalModel } = await show(
      { transcription: endpoint, language: "no" },
      { status: "ready", language: "nb-NO" as never },
    );
    await pick("Apple Speech on this Mac");
    expect(onSettingsChange).toHaveBeenCalledWith({
      voice: { transcription: endpoint, language: "no", transcriptionEngine: "apple-speech" },
    });
    expect(downloadLocalModel).not.toHaveBeenCalled();
  });

  it("is offered to a person with no endpoint at all", async () => {
    const { onSettingsChange } = await show(
      {},
      { status: "ready", language: "nb-NO" as never },
      { withEndpoint: false },
    );
    // Without a provider the menu holds no Other model… for the info mark to point at.
    expect(screen.queryByLabelText("More about Transcribe with")).toBeNull();
    await pick("Apple Speech on this Mac");
    expect(onSettingsChange).toHaveBeenCalledWith({
      voice: { transcriptionEngine: "apple-speech" },
    });
    expect(
      screen.getByText(
        "Add a Mistral API key or another compatible speech endpoint to choose a provider's voice.",
      ),
    ).toBeVisible();
  });

  it("is not offered where it cannot run", async () => {
    await show(
      { transcription: endpoint },
      { status: "unsupported", reason: "Apple Speech needs a Mac with macOS 26 or later." },
    );
    await userEvent.click(screen.getByRole("combobox", { name: "Transcribe with" }));
    expect(
      (await screen.findAllByRole("option")).map((option) => option.textContent),
    ).not.toContain("Apple Speech on this Mac");
  });

  it("says it is checking until the host answers, not that it failed", async () => {
    const onSettingsChange = vi.fn();
    const client = {
      ...fakeSpeechClient().client,
      status: () => new Promise<never>(() => undefined),
      localEngine: () => new Promise<never>(() => undefined),
    };
    render(
      <SpeechCapabilityProvider
        client={client}
        instances={[]}
        settings={{ transcriptionEngine: "apple-speech" }}
      >
        <VoiceSettingsView
          onSettingsChange={onSettingsChange}
          settings={{ transcriptionEngine: "apple-speech" }}
        />
      </SpeechCapabilityProvider>,
    );
    expect(said()).toBe("Checking Apple Speech on this Mac…");
  });

  it("says why it cannot run where settings already name it", async () => {
    await show(
      { transcriptionEngine: "apple-speech" },
      { status: "unsupported", reason: "Apple Speech needs a Mac with macOS 26 or later." },
    );
    expect(said()).toBe("Apple Speech needs a Mac with macOS 26 or later.");
  });

  it("says speech stays on the Mac, and who cannot dictate meanwhile", async () => {
    await show(
      { transcription: endpoint, transcriptionEngine: "apple-speech", language: "no" },
      { status: "ready", language: "nb-NO" as never },
    );
    expect(said()).toMatch(/Norwegian/);
    expect(said()).toMatch(/no recording leaves it/);
    expect(said()).toMatch(/Paired phones and browsers/);
  });

  it("goes back to the saved endpoint, or off, on request", async () => {
    const settings = { transcription: endpoint, transcriptionEngine: "apple-speech" as const };
    const { onSettingsChange } = await show(settings, {
      status: "ready",
      language: "nb-NO" as never,
    });
    await pick("gpt-4o-mini-transcribe on OpenAI");
    expect(onSettingsChange).toHaveBeenLastCalledWith({ voice: { transcription: endpoint } });
    await pick("Off");
    expect(onSettingsChange).toHaveBeenLastCalledWith({ voice: {} });
  });

  it("goes back to a saved model no endpoint lists", async () => {
    const typed = { ...endpoint, modelId: "my-whisper" as never };
    const { onSettingsChange } = await show(
      { transcription: typed, transcriptionEngine: "apple-speech" },
      { status: "ready", language: "nb-NO" as never },
    );
    await pick("my-whisper on OpenAI");
    expect(onSettingsChange).toHaveBeenLastCalledWith({ voice: { transcription: typed } });
  });

  it("downloads the model only when asked, and shows how far it has come", async () => {
    const { localEngine, downloadLocalModel } = await show(
      { transcriptionEngine: "apple-speech", language: "fr" },
      { status: "not-downloaded", language: "fr-FR" as never },
    );
    expect(said()).toMatch(/French.*not on this Mac/);
    expect(said()).toMatch(/from Apple/);
    expect(downloadLocalModel).not.toHaveBeenCalled();
    localEngine.mockResolvedValue({
      status: "downloading",
      language: "fr-FR" as never,
      fraction: 0.42,
    });
    await userEvent.click(screen.getByRole("button", { name: "Download model" }));
    expect(downloadLocalModel).toHaveBeenCalledWith("fr");
    expect(screen.queryByRole("button", { name: "Download model" })).toBeNull();
    expect(await screen.findByText(/42%/, {}, { timeout: 3_000 })).toBeVisible();
  });

  it("tells the composers once the model has arrived", async () => {
    const { localEngine, status } = await show(
      { transcriptionEngine: "apple-speech", language: "fr" },
      { status: "downloading", language: "fr-FR" as never, fraction: 0.9 },
    );
    const before = status.mock.calls.length;
    localEngine.mockResolvedValue({ status: "ready", language: "fr-FR" as never });
    expect(await screen.findByText(/no recording leaves it/, {}, { timeout: 3_000 })).toBeVisible();
    // The composers' provider asks the host again from an effect that runs
    // after the ready text is drawn, so a busy runner can see the text first.
    await waitFor(() => expect(status.mock.calls.length).toBeGreaterThan(before));
  });

  it("says a download failed and offers it again", async () => {
    const { downloadLocalModel } = await show(
      { transcriptionEngine: "apple-speech" },
      { status: "download-failed", language: "nb-NO" as never },
    );
    expect(said()).toMatch(/could not be downloaded/);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(downloadLocalModel).toHaveBeenCalledWith(undefined);
  });

  it("names the language problem without offering a download", async () => {
    await show(
      { transcriptionEngine: "apple-speech", language: "uk" },
      { status: "unsupported-language" },
    );
    expect(said()).toMatch(/no on-device model/);
    expect(screen.queryByRole("button", { name: "Download model" })).toBeNull();
  });

  it("passes real signed-in Codex provider state into the guided setup view", async () => {
    const user = userEvent.setup();
    const base = providerSnapshot();
    const codexId = "00000000-0000-4000-8000-00000000cd01";
    const withCodex = {
      ...base,
      instances: [
        ...base.instances,
        {
          id: codexId,
          driverKind: "codex",
          displayName: "Codex",
          enabled: true,
          environmentPolicy: "inherit-host",
          version: 1,
          createdAt: "2026-12-30T00:00:00.000Z",
          updatedAt: "2026-12-30T00:00:00.000Z",
          configuration: { kind: "codex-cli" },
        },
      ],
      observedStates: [
        ...base.observedStates,
        {
          instanceId: codexId,
          readiness: "ready",
          processState: "idle",
          credentialStatus: "stored",
          models: [],
          capabilities: {} as never,
        },
      ],
    } as unknown as ProviderRegistrySnapshot;

    render(
      <VoiceSettingsView onSettingsChange={vi.fn()} providerSnapshot={withCodex} settings={{}} />,
    );
    await user.click(screen.getByRole("button", { name: "Guided setup" }));
    expect(await screen.findByText(/Codex sign-in native voice/)).toBeVisible();
  });

  it("configures and turns off opt-in expressive playback with pricing and paraphrase disclosure without altering verbatim synthesis", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn<(patch: Partial<ShellSettings>) => void>();
    const existingSynthesis = {
      providerInstanceId: "00000000-0000-4000-8000-00000000c009" as never,
      modelId: "voxtral-mini-tts-3-0" as never,
      voice: "voice_3134" as never,
    };
    const { rerender } = render(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot()}
        settings={{ synthesis: existingSynthesis }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Enable expressive playback…" }));
    const dialog = screen.getByRole("dialog", { name: "Expressive playback (may paraphrase)" });
    expect(dialog.textContent).toContain("$20.00/1M");
    expect(dialog.textContent).toContain("$0.60/1M");
    expect(dialog.textContent).toContain("paraphrase");
    expect(dialog.textContent).toContain("this computer");

    await user.click(within(dialog).getByRole("button", { name: "Enable expressive playback" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({
      voice: {
        synthesis: existingSynthesis,
        expressivePlayback: {
          providerInstanceId: compatibleId,
          modelId: "gpt-realtime-2.1-mini",
          voice: "alloy",
        },
      },
    });

    rerender(
      <VoiceSettingsView
        onSettingsChange={onSettingsChange}
        providerSnapshot={providerSnapshot()}
        settings={{
          synthesis: existingSynthesis,
          expressivePlayback: {
            providerInstanceId: compatibleId as never,
            modelId: "gpt-realtime-2.1-mini" as never,
            voice: "alloy" as never,
          },
        }}
      />,
    );
    expect(
      screen.getByText(/Opt-in expressive playback uses gpt-realtime-2\.1-mini/),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Turn off" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({
      voice: { synthesis: existingSynthesis },
    });
  });
});
