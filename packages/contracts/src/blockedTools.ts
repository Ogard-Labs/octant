import { Schema } from "effect";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { AggregateVersion, UtcTimestamp } from "./events";
import { McpPlanServerName } from "./mcpPlanReadOnly";

/**
 * The providers whose tools a person may block in Settings › Permissions ›
 * Blocked tools: each one has a way to keep a named tool from its runtime at
 * every level (Claude Code's `disallowedTools`, OpenCode's permission deny,
 * Codex's own configuration, Pi and Oh My Pi's tool lists and Octant's approval
 * bridge, and Octant Harness's own loop, which offers only what is left).
 * A provider with no such way is not offered, rather than listed and left
 * unenforced.
 */
export const BlockableToolProvider = Schema.Literals([
  "claude",
  "codex",
  "opencode",
  "pi",
  "oh-my-pi",
  "octant-harness",
]);
export type BlockableToolProvider = typeof BlockableToolProvider.Type;

/**
 * The providers a host names in its list of blocked tools. The list is closed:
 * a client refuses a whole answer that names a provider it does not know, so a
 * provider that came later stands in a field beside the list.
 */
export const ListedToolProvider = Schema.Literals([
  "claude",
  "codex",
  "opencode",
  "pi",
  "oh-my-pi",
]);
export type ListedToolProvider = typeof ListedToolProvider.Type;

/**
 * A tool's name as the provider's runtime names it (`WebFetch`, `shell`,
 * `webfetch`, `bash`), or `server__tool` for a tool of one of the provider's
 * own MCP servers. Matched exactly when a session starts.
 */
export const BlockedToolName = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(160),
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
);
export type BlockedToolName = typeof BlockedToolName.Type;

/** One tool the person blocked for one of the listed providers on this host. */
export const BlockedTool = Schema.Struct({
  provider: ListedToolProvider,
  tool: BlockedToolName,
});
export type BlockedTool = typeof BlockedTool.Type;

/**
 * The providers whose own MCP servers Octant can keep from starting, by name,
 * in the sessions it starts and in nothing else: Claude Code reads a deny list
 * from the launch's own settings, Codex an `enabled` switch from the thread's
 * own configuration. Neither writes to the provider's files.
 */
export const SwitchableServerProvider = Schema.Literals(["claude", "codex"]);
export type SwitchableServerProvider = typeof SwitchableServerProvider.Type;

/** One of a provider's own MCP servers the person turned off for Octant on this host. */
export const ProviderServerOff = Schema.Struct({
  provider: SwitchableServerProvider,
  serverName: McpPlanServerName,
});
export type ProviderServerOff = typeof ProviderServerOff.Type;

export const BlockedToolsSettings = Schema.Struct({
  kind: Schema.Literal("blocked-tools-settings"),
  tools: Schema.Array(BlockedTool).check(Schema.isMaxLength(256)),
  /** Octant Harness's own blocked tools. Absent from a host that cannot block them yet. */
  harnessTools: Schema.optional(Schema.Array(BlockedToolName).check(Schema.isMaxLength(256))),
  /** Absent from a host that cannot turn a provider's own server off yet. */
  serversOff: Schema.optional(Schema.Array(ProviderServerOff).check(Schema.isMaxLength(256))),
  version: AggregateVersion,
  updatedAt: Schema.optional(UtcTimestamp),
});
export type BlockedToolsSettings = typeof BlockedToolsSettings.Type;

/**
 * Blocking or unblocking one tool, or turning one of a provider's own servers
 * off or on for Octant, made from the version the person read.
 */
export const BlockedToolsCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("set-provider-tool-blocked"),
    provider: BlockableToolProvider,
    tool: BlockedToolName,
    blocked: Schema.Boolean,
    expectedVersion: AggregateVersion,
  }),
  Schema.Struct({
    kind: Schema.Literal("set-provider-server-off"),
    provider: SwitchableServerProvider,
    serverName: McpPlanServerName,
    off: Schema.Boolean,
    expectedVersion: AggregateVersion,
  }),
]);
export type BlockedToolsCommand = typeof BlockedToolsCommand.Type;

export const BlockedToolsResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("blocked-tools-settings"),
    settings: BlockedToolsSettings,
  }),
  Schema.Struct({
    kind: Schema.Literal("blocked-tools-refused"),
    reason: Schema.Literals([
      "malformed",
      "stale-version",
      "unauthorized",
      "no-change",
      "unsupported",
    ]),
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type BlockedToolsResult = typeof BlockedToolsResult.Type;

export const BLOCKED_TOOLS_AGGREGATE_TYPE = "blocked-tools";
export const PROVIDER_TOOL_BLOCKED_SET = "blocked-tools.tool-set@1";
export const PROVIDER_SERVER_OFF_SET = "blocked-tools.server-set@1";

/** Journaled for every block and unblock; the actor names who changed it. */
export const ProviderToolBlockedSet = Schema.Struct({
  provider: BlockableToolProvider,
  tool: BlockedToolName,
  blocked: Schema.Boolean,
});
export type ProviderToolBlockedSet = typeof ProviderToolBlockedSet.Type;

/** Journaled when one of a provider's own servers is turned off or on for Octant. */
export const ProviderServerOffSet = Schema.Struct({
  provider: SwitchableServerProvider,
  serverName: McpPlanServerName,
  off: Schema.Boolean,
});
export type ProviderServerOffSet = typeof ProviderServerOffSet.Type;

export const decodeBlockedToolsSettings = Schema.decodeUnknownSync(
  BlockedToolsSettings,
  STRICT_DECODE_OPTIONS,
);
export const decodeBlockedToolsCommand = Schema.decodeUnknownSync(
  BlockedToolsCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeBlockedToolsResult = Schema.decodeUnknownSync(
  BlockedToolsResult,
  STRICT_DECODE_OPTIONS,
);
