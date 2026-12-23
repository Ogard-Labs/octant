// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import { turnEnding, useTurnAnnouncements, type TurnEnding } from "./useTurnAnnouncements";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const said = vi.hoisted(() => [] as Array<string>);
vi.mock("react-native", () => ({
  AccessibilityInfo: { announceForAccessibility: (words: string) => void said.push(words) },
}));

type State = Parameters<typeof useTurnAnnouncements>[0];

function open() {
  const root = createRoot(document.createElement("div"));
  function Thread(props: State) {
    useTurnAnnouncements(props);
    return null;
  }
  return (state: Partial<State>) =>
    act(() =>
      root.render(
        createElement(Thread, {
          thread: "one",
          live: false,
          needsPerson: false,
          ending: undefined,
          ...state,
        }),
      ),
    );
}

beforeEach(() => {
  said.length = 0;
});

it("says once that a turn began, needs the person and ended", () => {
  const show = open();
  show({ live: undefined });
  show({ live: false, ending: "finished" });
  expect(said).toEqual([]);
  show({ live: true });
  show({ live: true, needsPerson: true });
  show({ live: true, needsPerson: true });
  show({ live: true });
  show({ live: false, ending: "finished" });
  show({ live: false, ending: "finished" });
  expect(said).toEqual(["Working", "Needs you", "Reply finished"]);
});

it.each<[TurnEnding, string]>([
  ["failed", "This turn failed."],
  ["interrupted", "This turn was interrupted."],
  ["stopped", "You stopped this turn."],
])("says how a turn that did not finish ended (%s)", (ending, words) => {
  const show = open();
  show({ live: true });
  show({ live: false, ending });
  expect(said).toEqual([words]);
});

it("says nothing of a page as it opens, of another thread or of a missed read", () => {
  const show = open();
  show({ live: true });
  show({ thread: "two", live: false, ending: "finished" });
  show({ thread: "two", live: true });
  show({ thread: "two", live: undefined });
  show({ thread: "two", live: true });
  expect(said).toEqual(["Working"]);
});

it("reads an ending from any mode's recorded state", () => {
  expect(turnEnding("completed", undefined)).toBe("finished");
  expect(turnEnding("failed", undefined)).toBe("failed");
  expect(turnEnding("cancelled", undefined)).toBe("stopped");
  expect(turnEnding("interrupted", undefined)).toBe("interrupted");
  expect(turnEnding("running", undefined)).toBeUndefined();
  expect(turnEnding(undefined, undefined)).toBeUndefined();
});
