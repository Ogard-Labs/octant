import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  SETTINGS_SECTION_IDS,
  SettingsDeepLink,
  type SettingsDeepLink as SettingsDeepLinkType,
  SettingsSectionId,
  SettingsSettingId,
} from "./settings";

describe("SettingsSectionId", () => {
  it("enumerates the durable Settings information architecture", () => {
    expect(SETTINGS_SECTION_IDS).toEqual([
      "general",
      "profile",
      "notifications",
      "appearance",
      "background",
      "text",
      "sidebar",
      "keybindings",
      "chat",
      "work",
      "chat-work",
      "code",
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
    ]);
  });

  it("decodes a known section id and rejects an unknown one", () => {
    expect(
      Schema.decodeUnknownSync(SettingsSectionId, { onExcessProperty: "error" })("appearance"),
    ).toBe("appearance");
    expect(
      Schema.decodeUnknownSync(SettingsSectionId, { onExcessProperty: "error" })("github"),
    ).toBe("github");
    expect(() =>
      Schema.decodeUnknownSync(SettingsSectionId, { onExcessProperty: "error" })("theme"),
    ).toThrow();
  });
});

describe("SettingsSettingId", () => {
  it("decodes a non-empty trimmed string and rejects empty or whitespace", () => {
    expect(
      Schema.decodeUnknownSync(SettingsSettingId, { onExcessProperty: "error" })("sidebar-width"),
    ).toBe("sidebar-width");
    expect(() =>
      Schema.decodeUnknownSync(SettingsSettingId, { onExcessProperty: "error" })(""),
    ).toThrow();
    expect(() =>
      Schema.decodeUnknownSync(SettingsSettingId, { onExcessProperty: "error" })("  "),
    ).toThrow();
  });
});

describe("SettingsDeepLink", () => {
  it("decodes a section-only deep link", () => {
    expect(
      Schema.decodeUnknownSync(SettingsDeepLink, { onExcessProperty: "error" })({
        section: "providers",
      }),
    ).toEqual({
      section: "providers",
    });
  });

  it("decodes a section plus focused setting deep link", () => {
    expect(
      Schema.decodeUnknownSync(SettingsDeepLink, { onExcessProperty: "error" })({
        section: "appearance",
        setting: "sidebar-width",
      }),
    ).toEqual({ section: "appearance", setting: "sidebar-width" });
  });

  it("reads a link to a retired section as the section that holds its settings now", () => {
    const decode = Schema.decodeUnknownSync(SettingsDeepLink, { onExcessProperty: "error" });
    expect(decode({ section: "advanced", setting: "reset-layout" })).toEqual({
      section: "host",
      setting: "reset-layout",
    });
    expect(decode({ section: "agents" })).toEqual({ section: "orchestration" });
    // Pages folded into another by the 2026-10 regrouping.
    expect(decode({ section: "provider-catalog" })).toEqual({ section: "providers" });
    expect(decode({ section: "navigator-assistant", setting: "default-model" })).toEqual({
      section: "navigator",
      setting: "default-model",
    });
    // Octant Harness was folded away; its identifier still decodes as itself
    // and the renderer opens the page that holds each setting now.
    expect(decode({ section: "harness", setting: "model-roles" })).toEqual({
      section: "harness",
      setting: "model-roles",
    });
    expect(decode({ section: "image-generation" })).toEqual({ section: "voice" });
    // A link to the removed SSH targets page.
    expect(decode({ section: "ssh-targets", setting: "ssh-target-add" })).toEqual({
      section: "host",
      setting: "ssh-target-add",
    });
    expect(Schema.encodeSync(SettingsDeepLink)({ section: "host" })).toEqual({ section: "host" });
  });

  it("rejects a deep link without a section", () => {
    expect(() =>
      Schema.decodeUnknownSync(SettingsDeepLink, { onExcessProperty: "error" })({
        setting: "sidebar-width",
      }),
    ).toThrow();
  });

  it("rejects excess properties", () => {
    expect(() =>
      Schema.decodeUnknownSync(SettingsDeepLink, { onExcessProperty: "error" })({
        section: "appearance",
        setting: "sidebar-width",
        host: "local",
      }),
    ).toThrow();
  });

  it("has a typed SettingsDeepLink export usable by consumers", () => {
    const link: SettingsDeepLinkType = { section: "general" };
    expect(link.section).toBe("general");
  });
});
