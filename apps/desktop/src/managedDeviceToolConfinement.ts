import { accessSync, constants, existsSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";

export interface ManagedDeviceToolLaunch {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: NodeJS.ProcessEnv;
  readonly cwd?: string;
}

/** Native streaming needs device services and loopback, never a Project or provider account. */
export function confineManagedDeviceTool(input: {
  readonly tool: "serve-sim" | "serve-avd";
  readonly runtime: string;
  readonly entrypoint: string;
  readonly args: ReadonlyArray<string>;
  readonly environment: NodeJS.ProcessEnv;
  readonly stateDirectory: string;
  readonly platform?: NodeJS.Platform;
}): ManagedDeviceToolLaunch | undefined {
  try {
    const platform = input.platform ?? process.platform;
    const home = canonical(input.environment.HOME ?? homedir());
    const state = canonical(input.stateDirectory);
    const toolRoot = canonical(dirname(dirname(input.entrypoint)));
    const runtimeRoots = runtimeReadRoots(input.runtime, platform);
    const sdk =
      input.tool === "serve-avd"
        ? [
            input.environment.ANDROID_HOME,
            input.environment.ANDROID_SDK_ROOT,
            join(home, "Library", "Android", "sdk"),
            join(home, "Android", "Sdk"),
            join(home, "android-sdk"),
          ].filter((path): path is string => path !== undefined && existsSync(path))
        : [];
    const deviceRoots =
      input.tool === "serve-sim"
        ? [join(home, "Library", "Developer", "CoreSimulator")]
        : androidDeviceRoots(input.environment, home);
    const readRoots = [
      ...new Set(
        [
          toolRoot,
          ...runtimeRoots,
          ...sdk,
          ...deviceRoots,
          ...(input.tool === "serve-avd" ? [join(home, ".emulator_console_auth_token")] : []),
        ].map(canonical),
      ),
    ];
    const writeRoots = [state, ...deviceRoots.filter(existsSync).map(canonical)];
    // A configured SDK/runtime symlink must not turn a device grant into the home or root.
    if (
      [state, ...readRoots, ...writeRoots].some(
        (path) =>
          !isAbsolute(path) ||
          resolve(path) !== path ||
          path === sep ||
          path === home ||
          home.startsWith(`${path}${sep}`),
      )
    )
      return undefined;
    const env: NodeJS.ProcessEnv = { ...input.environment, TMPDIR: state, TMP: state, TEMP: state };
    if (input.tool === "serve-sim") {
      // Keep short commands and update probes in this sandbox and process.
      // The default control daemon would keep workers alive after desktop quit.
      env.SERVE_SIM_CONTROL = "0";
    } else {
      // The Linux capsule mounts canonical paths; the helper must name those
      // same locations when a configured SDK or device-state folder is a link.
      for (const key of [
        "ANDROID_HOME",
        "ANDROID_SDK_ROOT",
        "ANDROID_USER_HOME",
        "ANDROID_AVD_HOME",
      ]) {
        const path = env[key];
        if (path !== undefined) env[key] = canonical(path);
      }
    }
    if (platform === "darwin") {
      const sandbox = "/usr/bin/sandbox-exec";
      accessSync(sandbox, constants.X_OK);
      const quoted = (path: string) => JSON.stringify(path);
      const reads = [
        "/System",
        "/usr",
        "/bin",
        "/sbin",
        "/Library/Developer",
        "/Library/Apple",
        "/Library/Frameworks",
        "/Applications",
        "/opt",
        "/dev",
        "/private/etc",
        "/private/var/db/dyld",
        ...readRoots,
        state,
      ];
      env.PATH = reachableSearchPath(env.PATH, reads);
      const profile = [
        "(version 1)",
        "(deny default)",
        '(import "system.sb")',
        "(allow process-fork)",
        "(allow process-exec)",
        "(allow sysctl-read)",
        "(allow signal (target children))",
        '(allow file-read-metadata (literal "/private/var/select/sh"))',
        ...[...new Set([...readRoots, ...writeRoots].flatMap(ancestors))].map(
          (path) => `(allow file-read-metadata (literal ${quoted(path)}))`,
        ),
        '(allow network-inbound (local ip "localhost:*"))',
        '(allow network-outbound (remote ip "localhost:*"))',
        '(allow network-bind (local ip "localhost:*"))',
        ...reads.map((path) => `(allow file-read* (subpath ${quoted(path)}))`),
        ...writeRoots.map((path) => `(allow file-write* (subpath ${quoted(path)}))`),
        '(allow file-write* (literal "/dev/null"))',
        ...(input.tool === "serve-sim"
          ? [
              // A Simulator hands its screen over as an IOSurface. Refused this,
              // serve-sim starts and then crashes at the first picture.
              '(allow iokit-open-user-client (iokit-user-client-class "IOSurfaceRootUserClient"))',
              '(allow mach-lookup (global-name-prefix "com.apple.CoreSimulator."))',
              '(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo"))',
              '(allow file-read* (subpath "/private/var/run/com.apple.CoreSimulator"))',
              '(allow file-read* (subpath "/private/var/run/com.apple.security.cryptexd/mnt"))',
              // `xcrun` reads whether Xcode's licence was accepted and resolves
              // its SDK through /Library before it runs `simctl`. Refused
              // either, serve-sim takes a booted Simulator for one it must
              // start, and never answers.
              '(allow file-read* (literal "/Library/Preferences/com.apple.dt.Xcode.plist"))',
              '(allow file-read-metadata (literal "/Library"))',
              // The person's cache of where Xcode's tools are, read only: it
              // saves most of a second per call, and a tool that could write
              // it could name the program the person's own `xcrun` runs next.
              `(allow file-read* (literal ${quoted(xcrunCache(input.environment))}))`,
              // Each input command asks whether the stream's process is still
              // there before it sends. Signal 0 is that question and no more:
              // no process outside this sandbox can be stopped with it.
              "(allow signal (signal-number 0))",
            ]
          : []),
      ].join("\n");
      return {
        command: sandbox,
        args: ["-p", profile, "--", input.runtime, input.entrypoint, ...input.args],
        env,
        cwd: state,
      };
    }
    if (platform === "linux") {
      const bwrap = "/usr/bin/bwrap";
      accessSync(bwrap, constants.X_OK);
      const args = [
        "--die-with-parent",
        "--unshare-user",
        "--unshare-pid",
        "--unshare-uts",
        "--unshare-ipc",
        "--new-session",
        "--cap-drop",
        "ALL",
        "--proc",
        "/proc",
        "--dev",
        "/dev",
        "--tmpfs",
        "/tmp",
      ];
      // Keep the host network for the existing adb server and browser listeners.
      // Bubblewrap does not enforce the macOS loopback-only network boundary.
      for (const path of ["/usr", "/bin", "/sbin", "/lib", "/lib64", "/etc", "/opt", ...readRoots])
        if (existsSync(path)) args.push("--ro-bind", path, path);
      for (const path of writeRoots) args.push("--bind", path, path);
      args.push("--chdir", state, "--", input.runtime, input.entrypoint, ...input.args);
      return { command: bwrap, args, env, cwd: state };
    }
    return undefined;
  } catch {
    // Missing native sandbox support never launches the npm tool unconfined.
    return undefined;
  }
}

/**
 * Where the Android emulator keeps its devices. The device list is often moved
 * to another disk with a link at `~/.android/avd`, and a grant on the folder
 * holding the link does not reach what it names.
 */
function androidDeviceRoots(environment: NodeJS.ProcessEnv, home: string): ReadonlyArray<string> {
  const userHome = environment.ANDROID_USER_HOME ?? join(home, ".android");
  const devices = [environment.ANDROID_AVD_HOME, join(userHome, "avd")].filter(
    (path): path is string => path !== undefined && existsSync(path),
  );
  return [userHome, ...devices];
}

function xcrunCache(environment: NodeJS.ProcessEnv): string {
  return join(canonical(environment.TMPDIR ?? tmpdir()), "xcrun_db");
}

function runtimeReadRoots(runtimePath: string, platform: NodeJS.Platform): ReadonlyArray<string> {
  const runtimeDir = canonical(dirname(runtimePath));
  if (platform !== "darwin") return [runtimeDir];
  const roots = [runtimeDir];
  // A packaged macOS runtime lives at `<Bundle>.app/Contents/MacOS/<Name>`,
  // and `Octant Runtime.app` lives inside `<App>.app/Contents/Frameworks` where
  // dyld loads `Electron Framework.framework`. Granting the helper bundle and
  // its enclosing `Contents/Frameworks` keeps installs outside `/Applications`
  // working without exposing the surrounding user folder.
  if (basename(runtimeDir) === "MacOS" && basename(dirname(runtimeDir)) === "Contents") {
    const bundleRoot = dirname(dirname(runtimeDir));
    if (basename(bundleRoot).endsWith(".app")) {
      roots.push(bundleRoot);
      const frameworks = dirname(bundleRoot);
      if (
        basename(frameworks) === "Frameworks" &&
        basename(dirname(frameworks)) === "Contents" &&
        basename(dirname(dirname(frameworks))).endsWith(".app")
      ) {
        roots.push(frameworks);
      }
    }
  }
  return roots;
}

function ancestors(path: string): ReadonlyArray<string> {
  const paths: string[] = [];
  for (let parent = dirname(path); parent !== dirname(parent); parent = dirname(parent))
    paths.push(parent);
  return paths;
}

function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** Where macOS keeps the programs the device tools call, such as `xcrun`. */
const SYSTEM_PROGRAM_FOLDERS = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];

/**
 * The person's search path without the folders this sandbox refuses. A lookup
 * passes over a refused folder, but one reached through a link stops it with
 * "not permitted": with a linked `~/.bun` in the path the tool never found
 * `xcrun`, and its stream never started.
 */
function reachableSearchPath(searchPath: string | undefined, reads: ReadonlyArray<string>): string {
  const reachable = (searchPath ?? "")
    .split(":")
    .filter((folder) => isAbsolute(folder))
    .map(canonical)
    .filter((folder) =>
      reads.some((root) => folder === root || folder.startsWith(`${root}${sep}`)),
    );
  return [...new Set([...reachable, ...SYSTEM_PROGRAM_FOLDERS])].join(":");
}
