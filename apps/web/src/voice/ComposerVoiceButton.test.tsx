import { SpeechClientFailure } from "@octant/client-runtime/speech-client";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { ComposerVoiceButton } from "./ComposerVoiceButton";
import { ComposerInput } from "../composer/ComposerInput";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { ThreadComposer } from "../composer/ThreadComposer";
import { SpeechCapabilityProvider } from "./SpeechCapabilityContext";
import {
  fakeSpeechClient,
  FakeMediaRecorder,
  installFakeMicrophone,
  speechTestInstances,
  speechTestSettings,
  uninstallFakeMicrophone,
} from "./speechTestSupport";

afterEach(() => {
  uninstallFakeMicrophone();
});

const WAITING: ComposerNoticeItem = {
  key: "attachment",
  tone: "warning",
  title: "Couldn't attach forecast.mov",
  text: "It is larger than 2 GB.",
};

interface ComposerProps {
  readonly client?: ReturnType<typeof fakeSpeechClient>["client"] | undefined;
  readonly configured?: boolean;
  readonly notices?: ReadonlyArray<ComposerNoticeItem>;
  readonly draft?: string;
  readonly scope?: string;
  readonly start?: boolean;
  /** A turn runs, so Send queues and Stop stands beside it. */
  readonly running?: boolean;
  readonly onSend?: (text: string) => void;
  readonly onLeave?: () => void;
}

/** A thread's own composer, with a prompt that keeps what is dictated into it. */
function Composer(props: ComposerProps) {
  const [draft, setDraft] = useState(props.draft ?? "");
  const onSend = () => {
    props.onSend?.(draft);
    setDraft("");
  };
  return (
    <SpeechCapabilityProvider
      client={props.client}
      instances={speechTestInstances()}
      settings={props.configured === false ? {} : speechTestSettings()}
    >
      <ThreadComposer
        input={
          <ComposerInput
            aria-label="Message"
            className="composer-input"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") props.onLeave?.();
              if (event.key !== "Enter") return;
              event.preventDefault();
              onSend();
            }}
            value={draft}
          />
        }
        notices={props.notices ?? []}
        {...(props.start === true ? { startContext: <span>Project</span> } : {})}
        row={{
          dictate: (
            <ComposerVoiceButton onTranscript={setDraft} scope={props.scope ?? "thread-a"} />
          ),
          actions:
            props.running === true
              ? {
                  kind: "send-or-stop",
                  sending: true,
                  send: { ariaLabel: "Send", empty: draft === "", disabled: draft === "", onSend },
                  stop: { ariaLabel: "Stop turn", onStop: vi.fn() },
                }
              : { kind: "send", send: { ariaLabel: "Send", disabled: draft === "", onSend } },
        }}
      />
    </SpeechCapabilityProvider>
  );
}

const prompt = () =>
  screen.getByRole("textbox", { name: "Message" }) as HTMLElement & {
    readonly value: string;
    readonly selectionStart: number;
  };
const pill = () => screen.queryByRole("group", { name: "Dictation" });

/** Presses the microphone and waits until it records and its pill has loaded. */
async function dictate(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Dictate message" }));
  await screen.findByRole("button", { name: "Stop dictating" });
  await screen.findByRole("group", { name: "Dictation" });
}

/** A client whose answer comes when the test says so. */
function slowSpeechClient() {
  const { client } = fakeSpeechClient();
  let answer: (text: string) => void = () => undefined;
  const transcribe = vi.fn<typeof client.transcribe>(
    () =>
      new Promise((resolve) => {
        answer = (text) => resolve({ text });
      }),
  );
  return { client: { ...client, transcribe }, transcribe, answer: (text: string) => answer(text) };
}

describe("ComposerVoiceButton", () => {
  it("renders nothing until transcription is configured and the browser can record", () => {
    installFakeMicrophone();
    const { client } = fakeSpeechClient();
    const { unmount } = render(<Composer client={client} configured={false} />);
    expect(screen.queryByRole("button", { name: "Dictate message" })).toBeNull();
    unmount();

    uninstallFakeMicrophone();
    render(<Composer client={client} />);
    expect(screen.queryByRole("button", { name: "Dictate message" })).toBeNull();
  });

  it("puts the words after the draft without sending, and leaves the keyboard after them", async () => {
    const user = userEvent.setup();
    const { stopTrack } = installFakeMicrophone();
    const { client, transcribe } = fakeSpeechClient({ transcript: "  buy milk  " });
    const onSend = vi.fn();
    render(<Composer client={client} draft="Please" onSend={onSend} />);

    await dictate(user);
    const stop = screen.getByRole("button", { name: "Stop dictating" });
    // The microphone itself is the stop: a quiet button, never a second filled one.
    expect(stop).toHaveAttribute("aria-pressed", "true");
    expect(stop).toHaveAttribute("data-variant", "ghost");
    expect(FakeMediaRecorder.instances[0]?.state).toBe("recording");
    await user.click(stop);

    await waitFor(() => expect(prompt().value).toBe("Please buy milk"));
    expect(transcribe).toHaveBeenCalledTimes(1);
    const sent = (transcribe.mock.calls[0] as unknown as [{ audio: Blob }])[0];
    expect(sent.audio.size).toBe(5);
    expect(stopTrack).toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Dictate message" })).toBeEnabled();
    expect(screen.getByText("Added 2 words")).toHaveAttribute("role", "status");
    // The next thing is to read them and send, so Enter sends what was heard.
    expect(prompt()).toHaveFocus();
    await waitFor(() => expect(prompt().selectionStart).toBe("Please buy milk".length));
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith("Please buy milk");
  });

  it("holds Send until the words are in the prompt, by the button and by the keyboard", async () => {
    const user = userEvent.setup();
    installFakeMicrophone();
    const { client, answer, transcribe } = slowSpeechClient();
    const onSend = vi.fn();
    render(<Composer client={client} draft="Please" onSend={onSend} />);
    await dictate(user);

    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toHaveAttribute("aria-disabled", "true");
    expect(send).toHaveAccessibleDescription("Stop dictating first");
    await user.click(send);
    expect(within(pill() as HTMLElement).getByText("Stop dictating first")).toBeVisible();
    await user.click(prompt());
    await user.keyboard("{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    expect(prompt().value).toBe("Please");

    await user.click(screen.getByRole("button", { name: "Stop dictating" }));
    await waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
    expect(send).toHaveAttribute("aria-disabled", "true");
    expect(send).toHaveAccessibleDescription("Turning speech into text…");
    await user.click(prompt());
    await user.keyboard("{Enter}");
    expect(onSend).not.toHaveBeenCalled();

    answer("water the plants");
    await waitFor(() => expect(prompt().value).toBe("Please water the plants"));
    expect(send).not.toHaveAttribute("aria-disabled");
    await user.click(send);
    expect(onSend).toHaveBeenCalledExactlyOnceWith("Please water the plants");
  });

  it("takes the pill's place while it lasts, and the message that waits comes back after", async () => {
    const user = userEvent.setup();
    installFakeMicrophone();
    const { client } = fakeSpeechClient();
    const { container } = render(<Composer client={client} notices={[WAITING]} />);
    const slot = container.querySelector(".composer-notices");
    expect(screen.getByText("It is larger than 2 GB.", { exact: false })).toBeVisible();

    await dictate(user);
    expect(slot).toContainElement(pill());
    expect(screen.getByText("It is larger than 2 GB.", { exact: false })).not.toBeVisible();

    await user.click(screen.getByRole("button", { name: "Cancel dictating" }));
    expect(pill()).toBeNull();
    expect(screen.getByText("It is larger than 2 GB.", { exact: false })).toBeVisible();
    // The cross left with the pill, so the keyboard goes back to the prompt.
    expect(prompt()).toHaveFocus();
  });

  it("stands above a thread's box and under a start screen's, so the box never moves", async () => {
    const user = userEvent.setup();
    installFakeMicrophone();
    const { client } = fakeSpeechClient();
    const place = () =>
      (document.querySelector(".thread-composer__surface") as Element).compareDocumentPosition(
        pill() as Node,
      );
    const { unmount } = render(<Composer client={client} />);
    await dictate(user);
    expect(place()).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    unmount();

    render(<Composer client={client} start />);
    await dictate(user);
    expect(place()).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("drops what was said on Escape, before the page takes it as leaving", async () => {
    const user = userEvent.setup();
    const { stopTrack } = installFakeMicrophone();
    const { client, transcribe } = fakeSpeechClient();
    const onLeave = vi.fn();
    render(<Composer client={client} draft="Please" onLeave={onLeave} />);
    await dictate(user);
    await user.click(prompt());

    await user.keyboard("{Escape}");
    expect(pill()).toBeNull();
    expect(stopTrack).toHaveBeenCalled();
    expect(onLeave).not.toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
    expect(prompt().value).toBe("Please");
    expect(screen.getByText("Dictation cancelled")).toHaveAttribute("role", "status");
    // With nothing being dictated the key is the page's again.
    await user.keyboard("{Escape}");
    expect(onLeave).toHaveBeenCalledOnce();
  });

  it("leaves Escape to Settings while the composer is behind it", async () => {
    const user = userEvent.setup();
    installFakeMicrophone();
    const { client } = fakeSpeechClient();
    const leaveSettings = vi.fn();
    const window = (covered: boolean) => (
      <>
        <div hidden={covered}>
          <Composer client={client} />
        </div>
        <button onKeyDown={(event) => event.key === "Escape" && leaveSettings()} type="button">
          A setting
        </button>
      </>
    );
    const { rerender } = render(window(false));
    await dictate(user);
    rerender(window(true));
    screen.getByRole("button", { name: "A setting" }).focus();
    await user.keyboard("{Escape}");
    expect(leaveSettings).toHaveBeenCalledOnce();
    rerender(window(false));
    expect(pill()).toBeVisible();
  });

  it("stops with its thread: nothing said for one lands in the next one's draft", async () => {
    const user = userEvent.setup();
    const { stopTrack } = installFakeMicrophone();
    const { client, answer, transcribe } = slowSpeechClient();
    const { rerender } = render(<Composer client={client} scope="thread-a" />);
    await dictate(user);
    rerender(<Composer client={client} scope="thread-b" />);
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(pill()).toBeNull();

    await dictate(user);
    await user.click(screen.getByRole("button", { name: "Stop dictating" }));
    await waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
    rerender(<Composer client={client} scope="thread-c" />);
    expect(pill()).toBeNull();
    answer("for thread b");
    await Promise.resolve();
    expect(prompt().value).toBe("");
  });

  it("records while a turn runs, beside the turn's own Stop", async () => {
    const user = userEvent.setup();
    installFakeMicrophone();
    const { client } = fakeSpeechClient({ transcript: "then the tests" });
    render(<Composer client={client} running />);
    await dictate(user);
    expect(screen.getByRole("button", { name: "Stop turn" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Stop dictating" }));
    await waitFor(() => expect(prompt().value).toBe("then the tests"));
  });

  it("names a denied microphone and a refused clip in the composer's pill, not beside the control", async () => {
    const user = userEvent.setup();
    installFakeMicrophone({ deny: true });
    const failure = "The provider rate limit was reached.";
    const { client } = fakeSpeechClient({
      transcribeFailure: new SpeechClientFailure({
        message: failure,
        status: 429,
        category: "rate-limited",
      }),
    });
    const { container } = render(<Composer client={client} />);
    await user.click(screen.getByRole("button", { name: "Dictate message" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Microphone access was not allowed.",
    );
    expect(pill()).toBeNull();

    installFakeMicrophone();
    await dictate(user);
    // Dictating again clears it.
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Stop dictating" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(failure);
    expect(alert.closest(".composer-notices")).not.toBeNull();
    expect(container.querySelector(".thread-composer__surface")).not.toContainElement(alert);
    expect(prompt().value).toBe("");
  });
});

describe("the Dictate shortcut", () => {
  const dictateChord = { key: "D", metaKey: true, shiftKey: true };

  function renderComposer(options: { readonly configured?: boolean } = {}) {
    const { client, transcribe } = fakeSpeechClient({ transcript: "from the keyboard" });
    const onTranscript = vi.fn();
    render(
      <SpeechCapabilityProvider
        client={client}
        instances={speechTestInstances()}
        settings={options.configured === false ? {} : speechTestSettings()}
      >
        <div>
          <textarea aria-label="Message" />
          <ComposerVoiceButton
            onTranscript={(append) => onTranscript(append(""))}
            scope="shortcut"
          />
        </div>
        <div>
          <textarea aria-label="Other message" />
        </div>
      </SpeechCapabilityProvider>,
    );
    return { onTranscript, transcribe };
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("a tap on the dictation shortcut starts and a second tap stops", async () => {
    const { getUserMedia } = installFakeMicrophone();
    const { onTranscript } = renderComposer();
    screen.getByRole("textbox", { name: "Message" }).focus();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);

    fireEvent.keyDown(window, dictateChord);
    now.mockReturnValue(1_050);
    fireEvent.keyUp(window, dictateChord);
    await screen.findByRole("button", { name: "Stop dictating" });
    expect(getUserMedia).toHaveBeenCalledOnce();

    now.mockReturnValue(5_000);
    fireEvent.keyDown(window, dictateChord);
    fireEvent.keyUp(window, dictateChord);
    await waitFor(() => expect(onTranscript).toHaveBeenCalledWith("from the keyboard"));
  });

  it("holding the shortcut records until it is released", async () => {
    installFakeMicrophone();
    const { onTranscript } = renderComposer();
    screen.getByRole("textbox", { name: "Message" }).focus();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);

    fireEvent.keyDown(window, dictateChord);
    await screen.findByRole("button", { name: "Stop dictating" });
    expect(onTranscript).not.toHaveBeenCalled();

    // Letting go of Command ends the hold, as macOS may never report the letter's release.
    now.mockReturnValue(2_500);
    fireEvent.keyUp(window, { key: "Meta", shiftKey: true });
    await waitFor(() => expect(onTranscript).toHaveBeenCalledWith("from the keyboard"));
  });

  it("a hold let go while the microphone is still starting stops once it starts", async () => {
    installFakeMicrophone();
    let grant: () => void = () => undefined;
    const granted = new Promise<void>((resolve) => {
      grant = resolve;
    });
    const stream = { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => {
          await granted;
          return stream;
        }),
      },
    });
    const { onTranscript } = renderComposer();
    screen.getByRole("textbox", { name: "Message" }).focus();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);

    fireEvent.keyDown(window, dictateChord);
    await screen.findByRole("button", { name: "Starting microphone…" });
    now.mockReturnValue(2_000);
    fireEvent.keyUp(window, dictateChord);

    grant();
    await waitFor(() => expect(onTranscript).toHaveBeenCalledWith("from the keyboard"));
    expect(screen.queryByRole("button", { name: "Stop dictating" })).toBeNull();
  });

  it("the shortcut does nothing while transcription is not ready", () => {
    const { getUserMedia } = installFakeMicrophone();
    renderComposer({ configured: false });
    screen.getByRole("textbox", { name: "Message" }).focus();

    fireEvent.keyDown(window, dictateChord);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("leaves a composer without focus alone", () => {
    const { getUserMedia } = installFakeMicrophone();
    renderComposer();
    screen.getByRole("textbox", { name: "Other message" }).focus();

    fireEvent.keyDown(window, dictateChord);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("does not start from the composer's own buttons, only its text field", () => {
    const { getUserMedia } = installFakeMicrophone();
    renderComposer();
    screen.getByRole("button", { name: "Dictate message" }).focus();

    fireEvent.keyDown(window, dictateChord);
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});
