import { Schema } from "effect";
import { GuidString, NonNegativeInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { CanvasExportContribution } from "./canvasExportContribution";
import { CloudMachineTargetId } from "./cloudMachines";
import { CodeToolContribution } from "./codeToolContribution";
import { AggregateVersion, UtcTimestamp } from "./events";
import { HostId } from "./host";
import {
  HomeWidgetGlyph,
  HomeWidgetRead,
  HomeWidgetSize,
  HomeWidgetView,
  homeWidgetFitsItsRead,
} from "./homeWidgets";
import { OctantMode } from "./modes";
import { ProjectId } from "./projects";
import { ToolExtensionId } from "./toolActions";
import { MAX_VIDEO_REFERENCES, VideoModelCapabilities, type VideoPrice } from "./videoGeneration";
import {
  AppBackgroundCharacterPattern,
  AppBackgroundCharacterSet,
  AppBackgroundPercent,
} from "./theme";
import {
  ExtensionComponentId,
  ExtensionContentDigest,
  ExtensionPackageId,
  ExtensionPackageVersion,
  ExtensionNpmSource,
  ExtensionPublisherKeyFingerprint,
  extensionSemverPattern,
} from "./extensionIdentity";

export {
  ExtensionComponentId,
  ExtensionContentDigest,
  ExtensionNpmPackageName,
  ExtensionNpmSource,
  ExtensionPackageId,
  ExtensionPackageVersion,
  ExtensionPublisherKeyFingerprint,
  OfferedExtensionIds,
} from "./extensionIdentity";

const boundedToken = (maximumLength: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(maximumLength),
    Schema.isPattern(/^[a-z][a-z0-9-]*$/),
  );
const boundedText = (maximumLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maximumLength));
const opaqueReference = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(256),
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
);
const entryPointReference = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(256),
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/),
);

export const ExtensionSlug = boundedToken(64).pipe(Schema.brand("ExtensionSlug"));
export type ExtensionSlug = typeof ExtensionSlug.Type;
export const ExtensionCatalogId = boundedToken(96).pipe(Schema.brand("ExtensionCatalogId"));
export type ExtensionCatalogId = typeof ExtensionCatalogId.Type;
export const ExtensionCatalogEntryId = boundedToken(96).pipe(
  Schema.brand("ExtensionCatalogEntryId"),
);
export type ExtensionCatalogEntryId = typeof ExtensionCatalogEntryId.Type;
export const ExtensionSourceReference = opaqueReference.pipe(
  Schema.brand("ExtensionSourceReference"),
);
export type ExtensionSourceReference = typeof ExtensionSourceReference.Type;
export const ExtensionCatalogEpoch = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^sha256:[a-f0-9]{64}$/)),
  Schema.brand("ExtensionCatalogEpoch"),
);
export type ExtensionCatalogEpoch = typeof ExtensionCatalogEpoch.Type;
export const ExtensionManifestVersion = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(1)),
  Schema.brand("ExtensionManifestVersion"),
);
export type ExtensionManifestVersion = typeof ExtensionManifestVersion.Type;
const isToolExtensionId = Schema.is(ToolExtensionId);
const isExtensionComponentId = Schema.is(ExtensionComponentId);
export const ExtensionComponentQualifiedId = Schema.Trimmed.pipe(
  Schema.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(128),
    Schema.makeFilter((value) => {
      const separator = value.indexOf("/");
      return (
        separator > 0 &&
        value.indexOf("/", separator + 1) === -1 &&
        isToolExtensionId(value.slice(0, separator)) &&
        isExtensionComponentId(value.slice(separator + 1))
      );
    }),
  ),
  Schema.brand("ExtensionComponentQualifiedId"),
);
export type ExtensionComponentQualifiedId = typeof ExtensionComponentQualifiedId.Type;
export const SourceQualifiedSkillId = Schema.Trimmed.pipe(
  Schema.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(512),
    Schema.isPattern(/^[a-z][a-z0-9-]*:[A-Za-z0-9._~:-]+:[a-z][a-z0-9-]*:sha256:[a-f0-9]{64}$/),
  ),
  Schema.brand("SourceQualifiedSkillId"),
);
export type SourceQualifiedSkillId = typeof SourceQualifiedSkillId.Type;

export const ExtensionSourceKind = Schema.Literals([
  "bundled",
  "catalog",
  "local-folder",
  "agents-skills-directory",
  "plugin-package",
  "provider-native",
  "user-added",
]);
export type ExtensionSourceKind = typeof ExtensionSourceKind.Type;

export const ExtensionSource = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("bundled"),
    sourceRef: ExtensionSourceReference,
  }),
  Schema.Struct({
    kind: Schema.Literal("catalog"),
    catalogId: ExtensionCatalogId,
    entryId: ExtensionCatalogEntryId,
  }),
  Schema.Struct({
    kind: Schema.Literal("local-folder"),
    sourceRef: ExtensionSourceReference,
  }),
  Schema.Struct({
    kind: Schema.Literal("agents-skills-directory"),
    sourceRef: ExtensionSourceReference,
  }),
  Schema.Struct({
    kind: Schema.Literal("plugin-package"),
    sourceRef: ExtensionSourceReference,
  }),
  Schema.Struct({
    kind: Schema.Literal("provider-native"),
    sourceRef: ExtensionSourceReference,
  }),
  Schema.Struct({
    kind: Schema.Literal("user-added"),
    sourceRef: ExtensionSourceReference,
  }),
]);
export type ExtensionSource = typeof ExtensionSource.Type;

const canonicalHttpUrl = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(2048),
  Schema.makeFilter((value) => {
    try {
      const parsed = new URL(value);
      return (
        (parsed.protocol === "https:" || parsed.protocol === "http:") &&
        parsed.username.length === 0 &&
        parsed.password.length === 0
      );
    } catch {
      return false;
    }
  }),
);

/**
 * Why an installed package is held for its publisher: the selected version
 * is not signed by the key pinned for its package name and source. Only re-trusting the new publisher or forgetting the pin lifts it.
 */
export const ExtensionPublisherHoldReason = Schema.Literal("publisher-changed");
export type ExtensionPublisherHoldReason = typeof ExtensionPublisherHoldReason.Type;

export const ExtensionProvenance = Schema.Struct({
  canonicalUrl: Schema.optional(canonicalHttpUrl),
  /** Set by the host only, for a package it fetched from an npm registry. */
  npm: Schema.optional(ExtensionNpmSource),
  publisher: Schema.optional(boundedText(256)),
  /** The key whose signature the host verified, set by the host only. */
  publisherKey: Schema.optional(ExtensionPublisherKeyFingerprint),
  sourceCommit: Schema.optional(
    Schema.String.check(Schema.isPattern(/^[a-f0-9]{7,64}$/), Schema.isMaxLength(64)),
  ),
  reviewed: Schema.Boolean,
  reviewedAt: Schema.optional(UtcTimestamp),
});
export type ExtensionProvenance = typeof ExtensionProvenance.Type;

export const ExtensionLicense = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("spdx"),
    identifier: Schema.Trimmed.check(
      Schema.isNonEmpty(),
      Schema.isMaxLength(128),
      Schema.isPattern(/^[A-Za-z0-9-.+]+$/),
    ),
  }),
  Schema.Struct({ kind: Schema.Literal("custom"), label: boundedText(256) }),
  Schema.Struct({ kind: Schema.Literal("unreported") }),
]);
export type ExtensionLicense = typeof ExtensionLicense.Type;

export const ExtensionPlatform = Schema.Literals(["macos", "linux", "windows"]);
export type ExtensionPlatform = typeof ExtensionPlatform.Type;
export const ExtensionProviderFamily = boundedToken(96).pipe(
  Schema.brand("ExtensionProviderFamily"),
);
export type ExtensionProviderFamily = typeof ExtensionProviderFamily.Type;

function compareNumericIdentifiers(left: string, right: string): number {
  if (left.length !== right.length) return left.length < right.length ? -1 : 1;
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function comparePackageVersions(left: string, right: string): number {
  const parse = (version: string) => {
    const match = extensionSemverPattern.exec(version)!;
    return {
      core: [match[1]!, match[2]!, match[3]!],
      prerelease: match[4]?.split("."),
    };
  };
  const leftVersion = parse(left);
  const rightVersion = parse(right);
  for (let index = 0; index < 3; index += 1) {
    const difference = compareNumericIdentifiers(
      leftVersion.core[index]!,
      rightVersion.core[index]!,
    );
    if (difference !== 0) return difference;
  }
  if (leftVersion.prerelease === undefined) return rightVersion.prerelease === undefined ? 0 : 1;
  if (rightVersion.prerelease === undefined) return -1;
  const identifiers = Math.max(leftVersion.prerelease.length, rightVersion.prerelease.length);
  for (let index = 0; index < identifiers; index += 1) {
    const leftIdentifier = leftVersion.prerelease[index];
    const rightIdentifier = rightVersion.prerelease[index];
    if (leftIdentifier === undefined) return -1;
    if (rightIdentifier === undefined) return 1;
    if (leftIdentifier === rightIdentifier) continue;
    const leftNumeric = /^\d+$/.test(leftIdentifier);
    const rightNumeric = /^\d+$/.test(rightIdentifier);
    if (leftNumeric && rightNumeric) {
      return compareNumericIdentifiers(leftIdentifier, rightIdentifier);
    }
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
    return leftIdentifier < rightIdentifier ? -1 : 1;
  }
  return 0;
}

const ExtensionAppCompatibility = Schema.Struct({
  minimum: ExtensionPackageVersion,
  maximumExclusive: Schema.optional(ExtensionPackageVersion),
}).check(
  Schema.makeFilter(
    (range) =>
      range.maximumExclusive === undefined ||
      comparePackageVersions(range.minimum, range.maximumExclusive) < 0,
  ),
);

export const ExtensionCompatibility = Schema.Struct({
  app: Schema.optional(ExtensionAppCompatibility),
  platforms: Schema.Array(ExtensionPlatform).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
  modes: Schema.Array(OctantMode).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
  providerFamilies: Schema.Array(ExtensionProviderFamily).check(Schema.isMaxLength(64)),
});
export type ExtensionCompatibility = typeof ExtensionCompatibility.Type;

export const ExtensionCapability = Schema.Literals([
  "instructions",
  "mcp",
  "filesystem",
  "shell",
  "network",
  "browser",
  "computer-use",
  "credentials",
  "external-application",
  "hooks",
  "apps",
  "agents",
  "apple-development",
]);
export type ExtensionCapability = typeof ExtensionCapability.Type;

export const ExtensionComponentKind = Schema.Literals([
  "code-tool",
  "skill-instructions",
  "mcp-server",
  "mcp-tool",
  "mcp-prompt",
  "mcp-resource",
  "hook",
  "app",
  "agent",
  "apple-development-adapter",
  "board",
  "integration",
  "ui-surface",
  "appearance-pack",
  "preview-viewer",
  "provider-driver",
  "canvas-export-target",
  "replica-store",
  "desktop-provider",
  "language-server",
  "debug-adapter",
  "cloud-machine-target",
  "ship-target",
  "pull-request-reviewer",
  "pull-request-guide-writer",
  "theme",
  "ground",
  "home-widget",
  "media-tool",
]);
export type ExtensionComponentKind = typeof ExtensionComponentKind.Type;
export const ExtensionSkillName = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,63}$/),
);
export type ExtensionSkillName = typeof ExtensionSkillName.Type;

/**
 * How a language server is confined. `static` reads the checkout and writes
 * only its own cache, execs nothing but its own binary, and has no network.
 * `repo-tooling` may run the repository's own tooling, so it is approved,
 * refused in Plan, and confined as a terminal is. The class is the whole
 * grant: a server that declares `static` and needs more fails rather than
 * getting more. Canonical: docs/design/language-services.md § Launch classes.
 */
export const ExtensionLanguageServerClass = Schema.Literals(["static", "repo-tooling"]);
export type ExtensionLanguageServerClass = typeof ExtensionLanguageServerClass.Type;

/** A Language Server Protocol language identifier, such as `typescript`. */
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

/**
 * An Octant runtime label for a debug adapter, such as `node`, `python`, or
 * `native`. It names the adapter in the configuration picker and chooses
 * nothing. Canonical: docs/design/language-services.md § Component and package.
 */
export const ExtensionDebugRuntimeId = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,31}$/)),
  Schema.brand("ExtensionDebugRuntimeId"),
);
export type ExtensionDebugRuntimeId = typeof ExtensionDebugRuntimeId.Type;

/**
 * The `type` of an entry in an imported repository launch file that this
 * adapter may be proposed for. A matching label only: it starts nothing.
 */
export const ExtensionDebugImportType = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)),
  Schema.brand("ExtensionDebugImportType"),
);
export type ExtensionDebugImportType = typeof ExtensionDebugImportType.Type;

/**
 * The values Octant fills into a debug adapter's `launch` body, each from a
 * configuration it has checked or a port it chose. A string in the body is
 * either a literal or exactly one of these, whole.
 */
export const EXTENSION_DEBUG_LAUNCH_PLACEHOLDERS = [
  "{{program}}",
  "{{args}}",
  "{{cwd}}",
  "{{env}}",
  "{{stopOnEntry}}",
  "{{debugPort}}",
] as const;
/**
 * The values Octant fills into a debug adapter's process-attach body, each
 * from a running process it inspected and contained in the checkout or its
 * extra folders. A string is either a literal or exactly one of these, whole.
 */
export const EXTENSION_DEBUG_ATTACH_PROCESS_PLACEHOLDERS = [
  "{{processId}}",
  "{{program}}",
  "{{cwd}}",
] as const;
/**
 * The values Octant fills into a debug adapter's port-attach body, each from
 * a loopback listener whose owning process passed the same checks. A string
 * is either a literal or exactly one of these, whole.
 */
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

/**
 * Whether a string names a placeholder only partly: braces that are not
 * exactly one whole placeholder. Refused so a configuration's text is never
 * spliced into a longer value or into a key.
 */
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
    // `__proto__` arrives as an own key from parsed JSON, and a decoder or a
    // later spread would turn it into a prototype rather than a value.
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

/**
 * The body of the Debug Adapter Protocol `launch` request this adapter needs,
 * as a JSON object of at most 8 KiB. Octant fills only the placeholders, each
 * as a whole value, so nothing a configuration holds reaches another key.
 */
export const ExtensionDebugLaunchArguments = Schema.declare(isDebugLaunchArguments);
export type ExtensionDebugLaunchArguments = typeof ExtensionDebugLaunchArguments.Type;

/**
 * The body of a Debug Adapter Protocol `attach` request by process id, as a
 * JSON object of at most 8 KiB containing `{{processId}}`.
 */
export const ExtensionDebugAttachProcessArguments = Schema.declare(isDebugAttachProcessArguments);
export type ExtensionDebugAttachProcessArguments = typeof ExtensionDebugAttachProcessArguments.Type;

/**
 * The body of a Debug Adapter Protocol `attach` request by loopback port, as a
 * JSON object of at most 8 KiB containing `{{port}}`.
 */
export const ExtensionDebugAttachPortArguments = Schema.declare(isDebugAttachPortArguments);
export type ExtensionDebugAttachPortArguments = typeof ExtensionDebugAttachPortArguments.Type;

/**
 * Optional attach bodies beside `launchArguments`. An adapter that declares no
 * `attach` body is never used to attach, and one without `portArguments` is
 * never used to attach by loopback port. Canonical:
 * docs/design/language-services.md § Attach to a running process.
 */
export const ExtensionDebugAttachDeclaration = Schema.Struct({
  /** Sent on DAP `attach` when attaching by process id; must contain `{{processId}}`. */
  processArguments: Schema.optional(ExtensionDebugAttachProcessArguments),
  /** Sent on DAP `attach` when attaching by loopback port; must contain `{{port}}`. */
  portArguments: Schema.optional(ExtensionDebugAttachPortArguments),
}).check(
  Schema.makeFilter(
    (attach) => attach.processArguments !== undefined || attach.portArguments !== undefined,
  ),
);
export type ExtensionDebugAttachDeclaration = typeof ExtensionDebugAttachDeclaration.Type;

/**
 * How an adapter that debugs the program's children announces one on the
 * session's own connection: the standard `startDebugging` request, or one
 * event of the adapter's own (debugpy's `debugpyAttach`). Canonical:
 * docs/design/language-services.md § Child processes.
 */
export const ExtensionDebugChildAnnouncement = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("start-debugging") }),
  Schema.Struct({
    kind: Schema.Literal("event"),
    event: Schema.String.check(Schema.isPattern(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)),
  }),
]);
export type ExtensionDebugChildAnnouncement = typeof ExtensionDebugChildAnnouncement.Type;

/**
 * What a `debug-adapter` component needs to start a session. The adapter and
 * the program it launches share one confined capsule, so the declaration has
 * no field that widens confinement; `debugPorts` only asks for one loopback
 * port to reach the program, `childSessions` for the host-chosen ports a
 * child's connection uses, and `attach` for the bodies used when attaching to
 * a running process at Full access. Canonical: docs/design/language-services.md
 * § Component and package, § Child processes, and § Attach to a running process.
 */
export const ExtensionDebugAdapterDeclaration = Schema.Struct({
  runtimes: Schema.Array(ExtensionDebugRuntimeId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(8),
  ),
  launchArguments: ExtensionDebugLaunchArguments,
  importTypes: Schema.Array(ExtensionDebugImportType).check(Schema.isMaxLength(8)),
  debugPorts: Schema.Literals([0, 1]),
  /** `1` when the adapter also debugs the child processes of the program it starts. */
  childSessions: Schema.optional(Schema.Literals([0, 1])),
  /** Present exactly when `childSessions` is `1`. */
  childAnnouncement: Schema.optional(ExtensionDebugChildAnnouncement),
  /** Optional DAP `attach` request bodies for PID and/or loopback port attach. */
  attach: Schema.optional(ExtensionDebugAttachDeclaration),
}).check(
  Schema.makeFilter((declaration) => {
    const placeholders = placeholdersIn(
      declaration.launchArguments,
      debugLaunchPlaceholders,
      new Set(),
    );
    // The body must run the program the person confirmed, and a port is
    // declared exactly when the body hands it to the adapter: an unfilled
    // port is a grant nothing uses, and an undeclared one is never chosen.
    // A child announcement is named exactly when children are declared, so
    // the review card never shows one without the other.
    return (
      placeholders.has("{{program}}") &&
      placeholders.has("{{debugPort}}") === (declaration.debugPorts === 1) &&
      (declaration.childAnnouncement !== undefined) === (declaration.childSessions === 1)
    );
  }),
);
export type ExtensionDebugAdapterDeclaration = typeof ExtensionDebugAdapterDeclaration.Type;

/** Explicit egress scope shown with an export approval; no ambient network is granted. */
export const ExtensionCanvasExportDeclaration = Schema.Struct({
  contribution: CanvasExportContribution,
  allowedOrigins: Schema.Array(
    Schema.String.check(
      Schema.isMaxLength(256),
      Schema.makeFilter((value) => {
        try {
          const url = new URL(value);
          return (
            url.protocol === "https:" && url.origin === value && !url.username && !url.password
          );
        } catch {
          return false;
        }
      }),
    ),
  ).check(
    Schema.isMaxLength(8),
    Schema.makeFilter((values) => new Set(values).size === values.length),
  ),
});
export type ExtensionCanvasExportDeclaration = typeof ExtensionCanvasExportDeclaration.Type;

const CLOUD_MACHINE_HOST_PATTERN =
  /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Exact HTTPS hostname or `*.domain` pattern a stored cloud machine target may
 * call through the host's HTTPS port. No scheme, port, credentials, IP literal,
 * or single-label wildcard is admitted.
 */
export const ExtensionCloudMachineHostPattern = Schema.String.check(
  Schema.isMaxLength(253),
  Schema.isPattern(CLOUD_MACHINE_HOST_PATTERN),
  Schema.makeFilter((value) => {
    const domain = value.startsWith("*.") ? value.slice(2) : value;
    return domain.includes(".") && !/^\d+(?:\.\d+)+$/.test(domain);
  }),
);
export type ExtensionCloudMachineHostPattern = typeof ExtensionCloudMachineHostPattern.Type;

/** Explicit target id and HTTPS host scope for a stored cloud machine target package. */
export const ExtensionCloudMachineTargetDeclaration = Schema.Struct({
  targetId: CloudMachineTargetId,
  hosts: Schema.Array(ExtensionCloudMachineHostPattern).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(16),
    Schema.makeFilter((values) => new Set(values).size === values.length),
  ),
});
export type ExtensionCloudMachineTargetDeclaration =
  typeof ExtensionCloudMachineTargetDeclaration.Type;

const ExtensionThemeColor = Schema.String.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/));
const ExtensionThemeRole = /^[a-z][a-z0-9-]{0,63}$/;
/**
 * One mode's colours: semantic role names to six-digit hex colours and
 * nothing else, so no value can carry a URL, stylesheet, or script. Which
 * roles must be present, and whether text meets contrast, is decided by
 * `@octant/theme` before the theme is listed.
 */
const ExtensionThemeTokens = Schema.Record(Schema.String, ExtensionThemeColor).check(
  Schema.makeFilter((tokens) => {
    const roles = Object.keys(tokens);
    return roles.length <= 128 && roles.every((role) => ExtensionThemeRole.test(role));
  }),
);
export const ExtensionThemeMode = Schema.Literals(["light", "dark"]);
export type ExtensionThemeMode = typeof ExtensionThemeMode.Type;

/**
 * A community theme as data only: the colours of a preset in the semantic
 * theme schema. It names no renderer code, font, image, video, or remote
 * address, and a field it does not name is refused rather than ignored.
 */
export const ExtensionThemeDeclaration = Schema.Struct({
  supportedModes: Schema.Array(ExtensionThemeMode).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(2),
    Schema.makeFilter((modes) => new Set(modes).size === modes.length),
  ),
  tokens: Schema.Struct({
    light: Schema.optional(ExtensionThemeTokens),
    dark: Schema.optional(ExtensionThemeTokens),
  }),
  /** Inks for the application-ground dither, as the built-in presets carry. */
  patternPalette: Schema.optional(
    Schema.Array(ExtensionThemeColor).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
  ),
}).pipe(
  // Colours are given for exactly the modes the theme says it supports.
  Schema.check(
    Schema.makeFilter((theme) =>
      ExtensionThemeMode.literals.every(
        (mode) => theme.supportedModes.includes(mode) === (theme.tokens[mode] !== undefined),
      ),
    ),
  ),
);
export type ExtensionThemeDeclaration = typeof ExtensionThemeDeclaration.Type;

/**
 * A character ground as data only: the four values a person can set on the
 * character field, with the schemas the stored ground uses. It carries no
 * colour, image, motion beyond the field's own speed, or code, and a field it
 * does not name is refused rather than ignored.
 */
export const ExtensionGroundDeclaration = Schema.Struct({
  characterSet: AppBackgroundCharacterSet,
  characterDensity: Schema.optional(AppBackgroundPercent),
  characterSpeed: Schema.optional(AppBackgroundPercent),
  characterPattern: Schema.optional(AppBackgroundCharacterPattern),
});
export type ExtensionGroundDeclaration = typeof ExtensionGroundDeclaration.Type;

/**
 * A Home widget as data only: the host's glyph for its head, the sizes it can
 * take and the one it starts at, one read from the list Octant owns, and the
 * host-drawn piece that read fills. Its name is the component's own. It carries
 * no markup, text, address or code: the host draws the piece and every control
 * in it, and a field it does not name is refused rather than ignored, as is a
 * piece, figure, series or size its read cannot offer.
 */
export const ExtensionHomeWidgetDeclaration = Schema.Struct({
  glyph: HomeWidgetGlyph,
  sizes: Schema.Array(HomeWidgetSize).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(3),
    Schema.makeFilter((sizes) => new Set(sizes).size === sizes.length),
  ),
  defaultSize: HomeWidgetSize,
  read: HomeWidgetRead,
  view: HomeWidgetView,
}).check(Schema.makeFilter(homeWidgetFitsItsRead));
export type ExtensionHomeWidgetDeclaration = typeof ExtensionHomeWidgetDeclaration.Type;

/**
 * The largest per-image price a media driver may declare: 100 US dollars, in
 * micro-dollars. A larger figure is far above any published rate and reads
 * as a mistake, so the package is refused rather than reserved against.
 */
export const MAX_DECLARED_USD_MICROS_PER_IMAGE = 100_000_000;

/** One image model an outside media driver offers, with its published price. */
export const ExtensionImageGenerationModel = Schema.Struct({
  modelId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  /**
   * The provider's published price for one image, in integer micro-dollars.
   * Absent when the provider publishes none: the host then treats the model
   * as unpriced, and an active spend limit refuses it.
   */
  usdMicrosPerImage: Schema.optional(
    Schema.Int.check(
      Schema.isGreaterThan(0),
      Schema.isLessThanOrEqualTo(MAX_DECLARED_USD_MICROS_PER_IMAGE),
    ),
  ),
});
export type ExtensionImageGenerationModel = typeof ExtensionImageGenerationModel.Type;

/** The longest clip a video model may declare, so a declared range stays a short list. */
export const MAX_DECLARED_VIDEO_SECONDS = 600;
/** One year: the longest a declaration may say a provider keeps a copy or a job id. */
export const MAX_DECLARED_VIDEO_HOURS = 8_760;
/** The largest rate per second or per clip a video model may declare: 100 US dollars. */
export const MAX_DECLARED_USD_MICROS_PER_VIDEO_RATE = 100_000_000;
/** The largest rate per million tokens a video model may declare: 10,000 US dollars. */
export const MAX_DECLARED_USD_MICROS_PER_MILLION_VIDEO_TOKENS = 10_000_000_000;

/**
 * Whether the host can reserve against a video model's declaration. A free
 * rate would reserve nothing and let a clip past any spend limit, and a figure
 * far above a published one reads as a mistake, so either refuses the package.
 * A model that publishes no price says `unpublished`, which an active spend
 * limit refuses.
 */
function declaresReservablePrice(price: VideoPrice): boolean {
  const rate = (value: number, cap: number) => value > 0 && value <= cap;
  switch (price.kind) {
    case "unpublished":
      return true;
    case "per-second":
      return (
        price.rates.length <= 64 &&
        price.rates.every((entry) =>
          rate(entry.usdMicrosPerSecond, MAX_DECLARED_USD_MICROS_PER_VIDEO_RATE),
        ) &&
        (price.inputUsdMicrosPerImage ?? 0) <= MAX_DECLARED_USD_MICROS_PER_VIDEO_RATE
      );
    case "per-clip":
      return (
        price.rates.length <= 1_024 &&
        price.rates.every((entry) => rate(entry.usdMicros, MAX_DECLARED_USD_MICROS_PER_VIDEO_RATE))
      );
    case "per-token": {
      const tokenCap = 1_000_000_000;
      return (
        price.outputTokensPerSecond.length <= 64 &&
        price.outputTokensPerSecond.every((entry) => entry.tokens <= tokenCap) &&
        rate(
          price.outputUsdMicrosPerMillionTokens,
          MAX_DECLARED_USD_MICROS_PER_MILLION_VIDEO_TOKENS,
        ) &&
        (price.inputUsdMicrosPerMillionTokens ?? 0) <=
          MAX_DECLARED_USD_MICROS_PER_MILLION_VIDEO_TOKENS &&
        (price.inputTokensPerImage ?? 0) <= tokenCap &&
        (price.reservedOutputTokenAllowance ?? 0) <= tokenCap
      );
    }
  }
}

function declaresBoundedClips(model: VideoModelCapabilities): boolean {
  const { durations } = model;
  return (
    (durations.kind === "range"
      ? durations.max <= MAX_DECLARED_VIDEO_SECONDS
      : durations.values.length <= 128 &&
        durations.values.every((seconds) => seconds <= MAX_DECLARED_VIDEO_SECONDS)) &&
    model.resolutions.length <= 32 &&
    model.aspectRatios.length <= 64 &&
    model.inputs.maxReferenceImages <= MAX_VIDEO_REFERENCES &&
    model.job.resumeWindowHours <= MAX_DECLARED_VIDEO_HOURS &&
    (model.job.removal.kind === "delete" ||
      model.job.removal.afterHours <= MAX_DECLARED_VIDEO_HOURS)
  );
}

/**
 * One video model an outside media driver offers: exactly what the video
 * seam's own models declare, within bounds the host can reserve and show.
 */
export const ExtensionVideoGenerationModel = VideoModelCapabilities.check(
  Schema.makeFilter((model) => declaresReservablePrice(model.price) && declaresBoundedClips(model)),
);
export type ExtensionVideoGenerationModel = typeof ExtensionVideoGenerationModel.Type;

const distinctModels = (models: ReadonlyArray<{ readonly modelId: string }>): boolean =>
  new Set(models.map((model) => String(model.modelId))).size === models.length;

/**
 * What a provider-driver component generates, as data: present exactly when
 * the component is a media driver rather than a harness endpoint. The host
 * reads prices only from here, so a running driver can never name its own
 * price, and the digest the person trusted covers them.
 */
export const ExtensionMediaGenerationDeclaration = Schema.Union([
  Schema.Struct({
    media: Schema.Literal("image"),
    models: Schema.Array(ExtensionImageGenerationModel).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(64),
      Schema.makeFilter(distinctModels),
    ),
  }),
  Schema.Struct({
    media: Schema.Literal("video"),
    models: Schema.Array(ExtensionVideoGenerationModel).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(64),
      Schema.makeFilter(distinctModels),
    ),
  }),
]);
export type ExtensionMediaGenerationDeclaration = typeof ExtensionMediaGenerationDeclaration.Type;

/**
 * Which host-owned media sub-ports on `MediaToolHostPort` a `media-tool`
 * component may call. The host grants no raw filesystem, shell, network, or
 * credential handles; every media operation routes through these host ports.
 */
export const ExtensionMediaToolPortCapability = Schema.Literals([
  "transcription",
  "narration",
  "image-description",
  "image-generation",
  "video-generation",
]);
export type ExtensionMediaToolPortCapability = typeof ExtensionMediaToolPortCapability.Type;

export const MAX_EXTENSION_MEDIA_TOOL_INPUT_SCHEMA_BYTES = 16 * 1024;
const MAX_MEDIA_TOOL_INPUT_SCHEMA_DEPTH = 16;

export type ExtensionMediaToolSchemaValue =
  | null
  | boolean
  | number
  | string
  | ReadonlyArray<ExtensionMediaToolSchemaValue>
  | { readonly [key: string]: ExtensionMediaToolSchemaValue };
type MediaToolSchemaObject = { readonly [key: string]: ExtensionMediaToolSchemaValue };

function isMediaToolSchemaValue(
  value: unknown,
  depth: number,
): value is ExtensionMediaToolSchemaValue {
  if (value === null || typeof value === "boolean" || typeof value === "string") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || depth > MAX_MEDIA_TOOL_INPUT_SCHEMA_DEPTH) return false;
  if (Array.isArray(value)) {
    return value.every((entry) => isMediaToolSchemaValue(entry, depth + 1));
  }
  return isMediaToolSchemaObject(value, depth);
}

function isMediaToolSchemaObject(value: object, depth: number): value is MediaToolSchemaObject {
  if (Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  return Reflect.ownKeys(value).every((key) => {
    if (typeof key !== "string" || key === "__proto__") return false;
    const descriptor = descriptors[key];
    return (
      descriptor !== undefined &&
      "value" in descriptor &&
      isMediaToolSchemaValue(descriptor.value, depth + 1)
    );
  });
}

function isExtensionMediaToolInputSchema(input: unknown): input is MediaToolSchemaObject {
  if (typeof input !== "object" || input === null || !isMediaToolSchemaObject(input, 0)) {
    return false;
  }
  if (input["type"] !== "object") return false;
  const encoded = JSON.stringify(input);
  return (
    new TextEncoder().encode(encoded).byteLength <= MAX_EXTENSION_MEDIA_TOOL_INPUT_SCHEMA_BYTES
  );
}

/** Bounded JSON Schema object (`type: "object"`, at most 16 KiB) describing a contributed media tool's input. */
export const ExtensionMediaToolInputSchema = Schema.declare(isExtensionMediaToolInputSchema);
export type ExtensionMediaToolInputSchema = typeof ExtensionMediaToolInputSchema.Type;

/** One tool declared by a `media-tool` component; the host always rewrites `name` to a host-owned provider name. */
export const ExtensionMediaToolDefinition = Schema.Struct({
  name: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(64),
    Schema.isPattern(/^[a-z][a-z0-9_-]{0,63}$/),
  ),
  description: boundedText(2048),
  inputSchema: ExtensionMediaToolInputSchema,
});
export type ExtensionMediaToolDefinition = typeof ExtensionMediaToolDefinition.Type;

/**
 * Declaration for an out-of-process third-party `media-tool` component.
 * Lists the exact host media capabilities the worker may invoke and the tool
 * metadata the host exposes before spawning any worker code.
 */
export const ExtensionMediaToolDeclaration = Schema.Struct({
  portCapabilities: Schema.Array(ExtensionMediaToolPortCapability).check(
    Schema.isMaxLength(5),
    Schema.makeFilter((values) => new Set(values).size === values.length),
  ),
  tools: Schema.Array(ExtensionMediaToolDefinition).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(8),
    Schema.makeFilter((tools) => new Set(tools.map((tool) => tool.name)).size === tools.length),
  ),
});
export type ExtensionMediaToolDeclaration = typeof ExtensionMediaToolDeclaration.Type;

export const ExtensionComponent = Schema.Struct({
  id: ExtensionComponentId,
  kind: ExtensionComponentKind,
  displayName: boundedText(128),
  description: Schema.optional(boundedText(2048)),
  declaredCapabilities: Schema.Array(ExtensionCapability).check(Schema.isMaxLength(32)),
  entryPoint: Schema.optional(entryPointReference),
  configurationReference: Schema.optional(opaqueReference),
  contentReference: Schema.optional(opaqueReference),
  skillName: Schema.optional(ExtensionSkillName),
  parentComponentId: Schema.optional(ExtensionComponentId),
  /** Present exactly when `kind` is `language-server`. */
  languageServer: Schema.optional(ExtensionLanguageServerDeclaration),
  /** Present exactly when `kind` is `debug-adapter`. */
  debugAdapter: Schema.optional(ExtensionDebugAdapterDeclaration),
  /** Present exactly for a Canvas export target. */
  canvasExport: Schema.optional(ExtensionCanvasExportDeclaration),
  /** Present for a stored cloud machine target package; omitted on bundled first-party switches. */
  cloudMachineTarget: Schema.optional(ExtensionCloudMachineTargetDeclaration),
  /** A data-only Code capability, with no executable module. */
  codeTool: Schema.optional(CodeToolContribution),
  /** Present exactly when `kind` is `theme`: colours as data, never code. */
  theme: Schema.optional(ExtensionThemeDeclaration),
  /** Present exactly when `kind` is `ground`: character-field values as data, never code. */
  ground: Schema.optional(ExtensionGroundDeclaration),
  /** Present exactly when `kind` is `home-widget`: what a section of Home shows, as data, never code. */
  homeWidget: Schema.optional(ExtensionHomeWidgetDeclaration),
  /** Present only on a `provider-driver` that generates media: its models and prices, as data. */
  mediaGeneration: Schema.optional(ExtensionMediaGenerationDeclaration),
  /** Present exactly when `kind` is `media-tool`: declared host media port capabilities and tool metadata. */
  mediaTool: Schema.optional(ExtensionMediaToolDeclaration),
});
export type ExtensionComponent = typeof ExtensionComponent.Type;

const executableKinds = new Set<ExtensionComponentKind>([
  "mcp-server",
  "hook",
  "app",
  "agent",
  "apple-development-adapter",
  "board",
  "integration",
  "provider-driver",
  "canvas-export-target",
  "desktop-provider",
  "language-server",
  "debug-adapter",
  "media-tool",
]);
const mcpChildKinds = new Set<ExtensionComponentKind>(["mcp-tool", "mcp-prompt", "mcp-resource"]);

export const ExtensionContributionPoint = Schema.Literals([
  "sidebar.destination",
  "settings.section",
  "workspace.tab",
  "thread.pane",
  "preview.viewer",
  "appearance.preset",
  "board.view",
]);
export type ExtensionContributionPoint = typeof ExtensionContributionPoint.Type;

export const ExtensionPreviewViewerKind = Schema.Literals([
  "text",
  "markdown",
  "image",
  "pdf",
  "table",
  "workbook",
  "document",
  "slides",
]);
export type ExtensionPreviewViewerKind = typeof ExtensionPreviewViewerKind.Type;

export const ExtensionBoardMode = Schema.Literals(["work", "code"]);
export type ExtensionBoardMode = typeof ExtensionBoardMode.Type;

export const ExtensionSidebarDestinationContribution = Schema.Struct({
  point: Schema.Literal("sidebar.destination"),
  componentId: ExtensionComponentId,
  destinationId: boundedToken(64),
  label: boundedText(64),
  modes: Schema.Array(OctantMode).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
  /** Optional module entry point the renderer loads to render or handle the destination. */
  entryPoint: Schema.optional(entryPointReference),
});
export type ExtensionSidebarDestinationContribution =
  typeof ExtensionSidebarDestinationContribution.Type;

export const ExtensionSettingsSectionContribution = Schema.Struct({
  point: Schema.Literal("settings.section"),
  componentId: ExtensionComponentId,
  sectionId: boundedToken(64),
  label: boundedText(64),
  scope: Schema.Literals(["app", "host", "mode", "project", "thread"]),
  keywords: boundedText(512),
  /** Optional module entry point the renderer loads for the section's panel. */
  entryPoint: Schema.optional(entryPointReference),
  description: Schema.optional(boundedText(2048)),
});
export type ExtensionSettingsSectionContribution = typeof ExtensionSettingsSectionContribution.Type;

export const ExtensionWorkspaceTabContribution = Schema.Struct({
  point: Schema.Literal("workspace.tab"),
  componentId: ExtensionComponentId,
  tabId: boundedToken(64),
  label: boundedText(64),
  modes: Schema.Array(OctantMode).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
});
export type ExtensionWorkspaceTabContribution = typeof ExtensionWorkspaceTabContribution.Type;

export const ExtensionThreadPaneContribution = Schema.Struct({
  point: Schema.Literal("thread.pane"),
  componentId: ExtensionComponentId,
  paneId: boundedToken(64),
  label: boundedText(64),
  modes: Schema.Array(OctantMode).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
});
export type ExtensionThreadPaneContribution = typeof ExtensionThreadPaneContribution.Type;

export const ExtensionPreviewViewerContribution = Schema.Struct({
  point: Schema.Literal("preview.viewer"),
  componentId: ExtensionComponentId,
  viewerId: boundedToken(64),
  label: boundedText(64),
  kinds: Schema.Array(ExtensionPreviewViewerKind).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(16),
  ),
});
export type ExtensionPreviewViewerContribution = typeof ExtensionPreviewViewerContribution.Type;

export const ExtensionAppearancePresetContribution = Schema.Struct({
  point: Schema.Literal("appearance.preset"),
  componentId: ExtensionComponentId,
  presetId: boundedToken(64),
  label: boundedText(64),
});
export type ExtensionAppearancePresetContribution =
  typeof ExtensionAppearancePresetContribution.Type;

export const ExtensionBoardViewContribution = Schema.Struct({
  point: Schema.Literal("board.view"),
  componentId: ExtensionComponentId,
  viewId: boundedToken(64),
  label: boundedText(64),
  modes: Schema.Array(ExtensionBoardMode).check(Schema.isMinLength(1), Schema.isMaxLength(2)),
});
export type ExtensionBoardViewContribution = typeof ExtensionBoardViewContribution.Type;

export const ExtensionContribution = Schema.Union([
  ExtensionSidebarDestinationContribution,
  ExtensionSettingsSectionContribution,
  ExtensionWorkspaceTabContribution,
  ExtensionThreadPaneContribution,
  ExtensionPreviewViewerContribution,
  ExtensionAppearancePresetContribution,
  ExtensionBoardViewContribution,
]);
export type ExtensionContribution = typeof ExtensionContribution.Type;

export const ExtensionPackageManifest = Schema.Struct({
  manifestVersion: ExtensionManifestVersion,
  extensionId: ToolExtensionId,
  packageId: ExtensionPackageId,
  slug: ExtensionSlug,
  displayName: boundedText(128),
  description: Schema.optional(boundedText(4096)),
  version: ExtensionPackageVersion,
  digest: ExtensionContentDigest,
  source: ExtensionSource,
  provenance: ExtensionProvenance,
  license: ExtensionLicense,
  compatibility: ExtensionCompatibility,
  declaredCapabilities: Schema.Array(ExtensionCapability).check(Schema.isMaxLength(32)),
  primaryComponentId: Schema.optional(ExtensionComponentId),
  components: Schema.Array(ExtensionComponent).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(256),
  ),
  contributions: Schema.optional(Schema.Array(ExtensionContribution).check(Schema.isMaxLength(32))),
}).check(
  Schema.makeFilter((manifest) => {
    const components = new Map(manifest.components.map((component) => [component.id, component]));
    if (components.size !== manifest.components.length) return false;
    if (manifest.primaryComponentId !== undefined && !components.has(manifest.primaryComponentId)) {
      return false;
    }
    if (
      manifest.contributions !== undefined &&
      !manifest.contributions.every((contribution) => components.has(contribution.componentId))
    ) {
      return false;
    }
    const packageCapabilities = new Set(manifest.declaredCapabilities);
    return manifest.components.every((component) => {
      if (
        component.declaredCapabilities.some((capability) => !packageCapabilities.has(capability))
      ) {
        return false;
      }
      const executable = executableKinds.has(component.kind);
      const mcpChild = mcpChildKinds.has(component.kind);
      if (component.kind === "mcp-server") {
        if (component.entryPoint === undefined && component.configurationReference === undefined) {
          return false;
        }
      } else if (component.kind === "cloud-machine-target") {
        const stored = manifest.source.kind !== "bundled";
        if (
          stored &&
          (component.entryPoint === undefined || component.cloudMachineTarget === undefined)
        ) {
          return false;
        }
        if (
          !stored &&
          (component.entryPoint !== undefined || component.cloudMachineTarget !== undefined)
        ) {
          return false;
        }
      } else if (executable !== (component.entryPoint !== undefined)) {
        return false;
      }
      if (
        component.kind !== "skill-instructions" &&
        component.kind !== "mcp-server" &&
        component.configurationReference !== undefined
      ) {
        return false;
      }
      if (component.kind !== "skill-instructions" && component.contentReference !== undefined) {
        return false;
      }
      if (component.kind !== "skill-instructions" && component.skillName !== undefined) {
        return false;
      }
      if ((component.kind === "language-server") !== (component.languageServer !== undefined)) {
        return false;
      }
      if ((component.kind === "debug-adapter") !== (component.debugAdapter !== undefined)) {
        return false;
      }
      if ((component.kind === "canvas-export-target") !== (component.canvasExport !== undefined))
        return false;
      if (component.kind !== "cloud-machine-target" && component.cloudMachineTarget !== undefined) {
        return false;
      }
      if ((component.kind === "code-tool") !== (component.codeTool !== undefined)) return false;
      if ((component.kind === "theme") !== (component.theme !== undefined)) return false;
      if (component.kind === "theme" && component.declaredCapabilities.length > 0) return false;
      if ((component.kind === "ground") !== (component.ground !== undefined)) return false;
      if (component.kind !== "provider-driver" && component.mediaGeneration !== undefined) {
        return false;
      }
      if (component.kind === "ground" && component.declaredCapabilities.length > 0) return false;
      if ((component.kind === "home-widget") !== (component.homeWidget !== undefined)) return false;
      if (component.kind === "home-widget" && component.declaredCapabilities.length > 0) {
        return false;
      }
      if ((component.kind === "media-tool") !== (component.mediaTool !== undefined)) return false;
      if (component.kind === "media-tool" && component.declaredCapabilities.length > 0) {
        return false;
      }
      if (
        component.kind === "code-tool" &&
        (component.declaredCapabilities.length !== 1 ||
          component.declaredCapabilities[0] !== "credentials")
      )
        return false;
      if (mcpChild !== (component.parentComponentId !== undefined)) return false;
      if (!mcpChild) return true;
      return components.get(component.parentComponentId!)?.kind === "mcp-server";
    });
  }),
);
export type ExtensionPackageManifest = typeof ExtensionPackageManifest.Type;

export const ExtensionActivationState = Schema.Struct({
  installed: Schema.Boolean,
  trusted: Schema.Boolean,
  pluginDesired: Schema.Boolean,
  componentDesired: Schema.Boolean,
  compatible: Schema.Boolean,
  policyAllowed: Schema.Boolean,
  quarantined: Schema.Boolean,
  draining: Schema.Boolean,
  broken: Schema.Boolean,
  unavailable: Schema.Boolean,
  interrupted: Schema.Boolean,
  waiting: Schema.Boolean,
});
export type ExtensionActivationState = typeof ExtensionActivationState.Type;

export const ExtensionBlockReason = Schema.Literals([
  "host-prohibited",
  "mode-prohibited",
  "project-prohibited",
  "thread-prohibited",
  "stale-catalog-epoch",
  "not-installed",
  "untrusted",
  "review-required",
  "plugin-disabled",
  "component-disabled",
  "superseded",
  "incompatible",
  "quarantined",
  "draining",
  "broken",
  "unavailable",
  "interrupted",
  "waiting",
]);
export type ExtensionBlockReason = typeof ExtensionBlockReason.Type;

export const ExtensionEffectiveState = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("effective") }),
  Schema.Struct({ kind: Schema.Literal("blocked"), reason: ExtensionBlockReason }),
]);
export type ExtensionEffectiveState = typeof ExtensionEffectiveState.Type;

export const ExtensionActivationScope = Schema.Struct({
  hostId: HostId,
  mode: OctantMode,
  projectId: Schema.NullOr(ProjectId),
  threadId: Schema.NullOr(GuidString),
  providerFamily: ExtensionProviderFamily,
});
export type ExtensionActivationScope = typeof ExtensionActivationScope.Type;

export const ExtensionActivationPolicyFacts = Schema.Struct({
  revision: NonNegativeInt,
  // Informational: the catalog epoch hashes what the policy allows,
  // not how many times the Project or thread changed.
  projectRevision: NonNegativeInt,
  threadRevision: NonNegativeInt,
  hostAllowed: Schema.Boolean,
  modeAllowed: Schema.Boolean,
  projectAllowed: Schema.Boolean,
  threadAllowed: Schema.Boolean,
  policyAllowed: Schema.Boolean,
});
export type ExtensionActivationPolicyFacts = typeof ExtensionActivationPolicyFacts.Type;

export const ExtensionContextContribution = Schema.Struct({
  kind: Schema.Literal("zero"),
  reason: Schema.Union([ExtensionBlockReason, Schema.Literal("not-selected")]),
});
export type ExtensionContextContribution = typeof ExtensionContextContribution.Type;

export const ExtensionDiagnostic = Schema.Struct({
  code: boundedToken(128),
  message: boundedText(1024).check(
    Schema.makeFilter(
      (message) => !message.includes("/") && !message.includes("\\") && !message.includes("\0"),
    ),
  ),
});
export type ExtensionDiagnostic = typeof ExtensionDiagnostic.Type;

export const SourceQualifiedSkill = Schema.Struct({
  qualifiedId: SourceQualifiedSkillId,
  name: boundedToken(64),
  sourceKind: ExtensionSourceKind,
  digest: ExtensionContentDigest,
  available: Schema.Boolean,
  diagnostic: Schema.optional(ExtensionDiagnostic),
});
export type SourceQualifiedSkill = typeof SourceQualifiedSkill.Type;

export const ExtensionSkillCollision = Schema.Struct({
  name: boundedToken(64),
  candidates: Schema.Array(SourceQualifiedSkillId).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(64),
  ),
});
export type ExtensionSkillCollision = typeof ExtensionSkillCollision.Type;

export const StandaloneSkillScope = Schema.Struct({
  mode: Schema.Literals(["work", "code"]),
  projectId: ProjectId,
  threadRef: opaqueReference,
});
export type StandaloneSkillScope = typeof StandaloneSkillScope.Type;

/**
 * The Project a skill found at a Project root belongs to: every thread of that
 * Project shares it, and no other Project or Chat thread sees it. It is a field
 * of its own rather than a `scope` without `threadRef`, because a client that
 * predates it requires `threadRef` in `scope` and would refuse the whole
 * snapshot, while it drops an unknown field.
 */
export const StandaloneSkillProjectScope = Schema.Struct({
  mode: Schema.Literals(["work", "code"]),
  projectId: ProjectId,
});
export type StandaloneSkillProjectScope = typeof StandaloneSkillProjectScope.Type;

export const StandaloneSkillRecord = Schema.Struct({
  skill: SourceQualifiedSkill,
  source: ExtensionSource,
  version: Schema.optional(ExtensionPackageVersion),
  displayName: boundedText(128),
  description: Schema.optional(boundedText(2048)),
  provenance: ExtensionProvenance,
  contentBytes: NonNegativeInt,
  reviewed: Schema.Boolean,
  desiredEnabled: Schema.Boolean,
  effectiveState: ExtensionEffectiveState,
  /** A skill found below a Project root, for the one thread whose directory reaches it. */
  scope: Schema.optional(StandaloneSkillScope),
  /** A skill found at a Project root. A record carries `scope` or this, never both. */
  projectScope: Schema.optional(StandaloneSkillProjectScope),
  /**
   * Raw skill instructions text, carried only for discovered/bundled skills
   * that the host has already read from disk. Trust is still enforced by the
   * activation ladder before this text reaches any provider context.
   */
  instructions: Schema.optional(Schema.String.check(Schema.isMaxLength(256 * 1024))),
  /**
   * Raw, provider-published Canvas skill contribution document, when the skill
   * ships parsed Canvas presentation metadata. Carried as an opaque value and
   * re-validated at the server trust boundary (see the Canvas skill
   * contribution loader) so a contribution never asserts its own trust and the
   * contracts package avoids a dependency cycle on the Canvas skill schema.
   */
  canvasContribution: Schema.optional(Schema.Unknown),
});
export type StandaloneSkillRecord = typeof StandaloneSkillRecord.Type;

export const ExtensionSelectionOrigin = Schema.Struct({
  kind: Schema.Literals(["draft", "turn"]),
  reference: opaqueReference,
});
export type ExtensionSelectionOrigin = typeof ExtensionSelectionOrigin.Type;

export const ExtensionSelection = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("plugin"),
    extensionId: ToolExtensionId,
    packageId: ExtensionPackageId,
    componentId: Schema.optional(ExtensionComponentId),
    packageVersion: ExtensionPackageVersion,
    packageDigest: ExtensionContentDigest,
    catalogEpoch: ExtensionCatalogEpoch,
    origin: ExtensionSelectionOrigin,
  }),
  Schema.Struct({
    kind: Schema.Literal("skill"),
    skillId: SourceQualifiedSkillId,
    packageVersion: Schema.optional(ExtensionPackageVersion),
    packageDigest: ExtensionContentDigest,
    catalogEpoch: ExtensionCatalogEpoch,
    origin: ExtensionSelectionOrigin,
  }),
]);
export type ExtensionSelection = typeof ExtensionSelection.Type;

export const ExtensionPackageState = Schema.Struct({
  extensionId: ToolExtensionId,
  packageId: ExtensionPackageId,
  slug: Schema.optional(ExtensionSlug),
  displayName: Schema.optional(boundedText(128)),
  stateVersion: AggregateVersion,
  /** Admission revision; isolated invocation observations do not revoke their own approval. */
  activationVersion: Schema.optional(AggregateVersion),
  version: ExtensionPackageVersion,
  digest: ExtensionContentDigest,
  source: ExtensionSource,
  /**
   * Present only on a package this host wrote itself for an MCP server the
   * person added in Settings, by hand or from Connectors. The installed
   * `source` reads `plugin-package` for those too, and a slug can be chosen by
   * any plugin author, so neither tells them apart; the host sets this from
   * its own record of the folders it wrote, never from the package.
   */
  addedInSettings: Schema.optional(Schema.Literal(true)),
  /** Host-verified local setup identity; never trusted from a package claim. */
  localSetupId: Schema.optional(Schema.Literal("paper")),
  compatibility: ExtensionCompatibility,
  activation: ExtensionActivationState,
  /**
   * Where the host fetched this package from when it came from an npm
   * registry: the package, the exact version, the registry, and the integrity
   * of the tarball the host checked.
   */
  npm: Schema.optional(ExtensionNpmSource),
  /**
   * A signed package's publisher keys: the one pinned for its package name
   * and source, the one that signed the selected version, and the hold when
   * they differ. Absent when neither key exists.
   */
  publisher: Schema.optional(
    Schema.Struct({
      pinned: Schema.optional(ExtensionPublisherKeyFingerprint),
      selected: Schema.optional(ExtensionPublisherKeyFingerprint),
      held: Schema.optional(ExtensionPublisherHoldReason),
    }),
  ),
  /**
   * Present while the selected version is an unsigned update the host took
   * from the source the person trusted, keeping its trust and approvals:
   * what it replaced and when. `rollbackAvailable` says the replaced version
   * is still held intact, so one command returns to it.
   */
  updated: Schema.optional(
    Schema.Struct({
      previousVersion: ExtensionPackageVersion,
      previousDigest: ExtensionContentDigest,
      at: UtcTimestamp,
      rollbackAvailable: Schema.Boolean,
    }),
  ),
  components: Schema.Array(
    Schema.Struct({
      component: ExtensionComponent,
      activation: ExtensionActivationState,
      effectiveState: ExtensionEffectiveState,
    }),
  ).check(Schema.isMaxLength(256)),
  diagnostics: Schema.Array(ExtensionDiagnostic).check(Schema.isMaxLength(128)),
});
export type ExtensionPackageState = typeof ExtensionPackageState.Type;

export const ExtensionEffectivePackageState = Schema.Struct({
  extensionId: ToolExtensionId,
  packageId: ExtensionPackageId,
  slug: Schema.optional(ExtensionSlug),
  displayName: Schema.optional(boundedText(128)),
  stateVersion: AggregateVersion,
  /** Admission revision; isolated invocation observations do not revoke their own approval. */
  activationVersion: Schema.optional(AggregateVersion),
  version: ExtensionPackageVersion,
  digest: ExtensionContentDigest,
  source: ExtensionSource,
  compatibility: ExtensionCompatibility,
  activation: ExtensionActivationState,
  components: Schema.Array(
    Schema.Struct({
      component: ExtensionComponent,
      activation: ExtensionActivationState,
      policy: ExtensionActivationPolicyFacts,
      effectiveState: ExtensionEffectiveState,
      contextContribution: ExtensionContextContribution,
    }),
  ).check(Schema.isMaxLength(256)),
  diagnostics: Schema.Array(ExtensionDiagnostic).check(Schema.isMaxLength(128)),
});
export type ExtensionEffectivePackageState = typeof ExtensionEffectivePackageState.Type;

export const decodeExtensionPackageId = Schema.decodeUnknownSync(
  ExtensionPackageId,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionComponentId = Schema.decodeUnknownSync(
  ExtensionComponentId,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionContentDigest = Schema.decodeUnknownSync(
  ExtensionContentDigest,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionPublisherKeyFingerprint = Schema.decodeUnknownSync(
  ExtensionPublisherKeyFingerprint,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionPackageManifest = Schema.decodeUnknownSync(
  ExtensionPackageManifest,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionActivationState = Schema.decodeUnknownSync(
  ExtensionActivationState,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionSelection = Schema.decodeUnknownSync(
  ExtensionSelection,
  STRICT_DECODE_OPTIONS,
);
export const decodeSourceQualifiedSkill = Schema.decodeUnknownSync(
  SourceQualifiedSkill,
  STRICT_DECODE_OPTIONS,
);
export const decodeSourceQualifiedSkillId = Schema.decodeUnknownSync(
  SourceQualifiedSkillId,
  STRICT_DECODE_OPTIONS,
);
export const decodeStandaloneSkillRecord = Schema.decodeUnknownSync(
  StandaloneSkillRecord,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionComponentQualifiedId = Schema.decodeUnknownSync(
  ExtensionComponentQualifiedId,
  STRICT_DECODE_OPTIONS,
);
