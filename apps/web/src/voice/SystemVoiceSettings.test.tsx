import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeReadAloudPreferences } from "./readAloudPreferences";
import { SpeechCapabilityProvider } from "./SpeechCapabilityContext";
import { SystemVoiceSettings } from "./SystemVoiceSettings";

class FakeUtterance {
  readonly listeners = new Map<string, Array<() => void>>();
  rate = 1;
  lang = "";
  voice: SpeechSynthesisVoice | null = null;
  constructor(readonly text: string) {}
  addEventListener(name: string, listener: () => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("SystemVoiceSettings", () => {
  it("populates after an initial empty voice list without losing a saved voice and never auto-plays samples", async () => {
    const nora = {
      voiceURI: "com.apple.voice.nb-NO.Nora",
      name: "Nora",
      lang: "nb-NO",
      localService: true,
      default: false,
    } as SpeechSynthesisVoice;
    const cloudVoice = {
      voiceURI: "network-en-us",
      name: "Cloud English",
      lang: "en-US",
      localService: false,
      default: false,
    } as SpeechSynthesisVoice;

    let voices: Array<SpeechSynthesisVoice> = [];
    const listeners = new Set<() => void>();
    const spoken: Array<FakeUtterance> = [];
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    vi.stubGlobal("speechSynthesis", {
      getVoices: () => voices,
      speak: vi.fn((u: FakeUtterance) => spoken.push(u)),
      cancel: vi.fn(),
      addEventListener: (_type: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_type: string, fn: () => void) => listeners.delete(fn),
    });

    writeReadAloudPreferences({
      speed: 1.25,
      systemVoice: {
        voiceURI: nora.voiceURI,
        name: nora.name,
        lang: nora.lang,
        localService: true,
      },
    });

    render(
      <SpeechCapabilityProvider client={undefined} instances={[]} settings={{}}>
        <SystemVoiceSettings preferredLanguage="no" usingSystemVoice />
      </SpeechCapabilityProvider>,
    );

    expect(screen.getByRole("status").textContent).toMatch(/Checking voices on this computer/);
    expect(spoken).toHaveLength(0);

    // Voices load asynchronously; saved choice resolves cleanly.
    act(() => {
      voices = [cloudVoice, nora];
      for (const listener of listeners) listener();
    });
    expect(screen.getByRole("status").textContent).toContain("Uses Nora");
    expect(screen.getByRole("status").textContent).toContain("on this computer; no text leaves it");
    expect(spoken).toHaveLength(0);

    // Open the menu and verify local vs network labels stay honest.
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox", { name: "This computer's voice" }));
    const options = await screen.findAllByRole("option");
    const noraOption = options.find((el) => el.textContent?.includes("Nora"));
    const cloudOption = options.find((el) => el.textContent?.includes("Cloud English"));
    expect(noraOption?.textContent).toContain("On this computer");
    expect(cloudOption?.textContent).toContain("System network voice");
    expect(cloudOption?.textContent).not.toContain("On this computer");

    // Close menu by selecting Nora again, then press Sample explicitly.
    await user.click(noraOption!);
    expect(spoken).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Sample" }));
    await waitFor(() => expect(spoken).toHaveLength(1));
    expect(spoken[0]?.text).toContain("prøve på stemmen");
    expect(spoken[0]?.voice).toBe(nora);
    expect(spoken[0]?.rate).toBe(1.25);
  });

  it("discloses a missing saved voice offline and persists speed and spoken style", async () => {
    const fallbackLocal = {
      voiceURI: "com.apple.voice.en-US.Samantha",
      name: "Samantha",
      lang: "en-US",
      localService: true,
      default: true,
    } as SpeechSynthesisVoice;
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    vi.stubGlobal("speechSynthesis", {
      getVoices: () => [fallbackLocal],
      speak: vi.fn(),
      cancel: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    writeReadAloudPreferences({
      systemVoice: {
        voiceURI: "removed-voice-uri",
        name: "Removed Voice",
        lang: "nb-NO",
        localService: true,
      },
    });

    const view = render(
      <SpeechCapabilityProvider client={undefined} instances={[]} settings={{}}>
        <SystemVoiceSettings preferredLanguage="en-US" usingSystemVoice />
      </SpeechCapabilityProvider>,
    );

    expect(screen.getByRole("status").textContent).toContain("Removed Voice");
    expect(screen.getByRole("status").textContent).toContain("Samantha");

    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox", { name: "Reading speed" }));
    await user.click(await screen.findByRole("option", { name: "1.75×" }));
    await user.click(screen.getByRole("combobox", { name: "Read aloud style" }));
    await user.click(await screen.findByRole("option", { name: /Short version/ }));

    view.unmount();
    render(
      <SpeechCapabilityProvider client={undefined} instances={[]} settings={{}}>
        <SystemVoiceSettings preferredLanguage="en-US" usingSystemVoice />
      </SpeechCapabilityProvider>,
    );
    expect(screen.getByRole("combobox", { name: "Reading speed" }).textContent).toContain("1.75×");
    expect(screen.getByRole("combobox", { name: "Read aloud style" }).textContent).toContain(
      "Short version",
    );
  });
});
