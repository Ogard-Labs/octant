// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import { STOPPED_BY_ANOTHER } from "@octant/domain/turn-outcome-words";
import { MOBILE_COPY } from "../../copy";
import {
  turnEnding,
  useNoticeAnnouncement,
  useTurnAnnouncements,
  type TurnEnding,
} from "./useTurnAnnouncements";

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
          onScreen: true,
          live: false,
          words: state.live === true ? "Working" : undefined,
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
  show({ live: true, words: "Needs you" });
  show({ live: true, words: "Needs you" });
  show({ live: false, ending: "finished" });
  show({ live: false, ending: "finished" });
  expect(said).toEqual(["Working", "Needs you", "Reply finished"]);
});

it("says what the pill says each time its state changes, and never a clock that counts on", () => {
  const show = open();
  show({ live: false });
  show({ live: true, words: "Queued" });
  show({ live: true, words: "Working" });
  show({ live: true, words: "Provider busy, retrying 1/5 in 12 s" });
  show({ live: true, words: "Provider busy, retrying 1/5 in 11 s" });
  show({ live: true, words: "Usage limit resets 14:05" });
  show({ live: true, words: "Waiting" });
  expect(said).toEqual([
    "Queued",
    "Working",
    "Provider busy, retrying 1/5 in 12 s",
    "Usage limit resets 14:05",
    "Waiting",
  ]);
});

it("says once that the turn waits on subagents, however many are left", () => {
  const show = open();
  show({ live: false });
  for (const count of [3, 2, 1, 2])
    show({ live: true, words: MOBILE_COPY.waitingOnSubagents(count) });
  expect(said).toEqual(["Waiting on 3 subagents"]);
});

it("says nothing as the pill is hidden and comes back unchanged", () => {
  const show = open();
  show({ live: false });
  show({ live: true });
  show({ live: true, words: undefined });
  show({ live: true });
  expect(said).toEqual(["Working"]);
});

it("says nothing out of sight, and repeats nothing on coming back", () => {
  const show = open();
  show({ live: false });
  show({ live: true });
  show({ live: true, onScreen: false });
  show({ live: true });
  show({ live: true, onScreen: false });
  show({ live: true, words: "Needs you", onScreen: false });
  show({ live: true, words: "Needs you" });
  show({ live: false, ending: "finished", onScreen: false });
  show({ live: false, ending: "finished" });
  expect(said).toEqual(["Working"]);
  show({ live: true });
  expect(said).toEqual(["Working", "Working"]);
});

it("says a notice as it appears or changes, once, and only in sight", () => {
  const root = createRoot(document.createElement("div"));
  function Notice(props: { readonly words: string | undefined; readonly onScreen: boolean }) {
    useNoticeAnnouncement(props.words, props.onScreen);
    return null;
  }
  const show = (words: string | undefined, onScreen = true) =>
    act(() => root.render(createElement(Notice, { words, onScreen })));
  show(undefined);
  show("Reconnecting");
  show("Reconnecting", false);
  show("Reconnecting");
  show("Can't reach Studio", false);
  show("Can't reach Studio");
  expect(said).toEqual(["Reconnecting"]);
  show(undefined);
  show("Can't reach Studio");
  expect(said).toEqual(["Reconnecting", "Can't reach Studio"]);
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
  expect(turnEnding("interrupted", "The provider ended the turn.", true)).toBe("stopped");
  expect(turnEnding("interrupted", STOPPED_BY_ANOTHER, true)).toBe("interrupted");
  expect(turnEnding("running", undefined)).toBeUndefined();
  expect(turnEnding(undefined, undefined)).toBeUndefined();
});
