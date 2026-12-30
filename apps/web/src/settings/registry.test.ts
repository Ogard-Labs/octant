import { describe, expect, it } from "vitest";
import type { SettingsDeepLink, SettingsSectionId } from "@octant/contracts";
import {
  type SettingsNativeCapabilities,
  type SettingsRegistry,
  type SettingsScope,
  type SettingsSearchResult,
  createSettingsRegistry,
  filterSectionsForNavigator,
  findSection,
  findSetting,
  isSectionAvailable,
  listAvailableSections,
  normalizeSettingsQuery,
  resolveDeepLink,
  searchSettings,
  settingId,
} from "./registry";

const ALL_CAPABLE: SettingsNativeCapabilities = {
  nativeBoundsAvailable: true,
  sidebarVibrancySupported: true,
};

function buildRegistry(): SettingsRegistry {
  return createSettingsRegistry({
    sections: [
      {
        id: "general",
        label: "General",
        scope: "app",
        keywords: "general enabled modes startup text folder",
        settings: [
          {
            id: settingId("enable-text-threads"),
            label: "Enable text threads",
            scope: "app",
            keywords: "enable text threads",
          },
          {
            id: settingId("enable-folder-threads"),
            label: "Enable folder threads",
            scope: "app",
            keywords: "enable folder threads",
          },
        ],
      },
      {
        id: "appearance",
        label: "Appearance",
        scope: "app",
        keywords: "appearance theme sidebar translucency layout",
        settings: [
          {
            id: settingId("sidebar-width"),
            label: "Sidebar width",
            scope: "app",
            keywords: "sidebar width",
          },
          {
            id: settingId("sidebar-material"),
            label: "Translucent sidebar",
            scope: "app",
            keywords: "translucent sidebar material vibrancy",
            nativeRequired: "sidebarVibrancySupported",
          },
        ],
      },
      {
        id: "providers",
        label: "Providers & Models",
        scope: "app",
        keywords: "providers models connection api key",
        settings: [],
      },
    ],
  });
}

describe("normalizeSettingsQuery", () => {
  it("lowercases, collapses non-word chars, and trims", () => {
    expect(normalizeSettingsQuery("  Translucent  Sidebar!  ")).toBe("translucent sidebar");
  });

  it("returns empty string for whitespace-only input", () => {
    expect(normalizeSettingsQuery("   ")).toBe("");
  });
});

describe("isSectionAvailable", () => {
  it("is available when no native capability is required", () => {
    const registry = buildRegistry();
    expect(isSectionAvailable(findSection(registry, "general")!, ALL_CAPABLE)).toBe(true);
  });

  it("is available when the required native capability is present", () => {
    const registry = buildRegistry();
    expect(isSectionAvailable(findSection(registry, "appearance")!, ALL_CAPABLE)).toBe(true);
  });

  it("is unavailable when a section-level native capability is missing", () => {
    const registry = createSettingsRegistry({
      sections: [
        {
          id: "appearance",
          label: "Appearance",
          scope: "app",
          keywords: "appearance",
          nativeRequired: "sidebarVibrancySupported",
          settings: [],
        },
      ],
    });
    expect(
      isSectionAvailable(registry.sections[0]!, {
        nativeBoundsAvailable: true,
        sidebarVibrancySupported: false,
      }),
    ).toBe(false);
  });
});

describe("listAvailableSections", () => {
  it("keeps only sections whose native requirements are met, in registry order", () => {
    const registry = createSettingsRegistry({
      sections: [
        {
          id: "general",
          label: "General",
          scope: "app",
          keywords: "",
          settings: [],
        },
        {
          id: "appearance",
          label: "Appearance",
          scope: "app",
          keywords: "",
          nativeRequired: "sidebarVibrancySupported",
          settings: [],
        },
        {
          id: "providers",
          label: "Providers & Models",
          scope: "app",
          keywords: "",
          settings: [],
        },
      ],
    });
    const available = listAvailableSections(registry, {
      nativeBoundsAvailable: true,
      sidebarVibrancySupported: false,
    });
    expect(available.map((s) => s.id)).toEqual(["general", "providers"]);
  });
});

describe("filterSectionsForNavigator", () => {
  it("returns all available sections for an empty query", () => {
    const registry = buildRegistry();
    const available = listAvailableSections(registry, ALL_CAPABLE);
    expect(filterSectionsForNavigator(available, ALL_CAPABLE, "").map((s) => s.id)).toEqual([
      "general",
      "appearance",
      "providers",
    ]);
  });

  it("returns only sections with a matching label, keyword, or setting for a query", () => {
    const registry = buildRegistry();
    const available = listAvailableSections(registry, ALL_CAPABLE);
    expect(
      filterSectionsForNavigator(available, ALL_CAPABLE, "translucent").map((s) => s.id),
    ).toEqual(["appearance"]);
    expect(
      filterSectionsForNavigator(available, ALL_CAPABLE, "enable folder").map((s) => s.id),
    ).toEqual(["general"]);
    expect(
      filterSectionsForNavigator(available, ALL_CAPABLE, "providers").map((s) => s.id),
    ).toEqual(["providers"]);
  });

  it("returns no sections for a query matching nothing", () => {
    const registry = buildRegistry();
    const available = listAvailableSections(registry, ALL_CAPABLE);
    expect(filterSectionsForNavigator(available, ALL_CAPABLE, "zzz")).toEqual([]);
  });

  it("ignores settings gated by an unmet native capability when matching", () => {
    const registry = buildRegistry();
    const available = listAvailableSections(registry, {
      nativeBoundsAvailable: true,
      sidebarVibrancySupported: false,
    });
    expect(
      filterSectionsForNavigator(
        available,
        {
          nativeBoundsAvailable: true,
          sidebarVibrancySupported: false,
        },
        "translucent",
      ),
    ).toEqual([]);
  });
});

describe("searchSettings", () => {
  it("returns no results for an empty query", () => {
    const registry = buildRegistry();
    const available = listAvailableSections(registry, ALL_CAPABLE);
    expect(searchSettings(available, ALL_CAPABLE, "")).toEqual([]);
  });

  it("returns setting matches with their section reference", () => {
    const registry = buildRegistry();
    const available = listAvailableSections(registry, ALL_CAPABLE);
    const results = searchSettings(available, ALL_CAPABLE, "sidebar width");
    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({
      kind: "setting",
      sectionId: "appearance",
      settingId: "sidebar-width",
      label: "Sidebar width",
      scope: "app",
    } satisfies SettingsSearchResult);
  });

  it("returns a section result when the section matches but no setting does", () => {
    const registry = buildRegistry();
    const available = listAvailableSections(registry, ALL_CAPABLE);
    const results = searchSettings(available, ALL_CAPABLE, "models");
    expect(results).toEqual([
      { kind: "section", sectionId: "providers", label: "Providers & Models", scope: "app" },
    ]);
  });

  it("does not return a section result when a setting within it already matched", () => {
    const registry = buildRegistry();
    const available = listAvailableSections(registry, ALL_CAPABLE);
    const results = searchSettings(available, ALL_CAPABLE, "translucent");
    expect(results.every((r) => r.kind === "setting")).toBe(true);
    expect(results.map((r) => (r.kind === "setting" ? r.settingId : r.sectionId))).toEqual([
      "sidebar-material",
    ]);
  });

  it("matches every word in any order, and a word from its start", () => {
    const registry = buildRegistry();
    const available = listAvailableSections(registry, ALL_CAPABLE);
    const ids = (query: string) =>
      searchSettings(available, ALL_CAPABLE, query).map((r) =>
        r.kind === "setting" ? r.settingId : r.sectionId,
      );
    expect(ids("width sidebar")).toEqual(["sidebar-width"]);
    expect(ids("sideb wid")).toEqual(["sidebar-width"]);
    expect(ids("sidebar height")).toEqual([]);
  });

  it("finds a setting by a word people use for it rather than its own", () => {
    const registry = createSettingsRegistry({
      sections: [
        {
          id: "appearance",
          label: "Appearance",
          scope: "app",
          keywords: "",
          settings: [
            {
              id: settingId("color-scheme"),
              label: "Colour scheme",
              scope: "app",
              keywords: "light system",
            },
          ],
        },
      ],
    });
    const available = listAvailableSections(registry, ALL_CAPABLE);
    expect(searchSettings(available, ALL_CAPABLE, "dark mode")).toEqual([
      {
        kind: "setting",
        sectionId: "appearance",
        settingId: "color-scheme",
        label: "Colour scheme",
        scope: "app",
      },
    ]);
  });

  it("says the word a row was found by when neither its name nor its page holds it", () => {
    const setting = (id: string, label: string) => ({
      id: settingId(id),
      label,
      scope: "app" as const,
      keywords: "darker paler glass",
    });
    const registry = createSettingsRegistry({
      sections: [
        {
          id: "appearance",
          label: "Appearance",
          scope: "app",
          keywords: "",
          settings: [setting("contrast", "Contrast"), setting("shade", "Dark shade")],
        },
      ],
    });
    const found = searchSettings(listAvailableSections(registry, ALL_CAPABLE), ALL_CAPABLE, "dark");

    expect(
      found.map((result) => [result.label, result.kind === "setting" ? result.through : undefined]),
    ).toEqual([
      ["Dark shade", undefined],
      ["Contrast", "matches “darker”"],
    ]);
  });

  it("puts a setting named by the query above one that only lists it as a keyword", () => {
    const registry = createSettingsRegistry({
      sections: [
        {
          id: "general",
          label: "General",
          scope: "app",
          keywords: "",
          settings: [
            {
              id: settingId("default-folder"),
              label: "Default folder",
              scope: "host",
              keywords: "files artifacts location",
            },
          ],
        },
        {
          id: "data",
          label: "Data & privacy",
          scope: "host",
          keywords: "",
          settings: [
            {
              id: settingId("artifacts"),
              label: "Artifacts",
              scope: "host",
              keywords: "files",
            },
          ],
        },
      ],
    });
    const available = listAvailableSections(registry, ALL_CAPABLE);
    expect(
      searchSettings(available, ALL_CAPABLE, "artifacts").map((r) =>
        r.kind === "setting" ? r.settingId : r.sectionId,
      ),
    ).toEqual(["artifacts", "default-folder"]);
  });

  it("puts a page named by the query first in the results, and keeps the rail in its order", () => {
    const registry = createSettingsRegistry({
      sections: [
        {
          id: "notifications",
          label: "Notifications",
          scope: "app",
          keywords: "",
          settings: [
            {
              id: settingId("desktop-notifications"),
              label: "Desktop notifications",
              scope: "app",
              keywords: "browser tab badge",
            },
          ],
        },
        {
          id: "permissions",
          label: "Permissions",
          scope: "host",
          keywords: "",
          settings: [
            {
              id: settingId("browser-tools"),
              label: "Browser tools",
              scope: "host",
              keywords: "page click",
            },
          ],
        },
        {
          id: "browser",
          label: "Browser",
          scope: "host",
          keywords: "",
          settings: [
            {
              id: settingId("browser-profile"),
              label: "Profile",
              scope: "host",
              keywords: "browser cookies",
            },
          ],
        },
      ],
    });
    const available = listAvailableSections(registry, ALL_CAPABLE);
    expect(
      searchSettings(available, ALL_CAPABLE, "browser").map((r) =>
        r.kind === "setting" ? r.settingId : `page:${r.sectionId}`,
      ),
    ).toEqual(["page:browser", "browser-tools", "browser-profile"]);
    // Desktop notifications mentions a browser only in words no one sees, so
    // neither it nor its page is offered beside pages that name the query.
    // The rail keeps its own order; the results lead with the page.
    expect(filterSectionsForNavigator(available, ALL_CAPABLE, "browser").map((s) => s.id)).toEqual([
      "permissions",
      "browser",
    ]);
  });

  it("excludes settings gated by an unmet native capability", () => {
    const registry = buildRegistry();
    const capabilities = { nativeBoundsAvailable: true, sidebarVibrancySupported: false };
    const available = listAvailableSections(registry, capabilities);
    expect(searchSettings(available, capabilities, "translucent")).toEqual([]);
  });
});

describe("resolveDeepLink", () => {
  it("resolves a section-only deep link to an available section", () => {
    const registry = buildRegistry();
    const link: SettingsDeepLink = { section: "providers" };
    const resolved = resolveDeepLink(registry, ALL_CAPABLE, link);
    expect(resolved?.section.id).toBe("providers");
    expect(resolved?.settingId).toBeUndefined();
  });

  it("resolves a section plus setting deep link when the setting exists in that section", () => {
    const registry = buildRegistry();
    const link: SettingsDeepLink = { section: "appearance", setting: "sidebar-width" };
    const resolved = resolveDeepLink(registry, ALL_CAPABLE, link);
    expect(resolved?.section.id).toBe("appearance");
    expect(resolved?.settingId).toBe("sidebar-width");
  });

  it("returns undefined when the section is unavailable", () => {
    const registry = createSettingsRegistry({
      sections: [
        {
          id: "appearance",
          label: "Appearance",
          scope: "app",
          keywords: "",
          nativeRequired: "sidebarVibrancySupported",
          settings: [],
        },
      ],
    });
    const link: SettingsDeepLink = { section: "appearance" };
    expect(
      resolveDeepLink(
        registry,
        {
          nativeBoundsAvailable: true,
          sidebarVibrancySupported: false,
        },
        link,
      ),
    ).toBeUndefined();
  });

  it("falls back to the section when the setting is not found in that section", () => {
    const registry = buildRegistry();
    const link: SettingsDeepLink = { section: "appearance", setting: "nope" };
    const resolved = resolveDeepLink(registry, ALL_CAPABLE, link);
    expect(resolved?.section.id).toBe("appearance");
    expect(resolved?.settingId).toBeUndefined();
  });

  it("keeps the account a link names on a row every provider account has", () => {
    const registry = createSettingsRegistry({
      sections: [
        {
          id: "providers",
          label: "Providers & Models",
          scope: "host",
          keywords: "",
          settings: [
            { id: "provider-native-setup", label: "Run as itself", description: "", keywords: "" },
          ],
        },
      ],
    } as never);
    const resolve = (setting: string) =>
      resolveDeepLink(registry, ALL_CAPABLE, { section: "providers", setting } as never)?.settingId;
    expect(resolve("provider-7000-native-setup")).toBe("provider-7000-native-setup");
    expect(resolve("provider-native-setup")).toBe("provider-native-setup");
    expect(resolve("provider-7000-something-else")).toBeUndefined();
  });

  it("returns undefined when the section id is not in the registry", () => {
    const registry = buildRegistry();
    const link = { section: "skills" as SettingsSectionId };
    expect(resolveDeepLink(registry, ALL_CAPABLE, link)).toBeUndefined();
  });
});

describe("findSetting", () => {
  it("finds a setting within a section", () => {
    const registry = buildRegistry();
    const section = findSection(registry, "general")!;
    expect(findSetting(section, "enable-text-threads")?.label).toBe("Enable text threads");
  });

  it("returns undefined for an unknown setting", () => {
    const registry = buildRegistry();
    const section = findSection(registry, "general")!;
    expect(findSetting(section, "nope")).toBeUndefined();
  });
});

describe("createSettingsRegistry", () => {
  it("preserves section and setting order", () => {
    const registry = buildRegistry();
    expect(registry.sections.map((s) => s.id)).toEqual(["general", "appearance", "providers"]);
    expect(registry.sections[0]!.settings.map((s) => s.id)).toEqual([
      "enable-text-threads",
      "enable-folder-threads",
    ]);
  });

  it("rejects a duplicate section id", () => {
    expect(() =>
      createSettingsRegistry({
        sections: [
          {
            id: "general",
            label: "General",
            scope: "app" as SettingsScope,
            keywords: "",
            settings: [],
          },
          {
            id: "general",
            label: "General 2",
            scope: "app" as SettingsScope,
            keywords: "",
            settings: [],
          },
        ],
      }),
    ).toThrow();
  });

  it("rejects a duplicate setting id within a section", () => {
    expect(() =>
      createSettingsRegistry({
        sections: [
          {
            id: "general",
            label: "General",
            scope: "app" as SettingsScope,
            keywords: "",
            settings: [
              {
                id: settingId("enable-text-threads"),
                label: "Enable text threads",
                scope: "app",
                keywords: "",
              },
              {
                id: settingId("enable-text-threads"),
                label: "Enable text threads 2",
                scope: "app",
                keywords: "",
              },
            ],
          },
        ],
      }),
    ).toThrow();
  });
});
