import type {
  DataFolderChoice,
  DataFolderMoveStart,
  DataFolderRefusal,
  DataFolderState,
} from "@octant/contracts/desktop-bridge";

/**
 * Decoders for the Data folder answers the main process sends a window. The
 * window only shows these paths; no request it makes carries one back.
 */

// Keyed by the contract's refusals, so one added there does not compile here
// until it is accepted: a refusal left out made Settings show "could not reach
// the setting" instead of its reason.
const REFUSALS: Readonly<Record<DataFolderRefusal, true>> = {
  "inside-current": true,
  "not-empty": true,
  "no-permissions": true,
  "symbolic-link": true,
  "not-yours": true,
  "no-space": true,
  unavailable: true,
  "named-by-service": true,
};

function refusal(value: unknown): value is DataFolderRefusal {
  return typeof value === "string" && Object.hasOwn(REFUSALS, value);
}

const REMOVALS = ["trashed", "failed", "in-use"] as const;

function record(value: unknown): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new TypeError("Invalid Data folder answer.");
  return value as Readonly<Record<string, unknown>>;
}

function onlyKeys(value: Readonly<Record<string, unknown>>, keys: ReadonlyArray<string>): void {
  if (Object.keys(value).some((key) => !keys.includes(key)))
    throw new TypeError("Invalid Data folder answer.");
}

function path(value: unknown): string {
  if (typeof value !== "string" || value === "" || value.length > 4_096)
    throw new TypeError("Invalid Data folder answer.");
  return value;
}

function byteCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new TypeError("Invalid Data folder answer.");
  return value;
}

export function decodeDataFolderState(value: unknown): DataFolderState {
  const state = record(value);
  if (state.status === "unsupported") {
    onlyKeys(state, ["status"]);
    return Object.freeze({ status: "unsupported" });
  }
  if (state.status === "named-by-environment") {
    onlyKeys(state, ["status", "current"]);
    return Object.freeze({ status: "named-by-environment", current: path(state.current) });
  }
  if (state.status !== "available" || typeof state.usual !== "boolean")
    throw new TypeError("Invalid Data folder answer.");
  onlyKeys(state, ["status", "current", "usual", "moveTo", "previous", "removal"]);
  const removal = state.removal;
  if (removal !== undefined && !(REMOVALS as ReadonlyArray<unknown>).includes(removal))
    throw new TypeError("Invalid Data folder answer.");
  return Object.freeze({
    status: "available",
    current: path(state.current),
    usual: state.usual,
    ...(state.moveTo === undefined ? {} : { moveTo: path(state.moveTo) }),
    ...(state.previous === undefined ? {} : { previous: path(state.previous) }),
    ...(removal === undefined ? {} : { removal: removal as (typeof REMOVALS)[number] }),
  });
}

export function decodeDataFolderChoice(value: unknown): DataFolderChoice {
  const choice = record(value);
  if (choice.kind === "cancelled") {
    onlyKeys(choice, ["kind"]);
    return Object.freeze({ kind: "cancelled" });
  }
  if (choice.kind === "ready") {
    onlyKeys(choice, ["kind", "destination", "bytes", "freeBytes"]);
    return Object.freeze({
      kind: "ready",
      destination: path(choice.destination),
      bytes: byteCount(choice.bytes),
      freeBytes: byteCount(choice.freeBytes),
    });
  }
  if (choice.kind !== "refused" || !refusal(choice.reason))
    throw new TypeError("Invalid Data folder answer.");
  onlyKeys(choice, ["kind", "reason", "destination"]);
  return Object.freeze({
    kind: "refused",
    reason: choice.reason,
    ...(choice.destination === undefined ? {} : { destination: path(choice.destination) }),
  });
}

export function decodeDataFolderMoveStart(value: unknown): DataFolderMoveStart {
  const start = record(value);
  if (start.kind === "relaunching") {
    onlyKeys(start, ["kind"]);
    return Object.freeze({ kind: "relaunching" });
  }
  if (start.kind !== "refused" || !refusal(start.reason))
    throw new TypeError("Invalid Data folder answer.");
  onlyKeys(start, ["kind", "reason"]);
  return Object.freeze({ kind: "refused", reason: start.reason });
}
