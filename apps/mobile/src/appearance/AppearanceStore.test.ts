import { describe, expect, it } from "vitest";
import {
  createAppearanceStore,
  DEFAULT_APPEARANCE,
  keepsWallpaper,
  MAX_CUSTOM_THEMES,
  parseAppearancePreferences,
} from "./AppearanceStore";
import type { MobileCustomTheme } from "../../design-system";

function customTheme(id: string, more: Partial<MobileCustomTheme> = {}): MobileCustomTheme {
  return {
    id,
    name: id,
    surfaceTone: "midnight",
    accent: "turquoise",
    tintStrength: "rich",
    surfaceStyle: "flat",
    picture: "pattern-grid",
    effect: { kind: "halftone", cell: 6, levels: 4 },
    ...more,
  };
}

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

  it("starts a fresh install on the landscape the desktop starts with, with the effect off", () => {
    expect(DEFAULT_APPEARANCE.picture).toBe("landscape-ridges");
    expect(DEFAULT_APPEARANCE.effect).toEqual({ kind: "none", cell: 4, levels: 4 });
  });

  it("takes a plain page saved before there were landscapes for no choice, and one saved since for a choice", async () => {
    const storage = memoryStorage();
    const key = "appearance.preferences.v1";
    const before = { picture: "plain", colorSchemePreference: "dark" };
    await storage.setItem(key, JSON.stringify(before));
    const store = createAppearanceStore(storage);
    expect((await store.load()).picture).toBe("landscape-ridges");

    await store.setPicture("plain");
    const later = createAppearanceStore(storage);
    expect((await later.load()).picture).toBe("plain");
    await later.setThreadDensity("compact");
    expect((await createAppearanceStore(storage).load()).picture).toBe("plain");

    // A background picked back then was a choice, and stays.
    await storage.setItem(key, JSON.stringify({ ...before, picture: "pattern-topo" }));
    expect((await store.load()).picture).toBe("pattern-topo");
  });

  it("leaves a theme the person made on the plain page it was made with", async () => {
    const storage = memoryStorage();
    const mine = customTheme("mine", { picture: "plain" });
    await storage.setItem(
      "appearance.preferences.v1",
      JSON.stringify({
        picture: "plain",
        customThemes: [mine],
        activeCustomThemeId: "mine",
        ownLook: { picture: "plain" },
      }),
    );
    const store = createAppearanceStore(storage);
    expect((await store.load()).picture).toBe("plain");
    // The look they left for it was the one every phone had.
    expect((await store.deleteCustomTheme("mine")).picture).toBe("landscape-ridges");
  });

  it("replays saved backgrounds from before pictures as the ground they showed", () => {
    const parse = (backgroundMode: string, extra: object = {}) =>
      parseAppearancePreferences(JSON.stringify({ backgroundMode, ...extra }));
    expect(parse("code-gradient").picture).toBe(DEFAULT_APPEARANCE.picture);
    expect(parse("atmosphere").picture).toBe("atmosphere");
    const custom = parse("custom", { customImageUri: "file:///a.jpg" });
    expect(custom.picture).toBe("custom");
    expect(custom.customImageUri).toBe("file:///a.jpg");
    expect(parse("custom").picture).toBe(DEFAULT_APPEARANCE.picture);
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

  it("defaults to the system's light or dark, and glass surfaces", () => {
    expect(parseAppearancePreferences(null)).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearancePreferences("{")).toEqual(DEFAULT_APPEARANCE);
    expect(DEFAULT_APPEARANCE.colorSchemePreference).toBe("system");
    expect(DEFAULT_APPEARANCE.surfaceStyle).toBe("glass");
  });

  it("reads saved prefs that never chose a theme, surface, or accent as system, glass, and colour", () => {
    expect(parseAppearancePreferences(JSON.stringify({ backgroundMode: "code-gradient" }))).toEqual(
      {
        picture: DEFAULT_APPEARANCE.picture,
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
    // Unknown, retired, or single-mode preset IDs fall back to default.
    expect(
      parseAppearancePreferences(JSON.stringify({ themePresetId: "unknown" })).themePresetId,
    ).toBeUndefined();
    expect(
      parseAppearancePreferences(JSON.stringify({ themePresetId: "pride" })).themePresetId,
    ).toBeUndefined();
    expect(
      parseAppearancePreferences(JSON.stringify({ themePresetId: "norway" })).themePresetId,
    ).toBeUndefined();
    expect(
      parseAppearancePreferences(JSON.stringify({ themePresetId: "titanium" })).themePresetId,
    ).toBeUndefined();
    expect(
      parseAppearancePreferences(JSON.stringify({ themePresetId: "violet" })).themePresetId,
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
    expect(cleared.picture).toBe(DEFAULT_APPEARANCE.picture);
  });

  it("persists theme preference independently of wallpaper", async () => {
    const store = createAppearanceStore(memoryStorage());
    const dark = await store.setColorSchemePreference("dark");
    expect(dark.colorSchemePreference).toBe("dark");
    expect(dark.picture).toBe(DEFAULT_APPEARANCE.picture);

    const withImage = await store.saveCustomImage("data:image/png;base64,abc");
    expect(withImage.colorSchemePreference).toBe("dark");
    expect(withImage.picture).toBe("custom");

    const cleared = await store.clearCustomImage();
    expect(cleared.colorSchemePreference).toBe("dark");
    expect(cleared.picture).toBe(DEFAULT_APPEARANCE.picture);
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
      picture: DEFAULT_APPEARANCE.picture,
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

describe("a theme that brings its own look", () => {
  const mine = {
    picture: "soft-sunset",
    effect: { kind: "dither", cell: 8, levels: 6 },
    surfaceStyle: "flat",
    accentStyle: "mono",
  } as const;

  async function storeWithMyLook() {
    const storage = memoryStorage();
    const store = createAppearanceStore(storage);
    await store.setPicture(mine.picture);
    await store.setEffect(mine.effect);
    await store.setSurfaceStyle(mine.surfaceStyle);
    await store.setAccentStyle(mine.accentStyle);
    return { storage, store };
  }

  it("puts the person's own look back when they leave it for one that is only colours", async () => {
    const { storage, store } = await storeWithMyLook();
    const horizon = await store.setThemePresetId("horizon");
    expect(horizon.picture).toBe("pattern-horizon");
    // The look set aside outlives a restart.
    const later = createAppearanceStore(storage);
    expect(await later.setThemePresetId("carbon")).toMatchObject({
      ...mine,
      themePresetId: "carbon",
    });

    await later.saveCustomTheme(customTheme("mine", { surfaceStyle: "glass" }));
    await later.setThemePresetId("horizon");
    const back = await later.setThemePresetId("system");
    expect(back).toMatchObject(mine);
    expect(back.ownLook).toBeUndefined();
  });

  it("puts the look back when the theme in use is deleted, and leaves it when another is", async () => {
    const { store } = await storeWithMyLook();
    await store.saveCustomTheme(customTheme("first"));
    await store.saveCustomTheme(customTheme("second", { picture: "pattern-dots" }));
    expect((await store.deleteCustomTheme("first")).picture).toBe("pattern-dots");
    expect(await store.deleteCustomTheme("second")).toMatchObject(mine);
  });

  it("goes back to the theme under a deleted one with that theme's own background", async () => {
    const { store } = await storeWithMyLook();
    await store.setThemePresetId("horizon");
    await store.saveCustomTheme(customTheme("mine"));
    const under = await store.deleteCustomTheme("mine");
    expect(under.picture).toBe("pattern-horizon");
    expect(await store.setThemePresetId("system")).toMatchObject(mine);
  });

  it("keeps what the person changes while the theme is on", async () => {
    const { store } = await storeWithMyLook();
    await store.setThemePresetId("horizon");
    await store.setPicture("pattern-dots");
    expect(await store.setThemePresetId("system")).toMatchObject({
      ...mine,
      picture: "pattern-dots",
    });
  });

  it("brings the photo back after a theme with another background", async () => {
    const store = createAppearanceStore(memoryStorage());
    await store.saveCustomImage("data:image/png;base64,abc");
    await store.setThemePresetId("horizon");
    const back = await store.setThemePresetId("system");
    expect(back.picture).toBe("custom");
    expect(back.customImageUri).toBe("data:image/png;base64,abc");

    await store.setThemePresetId("horizon");
    await store.clearCustomImage();
    expect((await store.setThemePresetId("system")).picture).toBe(DEFAULT_APPEARANCE.picture);
  });

  it("leaves the person's effect alone when they only resize the theme's", async () => {
    const store = createAppearanceStore(memoryStorage());
    await store.setPicture("soft-glow");
    const horizon = await store.setThemePresetId("horizon");
    const resized = await store.setEffect({ ...horizon.effect, cell: horizon.effect.cell + 2 });
    expect(resized.effect).toEqual({ ...horizon.effect, cell: horizon.effect.cell + 2 });
    expect(await store.setThemePresetId("system")).toMatchObject({
      picture: "soft-glow",
      effect: { kind: "none" },
    });

    // Another effect is a choice of their own, and so is its size.
    await store.setThemePresetId("horizon");
    await store.setEffect({ kind: "halftone", cell: 5, levels: 4 });
    await store.setEffect({ kind: "halftone", cell: 9, levels: 4 });
    expect((await store.setThemePresetId("system")).effect).toMatchObject({
      kind: "halftone",
      cell: 9,
    });
  });

  it("keeps what was not the theme's when it was saved before looks were set aside", async () => {
    const storage = memoryStorage();
    const theirs = { picture: "soft-sunset", accentStyle: "mono", surfaceStyle: "flat" };
    await storage.setItem(
      "appearance.preferences.v1",
      JSON.stringify({ themePresetId: "forest", ...theirs }),
    );
    expect(await createAppearanceStore(storage).setThemePresetId("system")).toMatchObject(theirs);
  });

  it("starts from the default look when a theme was saved before looks were set aside", async () => {
    const storage = memoryStorage();
    await storage.setItem(
      "appearance.preferences.v1",
      JSON.stringify({ themePresetId: "horizon", picture: "pattern-horizon" }),
    );
    expect((await createAppearanceStore(storage).setThemePresetId("system")).picture).toBe(
      DEFAULT_APPEARANCE.picture,
    );
  });
});

describe("the themes a person made", () => {
  it("refuses one more than the phone keeps and deletes none to make room", async () => {
    const store = createAppearanceStore(memoryStorage());
    for (let index = 0; index < MAX_CUSTOM_THEMES; index += 1) {
      await store.saveCustomTheme(customTheme(`theme-${index}`));
    }
    await expect(store.saveCustomTheme(customTheme("one-more"))).rejects.toThrow(
      String(MAX_CUSTOM_THEMES),
    );
    const kept = (await store.load()).customThemes ?? [];
    expect(kept).toHaveLength(MAX_CUSTOM_THEMES);
    expect(kept.some((theme) => theme.id === "theme-0")).toBe(true);
  });

  it("keeps an edited theme where it stood", async () => {
    const store = createAppearanceStore(memoryStorage());
    for (const id of ["a", "b", "c"]) await store.saveCustomTheme(customTheme(id));
    const next = await store.saveCustomTheme(customTheme("a", { name: "Renamed" }));
    expect(next.customThemes?.map((theme) => theme.name)).toEqual(["c", "b", "Renamed"]);
    expect(next.activeCustomThemeId).toBe("a");
  });
});

describe("wallpaper survival", () => {
  it("falls back to the landscape when the stored photo file is gone", async () => {
    const storage = memoryStorage();
    const present = createAppearanceStore(storage, { fileExists: async () => true });
    await present.saveCustomImage("file:///docs/background.jpg");
    expect((await present.load()).customImageUri).toBe("file:///docs/background.jpg");

    const missing = createAppearanceStore(storage, { fileExists: async () => false });
    expect(await missing.load()).toEqual({
      picture: DEFAULT_APPEARANCE.picture,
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

  it("deletes the copy only when the photo is removed", async () => {
    const { store, removed } = storeWithRemovals();
    await store.saveCustomImage("file:///docs/background-1.jpg");
    await store.setPicture("atmosphere");
    await store.setThemePresetId("horizon");
    await store.saveCustomTheme(customTheme("mine"));
    await store.setPicture("plain");
    expect(removed).toEqual([]);
    expect((await store.load()).customImageUri).toBe("file:///docs/background-1.jpg");

    const shown = await store.setPicture("custom");
    expect(shown.picture).toBe("custom");
    expect(shown.customImageUri).toBe("file:///docs/background-1.jpg");

    await store.clearCustomImage();
    expect(removed).toEqual(["file:///docs/background-1.jpg"]);
    expect((await store.setPicture("custom")).picture).toBe(DEFAULT_APPEARANCE.picture);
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
  expect(parseAppearancePreferences('{"threadArrangement":"folders"}').threadArrangement).toBe(
    "folders",
  );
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

it("keeps the screen and vibration choices on this device, off and on until chosen", async () => {
  const storage = memoryStorage();
  const fresh = await createAppearanceStore(storage).load();
  expect([fresh.keepScreenOn, fresh.vibrationOff]).toEqual([undefined, undefined]);

  await createAppearanceStore(storage).setGeneral({ keepScreenOn: true });
  await createAppearanceStore(storage).setGeneral({ vibrationOff: true });
  expect(await createAppearanceStore(storage).load()).toMatchObject({
    keepScreenOn: true,
    vibrationOff: true,
  });

  await createAppearanceStore(storage).setGeneral({ keepScreenOn: false });
  expect((await createAppearanceStore(storage).load()).keepScreenOn).toBeUndefined();
});

it("keeps the reading speed on this device and drops one it does not offer", async () => {
  const storage = memoryStorage();
  await createAppearanceStore(storage).setGeneral({ readingSpeed: 1.5 });
  expect((await createAppearanceStore(storage).load()).readingSpeed).toBe(1.5);
  await createAppearanceStore(storage).setGeneral({ readingSpeed: 1 });
  expect((await createAppearanceStore(storage).load()).readingSpeed).toBeUndefined();
  expect(
    parseAppearancePreferences(JSON.stringify({ readingSpeed: 40 })).readingSpeed,
  ).toBeUndefined();
});

it("keeps what Send does while a turn runs on this device, and steers unless told to queue", async () => {
  const storage = memoryStorage();
  expect((await createAppearanceStore(storage).load()).whileTurnRuns).toBeUndefined();
  await createAppearanceStore(storage).setGeneral({ whileTurnRuns: "queue" });
  expect((await createAppearanceStore(storage).load()).whileTurnRuns).toBe("queue");
  await createAppearanceStore(storage).setGeneral({ whileTurnRuns: "steer" });
  expect((await createAppearanceStore(storage).load()).whileTurnRuns).toBeUndefined();
});

it("keeps the three text sizes on this device and drops one it does not offer", async () => {
  const storage = memoryStorage();
  await createAppearanceStore(storage).setGeneral({ interfaceTextSize: 1.2, codeTextSize: 0.85 });
  const kept = await createAppearanceStore(storage).load();
  expect(kept).toMatchObject({ interfaceTextSize: 1.2, codeTextSize: 0.85 });
  expect(kept.terminalTextSize).toBeUndefined();
  expect(
    parseAppearancePreferences(JSON.stringify({ interfaceTextSize: 2, terminalTextSize: 2 })),
  ).toMatchObject({ terminalTextSize: 2 });
  expect(
    parseAppearancePreferences(JSON.stringify({ interfaceTextSize: 2 })).interfaceTextSize,
  ).toBeUndefined();
});
