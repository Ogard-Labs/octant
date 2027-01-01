import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { liftHostConnectionLimit } from "./hostConnections";

describe("a window's connections to the host on this computer", () => {
  it("has no limit on how many it keeps open, and leaves every other address its own", () => {
    const appended: Array<[string, string | undefined]> = [];
    liftHostConnectionLimit({
      hasSwitch: () => false,
      getSwitchValue: () => "",
      appendSwitch: (name, value) => appended.push([name, value]),
    });
    expect(appended).toEqual([["ignore-connections-limit", "127.0.0.1,localhost"]]);
  });

  // Chromium reads its switches once, before the first window.
  it.each(["main.ts", "nightlyClient.ts"])("is lifted by %s before the app is ready", (file) => {
    const source = readFileSync(resolve(import.meta.dirname, file), "utf8");
    const lifted = source.indexOf("liftHostConnectionLimit(app.commandLine)");
    expect(lifted).toBeGreaterThan(-1);
    expect(lifted).toBeLessThan(source.search(/\.whenReady\(\)/u));
  });
});
