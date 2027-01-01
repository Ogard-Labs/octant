import type { SpeechClient } from "@octant/client-runtime/speech-client";
import type { SpeechStreamEvent } from "@octant/contracts";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposerDictationContext, type ComposerDictation } from "./composerDictation";
import { ComposerVoiceButton } from "./ComposerVoiceButton";
import { DictationPill } from "./DictationPill";
import { SpeechCapabilityProvider } from "./SpeechCapabilityContext";
import { fakeSpeechClient, speechTestInstances, speechTestSettings } from "./speechTestSupport";

class FakeRecorder {
  state: "inactive" | "recording" = "inactive";
  mimeType = "audio/webm";
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["audio"], { type: "audio/webm" }) });
    this.onstop?.();
  }
}

let audioCallback:
  | ((event: { readonly inputBuffer: { getChannelData: (c: number) => Float32Array } }) => void)
  | undefined;

class FakeAudioContext {
  sampleRate = 16_000;
  destination = {};
  createMediaStreamSource() {
    return { connect: vi.fn(), disconnect: vi.fn() };
  }
  createScriptProcessor() {
    const node = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      set onaudioprocess(
        cb:
          | ((event: {
              readonly inputBuffer: { getChannelData: (c: number) => Float32Array };
            }) => void)
          | null,
      ) {
        audioCallback = cb ?? undefined;
      },
    };
    return node;
  }
  close = vi.fn(async () => undefined);
}

beforeEach(() => {
  audioCallback = undefined;
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("navigator", {
    ...navigator,
    mediaDevices: {
      getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })),
      enumerateDevices: vi.fn(async () => []),
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function StreamingComposerHarness(props: {
  readonly scope: string;
  readonly client: SpeechClient;
  readonly onSendAttempt?: () => void;
}) {
  const [draft, setDraft] = useState("Existing draft.");
  const [dictation, setDictation] = useState<ComposerDictation | undefined>(undefined);
  const instances = speechTestInstances();
  const baseSettings = speechTestSettings({ transcription: true });
  return (
    <SpeechCapabilityProvider
      client={props.client}
      instances={instances}
      settings={{
        ...baseSettings,
        transcription: {
          ...baseSettings.transcription!,
          modelId: "gpt-live-transcribe" as never,
        },
      }}
    >
      <ComposerDictationContext.Provider value={setDictation}>
        <div className="composer">
          {dictation === undefined ? null : <DictationPill dictation={dictation} />}
          <textarea
            aria-label="Message draft"
            className="composer-input"
            onChange={(event) => setDraft(event.target.value)}
            value={draft}
          />
          <ComposerVoiceButton
            onTranscript={(append) => setDraft((current) => append(current))}
            scope={props.scope}
          />
          <button
            onClick={() => {
              if (dictation !== undefined) {
                dictation.refuseSend();
                return;
              }
              props.onSendAttempt?.();
            }}
            type="button"
          >
            Send
          </button>
        </div>
      </ComposerDictationContext.Provider>
    </SpeechCapabilityProvider>
  );
}

describe("streaming dictation in the composer", () => {
  it("shows provisional text without mutating the draft, blocks Send, ignores stale revisions, and appends stable text once without sending", async () => {
    let emitEvent!: (event: SpeechStreamEvent) => void;
    const finish = vi.fn(async () => ({ text: "Sjekk git status i Octant." }));
    const cancel = vi.fn(async () => undefined);
    const sendAttempt = vi.fn();
    const fake = fakeSpeechClient();
    const client: SpeechClient = {
      ...fake.client,
      startTranscriptionStream: vi.fn(async ({ captureRevision, onEvent }) => {
        emitEvent = onEvent;
        return {
          sessionId: "stream-1",
          route: "cloud" as const,
          captureRevision,
          sendFrame: vi.fn(async () => undefined),
          finish,
          cancel,
        };
      }),
    };

    render(
      <StreamingComposerHarness
        client={client}
        onSendAttempt={sendAttempt}
        scope="thread:code-1"
      />,
    );
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Dictate message" }));
    await waitFor(() => expect(client.startTranscriptionStream).toHaveBeenCalledTimes(1));

    act(() => {
      emitEvent({
        kind: "partial",
        segmentId: "s1",
        revision: 2,
        text: "Sjekk git",
        timestampMs: 100,
      });
      // Out-of-order revision 1 must not replace revision 2.
      emitEvent({
        kind: "partial",
        segmentId: "s1",
        revision: 1,
        text: "stale",
        timestampMs: 80,
      });
    });

    expect(screen.getByText("Sjekk git")).toHaveClass("dictation-pill__provisional");
    // Editable draft stays untouched while provisional words stream.
    expect((screen.getByLabelText("Message draft") as HTMLTextAreaElement).value).toBe(
      "Existing draft.",
    );

    // Pressing Send while dictating is refused cleanly; zero agent turns sent.
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(sendAttempt).not.toHaveBeenCalled();

    // Stop dictating finishes the stream and appends stable text once.
    await user.click(screen.getByRole("button", { name: "Stop dictating" }));
    await waitFor(() =>
      expect((screen.getByLabelText("Message draft") as HTMLTextAreaElement).value).toBe(
        "Existing draft. Sjekk git status i Octant.",
      ),
    );
    expect(finish).toHaveBeenCalledTimes(1);
    expect(sendAttempt).not.toHaveBeenCalled();
  });

  it("offers Keep words on interruption in the same draft and discards late events on scope change", async () => {
    let emitEvent!: (event: SpeechStreamEvent) => void;
    const cancel = vi.fn(async () => undefined);
    const fake = fakeSpeechClient();
    const client: SpeechClient = {
      ...fake.client,
      startTranscriptionStream: vi.fn(async ({ captureRevision, onEvent }) => {
        emitEvent = onEvent;
        return {
          sessionId: "stream-2",
          route: "cloud" as const,
          captureRevision,
          sendFrame: vi.fn(async () => undefined),
          finish: vi.fn(async () => ({ text: "" })),
          cancel,
        };
      }),
    };

    const view = render(<StreamingComposerHarness client={client} scope="thread:work-1" />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Dictate message" }));
    await waitFor(() => expect(client.startTranscriptionStream).toHaveBeenCalledTimes(1));

    act(() => {
      emitEvent({
        kind: "final",
        segmentId: "s1",
        revision: 1,
        text: "Confirmed sentence.",
        timestampMs: 200,
      });
      emitEvent({
        kind: "interrupted",
        reason: "Network dropped.",
        confirmedText: "Confirmed sentence.",
      });
    });

    await user.click(await screen.findByRole("button", { name: "Keep words" }));
    expect((screen.getByLabelText("Message draft") as HTMLTextAreaElement).value).toBe(
      "Existing draft. Confirmed sentence.",
    );

    // Changing scope cancels any active stream cleanly.
    await user.click(screen.getByRole("button", { name: "Dictate message" }));
    await waitFor(() => expect(client.startTranscriptionStream).toHaveBeenCalledTimes(2));
    view.rerender(<StreamingComposerHarness client={client} scope="thread:work-2" />);
    await waitFor(() => expect(cancel).toHaveBeenCalled());
  });

  it("opens zero streaming sessions when microphone access is denied", async () => {
    const getUserMedia = vi.fn(async () => {
      throw new DOMException("Permission denied", "NotAllowedError");
    });
    vi.stubGlobal("navigator", {
      ...navigator,
      mediaDevices: {
        getUserMedia,
        enumerateDevices: vi.fn(async () => []),
      },
    });
    const fake = fakeSpeechClient();
    const startTranscriptionStream = vi.fn();
    const client: SpeechClient = {
      ...fake.client,
      startTranscriptionStream,
    };
    render(<StreamingComposerHarness client={client} scope="thread:denied-1" />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Dictate message" }));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
    // Allow microtasks to drain after permission denial.
    await act(async () => {
      await Promise.resolve();
    });
    expect(startTranscriptionStream).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Dictate message" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("buffers opening PCM frames before stream startup finishes and never silently re-uploads audio when an active stream fails on finish", async () => {
    let resolveStart!: () => void;
    const startGate = new Promise<void>((resolve) => {
      resolveStart = resolve;
    });
    let emitEvent!: (event: SpeechStreamEvent) => void;
    const sentFrames: Array<Uint8Array> = [];
    const fake = fakeSpeechClient();
    const transcribe = vi.fn(async () => ({ text: "Should not auto-resend." }));
    const client: SpeechClient = {
      ...fake.client,
      transcribe,
      startTranscriptionStream: vi.fn(async ({ captureRevision, onEvent }) => {
        emitEvent = onEvent;
        await startGate;
        return {
          sessionId: "stream-fallback",
          route: "cloud" as const,
          captureRevision,
          sendFrame: vi.fn(async (pcm: Uint8Array) => {
            sentFrames.push(Uint8Array.from(pcm));
          }),
          finish: vi.fn(async () => {
            throw new Error("Stream disconnected on finish.");
          }),
          cancel: vi.fn(async () => undefined),
        };
      }),
    };

    render(<StreamingComposerHarness client={client} scope="thread:buf-1" />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Dictate message" }));

    // Emit opening audio BEFORE startTranscriptionStream resolves.
    await waitFor(() => expect(audioCallback).toBeDefined());
    act(() => {
      audioCallback?.({
        inputBuffer: { getChannelData: () => new Float32Array([0.5, -0.5, 0.25, -0.25]) },
      });
    });

    resolveStart();
    await waitFor(() => expect(sentFrames.length).toBe(1));
    expect(sentFrames[0]!.byteLength).toBe(8);

    act(() => {
      emitEvent({
        kind: "final",
        segmentId: "seg-1",
        revision: 1,
        text: "Confirmed opening phrase.",
        timestampMs: 120,
      });
    });

    // Stopping when stream finish fails surfaces confirmed-text recovery and NEVER silently re-uploads.
    await user.click(screen.getByRole("button", { name: "Stop dictating" }));
    await user.click(await screen.findByRole("button", { name: "Keep words" }));
    expect((screen.getByLabelText("Message draft") as HTMLTextAreaElement).value).toBe(
      "Existing draft. Confirmed opening phrase.",
    );
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("aborts stream setup to bounded clip mode when the early pre-connect PCM buffer overflows", async () => {
    let resolveStart!: () => void;
    const startGate = new Promise<void>((resolve) => {
      resolveStart = resolve;
    });
    const cancel = vi.fn(async () => undefined);
    const fake = fakeSpeechClient();
    const transcribe = vi.fn(async () => ({ text: "Full bounded clip." }));
    const client: SpeechClient = {
      ...fake.client,
      transcribe,
      startTranscriptionStream: vi.fn(async ({ captureRevision }) => {
        await startGate;
        return {
          sessionId: "stream-overflow",
          route: "cloud" as const,
          captureRevision,
          sendFrame: vi.fn(async () => undefined),
          finish: vi.fn(async () => ({ text: "Truncated stream" })),
          cancel,
        };
      }),
    };

    render(<StreamingComposerHarness client={client} scope="thread:overflow-1" />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Dictate message" }));
    await waitFor(() => expect(audioCallback).toBeDefined());

    // Push > 256 KB of PCM before the stream connects so opening words cannot be dropped.
    act(() => {
      const bigChunk = new Float32Array(70_000).fill(0.25);
      audioCallback?.({ inputBuffer: { getChannelData: () => bigChunk } });
      audioCallback?.({ inputBuffer: { getChannelData: () => bigChunk } });
    });

    resolveStart();
    await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole("button", { name: "Stop dictating" }));
    await waitFor(() =>
      expect((screen.getByLabelText("Message draft") as HTMLTextAreaElement).value).toBe(
        "Existing draft. Full bounded clip.",
      ),
    );
    expect(transcribe).toHaveBeenCalledTimes(1);
  });
});
