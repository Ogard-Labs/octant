// Which stage stopped a failed connection to another host, read from the
// failure itself: no extra request is ever made to find out. The report a
// person copies holds stage names, outcome codes, next steps, the error's
// detail, the route kind, the address class, the app version and the time.
// It never holds an origin, address, host name, pin, fingerprint, or device,
// key or session id, in the error detail either.

import {
  classifyRemoteListenerAddress,
  UNKNOWN_HOST_PROTOCOL_MESSAGE,
  UPDATE_CLIENT_MESSAGE,
} from "@octant/domain";
import {
  chainCarriedByRelay,
  hostRouteFailuresOf,
  type FailedHostConnection,
  type HostAddressClass,
  type HostConnectionFailure,
  type HostConnectionRoute,
  type HostConnectionStage,
  type HostRouteFailure,
} from "./hostConnectionFailure";

export * from "./hostConnectionFailure";

export const HOST_CONNECTION_STAGES: ReadonlyArray<HostConnectionStage> = [
  "address",
  "reach",
  "relay",
  "certificate",
  "identity",
  "session",
];

export type HostConnectionStageOutcome = "passed" | "failed" | "not-reached" | "unknown";

export interface HostConnectionStageResult {
  readonly stage: HostConnectionStage;
  readonly outcome: HostConnectionStageOutcome;
  /** An outcome code, set on the failed stage. */
  readonly reason?: string;
}

export interface HostConnectionDiagnosis {
  readonly route: HostConnectionRoute;
  readonly stages: ReadonlyArray<HostConnectionStageResult>;
  /** One to three short, fixed sentences for the failed stage. */
  readonly nextSteps: ReadonlyArray<string>;
  /** The failing error's name, code and message, with every origin, address, name, pin, fingerprint and id replaced by its kind. */
  readonly errorDetail: string;
  /** The class of the address dialled, never the address. */
  readonly addressClass: HostAddressClass;
  /** Where every route was tried and failed: each one's kind, address class and stop. */
  readonly routes?: ReadonlyArray<HostRouteFailure>;
}

const STAGE_LABELS: Readonly<Record<HostConnectionStage, string>> = {
  address: "Finding the address",
  reach: "Reaching the computer",
  relay: "Reaching it through the relay",
  certificate: "Checking its security key",
  identity: "Confirming it is the paired computer",
  session: "Signing in",
};

export function hostConnectionStageLabel(stage: HostConnectionStage): string {
  return STAGE_LABELS[stage];
}

const UNKNOWN_STOP_LABEL = "Connecting (this window can't see which step)";

/** What "Stopped at:" names: the failed stage, or a plain word when no stage is known. */
export function hostConnectionStoppedAt(diagnosis: HostConnectionDiagnosis): string {
  const failed = diagnosis.stages.find((stage) => stage.outcome === "failed");
  return failed === undefined ? UNKNOWN_STOP_LABEL : hostConnectionStageLabel(failed.stage);
}

const SAME_NETWORK =
  "Join the same network as that computer, or turn on Tailscale on both computers.";
const COMPUTER_ON = "Check that the computer is awake and Octant is running on it.";
const TRY_AGAIN = "Try again in a moment.";

const NEXT_STEPS_BY_REASON: Readonly<Record<string, ReadonlyArray<string>>> = {
  "address:not-private-address": [
    "Reach that computer over your private network or Tailscale; Octant does not connect to other addresses.",
    SAME_NETWORK,
  ],
  "certificate:pin-mismatch": [
    "If that computer's security key was replaced on purpose, pair again from that computer.",
    "If it was not, the address may now belong to another device: check the network you are on.",
  ],
  "certificate:platform-untrusted": [
    "Pair again with the full pairing code or QR code from that computer.",
  ],
  "certificate:newer-version": ["Update Octant on this device, then try again."],
  "identity:host-changed": [
    "Another Octant computer now answers at this address. Pair again with the computer you want.",
  ],
  "identity:client-too-old": [UPDATE_CLIENT_MESSAGE],
  "identity:host-outdated": [
    "Update Octant on the other computer, then reconnect.",
    "For a standalone headless installation, run octant update on that computer.",
  ],
  "identity:incompatible": [UNKNOWN_HOST_PROTOCOL_MESSAGE],
  "session:expired": ["Pair this device again from that computer."],
  "session:revoked": [
    "This device was removed on that computer. Pair again from that computer to reconnect.",
  ],
  "session:lost-key": ["Pair this device again from that computer."],
  "session:remote-access-paused": [
    "Remote access is paused on that computer. Resume it in Settings there.",
  ],
};

const NEXT_STEPS_BY_STAGE: Readonly<Record<HostConnectionStage, ReadonlyArray<string>>> = {
  address: [SAME_NETWORK, COMPUTER_ON],
  reach: [COMPUTER_ON, SAME_NETWORK, "Check that remote access is turned on in Settings there."],
  relay: [
    "Check that Octant Connect, or that computer's public entrance, is running and this device can reach it.",
    "Or join the same network as that computer and try again.",
  ],
  certificate: [
    "Check that this address belongs to Octant on that computer.",
    "If it keeps failing, pair again from that computer.",
  ],
  identity: ["Update Octant on both computers, then try again."],
  session: [TRY_AGAIN, "If it keeps failing, pair this device again from that computer."],
};

const UNKNOWN_NEXT_STEPS: ReadonlyArray<string> = [COMPUTER_ON, SAME_NETWORK, TRY_AGAIN];

const BUSY_NEXT_STEPS: ReadonlyArray<string> = ["Wait a minute, then try again."];

/** Whether the host, or an error it caused, asked this device to wait. */
function hostAskedToWait(error: unknown): boolean {
  const seen: Array<unknown> = [];
  let current = readable(error);
  while (current !== undefined && seen.length < 8 && !seen.includes(current)) {
    if (typeof current.retryAfterMs === "number") return true;
    seen.push(current);
    current = readable(current.cause);
  }
  return false;
}

const LISTENER_UNREACHABLE_REASONS: Readonly<
  Record<"address" | "reach" | "relay" | "certificate", string>
> = {
  address: "name-unresolved",
  reach: "no-answer",
  relay: "relay-unavailable",
  certificate: "handshake-failed",
};

interface ReadableError {
  readonly name?: unknown;
  readonly message?: unknown;
  readonly code?: unknown;
  readonly cause?: unknown;
  readonly stage?: unknown;
  readonly reason?: unknown;
  readonly reasonCode?: unknown;
  readonly category?: unknown;
  readonly retryAfterMs?: unknown;
  readonly failure?: unknown;
}

function readable(value: unknown): ReadableError | undefined {
  return typeof value === "object" && value !== null ? (value as ReadableError) : undefined;
}

/**
 * A reason is printed as is in the report, so one that came from another
 * process or the host is kept only when it is a plain code.
 */
function plainCode(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-z][a-z-]{0,63}$/.test(value) ? value : undefined;
}

function isStage(value: unknown): value is HostConnectionStage {
  return (
    typeof value === "string" && (HOST_CONNECTION_STAGES as ReadonlyArray<string>).includes(value)
  );
}

/**
 * The stage and code one error carries, without looking at its cause:
 * a listener refusal or unreachable listener, a remote connection error, or a
 * transport failure reported from another process.
 */
function ownFailure(error: ReadableError): HostConnectionFailure | undefined {
  const failure = readable(error.failure);
  if (failure !== undefined && isStage(failure.stage)) {
    return { stage: failure.stage, reason: plainCode(failure.reason) ?? "unrecognized" };
  }
  if (error.name === "ListenerTrustRefused" && typeof error.reason === "string") {
    return {
      stage: error.reason === "not-private-address" ? "address" : "certificate",
      reason: plainCode(error.reason) ?? "unrecognized",
    };
  }
  if (error.name === "ListenerUnreachable") {
    if (
      error.stage === "address" ||
      error.stage === "reach" ||
      error.stage === "relay" ||
      error.stage === "certificate"
    ) {
      return { stage: error.stage, reason: LISTENER_UNREACHABLE_REASONS[error.stage] };
    }
    return undefined;
  }
  if (error.name === "RemoteConnectionError" && typeof error.category === "string") {
    const reason = plainCode(error.reasonCode) ?? plainCode(error.category) ?? "unrecognized";
    if (isStage(error.stage)) return { stage: error.stage, reason };
    if (error.category === "host-changed" || error.category === "incompatible") {
      return { stage: "identity", reason };
    }
    // A host that asked this device to wait answered before judging any step,
    // so a busy host names none.
    if (error.category === "unauthorized" && typeof error.retryAfterMs !== "number") {
      return { stage: "session", reason };
    }
  }
  return undefined;
}

function causeChain(error: unknown): ReadonlyArray<ReadableError> {
  const chain: Array<ReadableError> = [];
  let current = readable(error);
  while (current !== undefined && chain.length < 8 && !chain.includes(current)) {
    chain.push(current);
    current = readable(current.cause);
  }
  return chain;
}

/**
 * The failure that stopped a connection and the errors whose detail the
 * report keeps. A transport failure inside a cause wins over the connection
 * error that wrapped it, because it names the earlier stage. When no error
 * names a stage, the whole cause chain is kept: the wrapper's message is
 * generic, and the reset or refusal underneath is what says what happened.
 */
function findFailure(error: unknown): {
  readonly failure: HostConnectionFailure | undefined;
  readonly carriers: ReadonlyArray<unknown>;
} {
  const chain = causeChain(error);
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const each = chain[index];
    if (each === undefined) continue;
    const failure = ownFailure(each);
    if (failure !== undefined) return { failure, carriers: [each] };
  }
  return { failure: undefined, carriers: chain.length === 0 ? [error] : chain.slice(0, 4) };
}

/** The stage and code a failed attempt stopped at, for passing across a process boundary. */
export function hostConnectionFailureOf(error: unknown): HostConnectionFailure | undefined {
  return findFailure(error).failure;
}

function stagesFor(route: HostConnectionRoute): ReadonlyArray<HostConnectionStage> {
  return route === "relay"
    ? ["relay", "certificate", "identity", "session"]
    : ["address", "reach", "certificate", "identity", "session"];
}

const TRANSPORT_STAGES: ReadonlySet<HostConnectionStage> = new Set([
  "address",
  "reach",
  "relay",
  "certificate",
]);

/** The class of an origin's address, for a report that never names the address. */
export function addressClassOfOrigin(origin: string | undefined): HostAddressClass {
  if (origin === undefined) return "unknown";
  let hostname: string;
  try {
    hostname = new URL(origin).hostname.replace(/^\[(.*)\]$/, "$1");
  } catch {
    return "unknown";
  }
  const kind = classifyRemoteListenerAddress(hostname);
  if (kind === "lan-private" || kind === "tailscale") return kind;
  const isLiteral = /^[\d.]+$/.test(hostname) || hostname.includes(":");
  return isLiteral ? "other" : "name";
}

/**
 * Replaces every origin, address, host name, pin, fingerprint and id in a
 * piece of error text by its kind, so the text can go in a report a person
 * copies anywhere.
 */
export function redactConnectionDetail(
  text: string,
  known: { readonly origin?: string } = {},
): string {
  let redacted = text;
  if (known.origin !== undefined && known.origin !== "") {
    redacted = redacted.split(known.origin).join("[origin]");
    try {
      const hostname = new URL(known.origin).hostname.replace(/^\[(.*)\]$/, "$1");
      const literal = /^[\d.]+$/.test(hostname) || hostname.includes(":");
      if (hostname !== "") {
        redacted = redacted.split(hostname).join(literal ? "[address]" : "[host name]");
      }
    } catch {
      // An origin that does not parse leaves only the generic patterns below.
    }
  }
  return (
    redacted
      // The name a lookup failed for, which may be one word with no dot
      // (`getaddrinfo ENOTFOUND studio`).
      .replace(
        /\b(ENOTFOUND|EAI_AGAIN|EAI_NONAME|EAI_FAIL|EAI_NODATA)(\s+)[^\s"'<>)]+/g,
        "$1$2[host name]",
      )
      // Any URL or origin.
      .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)]+/gi, "[origin]")
      // A listener pin (`sha256-…`) or a hash-named fingerprint.
      .replace(/\bsha(?:256|384|512)[-:/][A-Za-z0-9+/=_-]{8,}/gi, "[pin]")
      // Colon-separated hex, as certificate fingerprints print.
      .replace(/\b(?:[0-9a-f]{2}:){7,}[0-9a-f]{2}\b/gi, "[fingerprint]")
      // UUIDs, as device, key and session ids are.
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[id]")
      // IPv6 addresses, bracketed or not, with an optional zone or an
      // embedded IPv4 tail (`::ffff:192.0.2.1`). One counts only with `::` or
      // at least three colons, so a time such as `12:30:45` is left alone.
      .replace(
        /(?<![0-9a-z:])\[?(?:[0-9a-f]{0,4}:){2,7}(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f]{0,4})(?:%[\w.]+)?\]?/gi,
        (match) =>
          /[0-9a-f]/i.test(match) && (match.includes("::") || match.split(":").length > 3)
            ? "[address]"
            : match,
      )
      // IPv4 addresses, with an optional port.
      .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?\b/g, "[address]")
      // Host names: dotted labels ending in a label that starts with a letter.
      .replace(
        /\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?\b/gi,
        "[host name]",
      )
      // Long opaque tokens (hex digests, base64url keys and ids).
      .replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{20,}\b/g, "[id]")
  );
}

function errorDetailOf(error: unknown, origin: string | undefined): string {
  const each = readable(error);
  if (each === undefined) return redactConnectionDetail(String(error), { origin: origin ?? "" });
  const name = typeof each.name === "string" && each.name !== "" ? each.name : "Error";
  const code =
    typeof each.code === "string"
      ? each.code
      : typeof each.reasonCode === "string"
        ? each.reasonCode
        : typeof each.reason === "string"
          ? each.reason
          : typeof each.category === "string"
            ? each.category
            : undefined;
  const message = typeof each.message === "string" ? each.message : "";
  const detail = `${name}${code === undefined ? "" : ` (${code})`}${message === "" ? "" : `: ${message}`}`;
  return redactConnectionDetail(detail, origin === undefined ? {} : { origin });
}

/**
 * Reads which stage stopped a failed connection from the failure alone.
 * Stages before the failed one passed and those after it were not reached. A
 * failure that names no stage (a browser's `fetch` hides why it failed) marks
 * every stage unknown.
 */
export function diagnoseConnectionFailure(
  error: unknown,
  route: HostConnectionRoute = "direct",
  context: { readonly origin?: string } = {},
): HostConnectionDiagnosis {
  const { failure, carriers } = findFailure(error);
  const routes = hostRouteFailuresOf(error);
  const effectiveRoute: HostConnectionRoute =
    failure?.stage === "relay" || chainCarriedByRelay(error) ? "relay" : route;
  const order = stagesFor(effectiveRoute);
  const failedIndex = failure === undefined ? -1 : order.indexOf(failure.stage);
  const stages: Array<HostConnectionStageResult> = order.map((stage, index) => {
    if (failure === undefined || failedIndex < 0) return { stage, outcome: "unknown" };
    if (index < failedIndex) return { stage, outcome: "passed" };
    if (index === failedIndex) return { stage, outcome: "failed", reason: failure.reason };
    return { stage, outcome: "not-reached" };
  });
  const nextSteps =
    failure === undefined || failedIndex < 0
      ? hostAskedToWait(error)
        ? BUSY_NEXT_STEPS
        : UNKNOWN_NEXT_STEPS
      : (NEXT_STEPS_BY_REASON[`${failure.stage}:${failure.reason}`] ??
        NEXT_STEPS_BY_STAGE[failure.stage]);
  return {
    route: effectiveRoute,
    stages,
    nextSteps: nextSteps.slice(0, 3),
    errorDetail: carriers
      .map((each) => errorDetailOf(each, context.origin))
      .filter((each, index, all) => all.indexOf(each) === index)
      .join("; caused by "),
    addressClass: addressClassOfOrigin(context.origin),
    ...(routes === undefined ? {} : { routes }),
  };
}

/** The diagnosis of a failed connection a session kept, on the direct route unless the relay carried it. */
export function diagnoseFailedConnection(failed: FailedHostConnection): HostConnectionDiagnosis {
  return diagnoseConnectionFailure(
    failed.error,
    "direct",
    failed.origin === undefined ? {} : { origin: failed.origin },
  );
}

/** Whether a stage belongs to the transport, below the host's own protocol. */
export function isTransportStage(stage: HostConnectionStage): boolean {
  return TRANSPORT_STAGES.has(stage);
}

const OUTCOME_WORDS: Readonly<Record<HostConnectionStageOutcome, string>> = {
  passed: "passed",
  failed: "failed",
  "not-reached": "not reached",
  unknown: "unknown",
};

/** The text **Copy connection report** copies. Nothing in it names the host or this device. */
export function formatHostConnectionReport(
  diagnosis: HostConnectionDiagnosis,
  context: { readonly appVersion: string; readonly at: Date },
): string {
  const lines = [
    "Octant connection report",
    `Time: ${context.at.toISOString()}`,
    `App version: ${context.appVersion}`,
    `Route: ${diagnosis.route}`,
    `Address class: ${diagnosis.addressClass}`,
    `Stopped at: ${hostConnectionStoppedAt(diagnosis)}`,
    "Stages:",
    ...diagnosis.stages.map(
      (each) =>
        `  ${each.stage}: ${OUTCOME_WORDS[each.outcome]}${each.reason === undefined ? "" : ` (${each.reason})`}`,
    ),
    "Next steps:",
    ...diagnosis.nextSteps.map((step) => `  - ${step}`),
    `Error detail: ${redactConnectionDetail(diagnosis.errorDetail)}`,
    ...(diagnosis.routes === undefined
      ? []
      : [
          "Routes tried:",
          ...diagnosis.routes.map(
            (each) =>
              `  ${each.route} (${each.addressClass}): ${
                each.failure === undefined
                  ? "stopped at an unknown stage"
                  : `${each.failure.stage} (${each.failure.reason})`
              }`,
          ),
        ]),
  ];
  return lines.join("\n");
}
