import { MOBILE_COPY, MOBILE_SCREEN_TITLES } from "../copy";

/** A setting a page holds, with the other words a person may type for it. */
export type HeldSetting = readonly [name: string, words?: string];

/**
 * What each page of Settings holds. A search looks through these and says
 * which setting it found, so the person knows why the page is listed.
 */
export const SETTINGS_TOPICS = {
  general: {
    label: "General",
    holds: [
      [
        "Language",
        "translate locale norsk deutsch español français svenska polski русский 日本語 한국어 中文",
      ],
      ["Keep the screen on", "awake sleep dim display battery"],
      ["Vibration", "haptics tap feedback buzz"],
    ],
  },
  notifications: {
    label: "Notifications",
    holds: [
      ["Alerts from each computer", "push banner sound badge turn on off"],
      ["Live status", "lock screen dynamic island activity widget thread names"],
    ],
  },
  appearance: {
    label: "Appearance",
    holds: [
      ["Theme", "preset palette colour color horizon carbon create own"],
      ["Follow colours from", "computer desktop paired"],
      ["Accent", "colour color mono"],
      ["Background", "picture pattern photo wallpaper image"],
      ["Effect", "pixelate dither halftone scanlines ascii characters"],
      ["Light or dark", "mode system night"],
      ["Surfaces", "glass flat solid contrast transparency"],
      ["Text size", "font larger smaller bigger zoom interface code terminal"],
    ],
  },
  threads: {
    label: "Threads",
    holds: [
      ["Arrangement", "list projects group sort order"],
      ["Row density", "compact comfortable spacious spacing size"],
      [
        "Each thread shows",
        "row details project icon computer provider branch pull request updated",
      ],
      ["Reply detail", "thinking tool calls steps answers only failures low medium high"],
      ["While a turn runs", "steer queue send message during turn running next hold"],
      ["Activity shows", "briefing hide sections finished recent"],
    ],
  },
  voice: {
    label: "Voice",
    holds: [
      ["Dictation", "microphone speech transcription speak record"],
      ["Read aloud", "listen speaker text to speech"],
      ["Reading speed", "faster slower rate pace"],
    ],
  },
  navigation: {
    label: "Navigation",
    holds: [
      ["Phone tabs", "bar places activity to-dos inbox pull requests threads hide order"],
      ["Right rail", "places wide ipad order"],
      ["Sidebar", "width"],
    ],
  },
  keyboard: {
    label: "Keyboard shortcuts",
    holds: [["Shortcuts", "hotkeys keys command control hardware"]],
  },
  privacy: {
    label: "Privacy and security",
    holds: [
      [
        "App lock",
        "lock after delay grace period timeout switching apps face id touch id fingerprint",
      ],
      ["Screenshot privacy", "screenshots capture recents switcher hide"],
      ["Key storage", "keychain keystore"],
    ],
  },
  usage: {
    label: MOBILE_SCREEN_TITLES.usage,
    holds: [["Plan limits", "provider account windows reset widget"]],
  },
  "clone-repos": {
    label: MOBILE_SCREEN_TITLES.cloneRepos,
    holds: [["Repositories", "github git clone"]],
  },
  connect: {
    label: MOBILE_COPY.settingsConnect,
    holds: [["Sign in", "away relay remote devices email code account"]],
  },
  about: {
    label: "About",
    holds: [
      ["Version", "build number release testflight"],
      ["Guide", "help documentation manual how to"],
    ],
  },
} as const satisfies Record<
  string,
  { readonly label: string; readonly holds: ReadonlyArray<HeldSetting> }
>;

export type SettingsTopicId = keyof typeof SETTINGS_TOPICS;

export function searchWords(text: string): ReadonlyArray<string> {
  return text
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 0);
}

/**
 * The settings on a page that answer a search, or undefined when the page does
 * not. Every typed word must be the page's name or among what it holds; a page
 * found by its own name alone names no setting.
 */
export function findInPage(
  label: string,
  holds: ReadonlyArray<HeldSetting>,
  wanted: ReadonlyArray<string>,
): ReadonlyArray<string> | undefined {
  const page = label.toLowerCase();
  const settings = holds.map(([name, words]) => ({
    name,
    text: `${name} ${words ?? ""}`.toLowerCase(),
  }));
  const answers = (word: string) =>
    page.includes(word) || settings.some(({ text }) => text.includes(word));
  if (!wanted.every(answers)) return undefined;
  const beyondName = wanted.filter((word) => !page.includes(word));
  return settings
    .filter(({ text }) => beyondName.some((word) => text.includes(word)))
    .map(({ name }) => name);
}
