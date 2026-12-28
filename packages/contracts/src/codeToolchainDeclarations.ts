import { Schema } from "effect";

/**
 * Pure leaf schemas for language server and debug adapter declarations.
 * Kept separate from `extensions.ts` so `code.ts` (`CheckoutSettings.codeToolchains`)
 * and `extensions.ts` can both reference them without a module cycle.
 */

export const ExtensionLanguageServerClass = Schema.Literals(["static", "repo-tooling"]);
export type ExtensionLanguageServerClass = typeof ExtensionLanguageServerClass.Type;

export const ExtensionLanguageId = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,63}$/)),
  Schema.brand("ExtensionLanguageId"),
);
export type ExtensionLanguageId = typeof ExtensionLanguageId.Type;

export const ExtensionLanguageServerDeclaration = Schema.Struct({
  languages: Schema.Array(ExtensionLanguageId).check(Schema.isMinLength(1), Schema.isMaxLength(32)),
  launchClass: ExtensionLanguageServerClass,
});
export type ExtensionLanguageServerDeclaration = typeof ExtensionLanguageServerDeclaration.Type;

export const ExtensionDebugRuntimeId = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,31}$/)),
  Schema.brand("ExtensionDebugRuntimeId"),
);
export type ExtensionDebugRuntimeId = typeof ExtensionDebugRuntimeId.Type;

export const ExtensionDebugImportType = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)),
  Schema.brand("ExtensionDebugImportType"),
);
export type ExtensionDebugImportType = typeof ExtensionDebugImportType.Type;

export const EXTENSION_DEBUG_LAUNCH_PLACEHOLDERS = [
  "{{program}}",
  "{{args}}",
  "{{cwd}}",
  "{{env}}",
  "{{stopOnEntry}}",
  "{{debugPort}}",
] as const;

export const EXTENSION_DEBUG_ATTACH_PROCESS_PLACEHOLDERS = [
  "{{processId}}",
  "{{program}}",
  "{{cwd}}",
] as const;

export const EXTENSION_DEBUG_ATTACH_PORT_PLACEHOLDERS = [
  "{{host}}",
  "{{port}}",
  "{{processId}}",
  "{{program}}",
  "{{cwd}}",
] as const;

export const MAX_EXTENSION_DEBUG_LAUNCH_ARGUMENTS_BYTES = 8 * 1024;
const MAX_DEBUG_LAUNCH_ARGUMENTS_DEPTH = 16;
const debugLaunchPlaceholders: ReadonlySet<string> = new Set(EXTENSION_DEBUG_LAUNCH_PLACEHOLDERS);
const debugAttachProcessPlaceholders: ReadonlySet<string> = new Set(
  EXTENSION_DEBUG_ATTACH_PROCESS_PLACEHOLDERS,
);
const debugAttachPortPlaceholders: ReadonlySet<string> = new Set(
  EXTENSION_DEBUG_ATTACH_PORT_PLACEHOLDERS,
);

export type ExtensionDebugLaunchValue =
  | null
  | boolean
  | number
  | string
  | ReadonlyArray<ExtensionDebugLaunchValue>
  | { readonly [key: string]: ExtensionDebugLaunchValue };
type DebugLaunchObject = { readonly [key: string]: ExtensionDebugLaunchValue };

function holdsPartialPlaceholder(value: string, allowed: ReadonlySet<string>): boolean {
  return (value.includes("{{") || value.includes("}}")) && !allowed.has(value);
}

function isDebugArgumentsValue(
  value: unknown,
  depth: number,
  allowed: ReadonlySet<string>,
): value is ExtensionDebugLaunchValue {
  if (value === null || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "string") return !holdsPartialPlaceholder(value, allowed);
  if (typeof value !== "object" || depth > MAX_DEBUG_LAUNCH_ARGUMENTS_DEPTH) return false;
  if (Array.isArray(value)) {
    return value.every((entry) => isDebugArgumentsValue(entry, depth + 1, allowed));
  }
  return isDebugArgumentsObject(value, depth, allowed);
}

function isDebugArgumentsObject(
  value: object,
  depth: number,
  allowed: ReadonlySet<string>,
): value is DebugLaunchObject {
  if (Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  return Reflect.ownKeys(value).every((key) => {
    if (
      typeof key !== "string" ||
      key === "__proto__" ||
      key.includes("{{") ||
      key.includes("}}")
    ) {
      return false;
    }
    const descriptor = descriptors[key];
    return (
      descriptor !== undefined &&
      "value" in descriptor &&
      isDebugArgumentsValue(descriptor.value, depth + 1, allowed)
    );
  });
}

function placeholdersIn(
  value: ExtensionDebugLaunchValue,
  allowed: ReadonlySet<string>,
  found: Set<string>,
): Set<string> {
  if (typeof value === "string") {
    if (allowed.has(value)) found.add(value);
  } else if (Array.isArray(value)) {
    for (const entry of value) placeholdersIn(entry, allowed, found);
  } else if (typeof value === "object" && value !== null) {
    for (const entry of Object.values(value)) placeholdersIn(entry, allowed, found);
  }
  return found;
}

function isBoundedDebugArguments(
  input: unknown,
  allowed: ReadonlySet<string>,
): input is DebugLaunchObject {
  if (typeof input !== "object" || input === null || !isDebugArgumentsObject(input, 0, allowed)) {
    return false;
  }
  const encoded = JSON.stringify(input);
  return new TextEncoder().encode(encoded).byteLength <= MAX_EXTENSION_DEBUG_LAUNCH_ARGUMENTS_BYTES;
}

function isDebugLaunchArguments(input: unknown): input is DebugLaunchObject {
  return isBoundedDebugArguments(input, debugLaunchPlaceholders);
}

function isDebugAttachProcessArguments(input: unknown): input is DebugLaunchObject {
  return (
    isBoundedDebugArguments(input, debugAttachProcessPlaceholders) &&
    placeholdersIn(input, debugAttachProcessPlaceholders, new Set()).has("{{processId}}")
  );
}

function isDebugAttachPortArguments(input: unknown): input is DebugLaunchObject {
  return (
    isBoundedDebugArguments(input, debugAttachPortPlaceholders) &&
    placeholdersIn(input, debugAttachPortPlaceholders, new Set()).has("{{port}}")
  );
}

export const ExtensionDebugLaunchArguments = Schema.declare(isDebugLaunchArguments);
export type ExtensionDebugLaunchArguments = typeof ExtensionDebugLaunchArguments.Type;

export const ExtensionDebugAttachProcessArguments = Schema.declare(isDebugAttachProcessArguments);
export type ExtensionDebugAttachProcessArguments = typeof ExtensionDebugAttachProcessArguments.Type;

export const ExtensionDebugAttachPortArguments = Schema.declare(isDebugAttachPortArguments);
export type ExtensionDebugAttachPortArguments = typeof ExtensionDebugAttachPortArguments.Type;

export const ExtensionDebugAttachDeclaration = Schema.Struct({
  processArguments: Schema.optional(ExtensionDebugAttachProcessArguments),
  portArguments: Schema.optional(ExtensionDebugAttachPortArguments),
}).check(
  Schema.makeFilter(
    (attach) => attach.processArguments !== undefined || attach.portArguments !== undefined,
  ),
);
export type ExtensionDebugAttachDeclaration = typeof ExtensionDebugAttachDeclaration.Type;

export const ExtensionDebugChildAnnouncement = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("start-debugging") }),
  Schema.Struct({
    kind: Schema.Literal("event"),
    event: Schema.String.check(Schema.isPattern(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)),
  }),
]);
export type ExtensionDebugChildAnnouncement = typeof ExtensionDebugChildAnnouncement.Type;

export const ExtensionDebugAdapterDeclaration = Schema.Struct({
  runtimes: Schema.Array(ExtensionDebugRuntimeId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(8),
  ),
  launchArguments: ExtensionDebugLaunchArguments,
  importTypes: Schema.Array(ExtensionDebugImportType).check(Schema.isMaxLength(8)),
  debugPorts: Schema.Literals([0, 1]),
  childSessions: Schema.optional(Schema.Literals([0, 1])),
  childAnnouncement: Schema.optional(ExtensionDebugChildAnnouncement),
  attach: Schema.optional(ExtensionDebugAttachDeclaration),
}).check(
  Schema.makeFilter((declaration) => {
    const placeholders = placeholdersIn(
      declaration.launchArguments,
      debugLaunchPlaceholders,
      new Set(),
    );
    return (
      placeholders.has("{{program}}") &&
      placeholders.has("{{debugPort}}") === (declaration.debugPorts === 1) &&
      (declaration.childAnnouncement !== undefined) === (declaration.childSessions === 1)
    );
  }),
);
export type ExtensionDebugAdapterDeclaration = typeof ExtensionDebugAdapterDeclaration.Type;
