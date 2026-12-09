import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { release, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildWindowGlass, WINDOW_GLASS_BINDING } from "./build-window-glass";
import { findMacosToolchain } from "./macos-sdk-toolchain";

const source = resolve(import.meta.dirname, "../apps/desktop/src/native/windowGlass.mm");
let fixtureRoot = "";
let modulePath = "";

beforeAll(async () => {
  if (process.platform !== "darwin" || (await findMacosToolchain(26)).kind === "absent") return;
  fixtureRoot = await mkdtemp(join(tmpdir(), "octant-window-glass-test-"));
  modulePath = join(fixtureRoot, "octant-window-glass.node");
  await buildWindowGlass(modulePath);
}, 300_000);

afterAll(async () => {
  if (fixtureRoot !== "") await rm(fixtureRoot, { recursive: true, force: true });
});

describe("window glass module", () => {
  it("reaches only public AppKit, never a private backdrop or window-server API", async () => {
    const code = (await readFile(source, "utf8")).replace(/^\s*\/\/.*$/gm, "");
    expect(code).toMatch(/NSGlassEffectView/);
    expect(code).not.toMatch(
      /CABackdropLayer|CGS[A-Z]|_NS[A-Z]|NSClassFromString|performSelector|valueForKey|dlsym|private/i,
    );
  });

  it("keeps the app's macOS 14 floor and guards every use of the macOS 26 class", async () => {
    expect(WINDOW_GLASS_BINDING.targets[0].xcode_settings.MACOSX_DEPLOYMENT_TARGET).toBe("14.0");
    expect(WINDOW_GLASS_BINDING.targets[0].xcode_settings.OTHER_CPLUSPLUSFLAGS).toContain(
      "-Werror",
    );
    const code = await readFile(source, "utf8");
    expect(code.match(/@available\(macOS 26\.0, \*\)/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("weak-links NSGlassEffectView, so the module still loads on an older macOS", (context) => {
    if (modulePath === "") return context.skip();
    const symbols = spawnSync("nm", ["-m", modulePath], { encoding: "utf8" });
    expect(symbols.stdout).toMatch(/weak external _OBJC_CLASS_\$_NSGlassEffectView/);
    // `nm` on the built module outran the default 5 s on a busy macOS runner.
  }, 30_000);

  it("answers availability anywhere and refuses to touch a window outside Electron's main", (context) => {
    if (modulePath === "") return context.skip();
    const loaded = createRequire(import.meta.url)(modulePath) as {
      readonly available: () => boolean;
      readonly attach: (handle: Buffer) => unknown;
      readonly detach: (handle: Buffer) => unknown;
    };
    // Darwin 25 is macOS 26, the first system with NSGlassEffectView.
    expect(loaded.available()).toBe(Number(release().split(".")[0]) >= 25);
    expect(loaded.attach(Buffer.alloc(8))).toEqual({ status: "unavailable" });
    expect(loaded.detach(Buffer.alloc(8))).toEqual({ status: "unavailable" });
    // Loading the native module is the same kind of slow first touch as `nm`.
  }, 30_000);
});
