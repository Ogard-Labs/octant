import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_APP_BACKGROUND,
  DEFAULT_THEME_SETTINGS,
  decodeThemeCommand,
  LATER_BACKGROUNDS_MEDIA_TYPE,
  type AppBackground,
  type ThemeSettings,
} from "@octant/contracts/theme";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createThemeRouteHandler } from "./themeRoutes";

/** A host that holds `appBackground`, and what an Octant reads from it and saves to it. */
function hostWith(appBackground: AppBackground) {
  const authorities = new WindowAuthorityStore();
  const capability = randomBytes(32).toString("base64url");
  const windowId = "00000000-0000-4000-8000-000000000401" as never;
  authorities.register({ windowId, capability, now: 1_000 });
  let settings: ThemeSettings = { ...DEFAULT_THEME_SETTINGS, appBackground };
  const handle = createThemeRouteHandler({
    service: {
      bootstrap: () => ({ settings, version: 1 as never }),
      execute: (input) => {
        settings = decodeThemeCommand(input).settings;
        return { kind: "theme-settings-replaced", settings, version: 1 as never };
      },
    },
    windowAuthorityStore: authorities,
    now: () => 1_001,
  });
  const ask = async (accept: string, path: string, init: RequestInit): Promise<ThemeSettings> => {
    const headers = { accept, "x-octant-window-capability": capability };
    const response = await handle(
      new Request(`http://127.0.0.1/api/theme/${path}`, { ...init, headers }),
    );
    expect(response?.status).toBe(200);
    return ((await response?.json()) as { readonly settings: ThemeSettings }).settings;
  };
  const octant = (accept: string) => ({
    read: () => ask(accept, "bootstrap", {}),
    save: (next: ThemeSettings) =>
      ask(accept, "commands", {
        method: "POST",
        body: JSON.stringify({ kind: "update-theme-settings", settings: next, expectedVersion: 1 }),
      }),
  });
  return {
    saved: () => settings.appBackground,
    newer: octant(LATER_BACKGROUNDS_MEDIA_TYPE),
    older: octant("*/*"),
  };
}

describe("theme routes", () => {
  it("requires authenticated loopback access and exposes bootstrap/commands", async () => {
    const authorities = new WindowAuthorityStore();
    const capability = randomBytes(32).toString("base64url");
    const windowId = "00000000-0000-4000-8000-000000000401" as never;
    authorities.register({ windowId, capability, now: 1_000 });
    const service = {
      bootstrap: () => ({ settings: DEFAULT_THEME_SETTINGS, version: 0 as never }),
      execute: () => ({
        kind: "theme-settings-replaced" as const,
        settings: DEFAULT_THEME_SETTINGS,
        version: 1 as never,
      }),
    };
    const handle = createThemeRouteHandler({
      service,
      windowAuthorityStore: authorities,
      now: () => 1_001,
    });
    expect((await handle(new Request("http://127.0.0.1/api/theme/bootstrap")))?.status).toBe(401);
    const response = await handle(
      new Request("http://127.0.0.1/api/theme/bootstrap", {
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({ version: 0, settings: { mode: "system" } });
  });

  it("answers an older Octant with a background it knows, and the saved one to one that asks", async () => {
    const pines: AppBackground = { ...DEFAULT_APP_BACKGROUND, scene: "pines" };
    const host = hostWith(pines);
    expect((await host.newer.read()).appBackground).toEqual(pines);
    const older = await host.older.read();
    expect(older).toEqual({
      ...DEFAULT_THEME_SETTINGS,
      appBackground: { ...pines, scene: "ridges" },
    });

    // What it saves of the rest is saved, and the background stays as it was.
    const dark = { ...older, mode: "dark" } as const;
    expect(await host.older.save(dark)).toEqual(dark);
    expect(host.saved()).toEqual(pines);
    expect(await host.newer.read()).toEqual({ ...dark, appBackground: pines });
  });

  it("saves a background an older Octant chose itself", async () => {
    const host = hostWith({ ...DEFAULT_APP_BACKGROUND, kind: "builtin", presetId: "tide" });
    const older = await host.older.read();
    expect(older.appBackground).toMatchObject({ kind: "builtin", presetId: "soft-glow" });
    const sunset = { ...older.appBackground, kind: "builtin", presetId: "soft-sunset" } as const;
    await host.older.save({ ...older, appBackground: sunset });
    expect(host.saved()).toEqual(sunset);
  });

  it("saves what one that asks sends, whatever it is, and answers with it", async () => {
    const host = hostWith({ ...DEFAULT_APP_BACKGROUND, scene: "orbit" });
    await host.newer.save(DEFAULT_THEME_SETTINGS);
    expect(host.saved()).toEqual(DEFAULT_APP_BACKGROUND);
    const clouds: AppBackground = { ...DEFAULT_APP_BACKGROUND, scene: "clouds" };
    const answer = await host.newer.save({ ...DEFAULT_THEME_SETTINGS, appBackground: clouds });
    expect(answer.appBackground).toEqual(clouds);
  });
});
