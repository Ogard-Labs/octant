import { describe, expect, it } from "vitest";
import {
  createAppearanceStore,
  DEFAULT_APPEARANCE,
  keepsWallpaper,
  parseAppearancePreferences,
} from "./AppearanceStore";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    async getItem(key: string) {
      return map.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      map.set(key, value);
    },
    async deleteItem(key: string) {
      map.delete(key);
    },
  };
}

describe("AppearanceStore", () => {
  it("keeps separate phone and rail choices and the preferred sidebar width on this device", async () => {
    const storage = memoryStorage();
    const store = createAppearanceStore(storage);
    const navigation = {
      phone: ["todos", "activity", "inbox"],
      rail: ["settings", "threads", "activity", "prs", "todos"],
      sidebarWidth: 470,
    } as const;
    await store.setNavigation(navigation);
    await store.setThreadDensity("compact");
    expect((await createAppearanceStore(storage).load()).navigation).toEqual(navigation);
  });

  it("drops unknown and duplicate shortcuts and handles empty or oversized bars", () => {
    const preferences = parseAppearancePreferences(
      JSON.stringify({
        navigation: {
          phone: ["bots", "inbox", "inbox", "activity", "todos", "settings", "threads"],
          rail: ["other"],
          sidebarWidth: "450",
        },
      }),
    );
    expect(preferences.navigation).toEqual({ phone: ["inbox", "activity", "todos", "settings"] });
  });

  it("remembers only the selected pairing and keeps the local style when disconnected", async () => {
    const storage = memoryStorage();
    const store = createAppearanceStore(storage);
    await store.setAccentStyle("mono");
    await store.setThemeSource("pairing");
    await store.setColorSchemePreference("dark");
    expect((await createAppearanceStore(storage).load()).themeSource).toBe("pairing");
    await store.setThemeSource(undefined);
    const local = await store.load();
    expect(local.themeSource).toBeUndefined();
    expect(local.accentStyle).toBe("mono");
    expect(local.colorSchemePreference).toBe("dark");
  });

  it("starts a fresh install on the plain page with the effect off", () => {
    expect(DEFAULT_APPEARANCE.picture).toBe("plain");
    expect(DEFAULT_APPEARANCE.effect).toEqual({ kind: "none", cell: 4, levels: 4 });
  });

  it("replays saved backgrounds from before pictures as the ground they showed", () => {
    const parse = (backgroundMode: string, extra: object = {}) =>
      parseAppearancePreferences(JSON.stringify({ backgroundMode, ...extra }));
    expect(parse("code-gradient").picture).toBe("plain");
    expect(parse("atmosphere").picture).toBe("atmosphere");
    const custom = parse("custom", { customImageUri: "file:///a.jpg" });
    expect(custom.picture).toBe("custom");
    expect(custom.customImageUri).toBe("file:///a.jpg");
    expect(parse("custom").picture).toBe("plain");
  });

  it("clamps saved effect dials and ignores unknown effect kinds", () => {
    const parsed = parseAppearancePreferences(
      JSON.stringify({ picture: "soft-sunset", effect: { kind: "dither", cell: 40, levels: 1 } }),
    );
    expect(parsed.picture).toBe("soft-sunset");
    expect(parsed.effect).toEqual({ kind: "dither", cell: 16, levels: 2 });
    const odd = parseAppearancePreferences(
      JSON.stringify({ picture: "soft-glow", effect: { kind: "sparkle" } }),
    );
    expect(odd.effect.kind).toBe("none");
    const ascii = parseAppearancePreferences(
      JSON.stringify({ picture: "soft-glow", effect: { kind: "ascii", cell: 3, levels: 4 } }),
    );
    expect(ascii.effect).toEqual({ kind: "ascii", cell: 10, levels: 4 });
  });

  it("keeps the picture and effect across a save and load", async () => {
    const store = createAppearanceStore(memoryStorage());
    await store.setPicture("soft-graphite");
    const next = await store.setEffect({ kind: "dither", cell: 8, levels: 6 });
    expect(next.picture).toBe("soft-graphite");
    expect(await store.load()).toEqual(next);
  });

  it("defaults to Soft glow, system theme, and glass surfaces", () => {
    expect(parseAppearancePreferences(null)).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearancePreferences("{")).toEqual(DEFAULT_APPEARANCE);
    expect(DEFAULT_APPEARANCE.colorSchemePreference).toBe("system");
    expect(DEFAULT_APPEARANCE.surfaceStyle).toBe("glass");
  });

  it("reads saved prefs that never chose a theme, surface, or accent as system, glass, and colour", () => {
    expect(parseAppearancePreferences(JSON.stringify({ backgroundMode: "code-gradient" }))).toEqual(
      {
        picture: "plain",
        effect: DEFAULT_APPEARANCE.effect,
        colorSchemePreference: "system",
        surfaceStyle: "glass",
        accentStyle: "colour",
        threadArrangement: "status",
        threadDensity: "comfortable",
      },
    );
  });

  it("persists local theme preset choices and omits default system preset", async () => {
    const storage = memoryStorage();
    const store = createAppearanceStore(storage);
    const ink = await store.setThemePresetId("ink");
    expect(ink.themePresetId).toBe("ink");
    expect((await createAppearanceStore(storage).load()).themePresetId).toBe("ink");
    const back = await store.setThemePresetId("system");
    expect(back.themePresetId).toBeUndefined();
    expect((await createAppearanceStore(storage).load()).themePresetId).toBeUndefined();
    // Unknown or single-mode preset IDs fall back to default.
    expect(
      parseAppearancePreferences(JSON.stringify({ themePresetId: "unknown" })).themePresetId,
    ).toBeUndefined();
    expect(
      parseAppearancePreferences(JSON.stringify({ themePresetId: "dark" })).themePresetId,
    ).toBeUndefined();
  });

  it("persists accent style independently of theme and surface", async () => {
    const store = createAppearanceStore(memoryStorage());
    const mono = await store.setAccentStyle("mono");
    expect(mono.accentStyle).toBe("mono");
    expect((await store.load()).accentStyle).toBe("mono");
    const dark = await store.setColorSchemePreference("dark");
    expect(dark.accentStyle).toBe("mono");
    const back = await store.setAccentStyle("colour");
    expect(back.accentStyle).toBe("colour");
    expect(back.colorSchemePreference).toBe("dark");
  });

  it("persists surface style independently of wallpaper and theme", async () => {
    const store = createAppearanceStore(memoryStorage());
    const flat = await store.setSurfaceStyle("flat");
    expect(flat.surfaceStyle).toBe("flat");
    expect(flat.colorSchemePreference).toBe("system");

    const dark = await store.setColorSchemePreference("dark");
    expect(dark.surfaceStyle).toBe("flat");
    expect(dark.colorSchemePreference).toBe("dark");

    const withImage = await store.saveCustomImage("data:image/png;base64,abc");
    expect(withImage.surfaceStyle).toBe("flat");
    expect(withImage.picture).toBe("custom");

    const cleared = await store.clearCustomImage();
    expect(cleared.surfaceStyle).toBe("flat");
    expect(cleared.picture).toBe("plain");
  });

  it("persists theme preference independently of wallpaper", async () => {
    const store = createAppearanceStore(memoryStorage());
    const dark = await store.setColorSchemePreference("dark");
    expect(dark.colorSchemePreference).toBe("dark");
    expect(dark.picture).toBe("plain");

    const withImage = await store.saveCustomImage("data:image/png;base64,abc");
    expect(withImage.colorSchemePreference).toBe("dark");
    expect(withImage.picture).toBe("custom");

    const cleared = await store.clearCustomImage();
    expect(cleared.colorSchemePreference).toBe("dark");
    expect(cleared.picture).toBe("plain");
    expect(await store.load()).toEqual(cleared);
  });

  it("keeps the last requested background mode when writes overlap", async () => {
    const inner = memoryStorage();
    let releaseFirstGet: (() => void) | undefined;
    let getCount = 0;
    const store = createAppearanceStore({
      async getItem(key) {
        getCount += 1;
        if (getCount === 1) {
          await new Promise<void>((resolve) => {
            releaseFirstGet = resolve;
          });
        }
        return inner.getItem(key);
      },
      setItem: inner.setItem,
      deleteItem: inner.deleteItem,
    });

    const first = store.setPicture("atmosphere");
    const second = store.setPicture("plain");
    await Promise.resolve();
    expect(getCount).toBe(1);
    expect(releaseFirstGet).toBeDefined();
    releaseFirstGet?.();
    await Promise.all([first, second]);
    expect(await store.load()).toEqual({
      picture: "plain",
      effect: DEFAULT_APPEARANCE.effect,
      colorSchemePreference: "system",
      surfaceStyle: "glass",
      accentStyle: "colour",
      threadArrangement: "status",
      threadDensity: "comfortable",
    });
  });

  it("persists the opt-in atmosphere background independently of theme", async () => {
    const store = createAppearanceStore(memoryStorage());
    const atmosphere = await store.setPicture("atmosphere");
    expect(atmosphere.picture).toBe("atmosphere");
    expect(atmosphere.surfaceStyle).toBe("glass");
    expect(await store.load()).toEqual(atmosphere);

    const dark = await store.setColorSchemePreference("dark");
    expect(dark.picture).toBe("atmosphere");

    const canvas = await store.setPicture("plain");
    expect(canvas.picture).toBe("plain");
    expect(canvas.colorSchemePreference).toBe("dark");
  });

  it("persists and clears a custom background image", async () => {
    const store = createAppearanceStore(memoryStorage());
    const withImage = await store.saveCustomImage("data:image/png;base64,abc");
    expect(withImage.picture).toBe("custom");
    expect(withImage.customImageUri).toBe("data:image/png;base64,abc");
    expect(await store.load()).toEqual(withImage);

    const cleared = await store.clearCustomImage();
    expect(cleared).toEqual({
      picture: "plain",
      effect: DEFAULT_APPEARANCE.effect,
      colorSchemePreference: "system",
      surfaceStyle: "glass",
      accentStyle: "colour",
      threadArrangement: "status",
      threadDensity: "comfortable",
    });
    expect(await store.load()).toEqual(cleared);
  });

  it("saves, applies, switches, and deletes custom themes with patterns and new effects", async () => {
    const store = createAppearanceStore(memoryStorage());
    const saved = await store.saveCustomTheme({
      id: "custom-aurora-grid",
      name: "  Midnight Blueprint  ",
      surfaceTone: "midnight",
      accent: "turquoise",
      tintStrength: "rich",
      surfaceStyle: "flat",
      picture: "pattern-grid",
      effect: { kind: "halftone", cell: 6, levels: 4 },
    });
    expect(saved.activeCustomThemeId).toBe("custom-aurora-grid");
    expect(saved.customThemes).toHaveLength(1);
    expect(saved.customThemes?.[0]?.name).toBe("Midnight Blueprint");
    expect(saved.picture).toBe("pattern-grid");
    expect(saved.effect).toEqual({ kind: "halftone", cell: 6, levels: 4 });
    expect(saved.surfaceStyle).toBe("flat");

    const reloaded = await store.load();
    expect(reloaded).toEqual(saved);

    const switchedPreset = await store.setThemePresetId("aurora");
    expect(switchedPreset.themePresetId).toBe("aurora");
    expect(switchedPreset.activeCustomThemeId).toBeUndefined();
    expect(switchedPreset.customThemes).toHaveLength(1);

    const reapplied = await store.selectCustomTheme("custom-aurora-grid");
    expect(reapplied.activeCustomThemeId).toBe("custom-aurora-grid");
    expect(reapplied.picture).toBe("pattern-grid");
    expect(reapplied.effect.kind).toBe("halftone");

    const afterDelete = await store.deleteCustomTheme("custom-aurora-grid");
    expect(afterDelete.customThemes).toBeUndefined();
    expect(afterDelete.activeCustomThemeId).toBeUndefined();
  });

  it("parses new procedural patterns and halftone/scanlines effects cleanly", () => {
    const parsed = parseAppearancePreferences(
      JSON.stringify({
        picture: "pattern-topo",
        effect: { kind: "scanlines", cell: 5, levels: 4 },
        themePresetId: "cobalt",
      }),
    );
    expect(parsed.picture).toBe("pattern-topo");
    expect(parsed.effect).toEqual({ kind: "scanlines", cell: 5, levels: 4 });
    expect(parsed.themePresetId).toBe("cobalt");
  });
});

describe("wallpaper survival", () => {
  it("falls back to the plain page when the stored photo file is gone", async () => {
    const storage = memoryStorage();
    const present = createAppearanceStore(storage, { fileExists: async () => true });
    await present.saveCustomImage("file:///docs/background.jpg");
    expect((await present.load()).customImageUri).toBe("file:///docs/background.jpg");

    const missing = createAppearanceStore(storage, { fileExists: async () => false });
    expect(await missing.load()).toEqual({
      picture: "plain",
      effect: DEFAULT_APPEARANCE.effect,
      colorSchemePreference: "system",
      surfaceStyle: "glass",
      accentStyle: "colour",
      threadArrangement: "status",
      threadDensity: "comfortable",
    });
  });

  it("keeps inline photos without asking the file system", async () => {
    const fileExists = async () => false;
    expect(await keepsWallpaper("data:image/png;base64,AAAA", { fileExists })).toBe(true);
    expect(
      await keepsWallpaper("file:///x.jpg", {
        fileExists: async () => Promise.reject(new Error("io")),
      }),
    ).toBe(false);
  });
});

describe("wallpaper copies on disk", () => {
  function storeWithRemovals() {
    const removed: string[] = [];
    const store = createAppearanceStore(memoryStorage(), {
      removeFile: async (uri) => {
        removed.push(uri);
      },
    });
    return { store, removed };
  }

  it("deletes the previous copy when a new photo replaces it", async () => {
    const { store, removed } = storeWithRemovals();
    await store.saveCustomImage("file:///docs/background-1.jpg");
    expect(removed).toEqual([]);
    await store.saveCustomImage("file:///docs/background-2.jpg");
    expect(removed).toEqual(["file:///docs/background-1.jpg"]);
  });

  it("deletes the copy when the photo is removed or another picture is chosen", async () => {
    const { store, removed } = storeWithRemovals();
    await store.saveCustomImage("file:///docs/background-1.jpg");
    await store.clearCustomImage();
    await store.saveCustomImage("file:///docs/background-2.jpg");
    await store.setPicture("atmosphere");
    expect(removed).toEqual(["file:///docs/background-1.jpg", "file:///docs/background-2.jpg"]);
  });

  it("keeps the copy that is still the wallpaper", async () => {
    const { store, removed } = storeWithRemovals();
    await store.saveCustomImage("file:///docs/background-1.jpg");
    await store.setColorSchemePreference("dark");
    expect(removed).toEqual([]);
  });

  it("still saves when deleting the old copy fails", async () => {
    const store = createAppearanceStore(memoryStorage(), {
      removeFile: async () => Promise.reject(new Error("io")),
    });
    await store.saveCustomImage("file:///docs/background-1.jpg");
    const next = await store.saveCustomImage("file:///docs/background-2.jpg");
    expect(next.customImageUri).toBe("file:///docs/background-2.jpg");
    expect((await store.load()).customImageUri).toBe("file:///docs/background-2.jpg");
  });
});

it("keeps the chosen thread view after restarting and ignores unknown arrangements", async () => {
  const storage = memoryStorage();
  const store = createAppearanceStore(storage);
  await store.setThreadArrangement("projects");
  await store.setAccentStyle("mono");
  expect((await createAppearanceStore(storage).load()).threadArrangement).toBe("projects");
  expect(parseAppearancePreferences('{"threadArrangement":"other"}').threadArrangement).toBe(
    "status",
  );
});

it("opens the list on a device that stored the retired Activity arrangement", async () => {
  const key = "appearance.preferences.v1";
  const storage = memoryStorage();
  await storage.setItem(
    key,
    JSON.stringify({ threadArrangement: "activity", threadDensity: "compact" }),
  );
  const store = createAppearanceStore(storage);
  expect(await store.load()).toMatchObject({
    threadArrangement: "status",
    threadDensity: "compact",
  });
  // As with other retired values, the next save of any choice stores the list.
  await store.setThreadDensity("spacious");
  expect(await storage.getItem(key)).toContain('"threadArrangement":"status"');
});

it("remembers thread density on this device without overwriting the chosen view", async () => {
  const storage = memoryStorage();
  const store = createAppearanceStore(storage);
  await Promise.all([store.setThreadDensity("compact"), store.setThreadArrangement("projects")]);
  expect(await createAppearanceStore(storage).load()).toMatchObject({
    threadDensity: "compact",
    threadArrangement: "projects",
  });
  await store.setThreadDensity("spacious");
  expect((await store.load()).threadDensity).toBe("spacious");
  expect((await createAppearanceStore(memoryStorage()).load()).threadDensity).toBe("comfortable");
  expect(parseAppearancePreferences('{"threadDensity":"unknown"}').threadDensity).toBe(
    "comfortable",
  );
});

it("keeps Activity sections on this device and never hides decisions", async () => {
  const storage = memoryStorage();
  await createAppearanceStore(storage).setHiddenActivity(["finished", "recent"]);
  expect((await createAppearanceStore(storage).load()).hiddenActivity).toEqual([
    "finished",
    "recent",
  ]);
  expect(
    parseAppearancePreferences(
      JSON.stringify({ hiddenActivity: ["asking", "working", "unknown", "working"] }),
    ).hiddenActivity,
  ).toEqual(["working"]);
});
