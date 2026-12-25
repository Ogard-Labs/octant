import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { chmod, link, lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, win32 } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import type { HostRuntimePaths, HostLogReadResult, HostLogReadOptions } from "@octant/host-runtime";
import {
  BoundedHostLogStore,
  deriveInstallRootFromLauncher,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  isHttpsUrl,
  isWindowsSystemRoot,
  windowsLogonEntryPresent,
  WINDOWS_LOGON_ENTRY_KEY as WINDOWS_RUN_KEY,
  WINDOWS_LOGON_ENTRY_VALUE as WINDOWS_RUN_VALUE,
} from "@octant/host-runtime";

const execFileAsync = promisify(execFile);
const LAUNCHD_LABEL = "app.octant.server";
const LAUNCHD_STOP_POLL_MS = 50;
const LAUNCHD_STOP_ATTEMPTS = 200;
const SYSTEMD_UNIT = "octant.service";
// systemctl waits for the supervisor to finish. Allow the default 90-second
// stop window plus time for the user manager to report the result.
const SYSTEMD_STOP_TIMEOUT_MS = 95_000;

export type ServiceManagerKind = "launchd" | "systemd" | "run-key" | "task-scheduler";
export type ServiceSessionState = "active" | "logged-out" | "unknown";
export type ServiceLingeringState = "enabled" | "disabled" | "unknown";
export type ManagedOwnerState =
  | "none"
  | "starting"
  | "ready"
  | "degraded"
  | "incompatible"
  | "unauthorized";

export interface UserServiceStatus {
  readonly kind: ServiceManagerKind;
  readonly installed: boolean;
  readonly enabled: boolean;
  readonly active: boolean;
  readonly session: ServiceSessionState;
  readonly lingering: ServiceLingeringState;
  readonly ownerState?: ManagedOwnerState;
  readonly restartFailures?: number;
  readonly crashLoop?: boolean;
}

export interface UserServiceManager {
  readonly kind: ServiceManagerKind;
  /** Publish a new login service without replacement. Recheck it through readiness. */
  createAndStart?(): Promise<(ownerPid?: number) => Promise<void>>;
  /** Check an existing service descriptor without writing it or stopping the owner. */
  checkInstallTarget?(): Promise<void>;
  install(): Promise<void>;
  /** Stops the service and removes its descriptor; a service that is absent is left absent. */
  uninstall(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  enable(): Promise<void>;
  disable(): Promise<void>;
  status(): Promise<UserServiceStatus>;
  logs(options?: HostLogReadOptions): Promise<HostLogReadResult>;
}

export function userServiceStartup(
  manager: Pick<UserServiceManager, "install" | "disable" | "enable" | "status" | "kind">,
) {
  return {
    read: async () => (await manager.status()).enabled,
    write: async (enabled: boolean) => {
      if (!enabled) return manager.disable();
      // A disabled launchd label refuses bootstrap. systemd needs the unit
      // on disk before it can enable it.
      if (manager.kind === "launchd") await manager.enable();
      await manager.install();
      if (manager.kind !== "launchd") await manager.enable();
    },
  };
}

/**
 * The data folder the installed per-user service names with `OCTANT_DATA_DIR`,
 * if it names one. `octant server install` writes it into the service, which
 * then starts on that folder whatever the desktop later chooses, so the
 * desktop does not move a folder a service names. The desktop's own
 * background service names none.
 */
export async function installedUserServiceDataFolder(input: {
  readonly home: string;
  readonly platform: NodeJS.Platform;
}): Promise<string | undefined> {
  let descriptor: string;
  try {
    descriptor = await readFile(
      input.platform === "darwin"
        ? join(input.home, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`)
        : join(input.home, ".config", "systemd", "user", SYSTEMD_UNIT),
      "utf8",
    );
  } catch {
    return undefined;
  }
  if (input.platform === "darwin") {
    const named = /<key>OCTANT_DATA_DIR<\/key><string>([^<]*)<\/string>/.exec(descriptor)?.[1];
    return named === undefined ? undefined : unescapeXml(named);
  }
  for (const line of descriptor.split("\n")) {
    if (!line.startsWith("Environment=")) continue;
    const assignment = systemdUnquote(line.slice("Environment=".length));
    if (assignment.startsWith("OCTANT_DATA_DIR="))
      return assignment.slice("OCTANT_DATA_DIR=".length);
  }
  return undefined;
}

export async function installedUserServiceIsDesktop(input: {
  readonly home: string;
  readonly platform: NodeJS.Platform;
}): Promise<boolean> {
  try {
    const descriptor = await readFile(
      input.platform === "darwin"
        ? join(input.home, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`)
        : join(input.home, ".config", "systemd", "user", SYSTEMD_UNIT),
      "utf8",
    );
    return descriptor.includes("--octant-background-service");
  } catch {
    return false;
  }
}

export class ServiceManagerError extends Error {
  readonly code: "manager-unavailable" | "manager-failed" | "unsafe-descriptor";

  constructor(code: ServiceManagerError["code"], message: string) {
    super(message);
    this.name = "ServiceManagerError";
    this.code = code;
  }
}

export interface ServiceCommandRunner {
  run(
    command: string,
    args: readonly string[],
  ): Promise<{ readonly stdout: string; readonly stderr: string }>;
}

export interface UserServiceManagerOptions {
  readonly paths: HostRuntimePaths;
  readonly uid: number;
  readonly home?: string;
  readonly executable?: string;
  /** The script/module passed to a runtime-hosted CLI such as Bun. */
  readonly cliEntryPoint?: string;
  /** Non-secret environment inherited by the foreground host runtime. */
  readonly runtimeEnvironment?: Readonly<Record<string, string | undefined>>;
  readonly runner?: ServiceCommandRunner;
  readonly sleep?: (milliseconds: number) => Promise<void>;
  readonly platform?: NodeJS.Platform;
  /**
   * Runs `executable` with exactly these arguments instead of the CLI's
   * `server run`, and passes no environment. The desktop app uses this to
   * start its own host without a window: the app resolves its own paths the
   * way it does when a person opens it.
   */
  readonly hostArguments?: readonly string[];
}

export function createUserServiceManager(options: UserServiceManagerOptions): UserServiceManager {
  const platform = options.platform ?? process.platform;
  if (platform === "darwin") return createLaunchdUserServiceManager(options);
  if (platform === "linux") return createSystemdUserServiceManager(options);
  throw new ServiceManagerError(
    "manager-unavailable",
    "Octant has no service manager for this platform.",
  );
}

export function createLaunchdUserServiceManager(
  options: UserServiceManagerOptions,
): UserServiceManager {
  const runner = options.runner ?? nodeServiceCommandRunner;
  const sleep =
    options.sleep ??
    ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const home = options.home ?? homedir();
  const descriptorPath = join(home, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
  const invocation = resolveServiceInvocation(options);
  const logStore = new BoundedHostLogStore({ path: options.paths.serviceLogPath });
  let installed = false;

  return {
    kind: "launchd",
    createAndStart: async () => {
      // A stopped job can remain loaded after its plist disappears.
      const loaded = await runManagerStatusCommand(
        runner,
        "/bin/launchctl",
        ["print", `gui/${options.uid}/${LAUNCHD_LABEL}`],
        [3, 113],
      );
      if (loaded !== undefined)
        throw new ServiceManagerError("unsafe-descriptor", "A launch agent is already loaded.");
      const verify = await createPrivateDescriptor(
        descriptorPath,
        launchdDescriptor(invocation),
        options.uid,
      );
      await runManagerCommand(runner, "/bin/launchctl", [
        "enable",
        `gui/${options.uid}/${LAUNCHD_LABEL}`,
      ]);
      await verify();
      // RunAtLoad starts this job. Never kickstart an independently loaded label.
      await runManagerCommand(runner, "/bin/launchctl", [
        "bootstrap",
        `gui/${options.uid}`,
        descriptorPath,
      ]);
      await verify();
      return async (ownerPid) => {
        await verify();
        if (ownerPid === undefined) return;
        const job = await runManagerCommand(runner, "/bin/launchctl", [
          "print",
          `gui/${options.uid}/${LAUNCHD_LABEL}`,
        ]);
        if (!/^\s*state\s*=\s*running\s*$/m.test(job.stdout))
          throw new ServiceManagerError(
            "unsafe-descriptor",
            "The new launch agent is not running.",
          );
        await verifySupervisor(runner, ownerPid, /^\s*pid\s*=\s*(\d+)\s*$/m.exec(job.stdout)?.[1]);
      };
    },
    install: async () => {
      const descriptor = launchdDescriptor(invocation);
      await mkdir(dirname(descriptorPath), { recursive: true, mode: 0o700 });
      await writePrivateDescriptor(descriptorPath, descriptor, options.uid);
      installed = true;
      try {
        await runner.run("/bin/launchctl", ["bootstrap", `gui/${options.uid}`, descriptorPath]);
      } catch (error) {
        // Re-enabling a live login job can return EIO from bootstrap, even
        // though the running job is healthy and next login reads the new file.
        if (!isAlreadyLoaded(error)) {
          const loaded = await runManagerStatusCommand(
            runner,
            "/bin/launchctl",
            ["print", `gui/${options.uid}/${LAUNCHD_LABEL}`],
            [3, 113],
          );
          if (loaded === undefined) throw mapManagerError(error, "launchctl");
        }
      }
    },
    uninstall: async () => {
      try {
        await runner.run("/bin/launchctl", ["bootout", `gui/${options.uid}/${LAUNCHD_LABEL}`]);
      } catch (error) {
        // launchctl exits 3 or 113 for a label it has not loaded, which is
        // the state uninstall wants.
        if (!isExpectedExit(error, [3, 113])) throw mapManagerError(error, "launchctl");
      }
      await rm(descriptorPath, { force: true });
      installed = false;
    },
    start: async () => {
      await runManagerCommand(runner, "/bin/launchctl", [
        "kickstart",
        `gui/${options.uid}/${LAUNCHD_LABEL}`,
      ]);
    },
    stop: async () => {
      // `launchctl kill` delivers SIGTERM asynchronously and exits 3 or 113 when
      // the job is already stopped or unloaded; wait until launchd reports it
      // is no longer running so callers like rollback do not race shutdown.
      const signaled = await runManagerStatusCommand(
        runner,
        "/bin/launchctl",
        ["kill", "SIGTERM", `gui/${options.uid}/${LAUNCHD_LABEL}`],
        [3, 113],
      );
      if (signaled === undefined) return;
      for (let attempt = 0; attempt < LAUNCHD_STOP_ATTEMPTS; attempt += 1) {
        const result = await runManagerStatusCommand(
          runner,
          "/bin/launchctl",
          ["print", `gui/${options.uid}/${LAUNCHD_LABEL}`],
          [3, 113],
        );
        if (result === undefined || !/\bstate\s*=\s*running\b/i.test(result.stdout)) {
          return;
        }
        if (attempt + 1 < LAUNCHD_STOP_ATTEMPTS) {
          await sleep(LAUNCHD_STOP_POLL_MS);
        }
      }
      throw new ServiceManagerError(
        "manager-failed",
        "The per-user /bin/launchctl service did not stop after SIGTERM.",
      );
    },
    enable: async () => {
      await runManagerCommand(runner, "/bin/launchctl", [
        "enable",
        `gui/${options.uid}/${LAUNCHD_LABEL}`,
      ]);
    },
    disable: async () => {
      await runManagerCommand(runner, "/bin/launchctl", [
        "disable",
        `gui/${options.uid}/${LAUNCHD_LABEL}`,
      ]);
    },
    status: async () => {
      const result = await runManagerStatusCommand(
        runner,
        "/bin/launchctl",
        ["print", `gui/${options.uid}/${LAUNCHD_LABEL}`],
        [3, 113],
      );
      // The descriptor on disk is what a login reads, so it decides whether
      // the service is installed, whatever this process did earlier.
      installed = await descriptorExists(descriptorPath);
      const disabled = installed
        ? await runManagerCommand(runner, "/bin/launchctl", [
            "print-disabled",
            `gui/${options.uid}`,
          ])
        : undefined;
      const enabled =
        installed &&
        !/^\s*"app\.octant\.server"\s*=>\s*(?:disabled|true)\b/m.test(disabled?.stdout ?? "");
      if (result === undefined) {
        return {
          kind: "launchd",
          installed,
          enabled,
          active: false,
          session: "active",
          lingering: "unknown",
        };
      }
      return {
        kind: "launchd",
        installed,
        enabled,
        active: /\bstate\s*=\s*running\b/i.test(result.stdout),
        session: "active",
        lingering: "unknown",
        crashLoop: /\blast exit code\s*=\s*[1-9]\d*\b/i.test(result.stdout),
      };
    },
    logs: (readOptions) => logStore.read(readOptions),
  };
}

export function createSystemdUserServiceManager(
  options: UserServiceManagerOptions,
): UserServiceManager {
  const runner = options.runner ?? nodeServiceCommandRunner;
  const home = options.home ?? homedir();
  const unitPath = join(home, ".config", "systemd", "user", SYSTEMD_UNIT);
  const invocation = resolveServiceInvocation(options);
  const logStore = new BoundedHostLogStore({ path: options.paths.serviceLogPath });
  let installed = false;

  const runSystemctl = (args: readonly string[]) =>
    runManagerCommand(runner, "/usr/bin/systemctl", ["--user", "--no-ask-password", ...args]);
  const runSystemctlStatus = (args: readonly string[], expectedExitCodes: readonly number[]) =>
    runManagerStatusCommand(
      runner,
      "/usr/bin/systemctl",
      ["--user", "--no-ask-password", ...args],
      expectedExitCodes,
    );

  // An inactive, disabled unit need not live at our default path. Ask the
  // manager which fragment and overrides it would actually execute.
  const requireUnit = async (expected: "absent" | "created") => {
    const result = await runSystemctl([
      "show",
      SYSTEMD_UNIT,
      "--all",
      "--property=LoadState,FragmentPath,DropInPaths,MainPID",
    ]);
    const { LoadState, FragmentPath, DropInPaths, MainPID } = parseSystemdProperties(result.stdout);
    if (
      LoadState !== (expected === "absent" ? "not-found" : "loaded") ||
      FragmentPath !== (expected === "absent" ? "" : unitPath) ||
      DropInPaths === undefined ||
      DropInPaths.includes("/octant.service.d/")
    )
      throw new ServiceManagerError(
        "unsafe-descriptor",
        "Octant cannot verify the systemd user unit.",
      );
    return MainPID;
  };

  return {
    kind: "systemd",
    createAndStart: async () => {
      await requireUnit("absent");
      const verifyDescriptor = await createPrivateDescriptor(
        unitPath,
        systemdUnit(invocation, options.hostArguments !== undefined),
        options.uid,
      );
      const verify = async (ownerPid?: number) => {
        const supervisor = await requireUnit("created");
        await verifyDescriptor();
        if (ownerPid !== undefined) await verifySupervisor(runner, ownerPid, supervisor);
      };
      await runSystemctl(["daemon-reload"]);
      await verify();
      await runSystemctl(["enable", SYSTEMD_UNIT]);
      await verify();
      await runSystemctl(["start", SYSTEMD_UNIT]);
      await verify();
      return verify;
    },
    checkInstallTarget: () => checkPrivateDescriptor(unitPath, options.uid),
    install: async () => {
      await mkdir(dirname(unitPath), { recursive: true, mode: 0o700 });
      await writePrivateDescriptor(
        unitPath,
        systemdUnit(invocation, options.hostArguments !== undefined),
        options.uid,
      );
      installed = true;
      await runSystemctl(["daemon-reload"]);
    },
    uninstall: async () => {
      // `disable --now` on a unit systemd does not know exits 1 or 5; either
      // way nothing is left running or enabled.
      await runSystemctlStatus(["disable", "--now", SYSTEMD_UNIT], [1, 5]);
      await rm(unitPath, { force: true });
      installed = false;
      await runSystemctl(["daemon-reload"]);
    },
    start: () => runSystemctl(["start", SYSTEMD_UNIT]).then(() => undefined),
    stop: () => runSystemctl(["stop", SYSTEMD_UNIT]).then(() => undefined),
    // Desktop and CLI use the same unit name with different login targets.
    // Replace old wants links when switching between installations.
    enable: () => runSystemctl(["reenable", SYSTEMD_UNIT]).then(() => undefined),
    disable: () => runSystemctl(["disable", SYSTEMD_UNIT]).then(() => undefined),
    status: async () => {
      installed = await descriptorExists(unitPath);
      try {
        const [activeResult, enabledResult, session, lingering] = await Promise.all([
          // Exit 4 is systemd's "no such unit": the unit is not installed yet,
          // which is stopped and disabled, not a manager failure.
          runSystemctlStatus(["is-active", SYSTEMD_UNIT], [3, 4]),
          runSystemctlStatus(["is-enabled", SYSTEMD_UNIT], [1, 4, 5]),
          runner
            .run("/usr/bin/loginctl", [
              "show-user",
              String(options.uid),
              "--property=State",
              "--value",
            ])
            .catch(() => ({ stdout: "", stderr: "" })),
          runner
            .run("/usr/bin/loginctl", [
              "show-user",
              String(options.uid),
              "--property=Linger",
              "--value",
            ])
            .catch(() => ({ stdout: "", stderr: "" })),
        ]);
        const detailsResult = await runSystemctlStatus(
          ["show", SYSTEMD_UNIT, "--property=ActiveState,UnitFileState,NRestarts,Result"],
          [1, 5],
        );
        const properties = parseSystemdProperties(detailsResult?.stdout ?? "");
        const restartFailures = Number(properties.NRestarts ?? "0");
        const sessionState = session.stdout.trim();
        const lingeringState = lingering.stdout.trim();
        return {
          kind: "systemd",
          installed,
          enabled: enabledResult !== undefined,
          active: activeResult !== undefined,
          session:
            sessionState === ""
              ? "unknown"
              : /active/i.test(sessionState)
                ? "active"
                : "logged-out",
          lingering:
            lingeringState === ""
              ? "unknown"
              : /^yes\s*$/i.test(lingeringState)
                ? "enabled"
                : "disabled",
          ...(Number.isSafeInteger(restartFailures) && restartFailures > 0
            ? { restartFailures }
            : {}),
          crashLoop:
            Number.isSafeInteger(restartFailures) && restartFailures >= 5
              ? true
              : properties.Result === "failed" && activeResult === undefined,
        };
      } catch (error) {
        if (error instanceof ServiceManagerError) throw error;
        throw mapManagerError(error, "systemctl");
      }
    },
    logs: (readOptions) => logStore.read(readOptions),
  };
}

interface ServiceInvocation {
  readonly command: string;
  readonly args: readonly string[];
  readonly environment: Readonly<Record<string, string>>;
}

function resolveServiceInvocation(options: UserServiceManagerOptions): ServiceInvocation {
  const entryPoint =
    options.cliEntryPoint ??
    (options.executable === undefined ? resolveCurrentCliEntryPoint() : undefined);
  const launcher =
    options.executable === undefined && options.hostArguments === undefined
      ? installedBuildLauncher(
          entryPoint,
          (options.runtimeEnvironment ?? process.env)["OCTANT_CLI_LAUNCHER"],
        )
      : undefined;
  const command = launcher ?? options.executable ?? process.execPath;
  const runtimeEntryPoint = launcher === undefined ? entryPoint : undefined;
  const args =
    options.hostArguments ??
    (runtimeEntryPoint === undefined ? ["server", "run"] : [runtimeEntryPoint, "server", "run"]);
  const environment =
    options.hostArguments === undefined ? resolveServiceEnvironment(options, launcher) : {};
  if (!isAbsolute(command)) {
    throw new ServiceManagerError(
      "unsafe-descriptor",
      "Managed service runtime must be an absolute executable path.",
    );
  }
  if (runtimeEntryPoint !== undefined && !isAbsolute(runtimeEntryPoint)) {
    throw new ServiceManagerError(
      "unsafe-descriptor",
      "Managed service CLI entrypoint must be an absolute path.",
    );
  }
  assertSafeDescriptorValue(command);
  for (const argument of args) assertSafeDescriptorValue(argument);
  for (const [key, value] of Object.entries(environment)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) {
      throw new ServiceManagerError("unsafe-descriptor", "Service environment key is unsafe.");
    }
    assertSafeDescriptorValue(value);
  }
  return { command, args, environment };
}

/**
 * An installed headless build's `bin/octant` launcher, when the CLI runs as that
 * build's `bin/octant.mjs`. The service runs the launcher rather than this
 * process's runtime: the kernel reports a runtime reached through the install's
 * `current` link by its version's own path, so recording it would keep the
 * service on that version's Bun after an upgrade. Bun resolves the entry
 * point's links too, so the entry point names the version as well; the
 * launcher reports the path it was started from in `OCTANT_CLI_LAUNCHER`,
 * which is used when it is the launcher beside this entry point.
 */
function installedBuildLauncher(
  entryPoint: string | undefined,
  reportedLauncher: string | undefined,
): string | undefined {
  if (entryPoint === undefined || basename(entryPoint) !== "octant.mjs") return undefined;
  const bin = dirname(entryPoint);
  const launcher = join(bin, "octant");
  if (
    !existsSync(launcher) ||
    !existsSync(join(dirname(bin), HEADLESS_ARTIFACT_MANIFEST_FILENAME))
  ) {
    return undefined;
  }
  if (
    reportedLauncher !== undefined &&
    isAbsolute(reportedLauncher) &&
    basename(reportedLauncher) === "octant" &&
    sameDirectory(dirname(reportedLauncher), bin)
  ) {
    return reportedLauncher;
  }
  return launcher;
}

function sameDirectory(left: string, right: string): boolean {
  try {
    return realpathSync(left) === realpathSync(right);
  } catch {
    return false;
  }
}

export function resolveCurrentCliEntryPoint(): string {
  const current = process.argv[1];
  if (current !== undefined && isAbsolute(current)) {
    // Windows hands the entry point over with backslashes.
    const filename = current.split(/[\\/]/).pop() ?? "";
    if (/^(?:bin\.(?:ts|js|mjs)|octant(?:\.mjs)?)$/.test(filename)) return current;
  }
  return fileURLToPath(new URL("./bin.ts", import.meta.url));
}

/**
 * Minimal explicit environment allowlist copied into a per-user service
 * descriptor. Unrelated variables and shell secrets are excluded.
 */
export const ALLOWED_SERVICE_ENVIRONMENT_KEYS = [
  "OCTANT_SERVER_PORT",
  "OCTANT_PACKAGED_RUNTIME",
  "OCTANT_CODE_FILE_HELPER_PATH",
  "OCTANT_SANDBOX_SCOPE_PATH",
  "OCTANT_INSTALL_ROOT",
  "OCTANT_LOGS_DIR",
  "OCTANT_UPDATE_FEED_BASE_URL",
] as const;

function resolveServiceEnvironment(
  options: UserServiceManagerOptions,
  launcher?: string,
): Readonly<Record<string, string>> {
  const source = options.runtimeEnvironment ?? process.env;
  const environment: Record<string, string> = {
    OCTANT_HOST_SERVICE_MODE: "service",
  };

  // The service must inherit the same path authority as the foreground CLI.
  // Explicit data roots are canonical; non-default Linux XDG roots are kept
  // when they are the source of config/state paths. The socket path remains
  // deterministic from the persisted data root and uid.
  const dataBackedPaths =
    options.paths.platform === "darwin" ||
    (options.paths.configDirectory === join(options.paths.dataDirectory, "config") &&
      options.paths.stateDirectory === join(options.paths.dataDirectory, "state"));
  if (source.OCTANT_DATA_DIR !== undefined || dataBackedPaths) {
    environment.OCTANT_DATA_DIR = options.paths.dataDirectory;
  } else {
    environment.XDG_DATA_HOME = dirname(options.paths.dataDirectory);
    environment.XDG_CONFIG_HOME = dirname(options.paths.configDirectory);
    environment.XDG_STATE_HOME = dirname(options.paths.stateDirectory);
  }

  for (const key of ALLOWED_SERVICE_ENVIRONMENT_KEYS) {
    const raw = source[key];
    if (raw === undefined) continue;
    const value = raw.trim();
    if (value.length === 0) continue;
    if (key === "OCTANT_INSTALL_ROOT" || key === "OCTANT_LOGS_DIR") {
      if (!isAbsolute(value)) {
        throw new ServiceManagerError("unsafe-descriptor", `${key} must be an absolute path.`);
      }
      environment[key] = value;
      continue;
    }
    if (key === "OCTANT_UPDATE_FEED_BASE_URL") {
      if (!isHttpsUrl(value)) {
        throw new ServiceManagerError(
          "unsafe-descriptor",
          "OCTANT_UPDATE_FEED_BASE_URL must be an https URL without embedded credentials.",
        );
      }
      let end = value.length;
      while (end > 0 && value[end - 1] === "/") end -= 1;
      environment[key] = value.slice(0, end);
      continue;
    }
    environment[key] = raw;
  }

  if (environment.OCTANT_INSTALL_ROOT === undefined && launcher !== undefined) {
    const derived = deriveInstallRootFromLauncher(launcher);
    const defaultInstallRoot = join(options.paths.stateDirectory, "install");
    if (derived !== undefined && derived !== defaultInstallRoot) {
      environment.OCTANT_INSTALL_ROOT = derived;
    }
  }
  return environment;
}

function launchdDescriptor(invocation: ServiceInvocation): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0"><dict>',
    `<key>Label</key><string>${LAUNCHD_LABEL}</string>`,
    "<key>ProgramArguments</key><array>",
    `<string>${escapeXml(invocation.command)}</string>${invocation.args
      .map((argument) => `<string>${escapeXml(argument)}</string>`)
      .join("")}`,
    "</array>",
    `<key>EnvironmentVariables</key><dict>${Object.entries(invocation.environment)
      .map(([key, value]) => `<key>${escapeXml(key)}</key><string>${escapeXml(value)}</string>`)
      .join("")}</dict>`,
    "<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>",
    "<key>ThrottleInterval</key><integer>30</integer>",
    "<key>RunAtLoad</key><true/>",
    "</dict></plist>\n",
  ].join("");
}

function systemdUnit(invocation: ServiceInvocation, desktop: boolean): string {
  return [
    "[Unit]",
    "Description=Octant per-user host service",
    ...(desktop
      ? ["PartOf=graphical-session.target", "After=graphical-session-pre.target"]
      : ["Wants=network-online.target", "After=network-online.target"]),
    "StartLimitIntervalSec=60s",
    "StartLimitBurst=5",
    "",
    "[Service]",
    `ExecStart=:${[invocation.command, ...invocation.args].map(systemdQuote).join(" ")}`,
    ...Object.entries(invocation.environment).map(
      ([key, value]) => `Environment=${systemdQuote(`${key}=${value}`)}`,
    ),
    // The CLI supervisor forwards SIGTERM. Sending it to the child twice
    // can interrupt a clean stop and report exit 143.
    ...(desktop ? [] : ["KillMode=mixed"]),
    "Restart=on-failure",
    "RestartSec=1s",
    "",
    "[Install]",
    desktop ? "WantedBy=graphical-session.target" : "WantedBy=default.target",
    "",
  ].join("\n");
}

function assertSafeDescriptorValue(value: string): void {
  if (
    value.length === 0 ||
    value.includes("\0") ||
    value.includes("\n") ||
    value.includes("\r") ||
    /(?:secret|token|password|credential|authorization|api[_-]?key)/i.test(value)
  ) {
    throw new ServiceManagerError(
      "unsafe-descriptor",
      "Service descriptor contains unsafe authority material.",
    );
  }
}

function unescapeXml(value: string): string {
  return value.replace(
    /&(amp|lt|gt|quot|apos);/g,
    (_entity, name: string) =>
      ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[name] ?? `&${name};`,
  );
}

function escapeXml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[character] ?? character,
  );
}

/** Reverses `systemdQuote` for one value. */
function systemdUnquote(value: string): string {
  const unquoted =
    value.startsWith('"') && value.endsWith('"') && value.length >= 2
      ? value.slice(1, -1).replace(/\\(["\\])/g, "$1")
      : value;
  return unquoted.replaceAll("%%", "%");
}

function systemdQuote(literal: string): string {
  const value = literal.replaceAll("%", "%%");
  if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(value)) return value;
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

function parseSystemdProperties(output: string): Record<string, string> {
  const properties: Record<string, string> = {};
  for (const line of output.split("\n")) {
    const separator = line.indexOf("=");
    if (separator <= 0) continue;
    properties[line.slice(0, separator)] = line.slice(separator + 1).trim();
  }
  return properties;
}

export const nodeServiceCommandRunner: ServiceCommandRunner = {
  run: async (command, args) => {
    const waitsForStop =
      command === "/usr/bin/systemctl" &&
      (args.includes("stop") || (args.includes("disable") && args.includes("--now")));
    try {
      return await execFileAsync(command, [...args], {
        shell: false,
        timeout: waitsForStop ? SYSTEMD_STOP_TIMEOUT_MS : 5_000,
        maxBuffer: 64 * 1_024,
        env: { ...process.env, LC_ALL: "C" },
      });
    } catch (error) {
      if (isCommandUnavailable(error)) throw managerUnavailable(command);
      throw error;
    }
  },
};

function managerUnavailable(command: string): ServiceManagerError {
  return new ServiceManagerError(
    "manager-unavailable",
    `The per-user ${command} manager is unavailable.`,
  );
}

async function checkPrivateDescriptor(path: string, uid: number): Promise<void> {
  try {
    const existing = await lstat(path);
    if (
      existing.isSymbolicLink() ||
      !existing.isFile() ||
      existing.uid !== uid ||
      (existing.mode & 0o077) !== 0
    ) {
      throw new ServiceManagerError("unsafe-descriptor", "Existing service descriptor is unsafe.");
    }
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
}

/** The managed CLI supervises one direct host child. A separate service may have won ownership. */
async function verifySupervisor(
  runner: ServiceCommandRunner,
  ownerPid: number,
  supervisor: string | undefined,
) {
  if (
    !supervisor ||
    !/^[1-9][0-9]*$/.test(supervisor) ||
    supervisor === "1" ||
    (
      await runManagerCommand(runner, "/bin/ps", ["-p", String(ownerPid), "-o", "ppid="])
    ).stdout.trim() !== supervisor
  )
    throw new ServiceManagerError(
      "unsafe-descriptor",
      "The running owner does not belong to the new service.",
    );
}

/** Publish a complete file atomically. An existing name, including a link, always wins. */
async function createPrivateDescriptor(path: string, contents: string, uid: number) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, contents, { flag: "wx", mode: 0o600 });
  const original = await lstat(temporary);
  try {
    await link(temporary, path);
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST")
      throw new ServiceManagerError("unsafe-descriptor", "An existing service cannot be replaced.");
    throw error;
  } finally {
    await rm(temporary);
  }
  const verify = async () => {
    const current = await lstat(path);
    if (
      !current.isFile() ||
      current.uid !== uid ||
      (current.mode & 0o077) !== 0 ||
      current.dev !== original.dev ||
      current.ino !== original.ino ||
      (await readFile(path, "utf8")) !== contents
    )
      throw new ServiceManagerError("unsafe-descriptor", "The new service descriptor changed.");
  };
  await verify();
  return verify;
}

async function writePrivateDescriptor(path: string, contents: string, uid: number): Promise<void> {
  await checkPrivateDescriptor(path, uid);
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, contents, { encoding: "utf8", mode: 0o600 });
  await chmod(temporary, 0o600);
  await rename(temporary, path);
}

function isCommandUnavailable(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    ((error as { readonly code?: unknown }).code === "ENOENT" ||
      (error as { readonly code?: unknown }).code === "ENOTSUP")
  );
}

async function runManagerCommand(
  runner: ServiceCommandRunner,
  command: string,
  args: readonly string[],
): Promise<{ readonly stdout: string; readonly stderr: string }> {
  try {
    return await runner.run(command, args);
  } catch (error) {
    throw mapManagerError(error, command);
  }
}

async function runManagerStatusCommand(
  runner: ServiceCommandRunner,
  command: string,
  args: readonly string[],
  expectedExitCodes: readonly number[],
): Promise<{ readonly stdout: string; readonly stderr: string } | undefined> {
  try {
    return await runner.run(command, args);
  } catch (error) {
    if (error instanceof ServiceManagerError) throw error;
    if (isCommandUnavailable(error)) throw managerUnavailable(command);
    if (isExpectedExit(error, expectedExitCodes)) return undefined;
    throw mapManagerError(error, command);
  }
}

function mapManagerError(error: unknown, command: string): ServiceManagerError {
  if (error instanceof ServiceManagerError) return error;
  if (isCommandUnavailable(error)) return managerUnavailable(command);
  return new ServiceManagerError(
    "manager-failed",
    `The per-user ${command} manager command failed.`,
  );
}

function isExpectedExit(error: unknown, expectedExitCodes: readonly number[]): boolean {
  if (typeof error !== "object" || error === null) return false;
  const record = error as { readonly code?: unknown; readonly status?: unknown };
  const code = typeof record.code === "number" ? record.code : record.status;
  return typeof code === "number" && expectedExitCodes.includes(code);
}

function isAlreadyLoaded(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const record = error as { readonly message?: unknown; readonly stderr?: unknown };
  const text = `${typeof record.message === "string" ? record.message : ""} ${typeof record.stderr === "string" ? record.stderr : ""}`;
  return /already\s+(?:bootstrapped|loaded)|service\s+already\s+loaded/i.test(text);
}

async function descriptorExists(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isFile();
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === "ENOENT"
  );
}

const WINDOWS_POLL_MS = 250;
const WINDOWS_START_ATTEMPTS = 120;
const WINDOWS_GRACEFUL_STOP_ATTEMPTS = 40;
const WINDOWS_FORCED_STOP_ATTEMPTS = 20;

/**
 * What the native owner lookup proves about the host. `running` carries the
 * process ID only after the owner answered an authenticated status request
 * whose PID and process birth match its native record; `unanswered` is a
 * record whose pipe did not answer, which may be a host still starting or
 * exiting.
 */
export type WindowsHostObservation =
  | { readonly status: "running"; readonly pid: number }
  | { readonly status: "absent" }
  | { readonly status: "unanswered" };

export interface WindowsHostOwnerPort {
  observe(): Promise<WindowsHostObservation>;
  /** Sends the authenticated graceful stop; false when no owner accepted it. */
  requestStop(): Promise<boolean>;
}

export interface WindowsHostSpawnSpec {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
}

export interface WindowsUserServiceManagerOptions {
  /** The Windows folder; reg.exe and taskkill.exe run from its System32 by absolute path. */
  readonly systemRoot: string;
  /** The CLI's own `server start`, as an absolute executable and its arguments. */
  readonly logonCommand: readonly string[];
  /** The host process a start launches; called once per start for a fresh instance. */
  readonly host: () => WindowsHostSpawnSpec;
  readonly owner: WindowsHostOwnerPort;
  readonly logs: (options?: HostLogReadOptions) => Promise<HostLogReadResult>;
  readonly runner?: ServiceCommandRunner;
  readonly spawn?: (spec: WindowsHostSpawnSpec) => { readonly running: () => boolean };
  readonly sleep?: (milliseconds: number) => Promise<void>;
}

/**
 * The per-user logon entry: a value under the current user's Run key that
 * runs the CLI's own `server start` at sign-in. Writing it needs no
 * administrator rights. Start launches the host directly, hidden and
 * detached; stop asks the authenticated owner to stop and ends its whole
 * process tree only when it outlives that request.
 */
export function createWindowsUserServiceManager(
  options: WindowsUserServiceManagerOptions,
): UserServiceManager {
  const runner = options.runner ?? nodeServiceCommandRunner;
  const spawnHost = options.spawn ?? spawnDetachedWindowsHost;
  const sleep =
    options.sleep ??
    ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const system32 = windowsSystem32(options.systemRoot);
  const reg = win32.join(system32, "reg.exe");
  const taskkill = win32.join(system32, "taskkill.exe");
  const [executable] = options.logonCommand;
  if (executable === undefined || !win32.isAbsolute(executable)) {
    throw new ServiceManagerError(
      "unsafe-descriptor",
      "The logon entry must name an absolute executable path.",
    );
  }
  for (const argument of options.logonCommand) {
    assertSafeDescriptorValue(argument);
    // A Windows path never contains a quote, so one here is not a path.
    if (argument.includes('"')) {
      throw new ServiceManagerError("unsafe-descriptor", "The logon entry contains a quote.");
    }
  }
  const commandLine = quoteWindowsCommandLine(options.logonCommand);

  const writeRunValue = () =>
    runManagerCommand(runner, reg, [
      "add",
      WINDOWS_RUN_KEY,
      "/v",
      WINDOWS_RUN_VALUE,
      "/t",
      "REG_SZ",
      "/d",
      commandLine,
      "/f",
    ]).then(() => undefined);
  // reg.exe exits 1 when the value is absent, which is the state removal wants.
  const removeRunValue = () =>
    runManagerStatusCommand(
      runner,
      reg,
      ["delete", WINDOWS_RUN_KEY, "/v", WINDOWS_RUN_VALUE, "/f"],
      [1],
    ).then(() => undefined);

  const stop = async (): Promise<void> => {
    const first = await options.owner.observe();
    if (first.status === "absent") return;
    await options.owner.requestStop();
    for (let attempt = 0; attempt < WINDOWS_GRACEFUL_STOP_ATTEMPTS; attempt += 1) {
      await sleep(WINDOWS_POLL_MS);
      if ((await options.owner.observe()).status === "absent") return;
    }
    // Only a PID the owner itself just authenticated is ever ended, and it
    // is read again right before the call so a stale one is not reused.
    const remaining = await options.owner.observe();
    if (remaining.status === "absent") return;
    if (remaining.status !== "running") {
      throw new ServiceManagerError(
        "manager-failed",
        "The Octant host did not stop and its owner could not be authenticated.",
      );
    }
    await runManagerCommand(runner, taskkill, ["/PID", String(remaining.pid), "/T", "/F"]);
    for (let attempt = 0; attempt < WINDOWS_FORCED_STOP_ATTEMPTS; attempt += 1) {
      if ((await options.owner.observe()).status === "absent") return;
      await sleep(WINDOWS_POLL_MS);
    }
    throw new ServiceManagerError("manager-failed", "The Octant host process tree did not end.");
  };

  return {
    kind: "run-key",
    install: writeRunValue,
    uninstall: async () => {
      await stop();
      await removeRunValue();
    },
    start: async () => {
      if ((await options.owner.observe()).status !== "absent") return;
      const child = spawnHost(options.host());
      for (let attempt = 0; attempt < WINDOWS_START_ATTEMPTS; attempt += 1) {
        await sleep(WINDOWS_POLL_MS);
        if ((await options.owner.observe()).status === "running") return;
        if (!child.running()) {
          throw new ServiceManagerError(
            "manager-failed",
            "The Octant host exited before it was ready; `octant server logs` has its record.",
          );
        }
      }
      // Still starting: the lifecycle command reports it as starting.
    },
    stop,
    enable: writeRunValue,
    disable: removeRunValue,
    status: async () => {
      const [value, observation] = await Promise.all([
        runManagerStatusCommand(
          runner,
          reg,
          ["query", WINDOWS_RUN_KEY, "/v", WINDOWS_RUN_VALUE],
          [1],
        ),
        options.owner.observe(),
      ]);
      const installed = value !== undefined && windowsLogonEntryPresent(value.stdout);
      return {
        kind: "run-key",
        installed,
        enabled: installed,
        active: observation.status !== "absent",
        session: "active",
        lingering: "unknown",
      };
    },
    logs: (readOptions) => options.logs(readOptions),
  };
}

/**
 * One command line that Windows' standard argument parsing splits back into
 * exactly these arguments: each is quoted, a quote is escaped, and the
 * backslashes before a quote or the closing quote are doubled.
 */
export function quoteWindowsCommandLine(args: readonly string[]): string {
  return args
    .map((argument) => {
      let quoted = '"';
      let backslashes = 0;
      for (const character of argument) {
        if (character === "\\") {
          backslashes += 1;
          continue;
        }
        if (character === '"') {
          quoted += "\\".repeat(backslashes * 2 + 1) + '"';
        } else {
          quoted += "\\".repeat(backslashes) + character;
        }
        backslashes = 0;
      }
      return `${quoted}${"\\".repeat(backslashes * 2)}"`;
    })
    .join(" ");
}

export { isWindowsSystemRoot };

/** The System32 folder of a drive-absolute Windows folder, or a refusal. */
export function windowsSystem32(systemRoot: string): string {
  if (!isWindowsSystemRoot(systemRoot)) {
    throw new ServiceManagerError(
      "manager-unavailable",
      "The Windows system folder is not a drive-absolute path.",
    );
  }
  return win32.join(systemRoot, "System32");
}

function spawnDetachedWindowsHost(spec: WindowsHostSpawnSpec): { readonly running: () => boolean } {
  const child = spawn(spec.command, [...spec.args], {
    detached: true,
    env: spec.env,
    shell: false,
    stdio: "ignore",
    windowsHide: true,
  });
  let running = true;
  child.once("exit", () => {
    running = false;
  });
  child.once("error", () => {
    running = false;
  });
  child.unref();
  return { running: () => running };
}

export interface HubBootServiceOptions extends UserServiceManagerOptions {
  /** The account the server runs as; the hub always serves as the person, never as root. */
  readonly userName: string;
}

/**
 * What it takes to make the server start with no one logged in on Linux. The
 * CLI never runs the administrator step on its own: it prints
 * `administratorCommand`, or runs it only when the person asked for that.
 */
export interface HubBootServicePlan {
  readonly kind: "lingering-user-unit";
  /** The one command that needs administrator approval, as an argument list. */
  readonly administratorCommand: readonly string[];
  /** Whether the ordinary user service must be installed and enabled after the administrator step. */
  readonly userServiceFollowUp: "none" | "install-and-enable";
}

export interface HubBootService {
  readonly kind: HubBootServicePlan["kind"];
  /** Installing: the hub comes back after a restart with no one logged in. */
  installPlan(): HubBootServicePlan;
  /** Returning to the ordinary login service. */
  removalPlan(): HubBootServicePlan;
  /** Whether the machine currently starts the server at boot for the hub. */
  installed(): Promise<boolean>;
}

export function createHubBootService(options: HubBootServiceOptions): HubBootService {
  const platform = options.platform ?? process.platform;
  const runner = options.runner ?? nodeServiceCommandRunner;
  assertSafeUserName(options.userName);
  if (platform === "linux") {
    return {
      kind: "lingering-user-unit",
      installPlan: () => ({
        kind: "lingering-user-unit",
        administratorCommand: [
          "/usr/bin/sudo",
          "/usr/bin/loginctl",
          "enable-linger",
          options.userName,
        ],
        userServiceFollowUp: "install-and-enable",
      }),
      removalPlan: () => ({
        kind: "lingering-user-unit",
        administratorCommand: [
          "/usr/bin/sudo",
          "/usr/bin/loginctl",
          "disable-linger",
          options.userName,
        ],
        userServiceFollowUp: "none",
      }),
      installed: async () => {
        const lingering = await runner
          .run("/usr/bin/loginctl", ["show-user", options.userName, "--property=Linger", "--value"])
          .catch(() => ({ stdout: "", stderr: "" }));
        return /^yes\s*$/i.test(lingering.stdout.trim());
      },
    };
  }
  throw new ServiceManagerError(
    "manager-unavailable",
    "The hub role has no boot service for this platform yet.",
  );
}

function assertSafeUserName(userName: string): void {
  if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(userName)) {
    throw new ServiceManagerError("unsafe-descriptor", "The service account name is unsafe.");
  }
}
