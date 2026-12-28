import {
  THREAD_COMMAND_PATH,
  THREAD_PROTOCOL,
  THREAD_ROUTE,
  WIRE_THREAD_COMMAND,
} from "./threadWire";

export {
  THREAD_REMOTE_ACTION,
  THREAD_REFUSAL,
  PROJECT_CREATION,
  THREAD_ROUTE,
  THREAD_ROUTES,
  THREAD_WORKSPACE,
  THREAD_WORKSPACES,
  THREAD_WORKSPACE_BY_ROUTE,
  THREAD_COMMAND_PATH,
  THREAD_COMMAND_PATH_BY_ROUTE,
  THREAD_NAVIGATION_TOPIC,
  THREAD_HEADERS,
  THREAD_HEADERS_BY_ROUTE,
  THREAD_PROTOCOL,
} from "./threadWire";

export type MoveContinuationField = "continueText" | "continueFolder" | "continueCheckout";

const toWire = new Map<string, string>();
const fromWire = new Map<string, string>();

// A command is identified by its binding and operation. Derive the mapping
// once so an added operation cannot silently miss one direction of the codec.
function commands<const B extends string, const T extends Readonly<Record<string, string>>>(
  binding: B,
  wire: T,
) {
  const entries = Object.entries(wire).map(([action, published]) => {
    const kind = `thread.${binding}.${action}`;
    toWire.set(kind, published);
    fromWire.set(published, kind);
    return [action, kind] as const;
  });
  return Object.fromEntries(entries) as {
    readonly [K in keyof T & string]: `thread.${B}.${K}`;
  };
}

export const THREAD_COMMAND = {
  text: commands("text", WIRE_THREAD_COMMAND.text),
  folder: commands("folder", WIRE_THREAD_COMMAND.folder),
  checkout: commands("checkout", WIRE_THREAD_COMMAND.checkout),
} as const;

export const THREAD_COMMAND_BY_ROUTE = {
  [THREAD_ROUTE.text]: THREAD_COMMAND.text,
  [THREAD_ROUTE.folder]: THREAD_COMMAND.folder,
  [THREAD_ROUTE.checkout]: THREAD_COMMAND.checkout,
} as const;

export function readThreadCommandKind(kind: string): string {
  return fromWire.get(kind) ?? kind;
}

type WireCommands = typeof WIRE_THREAD_COMMAND;
type WireKind<K extends string> =
  K extends `thread.${infer B extends keyof WireCommands}.${infer A}`
    ? A extends keyof WireCommands[B]
      ? WireCommands[B][A] & string
      : K
    : K;

export function threadWireKind<const K extends string>(kind: K): WireKind<K>;
export function threadWireKind(kind: string): string {
  return toWire.get(kind) ?? kind;
}

/** Translate a command's discriminator only. Command bodies can include
 * typed text, content and provider data that must pass through untouched. */
function wireAction(value: unknown): unknown {
  if (
    typeof value !== "object" ||
    value === null ||
    !("kind" in value) ||
    typeof value.kind !== "string"
  )
    return value;
  const kind = toWire.get(value.kind);
  return kind === undefined ? value : { ...value, kind };
}

export function encodeThreadCommand(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  if (
    "kind" in value &&
    (value.kind === "confirm-planner-work-proposal" ||
      value.kind === "confirm-work-coordinator-proposal") &&
    "creation" in value
  )
    return { ...value, creation: wireAction(value.creation) };
  return wireAction(value);
}

export function encodeThreadApproval(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("effect" in value)) return value;
  const effect = value.effect;
  if (
    typeof effect !== "object" ||
    effect === null ||
    !("kind" in effect) ||
    (effect.kind !== "operation" && effect.kind !== THREAD_PROTOCOL.managedFullAccess) ||
    !("command" in effect)
  )
    return value;
  return { ...value, effect: { ...effect, command: wireAction(effect.command) } };
}

const commandPaths: ReadonlySet<string> = new Set(Object.values(THREAD_COMMAND_PATH));

/** For clients with a shared request writer. Never rewrite another resource's body. */
export function encodeThreadCommandAtPath(path: string, body: unknown): unknown {
  return commandPaths.has(path) ? encodeThreadCommand(body) : body;
}

export function serializeThreadCommand(value: unknown): string {
  return JSON.stringify(encodeThreadCommand(value));
}
