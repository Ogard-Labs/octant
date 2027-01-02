import type {
  ProviderInstance,
  ProviderInstanceId,
  ProviderModelId,
  SpeechStatusResponse,
  SpeechSynthesisVoice,
} from "@octant/contracts";
import { LOCAL_SPEECH_DOWNLOADING_REASON } from "@octant/domain";
import { act, render, screen, waitFor } from "@testing-library/react";
import { memo } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SpeechCapabilityProvider, useSpeechCapability } from "./SpeechCapabilityContext";
import { fakeSpeechClient, speechTestInstances, speechTestSettings } from "./speechTestSupport";

const toLocalClip = vi.hoisted(() => vi.fn());
vi.mock("./localClip", () => ({ toLocalClip }));

const converted = new Blob(["converted"]);
const recorded = new Blob(["recorded"]);

beforeEach(() => {
  toLocalClip.mockReset();
  toLocalClip.mockResolvedValue(converted);
});

function hostStatus(transcription: SpeechStatusResponse["transcription"]) {
  return vi.fn(async () => ({
    transcription,
    synthesis: {
      status: "unconfigured" as const,
      settingsTarget: { section: "voice" as const, setting: "synthesis" as never },
    },
  }));
}

const unavailable = {
  status: "unavailable" as const,
  reason: "Apple Speech works only in Octant's windows on the Mac itself.",
  settingsTarget: { section: "voice" as const, setting: "transcription" as never },
};

function Probe() {
  const speech = useSpeechCapability();
  return (
    <>
      <output>{speech.status.transcription.status}</output>
      <button onClick={() => void speech.client?.transcribe({ audio: recorded })}>send</button>
      <button onClick={speech.refresh}>refresh</button>
    </>
  );
}

function show(
  status: ReturnType<typeof hostStatus>,
  local: boolean,
): ReturnType<typeof fakeSpeechClient> {
  const fake = fakeSpeechClient();
  render(
    <SpeechCapabilityProvider
      client={{ ...fake.client, status }}
      instances={speechTestInstances()}
      settings={{
        ...speechTestSettings(),
        ...(local ? { transcriptionEngine: "apple-speech" as const } : {}),
      }}
    >
      <Probe />
    </SpeechCapabilityProvider>,
  );
  return fake;
}

describe("speech capability", () => {
  it("leaves an endpoint's clip as it was recorded and asks the host nothing", async () => {
    const status = hostStatus(unavailable);
    const { transcribe } = show(status, false);
    expect(screen.getByRole("status")).toHaveTextContent("ready");
    screen.getByText("send").click();
    expect(transcribe).toHaveBeenCalledWith({ audio: recorded });
    expect(toLocalClip).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
  });

  it("offers on-device dictation only once the host says it is ready there", async () => {
    show(hostStatus({ status: "ready", engine: "apple-speech" }), true);
    expect(screen.getByRole("status")).toHaveTextContent("unavailable");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("ready"));
  });

  it("offers nothing where the host refuses, though an endpoint is still saved", async () => {
    const status = hostStatus(unavailable);
    show(status, true);
    await waitFor(() => expect(status).toHaveBeenCalled());
    expect(screen.getByRole("status")).toHaveTextContent("unavailable");
  });

  it("converts the clip before it leaves the window for the engine", async () => {
    const { transcribe } = show(hostStatus({ status: "ready", engine: "apple-speech" }), true);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("ready"));
    screen.getByText("send").click();
    await waitFor(() => expect(transcribe).toHaveBeenCalledWith({ audio: converted }));
    expect(toLocalClip).toHaveBeenCalledWith(recorded);
  });

  it("keeps the microphone when a read on focus comes back without an answer", async () => {
    const status = hostStatus({ status: "ready", engine: "apple-speech" });
    show(status, true);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("ready"));
    status.mockResolvedValue({ ...(await status()), transcription: unavailable } as never);
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(status.mock.calls.length).toBeGreaterThan(2));
    expect(screen.getByRole("status")).toHaveTextContent("ready");
  });

  it("turns the microphone on when a download finishes with Voice settings closed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const status = hostStatus({
        ...unavailable,
        reason: LOCAL_SPEECH_DOWNLOADING_REASON,
      });
      show(status, true);
      await waitFor(() => expect(status).toHaveBeenCalledOnce());
      status.mockResolvedValue({
        ...(await status()),
        transcription: { status: "ready", engine: "apple-speech" },
      } as never);
      await vi.advanceTimersByTimeAsync(2_000);
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("ready"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not keep asking while the model is simply missing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const status = hostStatus({
        ...unavailable,
        reason:
          "Apple's speech model for this language is not on this Mac. Download it in Settings › Voice, images & video.",
      });
      show(status, true);
      await waitFor(() => expect(status).toHaveBeenCalledOnce());
      await vi.advanceTimersByTimeAsync(10_000);
      expect(status).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks the host again when the model may have arrived", async () => {
    const status = hostStatus(unavailable);
    show(status, true);
    await waitFor(() => expect(status).toHaveBeenCalledOnce());
    status.mockResolvedValue({
      ...(await status()),
      transcription: { status: "ready", engine: "apple-speech" },
    } as never);
    screen.getByText("refresh").click();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("ready"));
  });

  it("keeps the shared context value stable across identical re-renders", () => {
    const fake = fakeSpeechClient();
    const instances = speechTestInstances();
    const settings = speechTestSettings();
    let consumerRenders = 0;

    const MemoConsumer = memo(function MemoConsumer() {
      const speech = useSpeechCapability();
      consumerRenders += 1;
      return <output>{speech.status.synthesis.status}</output>;
    });

    const { rerender } = render(
      <SpeechCapabilityProvider
        client={fake.client}
        instances={instances}
        onOpenSettings={() => undefined}
        settings={settings}
      >
        <MemoConsumer />
      </SpeechCapabilityProvider>,
    );
    expect(consumerRenders).toBe(1);

    for (let i = 0; i < 20; i += 1) {
      rerender(
        <SpeechCapabilityProvider
          client={fake.client}
          instances={instances}
          onOpenSettings={() => undefined}
          settings={settings}
        >
          <MemoConsumer />
        </SpeechCapabilityProvider>,
      );
    }

    expect(consumerRenders).toBe(1);
  });

  it("flips a retiring OpenAI voice to unavailable even when the cutoff is over 24.8 days away", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
      const fake = fakeSpeechClient();
      const baseInstance = speechTestInstances()[0];
      if (baseInstance === undefined || baseInstance.driverKind !== "openai-compatible") {
        throw new Error("expected an openai-compatible test instance");
      }
      const openAiId = "00000000-0000-4000-8000-00000000c099" as ProviderInstanceId;
      const instances: ReadonlyArray<ProviderInstance> = [
        {
          ...baseInstance,
          id: openAiId,
          displayName: "OpenAI",
          configuration: {
            ...baseInstance.configuration,
            baseUrl: "https://api.openai.com/v1",
          },
        },
      ];
      const settings = {
        ...speechTestSettings(),
        synthesis: {
          providerInstanceId: openAiId,
          modelId: "tts-1" as ProviderModelId,
          voice: "alloy" as SpeechSynthesisVoice,
        },
      };

      function SynthesisProbe() {
        const speech = useSpeechCapability();
        return <output>{speech.status.synthesis.status}</output>;
      }

      render(
        <SpeechCapabilityProvider client={fake.client} instances={instances} settings={settings}>
          <SynthesisProbe />
        </SpeechCapabilityProvider>,
      );

      expect(screen.getByRole("status")).toHaveTextContent("ready");

      // Advance past the 24.85-day browser setTimeout ceiling (still before Jan 6, 2027).
      act(() => {
        vi.advanceTimersByTime(25 * 24 * 60 * 60 * 1_000);
      });
      expect(screen.getByRole("status")).toHaveTextContent("ready");

      // Advance the remaining 11 days across 2027-01-06T00:00:00.000Z.
      act(() => {
        vi.advanceTimersByTime(11 * 24 * 60 * 60 * 1_000 + 10);
      });
      expect(screen.getByRole("status")).toHaveTextContent("unavailable");
    } finally {
      vi.useRealTimers();
    }
  });

  it("flips a retiring OpenAI transcription model to unavailable across a 56-day open window", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2027-01-01T00:00:00.000Z"));
      const fake = fakeSpeechClient();
      const baseInstance = speechTestInstances()[0];
      if (baseInstance === undefined || baseInstance.driverKind !== "openai-compatible") {
        throw new Error("expected an openai-compatible test instance");
      }
      const openAiId = "00000000-0000-4000-8000-00000000c098" as ProviderInstanceId;
      const instances: ReadonlyArray<ProviderInstance> = [
        {
          ...baseInstance,
          id: openAiId,
          displayName: "OpenAI",
          configuration: {
            ...baseInstance.configuration,
            baseUrl: "https://api.openai.com/v1",
          },
        },
      ];
      const settings = {
        transcription: {
          providerInstanceId: openAiId,
          modelId: "whisper-1" as ProviderModelId,
        },
      };

      function TranscriptionProbe() {
        const speech = useSpeechCapability();
        return <output>{speech.status.transcription.status}</output>;
      }

      render(
        <SpeechCapabilityProvider client={fake.client} instances={instances} settings={settings}>
          <TranscriptionProbe />
        </SpeechCapabilityProvider>,
      );

      expect(screen.getByRole("status")).toHaveTextContent("ready");

      // Advance 55 days (multiple 24.85-day timer hops, still before Feb 26, 2027).
      act(() => {
        vi.advanceTimersByTime(55 * 24 * 60 * 60 * 1_000);
      });
      expect(screen.getByRole("status")).toHaveTextContent("ready");

      // Cross 2027-02-26T00:00:00.000Z.
      act(() => {
        vi.advanceTimersByTime(24 * 60 * 60 * 1_000 + 10);
      });
      expect(screen.getByRole("status")).toHaveTextContent("unavailable");
    } finally {
      vi.useRealTimers();
    }
  });

  it("adopts authoritative host unavailable status for expressivePlayback on paired browsers", async () => {
    const fake = fakeSpeechClient();
    const baseInstance = speechTestInstances()[0];
    if (baseInstance === undefined || baseInstance.driverKind !== "openai-compatible") {
      throw new Error("expected an openai-compatible test instance");
    }
    const openAiInstance: ProviderInstance = {
      ...baseInstance,
      displayName: "OpenAI",
      configuration: {
        ...baseInstance.configuration,
        baseUrl: "https://api.openai.com/v1",
      },
    };
    const status = vi.fn(async (): Promise<SpeechStatusResponse> => ({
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
        reason: "Expressive playback works only in Octant's windows on this computer.",
        settingsTarget: { section: "voice", setting: "expressive-playback" as never },
      },
    }));

    function ExpressiveProbe() {
      const speech = useSpeechCapability();
      return <output>{speech.expressivePlayback.status}</output>;
    }

    render(
      <SpeechCapabilityProvider
        client={{ ...fake.client, status }}
        instances={[openAiInstance]}
        settings={speechTestSettings({ expressivePlayback: true })}
      >
        <ExpressiveProbe />
      </SpeechCapabilityProvider>,
    );

    await waitFor(() => expect(status).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("unavailable"));
  });
});
