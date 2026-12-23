import { randomUUID } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  HostUpdateClientError,
  type HostUpdateClient,
} from "@octant/client-runtime/host-update-client";
import { AggregateId } from "@octant/contracts";
import type { HostLifecycleControlAvailability } from "@octant/contracts/host-control";
import {
  HOST_UPDATE_POLICY_MODES,
  type HostUpdateManagementSnapshot,
  type HostUpdatePolicyMode,
  type HostUpdatePolicyPatch,
  type HostUpdateStatus,
} from "@octant/contracts/host-update";
import {
  channelNameForRing,
  classifyHostCompatibility,
  ringForChannelName,
  type HeadlessChannelName,
} from "@octant/domain";
import { Schema } from "effect";
import {
  droppedConnectionMessage,
  hostDiagnostic,
  redactHostOutcome,
  writeHostLine,
  writeHostOutcome,
  writeHostProgress,
  writeHostReview,
  type HostOutcome,
  type HostOutputWriter,
} from "./remoteHostOutput";
import { waitForUpdatePreparation } from "./updatePreparation";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const SAFE_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;
const MAX_HOSTS_FILE_BYTES = 128 * 1024;
const TERMINAL_STATES = new Set<HostUpdateStatus["state"]>([
  "up-to-date",
  "updated",
  "rolled-back",
  "recovery-required",
  "refused",
  "failed",
  "deferred",
]);

/**
 * Exit codes for `octant host`:
 *   0 — all selected hosts succeeded (or were already up to date)
 *   1 — update failure, rollback, timeout, refusal, or incompatible host
 *   2 — invalid usage, missing/ambiguous target, or missing confirmation (--yes)
 *   3 — partial fleet failure (at least one succeeded and at least one failed)
 *   4 — unauthorized, revoked, or insufficient authority (HTTP 401/403)
 */
export const HOST_CLI_EXIT = {
  OK: 0,
  FAILED: 1,
  USAGE: 2,
  PARTIAL: 3,
  UNAUTHORIZED: 4,
} as const;

export const HOST_SWITCHES: ReadonlyArray<string> = ["fleet", "json", "yes", "stop-now", "help"];

/** Non-secret paired host descriptor stored in `<configDir>/cli-paired-hosts.json` (0600). */
export interface PairedHostDescriptor {
  readonly hostId: string;
  readonly label?: string;
  readonly origin: string;
  readonly pin?: string;
  readonly fingerprint?: string;
  readonly accessLevel?: "full" | "approve-and-steer" | "read-only";
  readonly direct?: boolean;
  readonly revoked?: boolean;
}

export type RemoteHostAction =
  | "list"
  | "status"
  | "check"
  | "update"
  | "policy"
  | "history"
  | "rollback"
  | "restart";

export interface RemoteHostCliCommand {
  readonly action: RemoteHostAction;
  readonly help: boolean;
  readonly hostId?: string;
  readonly fleet: boolean;
  readonly json: boolean;
  readonly yes: boolean;
  readonly requestId?: string;
  readonly waitMinutes?: number;
  readonly stopNow: boolean;
  readonly channel?: HeadlessChannelName;
  readonly version?: string;
  readonly toVersion?: string;
  readonly mode?: HostUpdatePolicyMode;
  readonly hostsFile?: string;
}

const ACTION_OPTIONS: Readonly<Record<RemoteHostAction, ReadonlyArray<string>>> = {
  list: [],
  status: [],
  check: ["channel", "version"],
  update: ["channel", "version", "wait", "stop-now", "request-id"],
  policy: ["channel", "mode"],
  history: [],
  rollback: ["to", "wait", "stop-now"],
  restart: [],
};

function invalidRequestId(flags: Readonly<Record<string, string | boolean>>): boolean {
  // A missing value or unsupported --request-id=... spelling must never
  // fall through to a fresh update, even when --yes was supplied.
  return (
    (flags["request-id"] !== undefined && !Schema.is(AggregateId)(flags["request-id"])) ||
    Object.keys(flags).some((key) => key.startsWith("request-id="))
  );
}

export function resolveRemoteHostCliCommand(
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): RemoteHostCliCommand | undefined {
  if (flags.help === true) {
    return {
      action: "list",
      help: true,
      fleet: false,
      json: false,
      yes: false,
      stopNow: false,
    };
  }
  const action = positional[0];
  if (action === undefined || !Object.hasOwn(ACTION_OPTIONS, action) || positional.length !== 1) {
    return undefined;
  }
  // An ignored selector could authorize the wrong release or paired hosts file.
  // Credentials and pairing codes are never host command options.
  const options = ACTION_OPTIONS[action as RemoteHostAction];
  for (const [name, value] of Object.entries(flags)) {
    const common =
      name === "json" ||
      name === "hosts-file" ||
      (action !== "list" && (name === "id" || name === "fleet" || name === "yes"));
    if (!common && !options.includes(name)) return undefined;
    if (flags["request-id"] !== undefined && !common && name !== "request-id") return undefined;
    if (!HOST_SWITCHES.includes(name) && (typeof value !== "string" || !value.trim()))
      return undefined;
  }
  if (flags["stop-now"] && flags.wait !== undefined) return undefined;
  const hostId = typeof flags.id === "string" ? flags.id.trim() : undefined;
  const fleet = flags.fleet === true;
  if (flags.id !== undefined && (!hostId || fleet)) return undefined;
  if (invalidRequestId(flags)) return undefined;
  const rawWait = flags.wait;
  let waitMinutes: number | undefined;
  if (rawWait !== undefined) {
    if (typeof rawWait !== "string" || !/^\d+$/.test(rawWait)) return undefined;
    waitMinutes = Number(rawWait);
    if (waitMinutes < 1 || waitMinutes > 60) return undefined;
  }
  const rawChannel = flags.channel;
  const channel: HeadlessChannelName | undefined =
    rawChannel === undefined
      ? undefined
      : rawChannel === "stable" || rawChannel === "preview" || rawChannel === "nightly"
        ? rawChannel
        : undefined;
  if (rawChannel !== undefined && channel === undefined) return undefined;
  const rawMode = flags.mode;
  let mode: HostUpdatePolicyMode | undefined;
  if (rawMode !== undefined) {
    if (
      typeof rawMode !== "string" ||
      !(HOST_UPDATE_POLICY_MODES as ReadonlyArray<string>).includes(rawMode)
    ) {
      return undefined;
    }
    mode = rawMode as HostUpdatePolicyMode;
  }
  const version = typeof flags.version === "string" ? flags.version : undefined;
  if (version !== undefined && !SAFE_VERSION.test(version)) return undefined;
  const toVersion = typeof flags.to === "string" ? flags.to : undefined;
  if (toVersion !== undefined && !SAFE_VERSION.test(toVersion)) return undefined;
  return {
    action: action as RemoteHostAction,
    help: false,
    ...(hostId === undefined || hostId.length === 0 ? {} : { hostId }),
    fleet,
    json: flags.json === true,
    yes: flags.yes === true,
    ...(typeof flags["request-id"] === "string" ? { requestId: flags["request-id"] } : {}),
    ...(waitMinutes === undefined ? {} : { waitMinutes }),
    stopNow: flags["stop-now"] === true,
    ...(channel === undefined ? {} : { channel }),
    ...(version === undefined ? {} : { version }),
    ...(toVersion === undefined ? {} : { toVersion }),
    ...(mode === undefined ? {} : { mode }),
    ...(typeof flags["hosts-file"] === "string" ? { hostsFile: flags["hosts-file"] } : {}),
  };
}

export async function loadPairedHostDescriptors(
  path: string,
  uid?: number,
): Promise<ReadonlyArray<PairedHostDescriptor>> {
  let stats;
  try {
    stats = await lstat(path);
  } catch (error) {
    if ((error as { readonly code?: unknown }).code === "ENOENT") return [];
    throw error;
  }
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new Error(`Refusing non-regular paired hosts file: ${path}.`);
  }
  const expectedUid = uid ?? process.getuid?.();
  if (expectedUid !== undefined && (stats.uid !== expectedUid || (stats.mode & 0o077) !== 0)) {
    throw new Error(`Paired hosts file ${path} must be owned by this user with mode 0600.`);
  }
  if (stats.size > MAX_HOSTS_FILE_BYTES) {
    throw new Error(`Paired hosts file ${path} exceeds size limit.`);
  }
  const contents = await readFile(path, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    // A parser diagnostic can include the contents of the pairing file.
    throw new Error("The paired hosts file must contain valid JSON.");
  }
  if (!Array.isArray(parsed)) {
    throw new Error(`Paired hosts file ${path} must contain a JSON array.`);
  }
  const hosts: PairedHostDescriptor[] = [];
  for (const item of parsed) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.hostId !== "string" || typeof r.origin !== "string") continue;
    hosts.push({
      hostId: r.hostId,
      origin: r.origin,
      ...(typeof r.label === "string" ? { label: r.label } : {}),
      ...(typeof r.pin === "string" ? { pin: r.pin } : {}),
      ...(typeof r.fingerprint === "string" ? { fingerprint: r.fingerprint } : {}),
      ...(r.accessLevel === "full" ||
      r.accessLevel === "approve-and-steer" ||
      r.accessLevel === "read-only"
        ? { accessLevel: r.accessLevel }
        : {}),
      ...(typeof r.direct === "boolean" ? { direct: r.direct } : {}),
      ...(typeof r.revoked === "boolean" ? { revoked: r.revoked } : {}),
    });
  }
  return hosts;
}

export interface RemoteHostClientPort {
  readonly updateClient: HostUpdateClient;
  readonly restartAvailability?: () => Promise<HostLifecycleControlAvailability>;
  readonly restart?: () => Promise<{ readonly ok: boolean; readonly message: string }>;
  readonly close?: () => void;
}

export interface RunRemoteHostCliCommandOptions {
  readonly command: RemoteHostCliCommand;
  readonly configDirectory: string;
  readonly ask: ((question: string) => Promise<string | undefined>) | undefined;
  readonly stdout: HostOutputWriter;
  readonly stderr: HostOutputWriter;
  readonly hosts?: ReadonlyArray<PairedHostDescriptor>;
  readonly connect: (host: PairedHostDescriptor) => Promise<RemoteHostClientPort>;
  readonly sleep?: (ms: number) => Promise<void>;
}

export function defaultPairedHostsPath(configDirectory: string): string {
  return join(configDirectory, "cli-paired-hosts.json");
}

export async function runRemoteHostCliCommand(
  options: RunRemoteHostCliCommandOptions,
): Promise<number> {
  const { command, stdout, stderr } = options;
  const sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));

  if (command.help) {
    stdout.write(
      [
        "Usage:",
        "  octant host list [--json]",
        "  octant host <action> (--id <host-id> | --fleet) [options]",
        "  Actions: status, check, update, policy, history, rollback, restart",
        "",
        "Options:",
        "  --id <host-id>       Exact paired host ID from octant host list",
        "  --fleet              Run across all paired hosts",
        "  --yes                Confirm changes (required for JSON or scripts)",
        "  --request-id <uuid>  With update, resume observation only",
        "  --channel <c>        Check, update, policy: stable|preview|nightly",
        "  --version <v>        Check or update a specific release",
        "  --to <v>             Target version for rollback",
        "  --mode <m>           Policy mode (for `policy` update)",
        "  --wait <1-60>        Update or rollback: wait minutes (default 10)",
        "  --stop-now           Update or rollback without waiting",
        "  --hosts-file <path>  Owner-only (0600) paired hosts descriptor file",
        "  --json               Emit structured JSON output",
        "",
        "Restart requires a supervised service. It may interrupt active work.",
        "",
        "Exit codes:",
        "  0 success, 1 failed/refused/incompatible, 2 usage or confirmation",
        "  3 partial fleet failure, 4 unauthorized or revoked",
        "",
      ].join("\n"),
    );
    return HOST_CLI_EXIT.OK;
  }

  let allHosts: ReadonlyArray<PairedHostDescriptor>;
  try {
    allHosts =
      options.hosts ??
      (await loadPairedHostDescriptors(
        command.hostsFile ?? defaultPairedHostsPath(options.configDirectory),
      ));
  } catch (error) {
    return fail(
      command.json,
      stdout,
      stderr,
      error instanceof Error ? error.message : String(error),
      HOST_CLI_EXIT.FAILED,
    );
  }

  if (command.action === "list") {
    const sanitized = allHosts.map((h) => ({
      hostId: h.hostId,
      ...(h.label === undefined ? {} : { label: hostDiagnostic(h.label, h) }),
      origin: URL.parse(h.origin)?.origin ?? "[invalid origin]",
      accessLevel: h.accessLevel ?? "unknown",
      direct: h.direct === true,
      revoked: h.revoked === true,
    }));
    if (command.json) {
      stdout.write(`${JSON.stringify({ ok: true, hosts: sanitized })}\n`);
    } else if (sanitized.length === 0) {
      stdout.write("No paired hosts are configured.\n");
    } else {
      for (const h of sanitized) {
        writeHostLine(
          stdout,
          `${h.hostId}${h.label ? `  ${h.label}` : ""}  [${h.accessLevel}${h.revoked ? ", revoked" : ""}]`,
        );
      }
    }
    return HOST_CLI_EXIT.OK;
  }

  if (!command.fleet && command.hostId === undefined) {
    return fail(
      command.json,
      stdout,
      stderr,
      "Specify an explicit target with --id <host-id> or --fleet. Display names are never inferred.",
      HOST_CLI_EXIT.USAGE,
    );
  }

  const targets = command.fleet ? allHosts : allHosts.filter((h) => h.hostId === command.hostId);

  if (targets.length === 0) {
    return fail(
      command.json,
      stdout,
      stderr,
      command.fleet
        ? "No paired hosts found for --fleet."
        : `No paired host matched exact host id '${command.hostId}'. Use \`octant host list\` to inspect host ids.`,
      HOST_CLI_EXIT.USAGE,
    );
  }
  if (new Set(targets.map((host) => host.hostId)).size !== targets.length) {
    return fail(
      command.json,
      stdout,
      stderr,
      command.fleet
        ? "Ambiguous fleet selection. Each paired host ID must appear only once."
        : `Ambiguous host id '${command.hostId}' matched ${targets.length} entries; refusing to act.`,
      HOST_CLI_EXIT.USAGE,
    );
  }

  const isMutating =
    (command.action === "update" && command.requestId === undefined) ||
    command.action === "rollback" ||
    command.action === "restart" ||
    (command.action === "policy" && (command.mode !== undefined || command.channel !== undefined));

  const needsConfirmation = isMutating && !command.yes;
  const ask = needsConfirmation && !command.json ? options.ask : undefined;
  if (needsConfirmation && !ask) {
    return fail(
      command.json,
      stdout,
      stderr,
      `Refusing mutating action '${command.action}' without --yes.`,
      HOST_CLI_EXIT.USAGE,
    );
  }

  if (command.action === "rollback" && command.toVersion === undefined) {
    return fail(
      command.json,
      stdout,
      stderr,
      "Rollback requires --to <version>.",
      HOST_CLI_EXIT.USAGE,
    );
  }

  const outcomes: HostOutcome[] = [];
  const report = (host: PairedHostDescriptor, result: HostOutcome) => {
    // A revoked descriptor or failed handshake can end observation before a status arrives.
    const outcome = redactHostOutcome(
      host,
      command.requestId === undefined ? result : { ...result, requestId: command.requestId },
    );
    outcomes.push(outcome);
    if (!command.json) writeHostOutcome(stdout, outcome);
  };
  const execute = async (target: InspectedHost) => {
    const outcome = await runHostAction(target, command, sleep, command.json ? undefined : stdout);
    report(target.host, outcome);
  };
  // Hold the inspected sessions for one decision across the entire selection.
  // A skipped host must never rejoin the operation after confirmation.
  const review: InspectedHost[] = [];
  try {
    for (const host of targets) {
      const result = await inspectHost(host, command, options.connect, sleep);
      if ("ok" in result) {
        report(host, result);
      } else if (ask) {
        review.push(result);
        writeHostReview(stdout, host, result.snap, command);
      } else {
        try {
          await execute(result);
        } finally {
          result.port.close?.();
        }
      }
    }
    if (ask && review.length > 0) {
      const hosts = review.length === 1 ? "host" : "hosts";
      const answer = await ask(
        `Confirm ${command.action} on ${review.length} eligible ${hosts}? [y/N] `,
      );
      if (answer === undefined) stdout.write("\n");
      if (!/^(y|yes)$/i.test(answer?.trim() ?? "")) {
        return fail(false, stdout, stderr, "Cancelled. No changes requested.", HOST_CLI_EXIT.USAGE);
      }
      for (const target of review) await execute(target);
    }
  } finally {
    for (const target of review) target.port.close?.();
  }

  const succeeded = outcomes.filter((o) => o.ok).length;
  const failed = outcomes.length - succeeded;
  const allUnauthorized =
    failed > 0 &&
    outcomes.filter((o) => !o.ok).every((o) => o.exitCode === HOST_CLI_EXIT.UNAUTHORIZED);
  const exitCode =
    failed === 0
      ? HOST_CLI_EXIT.OK
      : command.fleet && succeeded > 0
        ? HOST_CLI_EXIT.PARTIAL
        : allUnauthorized
          ? HOST_CLI_EXIT.UNAUTHORIZED
          : (outcomes.find((o) => !o.ok)?.exitCode ?? HOST_CLI_EXIT.FAILED);

  if (command.json) {
    stdout.write(
      `${JSON.stringify({
        ok: failed === 0,
        action: command.action,
        fleet: command.fleet,
        exitCode,
        results: outcomes,
      })}\n`,
    );
  } else if (command.fleet) {
    writeHostLine(stdout, `Fleet: ${succeeded} succeeded, ${failed} failed.`);
  }
  return exitCode;
}

interface InspectedHost {
  readonly host: PairedHostDescriptor;
  readonly port: RemoteHostClientPort;
  readonly snap: HostUpdateManagementSnapshot;
}

async function inspectHost(
  host: PairedHostDescriptor,
  command: RemoteHostCliCommand,
  connect: (host: PairedHostDescriptor) => Promise<RemoteHostClientPort>,
  sleep: (ms: number) => Promise<void>,
): Promise<HostOutcome | InspectedHost> {
  if (host.revoked === true) {
    return {
      hostId: host.hostId,
      ...(host.label === undefined ? {} : { label: host.label }),
      ok: false,
      exitCode: HOST_CLI_EXIT.UNAUTHORIZED,
      message: "Pairing for this host has been revoked.",
    };
  }
  if (host.direct === false || (host.accessLevel !== undefined && host.accessLevel !== "full")) {
    return {
      hostId: host.hostId,
      ...(host.label === undefined ? {} : { label: host.label }),
      ok: false,
      exitCode: HOST_CLI_EXIT.UNAUTHORIZED,
      message:
        host.direct === false
          ? "Pair directly with this host at Full access to manage it."
          : `Authority '${host.accessLevel}' cannot manage host updates (Full person-paired authority required).`,
    };
  }

  let port: RemoteHostClientPort;
  try {
    port = await connect(host);
  } catch (error) {
    return mapHostError(host, error);
  }

  let ready = false;
  let observed: HostUpdateStatus | undefined;
  try {
    // Resume an in-flight update by requestId without re-triggering a new one.
    if (command.action === "update" && command.requestId !== undefined) {
      const reqId = decodeAggregateId(command.requestId);
      const readStatus = () => port.updateClient.update({ action: "status", requestId: reqId });
      observed = await readStatus();
      const existing = await waitForUpdatePreparation(observed, readStatus, sleep);
      if (existing.state === "idle") {
        return statusToOutcome(host, {
          ...existing,
          requestId: reqId,
          message: "The host has no record of this update request. Check the request ID.",
        });
      }
      if (existing.state === "preparing") return statusToOutcome(host, existing);
      if (existing.state === "update-available") {
        return {
          ...statusToOutcome(host, existing),
          ok: false,
          exitCode: HOST_CLI_EXIT.FAILED,
          message:
            "The update is ready but installation has not started. Run `octant host update` with the original host and options to install it.",
        };
      }
      return await pollRemoteStatus(host, port.updateClient, reqId, existing, sleep);
    }

    const snap = await port.updateClient.inspect();
    const compat = classifyHostCompatibility({
      identityVerified: true,
      authorizedForUpdate: true,
      revoked: false,
      clientWireVersion: 1,
      clientManagementApiVersion: 1,
      hostCapabilities: snap.capabilities,
      hasVerifiedSshRoute: false,
    });
    if (compat.kind !== "compatible" && compat.kind !== "work-incompatible-management-supported") {
      return {
        hostId: host.hostId,
        ...(host.label === undefined ? {} : { label: host.label }),
        ok: false,
        exitCode: HOST_CLI_EXIT.FAILED,
        message: compat.message,
      };
    }

    const { capabilities, policy, rollbackCandidate } = snap;
    let refusal: string | undefined;
    if (command.action === "restart" || command.action === "rollback") {
      if (compat.kind !== "compatible") {
        refusal = `Update this older host before requesting a ${command.action}.`;
      } else if (command.action === "restart") {
        if (
          !capabilities.canRestart ||
          !port.restart ||
          !port.restartAvailability ||
          capabilities.hostKind === "desktop"
        ) {
          refusal = "Remote restart is not supported. Restart Octant directly on this computer.";
        } else {
          const availability = await port.restartAvailability();
          if (availability.kind === "unavailable") refusal = availability.reason;
        }
      } else if (!capabilities.canRollback) {
        refusal = "Rollback is not supported on this host.";
      } else if (
        rollbackCandidate &&
        rollbackCandidate.version === command.toVersion &&
        !rollbackCandidate.compatible
      ) {
        refusal = rollbackCandidate.reason ?? "This version is incompatible with the host's store.";
      }
    } else if (command.action === "check" || command.action === "update") {
      if (!capabilities.canCheck) {
        refusal = capabilities.skipReason ?? "This host cannot check for updates.";
      } else if (capabilities.hostKind === "desktop" && (command.channel || command.version)) {
        refusal = "Desktop hosts select their own release. Omit --channel and --version.";
      } else if (command.action === "update" && !capabilities.canSelfUpdate) {
        refusal = capabilities.skipReason ?? "This host cannot update itself.";
      } else if (
        command.action === "update" &&
        (policy.mode === "pinned" || policy.pinnedVersion !== undefined) &&
        (command.version === undefined || command.version !== policy.pinnedVersion)
      ) {
        refusal = policy.pinnedVersion
          ? `This host is pinned to ${policy.pinnedVersion}. Unpin it or request --version ${policy.pinnedVersion}.`
          : "This host is pinned. Unpin it before updating.";
      }
    } else if (
      command.action === "policy" &&
      (command.mode || command.channel) &&
      !capabilities.canChangePolicy
    ) {
      refusal = "This host does not support policy changes.";
    }
    if (refusal !== undefined) {
      return {
        hostId: host.hostId,
        ...(host.label === undefined ? {} : { label: host.label }),
        ok: false,
        exitCode: HOST_CLI_EXIT.FAILED,
        message: refusal,
      };
    }
    ready = true;
    return { host, port, snap };
  } catch (error) {
    if (command.action === "update" && command.requestId !== undefined) {
      return requestFailure(host, error, decodeAggregateId(command.requestId), observed);
    }
    return mapHostError(host, error);
  } finally {
    if (!ready) port.close?.();
  }
}

async function runHostAction(
  { host, port, snap }: InspectedHost,
  command: RemoteHostCliCommand,
  sleep: (ms: number) => Promise<void>,
  progress: HostOutputWriter | undefined,
): Promise<HostOutcome> {
  let issuedId: AggregateId | undefined;
  let observed: HostUpdateStatus | undefined;
  try {
    if (command.action === "restart") {
      const res = await port.restart?.();
      return {
        hostId: host.hostId,
        ...(host.label === undefined ? {} : { label: host.label }),
        ok: res?.ok ?? false,
        exitCode: res?.ok ? HOST_CLI_EXIT.OK : HOST_CLI_EXIT.FAILED,
        message: res?.message ?? "Restart is not supported over this transport.",
      };
    }
    if (command.action === "status") {
      return {
        hostId: host.hostId,
        ...(host.label === undefined ? {} : { label: host.label }),
        ok: true,
        exitCode: HOST_CLI_EXIT.OK,
        state: snap.status.state,
        message: `v${snap.runningVersion} (${channelNameForRing(snap.policy.ring)}, owner=${snap.capabilities.owner}, mode=${snap.policy.mode}, work=${snap.workInFlightCount})`,
        data: snap,
      };
    }

    if (command.action === "history") {
      return {
        hostId: host.hostId,
        ...(host.label === undefined ? {} : { label: host.label }),
        ok: true,
        exitCode: HOST_CLI_EXIT.OK,
        message: `${snap.history.length} recent update event(s).`,
        data: snap.history,
      };
    }

    if (command.action === "policy") {
      if (command.mode === undefined && command.channel === undefined) {
        return {
          hostId: host.hostId,
          ...(host.label === undefined ? {} : { label: host.label }),
          ok: true,
          exitCode: HOST_CLI_EXIT.OK,
          message: `mode=${snap.policy.mode}, channel=${channelNameForRing(snap.policy.ring)}, cadence=${snap.policy.cadenceHours}h`,
          data: snap.policy,
        };
      }
      const patch: HostUpdatePolicyPatch = {
        ...(command.mode === undefined ? {} : { mode: command.mode }),
        ...(command.channel === undefined ? {} : { ring: ringForChannelName(command.channel) }),
      };
      const updated = await port.updateClient.setPolicy(patch);
      return {
        hostId: host.hostId,
        ...(host.label === undefined ? {} : { label: host.label }),
        ok: true,
        exitCode: HOST_CLI_EXIT.OK,
        message: `Policy saved: mode=${updated.policy.mode}, channel=${channelNameForRing(updated.policy.ring)}.`,
        data: updated.policy,
      };
    }

    const requestId = decodeAggregateId(command.requestId ?? randomUUID());
    const drain = command.stopNow
      ? ({ kind: "stop-now" } as const)
      : ({ kind: "wait", minutes: command.waitMinutes ?? 10 } as const);
    issuedId = requestId;
    if (command.action === "rollback" && command.toVersion !== undefined) {
      if (progress) writeHostProgress(progress, host.hostId, requestId, "Rolling back");
      const started = await port.updateClient.rollback({
        requestId,
        expectedCurrentVersion: snap.runningVersion,
        targetVersion: command.toVersion,
        drain,
      });
      return await pollRemoteStatus(host, port.updateClient, requestId, started, sleep);
    }

    // check or update
    if (progress) writeHostProgress(progress, host.hostId, requestId, "Checking");
    const ring =
      command.channel === undefined ? snap.policy.ring : ringForChannelName(command.channel);
    observed = await port.updateClient.update({
      action: "prepare",
      requestId,
      expectedCurrentVersion: snap.runningVersion,
      ring,
      ...(command.version === undefined ? {} : { targetVersion: command.version }),
    });
    observed = await waitForUpdatePreparation(
      observed,
      () => port.updateClient.update({ action: "status", requestId }),
      sleep,
    );
    if (command.action === "check" || observed.state !== "update-available") {
      return statusToOutcome(host, observed);
    }
    const started = await port.updateClient.update({
      action: "start",
      requestId,
      expectedCurrentVersion: snap.runningVersion,
      drain,
      ring,
      ...(command.version === undefined ? {} : { targetVersion: command.version }),
    });
    return await pollRemoteStatus(host, port.updateClient, requestId, started, sleep);
  } catch (error) {
    if (
      command.action === "restart" &&
      !(error instanceof HostUpdateClientError && error.statusCode !== undefined)
    ) {
      return {
        ...mapHostError(host, error),
        message: "Restart acceptance is unknown. Check `octant host status` before retrying.",
      };
    }
    return issuedId === undefined
      ? mapHostError(host, error)
      : requestFailure(host, error, issuedId, observed);
  }
}

function requestFailure(
  host: PairedHostDescriptor,
  error: unknown,
  requestId: AggregateId,
  observed: HostUpdateStatus | undefined,
): HostOutcome {
  const failure = mapHostError(host, error);
  const message =
    error instanceof HostUpdateClientError && error.statusCode !== undefined
      ? failure.message
      : droppedConnectionMessage(requestId);
  return {
    ...failure,
    requestId,
    message,
    ...(observed && { state: observed.state, data: { ...observed, requestId, message } }),
  };
}

async function pollRemoteStatus(
  host: PairedHostDescriptor,
  client: HostUpdateClient,
  requestId: AggregateId,
  initial: HostUpdateStatus,
  sleep: (ms: number) => Promise<void>,
): Promise<HostOutcome> {
  let current = initial;
  for (let i = 0; i < 60 && !TERMINAL_STATES.has(current.state); i += 1) {
    await sleep(500);
    try {
      current = await client.update({ action: "status", requestId });
    } catch (error) {
      return requestFailure(host, error, requestId, current);
    }
  }
  return statusToOutcome(host, current);
}

function statusToOutcome(host: PairedHostDescriptor, status: HostUpdateStatus): HostOutcome {
  const ok =
    status.state === "up-to-date" ||
    status.state === "updated" ||
    status.state === "update-available" ||
    status.state === "deferred";
  return {
    hostId: host.hostId,
    ...(host.label === undefined ? {} : { label: host.label }),
    ok,
    exitCode: ok ? HOST_CLI_EXIT.OK : HOST_CLI_EXIT.FAILED,
    ...(status.requestId === undefined ? {} : { requestId: String(status.requestId) }),
    state: status.state,
    message: status.message ?? `${status.state} (${status.fromVersion})`,
    data: status,
  };
}

function mapHostError(host: PairedHostDescriptor, error: unknown): HostOutcome {
  if (error instanceof HostUpdateClientError) {
    if (error.statusCode === 401 || error.statusCode === 403) {
      return {
        hostId: host.hostId,
        ...(host.label === undefined ? {} : { label: host.label }),
        ok: false,
        exitCode: HOST_CLI_EXIT.UNAUTHORIZED,
        message: "Unauthorized or revoked on target host.",
      };
    }
    if (
      error.statusCode === 400 ||
      error.statusCode === 404 ||
      error.statusCode === 405 ||
      error.statusCode === 501
    ) {
      return {
        hostId: host.hostId,
        ...(host.label === undefined ? {} : { label: host.label }),
        ok: false,
        exitCode: HOST_CLI_EXIT.FAILED,
        message:
          "Target host is running an older Octant version without this management command. Update it locally with `octant update`.",
      };
    }
    return {
      hostId: host.hostId,
      ...(host.label === undefined ? {} : { label: host.label }),
      ok: false,
      exitCode: HOST_CLI_EXIT.FAILED,
      message: error.message,
    };
  }
  return {
    hostId: host.hostId,
    ...(host.label === undefined ? {} : { label: host.label }),
    ok: false,
    exitCode: HOST_CLI_EXIT.FAILED,
    message: "Could not contact the paired host. Check its connection and try again.",
  };
}

export function invalidHostCommand(
  flags: Readonly<Record<string, string | boolean>>,
  stdout: HostOutputWriter,
  stderr: HostOutputWriter,
): number {
  return fail(
    flags.json === true,
    stdout,
    stderr,
    invalidRequestId(flags)
      ? "Use --request-id with the UUID shown by octant host status."
      : "Invalid host command or options. Run octant host --help for usage.",
    HOST_CLI_EXIT.USAGE,
  );
}

function fail(
  json: boolean,
  stdout: HostOutputWriter,
  stderr: HostOutputWriter,
  message: string,
  exitCode: number,
): number {
  const error = hostDiagnostic(message);
  if (json) stdout.write(`${JSON.stringify({ ok: false, exitCode, error })}\n`);
  else writeHostLine(stderr, error);
  return exitCode;
}
