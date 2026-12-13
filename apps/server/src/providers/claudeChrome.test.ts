import { describe, expect, it } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeChromeInstalled } from "./claudeChrome";

describe("Claude in Chrome discovery", () => {
  it.each([
    ["darwin", "Library/Application Support/Google/Chrome/Profile 3"],
    ["darwin", "Library/Application Support/Arc/User Data/Default"],
    ["linux", ".config/BraveSoftware/Brave-Browser/Default"],
    ["win32", "AppData/Local/Microsoft/Edge/User Data/Profile 2"],
  ] as const)(
    "recognizes a current extension in %s %s without reading browser history",
    async (platform, folder) => {
      const home = await mkdtemp(join(tmpdir(), "octant-chrome-test-"));
      try {
        const extension = join(home, folder, "Extensions", "fcoeoabgfenejglbffodgkkbkcdhcgfn");
        const check = () => claudeChromeInstalled(home, platform);
        expect(await check()).toBe(false);
        await mkdir(join(extension, "1.0.35_0"), { recursive: true });
        await writeFile(join(extension, "1.0.35_0", "manifest.json"), "{}");
        expect(await check()).toBe(false);
        const current = join(extension, "1.0.36_0");
        await mkdir(current);
        expect(await check()).toBe(false);
        await writeFile(join(current, "manifest.json"), "{}");
        expect(await check()).toBe(true);
      } finally {
        await rm(home, { recursive: true, force: true });
      }
    },
  );
});
