import type { ShellSettings } from "@octant/contracts";

/**
 * The settings Navigator may read and ask to change: how the app looks and how
 * threads behave for the person. The list is closed, so a setting added later
 * stays out of Navigator's reach until someone decides it belongs here.
 *
 * Left out on purpose, and changed only by the person in Settings: what agents
 * are allowed to do and the limits that bound them, remembered grants, what
 * providers receive and send, updates, which modes exist, the person's
 * profile, and Navigator's own model. A person confirms every change Navigator
 * asks for, but a card is a poor place to weigh a grant: an instruction planted
 * in a thread Navigator read could ask for one in friendly words.
 */
export const NAVIGATOR_MANAGED_SETTINGS = [
  "streamReplies",
  "nextMessageSuggestions",
  "sidebarWidth",
  "contextSidebarWidth",
  "sidebarMaterial",
  "workspaceMaterial",
  "modeSwitcherPresentation",
  "projectViewSwitcherPresentation",
  "sidebarBackground",
  "sidebarMoreEnabled",
  "sidebarCountTiles",
  "spendCeilingShown",
  "sidebarSearchPresentation",
  "sidebarCollapsedPresentation",
  "environmentPresentationByMode",
  "quitShortcutNeedsSecondPress",
  "completedThreadArchiveAfterDays",
  "putAwayThreadsWhenDone",
  "autoCompactOctantWindowPercent",
  "autoCompactRuntimeWindowPercent",
  "autoCompactIdleMinutes",
  "autoCompactLimitPercent",
  "threadWakeupsRunMissedOnReturn",
  "usageLimitResumeAtResetByDefault",
  "usageLimitSnoozeUntilResetByDefault",
  "pullRequestWatchDays",
  "followUpLatenessLimitHours",
  "transcriptTextSize",
  "transcriptWidth",
  "replyDetail",
  "showThreadProviderIcons",
  "showThreadStats",
] as const satisfies ReadonlyArray<keyof ShellSettings>;

export type NavigatorManagedSetting = (typeof NAVIGATOR_MANAGED_SETTINGS)[number];

const MANAGED: ReadonlySet<string> = new Set(NAVIGATOR_MANAGED_SETTINGS);

export function isNavigatorManagedSetting(key: string): key is NavigatorManagedSetting {
  return MANAGED.has(key);
}

/**
 * The settings Navigator is shown, each with its value now. A setting the
 * person never set is listed as `null`, so Navigator still learns it exists.
 */
export function navigatorManagedSettings(
  settings: ShellSettings,
): Readonly<Record<NavigatorManagedSetting, unknown>> {
  return Object.fromEntries(
    NAVIGATOR_MANAGED_SETTINGS.map((key) => [key, settings[key] ?? null]),
  ) as Record<NavigatorManagedSetting, unknown>;
}
