import { describe, expect, it } from "vitest";
import { isNavigatorManagedSetting, navigatorManagedSettings } from "./navigatorSettingsPolicy";
import { defaultShellSettings } from "./shellPolicy";

describe("the settings Navigator may manage", () => {
  it("shows how the app looks and behaves, with a value for every setting it may change", () => {
    const shown = navigatorManagedSettings({ ...defaultShellSettings(), streamReplies: false });

    expect(shown.streamReplies).toBe(false);
    expect(isNavigatorManagedSetting("botsEnabled")).toBe(false);
    expect(shown).not.toHaveProperty("botsEnabled");
    expect(Object.keys(shown)).toContain("transcriptTextSize");
    expect(Object.values(shown).every((value) => value !== undefined)).toBe(true);
  });

  it("shows the settle rules beside the main switch, so a reset of one reaches the other", () => {
    expect(isNavigatorManagedSetting("putAwayThreadsWhenDone")).toBe(true);
    expect(isNavigatorManagedSetting("threadSettleRules")).toBe(true);
    const shown = navigatorManagedSettings(defaultShellSettings());
    expect(shown.putAwayThreadsWhenDone).toBe(true);
    expect(shown.threadSettleRules).toEqual({ afterInactiveDays: 7 });
  });

  it("leaves out the removed Thread filter setting, which nothing reads, while its stored field stays", () => {
    expect(isNavigatorManagedSetting("sidebarSearchPresentation")).toBe(false);
    const shown = navigatorManagedSettings(defaultShellSettings());
    expect(Object.keys(shown)).not.toContain("sidebarSearchPresentation");
    expect(defaultShellSettings().sidebarSearchPresentation).toBe("icon");
  });

  it("leaves out the removed count tiles switch, which nothing reads, while its stored field stays", () => {
    expect(isNavigatorManagedSetting("sidebarCountTiles")).toBe(false);
    const shown = navigatorManagedSettings(defaultShellSettings());
    expect(Object.keys(shown)).not.toContain("sidebarCountTiles");
    expect(defaultShellSettings().sidebarCountTiles).toBe(true);
  });

  it("lets Navigator turn the thread list's headings on and off, as it does the sidebar's other look settings", () => {
    expect(isNavigatorManagedSetting("sidebarListHeadings")).toBe(true);
    const shown = navigatorManagedSettings({
      ...defaultShellSettings(),
      sidebarListHeadings: true,
    });
    expect(shown.sidebarListHeadings).toBe(true);
  });

  it("keeps grants, agent limits, provider launch settings, the profile, and its own model out of reach", () => {
    for (const key of [
      "rememberedBrowserOrigins",
      "agentBrowserDownloads",
      "providerCredentialPassThrough",
      "providerTelemetry",
      "agentRoutinesStartActiveAtFullAccess",
      "agentInThreadRoutinesWaitForCard",
      "fullAccessToolStepsPerTurn",
      "toolStepsPerTurn",
      "siblingThreadReadsPerTurn",
      "pairedDeviceLifetime",
      "computerUse",
      "textThreadsEnabled",
      "updateChannel",
      "userProfile",
      "navigatorAssistant",
      "notASetting",
    ]) {
      expect(isNavigatorManagedSetting(key)).toBe(false);
    }
    const shown = navigatorManagedSettings(defaultShellSettings());
    expect(Object.keys(shown)).not.toContain("userProfile");
  });
});
