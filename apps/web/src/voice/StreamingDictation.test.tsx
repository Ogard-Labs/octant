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

beforeEach(() => {
  vi.stubGlobal("MediaRecorder", FakeRecorder);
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
});
