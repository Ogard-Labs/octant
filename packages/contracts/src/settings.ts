import { SandboxRestrictionsScope } from "./sandboxPolicy";
import { Schema, SchemaTransformation } from "effect";

import {
  PUBLISHED_THREAD_PAGES,
  currentThreadSetting,
  publishedThreadSetting,
} from "./threadSettingsWire";

const beforeThreads = [
  "general",
  "profile",
  "notifications",
  "appearance",
  "background",
  "text",
  "sidebar",
  "keybindings",
] as const;

const afterThreads = [
  "coordinators",
  "editor",
  "worktrees",
  "providers",
  "orchestration",
  "navigator",
  "harness",
  "compaction",
  "voice",
  "connectors",
  "storage",
  "mcp-servers",
  "claude-codex",
  "skills",
  "web-search",
  "computer-use",
  "device-tools",
  "github",
  "linear",
  "integrations",
  "permissions",
  "access",
  "limits",
  "memory",
  "secret-stores",
  "data",
  "browser",
  "todos",
  "sync",
  "remote-access",
  "octant-connect",
  "public-entrance",
  "host",
  "diagnostics",
  "usage",
  "experimental",
] as const;

/** Section identifiers offered to the app and Navigator. */
export const SETTINGS_SECTION_IDS = [
  ...beforeThreads,
  "threads",
  "instructions",
  ...afterThreads,
] as const;

export const SettingsSectionId = Schema.Literals(SETTINGS_SECTION_IDS);
export type SettingsSectionId = typeof SettingsSectionId.Type;

/**
 * Identifier for an individual setting within a section.
 *
 * Kept as a trimmed non-empty string (not a literal) so the renderer-owned
 * registry can grow without churning the wire contract. Deep-link `setting`
 * values are validated through the contract schema before reaching the
 * registry.
 */
export const SettingsSettingId = Schema.Trimmed.check(Schema.isMinLength(1));
export type SettingsSettingId = typeof SettingsSettingId.Type;

/**
 * Sections earlier builds linked to, read as the section that holds their
 * settings now. A host or client from before the regrouping still sends
 * them, and a link it sends must land on the control rather than fail to
 * decode. Encoding always writes the current identifier.
 */
const RetiredSettingsSectionId = Schema.Literals([
  "advanced",
  "agents",
  "profiles",
  "provider-catalog",
  "navigator-assistant",
  "image-generation",
  "ssh-targets",
]).transform(["host", "orchestration", "providers", "providers", "navigator", "voice", "host"]);

const PublishedSection = Schema.Literals([
  ...beforeThreads,
  PUBLISHED_THREAD_PAGES.textDefaults,
  PUBLISHED_THREAD_PAGES.folderDefaults,
  PUBLISHED_THREAD_PAGES.instructions,
  PUBLISHED_THREAD_PAGES.threads,
  ...afterThreads,
]);

const PublishedLink = Schema.Struct({
  sandboxScope: Schema.optional(SandboxRestrictionsScope),
  section: Schema.Union([PublishedSection, RetiredSettingsSectionId]),
  setting: Schema.optional(SettingsSettingId),
});
const CurrentLink = Schema.Struct({
  ...PublishedLink.fields,
  section: SettingsSectionId,
});

/** A link to a folded page opens its original controls. Explicit settings
 * still take precedence, including settings that moved to a different page. */
export const SettingsDeepLink = PublishedLink.pipe(
  Schema.decodeTo(
    Schema.toType(CurrentLink),
    SchemaTransformation.transform({
      decode: (link): typeof CurrentLink.Type => {
        const { section, setting } = link;
        const focused = setting === undefined ? undefined : currentThreadSetting(setting);
        const current = { ...link, ...(focused === undefined ? {} : { setting: focused }) };
        switch (section) {
          case PUBLISHED_THREAD_PAGES.textDefaults:
            return { ...link, section: "threads", setting: focused ?? "text-default-model" };
          case PUBLISHED_THREAD_PAGES.folderDefaults:
            return { ...link, section: "threads", setting: focused ?? "folder-default-model" };
          case PUBLISHED_THREAD_PAGES.threads:
            return { ...current, section: "threads" };
          case PUBLISHED_THREAD_PAGES.instructions:
            return { ...current, section: "instructions" };
          default:
            return { ...current, section };
        }
      },
      encode: (link): typeof PublishedLink.Type => ({
        ...link,
        section:
          link.section === "threads" || link.section === "instructions"
            ? PUBLISHED_THREAD_PAGES[link.section]
            : link.section,
        ...(link.setting === undefined ? {} : { setting: publishedThreadSetting(link.setting) }),
      }),
    }),
  ),
);
export type SettingsDeepLink = typeof SettingsDeepLink.Type;
export const decodeSettingsDeepLink = Schema.decodeUnknownSync(
  Schema.Union([SettingsDeepLink, CurrentLink]),
  { onExcessProperty: "error" },
);
