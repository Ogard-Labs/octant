import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlainDictationPill, type ComposerDictation } from "./composerDictation";
import { DICTATION_BARS, DictationPill } from "./DictationPill";
import { VOICE_LEVEL_INTERVAL_MS } from "./voiceLevel";

const NOW = new Date("2026-11-20T12:00:00.000Z").getTime();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/** A microphone the test speaks into: `hear` hands over readings, one after another. */
function microphone() {
  let heard: ((level: number) => void) | undefined;
  const stop = vi.fn(() => {
    heard = undefined;
  });
  return {
    listen: (next: (level: number) => void) => {
      heard = next;
      return stop;
    },
    stop,
    hear: (level: number, forMs = VOICE_LEVEL_INTERVAL_MS) =>
      act(() => {
        for (let at = 0; at < forMs; at += VOICE_LEVEL_INTERVAL_MS) heard?.(level);
      }),
  };
}

function dictation(over: Partial<ComposerDictation> = {}): ComposerDictation {
  return {
    phase: "recording",
    startedAt: NOW,
    listen: () => () => undefined,
    refusedSends: 0,
    refuseSend: vi.fn(),
    cancel: vi.fn(),
    ...over,
  };
}

const pill = () => screen.getByRole("group", { name: "Dictation" });
const bars = () => pill().querySelector("path")?.getAttribute("d") ?? "";
const levelHidden = () => pill().querySelector(".dictation-pill__level")?.hasAttribute("hidden");

describe("DictationPill", () => {
  it("draws the bars from what the microphone hears, the newest at the end", () => {
    const mic = microphone();
    render(<DictationPill dictation={dictation({ listen: mic.listen })} />);
    const quiet = bars();
    mic.hear(1);
    const strokes = bars().split("M").slice(1);
    expect(strokes).toHaveLength(DICTATION_BARS);
    expect(strokes.at(-1)).toMatch(/v14\.00$/);
    expect(strokes.at(-2)).toMatch(/v0\.01$/);
    expect(bars()).not.toBe(quiet);
    // Assistive technology is told that it records, never each reading.
    expect(within(pill()).getByRole("status")).toHaveTextContent(/^Recording$/);
    expect(pill().querySelector(".dictation-pill__level")).toHaveAttribute("aria-hidden", "true");
  });

  it("says when it has heard nothing for three seconds, and takes it back at the first sound", () => {
    const mic = microphone();
    render(<DictationPill dictation={dictation({ listen: mic.listen })} />);
    mic.hear(0, 2_900);
    expect(screen.queryByText("Not hearing anything")).toBeNull();
    mic.hear(0, 200);
    expect(screen.getByText("Not hearing anything")).toBeVisible();
    expect(levelHidden()).toBe(true);
    // The time still runs beside it.
    expect(screen.getByText("0:00")).toBeVisible();

    mic.hear(0.6);
    expect(screen.queryByText("Not hearing anything")).toBeNull();
    expect(levelHidden()).toBe(false);
  });

  it("never claims silence where the level cannot be read", () => {
    render(<DictationPill dictation={dictation({ listen: () => undefined })} />);
    act(() => vi.advanceTimersByTime(10_000));
    expect(screen.queryByText("Not hearing anything")).toBeNull();
    // The word stands where the bars would be.
    expect(pill()).toHaveAttribute("data-level", "unreadable");
    expect(screen.getByText("0:10")).toBeVisible();
  });

  it("counts up, and counts the last fifteen seconds down", () => {
    render(<DictationPill dictation={dictation()} />);
    expect(screen.getByText("0:00")).toBeVisible();
    act(() => vi.advanceTimersByTime(7_000));
    expect(screen.getByText("0:07")).toBeVisible();
    act(() => vi.advanceTimersByTime(97_750));
    expect(screen.getByText("1:44")).toBeVisible();
    act(() => vi.advanceTimersByTime(250));
    expect(screen.getByText("Stops in 0:15")).toBeVisible();
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.getByText("Stops in 0:14")).toBeVisible();
    // Said once, not each second.
    expect(within(pill()).getByRole("status")).toHaveTextContent("Recording stops in 15 seconds");
  });

  it("says why a send was refused, then shows the bars again", () => {
    const { rerender } = render(<DictationPill dictation={dictation()} />);
    expect(screen.queryByText("Stop dictating first")).toBeNull();
    rerender(<DictationPill dictation={dictation({ refusedSends: 1 })} />);
    expect(screen.getByText("Stop dictating first")).toBeVisible();
    act(() => vi.advanceTimersByTime(3_000));
    expect(screen.queryByText("Stop dictating first")).toBeNull();
    expect(levelHidden()).toBe(false);
  });

  it("shows no time and no live dot while the words are being written, and can still be cancelled", () => {
    const cancel = vi.fn();
    const mic = microphone();
    const { rerender } = render(<DictationPill dictation={dictation({ listen: mic.listen })} />);
    expect(pill().querySelector(".octant-status-dot")).not.toBeNull();
    rerender(
      <DictationPill
        dictation={dictation({
          phase: "transcribing",
          startedAt: undefined,
          listen: undefined,
          cancel,
        })}
      />,
    );
    expect(mic.stop).toHaveBeenCalledOnce();
    expect(screen.getByText("Turning speech into text…")).toBeVisible();
    expect(pill().querySelector(".octant-status-dot")).toBeNull();
    expect(screen.queryByText("0:00")).toBeNull();
    screen.getByRole("button", { name: "Cancel dictating" }).click();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("moves nothing but its bars, and hides those under either reduced-motion setting", () => {
    const css = readFileSync(resolve("src/voice/dictation-pill.css"), "utf8");
    expect(css).not.toMatch(/animation|transition|@keyframes/);
    const still = /\.dictation-pill__level > svg \{\s*display: none;/;
    expect(css.split("@media (prefers-reduced-motion: reduce)")[1]).toMatch(still);
    expect(css.split('html[data-octant-reduced-motion="true"] ')[1]).toMatch(still);
  });

  it("renders provisional streaming words separately without noisy live announcements and offers Keep words on interruption", async () => {
    const keepConfirmed = vi.fn();
    const { rerender } = render(
      <DictationPill
        dictation={dictation({
          phase: "recording",
          streaming: true,
          confirmedText: "Sjekk git status",
          provisionalText: "i Octant",
        })}
      />,
    );
    const preview = screen.getByText("i Octant").closest(".dictation-pill__preview");
    expect(preview).toHaveAttribute("aria-live", "off");
    expect(screen.getByText("Sjekk git status")).toHaveClass("dictation-pill__confirmed");
    expect(screen.getByText("i Octant")).toHaveClass("dictation-pill__provisional");

    rerender(
      <DictationPill
        dictation={dictation({
          phase: "transcribing",
          streaming: true,
          confirmedText: "Sjekk git status",
          interruptedNotice: "Connection lost before finish.",
          keepConfirmed,
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Keep words" }));
    expect(keepConfirmed).toHaveBeenCalledOnce();
  });
});

describe("the line until the pill's own code is here", () => {
  it("says what the microphone does, and why Send waits only once a send was refused", () => {
    const line = (over: Partial<ComposerDictation>) => (
      <PlainDictationPill dictation={dictation(over)} />
    );
    const { rerender } = render(line({ phase: "starting" }));
    expect(screen.getByRole("status")).toHaveTextContent(/^Starting microphone…$/);
    rerender(line({ phase: "recording" }));
    expect(screen.getByRole("status")).toHaveTextContent(/^Recording$/);
    rerender(line({ phase: "recording", refusedSends: 1 }));
    expect(screen.getByRole("status")).toHaveTextContent(/^Stop dictating first$/);
    rerender(line({ phase: "transcribing" }));
    expect(screen.getByRole("status")).toHaveTextContent(/^Turning speech into text…$/);
  });
});
