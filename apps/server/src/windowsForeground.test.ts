import { describe, expect, it } from "vitest";
import { resolveWindowsForegroundNativePaths } from "./windowsForeground";

describe("Windows foreground native artifact path resolution", () => {
  it("loads native host-owner and credential helper beside lib/server/main.mjs in a headless build", () => {
    const headlessNative =
      "C:\\Users\\Alex\\AppData\\Local\\Octant\\headless\\install\\current\\lib\\server\\native\\octant-windows-host-owner.node";
    const headlessHelper =
      "C:\\Users\\Alex\\AppData\\Local\\Octant\\headless\\install\\current\\lib\\server\\native\\octant-credential-helper.exe";
    const present = new Set([headlessNative, headlessHelper]);

    const resolved = resolveWindowsForegroundNativePaths(
      "file:///C:/Users/Alex/AppData/Local/Octant/headless/install/current/lib/server/main.mjs",
      (candidate) => present.has(candidate),
    );

    expect(resolved).toEqual({
      nativePath: headlessNative,
      helperPath: headlessHelper,
    });
  });

  it("falls back to the desktop resources/native layout when headless native files are absent or incomplete", () => {
    const desktopUrl = "file:///C:/Program%20Files/Octant/resources/app/apps/server/dist/main.mjs";
    const expected = {
      nativePath: "C:\\Program Files\\Octant\\resources\\native\\octant-windows-host-owner.node",
      helperPath: "C:\\Program Files\\Octant\\resources\\native\\octant-credential-helper.exe",
    };

    expect(resolveWindowsForegroundNativePaths(desktopUrl, () => false)).toEqual(expected);

    // Partial headless directory must never mix one file from headless and one from desktop.
    const onlyOwner = new Set([
      "C:\\Program Files\\Octant\\resources\\app\\apps\\server\\dist\\native\\octant-windows-host-owner.node",
    ]);
    expect(
      resolveWindowsForegroundNativePaths(desktopUrl, (candidate) => onlyOwner.has(candidate)),
    ).toEqual(expected);
  });
});
