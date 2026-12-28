import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  AppleBuildEvidence,
  AppleBuildRequest,
  AppleRuntimeSnapshot,
  AppleSimulatorRecord,
  AppleSimulatorRequest,
  AppleToolchainDiscovery,
  ToolActionAuthority,
} from "@octant/contracts";
import type { CodeCheckoutId, ThreadId, ProviderExecutionPolicy } from "@octant/contracts";
import { sameToolActionAuthority } from "@octant/contracts";
import { decidesCodeEffectsByApproval } from "./checkoutThreadPolicy";

export type AppleToolchainPolicyDecision =
  | { readonly kind: "allowed" }
  | { readonly kind: "denied"; readonly reason: string };

export interface AppleExecutionScope {
  readonly authority: ToolActionAuthority;
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly approvalValid: boolean;
  /**
   * The host holds this thread's Simulator open to input. Input is
   * then allowed without a one-shot approval on the request; Allow input is
   * what opened the grant. The pane sends none for clicks, because it only
   * ever learns of the grant, and cannot make one.
   */
  readonly inputGranted?: boolean;
  /**
   * The thread runs outside Strict, where booting, shutting down, recording
   * and rotating a Simulator need no one-use approval at any level but Plan.
   */
  readonly outsideStrict?: boolean;
  /**
   * The host settled this effect without a card: a person did it in their own
   * pane, the thread is on Auto, or a person allowed device actions on this
   * thread for the session. Never set in Strict, and never in Plan's favour.
   */
  readonly settled?: boolean;
}

const LIFECYCLE_KINDS: ReadonlySet<string> = new Set([
  "boot",
  "shutdown",
  "start-recording",
  "rotate",
  "fold",
  "set-appearance",
]);

/**
 * Whether a device effect only starts, stops, records, turns, folds or restyles
 * a Simulator or emulator. Outside Strict these show no card at any level but Plan:
 * they change no file and run none of the project's code, and Octant's own
 * tools show no card outside Strict. What builds, installs, runs or types
 * into the device still follows the thread's level, as a shell command does
 * (maintainer decision, 2026-12-08).
 */
export function isDeviceLifecycleKind(kind: string): boolean {
  return LIFECYCLE_KINDS.has(kind);
}

// Repair input rides the same grant as a tap: it is input to the device a
// person already allowed, whoever sends it.
const SIMULATOR_INPUT_KINDS = new Set([
  "tap",
  "long-press",
  "swipe",
  "pinch",
  "type-text",
  "key-press",
  "repair-input",
]);

/**
 * Device effects that destroy something no later action brings back: an app's
 * data goes with it. Auto still asks before one of these.
 */
export function isDestructiveDeviceKind(kind: string): boolean {
  return kind === "uninstall";
}

/**
 * Whether the host settles a device effect without a card.
 *
 * Octant adds no question of its own outside Strict: a person's click in their
 * own pane is the decision itself, Auto runs what a person would otherwise
 * approve one by one, and a session answer already covers the thread. No
 * reviewer reads an effect that Auto runs, so Auto stops at the ones that
 * destroy data. Plan is not decided here; the policy refuses it first.
 */
export function deviceEffectIsSettled(input: {
  readonly kind: string;
  readonly strict: boolean;
  readonly origin: "person" | "agent";
  readonly autoApprove: boolean;
  readonly allowedForSession: boolean;
}): boolean {
  if (input.strict) return false;
  if (input.origin === "person" || input.allowedForSession) return true;
  return input.autoApprove && !isDestructiveDeviceKind(input.kind);
}

/** How long a long press is held when nobody says: past every iOS hold gesture's own wait. */
export const DEFAULT_LONG_PRESS_MS = 800;

/** How long a pinch takes when nobody says. */
export const DEFAULT_PINCH_MS = 400;

/**
 * How long one approved Allow input keeps a Simulator open to further input
 * on its thread. Confirming every tap made the live device unusable, so an
 * approval covers the Simulator for this long after each delivered input
 * instead of covering one action.
 */
export const APPLE_INPUT_GRANT_MS = 15 * 60_000;

/** Whether the host's snapshot says this Simulator is open to input right now. */
export function appleInputGrantIsLive(
  snapshot: Pick<AppleRuntimeSnapshot, "inputGrants"> | undefined,
  simulatorId: string,
  nowMs: number,
): boolean {
  return (snapshot?.inputGrants ?? []).some(
    (grant) => String(grant.simulatorId) === simulatorId && Date.parse(grant.expiresAt) > nowMs,
  );
}

export function isAppleSimulatorInputKind(
  kind: AppleSimulatorRequest["kind"] | AppleBuildEvidence["kind"],
): boolean {
  return SIMULATOR_INPUT_KINDS.has(kind);
}

/** Whether this action is the confirmation that opens a destination to input. */
export function isAppleSimulatorOpenInputKind(
  kind: AppleSimulatorRequest["kind"] | AppleBuildEvidence["kind"],
): boolean {
  return kind === "open-input";
}

/** Whether a succeeded, approved action should open or renew the input grant. */
export function appleActionOpensInputGrant(
  kind: AppleSimulatorRequest["kind"] | AppleBuildEvidence["kind"],
): boolean {
  return isAppleSimulatorInputKind(kind) || isAppleSimulatorOpenInputKind(kind);
}

export function evaluateAppleBuildRequest(
  request: AppleBuildRequest,
  toolchain: AppleToolchainDiscovery,
  scope: AppleExecutionScope,
  simulators: ReadonlyArray<AppleSimulatorRecord> = [],
): AppleToolchainPolicyDecision {
  const scoped = evaluateScope(request, scope, true, scope.settled === true);
  if (scoped.kind === "denied") return scoped;
  if (!toolchain.available) {
    return { kind: "denied", reason: "toolchain-unavailable" };
  }
  if (
    request.platform !== "macos" &&
    (request.kind === "run" || request.kind === "test" || request.simulatorId !== undefined)
  ) {
    const simulator = simulators.find((candidate) => candidate.simulatorId === request.simulatorId);
    if (simulator === undefined || simulator.platform !== request.platform) {
      return { kind: "denied", reason: "invalid-destination" };
    }
    if (simulator.state === "unavailable") {
      return { kind: "denied", reason: "destination-unavailable" };
    }
  }
  if (request.kind === "archive" && request.platform !== "macos" && request.platform !== "ios") {
    return { kind: "denied", reason: "Archive is only supported for macOS and iOS platforms." };
  }
  return { kind: "allowed" };
}

/** Whether a device effect was asked for by someone in the thread, not by the host itself. */
export function isPersonOrAgent(actor: AppleSimulatorRequest["requestedBy"]): boolean {
  return actor?.kind === "local-user" || actor?.kind === "remote-device" || actor?.kind === "agent";
}

const APP_MANAGEMENT_KINDS: ReadonlySet<string> = new Set([
  "install",
  "uninstall",
  "launch",
  "push",
  "set-permission",
  "set-appearance",
  "set-location",
]);

/** Whether an action manages an app on a Simulator, or the Simulator's own settings. */
export function isAppleAppManagementKind(
  kind: AppleSimulatorRequest["kind"] | AppleBuildEvidence["kind"],
): boolean {
  return APP_MANAGEMENT_KINDS.has(kind);
}

/** Effects outside the device's own input, which someone in the thread must have asked for. */
const PETITIONED_KINDS: ReadonlySet<string> = new Set([
  "open-url",
  "rotate",
  "fold",
  "start-recording",
  "stop-recording",
  ...APP_MANAGEMENT_KINDS,
]);

export function isAppleScreenRecordingKind(kind: AppleSimulatorRequest["kind"]): boolean {
  return kind === "start-recording" || kind === "stop-recording";
}

export function evaluateAppleSimulatorRequest(
  request: AppleSimulatorRequest,
  scope: AppleExecutionScope,
  simulators: ReadonlyArray<AppleSimulatorRecord>,
): AppleToolchainPolicyDecision {
  // Reading a running Simulator's screen hierarchy, logs, or picture changes
  // nothing, so all three stay available under a read-only posture. Booting,
  // shutting down, terminating an app, and injecting tap/text/keys do change
  // it, and go through approval like any other Code effect.
  // Stopping a recording ends what a person already approved starting, so it
  // never asks again; starting one writes the screen to disk and does.
  const readOnly =
    request.kind === "describe-ui" ||
    request.kind === "logs" ||
    request.kind === "screenshot" ||
    request.kind === "list-apps" ||
    request.kind === "stop-recording";
  const scoped = evaluateScope(
    request,
    scope,
    !readOnly,
    (isAppleSimulatorInputKind(request.kind) && scope.inputGranted === true) ||
      (isDeviceLifecycleKind(request.kind) && scope.outsideStrict === true) ||
      scope.settled === true,
  );
  if (scoped.kind === "denied") return scoped;
  if (
    (isAppleSimulatorInputKind(request.kind) ||
      isAppleSimulatorOpenInputKind(request.kind) ||
      PETITIONED_KINDS.has(request.kind)) &&
    request.requestedBy === undefined
  ) {
    return { kind: "denied", reason: "actor-required" };
  }
  // These act outside the device's own input: Open URL, Rotate, Fold, screen
  // recording, and managing an app or the Simulator's settings.
  // A person or the thread's agent may ask for any of them, under the posture
  // and approval checked above; the host never starts one on its own, because
  // nobody in the thread asked for it. Repair input is not among them: it is
  // input, so the Allow input grant or an approval decides it, as for a tap.
  if (PETITIONED_KINDS.has(request.kind) && !isPersonOrAgent(request.requestedBy)) {
    return { kind: "denied", reason: "person-or-agent-required" };
  }
  if (request.kind === "open-url" && request.url === undefined) {
    return { kind: "denied", reason: "url-required" };
  }
  const simulator = simulators.find((candidate) => candidate.simulatorId === request.simulatorId);
  if (simulator === undefined) return { kind: "denied", reason: "invalid-destination" };
  if (simulator.state === "unavailable") {
    return { kind: "denied", reason: "destination-unavailable" };
  }
  if (request.kind === "boot" && simulator.state !== "shutdown") {
    return { kind: "denied", reason: "destination-not-shutdown" };
  }
  if (
    (request.kind === "shutdown" ||
      request.kind === "terminate" ||
      request.kind === "describe-ui" ||
      request.kind === "logs" ||
      request.kind === "screenshot" ||
      request.kind === "open-url" ||
      request.kind === "start-recording" ||
      request.kind === "rotate" ||
      request.kind === "fold" ||
      request.kind === "list-apps" ||
      isAppleAppManagementKind(request.kind) ||
      isAppleSimulatorInputKind(request.kind) ||
      isAppleSimulatorOpenInputKind(request.kind)) &&
    simulator.state !== "booted"
  ) {
    return { kind: "denied", reason: "destination-not-booted" };
  }
  return { kind: "allowed" };
}

function evaluateScope(
  request: Pick<
    AppleBuildRequest | AppleSimulatorRequest,
    "approval" | "authority" | "checkoutId" | "threadId"
  >,
  scope: AppleExecutionScope,
  sideEffect: boolean,
  coveredByGrant = false,
): AppleToolchainPolicyDecision {
  const identity = evaluateIdentity(request, scope);
  if (identity.kind === "denied") return identity;
  if (sideEffect && scope.executionPolicy === "plan") {
    return { kind: "denied", reason: "read-only-policy" };
  }
  if (
    sideEffect &&
    decidesCodeEffectsByApproval(scope.executionPolicy) &&
    !(coveredByGrant && scope.approvalValid) &&
    (request.approval.kind !== "approved" || !scope.approvalValid)
  ) {
    return { kind: "denied", reason: "approval-required" };
  }
  if (request.approval.kind === "denied") return { kind: "denied", reason: "approval-denied" };
  return { kind: "allowed" };
}

function evaluateIdentity(
  request: Pick<AppleBuildRequest | AppleSimulatorRequest, "authority" | "checkoutId" | "threadId">,
  scope: Pick<AppleExecutionScope, "authority" | "checkoutId" | "threadId">,
): AppleToolchainPolicyDecision {
  if (request.authority.extension.kind !== "core") {
    return { kind: "denied", reason: "core-capability-required" };
  }
  if (request.authority.mode !== THREAD_ROUTE.checkout)
    return { kind: "denied", reason: "code-mode-required" };
  if (!sameToolActionAuthority(request.authority, scope.authority)) {
    return { kind: "denied", reason: "authority-mismatch" };
  }
  if (request.threadId !== scope.threadId) return { kind: "denied", reason: "thread-mismatch" };
  if (request.checkoutId !== scope.checkoutId) {
    return { kind: "denied", reason: "checkout-mismatch" };
  }
  return { kind: "allowed" };
}

export function isCoreAppleCapability(): boolean {
  return true;
}

/**
 * Typed text must never land in durable diagnostics. Length and kind stay so
 * evidence still shows that an input ran; the characters do not.
 */
export function redactedAppleInputDiagnostic(
  request: Pick<
    AppleSimulatorRequest,
    "kind" | "text" | "key" | "target" | "point" | "toPoint" | "scale" | "durationMs"
  >,
): { readonly severity: "note"; readonly message: string } {
  if (request.kind === "pinch" && request.point !== undefined) {
    return {
      severity: "note",
      message: `pinch completed (x=${request.point.x}, y=${request.point.y}, scale=${request.scale ?? 1})`,
    };
  }
  if (request.kind === "long-press") {
    const target = request.target === undefined ? "" : `target=${request.target}, `;
    const at = request.point === undefined ? "" : `x=${request.point.x}, y=${request.point.y}, `;
    const held = request.durationMs ?? DEFAULT_LONG_PRESS_MS;
    return { severity: "note", message: `long-press completed (${target}${at}held=${held} ms)` };
  }
  if (request.kind === "swipe" && request.point !== undefined && request.toPoint !== undefined) {
    return {
      severity: "note",
      message: `swipe completed (x=${request.point.x}, y=${request.point.y} to x=${request.toPoint.x}, y=${request.toPoint.y})`,
    };
  }
  if (request.kind === "type-text") {
    const length = request.text?.length ?? 0;
    return { severity: "note", message: `type-text completed (length=${length}; redacted)` };
  }
  if (request.kind === "key-press") {
    return {
      severity: "note",
      message: `key-press completed (key=${request.key ?? "unknown"})`,
    };
  }
  if (request.target !== undefined && request.point !== undefined) {
    return {
      severity: "note",
      message: `tap completed (target=${request.target}, x=${request.point.x}, y=${request.point.y})`,
    };
  }
  if (request.target !== undefined) {
    return {
      severity: "note",
      message: `tap completed (target=${request.target})`,
    };
  }
  if (request.point !== undefined) {
    return {
      severity: "note",
      message: `tap completed (x=${request.point.x}, y=${request.point.y})`,
    };
  }
  return { severity: "note", message: `${request.kind} completed` };
}

/**
 * Evidence for the actions that manage an app or a Simulator's settings. A push
 * payload and a place on the map can be personal, so neither is recorded.
 */
export function redactedAppleManagementDiagnostic(
  request: Pick<
    AppleSimulatorRequest,
    | "kind"
    | "appearance"
    | "appPath"
    | "bundleIdentifier"
    | "degrees"
    | "location"
    | "payload"
    | "permission"
    | "permissionChange"
    | "textSize"
  >,
): { readonly severity: "note"; readonly message: string } {
  return { severity: "note", message: `${request.kind} completed (${managementDetail(request)})` };
}

function managementDetail(
  request: Parameters<typeof redactedAppleManagementDiagnostic>[0],
): string {
  const app = request.bundleIdentifier ?? "unknown app";
  switch (request.kind) {
    case "install":
      return request.appPath ?? "unknown bundle";
    case "push":
      return `${app}; payload not recorded`;
    case "set-permission":
      return `${request.permissionChange ?? "changed"} ${request.permission ?? "permission"} for ${app}`;
    case "set-appearance":
      return [
        request.appearance === undefined ? undefined : `appearance=${request.appearance}`,
        request.textSize === undefined ? undefined : `text size=${request.textSize}`,
      ]
        .filter((part) => part !== undefined)
        .join(", ");
    case "set-location":
      return request.location === "none" ? "override cleared" : "place not recorded";
    case "fold":
      return `${request.degrees ?? 0} degrees`;
    default:
      return app;
  }
}

/**
 * How much of a device log an agent's `logs` read hands back. A log is read
 * from its newest end, so a read that runs out of room keeps the latest lines;
 * with crashes asked for, the log keeps half the room and the crashes the rest.
 * A line longer than the cut is shortened rather than dropped, so a stack frame
 * or an exception message still shows how it starts.
 */
export interface DeviceLogBudget {
  readonly lines: number;
  readonly bytes: number;
}

export const DEVICE_LOG_BUDGET: DeviceLogBudget = { lines: 500, bytes: 32 * 1024 };
export const DEVICE_LOG_BUDGET_BESIDE_CRASHES: DeviceLogBudget = { lines: 250, bytes: 16 * 1024 };
export const DEVICE_LOG_LINE_CHARACTERS = 2_048;

/** The newest lines of `text` that fit `budget`, and whether anything was left out or cut. */
export function boundedDeviceLogTail(
  text: string,
  budget: DeviceLogBudget,
): { readonly text: string; readonly lines: number; readonly truncated: boolean } {
  const all = text.split(/\r?\n/);
  if (all.at(-1) === "") all.pop();
  const encoder = new TextEncoder();
  const kept: string[] = [];
  let bytes = 0;
  let truncated = false;
  for (let index = all.length - 1; index >= 0; index -= 1) {
    const whole = all[index] ?? "";
    // A limit that falls between a surrogate pair would leave half a
    // character, which is written out as a replacement mark.
    const cut = /[\uD800-\uDBFF]/.test(whole.charAt(DEVICE_LOG_LINE_CHARACTERS - 1))
      ? DEVICE_LOG_LINE_CHARACTERS - 1
      : DEVICE_LOG_LINE_CHARACTERS;
    const line = whole.length > DEVICE_LOG_LINE_CHARACTERS ? whole.slice(0, cut) : whole;
    const size = encoder.encode(line).byteLength + 1;
    if (kept.length >= budget.lines || bytes + size > budget.bytes) {
      truncated = true;
      break;
    }
    if (line !== whole) truncated = true;
    kept.push(line);
    bytes += size;
  }
  kept.reverse();
  return { text: kept.join("\n"), lines: kept.length, truncated };
}

/**
 * Evidence for Open URL keeps the address's origin only. Its path and query
 * can carry tokens or personal data, so, like typed text, they are shown in
 * the confirmation and never recorded.
 */
export function deviceOpenUrlDiagnostic(
  url: string | undefined,
  outcome: string,
): { readonly severity: "note"; readonly message: string } {
  let origin = "unknown origin";
  try {
    if (url !== undefined) origin = new URL(url).origin;
  } catch {
    // The contract only admits parseable addresses; nothing else to keep.
  }
  return {
    severity: "note",
    message: `open-url ${outcome} (${origin}; path and query not recorded)`,
  };
}

export function redactedAppleOpenInputDiagnostic(): {
  readonly severity: "note";
  readonly message: string;
} {
  return { severity: "note", message: "Input is allowed to this Simulator." };
}
