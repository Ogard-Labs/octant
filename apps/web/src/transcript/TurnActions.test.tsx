import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SpeechClientFailure } from "@octant/client-runtime/speech-client";
import type { SpeechStatusResponse } from "@octant/contracts";
import { EXPRESSIVE_PLAYBACK_PAIRED_REASON, type PickerGroup } from "@octant/domain";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SpeechCapabilityProvider } from "../voice/SpeechCapabilityContext";
import {
  fakeSpeechClient,
  SPEECH_TEST_INSTANCE_ID,
  speechTestInstances,
  speechTestSettings,
} from "../voice/speechTestSupport";

import { TurnActions } from "./TurnActions";
import { turnTimeTitle } from "./TurnHeader";

const at = "2026-01-02T03:04:05.000Z";
const ACCOUNT = {
  instance: { id: "account-1", driverKind: "codex", displayName: "Work account" },
  sections: [{ models: [{ model: { id: "model-1", displayName: "Model one" } }] }],
} as unknown as PickerGroup;

describe("TurnActions", () => {
  it("shows the time and forks from the latest reply at rest", () => {
    const onFork = vi.fn();
    const { container } = render(
      <TurnActions at={at} copyValue="Answer" latest onFork={onFork} outcome="completed" />,
    );
    expect(container.querySelector(".turn-actions")).toHaveAttribute("data-latest", "true");
    expect(
      screen.getAllByTitle(turnTimeTitle(at) ?? "").some((element) => element.tagName === "TIME"),
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Fork from here" }));
    expect(onFork).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Copy message" })).toBeInTheDocument();
  });

  it("names who answered, when and for how long, in one line before the actions", () => {
    const { container } = render(
      <TurnActions
        answeredBy={{ providerInstanceId: "account-1", modelId: "model-1" }}
        at={at}
        copyValue="Answer"
        latest={false}
        outcome="completed"
        providerGroups={[ACCOUNT]}
        workedFor="Worked for 1m 5s"
      />,
    );
    const facts = container.querySelector(".turn-actions__facts");
    expect([...(facts?.children ?? [])].map((part) => part.className)).toEqual([
      "turn-actions__model",
      "turn-time",
      "turn-actions__worked-for",
    ]);
    const model = screen.getByTitle("Work account — Model one");
    expect(model).toHaveTextContent("Model one");
    expect(model.querySelector(".provider-glyph")).toBeInTheDocument();
    expect(facts?.nextElementSibling).toContainElement(
      screen.getByRole("button", { name: "Copy message" }),
    );
  });

  it("names a model its endpoint only gives an id for as the composer does", () => {
    const gateway = {
      ...ACCOUNT,
      sections: [
        { models: [{ model: { id: "claude-opus-5-5", displayName: "claude-opus-5-5" } }] },
      ],
    } as unknown as PickerGroup;
    const line = (groups: ReadonlyArray<PickerGroup>) =>
      render(
        <TurnActions
          answeredBy={{ providerInstanceId: "account-1", modelId: "claude-opus-5-5" }}
          latest
          outcome="completed"
          providerGroups={groups}
        />,
      ).container.querySelector(".turn-actions__model");
    expect(line([gateway])).toHaveTextContent(/^Claude Opus 5\.5$/);
    // Also once the picker no longer lists it.
    expect(line([])).toHaveTextContent(/^Claude Opus 5\.5$/);
  });

  it("names the model a Default entry stands for, as the composer does", () => {
    const standing = {
      ...ACCOUNT,
      sections: [{ models: [{ model: { id: "default", displayName: "Default (Model one)" } }] }],
    } as unknown as PickerGroup;
    const { container } = render(
      <TurnActions
        answeredBy={{ providerInstanceId: "account-1", modelId: "default" }}
        at={at}
        latest
        outcome="completed"
        providerGroups={[standing]}
      />,
    );
    expect(container.querySelector(".turn-actions__model")?.textContent).toBe("Model one");
  });

  it("leaves out what the turn did not record", () => {
    const { container } = render(<TurnActions latest outcome="completed" />);
    expect(container.querySelector(".turn-actions__facts")).toBeEmptyDOMElement();
  });

  it("shows the time of a failed reply", () => {
    render(<TurnActions at={at} latest outcome="failed" />);
    expect(document.querySelector("time")).not.toBeNull();
  });

  it("keeps an older reply's words at rest, and its actions in place until hover", () => {
    const { container } = render(
      <TurnActions at={at} copyValue="Answer" latest={false} outcome="completed" />,
    );
    expect(container.querySelector(".turn-actions")).toHaveAttribute("data-latest", "false");
    expect(container.querySelector("time")).toBeInTheDocument();
    const css = readFileSync(resolve(import.meta.dirname, "../styles/components.css"), "utf8");
    // The line itself never fades; only its buttons do, and they keep their room.
    expect(css.match(/^\.turn-actions \{[^}]*\}/m)?.[0]).toMatch(/min-height: 28px/);
    expect(css.match(/^\.turn-actions \{[^}]*\}/m)?.[0]).not.toMatch(/opacity|display: none/);
    expect(css.match(/^\.turn-actions__buttons \{[^}]*\}/m)?.[0]).toMatch(/opacity: 0;/);
  });

  it("draws no row while the reply is still working", () => {
    const { container } = render(<TurnActions at={at} latest outcome="running" />);
    expect(container.querySelector(".turn-actions")).toBeNull();
  });

  it("offers to run the reply again where the host supports it", () => {
    const onRegenerate = vi.fn();
    render(<TurnActions latest onRegenerate={onRegenerate} outcome="completed" />);
    fireEvent.click(screen.getByRole("button", { name: "Regenerate response" }));
    expect(onRegenerate).toHaveBeenCalledOnce();
  });

  it("opens Voice settings from a clickable Change voice button when the saved voice is unavailable", () => {
    const onOpenSettings = vi.fn();
    const disabledInstance = { ...speechTestInstances()[0]!, enabled: false };
    render(
      <SpeechCapabilityProvider
        client={fakeSpeechClient().client}
        instances={[disabledInstance as never]}
        onOpenSettings={onOpenSettings}
        settings={speechTestSettings({ synthesis: true })}
      >
        <TurnActions copyValue="Answer" latest outcome="completed" />
      </SpeechCapabilityProvider>,
    );
    const button = screen.getByRole("button", { name: /Change voice.*disabled/i });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(onOpenSettings).toHaveBeenCalledWith({ section: "voice", setting: "synthesis" });
  });

  it("disables Change voice without calling speak when Settings cannot be opened", () => {
    const disabledInstance = { ...speechTestInstances()[0]!, enabled: false };
    const { client, synthesize } = fakeSpeechClient();
    render(
      <SpeechCapabilityProvider
        client={client}
        instances={[disabledInstance as never]}
        settings={speechTestSettings({ synthesis: true })}
      >
        <TurnActions copyValue="A spoken reply." latest outcome="completed" />
      </SpeechCapabilityProvider>,
    );

    const button = screen.getByRole("button", {
      name: /Change voice — The chosen provider is disabled/i,
    });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(synthesize).not.toHaveBeenCalled();
  });

  it("keeps Stop reading clickable and pauses audio if the provider becomes unavailable mid-playback", async () => {
    class FakeAudio {
      static instances: Array<FakeAudio> = [];
      paused = false;
      constructor(_src: string) {
        FakeAudio.instances.push(this);
      }
      addEventListener() {}
      async play() {}
      pause() {
        this.paused = true;
      }
    }
    vi.stubGlobal("Audio", FakeAudio);
    const prevCreate = URL.createObjectURL;
    const prevRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:reply");
    URL.revokeObjectURL = vi.fn();
    try {
      const enabledInstance = speechTestInstances()[0]!;
      const disabledInstance = { ...enabledInstance, enabled: false };
      const { client } = fakeSpeechClient();
      const settings = speechTestSettings({ synthesis: true });
      const view = render(
        <SpeechCapabilityProvider
          client={client}
          instances={[enabledInstance as never]}
          onOpenSettings={vi.fn()}
          settings={settings}
        >
          <TurnActions copyValue="A spoken reply." latest outcome="completed" />
        </SpeechCapabilityProvider>,
      );

      fireEvent.click(screen.getByRole("button", { name: "Read aloud" }));
      await waitFor(() => expect(FakeAudio.instances).toHaveLength(1));
      expect(screen.getByRole("button", { name: "Stop reading" })).toBeVisible();

      view.rerender(
        <SpeechCapabilityProvider
          client={client}
          instances={[disabledInstance as never]}
          onOpenSettings={vi.fn()}
          settings={settings}
        >
          <TurnActions copyValue="A spoken reply." latest outcome="completed" />
        </SpeechCapabilityProvider>,
      );

      const stopButton = screen.getByRole("button", { name: "Stop reading" });
      expect(stopButton).toBeEnabled();
      act(() => {
        fireEvent.click(stopButton);
      });
      expect(FakeAudio.instances[0]?.paused).toBe(true);
      expect(screen.getByRole("button", { name: /Change voice/i })).toBeEnabled();
    } finally {
      URL.createObjectURL = prevCreate;
      URL.revokeObjectURL = prevRevoke;
      vi.unstubAllGlobals();
    }
  });

  it("shows opt-in Expressive playback only when configured and invokes synthesizeExpressive without touching verbatim synthesis", async () => {
    class FakeAudio {
      static instances: Array<FakeAudio> = [];
      paused = false;
      constructor(_src: string) {
        FakeAudio.instances.push(this);
      }
      addEventListener() {}
      async play() {}
      pause() {
        this.paused = true;
      }
    }
    vi.stubGlobal("Audio", FakeAudio);
    const prevCreate = URL.createObjectURL;
    const prevRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:expressive");
    URL.revokeObjectURL = vi.fn();
    try {
      const openAiInstance = {
        ...speechTestInstances()[0]!,
        displayName: "OpenAI",
        configuration: {
          ...speechTestInstances()[0]!.configuration,
          baseUrl: "https://api.openai.com/v1",
        },
      };
      const { client, synthesize, synthesizeExpressive } = fakeSpeechClient({
        expressiveStatus: {
          status: "ready",
          providerInstanceId: SPEECH_TEST_INSTANCE_ID as never,
          modelId: "gpt-realtime-2.1-mini" as never,
          voice: "marin" as never,
        },
      });
      const onOpenSettings = vi.fn();

      // Unconfigured: no expressive button is shown.
      const view = render(
        <SpeechCapabilityProvider
          client={client}
          instances={[openAiInstance as never]}
          onOpenSettings={onOpenSettings}
          settings={speechTestSettings({ synthesis: true })}
        >
          <TurnActions copyValue="Hello expressive." latest outcome="completed" />
        </SpeechCapabilityProvider>,
      );
      expect(screen.queryByRole("button", { name: /Expressive playback/i })).toBeNull();

      // Configured: separate opt-in button appears once host confirms readiness and calls synthesizeExpressive, never verbatim synthesize.
      view.rerender(
        <SpeechCapabilityProvider
          client={client}
          instances={[openAiInstance as never]}
          onOpenSettings={onOpenSettings}
          settings={speechTestSettings({ synthesis: true, expressivePlayback: true })}
        >
          <TurnActions copyValue="Hello expressive." latest outcome="completed" />
        </SpeechCapabilityProvider>,
      );
      const expressiveButton = await screen.findByRole("button", {
        name: "Expressive playback (may paraphrase)",
      });
      fireEvent.click(expressiveButton);
      await waitFor(() => expect(synthesizeExpressive).toHaveBeenCalledTimes(1));
      expect(synthesize).not.toHaveBeenCalled();

      // Stop reading pauses audio immediately.
      fireEvent.click(screen.getByRole("button", { name: "Stop reading" }));
      expect(FakeAudio.instances[0]?.paused).toBe(true);

      // Unavailable local expressive route opens Settings at expressive-playback.
      const disabledClient = fakeSpeechClient({
        expressiveStatus: {
          status: "unavailable",
          reason: "The chosen provider is disabled.",
          settingsTarget: { section: "voice", setting: "expressive-playback" as never },
        },
      }).client;
      view.rerender(
        <SpeechCapabilityProvider
          client={disabledClient}
          instances={[{ ...openAiInstance, enabled: false } as never]}
          onOpenSettings={onOpenSettings}
          settings={speechTestSettings({ expressivePlayback: true })}
        >
          <TurnActions copyValue="Hello expressive." latest outcome="completed" />
        </SpeechCapabilityProvider>,
      );
      const repair = await screen.findByRole("button", { name: /Change expressive playback/i });
      expect(repair).toBeEnabled();
      fireEvent.click(repair);
      expect(onOpenSettings).toHaveBeenCalledWith({
        section: "voice",
        setting: "expressive-playback",
      });
    } finally {
      URL.createObjectURL = prevCreate;
      URL.revokeObjectURL = prevRevoke;
      vi.unstubAllGlobals();
    }
  });

  it("hides expressive playback and repair controls on paired browsers before and after host denial", async () => {
    const openAiInstance = {
      ...speechTestInstances()[0]!,
      displayName: "OpenAI",
      configuration: {
        ...speechTestInstances()[0]!.configuration,
        baseUrl: "https://api.openai.com/v1",
      },
    };
    let resolveStatus!: (value: SpeechStatusResponse) => void;
    const status = vi.fn(
      () =>
        new Promise<SpeechStatusResponse>((resolve) => {
          resolveStatus = resolve;
        }),
    );
    const client = { ...fakeSpeechClient().client, status };
    const view = render(
      <SpeechCapabilityProvider
        client={client}
        instances={[openAiInstance as never]}
        onOpenSettings={vi.fn()}
        settings={speechTestSettings({ expressivePlayback: true })}
      >
        <TurnActions copyValue="Paired reply." latest outcome="completed" />
      </SpeechCapabilityProvider>,
    );

    // Before host replies: neither playback nor repair button is shown.
    expect(screen.queryByRole("button", { name: /Expressive playback/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Change expressive playback/i })).toBeNull();

    // After host replies paired-unavailable: both stay hidden.
    await act(async () => {
      resolveStatus({
        transcription: {
          status: "unconfigured",
          settingsTarget: { section: "voice", setting: "transcription" as never },
        },
        synthesis: {
          status: "unconfigured",
          settingsTarget: { section: "voice", setting: "synthesis" as never },
        },
        expressivePlayback: {
          status: "unavailable",
          reason: EXPRESSIVE_PLAYBACK_PAIRED_REASON,
          settingsTarget: { section: "voice", setting: "expressive-playback" as never },
        },
      });
      await Promise.resolve();
    });
    expect(screen.queryByRole("button", { name: /Expressive playback/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Change expressive playback/i })).toBeNull();

    // Even if the account is later disabled and a refresh fails, paired browsers must NOT show repair controls.
    status.mockRejectedValueOnce(new Error("offline"));
    view.rerender(
      <SpeechCapabilityProvider
        client={client}
        instances={[{ ...openAiInstance, enabled: false } as never]}
        onOpenSettings={vi.fn()}
        settings={speechTestSettings({ expressivePlayback: true })}
      >
        <TurnActions copyValue="Paired reply." latest outcome="completed" />
      </SpeechCapabilityProvider>,
    );
    await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("button", { name: /Expressive playback/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Change expressive playback/i })).toBeNull();
  });

  it("surfaces expressive playback failures visibly in TurnActions with zero silent fallback and lets the person dismiss them", async () => {
    const systemSpeak = vi.fn();
    vi.stubGlobal("speechSynthesis", { speak: systemSpeak, cancel: vi.fn() });
    try {
      const openAiInstance = {
        ...speechTestInstances()[0]!,
        displayName: "OpenAI",
        configuration: {
          ...speechTestInstances()[0]!.configuration,
          baseUrl: "https://api.openai.com/v1",
        },
      };
      const { client, synthesize, synthesizeExpressive } = fakeSpeechClient({
        expressiveStatus: {
          status: "ready",
          providerInstanceId: SPEECH_TEST_INSTANCE_ID as never,
          modelId: "gpt-realtime-2.1-mini" as never,
          voice: "marin" as never,
        },
        expressiveFailure: new SpeechClientFailure({
          message: "OpenAI rejected the API key for expressive playback.",
          status: 401,
          category: "unauthenticated",
        }),
      });
      render(
        <SpeechCapabilityProvider
          client={client}
          instances={[openAiInstance as never]}
          onOpenSettings={vi.fn()}
          settings={speechTestSettings({ synthesis: true, expressivePlayback: true })}
        >
          <TurnActions copyValue="Auth failure test." latest outcome="completed" />
        </SpeechCapabilityProvider>,
      );

      const expressiveButton = await screen.findByRole("button", {
        name: "Expressive playback (may paraphrase)",
      });
      fireEvent.click(expressiveButton);

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("OpenAI rejected the API key for expressive playback.");
      expect(synthesizeExpressive).toHaveBeenCalledTimes(1);
      expect(synthesize).not.toHaveBeenCalled();
      expect(systemSpeak).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
