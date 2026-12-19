import { lstat, readlink, rm } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { evaluateInstallationAction, resolveInstallation } from "@octant/host-runtime";
import {
  assertRemoveHeadlessUserDataPreconditions,
  assertUninstallDataConfinement,
  HeadlessInstallError,
} from "./artifactInstall";
import {
  formatLinuxReadiness,
  probeLinuxReadiness,
  type LinuxReadinessReport,
} from "./linuxReadiness";
import { resolveServerPairingFlags, type ServerPairingOptions } from "./remoteAccessCommand";
import { installedUserServiceIsDesktop } from "./serviceManager";

export const UP_SWITCHES: ReadonlyArray<string> = ["yes", "local-only", "pair", "json", "help"];

export interface UpCliCommand {
  readonly yes: boolean;
  readonly localOnly: boolean;
  readonly json: boolean;
  readonly help: boolean;
  readonly pairing?: ServerPairingOptions;
}

export function resolveUpCliCommand(
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): UpCliCommand | undefined {
  if (positional.length > 0) return undefined;
  const split = resolveServerPairingFlags(flags);
  if (split === undefined) return undefined;
  for (const name of Object.keys(split.rest)) {
    if (name !== "yes" && name !== "local-only" && name !== "json" && name !== "help") {
      return undefined;
    }
    if (split.rest[name] !== true) return undefined;
  }
  const localOnly = split.rest["local-only"] === true;
  if (localOnly && split.pairing !== undefined) return undefined;
  return {
    yes: split.rest.yes === true,
    localOnly,
    json: split.rest.json === true,
    help: split.rest.help === true,
    ...(split.pairing === undefined ? {} : { pairing: split.pairing }),
  };
}

interface OutputWriter {
  write(chunk: string): unknown;
}

export interface UpPaths {
  readonly dataDirectory: string;
  readonly configDirectory: string;
  readonly stateDirectory: string;
  readonly uid?: number;
  readonly runtimeDirectory?: string;
}

export interface RunUpCliCommandOptions {
  readonly command: UpCliCommand;
  readonly paths: UpPaths;
  readonly installRoot: string;
  readonly home: string;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly interactive: boolean;
  readonly stdout: OutputWriter;
  readonly stderr: OutputWriter;
  readonly isDesktopServiceActive?: () => Promise<boolean>;
  readonly probeReadiness?: () => Promise<LinuxReadinessReport>;
  readonly enableAndStart: (installRoot: string) => Promise<number>;
  readonly runPairing?: (options: ServerPairingOptions) => Promise<number>;
  /**
   * Strictly interactive post-pairing hook offering to switch the default
   * `manual` update policy to `install-when-idle`. Never invoked under `--yes`,
   * `--local-only`, `--json`, or non-interactive terminals.
   */
  readonly offerAutoUpdateOptIn?: () => Promise<void>;
}

export async function runUpCliCommand(options: RunUpCliCommandOptions): Promise<number> {
  const { command, stdout, stderr } = options;
  if (command.help) {
    stdout.write(
      [
        "Usage: octant up [--yes] [--local-only] [--pair [--hostname <addr>] [--port <port>] [--cert <path> --key <path>]] [--json]",
        "",
        "Guided setup for a headless Octant host:",
        "  1. Checks system readiness (systemd user manager, linger, sandbox tools, credentials).",
        "  2. Enables and starts the background service from the installed copy.",
        "  3. Optionally enables the private listener and runs pairing when --pair is passed.",
        "     (--yes never opens a network listener or pairing automatically.)",
        "",
      ].join("\n"),
    );
    return 0;
  }

  if (!options.interactive && !command.yes && !command.localOnly) {
    const message =
      "Refusing to run non-interactively without --yes or --local-only. Pass --yes to confirm starting the local service (and --pair explicitly if you also want to pair a remote client).";
    if (command.json) {
      stdout.write(`${JSON.stringify({ ok: false, error: message })}\n`);
    } else {
      stderr.write(`${message}\n`);
    }
    return 2;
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
    installRoot: options.installRoot,
    desktopServiceActive,
  });
  if (
    installation.owner === "desktop" ||
    installation.desktopConflict ||
    installation.owner === "container"
  ) {
    const message =
      installation.owner === "container"
        ? "This installation runs inside a container image; run `octant server run` as the container entrypoint instead of enabling a user service."
        : "A desktop-managed Octant service is already present for this user. Manage it from the Octant desktop app instead of `octant up`.";
    if (command.json) {
      stdout.write(`${JSON.stringify({ ok: false, owner: installation.owner, error: message })}\n`);
    } else {
      stderr.write(`${message}\n`);
    }
    return 1;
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
              installRoot: options.installRoot,
              temporaryDirectory: options.paths.runtimeDirectory ?? tmpdir(),
            }))
        )()
      : undefined;

  if (!command.json && readiness !== undefined) {
    stdout.write(formatLinuxReadiness(readiness));
  }

  if (readiness !== undefined && readiness.blockers.length > 0) {
    if (command.json) {
      stdout.write(
        `${JSON.stringify({
          ok: false,
          owner: installation.owner,
          started: false,
          bootReady: readiness.bootReady,
          blockers: readiness.blockers,
          warnings: readiness.warnings,
        })}\n`,
      );
    } else {
      stderr.write("Resolve the blockers above, then rerun `octant up`.\n");
    }
    return 1;
  }

  const startCode = await options.enableAndStart(options.installRoot);
  if (startCode !== 0) {
    const message =
      "Could not start the Octant background service. Run `octant doctor` or `octant logs` for details.";
    if (command.json) {
      stdout.write(
        `${JSON.stringify({ ok: false, owner: installation.owner, started: false, error: message })}\n`,
      );
    } else {
      stderr.write(`${message}\n`);
    }
    return 1;
  }

  const username = safeUsername();
  const lingerHint =
    readiness !== undefined && readiness.lingering !== "enabled"
      ? `To keep Octant running after logout and reboot, ask an administrator to run: sudo loginctl enable-linger ${username}`
      : undefined;

  if (command.pairing !== undefined) {
    if (command.json) {
      stdout.write(
        `${JSON.stringify({
          ok: false,
          started: true,
          error:
            "Pairing codes are never emitted in JSON mode. Run `octant pair` directly in an interactive terminal.",
        })}\n`,
      );
      return 2;
    }
    if (options.runPairing === undefined) {
      stderr.write("Pairing is not available in this context. Run `octant pair` directly.\n");
      return 1;
    }
    const pairCode = await options.runPairing(command.pairing);
    if (lingerHint !== undefined) stdout.write(`\n${lingerHint}\n`);
    if (
      pairCode === 0 &&
      options.interactive &&
      !command.yes &&
      !command.localOnly &&
      options.offerAutoUpdateOptIn !== undefined &&
      evaluateInstallationAction(installation, "change-policy").allowed
    ) {
      await options.offerAutoUpdateOptIn();
    }
    return pairCode;
  }

  if (command.json) {
    stdout.write(
      `${JSON.stringify({
        ok: true,
        owner: installation.owner,
        selectedVersion: installation.selectedVersion,
        started: true,
        listenerOpened: false,
        bootReady: readiness?.bootReady ?? true,
        ...(lingerHint === undefined ? {} : { lingerHint }),
        warnings: readiness?.warnings ?? [],
      })}\n`,
    );
  } else {
    stdout.write("Octant background service is enabled and running.\n");
    if (lingerHint !== undefined) {
      stdout.write(`${lingerHint}\n`);
    }
    if (!command.localOnly) {
      stdout.write(
        "Next: run `octant pair` (or `octant up --pair`) to pair a phone or desktop, and `octant update policy` to configure automatic updates.\n",
      );
    }
  }
  return 0;
}

function safeUsername(): string {
  try {
    return userInfo().username;
  } catch {
    return "$USER";
  }
}

export interface RunOwnedHeadlessUninstallOptions {
  readonly installRoot: string;
  readonly dataDirectory: string;
  readonly removeData: boolean;
  readonly confirmation?: string;
  readonly home: string;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly isDesktopServiceActive: () => Promise<boolean>;
  readonly manager: {
    readonly stop: () => Promise<unknown>;
    readonly disable: () => Promise<unknown>;
    readonly uninstall: () => Promise<unknown>;
  };
  readonly removeArtifact: () => Promise<number>;
  readonly stderr: OutputWriter;
}

/**
 * Checks installation ownership and desktop-service conflicts *before* stopping
 * or removing the user service or launcher symlink so `octant uninstall` never
 * disturbs a desktop- or externally-managed installation.
 */
export async function runOwnedHeadlessUninstall(
  options: RunOwnedHeadlessUninstallOptions,
): Promise<number> {
  const desktopServiceActive = await options.isDesktopServiceActive();
  const installation = await resolveInstallation({
    installRoot: options.installRoot,
    desktopServiceActive,
  });
  if (installation.desktopConflict) {
    options.stderr.write(
      "A desktop-managed Octant service is active for this user. Refusing to stop or remove the desktop service; manage it from the Octant desktop app.\n",
    );
    return 1;
  }
  const decision = evaluateInstallationAction(installation, "uninstall");
  if (!decision.allowed) {
    options.stderr.write(`${decision.message}\n`);
    return 1;
  }
  try {
    assertUninstallDataConfinement(options.installRoot, options.dataDirectory, options.platform);
    if (options.removeData) {
      await assertRemoveHeadlessUserDataPreconditions({
        dataDirectory: options.dataDirectory,
        confirmation: options.confirmation ?? "",
      });
    }
  } catch (error) {
    if (error instanceof HeadlessInstallError) {
      options.stderr.write(`${error.message}\n`);
      return 1;
    }
    throw error;
  }
  await options.manager.stop().catch(() => undefined);
  await options.manager.disable().catch(() => undefined);
  await options.manager.uninstall().catch(() => undefined);
  if (options.platform !== "win32") {
    const launcher = join(options.home, ".local", "bin", "octant");
    const launcherStat = await lstat(launcher).catch(() => undefined);
    if (launcherStat?.isSymbolicLink()) {
      const target = await readlink(launcher).catch(() => "");
      if (resolve(dirname(launcher), target).startsWith(`${resolve(options.installRoot)}/`)) {
        await rm(launcher, { force: true }).catch(() => undefined);
      }
    }
  }
  return await options.removeArtifact();
}
