import { stripVTControlCharacters } from "node:util";
import type {
  HostUpdateHistoryEntry,
  HostUpdateManagementSnapshot,
  HostUpdatePolicy,
  HostUpdateStatus,
} from "@octant/contracts/host-update";
import { channelNameForRing } from "@octant/domain";
import { redactHostRuntimeText } from "@octant/host-runtime";
import type { PairedHostDescriptor, RemoteHostCliCommand } from "./remoteHostCommand";

export interface HostOutputWriter {
  readonly columns?: number;
  write(chunk: string): unknown;
}

export interface HostOutcome {
  readonly hostId: string;
  readonly label?: string;
  readonly ok: boolean;
  readonly exitCode: number;
  readonly requestId?: string;
  readonly state?: HostUpdateStatus["state"];
  readonly message: string;
  readonly data?:
    | HostUpdateManagementSnapshot
    | readonly HostUpdateHistoryEntry[]
    | HostUpdateStatus
    | HostUpdatePolicy;
}

export function droppedConnectionMessage(requestId: string): string {
  return `Connection dropped while updating; resume with --request-id ${requestId}.`;
}

// A host may echo its pairing details in an otherwise valid diagnostic.
// Redact before wrapping so a line break cannot split a sensitive value.
export function hostDiagnostic(text: string, host?: PairedHostDescriptor): string {
  let clean = stripVTControlCharacters(text).replace(/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu, " ");
  for (const value of [host?.pin, host?.fingerprint, host?.origin]) {
    if (value) clean = clean.replaceAll(value, "[REDACTED]");
  }
  return redactHostRuntimeText(clean).replace(
    /\b(pairing[-_ ]?code|fingerprint|pin|capability)\s*[:=]\s*\S+/gi,
    "$1=[REDACTED]",
  );
}

export function redactHostOutcome(host: PairedHostDescriptor, outcome: HostOutcome): HostOutcome {
  const clean = (text: string) => hostDiagnostic(text, host);
  const cleanStatus = (status: HostUpdateStatus) =>
    status.message ? { ...status, message: clean(status.message) } : status;
  let { data } = outcome;
  if (data && "runningVersion" in data) {
    const { capabilities, rollbackCandidate } = data;
    data = {
      ...data,
      status: cleanStatus(data.status),
      ...(capabilities.skipReason
        ? { capabilities: { ...capabilities, skipReason: clean(capabilities.skipReason) } }
        : {}),
      ...(rollbackCandidate?.reason
        ? { rollbackCandidate: { ...rollbackCandidate, reason: clean(rollbackCandidate.reason) } }
        : {}),
    };
  } else if (data && "state" in data) {
    data = cleanStatus(data);
  }
  return {
    ...outcome,
    ...(outcome.label === undefined ? {} : { label: clean(outcome.label) }),
    message: clean(outcome.message),
    ...(data === undefined ? {} : { data }),
  };
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// Nightly runs under Node. Budget two cells for non-ASCII graphemes there.
function columns(text: string): number {
  return typeof Bun === "undefined" ? text.replace(/[^ -~]/gu, "xx").length : Bun.stringWidth(text);
}

export function writeHostLine(output: HostOutputWriter, text: string, indent = 0): void {
  const requested = output.columns ?? Number(process.env.COLUMNS);
  const width =
    (Number.isSafeInteger(requested) && requested > indent + 1 ? requested : 80) - indent;
  const prefix = " ".repeat(indent);
  const write = (line: string) => output.write(`${prefix}${line.trimEnd()}\n`);
  let line = "";
  for (const word of hostDiagnostic(text).split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (columns(next) <= width) {
      line = next;
      continue;
    }
    if (line) write(line);
    if (columns(word) <= width) {
      line = word;
      continue;
    }
    line = "";
    for (const { segment } of graphemes.segment(word)) {
      if (line && columns(line + segment) > width) {
        write(line);
        line = "";
      }
      line += segment;
    }
  }
  if (line) write(line);
}

// The observer can be interrupted before it prints a result. Keep the
// flag and the ID together even when the host has a long identifier.
export function writeHostProgress(
  output: HostOutputWriter,
  hostId: string,
  requestId: string,
  action: string,
): void {
  writeHostLine(output, `${action} ${hostId}`);
  writeHostLine(output, `--request-id ${requestId}`, 2);
}

export function writeHostReview(
  output: HostOutputWriter,
  host: PairedHostDescriptor,
  snapshot: HostUpdateManagementSnapshot,
  command: RemoteHostCliCommand,
): void {
  const { policy, runningVersion, availableVersion, workInFlightCount, pendingApprovalCount } =
    snapshot;
  const channel = channelNameForRing(policy.ring);
  const name = host.label ? `${host.label} (${host.hostId})` : host.hostId;
  writeHostLine(output, hostDiagnostic(`Eligible for ${command.action}: ${name}`, host));
  const detail = (line: string) => writeHostLine(output, hostDiagnostic(line, host), 2);
  detail(`Running: ${runningVersion}  Available at last check: ${availableVersion ?? "unknown"}`);
  detail(`Owner: ${snapshot.capabilities.owner}  Channel: ${channel}  Policy: ${policy.mode}`);
  detail(`Active work: ${workInFlightCount}  Pending approvals: ${pendingApprovalCount}`);
  if (command.action === "policy") {
    detail(`New policy: ${command.mode ?? policy.mode}  Channel: ${command.channel ?? channel}`);
    detail("Saving the policy does not restart the host.");
  } else if (command.action === "restart") {
    detail("Restart the service. Active work and connections may be interrupted.");
  } else {
    detail(
      command.action === "rollback"
        ? `Roll back to ${command.toVersion}.`
        : `Update to ${command.version ?? "an eligible signed release"} on ${command.channel ?? channel}.`,
    );
    if (
      command.action === "update" &&
      !command.version &&
      snapshot.capabilities.hostKind === "headless"
    ) {
      detail("The host may use a verified cached build.");
    }
    detail(
      command.stopNow
        ? "Stop active work now and restart to install."
        : `Wait up to ${command.waitMinutes ?? 10} minutes for active work, then restart to install.`,
    );
  }
}

export function writeHostOutcome(output: HostOutputWriter, outcome: HostOutcome): void {
  const { hostId, label, data, message } = outcome;
  const name = label === undefined ? hostId : `${label} (${hostId})`;
  writeHostLine(output, `${outcome.ok ? "OK" : "FAIL"}  ${name}`);
  const detail = (line: string) => writeHostLine(output, line, 2);
  if (data === undefined || "mode" in data) {
    if (outcome.requestId && message === droppedConnectionMessage(outcome.requestId)) {
      detail("Connection dropped. Check with octant host update, --id and");
      detail(`--request-id ${outcome.requestId}`);
    } else {
      detail(message);
      if (outcome.requestId) detail(`--request-id ${outcome.requestId}`);
    }
    return;
  }
  if ("runningVersion" in data) {
    const { capabilities, policy } = data;
    detail(`Running: ${data.runningVersion}`);
    if (data.availableVersion) detail(`Available: ${data.availableVersion}`);
    detail(
      `Owner: ${capabilities.owner}  Channel: ${channelNameForRing(policy.ring)}  Policy: ${policy.mode}`,
    );
    detail(
      `Active work: ${data.workInFlightCount}  Pending approvals: ${data.pendingApprovalCount}`,
    );
    if (!capabilities.canSelfUpdate) detail(capabilities.skipReason ?? "Self-update unavailable.");
  } else if (!("state" in data)) {
    if (data.length === 0) detail("No recent update events.");
    for (const event of data) {
      detail(`${event.recordedAt}  ${event.step}: ${event.outcome}`);
      detail(`${event.fromVersion} -> ${event.toVersion} (${channelNameForRing(event.ring)})`);
      if (event.failureReason) detail(`Reason: ${event.failureReason}`);
      detail(`Request ID: ${event.requestId}`);
    }
    return;
  }
  const status = "runningVersion" in data ? data.status : data;
  const { state, step, fromVersion, toVersion, requestId } = status;
  detail(`Update: ${state}${step ? ` (${step})` : ""}`);
  if (toVersion && (!("runningVersion" in data) || data.availableVersion !== toVersion)) {
    detail(`${fromVersion} -> ${toVersion}`);
  }
  if (status.failureReason) detail(`Reason: ${status.failureReason}`);
  if ("runningVersion" in data) {
    if (status.message) detail(status.message);
  } else if (requestId && message === droppedConnectionMessage(requestId)) {
    // JSON keeps the single-line recovery hint. The terminal prints it
    // below with the same flag and ID together on their own line.
    detail("Connection dropped while updating.");
  } else if (status.message || (!outcome.ok && state === "update-available")) {
    detail(message);
  } else if (!toVersion) {
    detail(`Version: ${fromVersion}`);
  }
  if (requestId === undefined) return;
  if (
    message === droppedConnectionMessage(requestId) ||
    (!outcome.ok && state === "update-available") ||
    state === "preparing" ||
    state === "running" ||
    state === "waiting-for-work" ||
    state === "installing"
  ) {
    detail("To resume, run octant host update with this host's --id and");
    detail(`--request-id ${requestId}`);
  } else {
    detail(`Request ID: ${requestId}`);
  }
}
