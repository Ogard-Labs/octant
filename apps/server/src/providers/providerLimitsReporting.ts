import {
  isAcpAgentKind,
  type ProviderDriverKind,
  type ProviderUsageLimitsUnavailableReason,
} from "@octant/contracts";
import type { ProviderRuntimeTurnReport } from "./providerRuntimeUsageLimitsStore";

/**
 * How a runtime can disclose account limits, if at all. Settings shows this
 * so a reader knows whether to wait for a report or stop expecting one.
 *
 * - `usage-windows`: the CLI runtime narrates rolling usage windows during a
 *   turn (Claude Code, Codex app-server).
 * - `account-endpoint`: Octant reads the account's plan windows from the
 *   provider's usage endpoint or official CLI usage command with the sign-in
 *   already on the host (Devin and OpenCode Go from the sign-in the CLI saved;
 *   Mistral Vibe from the API key Settings holds; Google Antigravity personal
 *   sign-in from `agy usage --json`, falling back to any existing passive
 *   `statusLine` snapshot on older `agy` builds; Grok Build subscription and
 *   isolated accounts from `grok usage --json`). No figures means that sign-in
 *   or CLI is missing.
 * - `response-headers`: the HTTP endpoint attaches quota headers to the
 *   responses Octant already requests.
 * - `runtime-does-not-report`: the protocol has no limits channel; the
 *   limits belong to the account behind the runtime.
 * - `local-runtime`: the model runs on this computer and has no account.
 */
export type ProviderLimitsReporting =
  | "usage-windows"
  | "account-endpoint"
  | "response-headers"
  | "runtime-does-not-report"
  | "local-runtime";

export function providerLimitsReporting(kind: ProviderDriverKind): ProviderLimitsReporting {
  // The ACP protocol has no limits channel. Devin, Mistral Vibe, Google
  // Antigravity, and Grok Build differ because Octant reads their plan windows
  // directly from the account endpoint or the CLI's official `usage --json`
  // command.
  if (isAcpAgentKind(kind)) {
    if (kind === "devin" || kind === "mistral-vibe" || kind === "antigravity" || kind === "grok") {
      return "account-endpoint";
    }
    return "runtime-does-not-report";
  }
  switch (kind) {
    case "claude":
    case "codex":
      return "usage-windows";
    case "opencode":
      return "account-endpoint";
    case "openai-compatible":
    case "anthropic-compatible":
    case "azure-foundry":
      return "response-headers";
    case "ollama":
      return "local-runtime";
    case "pi":
    case "oh-my-pi":
    case "openai-image":
    case "gemini-native-image":
    case "bfl-image":
    case "ideogram-image":
    case "gemini-video":
    case "runway-video":
    case "fal-video":
    // Bedrock's Converse answers carry no quota headers.
    case "amazon-bedrock":
    case "outside-harness-endpoint":
    case "outside-image":
    case "outside-video":
    // ACP has no limits channel, and an added agent has no account endpoint.
    case "acp-agent":
      return "runtime-does-not-report";
  }
}

/**
 * The reason to show when no limit evidence exists for an enabled instance.
 * `unsupported` keeps its meaning of "can report, has not yet"; the other
 * reasons close the question instead of leaving a reader waiting.
 */
export function unavailableLimitsReason(
  kind: ProviderDriverKind,
  lastCompletedTurn: ProviderRuntimeTurnReport | undefined,
): ProviderUsageLimitsUnavailableReason {
  switch (providerLimitsReporting(kind)) {
    case "usage-windows":
      return "unsupported";
    case "account-endpoint":
      return "not-ready";
    case "response-headers":
      return lastCompletedTurn === "silent" ? "endpoint-silent" : "unsupported";
    case "runtime-does-not-report":
      return "runtime-does-not-report";
    case "local-runtime":
      return "local-runtime";
  }
}
