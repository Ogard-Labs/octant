import { describe, expect, it } from "vitest";
import {
  cookieImportSourceName,
  forgetCookieImport,
  rememberCookieImport,
  rememberedCookieImport,
  type RememberedCookieImport,
} from "./cookieImportMemory";

const projectId = "40000000-0000-4000-8000-000000000001" as never;
const chrome: RememberedCookieImport = {
  browser: "chrome",
  browserLabel: "Google Chrome",
  sourceProfile: "Default",
  sourceProfileLabel: "Person 1",
  whole: true,
};
const firefox: RememberedCookieImport = {
  browser: "firefox",
  browserLabel: "Firefox",
  sourceProfile: "Profiles/a.default",
  sourceProfileLabel: "default",
  whole: false,
};

describe("the cookie import memory", () => {
  it("remembers the last source of each Octant profile apart from the others", () => {
    expect(rememberedCookieImport({ kind: "personal" })).toBeUndefined();

    rememberCookieImport({ kind: "personal" }, chrome);
    rememberCookieImport({ kind: "project", projectId }, firefox);
    expect(rememberedCookieImport({ kind: "personal" })).toEqual(chrome);
    expect(rememberedCookieImport({ kind: "project", projectId })).toEqual(firefox);
    expect(rememberedCookieImport(undefined)).toBeUndefined();

    // A later import replaces what the profile remembered.
    rememberCookieImport({ kind: "personal" }, firefox);
    expect(rememberedCookieImport({ kind: "personal" })).toEqual(firefox);
  });

  it("keeps a browser, its profile and whether the whole of it was taken, and nothing else", () => {
    rememberCookieImport({ kind: "personal" }, chrome);
    expect(
      JSON.parse(globalThis.localStorage.getItem("octant:browser-cookie-import") ?? "null"),
    ).toEqual({ personal: chrome });
  });

  it("forgets one profile's source and leaves the others", () => {
    rememberCookieImport({ kind: "personal" }, chrome);
    rememberCookieImport({ kind: "project", projectId }, firefox);

    forgetCookieImport({ kind: "personal" });
    expect(rememberedCookieImport({ kind: "personal" })).toBeUndefined();
    expect(rememberedCookieImport({ kind: "project", projectId })).toEqual(firefox);
  });

  it("remembers nothing from storage that holds something else", () => {
    globalThis.localStorage.setItem("octant:browser-cookie-import", "not json");
    expect(rememberedCookieImport({ kind: "personal" })).toBeUndefined();

    globalThis.localStorage.setItem(
      "octant:browser-cookie-import",
      JSON.stringify({
        personal: { ...chrome, browser: "netscape" },
        [`project:${String(projectId)}`]: firefox,
      }),
    );
    // A browser Octant cannot import from is dropped; the entry beside it stays.
    expect(rememberedCookieImport({ kind: "personal" })).toBeUndefined();
    expect(rememberedCookieImport({ kind: "project", projectId })).toEqual(firefox);
  });

  it("drops anything stored beside a source, and does not write it back", () => {
    globalThis.localStorage.setItem(
      "octant:browser-cookie-import",
      JSON.stringify({ personal: { ...chrome, site: "github.com" } }),
    );
    expect(rememberedCookieImport({ kind: "personal" })).toEqual(chrome);

    rememberCookieImport({ kind: "project", projectId }, firefox);
    expect(
      JSON.parse(globalThis.localStorage.getItem("octant:browser-cookie-import") ?? "null"),
    ).toEqual({ personal: chrome, [`project:${String(projectId)}`]: firefox });
  });

  it("names a source by its browser, then its profile", () => {
    expect(cookieImportSourceName(chrome)).toBe("Google Chrome · Person 1");
  });
});
