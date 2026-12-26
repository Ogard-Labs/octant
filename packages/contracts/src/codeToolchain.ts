import { Schema } from "effect";
import {
  ExtensionDebugAdapterDeclaration,
  ExtensionDebugImportType,
  ExtensionDebugRuntimeId,
  ExtensionLanguageId,
  ExtensionLanguageServerClass,
} from "./codeToolchainDeclarations";
import { ExtensionComponentQualifiedId, ExtensionContentDigest } from "./extensionIdentity";
import { GuidString, NonEmptyTrimmedString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

/** Built-in host PATH toolchain presets that Octant detects without auto-installing. */
export const CodeLanguageServerPresetId = Schema.Literals([
  "pyright",
  "rust-analyzer",
  "gopls",
  "sourcekit-lsp",
]);
export type CodeLanguageServerPresetId = typeof CodeLanguageServerPresetId.Type;

export const CodeDebugAdapterPresetId = Schema.Literals([
  "python-debugpy",
  "node-js-debug",
  "go-delve",
  "lldb-dap",
]);
export type CodeDebugAdapterPresetId = typeof CodeDebugAdapterPresetId.Type;

export const CodeToolchainPresetId = Schema.Union([
  CodeLanguageServerPresetId,
  CodeDebugAdapterPresetId,
]);
export type CodeToolchainPresetId = typeof CodeToolchainPresetId.Type;

function isAbsoluteExecutablePath(value: string): boolean {
  if (value.length === 0 || value.length > 1024 || value.includes("\0")) return false;
  const posix = value.startsWith("/") && !value.startsWith("//");
  const windows = /^[A-Za-z]:[\\/]/.test(value);
  if (!posix && !windows) return false;
  return value.split(/[\\/]/).every((segment) => segment !== "..");
}

export const CodeToolchainExecutablePath = NonEmptyTrimmedString.check(
  Schema.isMaxLength(1024),
  Schema.makeFilter(isAbsoluteExecutablePath, {
    message: "Toolchain executable path must be an absolute path.",
  }),
);
export type CodeToolchainExecutablePath = typeof CodeToolchainExecutablePath.Type;

export const CodeToolchainArg = Schema.String.check(
  Schema.isMaxLength(512),
  Schema.makeFilter((value) => !value.includes("\0")),
);

export const MAX_CUSTOM_CODE_TOOLCHAINS = 32;

export const CustomCodeLanguageServer = Schema.Struct({
  id: GuidString,
  displayName: NonEmptyTrimmedString.check(Schema.isMaxLength(128)),
  executablePath: CodeToolchainExecutablePath,
  args: Schema.Array(CodeToolchainArg).check(Schema.isMaxLength(32)),
  languages: Schema.Array(ExtensionLanguageId).check(Schema.isMinLength(1), Schema.isMaxLength(32)),
  launchClass: ExtensionLanguageServerClass,
  enabled: Schema.Boolean,
});
export type CustomCodeLanguageServer = typeof CustomCodeLanguageServer.Type;

export const CustomCodeDebugAdapter = Schema.Struct({
  id: GuidString,
  displayName: NonEmptyTrimmedString.check(Schema.isMaxLength(128)),
  executablePath: CodeToolchainExecutablePath,
  args: Schema.Array(CodeToolchainArg).check(Schema.isMaxLength(32)),
  declaration: ExtensionDebugAdapterDeclaration,
  enabled: Schema.Boolean,
});
export type CustomCodeDebugAdapter = typeof CustomCodeDebugAdapter.Type;

function uniqueIds<T extends { readonly id: string }>(entries: ReadonlyArray<T>): boolean {
  return new Set(entries.map((entry) => entry.id)).size === entries.length;
}

/**
 * Host-owner configuration for Code language servers and debug adapters
 * (Settings › Editor & terminal). Presets are detected on host PATH only when
 * present and never auto-installed; disabling a preset keeps it off.
 */
export const CodeToolchainSettings = Schema.Struct({
  disabledPresetIds: Schema.optional(
    Schema.Array(CodeToolchainPresetId).check(
      Schema.isMaxLength(16),
      Schema.makeFilter((ids) => new Set(ids).size === ids.length),
    ),
  ),
  customLanguageServers: Schema.optional(
    Schema.Array(CustomCodeLanguageServer).check(
      Schema.isMaxLength(MAX_CUSTOM_CODE_TOOLCHAINS),
      Schema.makeFilter(uniqueIds),
    ),
  ),
  customDebugAdapters: Schema.optional(
    Schema.Array(CustomCodeDebugAdapter).check(
      Schema.isMaxLength(MAX_CUSTOM_CODE_TOOLCHAINS),
      Schema.makeFilter(uniqueIds),
    ),
  ),
});
export type CodeToolchainSettings = typeof CodeToolchainSettings.Type;

export const CodeToolchainLanguageServerEntry = Schema.Struct({
  id: NonEmptyTrimmedString.check(Schema.isMaxLength(64)),
  source: Schema.Literals(["preset", "custom"]),
  displayName: NonEmptyTrimmedString.check(Schema.isMaxLength(128)),
  languages: Schema.Array(ExtensionLanguageId).check(Schema.isMinLength(1), Schema.isMaxLength(32)),
  launchClass: ExtensionLanguageServerClass,
  executablePath: Schema.optional(CodeToolchainExecutablePath),
  args: Schema.Array(CodeToolchainArg).check(Schema.isMaxLength(32)),
  available: Schema.Boolean,
  enabled: Schema.Boolean,
  binaryDigest: Schema.optional(ExtensionContentDigest),
});
export type CodeToolchainLanguageServerEntry = typeof CodeToolchainLanguageServerEntry.Type;

export const CodeToolchainDebugAdapterEntry = Schema.Struct({
  id: NonEmptyTrimmedString.check(Schema.isMaxLength(64)),
  adapterId: ExtensionComponentQualifiedId,
  source: Schema.Literals(["preset", "custom"]),
  displayName: NonEmptyTrimmedString.check(Schema.isMaxLength(128)),
  runtimes: Schema.Array(ExtensionDebugRuntimeId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(8),
  ),
  importTypes: Schema.Array(ExtensionDebugImportType).check(Schema.isMaxLength(8)),
  executablePath: Schema.optional(CodeToolchainExecutablePath),
  args: Schema.Array(CodeToolchainArg).check(Schema.isMaxLength(32)),
  available: Schema.Boolean,
  enabled: Schema.Boolean,
  binaryDigest: Schema.optional(ExtensionContentDigest),
  declaration: ExtensionDebugAdapterDeclaration,
});
export type CodeToolchainDebugAdapterEntry = typeof CodeToolchainDebugAdapterEntry.Type;

export const CodeToolchainInventory = Schema.Struct({
  bundledTypeScript: Schema.Struct({
    enabled: Schema.Boolean,
    available: Schema.Boolean,
    languages: Schema.Array(ExtensionLanguageId).check(Schema.isMaxLength(16)),
  }),
  languageServers: Schema.Array(CodeToolchainLanguageServerEntry).check(Schema.isMaxLength(64)),
  debugAdapters: Schema.Array(CodeToolchainDebugAdapterEntry).check(Schema.isMaxLength(64)),
});
export type CodeToolchainInventory = typeof CodeToolchainInventory.Type;

export const decodeCodeToolchainSettings = Schema.decodeUnknownSync(
  CodeToolchainSettings,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeToolchainInventory = Schema.decodeUnknownSync(
  CodeToolchainInventory,
  STRICT_DECODE_OPTIONS,
);
