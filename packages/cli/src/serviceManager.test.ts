import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveHostRuntimePaths } from "@octant/host-runtime";
import {
  createHubBootService,
  createLaunchdUserServiceManager,
  createSystemdUserServiceManager,
  createWindowsUserServiceManager,
  installedUserServiceDataFolder,
  installedUserServiceIsDesktop,
  quoteWindowsCommandLine,
  type ServiceCommandRunner,
  type WindowsHostObservation,
  type WindowsHostOwnerPort,
  type WindowsHostSpawnSpec,
} from "./serviceManager";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function paths(root: string) {
  return resolveHostRuntimePaths({
    env: { OCTANT_DATA_DIR: join(root, "data") },
    platform: "linux",
    home: join(root, "home"),
    temporaryDirectory: "/tmp",
    uid: process.getuid?.() ?? 0,
  });
}

function xdgPaths(root: string) {
  return resolveHostRuntimePaths({
    env: {
      XDG_DATA_HOME: join(root, "xdg-data"),
      XDG_CONFIG_HOME: join(root, "xdg-config"),
      XDG_STATE_HOME: join(root, "xdg-state"),
    },
    platform: "linux",
    home: join(root, "home"),
    temporaryDirectory: "/tmp",
    uid: process.getuid?.() ?? 0,
  });
}

describe("per-user service managers", () => {
  it.each(["systemd", "launchd"] as const)(
    "creates a new %s job exclusively and never overwrites a competing descriptor",
    async (kind) => {
      const root = await mkdtemp(join(tmpdir(), "octant-create-service-"));
      roots.push(root);
      const home = join(root, "home");
      const path = join(
        home,
        kind === "systemd"
          ? ".config/systemd/user/octant.service"
          : "Library/LaunchAgents/app.octant.server.plist",
      );
      const calls: string[] = [];
      let replace = false;
      let blocked = true;
      let override: "fragment" | "drop-in" | undefined;
      const manager = (
        kind === "systemd" ? createSystemdUserServiceManager : createLaunchdUserServiceManager
      )({
        paths: paths(root),
        home,
        uid: process.getuid?.() ?? 0,
        executable: "/opt/octant/bin/octant",
        runner: {
          run: async (command, args) => {
            if (command === "/bin/ps") {
              expect(args).toEqual(["-p", expect.stringMatching(/^(42|43)$/), "-o", "ppid="]);
              return { stdout: args[1] === "42" ? "  41\n" : "37\n", stderr: "" };
            }
            const verb = args[kind === "systemd" ? 2 : 0] ?? "";
            if (verb === "print") {
              if (blocked) return { stdout: "state = not running", stderr: "" };
              if (calls.includes("bootstrap"))
                return { stdout: "state = running\npid = 41\n", stderr: "" };
              throw Object.assign(new Error("missing"), { code: 113 });
            }
            if (verb === "show") {
              expect(args).toContain("--property=LoadState,FragmentPath,DropInPaths,MainPID");
              const loaded = calls.includes("daemon-reload");
              const foreign = blocked || (loaded && override === "fragment");
              const fragment = foreign
                ? join(root, "other/systemd/user/octant.service")
                : loaded
                  ? path
                  : "";
              const dropIn =
                loaded && override === "drop-in" ? join(root, "octant.service.d/local.conf") : "";
              return {
                stdout: `LoadState=${fragment ? "loaded" : "not-found"}\nFragmentPath=${fragment}\nDropInPaths=${dropIn}\nMainPID=41\n`,
                stderr: "",
              };
            }
            calls.push(verb);
            if (replace && verb === "enable") await writeFile(path, "other descriptor");
            return { stdout: "", stderr: "" };
          },
        },
      });
      if (!manager.createAndStart) throw Error("Missing exclusive creation");
      // No expected file yet, but an inactive manager entry still owns the name.
      await expect(manager.createAndStart()).rejects.toMatchObject({ code: "unsafe-descriptor" });
      await expect(stat(path)).rejects.toMatchObject({ code: "ENOENT" });
      expect(calls).toEqual([]);
      blocked = false;
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, "existing private job", { mode: 0o600 });
      await expect(manager.createAndStart()).rejects.toMatchObject({ code: "unsafe-descriptor" });
      expect(await readFile(path, "utf8")).toBe("existing private job");
      expect(calls).toEqual([]);
      await rm(path);
      if (kind === "systemd") {
        for (const change of ["fragment", "drop-in"] as const) {
          override = change;
          await expect(manager.createAndStart()).rejects.toMatchObject({
            code: "unsafe-descriptor",
          });
          expect(calls).toEqual(["daemon-reload"]);
          calls.length = 0;
          await rm(path);
        }
        override = undefined;
      }
      replace = true;
      await expect(manager.createAndStart()).rejects.toMatchObject({ code: "unsafe-descriptor" });
      expect(await readFile(path, "utf8")).toBe("other descriptor");
      expect(calls).not.toContain("start");
      expect(calls).not.toContain("bootstrap");
      await rm(path);
      replace = false;
      calls.length = 0;
      const verify = await manager.createAndStart();
      const created = await stat(path);
      expect(created.mode & 0o777).toBe(0o600);
      expect(calls).toEqual(
        kind === "systemd" ? ["daemon-reload", "enable", "start"] : ["enable", "bootstrap"],
      );
      await verify(42);
      await expect(verify(43)).rejects.toMatchObject({ code: "unsafe-descriptor" });
      expect((await stat(path)).ino).toBe(created.ino);
      await writeFile(path, "different after start");
      await expect(verify()).rejects.toMatchObject({ code: "unsafe-descriptor" });
    },
  );

  it("reports manager command failures as typed failures", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-manager-failure-"));
    roots.push(root);
    const runner: ServiceCommandRunner = {
      run: vi.fn(async () => {
        throw new Error("manager process failed");
      }),
    };
    const manager = createSystemdUserServiceManager({
      paths: paths(root),
      uid: process.getuid?.() ?? 0,
      home: join(root, "home"),
      executable: "/opt/octant/bin/octant",
      runner,
    });

    await expect(manager.install()).rejects.toMatchObject({
      name: "ServiceManagerError",
      code: "manager-failed",
    });
  });

  it("uses launchctl in the user GUI domain and keeps descriptors secret-free", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-launchd-manager-"));
    roots.push(root);
    const runtimePaths = paths(root);
    const cliEntryPoint = join(root, "repo", "packages", "cli", "src", "bin.ts");
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const runner: ServiceCommandRunner = {
      run: vi.fn(async (command, args) => {
        calls.push({ command, args });
        return { stdout: "", stderr: "" };
      }),
    };
    const manager = createLaunchdUserServiceManager({
      paths: runtimePaths,
      uid: process.getuid?.() ?? 0,
      home: join(root, "home"),
      executable: "/opt/homebrew/bin/bun",
      cliEntryPoint,
      runtimeEnvironment: {
        OCTANT_DATA_DIR: runtimePaths.dataDirectory,
        XDG_CONFIG_HOME: join(root, "config-home"),
        XDG_STATE_HOME: join(root, "state-home"),
        OCTANT_SERVER_PORT: "17777",
        OCTANT_DESKTOP_BRIDGE_SECRET: "not-persisted",
        OCTANT_CREDENTIAL_BROKER_TOKEN: "not-persisted",
      },
      runner,
    });

    await manager.install();

    const descriptor = await readFile(
      join(root, "home", "Library", "LaunchAgents", "app.octant.server.plist"),
      "utf8",
    );
    expect(descriptor).not.toMatch(/secret|token|credential|password|api[_-]?key/i);
    expect(descriptor).toContain("<string>/opt/homebrew/bin/bun</string>");
    expect(descriptor).toContain(`<string>${cliEntryPoint}</string>`);
    expect(descriptor).toContain("<key>OCTANT_DATA_DIR</key>");
    expect(descriptor).toContain(runtimePaths.dataDirectory);
    expect(descriptor).toContain("<key>OCTANT_SERVER_PORT</key><string>17777</string>");
    expect(descriptor).not.toContain("bun</string><string>server</string><string>run</string>");
    expect(calls[0]?.command).toBe("/bin/launchctl");
    expect(calls[0]?.args.slice(0, 2)).toEqual(["bootstrap", `gui/${process.getuid?.() ?? 0}`]);
    expect(calls.flatMap((call) => call.args)).not.toContain("sudo");
  });

  it("uses only the systemd user manager and bounded restart policy", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-systemd-manager-"));
    roots.push(root);
    const runtimePaths = xdgPaths(root);
    const cliEntryPoint = join(root, "repo", "packages", "cli", "src", "bin.ts");
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const runner: ServiceCommandRunner = {
      run: vi.fn(async (command, args) => {
        calls.push({ command, args });
        return { stdout: args.includes("show-user") ? "yes\n" : "active\n", stderr: "" };
      }),
    };
    const manager = createSystemdUserServiceManager({
      paths: runtimePaths,
      uid: process.getuid?.() ?? 0,
      home: join(root, "home"),
      executable: "/opt/homebrew/bin/bun",
      cliEntryPoint,
      runtimeEnvironment: {
        XDG_CONFIG_HOME: join(root, "config-home"),
        XDG_STATE_HOME: join(root, "state-home"),
        XDG_DATA_HOME: join(root, "data-home"),
        OCTANT_SERVER_PORT: "17777",
      },
      runner,
    });

    await manager.install();
    const unit = await readFile(
      join(root, "home", ".config", "systemd", "user", "octant.service"),
      "utf8",
    );
    expect(unit).toContain("WantedBy=default.target");
    expect(unit).not.toContain("After=default.target");
    expect(unit).toContain("KillMode=mixed");
    expect(unit).toContain("Restart=on-failure");
    expect(unit).toContain("StartLimitIntervalSec=60s");
    expect(unit).toContain("StartLimitBurst=5");
    expect(unit.indexOf("StartLimitIntervalSec=60s")).toBeLessThan(unit.indexOf("[Service]"));
    expect(unit.indexOf("StartLimitBurst=5")).toBeLessThan(unit.indexOf("[Service]"));
    expect(unit).toContain(`ExecStart=:/opt/homebrew/bin/bun ${cliEntryPoint} server run`);
    expect(unit).toContain("Environment=OCTANT_SERVER_PORT=17777");
    expect(unit).toContain(`Environment=XDG_CONFIG_HOME=${dirname(runtimePaths.configDirectory)}`);
    expect(unit).toContain(`Environment=XDG_STATE_HOME=${dirname(runtimePaths.stateDirectory)}`);
    expect(unit).not.toMatch(/sudo|secret|token|credential|password|api[_-]?key/i);
    expect(calls[0]).toEqual({
      command: "/usr/bin/systemctl",
      args: ["--user", "--no-ask-password", "daemon-reload"],
    });
  });

  it("reads back the data folder a command-line service names, and none for the desktop's own", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-service-folder-"));
    roots.push(root);
    const home = join(root, "home");
    const dataDirectory = join(root, `Tom & "Ann's" 50% data`);
    const runtimePaths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: dataDirectory },
      platform: "linux",
      home,
      temporaryDirectory: "/tmp",
      uid: process.getuid?.() ?? 0,
    });
    const runner: ServiceCommandRunner = {
      run: vi.fn(async () => ({ stdout: "", stderr: "" })),
    };
    const options = {
      paths: runtimePaths,
      uid: process.getuid?.() ?? 0,
      home,
      executable: "/opt/homebrew/bin/bun",
      cliEntryPoint: join(root, "bin.ts"),
      runtimeEnvironment: { OCTANT_DATA_DIR: dataDirectory },
      runner,
    };

    expect(await installedUserServiceDataFolder({ home, platform: "darwin" })).toBeUndefined();
    await createLaunchdUserServiceManager(options).install();
    await createSystemdUserServiceManager(options).install();
    expect(await installedUserServiceDataFolder({ home, platform: "darwin" })).toBe(dataDirectory);
    expect(await installedUserServiceDataFolder({ home, platform: "linux" })).toBe(dataDirectory);

    const desktopOwn = { ...options, hostArguments: ["--octant-host-only"] };
    await createLaunchdUserServiceManager(desktopOwn).install();
    await createSystemdUserServiceManager(desktopOwn).install();
    expect(await installedUserServiceDataFolder({ home, platform: "darwin" })).toBeUndefined();
    expect(await installedUserServiceDataFolder({ home, platform: "linux" })).toBeUndefined();
  });

  it("refuses to install a unit whose runtime is not an absolute path", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-relative-runtime-"));
    roots.push(root);
    const runner: ServiceCommandRunner = {
      run: vi.fn(async () => ({ stdout: "", stderr: "" })),
    };
    expect(() =>
      createSystemdUserServiceManager({
        paths: paths(root),
        uid: process.getuid?.() ?? 0,
        home: join(root, "home"),
        executable: "bun",
        cliEntryPoint: join(root, "bin.ts"),
        runtimeEnvironment: {},
        runner,
      }),
    ).toThrow(expect.objectContaining({ name: "ServiceManagerError", code: "unsafe-descriptor" }));
    expect(runner.run).not.toHaveBeenCalled();
  });

  it("reports a systemd unit that is not installed yet as stopped, not as an unavailable manager", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-systemd-missing-unit-"));
    roots.push(root);
    // systemd 259 answers `is-active` and `is-enabled` for a unit it has never
    // loaded with exit 4 ("no such unit") rather than 3 or 1.
    const noSuchUnit = Object.assign(new Error("Command failed"), {
      code: 4,
      stdout: "",
      stderr: "",
    });
    const runner: ServiceCommandRunner = {
      run: vi.fn(async (command, args) => {
        if (args.includes("is-active") || args.includes("is-enabled")) throw noSuchUnit;
        if (command === "/usr/bin/loginctl") {
          return {
            stdout: args.some((arg: string) => arg.includes("Linger")) ? "yes\n" : "active\n",
            stderr: "",
          };
        }
        return {
          stdout: "ActiveState=inactive\nUnitFileState=\nResult=success\nNRestarts=0\n",
          stderr: "",
        };
      }),
    };
    const manager = createSystemdUserServiceManager({
      paths: xdgPaths(root),
      uid: process.getuid?.() ?? 0,
      home: join(root, "home"),
      executable: "/opt/homebrew/bin/bun",
      cliEntryPoint: join(root, "bin.ts"),
      runtimeEnvironment: {},
      runner,
    });

    await expect(manager.status()).resolves.toMatchObject({
      kind: "systemd",
      enabled: false,
      active: false,
      crashLoop: false,
    });
  });

  it("runs an installed build's own launcher, through the current link it was started from", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-installed-launcher-"));
    roots.push(root);
    const version = join(root, "install", "versions", "1.0.0");
    await mkdir(join(version, "bin"), { recursive: true });
    await writeFile(join(version, "octant-artifact.json"), "{}");
    await writeFile(join(version, "bin", "octant"), "#!/bin/sh\n", { mode: 0o755 });
    await writeFile(join(version, "bin", "octant.mjs"), "");
    await symlink(version, join(root, "install", "current"));
    const runtimePaths = xdgPaths(root);
    const manager = createSystemdUserServiceManager({
      paths: runtimePaths,
      uid: process.getuid?.() ?? 0,
      home: join(root, "home"),
      // Bun resolves its entry point's links before the CLI sees it, so the
      // entry point names the version; only the launcher kept `current`.
      cliEntryPoint: join(version, "bin", "octant.mjs"),
      runtimeEnvironment: {
        OCTANT_CLI_LAUNCHER: join(root, "install", "current", "bin", "octant"),
      },
      runner: { run: vi.fn(async () => ({ stdout: "", stderr: "" })) },
    });

    await manager.install();

    const unit = await readFile(
      join(root, "home", ".config", "systemd", "user", "octant.service"),
      "utf8",
    );
    // The launcher starts the Bun the build carries; through `current`, an
    // upgrade's switch is what the next start runs.
    expect(unit).toContain(
      `ExecStart=:${join(root, "install", "current", "bin", "octant")} server run`,
    );
  });

  it("starts the Linux desktop host in the graphical session from its installed image", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-desktop-unit-"));
    roots.push(root);
    const manager = createSystemdUserServiceManager({
      paths: xdgPaths(root),
      home: root,
      uid: process.getuid?.() ?? 0,
      executable: "/home/person/Apps 100%/$work/Octant.AppImage",
      hostArguments: ["--octant-host-only", "--octant-background-service"],
      runner: { run: async () => ({ stdout: "", stderr: "" }) },
    });
    await manager.install();
    const unit = await readFile(join(root, ".config/systemd/user/octant.service"), "utf8");
    expect(unit).toContain(
      'ExecStart=:"/home/person/Apps 100%%/$work/Octant.AppImage" --octant-host-only --octant-background-service',
    );
    expect(unit).toContain("WantedBy=graphical-session.target");
    expect(unit).not.toContain("KillMode=mixed");
    expect(unit).not.toContain("default.target");
  });

  it("uses the absolute CLI artifact when no executable or entrypoint is injected", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-default-cli-artifact-"));
    roots.push(root);
    const runtimePaths = xdgPaths(root);
    const runner: ServiceCommandRunner = {
      run: vi.fn(async () => ({ stdout: "", stderr: "" })),
    };
    const manager = createSystemdUserServiceManager({
      paths: runtimePaths,
      uid: process.getuid?.() ?? 0,
      home: join(root, "home"),
      runtimeEnvironment: {},
      runner,
    });

    await manager.install();

    const unit = await readFile(
      join(root, "home", ".config", "systemd", "user", "octant.service"),
      "utf8",
    );
    const cliEntryPoint = fileURLToPath(new URL("./bin.ts", import.meta.url));
    expect(unit).toContain(`ExecStart=:${process.execPath} ${cliEntryPoint} server run`);
    expect(unit).toContain(`Environment=XDG_DATA_HOME=${dirname(runtimePaths.dataDirectory)}`);
    expect(unit).toContain(`Environment=XDG_CONFIG_HOME=${dirname(runtimePaths.configDirectory)}`);
    expect(unit).toContain(`Environment=XDG_STATE_HOME=${dirname(runtimePaths.stateDirectory)}`);
  });

  it("starts the app's own windowless host with no inherited environment when asked to", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-launchd-app-host-"));
    roots.push(root);
    const manager = createLaunchdUserServiceManager({
      paths: paths(root),
      uid: process.getuid?.() ?? 0,
      home: join(root, "home"),
      executable: "/Applications/Octant.app/Contents/MacOS/Octant",
      hostArguments: ["--octant-host-only"],
      runtimeEnvironment: { OCTANT_DATA_DIR: join(root, "data"), OCTANT_SERVER_PORT: "17777" },
      runner: { run: vi.fn(async () => ({ stdout: "", stderr: "" })) },
    });

    await manager.install();

    const descriptor = await readFile(
      join(root, "home", "Library", "LaunchAgents", "app.octant.server.plist"),
      "utf8",
    );
    expect(descriptor).toContain(
      "<array><string>/Applications/Octant.app/Contents/MacOS/Octant</string><string>--octant-host-only</string></array>",
    );
    expect(descriptor).toContain("<key>EnvironmentVariables</key><dict></dict>");
  });

  it("reports what is installed on disk and removes it on uninstall", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-launchd-uninstall-"));
    roots.push(root);
    const notLoaded = Object.assign(new Error("Command failed"), { code: 113 });
    let disabled = false;
    const calls: Array<readonly string[]> = [];
    const options = {
      paths: paths(root),
      uid: process.getuid?.() ?? 0,
      home: join(root, "home"),
      executable: "/Applications/Octant.app/Contents/MacOS/Octant",
      hostArguments: ["--octant-host-only"],
      runner: {
        run: vi.fn(async (_command: string, args: readonly string[]) => {
          calls.push(args);
          if (args[0] === "print-disabled" && disabled)
            return {
              stdout: 'disabled services = {\n  "app.octant.server" => disabled\n}',
              stderr: "",
            };
          if (args[0] === "print" || args[0] === "bootout") throw notLoaded;
          return { stdout: "", stderr: "" };
        }),
      },
    };
    await createLaunchdUserServiceManager(options).install();

    // A fresh manager, as after a restart, reads the descriptor from disk.
    const later = createLaunchdUserServiceManager(options);
    await expect(later.status()).resolves.toMatchObject({ installed: true, enabled: true });
    disabled = true;
    await expect(later.status()).resolves.toMatchObject({ installed: true, enabled: false });
    await later.uninstall();
    await expect(later.status()).resolves.toMatchObject({ installed: false, active: false });
    await expect(
      readFile(join(root, "home", "Library", "LaunchAgents", "app.octant.server.plist")),
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(calls).toContainEqual(["bootout", `gui/${process.getuid?.() ?? 0}/app.octant.server`]);
  });

  it("disables, removes and forgets the systemd unit on uninstall", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-systemd-uninstall-"));
    roots.push(root);
    const calls: Array<readonly string[]> = [];
    const manager = createSystemdUserServiceManager({
      paths: xdgPaths(root),
      uid: process.getuid?.() ?? 0,
      home: join(root, "home"),
      executable: "/opt/Octant/octant",
      hostArguments: ["--octant-host-only"],
      runner: {
        run: vi.fn(async (_command: string, args: readonly string[]) => {
          calls.push(args);
          return { stdout: "", stderr: "" };
        }),
      },
    });
    await manager.install();

    await manager.uninstall();

    await expect(
      readFile(join(root, "home", ".config", "systemd", "user", "octant.service")),
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(calls.slice(-2)).toEqual([
      ["--user", "--no-ask-password", "disable", "--now", "octant.service"],
      ["--user", "--no-ask-password", "daemon-reload"],
    ]);
  });

  it("waits for the launchd service to finish exiting after sending SIGTERM", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-launchd-stop-wait-"));
    roots.push(root);
    const uid = process.getuid?.() ?? 501;
    const calls: Array<readonly string[]> = [];
    let printPolls = 0;
    const manager = createLaunchdUserServiceManager({
      paths: paths(root),
      uid,
      home: join(root, "home"),
      executable: "/opt/octant/bin/octant",
      sleep: async () => undefined,
      runner: {
        run: vi.fn(async (_command: string, args: readonly string[]) => {
          calls.push(args);
          if (args[0] === "print") {
            printPolls += 1;
            return {
              stdout: printPolls < 3 ? "state = running\npid = 4242\n" : "state = not running\n",
              stderr: "",
            };
          }
          return { stdout: "", stderr: "" };
        }),
      },
    });

    await manager.stop();

    expect(calls[0]).toEqual(["kill", "SIGTERM", `gui/${uid}/app.octant.server`]);
    expect(calls.slice(1)).toEqual([
      ["print", `gui/${uid}/app.octant.server`],
      ["print", `gui/${uid}/app.octant.server`],
      ["print", `gui/${uid}/app.octant.server`],
    ]);
  });

  it("treats an already-stopped launchd service as stopped without failing", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-launchd-stop-absent-"));
    roots.push(root);
    const uid = process.getuid?.() ?? 501;
    const notRunning = Object.assign(new Error("No such process"), { code: 3 });
    const manager = createLaunchdUserServiceManager({
      paths: paths(root),
      uid,
      home: join(root, "home"),
      executable: "/opt/octant/bin/octant",
      sleep: async () => undefined,
      runner: {
        run: vi.fn(async () => {
          throw notRunning;
        }),
      },
    });

    await expect(manager.stop()).resolves.toBeUndefined();
  });

  it("refuses to create a boot-without-login hub service on macOS", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-hub-launchdaemon-"));
    roots.push(root);
    expect(() =>
      createHubBootService({
        paths: paths(root),
        uid: 501,
        home: "/Users/henrik",
        userName: "henrik",
        executable: "/opt/octant/bin/octant",
        platform: "darwin",
      }),
    ).toThrow(/no boot service/);
  });
});

describe("the Windows per-user logon entry", () => {
  const systemRoot = "C:\\Windows";
  const reg = "C:\\Windows\\System32\\reg.exe";
  const taskkill = "C:\\Windows\\System32\\taskkill.exe";
  const runKey = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
  const logonCommand = [
    "C:\\Users\\Ada Lovelace\\.bun\\bin\\bun.exe",
    "C:\\Users\\Ada Lovelace\\octant\\packages\\cli\\src\\bin.ts",
    "server",
    "start",
  ];
  const host = {
    command: "C:\\Users\\Ada Lovelace\\.bun\\bin\\bun.exe",
    args: ["run", "--cwd", "C:\\Users\\Ada Lovelace\\octant\\apps\\server", "src/main.ts"],
    env: { OCTANT_HOST_SERVICE_MODE: "service" },
  };

  function fakeOwner(observations: Array<WindowsHostObservation>) {
    const requestStop = vi.fn(async () => true);
    return {
      requestStop,
      observe: vi.fn(async () => observations.shift() ?? { status: "absent" as const }),
    };
  }

  function manager(input: {
    readonly owner: WindowsHostOwnerPort;
    readonly run?: ServiceCommandRunner["run"];
    readonly spawn?: (spec: WindowsHostSpawnSpec) => { readonly running: () => boolean };
  }) {
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const spawned: WindowsHostSpawnSpec[] = [];
    const created = createWindowsUserServiceManager({
      systemRoot,
      logonCommand,
      host: () => host,
      owner: input.owner,
      logs: async () => ({ entries: [], follow: false }),
      sleep: async () => undefined,
      runner: {
        run: async (command, args) => {
          calls.push({ command, args });
          return input.run === undefined ? { stdout: "", stderr: "" } : input.run(command, args);
        },
      },
      spawn: (spec) => {
        spawned.push(spec);
        return input.spawn?.(spec) ?? { running: () => true };
      },
    });
    return { created, calls, spawned };
  }

  it("quotes each argument so Windows hands it back unchanged", () => {
    expect(
      quoteWindowsCommandLine([
        "C:\\Program Files\\Octant\\bun.exe",
        "C:\\trailing slash\\",
        "plain",
        'say "hi"',
        "",
      ]),
    ).toBe(
      '"C:\\Program Files\\Octant\\bun.exe" "C:\\trailing slash\\\\" "plain" "say \\"hi\\"" ""',
    );
  });

  it("records the CLI's own `server start` under the current user's Run key, with no shell", async () => {
    const { created, calls } = manager({ owner: fakeOwner([]) });

    await created.install();

    expect(calls).toEqual([
      {
        command: reg,
        args: [
          "add",
          runKey,
          "/v",
          "Octant",
          "/t",
          "REG_SZ",
          "/d",
          '"C:\\Users\\Ada Lovelace\\.bun\\bin\\bun.exe" "C:\\Users\\Ada Lovelace\\octant\\packages\\cli\\src\\bin.ts" "server" "start"',
          "/f",
        ],
      },
    ]);
  });

  it("refuses a logon command that is relative or carries a quote", () => {
    for (const command of [
      ["bun.exe", "server", "start"],
      ["C:\\bun.exe", 'C:\\a"b\\bin.ts', "server", "start"],
    ]) {
      expect(() =>
        createWindowsUserServiceManager({
          systemRoot,
          logonCommand: command,
          host: () => host,
          owner: fakeOwner([]),
          logs: async () => ({ entries: [], follow: false }),
        }),
      ).toThrow(expect.objectContaining({ code: "unsafe-descriptor" }));
    }
  });

  it("reports the Run value and the authenticated owner as installed and active", async () => {
    const { created } = manager({
      owner: fakeOwner([{ status: "running", pid: 4242 }]),
      run: async () => ({
        stdout: `\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\r\n    Octant    REG_SZ    "C:\\bun.exe" "server" "start"\r\n\r\n`,
        stderr: "",
      }),
    });

    await expect(created.status()).resolves.toEqual({
      kind: "run-key",
      installed: true,
      enabled: true,
      active: true,
      session: "active",
      lingering: "unknown",
    });
  });

  it("reports a missing Run value as not installed rather than a manager failure", async () => {
    const { created } = manager({
      owner: fakeOwner([{ status: "absent" }]),
      run: async () => {
        throw Object.assign(new Error("ERROR: The system was unable to find the value."), {
          code: 1,
        });
      },
    });

    await expect(created.status()).resolves.toMatchObject({
      kind: "run-key",
      installed: false,
      enabled: false,
      active: false,
    });
  });

  it("starts the host hidden and detached, and returns once its owner answers", async () => {
    const owner = fakeOwner([
      { status: "absent" },
      { status: "unanswered" },
      { status: "running", pid: 7 },
    ]);
    const { created, spawned } = manager({ owner });

    await created.start();

    expect(spawned).toEqual([host]);
    expect(owner.observe).toHaveBeenCalledTimes(3);
  });

  it("starts nothing when an owner already answers", async () => {
    const { created, spawned } = manager({ owner: fakeOwner([{ status: "running", pid: 7 }]) });

    await created.start();

    expect(spawned).toEqual([]);
  });

  it("fails a start whose host exits before it claims ownership", async () => {
    const { created } = manager({
      owner: fakeOwner([{ status: "absent" }, { status: "absent" }]),
      spawn: () => ({ running: () => false }),
    });

    await expect(created.start()).rejects.toMatchObject({ code: "manager-failed" });
  });

  it("asks the owner to stop and leaves a host that exits on its own untouched", async () => {
    const owner = fakeOwner([
      { status: "running", pid: 31 },
      { status: "running", pid: 31 },
    ]);
    const { created, calls } = manager({ owner });

    await created.stop();

    expect(owner.requestStop).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([]);
  });

  it("ends the whole process tree of an owner that outlives its graceful stop", async () => {
    const observations: WindowsHostObservation[] = Array.from({ length: 50 }, () => ({
      status: "running" as const,
      pid: 31,
    }));
    const owner = fakeOwner(observations);
    const { created, calls } = manager({
      owner,
      run: async () => {
        observations.splice(0);
        return { stdout: "", stderr: "" };
      },
    });

    await created.stop();

    expect(calls).toEqual([{ command: taskkill, args: ["/PID", "31", "/T", "/F"] }]);
  });

  it("never force-stops a host whose owner it could not authenticate", async () => {
    const { created, calls } = manager({
      owner: fakeOwner(Array.from({ length: 80 }, () => ({ status: "unanswered" as const }))),
    });

    await expect(created.stop()).rejects.toMatchObject({ code: "manager-failed" });
    expect(calls).toEqual([]);
  });

  it("stops the host and removes the Run value on uninstall, even when the value is absent", async () => {
    const owner = fakeOwner([{ status: "absent" }]);
    const { created, calls } = manager({
      owner,
      run: async () => {
        throw Object.assign(new Error("ERROR: The system was unable to find the value."), {
          code: 1,
        });
      },
    });

    await created.uninstall();

    expect(calls).toEqual([{ command: reg, args: ["delete", runKey, "/v", "Octant", "/f"] }]);
  });

  it("forwards custom install root, logs dir and valid HTTPS feed override while rejecting invalid overrides and secrets", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-service-env-"));
    roots.push(root);
    const runtimePaths = paths(root);
    const customInstall = join(root, "custom-install");
    const customLogs = join(root, "custom-logs");
    const runner: ServiceCommandRunner = { run: vi.fn(async () => ({ stdout: "", stderr: "" })) };

    const manager = createSystemdUserServiceManager({
      paths: runtimePaths,
      uid: process.getuid?.() ?? 0,
      home: join(root, "home"),
      executable: join(customInstall, "current", "bin", "octant"),
      runtimeEnvironment: {
        OCTANT_DATA_DIR: runtimePaths.dataDirectory,
        OCTANT_INSTALL_ROOT: customInstall,
        OCTANT_LOGS_DIR: customLogs,
        OCTANT_UPDATE_FEED_BASE_URL: "https://updates.example.org/octant/",
        AWS_SECRET_ACCESS_KEY: "never-write",
        GITHUB_TOKEN: "ghp_never",
      },
      runner,
    });
    await manager.install();
    const unit = await readFile(
      join(root, "home", ".config", "systemd", "user", "octant.service"),
      "utf8",
    );
    expect(unit).toContain(`OCTANT_INSTALL_ROOT=${customInstall}`);
    expect(unit).toContain(`OCTANT_LOGS_DIR=${customLogs}`);
    expect(unit).toContain("OCTANT_UPDATE_FEED_BASE_URL=https://updates.example.org/octant");
    expect(unit).toContain("After=network-online.target");
    expect(unit).not.toContain("never-write");
    expect(unit).not.toContain("ghp_never");
    expect(
      await installedUserServiceIsDesktop({ home: join(root, "home"), platform: "linux" }),
    ).toBe(false);

    expect(() =>
      createSystemdUserServiceManager({
        paths: runtimePaths,
        uid: process.getuid?.() ?? 0,
        home: join(root, "home"),
        executable: join(customInstall, "current", "bin", "octant"),
        runtimeEnvironment: {
          OCTANT_UPDATE_FEED_BASE_URL: "http://insecure.example.org/updates",
        },
        runner,
      }),
    ).toThrow(/https URL/);

    expect(() =>
      createSystemdUserServiceManager({
        paths: runtimePaths,
        uid: process.getuid?.() ?? 0,
        home: join(root, "home"),
        executable: join(customInstall, "current", "bin", "octant"),
        runtimeEnvironment: {
          OCTANT_INSTALL_ROOT: "relative/install",
        },
        runner,
      }),
    ).toThrow(/absolute path/);
  });
});
