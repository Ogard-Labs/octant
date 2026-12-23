import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { promisify } from "node:util";
import { AggregateId } from "@octant/contracts";
import type { AppReleaseRing, HeadlessBuildTarget } from "@octant/contracts/app-updates";
import {
  HOST_UPDATE_POLICY_MODES,
  decodeHostUpdateManagementSnapshotAnswer,
  decodeHostUpdateStatusAnswer,
  type HostUpdateMaintenanceWindow,
  type HostUpdatePolicyMode,
  type HostUpdatePolicyPatch,
  type HostUpdateStatus,
} from "@octant/contracts/host-update";
import {
  channelNameForRing,
  evaluateChannelTransition,
  ringForChannelName,
  type HeadlessChannelName,
} from "@octant/domain";
import {
  checkHeadlessFeed,
  downloadVerifiedHeadlessTarball,
  evaluateInstallationAction,
  hostUpdatePolicyPath,
  HostUpdatePolicyStore,
  installDirectoryIdentity,
  isWindowsSystemRoot,
  resolveInstallation,
  resolveUpdateFeedBaseUrl,
  type HostRuntimePaths,
  HostUpdateLockError,
} from "@octant/host-runtime";
import { Schema } from "effect";
import { createUpgradeCompletion } from "./artifactCommand";
import {
  rollbackHeadlessArtifact,
  upgradeHeadlessArtifact,
  type HeadlessUpgradePorts,
} from "./artifactInstall";
import type { LocalControlSession, OpenedLocalControlSession } from "./localControl";
import { installedUserServiceIsDesktop } from "./serviceManager";
import { waitForUpdatePreparation } from "./updatePreparation";
import { applyUpdateStorageCleanup, planUpdateStorageCleanup } from "./updateStorageCleanup";

const execFileAsync = promisify(execFile);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const TERMINAL_STATES = new Set<HostUpdateStatus["state"]>([
  "up-to-date",
  "updated",
  "rolled-back",
  "recovery-required",
  "refused",
  "failed",
  "deferred",
]);
const SAFE_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;

export const UPDATE_SWITCHES: ReadonlyArray<string> = [
  "check",
  "yes",
  "json",
  "unpin",
  "stop-now",
  "dry-run",
  "allow-downgrade",
  "help",
  "clear-window",
];

export const ROLLBACK_SWITCHES: ReadonlyArray<string> = [
  "dry-run",
  "yes",
  "json",
  "stop-now",
  "help",
];

export type UpdateCliCommand =
  | { readonly kind: "help" }
  | {
      readonly kind: "update";
      readonly check: boolean;
      readonly yes: boolean;
      readonly json: boolean;
      readonly channel?: HeadlessChannelName;
      readonly version?: string;
      readonly pin?: string | true;
      readonly unpin: boolean;
      readonly allowDowngrade: boolean;
      readonly waitMinutes?: number;
      readonly stopNow: boolean;
      readonly installRoot: string;
    }
  | {
      readonly kind: "policy-show";
      readonly json: boolean;
      readonly installRoot: string;
    }
  | {
      readonly kind: "policy-set";
      readonly patch: HostUpdatePolicyPatch;
      readonly json: boolean;
      readonly installRoot: string;
    }
  | {
      readonly kind: "cleanup";
      readonly dryRun: boolean;
      readonly yes: boolean;
      readonly json: boolean;
      readonly installRoot: string;
    }
  | {
      readonly kind: "rollback";
      readonly toVersion?: string;
      readonly dryRun: boolean;
      readonly yes: boolean;
      readonly json: boolean;
      readonly waitMinutes?: number;
      readonly stopNow: boolean;
      readonly installRoot: string;
    };

function parseChannel(value: unknown): HeadlessChannelName | undefined {
  if (value === "stable" || value === "preview" || value === "nightly") return value;
  return undefined;
}

function parseWaitMinutes(value: unknown): number | undefined | "invalid" {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^\d+$/.test(value)) return "invalid";
  const parsed = Number(value);
  return parsed >= 1 && parsed <= 60 ? parsed : "invalid";
}

function parseWindow(
  flags: Readonly<Record<string, string | boolean>>,
): HostUpdateMaintenanceWindow | undefined | "invalid" {
  const raw = flags.window;
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") return "invalid";
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw);
  if (match?.[1] === undefined || match[2] === undefined) return "invalid";
  const startHour = Number(match[1]);
  const startMinute = Number(match[2]);
  const rawDuration = flags.duration;
  const durationMinutes =
    rawDuration === undefined
      ? 120
      : typeof rawDuration === "string" && /^\d+$/.test(rawDuration)
        ? Number(rawDuration)
        : NaN;
  if (!Number.isSafeInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 720) {
    return "invalid";
  }
  const timeZone =
    typeof flags.timezone === "string"
      ? flags.timezone
      : Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    return "invalid";
  }
  let daysOfWeek: number[] | undefined;
  if (flags.days !== undefined) {
    if (typeof flags.days !== "string") return "invalid";
    const parsed = flags.days
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .map((s) => Number(s));
    if (parsed.some((d) => !Number.isSafeInteger(d) || d < 0 || d > 6)) return "invalid";
    daysOfWeek = parsed;
  }
  return {
    startHour,
    startMinute,
    durationMinutes,
    timeZone,
    ...(daysOfWeek === undefined || daysOfWeek.length === 0 ? {} : { daysOfWeek }),
  };
}

export function resolveUpdateCliCommand(
  commandName: "update" | "rollback",
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
  defaultInstallRoot: string,
): UpdateCliCommand | undefined {
  if (flags.help === true) return { kind: "help" };
  const allowed = (...names: readonly string[]) =>
    Object.keys(flags).every(
      (name) => name === "json" || name === "install-root" || names.includes(name),
    );
  if (
    flags["install-root"] !== undefined &&
    (typeof flags["install-root"] !== "string" || flags["install-root"].trim() === "")
  )
    return undefined;
  if (flags["stop-now"] === true && flags.wait !== undefined) return undefined;
  if (flags.pin !== undefined && flags.unpin === true) return undefined;
  const installRoot =
    typeof flags["install-root"] === "string" ? flags["install-root"] : defaultInstallRoot;

  if (commandName === "rollback") {
    if (positional.length > 0 || !allowed("to", "dry-run", "yes", "wait", "stop-now"))
      return undefined;
    const wait = parseWaitMinutes(flags.wait);
    if (wait === "invalid") return undefined;
    const to = flags.to;
    if (to !== undefined && (typeof to !== "string" || !SAFE_VERSION.test(to))) return undefined;
    return {
      kind: "rollback",
      ...(to === undefined ? {} : { toVersion: to }),
      dryRun: flags["dry-run"] === true,
      yes: flags.yes === true,
      json: flags.json === true,
      ...(wait === undefined ? {} : { waitMinutes: wait }),
      stopNow: flags["stop-now"] === true,
      installRoot,
    };
  }

  const sub = positional[0];
  if (sub === "policy") {
    const action = positional[1] ?? "show";
    if (action === "show" && positional.length <= 2 && allowed()) {
      return { kind: "policy-show", json: flags.json === true, installRoot };
    }
    if (action === "set" && positional.length === 2) {
      if (
        !allowed(
          "mode",
          "channel",
          "cadence-hours",
          "window",
          "clear-window",
          "duration",
          "days",
          "timezone",
          "pin",
          "unpin",
        )
      )
        return undefined;
      if (
        flags.window === undefined &&
        (flags.duration !== undefined || flags.days !== undefined || flags.timezone !== undefined)
      )
        return undefined;
      if (flags.window !== undefined && flags["clear-window"] === true) return undefined;
      if (flags.timezone !== undefined && typeof flags.timezone !== "string") return undefined;
      const modeRaw = flags.mode;
      let mode: HostUpdatePolicyMode | undefined;
      if (modeRaw !== undefined) {
        if (
          typeof modeRaw !== "string" ||
          !(HOST_UPDATE_POLICY_MODES as ReadonlyArray<string>).includes(modeRaw)
        ) {
          return undefined;
        }
        mode = modeRaw as HostUpdatePolicyMode;
      }
      const channel = flags.channel === undefined ? undefined : parseChannel(flags.channel);
      if (flags.channel !== undefined && channel === undefined) return undefined;
      const ring = channel === undefined ? undefined : ringForChannelName(channel);
      const rawCadence = flags["cadence-hours"];
      let cadenceHours: number | undefined;
      if (rawCadence !== undefined) {
        if (typeof rawCadence !== "string" || !/^\d+$/.test(rawCadence)) return undefined;
        cadenceHours = Number(rawCadence);
        if (cadenceHours < 1 || cadenceHours > 168) return undefined;
      }
      const windowParsed = parseWindow(flags);
      if (windowParsed === "invalid") return undefined;
      const clearWindow = flags["clear-window"] === true;
      const pinRaw = flags.pin;
      const unpin = flags.unpin === true;
      if (unpin && mode === "pinned") return undefined;
      if (unpin && mode === undefined) mode = "manual";
      if (pinRaw !== undefined && (typeof pinRaw !== "string" || !SAFE_VERSION.test(pinRaw)))
        return undefined;
      const patch: HostUpdatePolicyPatch = {
        ...(mode === undefined ? {} : { mode }),
        ...(ring === undefined ? {} : { ring }),
        ...(cadenceHours === undefined ? {} : { cadenceHours }),
        ...(clearWindow
          ? { maintenanceWindow: null }
          : windowParsed === undefined
            ? {}
            : { maintenanceWindow: windowParsed }),
        ...(unpin
          ? { pinnedVersion: null }
          : pinRaw === undefined
            ? {}
            : { pinnedVersion: pinRaw }),
      };
      if (Object.keys(patch).length === 0) return undefined;
      return { kind: "policy-set", patch, json: flags.json === true, installRoot };
    }
    return undefined;
  }

  if (sub === "cleanup" && positional.length === 1 && allowed("dry-run", "yes")) {
    return {
      kind: "cleanup",
      dryRun: flags["dry-run"] === true,
      yes: flags.yes === true,
      json: flags.json === true,
      installRoot,
    };
  }

  if (sub !== undefined) return undefined;
  if (flags.pin !== undefined || flags.unpin === true) {
    if (!allowed("pin", "unpin")) return undefined;
  } else if (flags.check === true) {
    if (!allowed("check", "channel", "version")) return undefined;
  } else if (!allowed("yes", "channel", "version", "allow-downgrade", "wait", "stop-now")) {
    return undefined;
  }
  if (flags["allow-downgrade"] === true && flags.channel === undefined) return undefined;
  const channel = flags.channel === undefined ? undefined : parseChannel(flags.channel);
  if (flags.channel !== undefined && channel === undefined) return undefined;
  const version = flags.version;
  if (version !== undefined && (typeof version !== "string" || !SAFE_VERSION.test(version))) {
    return undefined;
  }
  const wait = parseWaitMinutes(flags.wait);
  if (wait === "invalid") return undefined;
  const pin = flags.pin === true ? true : typeof flags.pin === "string" ? flags.pin : undefined;
  if (pin !== undefined && pin !== true && !SAFE_VERSION.test(pin)) return undefined;
  return {
    kind: "update",
    check: flags.check === true,
    yes: flags.yes === true,
    json: flags.json === true,
    ...(channel === undefined ? {} : { channel }),
    ...(version === undefined ? {} : { version }),
    ...(pin === undefined ? {} : { pin }),
    unpin: flags.unpin === true,
    allowDowngrade: flags["allow-downgrade"] === true,
    ...(wait === undefined ? {} : { waitMinutes: wait }),
    stopNow: flags["stop-now"] === true,
    installRoot,
  };
}

interface OutputWriter {
  write(chunk: string): unknown;
}

export interface RunUpdateCliCommandOptions {
  readonly command: UpdateCliCommand;
  readonly paths: Pick<HostRuntimePaths, "configDirectory" | "dataDirectory">;
  readonly home: string;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly currentVersion: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly interactive: boolean;
  readonly ask?: ((question: string) => Promise<string | undefined>) | undefined;
  readonly stdout: OutputWriter;
  readonly stderr: OutputWriter;
  readonly isDesktopServiceActive?: () => Promise<boolean>;
  readonly openSession: () => Promise<LocalControlSession>;
  readonly proveNoOwner: () => Promise<boolean>;
  readonly ports: HeadlessUpgradePorts;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly fetchImpl?: typeof globalThis.fetch;
}

function headlessTargetFor(
  platform: NodeJS.Platform,
  arch: string,
): HeadlessBuildTarget | undefined {
  if (platform === "linux" && arch === "x64") return "linux-x64";
  if (platform === "linux" && arch === "arm64") return "linux-arm64";
  if (platform === "darwin" && arch === "arm64") return "darwin-arm64";
  if (platform === "win32" && arch === "x64") return "win32-x64";
  return undefined;
}

async function confirmLocalUpdate(
  options: RunUpdateCliCommandOptions,
  command: Extract<UpdateCliCommand, { kind: "update" }>,
  fromVersion: string,
  toVersion: string,
  ring: AppReleaseRing,
): Promise<number | undefined> {
  if (command.yes) return undefined;
  const summary = `Octant ${fromVersion} -> ${toVersion} (${channelNameForRing(ring)})`;
  if (!options.interactive || command.json || options.ask === undefined) {
    return emitError(
      command.json,
      options.stdout,
      options.stderr,
      `${summary} is available. Pass --yes to install non-interactively.`,
      2,
    );
  }
  const answer = await options.ask(`${summary}. Install and restart the host? [y/N] `);
  if (/^y(es)?$/i.test(answer?.trim() ?? "")) return undefined;
  return emitError(false, options.stdout, options.stderr, "Update cancelled.", 2);
}

export async function runUpdateCliCommand(options: RunUpdateCliCommandOptions): Promise<number> {
  try {
    return await executeUpdateCommand(options);
  } catch (error) {
    const { command, stdout, stderr } = options;
    if (command.kind === "help") throw error;
    if (error instanceof HostUpdateLockError)
      return emitError(command.json, stdout, stderr, error.message, 1);
    if (command.kind === "cleanup")
      return emitError(
        command.json,
        stdout,
        stderr,
        "Octant could not safely complete cleanup. Check the update policy and storage.",
        1,
      );
    throw error;
  }
}

async function executeUpdateCommand(options: RunUpdateCliCommandOptions): Promise<number> {
  const { command, stdout, stderr } = options;
  const sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));

  if (command.kind === "help") {
    stdout.write(
      [
        "Usage:",
        "  octant update [--check] [--yes] [--json] [--channel stable|preview|nightly] [--version <v>] [--allow-downgrade] [--wait <1-60> | --stop-now]",
        "  octant update (--pin [<v>] | --unpin) [--json]",
        "  octant update policy [show | set --mode manual|notify|download|install-when-idle|scheduled|pinned --channel <c> --cadence-hours <1-168> --window HH:MM --duration <15-720> --days 0,1,2 --timezone <IANA> --clear-window]",
        "  octant update cleanup [--dry-run] [--yes] [--json]",
        "  octant rollback [--to <version>] [--dry-run] [--yes] [--json] [--wait <1-60>] [--stop-now]",
        "",
      ].join("\n"),
    );
    return 0;
  }

  const policyStore = new HostUpdatePolicyStore({
    path: hostUpdatePolicyPath({ configDirectory: options.paths.configDirectory }),
  });

  const desktopServiceActive = await (
    options.isDesktopServiceActive ??
    (() =>
      installedUserServiceIsDesktop({
        home: options.home,
        platform: options.platform,
      }))
  )();
  // Bind cleanup to the directory whose ownership we check, before reading policy.
  const installRoot =
    command.kind === "cleanup" ? await realpath(command.installRoot) : command.installRoot;
  const rootIdentity =
    command.kind === "cleanup" ? installDirectoryIdentity(installRoot) : undefined;
  const installation = await resolveInstallation({
    installRoot,
    desktopServiceActive,
  });

  if (command.kind === "cleanup") {
    const policy = await policyStore.read().catch(() => undefined);
    if (!policy)
      return emitError(command.json, stdout, stderr, "Could not read host update policy.", 1);
    if (!rootIdentity || installDirectoryIdentity(installRoot) !== rootIdentity)
      throw new HostUpdateLockError("installation", "lock-unavailable");
    const plan = await planUpdateStorageCleanup({
      installRoot,
      rootIdentity,
      cacheDirectory: join(options.paths.dataDirectory, "headless-builds"),
      ...(policy?.pinnedVersion === undefined ? {} : { pinnedVersion: policy.pinnedVersion }),
    });
    if (command.dryRun || (!command.yes && !options.interactive && plan.removals.length > 0)) {
      if (command.json) {
        stdout.write(`${JSON.stringify({ ok: true, dryRun: true, plan })}\n`);
      } else {
        stdout.write(
          `Retained versions: ${plan.retainedVersions.map((v) => `${v.version} (${v.keepReason ?? "kept"})`).join(", ") || "none"}\n`,
        );
        stdout.write(
          `Reclaimable items: ${plan.removals.length} (${formatBytes(plan.reclaimableBytes)})\n`,
        );
        for (const item of plan.removals) {
          stdout.write(`  - [${item.category}] ${item.label} (${formatBytes(item.bytes)})\n`);
        }
        if (!command.dryRun && plan.removals.length > 0) {
          stderr.write(
            "Pass --yes to delete these items (backups and user data are never touched).\n",
          );
          return 2;
        }
      }
      return 0;
    }
    const decision = evaluateInstallationAction(installation, "repair");
    if (!decision.allowed) return emitError(command.json, stdout, stderr, decision.message, 1);
    const applied = await applyUpdateStorageCleanup(plan, policyStore);
    if (command.json) {
      stdout.write(`${JSON.stringify({ ok: true, dryRun: false, ...applied, plan })}\n`);
    } else {
      stdout.write(
        `Removed ${applied.removedCount} item(s), reclaimed ${formatBytes(applied.reclaimedBytes)}.\n`,
      );
    }
    return 0;
  }

  if (command.kind === "policy-show") {
    const policy = await policyStore
      .read(installation.signedRing ?? "stable")
      .catch(() => undefined);
    if (policy === undefined) {
      return emitError(command.json, stdout, stderr, "Could not read host update policy.", 1);
    }
    if (command.json) {
      stdout.write(`${JSON.stringify({ ok: true, policy })}\n`);
    } else {
      stdout.write(`Mode: ${policy.mode}\n`);
      stdout.write(`Channel: ${channelNameForRing(policy.ring)} (${policy.ring})\n`);
      stdout.write(`Cadence: every ${policy.cadenceHours}h\n`);
      if (policy.pinnedVersion !== undefined)
        stdout.write(`Pinned version: ${policy.pinnedVersion}\n`);
      if (policy.maintenanceWindow !== undefined) {
        const w = policy.maintenanceWindow;
        stdout.write(
          `Window: ${String(w.startHour).padStart(2, "0")}:${String(w.startMinute).padStart(2, "0")} for ${w.durationMinutes}m (${w.timeZone})\n`,
        );
      }
    }
    return 0;
  }

  // A missing endpoint alone is inconclusive. Refused registration always
  // stays a refusal, even if the host exits before the next observation.
  const proveStopped = () => options.proveNoOwner().catch(() => false);
  const updateSession = async (): Promise<LocalControlSession | undefined> => {
    const session = await options.openSession();
    if (session.kind === "opened" || !session.missingEndpoint) return session;
    if (await proveStopped()) return undefined;
    return {
      kind: "refuses",
      reason:
        "Octant could not verify that the host is stopped. Check its service status before retrying.",
    };
  };
  const offlinePorts: HeadlessUpgradePorts = {
    ...options.ports,
    // Never stop a new owner that started during confirmation or download.
    requestOwnerStop: async () => ((await proveStopped()) ? "already-stopped" : false),
  };

  if (command.kind === "policy-set") {
    const decision = evaluateInstallationAction(installation, "change-policy");
    if (!decision.allowed) {
      return emitError(command.json, stdout, stderr, decision.message, 1);
    }
    const session = await updateSession();
    if (session?.kind === "refuses")
      return emitError(command.json, stdout, stderr, session.reason, 1);
    if (session !== undefined) {
      try {
        const res = await session.send({
          method: "POST",
          path: "/api/host-control/update",
          body: { action: "set-policy", policy: command.patch },
        });
        if (res.status !== 200) {
          return emitError(command.json, stdout, stderr, extractError(res.body, res.status), 1);
        }
        const snap = decodeHostUpdateManagementSnapshotAnswer(res.body);
        if (command.json) stdout.write(`${JSON.stringify({ ok: true, policy: snap.policy })}\n`);
        else
          stdout.write(
            `Updated host policy: mode=${snap.policy.mode}, channel=${channelNameForRing(snap.policy.ring)}.\n`,
          );
        return 0;
      } finally {
        await session.close();
      }
    }
    const updated = await policyStore.update(command.patch, installation.signedRing ?? "stable");
    if (command.json) stdout.write(`${JSON.stringify({ ok: true, policy: updated })}\n`);
    else
      stdout.write(
        `Updated host policy: mode=${updated.mode}, channel=${channelNameForRing(updated.ring)}.\n`,
      );
    return 0;
  }

  if (command.kind === "rollback") {
    const decision = evaluateInstallationAction(installation, "rollback");
    if (!decision.allowed) return emitError(command.json, stdout, stderr, decision.message, 1);
    const targetVersion =
      command.toVersion ??
      (installation.record?.lastHealthyVersion !== installation.selectedVersion
        ? installation.record?.lastHealthyVersion
        : undefined);
    if (targetVersion === undefined) {
      return emitError(
        command.json,
        stdout,
        stderr,
        "No prior healthy version is recorded. Specify `--to <version>` explicitly.",
        1,
      );
    }
    if (command.dryRun) {
      if (command.json) {
        stdout.write(
          `${JSON.stringify({
            ok: true,
            dryRun: true,
            fromVersion: installation.selectedVersion ?? options.currentVersion,
            toVersion: targetVersion,
          })}\n`,
        );
      } else {
        stdout.write(
          `Dry run: would roll back from ${installation.selectedVersion ?? options.currentVersion} to ${targetVersion} (same store version required).\n`,
        );
      }
      return 0;
    }
    if (!command.yes && !options.interactive) {
      return emitError(command.json, stdout, stderr, "Pass --yes to confirm rollback.", 2);
    }
    const drain = command.stopNow
      ? ({ kind: "stop-now" } as const)
      : ({ kind: "wait", minutes: command.waitMinutes ?? 10 } as const);
    const session = await updateSession();
    if (session?.kind === "refuses")
      return emitError(command.json, stdout, stderr, session.reason, 1);
    if (session !== undefined) {
      try {
        const requestId = decodeAggregateId(randomUUID());
        const res = await session.send({
          method: "POST",
          path: "/api/host-control/update",
          body: {
            action: "rollback",
            requestId,
            expectedCurrentVersion: options.currentVersion,
            targetVersion,
            drain,
          },
        });
        if (res.status !== 200) {
          return emitError(command.json, stdout, stderr, extractError(res.body, res.status), 1);
        }
        const status = await pollLocalStatus(
          session,
          requestId,
          decodeHostUpdateStatusAnswer(res.body),
          sleep,
        );
        return emitStatus(command.json, stdout, stderr, status);
      } finally {
        await session.close();
      }
    }
    const report = await rollbackHeadlessArtifact({
      installRoot: command.installRoot,
      targetVersion,
      runtime: { platform: options.platform, arch: options.arch, wireVersion: "1" },
      signature:
        installation.owner === "self-built" ? { kind: "self-built" } : { kind: "release-keys" },
      ports: offlinePorts,
    });
    if (command.json)
      stdout.write(`${JSON.stringify({ ok: report.outcome === "upgraded", report })}\n`);
    else
      stdout.write(
        `Rollback outcome: ${report.outcome} (${report.fromVersion} -> ${report.toVersion}).\n`,
      );
    return report.outcome === "upgraded" ? 0 : 1;
  }

  // `octant update`
  if (command.pin !== undefined || command.unpin) {
    const decision = evaluateInstallationAction(installation, "change-policy");
    if (!decision.allowed) return emitError(command.json, stdout, stderr, decision.message, 1);
    const pinVersion =
      command.pin === true ? (installation.selectedVersion ?? options.currentVersion) : command.pin;
    const patch: HostUpdatePolicyPatch = command.unpin
      ? { mode: "manual", pinnedVersion: null }
      : { mode: "pinned", pinnedVersion: pinVersion ?? options.currentVersion };
    const updated = await policyStore.update(patch, installation.signedRing ?? "stable");
    if (command.json) {
      stdout.write(`${JSON.stringify({ ok: true, policy: updated })}\n`);
    } else {
      stdout.write(
        command.unpin
          ? "Removed version pin. Update mode set to manual.\n"
          : `Pinned host to Octant ${updated.pinnedVersion}.\n`,
      );
    }
    return 0;
  }

  const updateDecision = evaluateInstallationAction(installation, "self-update");
  if (!updateDecision.allowed && !command.check) {
    return emitError(command.json, stdout, stderr, updateDecision.message, 1);
  }

  const policy = await policyStore.read(installation.signedRing ?? "stable").catch(() => undefined);
  const installedVersion = installation.selectedVersion ?? options.currentVersion;
  const pinRefusal = (saved: typeof policy) => {
    if (!saved) return "The update policy could not be read. Check it before updating.";
    if (saved.mode !== "pinned" && saved.pinnedVersion === undefined) return undefined;
    const pin = saved.pinnedVersion ?? installedVersion;
    if (command.version !== undefined && command.version === pin) return undefined;
    return "This host is pinned. Unpin it or request the pinned version explicitly.";
  };
  const refusal = pinRefusal(policy);
  if (!command.check && refusal) return emitError(command.json, stdout, stderr, refusal, 1);
  const desiredRing: AppReleaseRing =
    command.channel !== undefined
      ? ringForChannelName(command.channel)
      : (policy?.ring ?? installation.signedRing ?? "stable");

  const session = await updateSession();
  if (session?.kind === "refuses")
    return emitError(command.json, stdout, stderr, session.reason, 1);
  if (session !== undefined) {
    try {
      if (command.allowDowngrade) {
        return emitError(
          command.json,
          stdout,
          stderr,
          "A running host does not support --allow-downgrade. Use --version <v> to request an exact release with the same store schema.",
          2,
        );
      }
      const requestId = decodeAggregateId(randomUUID());
      const prepRes = await session.send({
        method: "POST",
        path: "/api/host-control/update",
        body: {
          action: "prepare",
          requestId,
          expectedCurrentVersion: options.currentVersion,
          ring: desiredRing,
          ...(command.version === undefined ? {} : { targetVersion: command.version }),
        },
      });
      if (prepRes.status !== 200) {
        return emitError(
          command.json,
          stdout,
          stderr,
          extractError(prepRes.body, prepRes.status),
          1,
        );
      }
      const status = await waitForUpdatePreparation(
        decodeHostUpdateStatusAnswer(prepRes.body),
        async () => {
          const poll = await session.send({
            method: "POST",
            path: "/api/host-control/update",
            body: { action: "status", requestId },
          });
          return poll.status === 200 ? decodeHostUpdateStatusAnswer(poll.body) : undefined;
        },
        sleep,
      );
      if (command.check || status.state !== "update-available") {
        return emitStatus(command.json, stdout, stderr, status);
      }
      if (
        status.requestId !== requestId ||
        status.fromVersion !== options.currentVersion ||
        !SAFE_VERSION.test(status.fromVersion) ||
        status.toVersion === undefined ||
        !SAFE_VERSION.test(status.toVersion) ||
        status.ring !== desiredRing ||
        (command.version !== undefined && command.version !== status.toVersion)
      ) {
        return emitError(
          command.json,
          stdout,
          stderr,
          "The prepared update does not match the requested version or channel.",
          1,
        );
      }
      const cancelled = await confirmLocalUpdate(
        options,
        command,
        status.fromVersion,
        status.toVersion,
        status.ring,
      );
      if (cancelled !== undefined) return cancelled;
      const drain = command.stopNow
        ? ({ kind: "stop-now" } as const)
        : ({ kind: "wait", minutes: command.waitMinutes ?? 10 } as const);
      const startRes = await session.send({
        method: "POST",
        path: "/api/host-control/update",
        body: {
          action: "start",
          requestId,
          expectedCurrentVersion: options.currentVersion,
          drain,
          ring: desiredRing,
          targetVersion: status.toVersion,
        },
      });
      if (startRes.status !== 200) {
        return emitError(
          command.json,
          stdout,
          stderr,
          extractError(startRes.body, startRes.status),
          1,
        );
      }
      const finalStatus = await pollLocalStatus(
        session,
        requestId,
        decodeHostUpdateStatusAnswer(startRes.body),
        sleep,
      );
      return emitStatus(command.json, stdout, stderr, finalStatus);
    } finally {
      await session.close();
    }
  }

  // Offline / stopped host path: check signed feed directly and invoke upgradeHeadlessArtifact (never --self-built).
  const target = headlessTargetFor(options.platform, options.arch);
  if (target === undefined) {
    return emitError(
      command.json,
      stdout,
      stderr,
      `No headless release build exists for ${options.platform}-${options.arch}.`,
      1,
    );
  }
  const baseUrl = resolveUpdateFeedBaseUrl(options.environment);
  const checked = await checkHeadlessFeed({
    baseUrl,
    ring: desiredRing,
    target,
    ...(command.version === undefined ? {} : { version: command.version }),
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
  });
  if (checked.status !== "offer") {
    return emitError(command.json, stdout, stderr, checked.message, 1);
  }
  const candidateVersion = String(checked.release.version);
  const installedStore = installation.selectedStoreVersion ?? 0;
  const transitionForStore = (targetStoreVersion: number) =>
    evaluateChannelTransition({
      currentRing: installation.signedRing ?? desiredRing,
      currentVersion: installedVersion,
      currentStoreVersion: installedStore,
      targetRing: checked.release.ring,
      targetVersion: candidateVersion,
      targetStoreVersion,
      allowSameStoreExact: command.version !== undefined || command.allowDowngrade,
    });
  const previewTransition = transitionForStore(installedStore);
  if (command.check || previewTransition.kind !== "install") {
    const ok = previewTransition.kind === "up-to-date" || command.check;
    if (command.json) {
      stdout.write(
        `${JSON.stringify({
          ok,
          state: previewTransition.kind === "install" ? "update-available" : previewTransition.kind,
          fromVersion: installedVersion,
          toVersion: candidateVersion,
          ring: checked.release.ring,
        })}\n`,
      );
    } else if (previewTransition.kind === "install") {
      stdout.write(
        `Update available: ${installedVersion} -> ${candidateVersion} (${channelNameForRing(checked.release.ring)}).\n`,
      );
    } else if (previewTransition.kind === "up-to-date") {
      stdout.write(`Octant ${installedVersion} is up to date.\n`);
    } else {
      stderr.write(`${previewTransition.message}\n`);
    }
    return ok ? 0 : 1;
  }
  const cancelled = await confirmLocalUpdate(
    options,
    command,
    installedVersion,
    candidateVersion,
    checked.release.ring,
  );
  if (cancelled !== undefined) return cancelled;
  const cacheDir = join(options.paths.dataDirectory, "headless-builds");
  await mkdir(
    cacheDir,
    options.platform === "win32" ? { recursive: true } : { recursive: true, mode: 0o700 },
  );
  const downloaded = await downloadVerifiedHeadlessTarball({
    release: checked.release,
    destinationDirectory: cacheDir,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
  });
  if (downloaded.status !== "ready") {
    return emitError(command.json, stdout, stderr, downloaded.message, 1);
  }
  const unpackDir = await mkdtemp(join(tmpdir(), "octant-update-unpack-"));
  try {
    if (options.platform === "win32") {
      const systemRoot = options.environment.SystemRoot ?? "C:\\Windows";
      const tarExe = isWindowsSystemRoot(systemRoot)
        ? win32.join(systemRoot, "System32", "tar.exe")
        : "tar.exe";
      await execFileAsync(tarExe, ["-xzf", downloaded.tarPath, "-C", unpackDir]);
    } else {
      await execFileAsync("tar", ["-xzf", downloaded.tarPath, "-C", unpackDir, "--no-same-owner"]);
    }
    const [top] = await readdir(unpackDir);
    if (top === undefined) {
      return emitError(command.json, stdout, stderr, "Unpacked archive was empty.", 1);
    }
    const verifiedTransition = transitionForStore(downloaded.manifest.storeVersion);
    if (verifiedTransition.kind === "hold-until-newer") {
      return emitError(command.json, stdout, stderr, verifiedTransition.message, 1);
    }
    const latestPolicy = await policyStore.read(desiredRing).catch(() => undefined);
    const changedPin = pinRefusal(latestPolicy);
    if (changedPin) return emitError(command.json, stdout, stderr, changedPin, 1);
    const report = await upgradeHeadlessArtifact({
      expectedFromVersion: installedVersion,
      artifactRoot: join(unpackDir, top),
      installRoot: command.installRoot,
      runtime: { platform: options.platform, arch: options.arch, wireVersion: "1" },
      signature: { kind: "release-keys" },
      ports: offlinePorts,
      onUpgraded: createUpgradeCompletion({
        selfBuilt: false,
        dataDirectory: options.paths.dataDirectory,
        configDirectory: options.paths.configDirectory,
      }),
    });
    if (command.json) {
      stdout.write(`${JSON.stringify({ ok: report.outcome === "upgraded", report })}\n`);
    } else {
      stdout.write(
        `Update outcome: ${report.outcome} (${report.fromVersion} -> ${report.toVersion}).\n`,
      );
    }
    return report.outcome === "upgraded" ? 0 : 1;
  } finally {
    await rm(unpackDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function pollLocalStatus(
  session: OpenedLocalControlSession,
  requestId: AggregateId,
  initial: HostUpdateStatus,
  sleep: (ms: number) => Promise<void>,
): Promise<HostUpdateStatus> {
  let current = initial;
  for (let i = 0; i < 60 && !TERMINAL_STATES.has(current.state); i += 1) {
    await sleep(500);
    const res = await session.send({
      method: "POST",
      path: "/api/host-control/update",
      body: { action: "status", requestId },
    });
    if (res.status === 0) {
      // Host is restarting under the out-of-service runner.
      return {
        ...current,
        message:
          "Host is restarting to complete the update. Run `octant status` to confirm once back online.",
      };
    }
    if (res.status === 200) {
      current = decodeHostUpdateStatusAnswer(res.body);
    }
  }
  return current;
}

function emitStatus(
  json: boolean,
  stdout: OutputWriter,
  stderr: OutputWriter,
  status: HostUpdateStatus,
): number {
  const ok =
    status.state === "up-to-date" ||
    status.state === "updated" ||
    status.state === "update-available" ||
    status.state === "running" ||
    status.state === "deferred";
  if (json) {
    stdout.write(`${JSON.stringify({ ok, status })}\n`);
  } else {
    const line =
      status.message ??
      (status.state === "update-available" && status.toVersion !== undefined
        ? `Update available: ${status.fromVersion} -> ${status.toVersion}.`
        : `Update state: ${status.state} (${status.fromVersion}).`);
    if (ok) stdout.write(`${line}\n`);
    else stderr.write(`${line}\n`);
  }
  return ok ? 0 : 1;
}

function emitError(
  json: boolean,
  stdout: OutputWriter,
  stderr: OutputWriter,
  message: string,
  code: number,
): number {
  if (json) stdout.write(`${JSON.stringify({ ok: false, error: message })}\n`);
  else stderr.write(`${message}\n`);
  return code;
}

function extractError(body: unknown, status: number): string {
  if (typeof body === "object" && body !== null) {
    const record = body as Record<string, unknown>;
    if (typeof record.error === "string") return record.error;
    if (typeof record.message === "string") return record.message;
  }
  return `Host update request failed (HTTP ${status}).`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}
