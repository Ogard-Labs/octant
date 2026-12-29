import { MOBILE_COPY, MOBILE_SCREEN_TITLES } from "../copy";
import { t } from "../language/translate";

/** A setting a page holds, with the other words a person may type for it. */
export type HeldSetting = readonly [name: string, words?: string, target?: SearchTarget];

export type SearchTarget =
  | { readonly kind: "general"; readonly only?: "language" | "screen" | "vibration" }
  | { readonly kind: "appearance"; readonly only?: "text" }
  | { readonly kind: "navigation"; readonly showWide?: true }
  | { readonly kind: "notifications"; readonly summary?: true };

/**
 * What each page of Settings holds. A search looks through these and says
 * which setting it found, so the person knows why the page is listed.
 */
export const SETTINGS_TOPICS = {
  general: {
    label: t("General"),
    holds: [
      [
        t("Language"),
        t("translate locale norsk deutsch español français svenska dansk polski"),
        { kind: "general", only: "language" },
      ],
      [
        t("Keep the screen on"),
        t("awake sleep dim display battery"),
        { kind: "general", only: "screen" },
      ],
      [t("Vibration"), t("haptics tap feedback buzz"), { kind: "general", only: "vibration" }],
    ],
  },
  notifications: {
    label: t("Notifications"),
    holds: [
      [
        t("Why am I quiet?"),
        t("silence silent muted mute quiet hours focus profiles permission"),
        { kind: "notifications", summary: true },
      ],
      [t("Alerts from each computer"), t("push banner sound badge turn on off")],
      [t("Live status"), t("lock screen dynamic island activity widget thread names")],
    ],
  },
  appearance: {
    label: t("Appearance"),
    holds: [
      [t("Theme"), t("preset palette colour color horizon carbon create own")],
      [t("Follow colours from"), t("computer desktop paired")],
      [t("Accent"), t("colour color mono")],
      [t("Background"), t("picture pattern photo wallpaper image")],
      [t("Effect"), t("pixelate dither halftone scanlines ascii characters")],
      [t("Light or dark"), t("mode system night")],
      [t("Surfaces"), t("glass flat solid contrast transparency")],
      [
        t("Text size"),
        t("font larger smaller bigger zoom interface code terminal"),
        { kind: "appearance", only: "text" },
      ],
    ],
  },
  threads: {
    label: t("Threads"),
    holds: [
      [t("Arrangement"), t("list projects group sort order")],
      [t("Row density"), t("compact comfortable spacious spacing size")],
      [
        t("Each thread shows"),
        t("row details project icon computer provider branch pull request updated"),
      ],
      [t("Reply detail"), t("thinking tool calls steps answers only failures low medium high")],
      [t("While a turn runs"), t("steer queue send message during turn running next hold")],
      [t("Overview shows"), t("activity briefing hide sections finished recent")],
    ],
  },
  voice: {
    label: t("Voice"),
    holds: [
      [t("Dictation"), t("microphone speech transcription speak record")],
      [t("Read aloud"), t("listen speaker text to speech")],
      [t("Reading speed"), t("faster slower rate pace")],
    ],
  },
  navigation: {
    label: t("Navigation"),
    holds: [
      [
        t("Phone tabs"),
        t("bar places overview activity to-dos inbox pull requests threads hide order"),
      ],
      [
        t("Right rail"),
        t("places wide ipad rail tablet foldable order"),
        { kind: "navigation", showWide: true },
      ],
      [t("Sidebar"), "width", { kind: "navigation", showWide: true }],
    ],
  },
  keyboard: {
    label: t("Keyboard shortcuts"),
    holds: [[t("Shortcuts"), t("hotkeys keys command control hardware")]],
  },
  privacy: {
    label: t("Privacy and security"),
    holds: [
      [
        t("App lock"),
        t("lock after delay grace period timeout switching apps face id touch id fingerprint"),
      ],
      [t("Screenshot privacy"), t("screenshots capture recents switcher hide")],
      [t("Key storage"), t("keychain keystore")],
    ],
  },
  usage: {
    label: MOBILE_SCREEN_TITLES.usage,
    holds: [[t("Plan limits"), t("provider account windows reset widget")]],
  },
  "clone-repos": {
    label: MOBILE_SCREEN_TITLES.cloneRepos,
    holds: [[t("Repositories"), t("github git clone")]],
  },
  connect: {
    label: MOBILE_COPY.settingsConnect,
    holds: [
      [t("Sign in"), t("away relay remote devices email code account")],
      [t("Terms"), t("accept privacy notice policy")],
      [t("Delete my account…"), t("remove close personal data gdpr")],
    ],
  },
  about: {
    label: t("About"),
    holds: [
      [t("Version"), t("build number release testflight")],
      [t("Guide"), t("help documentation manual how to")],
    ],
  },
} as const satisfies Record<
  string,
  { readonly label: string; readonly holds: ReadonlyArray<HeldSetting> }
>;

export type SettingsTopicId = keyof typeof SETTINGS_TOPICS;

export function searchTarget(
  holds: ReadonlyArray<HeldSetting>,
  matches: ReadonlyArray<string>,
): SearchTarget | undefined {
  return matches.length === 1 ? holds.find(([name]) => name === matches[0])?.[2] : undefined;
}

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
