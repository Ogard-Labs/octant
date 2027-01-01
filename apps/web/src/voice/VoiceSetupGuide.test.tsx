import { ProviderInstanceId, type ProviderInstance } from "@octant/contracts";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VoiceSetupGuide } from "./VoiceSetupGuide";

afterEach(() => {
  cleanup();
});

function mistralInstance(): ProviderInstance {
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

    await user.click(screen.getByRole("checkbox"));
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
});
