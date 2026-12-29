import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { access, readFile, statfs } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { probeSecretService, type SecretServiceAvailability } from "@octant/host-runtime";
import { missingLinuxHostTools, type LinuxHostTool } from "./linuxHostTools";
import type { ServiceCommandRunner, ServiceLingeringState } from "./serviceManager";

const execFileAsync = promisify(execFile);

/**
 * Default directories searched by a per-user systemd service unit. Matches
 * `linuxHostTools.ts` and flags provider CLIs installed only in an interactive
 * shell's PATH (such as `~/.local/bin` or `~/.nvm`).
 */
export const SYSTEMD_DEFAULT_SERVICE_PATH: ReadonlyArray<string> = [
  "/usr/local/sbin",
  "/usr/local/bin",
  "/usr/sbin",
  "/usr/bin",
  "/sbin",
  "/bin",
];

/** Tested Linux headless distribution baseline. */
export const LINUX_SUPPORT_MATRIX = {
  tested: [{ distribution: "Ubuntu 24.04 LTS", architectures: ["x64", "arm64"], libc: "glibc" }],
  minimum: {
    libc: "glibc 2.35+ (Debian 12+, Ubuntu 22.04+)",
    serviceManager: "systemd --user with loginctl linger for boot persistence",
    confinement: "bubblewrap (/usr/bin/bwrap) with unprivileged user namespaces",
  },
  unsupported: ["musl libc (Alpine without glibc)", "32-bit architectures", "x64 macOS"],
} as const;

const TRACKED_EXECUTABLES = ["git", "claude", "codex", "opencode", "gemini", "gh"] as const;

export type CredentialStoreReadinessState = "ready" | "locked" | "absent" | "unavailable";

export interface ProviderPathObservation {
  readonly name: string;
  readonly inServicePath: boolean;
  readonly inShellPath: boolean;
  readonly serviceLocation?: string;
  readonly shellLocation?: string;
}

export interface DiskSpaceObservation {
  readonly label: "data" | "install" | "tmp";
  readonly path: string;
  readonly freeBytes?: number;
}

export interface LinuxReadinessReport {
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly osName?: string;
  readonly libc: "glibc" | "musl" | "unknown";
  readonly inContainer?: boolean;
  readonly userNamespacesUsable?: boolean;
  readonly userManagerAvailable: boolean;
  readonly userBusActive: boolean;
  readonly detachedRunnerAvailable: boolean;
  readonly lingering: ServiceLingeringState;
  readonly unitEnabled: boolean;
  readonly unitActive: boolean;
  /** True only when the systemd user service is enabled and lingering is confirmed enabled. */
  readonly bootReady: boolean;
  readonly gitAvailable: boolean;
  readonly missingTools: ReadonlyArray<LinuxHostTool>;
  readonly providers: ReadonlyArray<ProviderPathObservation>;
  readonly credentials: {
    readonly state: CredentialStoreReadinessState;
    readonly detail: string;
  };
  readonly disk: ReadonlyArray<DiskSpaceObservation>;
  readonly blockers: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<string>;
}

export interface ProbeLinuxReadinessOptions {
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly uid?: number;
  readonly username?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly dataDirectory: string;
  readonly installRoot: string;
  readonly temporaryDirectory: string;
  readonly runner?: ServiceCommandRunner;
  readonly isExecutable?: (path: string) => boolean;
  readonly readOsRelease?: () => Promise<string | undefined>;
  readonly readFreeBytes?: (path: string) => Promise<number | undefined>;
  readonly probeCredentials?: () => Promise<SecretServiceAvailability>;
  readonly probeCollectionLocked?: () => Promise<boolean | undefined>;
  readonly detectContainer?: () => boolean;
}

const defaultRunner: ServiceCommandRunner = {
  run: async (command, args) =>
    execFileAsync(command, [...args], {
      shell: false,
      timeout: 5_000,
      maxBuffer: 64 * 1_024,
      env: { ...process.env, LC_ALL: "C" },
    }),
};

function defaultIsExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function defaultReadOsRelease(): Promise<string | undefined> {
  try {
    const content = await readFile("/etc/os-release", "utf8");
    const match = /^PRETTY_NAME=(?:"([^"]+)"|([^\n]+))/m.exec(content);
    return match?.[1] ?? match?.[2]?.trim();
  } catch {
    return undefined;
  }
}

async function defaultReadFreeBytes(targetPath: string): Promise<number | undefined> {
  let candidate = targetPath;
  for (let depth = 0; depth < 32; depth += 1) {
    try {
      await access(candidate);
      const stats = await statfs(candidate);
      return Number(stats.bavail) * Number(stats.bsize);
    } catch {
      const parent = dirname(candidate);
      if (parent === candidate) return undefined;
      candidate = parent;
    }
  }
  return undefined;
}

async function defaultProbeCollectionLocked(
  runner: ServiceCommandRunner,
): Promise<boolean | undefined> {
  try {
    const result = await runner.run("/usr/bin/busctl", [
      "--user",
      "--no-pager",
      "get-property",
      "org.freedesktop.secrets",
      "/org/freedesktop/secrets/aliases/default",
      "org.freedesktop.Secret.Collection",
      "Locked",
    ]);
    const trimmed = result.stdout.trim();
    if (trimmed === "b true") return true;
    if (trimmed === "b false") return false;
    return undefined;
  } catch {
    return undefined;
  }
}

function findInDirectories(
  name: string,
  directories: ReadonlyArray<string>,
  isExecutable: (path: string) => boolean,
): string | undefined {
  for (const directory of directories) {
    if (directory === "") continue;
    const candidate = join(directory, name);
    if (isExecutable(candidate)) return candidate;
  }
  return undefined;
}

export async function probeLinuxReadiness(
  options: ProbeLinuxReadinessOptions,
): Promise<LinuxReadinessReport> {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const env = options.env ?? process.env;
  const uid = options.uid ?? process.getuid?.() ?? 0;
  const username = options.username ?? env.USER ?? env.LOGNAME ?? String(uid);
  const runner = options.runner ?? defaultRunner;
  const isExecutable = options.isExecutable ?? defaultIsExecutable;
  const readFreeBytes = options.readFreeBytes ?? defaultReadFreeBytes;

  const shellDirs = (env.PATH ?? "")
    .split(":")
    .filter((entry) => entry.length > 0 && entry.startsWith("/"));

  const [dataFree, installFree, tmpFree] = await Promise.all([
    readFreeBytes(options.dataDirectory),
    readFreeBytes(options.installRoot),
    readFreeBytes(options.temporaryDirectory),
  ]);
  const disk: DiskSpaceObservation[] = [
    {
      label: "data",
      path: options.dataDirectory,
      ...(dataFree === undefined ? {} : { freeBytes: dataFree }),
    },
    {
      label: "install",
      path: options.installRoot,
      ...(installFree === undefined ? {} : { freeBytes: installFree }),
    },
    {
      label: "tmp",
      path: options.temporaryDirectory,
      ...(tmpFree === undefined ? {} : { freeBytes: tmpFree }),
    },
  ];

  const providers: ProviderPathObservation[] = TRACKED_EXECUTABLES.map((name) => {
    const serviceLocation = findInDirectories(name, SYSTEMD_DEFAULT_SERVICE_PATH, isExecutable);
    const shellLocation = findInDirectories(name, shellDirs, isExecutable);
    return {
      name,
      inServicePath: serviceLocation !== undefined,
      inShellPath: shellLocation !== undefined,
      ...(serviceLocation === undefined ? {} : { serviceLocation }),
      ...(shellLocation === undefined ? {} : { shellLocation }),
    };
  });
  const gitAvailable = providers.some(
    (p) => p.name === "git" && (p.inServicePath || p.inShellPath),
  );

  if (platform !== "linux") {
    return {
      platform,
      arch,
      libc: "unknown",
      userManagerAvailable: platform === "darwin",
      userBusActive: platform === "darwin",
      detachedRunnerAvailable: platform === "darwin",
      lingering: "unknown",
      unitEnabled: false,
      unitActive: false,
      bootReady: false,
      gitAvailable,
      missingTools: [],
      providers,
      credentials: {
        state: platform === "darwin" ? "ready" : "unavailable",
        detail:
          platform === "darwin"
            ? "macOS Keychain is used when the user session is unlocked."
            : "Linux Secret Service probe does not apply on this platform.",
      },
      disk,
      blockers: [],
      warnings:
        platform === "darwin"
          ? ["macOS LaunchAgents start at graphical sign-in, not before sign-in after reboot."]
          : [],
    };
  }

  const osName = await (options.readOsRelease ?? defaultReadOsRelease)();
  const libc = await detectLibc(runner);
  const missingTools = missingLinuxHostTools({ platform: "linux", isExecutable });
  const inContainer =
    options.detectContainer !== undefined
      ? options.detectContainer()
      : isExecutable("/.dockerenv") ||
        (await access("/.dockerenv")
          .then(() => true)
          .catch(() => false)) ||
        (await access("/run/.containerenv")
          .then(() => true)
          .catch(() => false)) ||
        (await readFile(join(options.installRoot, "installation.json"), "utf8")
          .then(
            (text) => text.includes('"owner":"container"') || text.includes('"owner": "container"'),
          )
          .catch(() => false));
  let userNamespacesUsable: boolean | undefined;
  if (!missingTools.some((t) => t.name === "bwrap") && isExecutable("/usr/bin/bwrap")) {
    userNamespacesUsable = await runner
      .run("/usr/bin/bwrap", ["--unshare-user", "--ro-bind", "/", "/", "/bin/true"])
      .then(() => true)
      .catch(() => false);
  }

  const hasSystemctl = isExecutable("/usr/bin/systemctl");
  let userManagerAvailable = false;
  let unitEnabled = false;
  let unitActive = false;
  if (hasSystemctl) {
    try {
      await runner.run("/usr/bin/systemctl", ["--user", "--no-ask-password", "show-environment"]);
      userManagerAvailable = true;
    } catch {
      userManagerAvailable = false;
    }
    if (userManagerAvailable) {
      unitEnabled = await runner
        .run("/usr/bin/systemctl", ["--user", "--no-ask-password", "is-enabled", "octant.service"])
        .then(() => true)
        .catch(() => false);
      unitActive = await runner
        .run("/usr/bin/systemctl", ["--user", "--no-ask-password", "is-active", "octant.service"])
        .then(() => true)
        .catch(() => false);
    }
  }

  let userBusActive = false;
  if (env.DBUS_SESSION_BUS_ADDRESS !== undefined && env.DBUS_SESSION_BUS_ADDRESS.trim() !== "") {
    userBusActive = true;
  } else {
    try {
      await access(`/run/user/${uid}/bus`);
      userBusActive = true;
    } catch {
      userBusActive = false;
    }
  }

  const detachedRunnerAvailable =
    userManagerAvailable &&
    isExecutable("/usr/bin/systemd-run") &&
    (await runner
      .run("/usr/bin/systemd-run", ["--version"])
      .then(() => true)
      .catch(() => false));

  let lingering: ServiceLingeringState = "unknown";
  if (isExecutable("/usr/bin/loginctl")) {
    try {
      const out = await runner.run("/usr/bin/loginctl", [
        "show-user",
        String(uid),
        "--property=Linger",
        "--value",
      ]);
      const val = out.stdout.trim().toLowerCase();
      if (val === "yes") lingering = "enabled";
      else if (val === "no") lingering = "disabled";
    } catch {
      lingering = "unknown";
    }
  }

  const credentials = await resolveCredentialReadiness(options, runner, userBusActive);

  const bootReady = userManagerAvailable && unitEnabled && lingering === "enabled";
  const blockers: string[] = [];
  const warnings: string[] = [];

  if (libc === "musl") {
    blockers.push("musl libc is not supported by Octant Headless; use a glibc-based distribution.");
  }
  if (!userManagerAvailable) {
    if (inContainer) {
      warnings.push(
        "Running inside a container without systemd; run `octant server run` in the foreground and manage restarts and upgrades through your container runtime.",
      );
    } else {
      blockers.push(
        "The per-user systemd manager (`systemctl --user`) is unavailable. Run `octant server run` in the foreground or supervise it externally (for example in a container or supervisord).",
      );
    }
  }
  if (userNamespacesUsable === false) {
    warnings.push(
      inContainer
        ? "Unprivileged user namespaces for `bwrap` are blocked by the container runtime. Confined sandboxes stay closed (Octant never falls back to unconfined execution or requests `--privileged`)."
        : "`bwrap --unshare-user` failed; unprivileged user namespaces may be restricted on this kernel, so thread sandboxes stay closed.",
    );
  }
  if (userManagerAvailable && !detachedRunnerAvailable) {
    warnings.push(
      "`systemd-run --user` is unavailable; remote and unattended self-updates cannot launch outside octant.service.",
    );
  }
  if (!userBusActive) {
    warnings.push(
      "No active user D-Bus session bus was found. Secret Service credentials and `systemctl --user` require an active user session or lingering.",
    );
  }
  if (userManagerAvailable && lingering === "disabled") {
    warnings.push(
      `User lingering is disabled, so octant.service will stop on logout and will not start on boot. Ask an administrator to run: sudo loginctl enable-linger ${username}`,
    );
  } else if (userManagerAvailable && lingering === "unknown") {
    warnings.push(
      `Could not confirm whether lingering is enabled for ${username}. Check with \`loginctl show-user ${username} -p Linger\`.`,
    );
  }
  if (missingTools.length > 0) {
    const names = missingTools.map((t) => `${t.name} (${t.package})`).join(", ");
    warnings.push(
      `Missing Linux host tools: ${names}. Install with: sudo apt-get install -y ${missingTools.map((t) => t.package).join(" ")}`,
    );
  }
  if (!gitAvailable) {
    warnings.push("`git` was not found. Install Git to use repository features.");
  }
  for (const provider of providers) {
    if (provider.name === "git") continue;
    if (provider.inShellPath && !provider.inServicePath) {
      warnings.push(
        `\`${provider.name}\` is at ${provider.shellLocation ?? "shell PATH"}, which is outside systemd's default service PATH. Install or symlink it into /usr/local/bin so the background service can discover it.`,
      );
    }
  }
  if (credentials.state === "locked") {
    warnings.push(
      "The Linux Secret Service keyring is locked. Stored provider keys fail closed until you unlock the keyring (for example after reboot over SSH).",
    );
  } else if (credentials.state === "absent" || credentials.state === "unavailable") {
    warnings.push(credentials.detail);
  }
  for (const entry of disk) {
    if (entry.freeBytes !== undefined && entry.freeBytes < 512 * 1024 * 1024) {
      warnings.push(
        `Low free space on ${entry.label} (${entry.path}): ${Math.floor(entry.freeBytes / (1024 * 1024))} MB remaining.`,
      );
    }
  }

  return {
    platform,
    arch,
    ...(osName === undefined ? {} : { osName }),
    libc,
    inContainer,
    ...(userNamespacesUsable === undefined ? {} : { userNamespacesUsable }),
    userManagerAvailable,
    userBusActive,
    detachedRunnerAvailable,
    lingering,
    unitEnabled,
    unitActive,
    bootReady,
    gitAvailable,
    missingTools,
    providers,
    credentials,
    disk,
    blockers,
    warnings,
  };
}

async function detectLibc(runner: ServiceCommandRunner): Promise<"glibc" | "musl" | "unknown"> {
  try {
    const out = await runner.run("/usr/bin/ldd", ["--version"]);
    const text = `${out.stdout}\n${out.stderr}`.toLowerCase();
    if (text.includes("musl")) return "musl";
    if (text.includes("glibc") || text.includes("gnu libc")) return "glibc";
  } catch (error) {
    const record = error as { readonly stdout?: unknown; readonly stderr?: unknown } | null;
    const text =
      `${typeof record?.stdout === "string" ? record.stdout : ""}\n${typeof record?.stderr === "string" ? record.stderr : ""}`.toLowerCase();
    if (text.includes("musl")) return "musl";
    if (text.includes("glibc") || text.includes("gnu libc")) return "glibc";
  }
  return "unknown";
}

async function resolveCredentialReadiness(
  options: ProbeLinuxReadinessOptions,
  runner: ServiceCommandRunner,
  userBusActive: boolean,
): Promise<{ readonly state: CredentialStoreReadinessState; readonly detail: string }> {
  if (!userBusActive && options.probeCredentials === undefined) {
    return {
      state: "unavailable",
      detail:
        "Secret Service is unavailable because no user D-Bus session bus is active. Stored API keys stay closed until a keyring session is running and unlocked.",
    };
  }
  const availability = await (options.probeCredentials ?? (() => probeSecretService()))();
  if (!availability.available) {
    if (availability.tool === "unavailable") {
      return {
        state: "absent",
        detail:
          "`secret-tool` is missing, so Octant cannot store secrets in the Linux Secret Service (no plaintext fallback). Install `libsecret-tools` and `gnome-keyring` (or use a linked password manager).",
      };
    }
    return {
      state: "unavailable",
      detail:
        "No `org.freedesktop.secrets` service answered on the user bus (no plaintext fallback). Start and unlock a keyring daemon such as `gnome-keyring-daemon` for stored API keys.",
    };
  }
  const locked = await (
    options.probeCollectionLocked ?? (() => defaultProbeCollectionLocked(runner))
  )();
  if (locked === true) {
    return {
      state: "locked",
      detail:
        "The default Secret Service keyring is locked. Stored secrets fail closed until unlocked.",
    };
  }
  return {
    state: "ready",
    detail: "Linux Secret Service (`org.freedesktop.secrets`) and `secret-tool` are ready.",
  };
}

export function formatLinuxReadiness(report: LinuxReadinessReport): string {
  const lines = [
    `System: ${report.osName ?? report.platform} (${report.platform}-${report.arch}, libc: ${report.libc})`,
    `Service manager: ${report.userManagerAvailable ? "systemd --user (available)" : "unavailable"}`,
    `User D-Bus: ${report.userBusActive ? "active" : "inactive"}`,
    `Detached updater (systemd-run): ${report.detachedRunnerAvailable ? "available" : "unavailable"}`,
    `Lingering: ${report.lingering}`,
    `Boot readiness: ${report.bootReady ? "ready" : "not ready"}`,
    `Credentials: ${report.credentials.state} (${report.credentials.detail})`,
    `Git: ${report.gitAvailable ? "available" : "missing"}`,
  ];
  const visibleProviders = report.providers.filter((p) => p.name !== "git");
  const providerSummary = visibleProviders
    .map((p) => {
      if (p.inServicePath) return `${p.name}: service`;
      if (p.inShellPath) return `${p.name}: shell-only`;
      return `${p.name}: absent`;
    })
    .join(", ");
  lines.push(`Providers: ${providerSummary}`);
  if (report.blockers.length > 0) {
    lines.push("Blockers:");
    for (const blocker of report.blockers) lines.push(`  - ${blocker}`);
  }
  if (report.warnings.length > 0) {
    lines.push("Warnings:");
    for (const warning of report.warnings) lines.push(`  - ${warning}`);
  }
  return `${lines.join("\n")}\n`;
}
