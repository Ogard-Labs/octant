import type {
  ProviderInstance,
  ProviderInstanceId,
  ProviderModelId,
  SpeechStatusResponse,
  SpeechSynthesisVoice,
} from "@octant/contracts";
import { EXPRESSIVE_PLAYBACK_PAIRED_REASON, LOCAL_SPEECH_DOWNLOADING_REASON } from "@octant/domain";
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

  it("requires authoritative host confirmation for expressivePlayback, exposes one consistent status, invalidates on account/client changes, and discards superseded replies", async () => {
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
    const settings = speechTestSettings({ expressivePlayback: true });

    let resolveFirst!: (value: SpeechStatusResponse) => void;
    const firstStatus = vi.fn(
      () =>
        new Promise<SpeechStatusResponse>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const secondStatus = vi.fn(async (): Promise<SpeechStatusResponse> => ({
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
    }));

    const firstClient = { ...fakeSpeechClient().client, status: firstStatus };
    const secondClient = { ...fakeSpeechClient().client, status: secondStatus };

    function ExpressiveProbe() {
      const speech = useSpeechCapability();
      return (
        <>
          <output data-testid="expr-top">{speech.expressivePlayback.status}</output>
          <output data-testid="expr-status">
            {speech.status.expressivePlayback?.status ?? "none"}
          </output>
        </>
      );
    }

    const view = render(
      <SpeechCapabilityProvider
        client={firstClient}
        instances={[openAiInstance]}
        settings={settings}
      >
        <ExpressiveProbe />
      </SpeechCapabilityProvider>,
    );

    // Before host confirms, expressivePlayback must NOT optimistically report ready.
    expect(screen.getByTestId("expr-top")).toHaveTextContent("unavailable");
    expect(screen.getByTestId("expr-status")).toHaveTextContent("unavailable");

    // Switching to a paired client invalidates the pending first request and adopts paired denial cleanly.
    view.rerender(
      <SpeechCapabilityProvider
        client={secondClient}
        instances={[openAiInstance]}
        settings={settings}
      >
        <ExpressiveProbe />
      </SpeechCapabilityProvider>,
    );
    await waitFor(() => expect(secondStatus).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("expr-top")).toHaveTextContent("unavailable");
    expect(screen.getByTestId("expr-status")).toHaveTextContent("unavailable");

    // A superseded slow "ready" answer from the first client must be discarded.
    await act(async () => {
      resolveFirst({
        transcription: {
          status: "unconfigured",
          settingsTarget: { section: "voice", setting: "transcription" as never },
        },
        synthesis: {
          status: "unconfigured",
          settingsTarget: { section: "voice", setting: "synthesis" as never },
        },
        expressivePlayback: {
          status: "ready",
          providerInstanceId: openAiInstance.id,
          modelId: "gpt-realtime-2.1-mini" as ProviderModelId,
          voice: "marin" as SpeechSynthesisVoice,
        },
      });
      await Promise.resolve();
    });
    expect(screen.getByTestId("expr-top")).toHaveTextContent("unavailable");
    expect(screen.getByTestId("expr-status")).toHaveTextContent("unavailable");

    // On a confirmed local host client, disabling the account immediately clears readiness on both fields.
    const localReadyStatus = vi.fn(async (): Promise<SpeechStatusResponse> => ({
      transcription: {
        status: "unconfigured",
        settingsTarget: { section: "voice", setting: "transcription" as never },
      },
      synthesis: {
        status: "unconfigured",
        settingsTarget: { section: "voice", setting: "synthesis" as never },
      },
      expressivePlayback: {
        status: "ready",
        providerInstanceId: openAiInstance.id,
        modelId: "gpt-realtime-2.1-mini" as ProviderModelId,
        voice: "marin" as SpeechSynthesisVoice,
      },
    }));
    const localClient = { ...fakeSpeechClient().client, status: localReadyStatus };
    view.rerender(
      <SpeechCapabilityProvider
        client={localClient}
        instances={[openAiInstance]}
        settings={settings}
      >
        <ExpressiveProbe />
      </SpeechCapabilityProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("expr-top")).toHaveTextContent("ready"));
    expect(screen.getByTestId("expr-status")).toHaveTextContent("ready");

    view.rerender(
      <SpeechCapabilityProvider
        client={localClient}
        instances={[{ ...openAiInstance, enabled: false }]}
        settings={settings}
      >
        <ExpressiveProbe />
      </SpeechCapabilityProvider>,
    );
    expect(screen.getByTestId("expr-top")).toHaveTextContent("unavailable");
    expect(screen.getByTestId("expr-status")).toHaveTextContent("unavailable");

    // Switching to another OpenAI provider rejects a stale host response naming the previous provider.
    const secondOpenAi: ProviderInstance = {
      ...openAiInstance,
      id: "00000000-0000-4000-8000-00000000c077" as ProviderInstanceId,
      displayName: "OpenAI EU",
    };
    const staleProviderClient = {
      ...fakeSpeechClient().client,
      status: vi.fn(async (): Promise<SpeechStatusResponse> => ({
        transcription: {
          status: "unconfigured",
          settingsTarget: { section: "voice", setting: "transcription" as never },
        },
        synthesis: {
          status: "unconfigured",
          settingsTarget: { section: "voice", setting: "synthesis" as never },
        },
        expressivePlayback: {
          status: "ready",
          providerInstanceId: openAiInstance.id,
          modelId: "gpt-realtime-2.1-mini" as ProviderModelId,
          voice: "marin" as SpeechSynthesisVoice,
        },
      })),
    };
    view.rerender(
      <SpeechCapabilityProvider
        client={staleProviderClient}
        instances={[openAiInstance, secondOpenAi]}
        settings={{
          expressivePlayback: {
            providerInstanceId: secondOpenAi.id,
            modelId: "gpt-realtime-2.1-mini" as ProviderModelId,
            voice: "marin" as SpeechSynthesisVoice,
          },
        }}
      >
        <ExpressiveProbe />
      </SpeechCapabilityProvider>,
    );
    await waitFor(() => expect(staleProviderClient.status).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("expr-top")).toHaveTextContent("unavailable");
    expect(screen.getByTestId("expr-status")).toHaveTextContent("unavailable");
  });

  it("keeps download polling working for Apple Speech when a focus event supersedes the initial status request", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let resolveFirst!: (value: SpeechStatusResponse) => void;
      let calls = 0;
      const status = vi.fn(async (): Promise<SpeechStatusResponse> => {
        calls += 1;
        if (calls === 1) {
          return await new Promise<SpeechStatusResponse>((resolve) => {
            resolveFirst = resolve;
          });
        }
        if (calls === 2) {
          return {
            transcription: { ...unavailable, reason: LOCAL_SPEECH_DOWNLOADING_REASON },
            synthesis: {
              status: "unconfigured",
              settingsTarget: { section: "voice", setting: "synthesis" as never },
            },
          };
        }
        return {
          transcription: { status: "ready", engine: "apple-speech" },
          synthesis: {
            status: "unconfigured",
            settingsTarget: { section: "voice", setting: "synthesis" as never },
          },
        };
      });
      show(status as never, true);
      expect(status).toHaveBeenCalledTimes(1);

      // Focus fires before the initial request settles.
      window.dispatchEvent(new Event("focus"));
      await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
      await act(async () => {
        resolveFirst({
          transcription: { ...unavailable, reason: LOCAL_SPEECH_DOWNLOADING_REASON },
          synthesis: {
            status: "unconfigured",
            settingsTarget: { section: "voice", setting: "synthesis" as never },
          },
        });
        await Promise.resolve();
      });

      // Download polling must still start and pick up the completed download.
      await vi.advanceTimersByTimeAsync(2_000);
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("ready"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps initial Apple Speech status when focus rejects, and keeps active download polling running across transient focus failures", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let resolveInitial!: (value: SpeechStatusResponse) => void;
      let calls = 0;
      const status = vi.fn(async (): Promise<SpeechStatusResponse> => {
        calls += 1;
        if (calls === 1) {
          return await new Promise<SpeechStatusResponse>((resolve) => {
            resolveInitial = resolve;
          });
        }
        if (calls === 2) {
          throw new Error("transient focus network error");
        }
        if (calls === 3) {
          return {
            transcription: {
              ...unavailable,
              reason: "Apple Speech helper timed out.",
            },
            synthesis: {
              status: "unconfigured",
              settingsTarget: { section: "voice", setting: "synthesis" as never },
            },
          };
        }
        return {
          transcription: { status: "ready", engine: "apple-speech" },
          synthesis: {
            status: "unconfigured",
            settingsTarget: { section: "voice", setting: "synthesis" as never },
          },
        };
      });
      show(status as never, true);
      expect(status).toHaveBeenCalledTimes(1);

      // Focus fires before initial settles and rejects.
      window.dispatchEvent(new Event("focus"));
      await waitFor(() => expect(status).toHaveBeenCalledTimes(2));

      // Initial response still arrives with downloading -> must NOT be discarded.
      await act(async () => {
        resolveInitial({
          transcription: { ...unavailable, reason: LOCAL_SPEECH_DOWNLOADING_REASON },
          synthesis: {
            status: "unconfigured",
            settingsTarget: { section: "voice", setting: "synthesis" as never },
          },
        });
        await Promise.resolve();
      });

      // Another focus fires while downloading and returns a transient unavailable helper error -> must NOT stop download polling.
      window.dispatchEvent(new Event("focus"));
      await waitFor(() => expect(status).toHaveBeenCalledTimes(3));

      // Download polling interval still runs and reaches ready.
      await vi.advanceTimersByTimeAsync(2_000);
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("ready"));
    } finally {
      vi.useRealTimers();
    }
  });
});
