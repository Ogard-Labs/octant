import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpeechCapabilityProvider } from "./SpeechCapabilityContext";
import { fakeSpeechClient, speechTestInstances, speechTestSettings } from "./speechTestSupport";
import { useReadAloud } from "./useReadAloud";

/** An audio element that plays until the test says it ended. */
class FakeAudio {
  static instances: Array<FakeAudio> = [];
  readonly listeners = new Map<string, Array<() => void>>();
  paused = false;

  constructor(readonly src: string) {
    FakeAudio.instances.push(this);
  }

  addEventListener(name: string, listener: () => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }

  async play() {}

  pause() {
    this.paused = true;
  }

  end() {
    for (const listener of this.listeners.get("ended") ?? []) listener();
  }
}

beforeEach(() => {
  FakeAudio.instances = [];
  vi.stubGlobal("Audio", FakeAudio);
  URL.createObjectURL = vi.fn(() => "blob:reply");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Reader(props: { readonly text: string }) {
  const readAloud = useReadAloud();
  return (
    <>
      <button onClick={() => void readAloud.speak(props.text)}>read</button>
      <button onClick={readAloud.stop}>stop</button>
      <output>{readAloud.speaking ? "speaking" : "quiet"}</output>
      <output data-testid="error">{readAloud.error ?? ""}</output>
    </>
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

describe("reading a reply aloud on the computer", () => {
  it("reads a reply longer than one request allows in pieces, in order", async () => {
    const sentence = "This sentence is read in order. ";
    const text = sentence.repeat(Math.ceil(9_000 / sentence.length)).trim();
    const fake = show(text);
    const user = userEvent.setup();
    await user.click(screen.getByText("read"));

    await waitFor(() => expect(FakeAudio.instances).toHaveLength(1));
    const asked = () =>
      fake.synthesize.mock.calls.map((call) => (call as unknown as [{ text: string }])[0].text);
    expect(asked().length).toBeGreaterThanOrEqual(2);
    for (const piece of asked()) expect(piece.length).toBeLessThanOrEqual(4_096);

    // The next piece plays only once the first has ended.
    expect(FakeAudio.instances).toHaveLength(1);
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
  });

  it("stops the chain when the person stops it", async () => {
    const text = `${"A long paragraph. ".repeat(500)}`.trim();
    show(text);
    const user = userEvent.setup();
    await user.click(screen.getByText("read"));
    await waitFor(() => expect(FakeAudio.instances).toHaveLength(1));
    await user.click(screen.getByText("stop"));
    expect(FakeAudio.instances[0]?.paused).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(FakeAudio.instances).toHaveLength(1);
    expect(screen.getByText("quiet")).toBeTruthy();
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
      expect(screen.getByTestId("error").textContent).toMatch(/January 6, 2027/);
    } finally {
      vi.useRealTimers();
    }
  });
});
