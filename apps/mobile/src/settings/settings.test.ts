import { describe, expect, it, vi } from "vitest";

vi.mock("../ui/NativeChrome", () => ({ ListRow: () => null, ListSection: () => null }));

import { shortcutWords } from "./KeyboardSettings";
import { findInPage, searchWords, SETTINGS_TOPICS } from "./settingsTopics";

const { appearance, privacy, threads } = SETTINGS_TOPICS;
const find = (topic: (typeof SETTINGS_TOPICS)[keyof typeof SETTINGS_TOPICS], text: string) =>
  findInPage(topic.label, topic.holds, searchWords(text));

describe("a search of Settings", () => {
  it("names the settings that answer it", () => {
    expect(find(threads, "density")).toEqual(["Row density"]);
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
