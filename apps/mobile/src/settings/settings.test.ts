import { describe, expect, it, vi } from "vitest";

vi.mock("../ui/NativeChrome", () => ({ ListRow: () => null, ListSection: () => null }));
vi.mock("../ui/ChoiceRow", () => ({ ChoiceRow: () => null }));
vi.mock("../appearance/AppearanceContext", () => ({}));

import { shortcutWords } from "./KeyboardSettings";
import { findInPage, searchWords, SETTINGS_TOPICS } from "./settingsTopics";
import { voiceStateWords } from "./VoiceSettings";

const { appearance, privacy, threads } = SETTINGS_TOPICS;
const find = (topic: (typeof SETTINGS_TOPICS)[keyof typeof SETTINGS_TOPICS], text: string) =>
  findInPage(topic.label, topic.holds, searchWords(text));

describe("a search of Settings", () => {
  it("names the settings that answer it", () => {
    expect(find(threads, "density")).toEqual(["Row density"]);
    expect(find(threads, "activity")).toEqual(["Overview shows"]);
    expect(find(threads, "overview")).toEqual(["Overview shows"]);
    expect(find(appearance, "  Horizon ")).toEqual(["Theme"]);
    expect(find(privacy, "face id")).toContain("App lock");
  });

  it("names none when the page answers by its own name", () => {
    expect(find(threads, "threads")).toEqual([]);
    expect(find(threads, "")).toEqual([]);
  });

  it("needs every word", () => {
    expect(find(appearance, "dark zzz")).toBeUndefined();
    expect(find(appearance, "appearance dark")).toEqual(["Light or dark"]);
  });
});

it("says a shortcut in words, in the way each system writes it", () => {
  expect(shortcutWords("⇧⌘J", false)).toEqual(["Shift", "Command", "J"]);
  expect(shortcutWords("⇧⌘J", true)).toEqual(["Ctrl", "Shift", "J"]);
  expect(shortcutWords("⌘↩", true)).toEqual(["Ctrl", "Enter"]);
});

it("tells a computer that is away from one whose voice is not set up, and gives the reason it gave", () => {
  const settingsTarget = { section: "voice", setting: "synthesis" } as const;
  expect(voiceStateWords(undefined)).toEqual({
    value: "Not connected",
    detail: "Check the connection and voice access.",
  });
  expect(voiceStateWords({ status: "ready", engine: "apple-speech" })).toEqual({
    value: "Ready",
    detail: "Apple Speech",
  });
  expect(voiceStateWords({ status: "unconfigured", settingsTarget })).toEqual({
    value: "Not set up",
    detail: "Set up Voice on this computer.",
  });
  expect(voiceStateWords({ status: "unavailable", reason: "Needs Full.", settingsTarget })).toEqual(
    {
      value: "Not available",
      detail: "Needs Full.",
    },
  );
});
