import type {
  BrowserProfileSummary,
  BrowserProfilesResult,
} from "@octant/contracts/browser-profiles";
import { describe, expect, it, vi } from "vitest";
import { importBrowserCookies } from "./browserCookieImport";
import { rememberCookieImport, rememberedCookieImport } from "./cookieImportMemory";

const personal: BrowserProfileSummary = {
  profile: { kind: "personal" },
  label: "Personal",
  sizeBytes: 0,
};
const fromChrome = {
  browser: "chrome",
  browserLabel: "Google Chrome",
  sourceProfile: "Default",
  sourceProfileLabel: "Person 1",
} as const;

function answering(result: BrowserProfilesResult) {
  const manageProfiles = vi.fn(async () => result);
  return { client: { manageProfiles }, manageProfiles };
}

const imported = (extra: object = {}): BrowserProfilesResult => ({
  kind: "browser-cookies-imported",
  profile: { kind: "personal" },
  browser: "chrome",
  sourceProfile: "Default",
  imported: 41,
  skipped: 3,
  ...extra,
});

describe("importBrowserCookies", () => {
  it("imports a whole browser profile, says what arrived and remembers the source to repeat", async () => {
    const host = answering(imported());

    await expect(
      importBrowserCookies({ client: host.client, into: personal, ...fromChrome }),
    ).resolves.toEqual({
      kind: "finished",
      imported: true,
      outcome: "Imported 41 cookies from Google Chrome into Personal (3 left behind).",
    });
    expect(host.manageProfiles).toHaveBeenCalledWith({
      kind: "import-cookies",
      profile: { kind: "personal" },
      browser: "chrome",
      sourceProfile: "Default",
    });
    expect(rememberedCookieImport({ kind: "personal" })).toEqual({ ...fromChrome, whole: true });
  });

  it("remembers a one-site import's browser and profile, and never the site", async () => {
    const host = answering(imported({ imported: 4, skipped: 0, siteOnly: true }));

    await expect(
      importBrowserCookies({
        client: host.client,
        into: personal,
        ...fromChrome,
        site: "github.com",
      }),
    ).resolves.toMatchObject({
      outcome: "Imported 4 cookies for that site from Google Chrome into Personal.",
    });
    expect(host.manageProfiles).toHaveBeenCalledWith(
      expect.objectContaining({ site: "github.com" }),
    );
    expect(rememberedCookieImport({ kind: "personal" })).toEqual({ ...fromChrome, whole: false });
    expect(globalThis.localStorage.getItem("octant:browser-cookie-import")).not.toContain(
      "github.com",
    );
  });

  it("leaves Full Disk Access to the dialog that explains it", async () => {
    const host = answering({
      kind: "browser-profiles-refused",
      reason: "full-disk-access-required",
      message: "Safari's cookies need Full Disk Access.",
    });

    await expect(
      importBrowserCookies({ client: host.client, into: personal, ...fromChrome }),
    ).resolves.toEqual({ kind: "full-disk-access-required" });
    expect(rememberedCookieImport({ kind: "personal" })).toBeUndefined();
  });

  it("says the host's own sentence for a refusal and keeps what it remembered", async () => {
    rememberCookieImport({ kind: "personal" }, { ...fromChrome, whole: true });
    const host = answering({
      kind: "browser-profiles-refused",
      reason: "keychain-refused",
      message: "macOS did not allow Octant to read the browser's cookie key.",
    });

    await expect(
      importBrowserCookies({ client: host.client, into: personal, ...fromChrome }),
    ).resolves.toEqual({
      kind: "finished",
      imported: false,
      outcome: "macOS did not allow Octant to read the browser's cookie key.",
    });
    expect(rememberedCookieImport({ kind: "personal" })).toEqual({ ...fromChrome, whole: true });
  });

  it("forgets a remembered source that is no longer on this Mac", async () => {
    rememberCookieImport({ kind: "personal" }, { ...fromChrome, whole: true });
    const host = answering({
      kind: "browser-profiles-refused",
      reason: "source-not-found",
      message: "That browser profile is not on this Mac.",
    });

    await expect(
      importBrowserCookies({ client: host.client, into: personal, ...fromChrome }),
    ).resolves.toMatchObject({
      imported: false,
      outcome: "That browser profile is not on this Mac.",
    });
    expect(rememberedCookieImport({ kind: "personal" })).toBeUndefined();
  });

  it("says nothing was imported when the host cannot be asked", async () => {
    const manageProfiles = vi.fn(async () => {
      throw new Error("disconnected");
    });

    await expect(
      importBrowserCookies({ client: { manageProfiles }, into: personal, ...fromChrome }),
    ).resolves.toEqual({ kind: "finished", imported: false, outcome: "Nothing was imported." });
    await expect(
      importBrowserCookies({ client: {}, into: personal, ...fromChrome }),
    ).resolves.toEqual({ kind: "finished", imported: false, outcome: "Nothing was imported." });
  });
});
