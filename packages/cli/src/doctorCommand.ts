import { chmod, lstat, mkdir, readdir, readlink, rename, rm, symlink } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  evaluateInstallationAction,
  resolveInstallation,
  writeInstallationRecord,
} from "@octant/host-runtime";
import {
  formatLinuxReadiness,
  probeLinuxReadiness,
  type LinuxReadinessReport,
} from "./linuxReadiness";
import { isOwnedInstallDirectory } from "./installStaging";
import { installedUserServiceIsDesktop } from "./serviceManager";

export const DOCTOR_SWITCHES: ReadonlyArray<string> = ["fix", "yes", "dry-run", "json", "help"];

export interface DoctorCliCommand {
  readonly fix: boolean;
  readonly yes: boolean;
  readonly dryRun: boolean;
  readonly json: boolean;
  readonly help: boolean;
  readonly installRoot: string;
  readonly binDir: string;
}

export function resolveDoctorCliCommand(
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
  defaults: { readonly installRoot: string; readonly binDir: string },
): DoctorCliCommand | undefined {
  if (positional.length > 0) return undefined;
  for (const name of Object.keys(flags)) {
    if (
      name !== "fix" &&
      name !== "yes" &&
      name !== "dry-run" &&
      name !== "json" &&
      name !== "help" &&
      name !== "install-root" &&
      name !== "bin-dir"
    ) {
      return undefined;
    }
  }
  const installRoot =
    typeof flags["install-root"] === "string" ? flags["install-root"] : defaults.installRoot;
  const binDir = typeof flags["bin-dir"] === "string" ? flags["bin-dir"] : defaults.binDir;
  return {
    fix: flags.fix === true,
    yes: flags.yes === true,
    dryRun: flags["dry-run"] === true,
    json: flags.json === true,
    help: flags.help === true,
    installRoot,
    binDir,
  };
}

export interface DoctorCheckResult {
  readonly name: string;
  readonly status: "ok" | "warn" | "fail";
  readonly detail: string;
  readonly manualCommand?: string;
}

interface OutputWriter {
  write(chunk: string): unknown;
}

export interface DoctorPaths {
  readonly dataDirectory: string;
  readonly configDirectory: string;
  readonly stateDirectory: string;
  readonly uid?: number;
  readonly runtimeDirectory?: string;
}

export interface RunDoctorCliCommandOptions {
  readonly command: DoctorCliCommand;
  readonly paths: DoctorPaths;
  readonly home: string;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly interactive: boolean;
  readonly stdout: OutputWriter;
  readonly stderr: OutputWriter;
  readonly isDesktopServiceActive?: () => Promise<boolean>;
  readonly probeReadiness?: () => Promise<LinuxReadinessReport>;
  readonly rewriteUserService?: () => Promise<void>;
}

/**
 * Read-only by default. `--fix` applies only safe user-owned repairs:
 * 0700 tightening on private directories, adopting a signed legacy install,
 * repairing an owned launcher symlink, removing leftover staging directories,
 * and rewriting a user-owned service unit. Never touches external owners,
 * unrelated symlinks, user data, or privileged system state.
 */
export async function runDoctorCliCommand(options: RunDoctorCliCommandOptions): Promise<number> {
  const { command, stdout, stderr } = options;
  if (command.help) {
    stdout.write(
      [
        "Usage: octant doctor [--fix [--yes] [--dry-run]] [--json]",
        "",
        "Inspects headless installation ownership, permissions, launcher symlink,",
        "service readiness, credentials, and leftover staging files.",
        "Read-only by default; pass --fix to apply safe user-owned repairs only.",
        "",
      ].join("\n"),
    );
    return 0;
  }

  const desktopServiceActive = await (
    options.isDesktopServiceActive ??
    (() =>
      installedUserServiceIsDesktop({
        home: options.home,
        platform: options.platform,
      }))
  )();
  const installation = await resolveInstallation({
    installRoot: command.installRoot,
    ...(options.platform !== "win32" && options.paths.uid !== undefined
      ? { uid: options.paths.uid }
      : {}),
    desktopServiceActive,
  });
  const checks: DoctorCheckResult[] = [];
  const plannedFixes: Array<{ readonly description: string; readonly apply: () => Promise<void> }> =
    [];
  const appliedFixes: string[] = [];

  if (installation.recordError !== undefined) {
    checks.push({
      name: "ownership",
      status: "fail",
      detail: installation.recordError,
    });
  } else {
    checks.push({
      name: "ownership",
      status: installation.owner === "unknown-legacy" ? "warn" : "ok",
      detail: `owner=${installation.owner}, origin=${installation.origin}${
        installation.selectedVersion === undefined
          ? ""
          : `, selected=${installation.selectedVersion}`
      }`,
    });
    if (installation.owner === "unknown-legacy" && installation.signedRing !== undefined) {
      plannedFixes.push({
        description: `Record signed legacy installation at ${command.installRoot} as self-managed (${installation.signedRing}).`,
        apply: async () => {
          const now = new Date().toISOString();
          const ring = installation.signedRing;
          if (ring === undefined) return;
          await writeInstallationRecord(command.installRoot, {
            schemaVersion: 1,
            owner: "self-managed",
            origin: "cli-install",
            ring,
            installedAt: now,
            updatedAt: now,
            ...(installation.selectedVersion === undefined
              ? {}
              : { lastHealthyVersion: installation.selectedVersion, lastHealthyAt: now }),
          });
        },
      });
    }
  }

  const privateDirs = [
    options.paths.stateDirectory,
    options.paths.dataDirectory,
    options.paths.configDirectory,
    command.installRoot,
  ];
  const rootOwnedInstall =
    installation.owner === "package-manager" || installation.owner === "container";
  const posixUid = options.platform === "win32" ? undefined : options.paths.uid;
  for (const dir of privateDirs) {
    const stats = await lstat(dir).catch(() => undefined);
    if (stats === undefined) continue;
    const isSharedInstallRoot = dir === command.installRoot && rootOwnedInstall;
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      checks.push({
        name: `dir:${dir}`,
        status: "fail",
        detail: `${dir} is not a plain directory.`,
      });
    } else if (posixUid === undefined) {
      checks.push({
        name: `dir:${dir}`,
        status: "ok",
        detail: `${dir} is a plain directory.`,
      });
    } else if (isSharedInstallRoot) {
      if (stats.uid !== 0 && stats.uid !== posixUid) {
        checks.push({
          name: `dir:${dir}`,
          status: "fail",
          detail: `${dir} is owned by unexpected user (uid ${stats.uid}); expected root (uid 0).`,
        });
      } else if ((stats.mode & 0o022) !== 0) {
        checks.push({
          name: `dir:${dir}`,
          status: "fail",
          detail: `${dir} is writable by group or others (${(stats.mode & 0o777).toString(8)}).`,
        });
      } else {
        checks.push({
          name: `dir:${dir}`,
          status: "ok",
          detail: `${dir} is read-only to the runtime user (uid ${stats.uid}, mode ${(stats.mode & 0o777).toString(8)}).`,
        });
      }
    } else if (stats.uid !== posixUid) {
      checks.push({
        name: `dir:${dir}`,
        status: "fail",
        detail: `${dir} is owned by another user (uid ${stats.uid}).`,
      });
    } else if ((stats.mode & 0o077) !== 0) {
      checks.push({
        name: `dir:${dir}`,
        status: "warn",
        detail: `${dir} has overly broad permissions (${(stats.mode & 0o777).toString(8)}); expected 0700.`,
      });
      plannedFixes.push({
        description: `Tighten permissions on ${dir} to 0700.`,
        apply: async () => {
          await chmod(dir, 0o700);
        },
      });
    }
  }

  const expectedLauncher = join(
    command.installRoot,
    "current",
    "bin",
    options.platform === "win32" ? "octant.cmd" : "octant",
  );
  const expectedLauncherStats = await lstat(expectedLauncher).catch(() => undefined);
  const currentExists = expectedLauncherStats !== undefined;
  if (
    options.platform === "win32" &&
    (installation.owner === "self-managed" || installation.owner === "self-built")
  ) {
    if (expectedLauncherStats === undefined) {
      checks.push({
        name: "launcher",
        status: "warn",
        detail: `Windows launcher ${expectedLauncher} is missing.`,
      });
    } else if (expectedLauncherStats.isSymbolicLink() || !expectedLauncherStats.isFile()) {
      checks.push({
        name: "launcher",
        status: "fail",
        detail: `${expectedLauncher} is not a plain file.`,
      });
    } else {
      checks.push({
        name: "launcher",
        status: "ok",
        detail: expectedLauncher,
      });
    }
  }
  const launcherLink = join(command.binDir, "octant");
  const launcherStats =
    options.platform === "win32" ? undefined : await lstat(launcherLink).catch(() => undefined);
  if (
    options.platform !== "win32" &&
    currentExists &&
    (installation.owner === "self-managed" || installation.owner === "self-built")
  ) {
    if (launcherStats === undefined) {
      checks.push({
        name: "launcher",
        status: "warn",
        detail: `Launcher symlink ${launcherLink} is missing.`,
      });
      plannedFixes.push({
        description: `Create launcher symlink ${launcherLink} -> ${expectedLauncher}.`,
        apply: async () => {
          await mkdir(dirname(launcherLink), { recursive: true, mode: 0o755 });
          const tmp = `${launcherLink}.tmp-${process.pid}`;
          await symlink(expectedLauncher, tmp);
          await rename(tmp, launcherLink);
        },
      });
    } else if (launcherStats.isSymbolicLink()) {
      const target = await readlink(launcherLink).catch(() => "");
      const resolvedTarget = resolve(dirname(launcherLink), target);
      if (resolvedTarget !== resolve(expectedLauncher)) {
        const belongsToInstall = resolvedTarget.startsWith(`${resolve(command.installRoot)}/`);
        checks.push({
          name: "launcher",
          status: belongsToInstall ? "warn" : "fail",
          detail: belongsToInstall
            ? `Launcher symlink ${launcherLink} points to ${target} instead of ${expectedLauncher}.`
            : `Launcher symlink ${launcherLink} points to unrelated target ${target}; refusing to overwrite.`,
        });
        if (belongsToInstall) {
          plannedFixes.push({
            description: `Repoint launcher symlink ${launcherLink} -> ${expectedLauncher}.`,
            apply: async () => {
              const tmp = `${launcherLink}.tmp-${process.pid}`;
              await symlink(expectedLauncher, tmp);
              await rename(tmp, launcherLink);
            },
          });
        }
      } else {
        checks.push({
          name: "launcher",
          status: "ok",
          detail: `${launcherLink} -> ${expectedLauncher}`,
        });
      }
    } else {
      checks.push({
        name: "launcher",
        status: "fail",
        detail: `${launcherLink} is not a symlink; refusing to replace an unrelated file.`,
      });
    }
  }

  const stagingDir = join(command.installRoot, "staging");
  const stagingEntries = (await isOwnedInstallDirectory(stagingDir))
    ? await readdir(stagingDir, { withFileTypes: true }).catch(() => [])
    : [];
  const staleStaging = stagingEntries.filter((e) => !e.isSymbolicLink() && !e.name.startsWith("."));
  if (staleStaging.length > 0) {
    checks.push({
      name: "staging",
      status: "warn",
      detail: `${staleStaging.length} leftover staging entr${staleStaging.length === 1 ? "y" : "ies"} under ${stagingDir}.`,
    });
    plannedFixes.push({
      description: `Remove ${staleStaging.length} leftover staging entr${staleStaging.length === 1 ? "y" : "ies"} under ${stagingDir}.`,
      apply: async () => {
        for (const entry of staleStaging) {
          if (!(await isOwnedInstallDirectory(stagingDir))) return;
          await rm(join(stagingDir, entry.name), { recursive: true, force: true });
        }
      },
    });
  }

  const readiness =
    options.platform === "linux"
      ? await (
          options.probeReadiness ??
          (() =>
            probeLinuxReadiness({
              platform: options.platform,
              arch: options.arch,
              uid: options.paths.uid ?? process.getuid?.() ?? 0,
              dataDirectory: options.paths.dataDirectory,
              installRoot: command.installRoot,
              temporaryDirectory: options.paths.runtimeDirectory ?? tmpdir(),
            }))
        )()
      : undefined;

  if (readiness !== undefined) {
    for (const blocker of readiness.blockers) {
      checks.push({ name: "linux-readiness", status: "fail", detail: blocker });
    }
    for (const warning of readiness.warnings) {
      checks.push({ name: "linux-readiness", status: "warn", detail: warning });
    }
    if (readiness.userManagerAvailable && readiness.lingering !== "enabled") {
      let user = "$USER";
      try {
        user = userInfo().username;
      } catch {
        // Keep fallback.
      }
      checks.push({
        name: "lingering",
        status: "warn",
        detail: "User lingering is not confirmed enabled.",
        manualCommand: `sudo loginctl enable-linger ${user}`,
      });
    }
  }

  if (command.fix) {
    const repairDecision = evaluateInstallationAction(installation, "repair");
    if (!repairDecision.allowed) {
      if (command.json) {
        stdout.write(`${JSON.stringify({ ok: false, error: repairDecision.message, checks })}\n`);
      } else {
        stderr.write(`${repairDecision.message}\n`);
      }
      return 1;
    }
    if (
      options.rewriteUserService !== undefined &&
      (readiness?.userManagerAvailable ?? true) &&
      currentExists
    ) {
      plannedFixes.push({
        description: "Rewrite the user-owned Octant service descriptor.",
        apply: options.rewriteUserService,
      });
    }
    if (!command.dryRun && !command.yes && !options.interactive && plannedFixes.length > 0) {
      const msg =
        "Pass --yes with --fix to apply repairs non-interactively (or --dry-run to preview).";
      if (command.json)
        stdout.write(
          `${JSON.stringify({ ok: false, error: msg, plannedFixes: plannedFixes.map((f) => f.description) })}\n`,
        );
      else stderr.write(`${msg}\n`);
      return 2;
    }
    if (!command.dryRun) {
      for (const fix of plannedFixes) {
        await fix.apply();
        appliedFixes.push(fix.description);
      }
    }
  }

  const hasFailures = checks.some((c) => c.status === "fail");
  if (command.json) {
    stdout.write(
      `${JSON.stringify({
        ok: !hasFailures,
        owner: installation.owner,
        checks,
        readiness,
        plannedFixes: plannedFixes.map((f) => f.description),
        appliedFixes,
        dryRun: command.dryRun,
      })}\n`,
    );
  } else {
    if (readiness !== undefined) stdout.write(formatLinuxReadiness(readiness));
    for (const check of checks) {
      const tag = check.status === "ok" ? "OK  " : check.status === "warn" ? "WARN" : "FAIL";
      stdout.write(`[${tag}] ${check.name}: ${check.detail}\n`);
      if (check.manualCommand !== undefined) {
        stdout.write(`       Manual: ${check.manualCommand}\n`);
      }
    }
    if (command.fix && command.dryRun && plannedFixes.length > 0) {
      stdout.write("Planned fixes (dry run):\n");
      for (const fix of plannedFixes) stdout.write(`  - ${fix.description}\n`);
    } else if (appliedFixes.length > 0) {
      stdout.write("Applied fixes:\n");
      for (const fix of appliedFixes) stdout.write(`  - ${fix}\n`);
    }
  }
  return hasFailures ? 1 : 0;
}
