import * as fs from "node:fs";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { confineManagedDeviceTool } from "./managedDeviceToolConfinement";

vi.mock("node:fs", async () => {
  const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
  return { ...actual, accessSync: vi.fn(actual.accessSync) };
});

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-device-boundary-")));
  roots.push(root);
  const home = join(root, "home");
  const state = join(root, "state");
  const tool = join(root, "tool", "dist");
  const android = join(home, ".android");
  for (const path of [state, tool, android]) mkdirSync(path, { recursive: true });
  return { root, home, state, tool, android };
}

describe("managed device tool confinement", () => {
  it("keeps a linked SDK reachable through the paths passed to the Linux tool", async () => {
    const f = fixture();
    const sdk = join(f.root, "sdk-target");
    const sdkLink = join(f.home, "sdk-link");
    mkdirSync(sdk);
    symlinkSync(sdk, sdkLink);
    const { accessSync: access } = await vi.importActual<typeof import("node:fs")>("node:fs");
    const availability = vi.mocked(fs.accessSync).mockImplementation((path, mode) => {
      if (path !== "/usr/bin/bwrap") access(path, mode);
    });
    try {
      const spec = confineManagedDeviceTool({
        tool: "serve-avd",
        runtime: "/usr/bin/node",
        entrypoint: join(f.tool, "serve-avd.js"),
        args: [],
        stateDirectory: f.state,
        environment: { HOME: f.home, ANDROID_HOME: sdkLink, ANDROID_SDK_ROOT: sdkLink },
        platform: "linux",
      });
      expect(spec).toBeDefined();
      expect(spec?.env.ANDROID_HOME).toBe(sdk);
      expect(spec?.env.ANDROID_SDK_ROOT).toBe(sdk);
      expect(spec?.env.SERVE_SIM_CONTROL).toBeUndefined();
      expect(spec?.args).toEqual(expect.arrayContaining(["--ro-bind", sdk, sdk]));
    } finally {
      availability.mockReset();
    }
  });

  it("refuses a configured SDK that grants the whole home", () => {
    const f = fixture();
    expect(
      confineManagedDeviceTool({
        tool: "serve-avd",
        runtime: "/usr/bin/node",
        entrypoint: join(f.tool, "serve-avd.js"),
        args: [],
        stateDirectory: f.state,
        environment: { HOME: f.home, ANDROID_HOME: f.home },
        platform: "darwin",
      }),
    ).toBeUndefined();
  });

  it("does not fall back to an unconfined process on an unsupported host", () => {
    const f = fixture();
    expect(
      confineManagedDeviceTool({
        tool: "serve-avd",
        runtime: "/usr/bin/node",
        entrypoint: join(f.tool, "serve-avd.js"),
        args: [],
        stateDirectory: f.state,
        environment: { HOME: f.home },
        platform: "win32",
      }),
    ).toBeUndefined();
  });

  it("grants macOS Seatbelt read access to the runtime bundle and enclosing app frameworks outside /Applications", async () => {
    const f = fixture();
    const { accessSync: access } = await vi.importActual<typeof import("node:fs")>("node:fs");
    const availability = vi.mocked(fs.accessSync).mockImplementation((path, mode) => {
      if (path !== "/usr/bin/sandbox-exec") access(path, mode);
    });
    try {
      const spec = confineManagedDeviceTool({
        tool: "serve-sim",
        runtime:
          "/Users/alice/Applications/Octant.app/Contents/Frameworks/Octant Runtime.app/Contents/MacOS/Octant Runtime",
        entrypoint: join(f.tool, "serve-sim.js"),
        args: [],
        stateDirectory: f.state,
        environment: { HOME: "/Users/alice", SERVE_SIM_CONTROL: "1" },
        platform: "darwin",
      });
      expect(spec).toBeDefined();
      expect(spec?.env.SERVE_SIM_CONTROL).toBe("0");
      const profile = spec?.args[1] ?? "";
      // The Simulator's screen arrives as an IOSurface.
      expect(profile).toContain(
        '(allow iokit-open-user-client (iokit-user-client-class "IOSurfaceRootUserClient"))',
      );
      expect(profile).toContain(
        '(allow file-read* (subpath "/Users/alice/Applications/Octant.app/Contents/Frameworks"))',
      );
      expect(profile).toContain(
        '(allow file-read* (subpath "/Users/alice/Applications/Octant.app/Contents/Frameworks/Octant Runtime.app"))',
      );
      expect(profile).toContain(
        '(allow file-read-metadata (literal "/Users/alice/Applications/Octant.app"))',
      );
      expect(profile).toContain('(allow file-read-metadata (literal "/Users/alice/Applications"))');
      expect(profile).toContain('(allow file-read-metadata (literal "/Users/alice"))');
      expect(profile).not.toContain('(allow file-read* (subpath "/Users/alice"))');
      expect(profile).not.toContain('(allow file-read* (subpath "/Users/alice/Applications"))');
    } finally {
      availability.mockReset();
    }
  });

  it.runIf(process.platform === "darwin")(
    "lets the Simulator tool ask Xcode where simctl is and whether its stream runs, and stop neither",
    () => {
      const f = fixture();
      const temporary = join(f.root, "user-temporary");
      mkdirSync(temporary);
      const cache = join(temporary, "xcrun_db");
      writeFileSync(cache, "tool locations\n");
      const entrypoint = join(f.tool, "probe.sh");
      writeFileSync(
        entrypoint,
        [
          "#!/bin/sh",
          'if kill -0 "$1" 2>/dev/null; then echo stream=seen; else echo stream=unseen; fi',
          'if kill -TERM "$1" 2>/dev/null; then echo stream=stopped; else echo stop=refused; fi',
          'if cat "$2" >/dev/null 2>&1; then echo cache=read; else echo cache=refused; fi',
          'if (echo moved > "$2") 2>/dev/null; then echo cache=written; else echo write=refused; fi',
          "if stat -f %N /Library >/dev/null 2>&1; then echo library=resolved; fi",
          "if ls /Library >/dev/null 2>&1; then echo library=listed; else echo list=refused; fi",
        ].join("\n"),
      );
      const spec = confineManagedDeviceTool({
        tool: "serve-sim",
        runtime: "/bin/sh",
        entrypoint,
        args: [String(process.pid), cache],
        stateDirectory: f.state,
        environment: { HOME: f.home, PATH: "/usr/bin:/bin", TMPDIR: temporary },
      });
      expect(spec).toBeDefined();
      if (spec === undefined) return;
      expect(spec.args[1]).toContain(
        '(allow file-read* (literal "/Library/Preferences/com.apple.dt.Xcode.plist"))',
      );
      const output = execFileSync(spec.command, [...spec.args], {
        env: spec.env,
        cwd: spec.cwd,
        encoding: "utf8",
        timeout: 5000,
      });
      expect(output.trim().split("\n")).toEqual([
        "stream=seen",
        "stop=refused",
        "cache=read",
        "write=refused",
        "library=resolved",
        "list=refused",
      ]);
    },
  );

  it.runIf(process.platform === "darwin")(
    "reaches Android devices kept on another disk behind a link",
    () => {
      const f = fixture();
      const devices = join(f.root, "disk", "avds");
      mkdirSync(devices, { recursive: true });
      writeFileSync(join(devices, "Pixel.ini"), "path=Pixel.avd\n");
      symlinkSync(devices, join(f.android, "avd"));
      const entrypoint = join(f.tool, "probe.sh");
      writeFileSync(entrypoint, '#!/bin/sh\ncat "$HOME/.android/avd/Pixel.ini"\n');
      const spec = confineManagedDeviceTool({
        tool: "serve-avd",
        runtime: "/bin/sh",
        entrypoint,
        args: [],
        stateDirectory: f.state,
        environment: { HOME: f.home, PATH: "/usr/bin:/bin" },
      });
      expect(spec).toBeDefined();
      if (spec === undefined) return;
      expect(
        execFileSync(spec.command, [...spec.args], {
          env: spec.env,
          cwd: spec.cwd,
          encoding: "utf8",
          timeout: 5000,
        }),
      ).toBe("path=Pixel.avd\n");
    },
  );

  it.runIf(process.platform === "darwin")(
    "lets the OS preserve device authentication and private state while refusing unrelated files and writes",
    () => {
      const f = fixture();
      const privateFile = join(f.home, "private.txt");
      const authentication = join(f.android, "adbkey");
      const consoleAuthentication = join(f.home, ".emulator_console_auth_token");
      const stateFile = join(f.state, "stream.json");
      writeFileSync(privateFile, "private fixture\n");
      writeFileSync(authentication, "synthetic device identity\n");
      writeFileSync(consoleAuthentication, "synthetic console identity\n");
      const entrypoint = join(f.tool, "probe.sh");
      writeFileSync(
        entrypoint,
        [
          "#!/bin/sh",
          'if cat "$1" >/dev/null 2>&1; then echo private=read; else echo private=refused; fi',
          'if cat "$2" >/dev/null 2>&1; then echo device=read; else echo device=refused; fi',
          'if (echo state > "$3") 2>/dev/null; then echo state=written; else echo state=refused; fi',
          'if (echo overwrite > "$1") 2>/dev/null; then echo private=written; else echo write=refused; fi',
          'if cat "$4" >/dev/null 2>&1; then echo console=read; else echo console=refused; fi',
        ].join("\n"),
      );
      const spec = confineManagedDeviceTool({
        tool: "serve-avd",
        runtime: "/bin/sh",
        entrypoint,
        args: [privateFile, authentication, stateFile, consoleAuthentication],
        stateDirectory: f.state,
        environment: { HOME: f.home, PATH: "/usr/bin:/bin" },
      });
      expect(spec).toBeDefined();
      if (spec === undefined) return;
      const output = execFileSync(spec.command, [...spec.args], {
        env: spec.env,
        cwd: spec.cwd,
        encoding: "utf8",
        timeout: 5000,
      });
      expect(output).toContain("private=refused");
      expect(output).toContain("device=read");
      expect(output).toContain("console=read");
      expect(output).toContain("state=written");
      expect(output).toContain("write=refused");
    },
  );

  it.runIf(process.platform === "darwin")(
    "finds a system program behind a linked folder in the person's search path that the sandbox refuses",
    () => {
      const f = fixture();
      const personal = join(f.home, ".tools", "bin");
      mkdirSync(join(f.root, "elsewhere", "bin"), { recursive: true });
      symlinkSync(join(f.root, "elsewhere"), join(f.home, ".tools"));
      const entrypoint = join(f.tool, "probe.mjs");
      writeFileSync(
        entrypoint,
        [
          'import { spawnSync } from "node:child_process";',
          'const found = spawnSync("sw_vers", ["-productName"], { encoding: "utf8" });',
          "console.log(found.error?.code ?? found.stdout);",
        ].join("\n"),
      );
      const spec = confineManagedDeviceTool({
        tool: "serve-sim",
        runtime: process.execPath,
        entrypoint,
        args: [],
        stateDirectory: f.state,
        environment: { HOME: f.home, PATH: `${personal}:relative:/opt/tools/bin:/usr/bin:/bin` },
      });
      expect(spec).toBeDefined();
      if (spec === undefined) return;
      expect(spec.env.PATH).toBe("/opt/tools/bin:/usr/bin:/bin:/usr/sbin:/sbin");
      expect(
        execFileSync(spec.command, [...spec.args], {
          env: spec.env,
          cwd: spec.cwd,
          encoding: "utf8",
          timeout: 10_000,
        }),
      ).toContain("macOS");
    },
  );
});
