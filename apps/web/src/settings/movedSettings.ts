import type { SettingsDeepLink, SettingsSectionId } from "@octant/contracts";
import { octantSettingsRegistry } from "./octantSettingsRegistry";
import { findSection, findSetting, settingId } from "./registry";

/**
 * Pages that were folded into another keep answering their own links: an
 * empty state, a doc, or a remote client built against an earlier layout still
 * lands somewhere useful. A page that became one part of a longer page opens
 * on that part, since the top of the longer page answers another question.
 */
const MERGED_PAGES: Readonly<Partial<Record<SettingsSectionId, SettingsDeepLink>>> = {
  profile: { section: "general" },
  access: { section: "permissions" },
  background: { section: "appearance", setting: settingId("app-background") },
  coordinators: { section: "orchestration" },
  "octant-connect": { section: "remote-access", setting: settingId("connect-address") },
  sync: { section: "remote-access", setting: settingId("sync-store") },
  "device-tools": {
    section: "computer-use",
    setting: settingId("managed-tools-automatic-updates"),
  },
  github: { section: "integrations", setting: settingId("github-connection") },
  linear: { section: "integrations", setting: settingId("linear-connection") },
  "web-search": { section: "integrations", setting: settingId("web-search-policy") },
  todos: { section: "data", setting: settingId("todo-list-host") },
  "public-entrance": { section: "experimental", setting: settingId("hub-public-entrance") },
};

/**
 * Settings that were renamed, or whose row became part of another. Each one
 * lands on the row that does its job now. A setting that only moved to another
 * page needs no entry: the page that holds it is looked up.
 */
const RENAMED_SETTINGS: ReadonlyMap<string, string> = new Map([
  // One message no longer goes to several models. Model roles say which
  // models agents use.
  ["agent-eligible-models", "model-roles"],
  ["appearance.fonts", "appearance.typography.ui.family"],
  // Plain is the background's first choice, so the row that switched the
  // picture on and off is the background's own.
  ["appearance.scheme.backdrop", "app-background"],
  // The background of characters is gone, and its dials with it.
  ["app-background-characters", "app-background"],
  ["app-background-character-pattern", "app-background"],
  ["app-background-character-density", "app-background"],
  ["app-background-character-speed", "app-background"],
  // Every kind of background, a person's own photo too, is chosen in one row.
  ["app-background-scene", "app-background"],
  ["app-background-photo", "app-background"],
  // One Strength covers a landscape and a photo.
  ["app-background-photo-opacity", "app-background-strength"],
  // The permission step is part of the guided set-up's own row.
  ["computer-use-permission-actions", "computer-use-setup"],
  // One selector picks whose settings a page edits; the page that had this
  // one is part of Orchestration.
  ["coordinators-computer", "orchestration-computer"],
  // Groups of computers with a hub are gone. What a linked computer still
  // offers has its own row; the rest lands on the list of computers.
  ["hub-auto-apply", "direct-setup-offers"],
  ["hub-confirm-new-members", "computers-list"],
  ["hub-offers", "direct-setup-offers"],
  ["hub-owner-approval-answer-unlock", "computers-list"],
  ["hub-paired-merge-unlock", "computers-list"],
  ["hub-public-funnel", "hub-public-entrance"],
  ["hub-public-standby", "hub-public-entrance"],
  ["hub-push-sender", "computers-list"],
  ["hub-role", "computers-list"],
  ["hub-wake-service", "computers-list"],
  ["provider-claude-code-mode", "claude-code-mode"],
  ["provider-cloud-sessions", "model-endpoints"],
  ["provider-deployment-ids", "provider-manual-model-ids"],
  ["remote-pairing-code", "remote-pairing"],
  ["sidebar-activity-branch", "sidebar-activity-rows"],
  ["sidebar-activity-last-updated", "sidebar-activity-rows"],
  ["sidebar-activity-project", "sidebar-activity-rows"],
  ["sidebar-activity-pull-request", "sidebar-activity-rows"],
  ["sidebar-activity-status", "sidebar-activity-rows"],
  ["sidebar-projects-branch", "sidebar-projects-rows"],
  ["sidebar-projects-last-updated", "sidebar-projects-rows"],
  ["sidebar-projects-pull-request", "sidebar-projects-rows"],
  ["sidebar-projects-status", "sidebar-projects-rows"],
  // One text reaches every thread, and what was saved for text threads is in
  // it or shown beside it.
  ["text-personality", "your-instructions"],
  // The provider's icon is one of the details a thread row shows.
  ["thread-provider-icons", "sidebar-activity-rows"],
]);

/** Settings with no row of their own, by the page that explains them. */
const PAGE_OF_UNLISTED_SETTINGS: ReadonlyMap<string, SettingsSectionId> = new Map([
  ["text-searxng-url", "integrations"],
  ["mode-switcher", "sidebar"],
  ["vision-reviewer", "navigator"],
]);

/** What the window has of the settings that come and go with a feature. */
export interface SettingsFeaturesShown {
  readonly workflows: boolean;
  /** Octant Harness's page, while it is on or the computer keeps an endpoint. */
  readonly harness: boolean;
}

/**
 * The link as today's pages answer it, whichever layout it was written for. A
 * link to what a switched-off feature takes with it lands on that switch.
 */
export function currentSettingsLink(
  link: SettingsDeepLink,
  shown: SettingsFeaturesShown = { workflows: true, harness: true },
): SettingsDeepLink {
  if (!shown.workflows && link.section === "limits" && link.setting?.startsWith("workflow-")) {
    return { section: "experimental", setting: settingId("workflows") };
  }
  const current = linkToday(link);
  return !shown.harness && current.section === "harness"
    ? { section: "experimental", setting: settingId("octant-harness") }
    : current;
}

function linkToday(link: SettingsDeepLink): SettingsDeepLink {
  const mergedInto = MERGED_PAGES[link.section];
  if (link.setting === undefined) {
    return mergedInto === undefined ? link : { ...link, ...mergedInto };
  }
  const page = mergedInto?.section ?? link.section;
  const setting = settingId(RENAMED_SETTINGS.get(link.setting) ?? link.setting);
  const section = pageHolding(page, setting);
  if (section === link.section && setting === link.setting) return link;
  return { ...link, section, setting };
}

/**
 * The page a setting is on now: the one the link names when it still holds
 * the setting, otherwise whichever page does.
 */
function pageHolding(
  page: SettingsSectionId,
  setting: NonNullable<SettingsDeepLink["setting"]>,
): SettingsSectionId {
  const named = findSection(octantSettingsRegistry, page);
  if (named !== undefined && findSetting(named, setting) !== undefined) return page;
  const holder = octantSettingsRegistry.sections.find(
    (section) => findSetting(section, setting) !== undefined,
  );
  return holder?.id ?? PAGE_OF_UNLISTED_SETTINGS.get(setting) ?? page;
}
