import { StrictMode } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposerVoiceButton } from "./ComposerVoiceButton";
import { ReadAloudBar } from "./ReadAloudBar";
import { writeReadAloudPreferences } from "./readAloudPreferences";
import { SpeechCapabilityProvider } from "./SpeechCapabilityContext";
import {
  fakeSpeechClient,
  SPEECH_TEST_INSTANCE_ID,
  speechTestInstances,
  speechTestSettings,
} from "./speechTestSupport";
import { useReadAloud } from "./useReadAloud";

/** An audio element that plays until the test says it ended. */
class FakeAudio {
  static instances: Array<FakeAudio> = [];
  readonly listeners = new Map<string, Array<() => void>>();
  paused = false;
  playbackRate = 1;
  playCalls = 0;

  constructor(readonly src: string) {
    FakeAudio.instances.push(this);
  }

  addEventListener(name: string, listener: () => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }

  async play() {
    this.paused = false;
    this.playCalls += 1;
  }

  pause() {
    this.paused = true;
  }

  end() {
    for (const listener of this.listeners.get("ended") ?? []) listener();
  }
}

class FakeUtterance {
  readonly listeners = new Map<string, Array<() => void>>();
  rate = 1;
  lang = "";
  voice: SpeechSynthesisVoice | null = null;
  constructor(readonly text: string) {}
  addEventListener(name: string, listener: () => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }
  finish() {
    for (const listener of this.listeners.get("end") ?? []) listener();
  }
}

class FakeBroadcastChannel {
  static instances: Array<FakeBroadcastChannel> = [];
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  constructor(readonly name: string) {
    FakeBroadcastChannel.instances.push(this);
  }
  postMessage(data: unknown) {
    for (const peer of FakeBroadcastChannel.instances) {
      if (peer !== this && peer.name === this.name) {
        peer.onmessage?.({ data } as MessageEvent<unknown>);
      }
    }
  }
  close() {
    FakeBroadcastChannel.instances = FakeBroadcastChannel.instances.filter((item) => item !== this);
  }
}

let createdUrls: Array<string> = [];
let revokedUrls: Array<string> = [];

beforeEach(() => {
  localStorage.clear();
  FakeAudio.instances = [];
  FakeBroadcastChannel.instances = [];
  createdUrls = [];
  revokedUrls = [];
  let urlCounter = 0;
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);
  URL.createObjectURL = vi.fn(() => {
    const url = `blob:reply-${String(++urlCounter)}`;
    createdUrls.push(url);
    return url;
  });
  URL.revokeObjectURL = vi.fn((url: string) => {
    revokedUrls.push(url);
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function Reader(props: {
  readonly id?: string;
  readonly label?: string;
  readonly text: string;
  readonly onReturn?: () => void;
}) {
  const readAloud = useReadAloud({
    sourceId: props.id,
    originLabel: props.label,
    onReturn: props.onReturn,
  });
  return (
    <div data-testid={props.id ?? "reader"}>
      <button onClick={() => void readAloud.speak(props.text)}>read</button>
      <button
        data-expressive-voice={readAloud.expressiveVoice}
        onClick={() => void readAloud.speakExpressive(props.text)}
      >
        expressive
      </button>
      <button onClick={readAloud.pause}>pause</button>
      <button onClick={readAloud.resume}>resume</button>
      <button onClick={readAloud.stop}>stop</button>
      <button onClick={() => readAloud.setSpeed(1.5)}>speed-1.5</button>
      <button onClick={() => readAloud.setMode(readAloud.mode === "brief" ? "full" : "brief")}>
        toggle-mode
      </button>
      <output data-testid={`${props.id ?? "reader"}-state`}>
        {readAloud.paused
          ? "paused"
          : readAloud.loading
            ? "loading"
            : readAloud.speaking
              ? "speaking"
              : "quiet"}
      </output>
      <output data-testid="error">{readAloud.error ?? ""}</output>
      <output data-testid={`${props.id ?? "reader"}-notice`}>{readAloud.notice ?? ""}</output>
    </div>
  );
}

function show(text: string) {
  const fake = fakeSpeechClient();
  render(
    <SpeechCapabilityProvider
      client={{ ...fake.client, status: async () => ({}) as never }}
      instances={speechTestInstances()}
      settings={speechTestSettings({ synthesis: true })}
    >
      <Reader text={text} />
    </SpeechCapabilityProvider>,
  );
  return fake;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("reading a reply aloud on the computer", () => {
  it("reads a reply longer than one request allows in pieces, in order, with bounded prefetch", async () => {
    const sentence = "This sentence is read in order. ";
    const text = sentence.repeat(Math.ceil(9_000 / sentence.length)).trim();
    const fake = show(text);
    const user = userEvent.setup();
    await user.click(screen.getByText("read"));

    await waitFor(() => expect(FakeAudio.instances).toHaveLength(1));
    const asked = () =>
      fake.synthesize.mock.calls.map((call) => (call as unknown as [{ text: string }])[0].text);
    // Piece 0 plays while at most one piece ahead (piece 1) is prefetched.
    expect(asked()).toHaveLength(2);
    for (const piece of asked()) expect(piece.length).toBeLessThanOrEqual(4_096);

    act(() => FakeAudio.instances[0]?.end());
    await waitFor(() => expect(FakeAudio.instances).toHaveLength(2));
    expect(screen.getByText("speaking")).toBeTruthy();
    while (FakeAudio.instances.length < asked().length) {
      const last = FakeAudio.instances.at(-1);
      act(() => last?.end());
      await waitFor(() => expect(FakeAudio.instances.length).toBeGreaterThan(1));
    }
    act(() => FakeAudio.instances.at(-1)?.end());
    await waitFor(() => expect(screen.getByText("quiet")).toBeTruthy());
    expect(asked().join(" ")).toBe(text);
    expect(screen.getByTestId("error").textContent).toBe("");
    expect(revokedUrls).toEqual(createdUrls);
  });

  it("stops immediately, aborts in-flight synthesis, revokes every URL and ignores late completion", async () => {
    const first = deferred<{ bytes: Blob; mediaType: string }>();
    const signals: Array<AbortSignal | undefined> = [];
    const synthesize = vi.fn((input: { text: string; signal?: AbortSignal }) => {
      signals.push(input.signal);
      return first.promise;
    });
    const fake = fakeSpeechClient();
    render(
      <SpeechCapabilityProvider
        client={{ ...fake.client, synthesize, status: async () => ({}) as never }}
        instances={speechTestInstances()}
        settings={speechTestSettings({ synthesis: true })}
      >
        <Reader text="Deferred reply text." />
      </SpeechCapabilityProvider>,
    );

    const user = userEvent.setup();
    await user.click(screen.getByText("read"));
    await waitFor(() => expect(synthesize).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("reader-state").textContent).toBe("loading");
    expect(signals[0]?.aborted).toBe(false);

    await user.click(screen.getByText("stop"));
    expect(signals[0]?.aborted).toBe(true);
    expect(screen.getByTestId("reader-state").textContent).toBe("quiet");

    // Late resolution after Stop must neither play nor create unrevoked URLs.
    await act(async () => {
      first.resolve({ bytes: new Blob(["late"]), mediaType: "audio/mpeg" });
      await Promise.resolve();
    });
    expect(FakeAudio.instances).toHaveLength(0);
    expect(revokedUrls).toEqual(createdUrls);
    expect(screen.getByTestId("error").textContent).toBe("");
  });

  it("keeps one foreground owner across two consumers and across windows", async () => {
    const fake = fakeSpeechClient();
    render(
      <SpeechCapabilityProvider
        client={{ ...fake.client, status: async () => ({}) as never }}
        instances={speechTestInstances()}
        settings={speechTestSettings({ synthesis: true })}
      >
        <Reader id="first" label="Thread one" text="First reply." />
        <Reader id="second" label="Thread two" text="Second reply." />
        <ReadAloudBar />
      </SpeechCapabilityProvider>,
    );
    const user = userEvent.setup();

    await user.click(within(screen.getByTestId("first")).getByText("read"));
    await waitFor(() => expect(FakeAudio.instances).toHaveLength(1));
    expect(screen.getByTestId("first-state").textContent).toBe("speaking");
    expect(screen.getByTestId("second-state").textContent).toBe("quiet");
    expect(screen.getByRole("region", { name: "Read aloud playback" })).toHaveTextContent(
      "Thread one",
    );

    // Starting the second consumer silences the first immediately.
    await user.click(within(screen.getByTestId("second")).getByText("read"));
    await waitFor(() => expect(FakeAudio.instances).toHaveLength(2));
    expect(FakeAudio.instances[0]?.paused).toBe(true);
    expect(screen.getByTestId("first-state").textContent).toBe("quiet");
    expect(screen.getByTestId("second-state").textContent).toBe("speaking");
    expect(screen.getByRole("region", { name: "Read aloud playback" })).toHaveTextContent(
      "Thread two",
    );

    // Another window claiming foreground ownership silences this window too.
    act(() => {
      const otherWindow = new FakeBroadcastChannel("octant-read-aloud");
      otherWindow.postMessage({ type: "claim", windowId: "another-window" });
      otherWindow.close();
    });
    expect(FakeAudio.instances[1]?.paused).toBe(true);
    expect(screen.getByTestId("second-state").textContent).toBe("quiet");
    expect(revokedUrls).toEqual(createdUrls);
  });

  it("silences active read-aloud when dictation begins", async () => {
    const fake = fakeSpeechClient();
    const getUserMedia = vi.fn(
      () =>
        new Promise<MediaStream>(() => {
          // Keep requesting pending; silence must happen synchronously on press.
        }),
    );
    vi.stubGlobal("MediaRecorder", class {});
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });

    render(
      <SpeechCapabilityProvider
        client={{ ...fake.client, status: async () => ({}) as never }}
        instances={speechTestInstances()}
        settings={speechTestSettings({ transcription: true, synthesis: true })}
      >
        <Reader id="reply" text="Reading while user starts dictation." />
        <ComposerVoiceButton onTranscript={vi.fn()} scope="thread-1" />
      </SpeechCapabilityProvider>,
    );

    const user = userEvent.setup();
    await user.click(screen.getByText("read"));
    await waitFor(() => expect(FakeAudio.instances).toHaveLength(1));
    expect(screen.getByTestId("reply-state").textContent).toBe("speaking");

    await user.click(screen.getByRole("button", { name: "Dictate message" }));
    expect(FakeAudio.instances[0]?.paused).toBe(true);
    expect(screen.getByTestId("reply-state").textContent).toBe("quiet");
    expect(revokedUrls).toEqual(createdUrls);
  });

  it("pauses during loading and speaking and resumes buffered provider audio with zero extra synthesis calls", async () => {
    const first = deferred<{ bytes: Blob; mediaType: string }>();
    const synthesize = vi.fn(() => first.promise);
    const fake = fakeSpeechClient();
    render(
      <SpeechCapabilityProvider
        client={{ ...fake.client, synthesize, status: async () => ({}) as never }}
        instances={speechTestInstances()}
        settings={speechTestSettings({ synthesis: true })}
      >
        <Reader id="buffered" text="Single piece reply." />
      </SpeechCapabilityProvider>,
    );

    const user = userEvent.setup();
    await user.click(screen.getByText("read"));
    await waitFor(() => expect(synthesize).toHaveBeenCalledTimes(1));

    // Pause while the first piece is still fetching.
    await user.click(screen.getByText("pause"));
    expect(screen.getByTestId("buffered-state").textContent).toBe("paused");

    // When the bytes arrive while paused, they stay buffered without auto-playing.
    await act(async () => {
      first.resolve({ bytes: new Blob(["audio-bytes"]), mediaType: "audio/mpeg" });
      await Promise.resolve();
    });
    expect(FakeAudio.instances).toHaveLength(0);
    expect(screen.getByTestId("buffered-state").textContent).toBe("paused");

    // Resume plays the buffered bytes without calling synthesize again.
    await user.click(screen.getByText("resume"));
    await waitFor(() => expect(FakeAudio.instances).toHaveLength(1));
    expect(synthesize).toHaveBeenCalledTimes(1);
    expect(FakeAudio.instances[0]?.playCalls).toBe(1);

    // Pause mid-playback, change speed to 1.5x, and resume the same audio element.
    await user.click(screen.getByText("pause"));
    expect(FakeAudio.instances[0]?.paused).toBe(true);
    await user.click(screen.getByText("speed-1.5"));
    await user.click(screen.getByText("resume"));
    expect(FakeAudio.instances).toHaveLength(1);
    expect(FakeAudio.instances[0]?.playbackRate).toBe(1.5);
    expect(FakeAudio.instances[0]?.playCalls).toBe(2);
    expect(synthesize).toHaveBeenCalledTimes(1);
  });

  it("resumes system speech from the current sentence boundary with disclosure and keeps speed", async () => {
    const spoken: Array<FakeUtterance> = [];
    const cancel = vi.fn();
    const localNorwegian = {
      voiceURI: "apple-nora",
      name: "Nora",
      lang: "nb-NO",
      localService: true,
      default: false,
    } as SpeechSynthesisVoice;
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    vi.stubGlobal("speechSynthesis", {
      speak: vi.fn((u: FakeUtterance) => spoken.push(u)),
      cancel,
      getVoices: () => [localNorwegian],
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    const onReturn = vi.fn();
    render(
      <SpeechCapabilityProvider client={undefined} instances={[]} settings={{ language: "no" }}>
        <Reader
          id="sys"
          label="Release check"
          onReturn={onReturn}
          text="Første setning er ferdig. Andre setning kjører nå. Tredje setning kommer etterpå."
        />
        <ReadAloudBar />
      </SpeechCapabilityProvider>,
    );

    const user = userEvent.setup();
    await user.click(screen.getByText("read"));
    expect(spoken).toHaveLength(1);
    expect(spoken[0]?.text).toBe("Første setning er ferdig.");
    expect(spoken[0]?.voice).toBe(localNorwegian);

    // Advance to sentence 2, pause, change speed to 1.5x, then resume.
    act(() => spoken[0]?.finish());
    expect(spoken).toHaveLength(2);
    expect(spoken[1]?.text).toBe("Andre setning kjører nå.");

    await user.click(screen.getByText("pause"));
    expect(cancel).toHaveBeenCalled();
    expect(screen.getByTestId("sys-state").textContent).toBe("paused");

    await user.click(screen.getByText("speed-1.5"));
    await user.click(screen.getByText("resume"));
    expect(spoken).toHaveLength(3);
    expect(spoken[2]?.text).toBe("Andre setning kjører nå.");
    expect(spoken[2]?.rate).toBe(1.5);
    expect(screen.getByTestId("sys-notice").textContent).toBe(
      "Resumed from the start of the current sentence.",
    );

    // Return button in the bar returns to the originating thread.
    await user.click(screen.getByRole("button", { name: "Release check" }));
    expect(onReturn).toHaveBeenCalledOnce();
  });

  it("keeps full reading and short spoken updates distinct across Norwegian, code, secrets and a 10,000-character reply", async () => {
    const fake = fakeSpeechClient();
    const longReply = [
      "Jeg fikset `useReadAloud.ts` på macOS og kjørte alle tester.",
      "",
      "```ts",
      "const apiKey = 'sk-secret-value-1234567890abcdef';",
      "```",
      "",
      "Authorization: Bearer sk-1234567890abcdef1234567890",
      "Enter your password to approve the card.",
      "",
      "Alle sjekker passerte uten feil.",
      "",
      "Extra transcript details for the page view. ".repeat(240),
    ].join("\n");
    expect(longReply.length).toBeGreaterThan(10_000);

    writeReadAloudPreferences({ mode: "brief" });
    render(
      <SpeechCapabilityProvider
        client={{ ...fake.client, status: async () => ({}) as never }}
        instances={speechTestInstances()}
        settings={speechTestSettings({ synthesis: true })}
      >
        <Reader id="modes" label="Long reply" text={longReply} />
        <ReadAloudBar />
      </SpeechCapabilityProvider>,
    );

    const user = userEvent.setup();
    await user.click(screen.getByText("read"));
    await waitFor(() => expect(fake.synthesize).toHaveBeenCalledTimes(1));
    const briefSpoken = (fake.synthesize.mock.calls[0] as unknown as [{ text: string }])[0].text;
    expect(briefSpoken).toContain("Jeg fikset useReadAloud.ts på macOS og kjørte alle tester.");
    expect(briefSpoken).toContain("Alle sjekker passerte uten feil.");
    expect(briefSpoken).not.toContain("sk-secret");
    expect(briefSpoken).not.toContain("Bearer");
    expect(briefSpoken).not.toContain("password");
    expect(briefSpoken.length).toBeLessThanOrEqual(420);

    // Switching to Read full reply from the bar reads the full text cleanly.
    const bar = screen.getByRole("region", { name: "Read aloud playback" });
    const fullToggle = within(bar).getByRole("button", { name: "Read full reply" });
    expect(fullToggle).toHaveAttribute("aria-pressed", "true");
    await user.click(fullToggle);
    await waitFor(() => expect(fake.synthesize.mock.calls.length).toBeGreaterThanOrEqual(2));
    const fullFirstPiece = (fake.synthesize.mock.calls[1] as unknown as [{ text: string }])[0].text;
    expect(fullFirstPiece).toContain("```ts");
    expect(within(bar).getByRole("button", { name: "Short version" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // Verify reduced-motion rules exist on the playback bar stylesheet.
    const css = readFileSync(resolve(import.meta.dirname, "read-aloud-bar.css"), "utf8");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    expect(css).toMatch(/data-octant-reduced-motion="true"/);
  });

  it("never silently switches to system voices when a saved provider voice is retired or unavailable", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(Date.parse("2027-01-06T00:00:00.000Z"));
    try {
      const systemSpeak = vi.fn();
      vi.stubGlobal("speechSynthesis", { speak: systemSpeak, cancel: vi.fn() });
      const fake = fakeSpeechClient();
      const openAiInstance = {
        ...speechTestInstances()[0]!,
        displayName: "OpenAI",
        configuration: {
          ...speechTestInstances()[0]!.configuration,
          baseUrl: "https://api.openai.com/v1",
        },
      };
      render(
        <SpeechCapabilityProvider
          client={{ ...fake.client, status: async () => ({}) as never }}
          instances={[openAiInstance as never]}
          settings={speechTestSettings({ synthesis: true })}
        >
          <Reader text="Should not speak with a retired route." />
        </SpeechCapabilityProvider>,
      );

      const user = userEvent.setup();
      await user.click(screen.getByText("read"));
      expect(fake.synthesize).not.toHaveBeenCalled();
      expect(systemSpeak).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(screen.getByTestId("error").textContent).toMatch(/January 6, 2027/),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays usable after React StrictMode effect replay and broadcasts dictation takeover across idle windows", async () => {
    const systemSpeak = vi.fn();
    const systemCancel = vi.fn();
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    vi.stubGlobal("speechSynthesis", {
      getVoices: () => [
        {
          voiceURI: "local-en",
          name: "Samantha",
          lang: "en-US",
          localService: true,
          default: true,
        },
      ],
      speak: systemSpeak,
      cancel: systemCancel,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const fake = fakeSpeechClient();
    const stopTrack = vi.fn();
    vi.stubGlobal("navigator", {
      ...navigator,
      mediaDevices: {
        getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] })),
        enumerateDevices: vi.fn(async () => []),
      },
    });
    class FakeRecorder {
      state = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.onstop?.();
      }
    }
    vi.stubGlobal("MediaRecorder", FakeRecorder);

    render(
      <StrictMode>
        <SpeechCapabilityProvider client={undefined} instances={[]} settings={{}}>
          <Reader id="window-a" label="Window A" text="Speaking inside StrictMode." />
          <ReadAloudBar />
        </SpeechCapabilityProvider>
        <SpeechCapabilityProvider
          client={fake.client}
          instances={speechTestInstances() as never}
          settings={speechTestSettings({ transcription: true })}
        >
          <ComposerVoiceButton onTranscript={vi.fn()} scope="window-b-composer" />
        </SpeechCapabilityProvider>
      </StrictMode>,
    );

    const user = userEvent.setup();
    const winA = within(screen.getByTestId("window-a"));
    await user.click(winA.getByText("read"));
    await waitFor(() => expect(screen.getByTestId("window-a-state").textContent).toBe("speaking"));
    expect(systemSpeak).toHaveBeenCalledTimes(1);

    // Window B never loaded a playback controller yet; starting dictation must
    // still broadcast a takeover claim that silences Window A immediately.
    await user.click(screen.getByRole("button", { name: "Dictate message" }));
    await waitFor(() => expect(screen.getByTestId("window-a-state").textContent).toBe("quiet"));
    expect(systemCancel).toHaveBeenCalled();
  });

  it("plays opt-in expressive playback with paraphrase label, zero prefetch, Stop cancellation, and zero fallback on failure", async () => {
    const systemSpeak = vi.fn();
    vi.stubGlobal("speechSynthesis", { speak: systemSpeak, cancel: vi.fn() });
    const fake = fakeSpeechClient({
      expressiveStatus: {
        status: "ready",
        providerInstanceId: SPEECH_TEST_INSTANCE_ID as never,
        modelId: "gpt-realtime-2.1-mini" as never,
        voice: "marin" as never,
      },
    });
    const openAiInstance = {
      ...speechTestInstances()[0]!,
      displayName: "OpenAI",
      configuration: {
        ...speechTestInstances()[0]!.configuration,
        baseUrl: "https://api.openai.com/v1",
      },
    };
    const longReply = `${"First paragraph sentence. ".repeat(200)}\n\n${"Second paragraph sentence. ".repeat(200)}`;
    const user = userEvent.setup();
    render(
      <SpeechCapabilityProvider
        client={fake.client}
        instances={[openAiInstance as never]}
        settings={speechTestSettings({ synthesis: true, expressivePlayback: true })}
      >
        <Reader id="expr" label="Release check" text={longReply} />
        <ReadAloudBar />
      </SpeechCapabilityProvider>,
    );

    // Wait for authoritative host status confirmation before triggering expressive playback.
    await waitFor(() =>
      expect(screen.getByText("expressive")).toHaveAttribute("data-expressive-voice", "ready"),
    );
    await user.click(screen.getByText("expressive"));
    await waitFor(() => expect(FakeAudio.instances).toHaveLength(1));
    // Expressive playback must NOT prefetch the next piece while piece 1 plays.
    expect(fake.synthesizeExpressive).toHaveBeenCalledTimes(1);
    expect(fake.synthesize).not.toHaveBeenCalled();
    expect(systemSpeak).not.toHaveBeenCalled();
    const bar = screen.getByRole("region", { name: "Read aloud playback" });
    expect(bar.textContent).toContain("Expressive playback");
    expect(bar.textContent).toContain("may paraphrase");

    // Stop cancels playback immediately without fetching the second piece.
    await user.click(within(bar).getByRole("button", { name: "Stop reading" }));
    expect(FakeAudio.instances[0]?.paused).toBe(true);
    expect(fake.synthesizeExpressive).toHaveBeenCalledTimes(1);

    // Failures never fall back to verbatim synthesis or system speech.
    fake.synthesizeExpressive.mockRejectedValueOnce(new Error("boom"));
    await user.click(screen.getByText("expressive"));
    await waitFor(() => expect(screen.getByTestId("error").textContent).toBeTruthy());
    expect(fake.synthesize).not.toHaveBeenCalled();
    expect(systemSpeak).not.toHaveBeenCalled();
  });
});
