import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { paceReply, REPLY_SHOW_INTERVAL_MS } from "./replyPace";

describe("how often a growing reply is drawn", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Words arrive; what is on the screen is every word shown so far. */
  function screen() {
    let arrived = "";
    const shown: string[] = [];
    const pace = paceReply(() => shown.push(arrived));
    return {
      shown,
      pace,
      soon: (words: string) => {
        arrived += words;
        pace.soon();
      },
      now: (words: string) => {
        arrived += words;
        pace.now();
      },
    };
  }

  it("shows the first words at once and then all that came within each interval together", () => {
    const { shown, soon } = screen();
    soon("a");
    expect(shown).toEqual(["a"]);
    for (const word of ["b", "c", "d"]) soon(word);
    expect(shown).toEqual(["a"]);
    vi.advanceTimersByTime(REPLY_SHOW_INTERVAL_MS);
    expect(shown).toEqual(["a", "abcd"]);
    // Nothing more arrived, so nothing more is drawn.
    vi.advanceTimersByTime(10 * REPLY_SHOW_INTERVAL_MS);
    expect(shown).toHaveLength(2);
    soon("e");
    expect(shown.at(-1)).toBe("abcde");
  });

  it("coalesces a fast stream into one draw every 40 ms, with no lost words", () => {
    const { shown, soon } = screen();
    for (let at = 0; at < 1_000; at += 5) {
      soon("x");
      vi.advanceTimersByTime(5);
    }
    expect(shown).toHaveLength(26); // Initial draw and 25 ticks.
    expect(shown.at(-1)).toBe("x".repeat(200));
  });

  it("shows what waited when something else is to be drawn, once, and drops it when stopped", () => {
    const { shown, soon, now, pace } = screen();
    soon("a");
    soon("b");
    now("!");
    expect(shown).toEqual(["a", "ab!"]);
    vi.advanceTimersByTime(10 * REPLY_SHOW_INTERVAL_MS);
    expect(shown).toHaveLength(2);

    soon("c");
    soon("d");
    pace.stop();
    vi.advanceTimersByTime(10 * REPLY_SHOW_INTERVAL_MS);
    expect(shown).toEqual(["a", "ab!", "ab!c"]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
