import type { AggregateVersion, UtcTimestamp } from "@octant/contracts/events";
import {
  acpAgentChangeCommandKind,
  acpAgentCreateCommandKind,
  OpenCodeServerUrl,
  CLAUDE_ACCOUNT_ACCENTS,
} from "@octant/contracts/providers";
import type {
  ChangeAcpAgentConfigurationCommand,
  CreateAcpAgentProviderCommand,
  ProviderRegistryCommand,
} from "@octant/contracts/provider-commands";
import {
  assignedProviderAccountDirectory,
  CLAUDE_ACCOUNT_PROFILE,
  CODEX_ACCOUNT_PROFILE,
  formatProviderAccountSignInCommand,
} from "./providerAccountProfile";
import {
  ACP_AGENT_KINDS,
  acpAgentKindOfConfiguration,
  acpAgentProfile,
  isAcpAgentKind,
} from "@octant/contracts/acp-agent-profiles";
import { gatewayDirectoryOrigin, isAzureFoundryDirectoryHost } from "./directorySignIn";
import { classifyRemoteListenerAddress } from "./remoteAccessPolicy";
import {
  DirectoryIssuer,
  DirectoryIssuerClientId,
  DirectoryResourceScope,
  type DirectoryIssuerBinding,
} from "@octant/contracts/providers";
import {
  CloudAccountId,
  CloudIamRegion,
  CloudIamStartUrl,
  CloudRoleName,
} from "@octant/contracts/providers";
import { Schema } from "effect";
import type {
  AcpAgentConfiguration,
  AcpAgentProviderInstance,
  AddedAcpAgentConfiguration,
  AddedAcpAgentProviderInstance,
  AnthropicCompatibleProviderConfiguration,
  AnthropicCompatibleProviderInstance,
  AzureFoundryProviderConfiguration,
  DirectoryBinding,
  AzureFoundryProviderInstance,
  AmazonBedrockProviderConfiguration,
  AmazonBedrockProviderInstance,
  BflImageProviderConfiguration,
  BflImageProviderInstance,
  ClaudeAccountAccent,
  ClaudeAuthentication,
  ClaudeProviderConfiguration,
  ClaudeProviderInstance,
  CodexProviderConfiguration,
  CodexProviderInstance,
  GeminiImageAspectRatio,
  GeminiImageProviderConfiguration,
  GeminiImageProviderInstance,
  GeminiVideoProviderConfiguration,
  GeminiVideoProviderInstance,
  RunwayVideoProviderConfiguration,
  RunwayVideoProviderInstance,
  FalVideoProviderConfiguration,
  FalVideoProviderInstance,
  GeminiImageResolution,
  IdeogramImageProviderConfiguration,
  IdeogramImageProviderInstance,
  OllamaProviderConfiguration,
  OllamaProviderInstance,
  OpenAiImageProviderConfiguration,
  OpenAiImageProviderInstance,
  OpenAiImageQuality,
  OpenAiImageSize,
  PermissionPersistence,
  PiProviderConfiguration,
  PiProviderInstance,
  OhMyPiProviderInstance,
  OhMyPiProviderConfiguration,
  OpenAiCompatibleProviderConfiguration,
  OpenAiCompatibleProviderInstance,
  ProviderDefaults,
  ProviderDataTags,
  ProviderDriverKind,
  ProviderInstance,
  ProviderInstanceId,
  ProviderModelId,
  ProviderModel,
  OpenCodeProviderInstance,
  OutsideHarnessEndpointProviderConfiguration,
  OutsideHarnessEndpointProviderInstance,
  OutsideDriverProviderInstance,
  OutsideImageProviderConfiguration,
  OutsideImageProviderInstance,
  OutsideProviderDriverReference,
  OutsideVideoProviderConfiguration,
  OutsideVideoProviderInstance,
} from "@octant/contracts/providers";

export type ProviderPolicyRejectionCode =
  | "active-sessions"
  | "disabled-provider"
  | "invalid-authentication"
  | "invalid-binary-path"
  | "invalid-configuration"
  | "invalid-version"
  | "invalid-base-url"
  | "invalid-model-id"
  | "invalid-model-ids"
  | "invalid-name"
  | "invalid-config-directory"
  | "invalid-accent"
  | "invalid-timestamp"
  | "name-conflict";

export class ProviderPolicyRejected extends Error {
  override readonly name = "ProviderPolicyRejected";

  constructor(
    readonly code: ProviderPolicyRejectionCode,
    message: string,
  ) {
    super(message);
  }
}

function reject(code: ProviderPolicyRejectionCode, message: string): never {
  throw new ProviderPolicyRejected(code, message);
}

export function isImageProfileDriverKind(
  driverKind: ProviderDriverKind,
): driverKind is
  | "openai-image"
  | "gemini-native-image"
  | "bfl-image"
  | "ideogram-image"
  | "outside-image" {
  return (
    driverKind === "openai-image" ||
    driverKind === "gemini-native-image" ||
    driverKind === "bfl-image" ||
    driverKind === "ideogram-image" ||
    driverKind === "outside-image"
  );
}

/**
 * Video profiles: like image profiles they are never a turn driver, and they
 * reach the host only through the video seam's capability-scoped ports.
 */
export function isVideoProfileDriverKind(
  driverKind: ProviderDriverKind,
): driverKind is "gemini-video" | "runway-video" | "fal-video" | "outside-video" {
  return (
    driverKind === "gemini-video" ||
    driverKind === "runway-video" ||
    driverKind === "fal-video" ||
    driverKind === "outside-video"
  );
}

/** A media profile, image or video: one that generates media and cannot start a turn. */
export function isMediaProfileDriverKind(driverKind: ProviderDriverKind): boolean {
  return isImageProfileDriverKind(driverKind) || isVideoProfileDriverKind(driverKind);
}

/**
 * Verified provider-owned self-update argv from the official CLI docs and the
 * binaries' own help output. Gemini CLI has no documented update subcommand
 * (installs via npm; /upgrade is a billing-tier action), so it stays
 * unavailable. OpenCode is updated on the managed tool channel instead, so a
 * provider-owned upgrade is not offered: that command would replace a binary
 * outside Octant's managed location.
 */
const PROVIDER_CLI_UPDATE_COMMANDS: Partial<Record<ProviderDriverKind, ReadonlyArray<string>>> = {
  codex: ["update"],
  claude: ["update"],
};

/** Returns the provider-owned update command, when the CLI documents one. */
export function providerCliUpdateArgs(
  driverKind: ProviderDriverKind,
): ReadonlyArray<string> | undefined {
  return isAcpAgentKind(driverKind)
    ? acpAgentProfile(driverKind).cliUpdateArgs
    : PROVIDER_CLI_UPDATE_COMMANDS[driverKind];
}

/**
 * How a missing provider CLI is installed: the host fetches the
 * maker's installer script from this address over HTTPS, writes it to a fresh
 * file, and runs that file with the program and arguments here, never
 * through a shell command string. Codex's script is told not to prompt
 * (`CODEX_NON_INTERACTIVE`). None needs Node or npm.
 */
export interface ProviderCliInstallPlan {
  readonly scriptUrl: string;
  /** A program found on `PATH` that runs the script file. */
  readonly program: "bash" | "sh" | "powershell.exe";
  /** The arguments before the script file's path, which is always last. */
  readonly argsBeforeScript: ReadonlyArray<string>;
  readonly scriptExtension: ".sh" | ".ps1";
  readonly environment: Readonly<Record<string, string>>;
}

const WINDOWS_SCRIPT_ARGS = [
  "-NoProfile",
  "-NonInteractive",
  "-ExecutionPolicy",
  "Bypass",
  "-File",
];

export function providerCliInstallPlan(
  driverKind: ProviderDriverKind,
  platform: string,
): ProviderCliInstallPlan | undefined {
  if (driverKind !== "claude" && driverKind !== "codex" && driverKind !== "antigravity")
    return undefined;
  const windows = platform === "win32";
  const base = {
    claude: "https://claude.ai/install",
    codex: "https://chatgpt.com/codex/install",
    antigravity: "https://antigravity.google/cli/install",
  }[driverKind];
  return {
    scriptUrl: `${base}${windows ? ".ps1" : ".sh"}`,
    program: windows ? "powershell.exe" : driverKind === "codex" ? "sh" : "bash",
    argsBeforeScript: windows ? WINDOWS_SCRIPT_ARGS : [],
    scriptExtension: windows ? ".ps1" : ".sh",
    environment: driverKind === "codex" ? { CODEX_NON_INTERACTIVE: "1" } : {},
  };
}

/**
 * The npm package whose `latest` dist-tag names the newest release of a CLI that
 * Octant can already update. Only a CLI whose official distribution is that
 * package is listed; any other CLI has no check and shows no "update available".
 */
const PROVIDER_LATEST_VERSION_NPM_PACKAGES: Partial<Record<ProviderDriverKind, string>> = {
  codex: "@openai/codex",
  claude: "@anthropic-ai/claude-code",
  grok: "@xai-official/grok",
  copilot: "@github/copilot",
  cline: "cline",
};

export function providerLatestVersionNpmPackage(
  driverKind: ProviderDriverKind,
): string | undefined {
  return supportsProviderCliUpdate(driverKind)
    ? PROVIDER_LATEST_VERSION_NPM_PACKAGES[driverKind]
    : undefined;
}

/** Whether `latest` is a strictly newer release than `installed`; false when either is not major.minor.patch. */
export function isNewerProviderRelease(latest: string, installed: string): boolean {
  const parse = (value: string) => {
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value.trim());
    return match === null ? undefined : [Number(match[1]), Number(match[2]), Number(match[3])];
  };
  const next = parse(latest);
  const current = parse(installed);
  if (next === undefined || current === undefined) return false;
  for (let index = 0; index < 3; index += 1) {
    const difference = (next[index] ?? 0) - (current[index] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/**
 * Whether a runtime's reported version is at least `floor`, as a release:
 * a prerelease such as `2.1.330-beta.1` predates `2.1.330`, while
 * `2.1.331-beta.1` is newer than `2.1.330`. Shared by drivers and Settings UI.
 */
export function isAtLeastProviderRelease(
  version: string,
  floor: readonly [number, number, number],
): boolean {
  const match = /^(\d+)\.(\d+)\.(\d+)(-)?/.exec(version.trim());
  if (match === null) return false;
  const core = [Number(match[1]), Number(match[2]), Number(match[3])];
  for (const [index, part] of core.entries()) {
    const floorPart = floor[index] ?? 0;
    if (part !== floorPart) return part > floorPart;
  }
  return match[4] === undefined;
}

export function supportsProviderCliUpdate(driverKind: ProviderDriverKind): boolean {
  return providerCliUpdateArgs(driverKind) !== undefined;
}

/**
 * The agent runtimes "Locate binary" can point at an executable the person
 * picked: every runtime whose configuration names a binary and whose version
 * probe the host can run to check the pick. An ACP agent with no version flag
 * (GLM Agent: run bare, it starts and waits on stdin) is left out, because the
 * host could never accept a picked file.
 */
const LOCATABLE_RUNTIME_DRIVER_KINDS: ReadonlySet<ProviderDriverKind> = new Set([
  "codex",
  "opencode",
  "claude",
  "pi",
  "oh-my-pi",
  ...ACP_AGENT_KINDS.filter((kind) => acpAgentProfile(kind).versionProbeArgs.length > 0),
]);

export function canLocateRuntimeBinary(driverKind: ProviderDriverKind): boolean {
  return LOCATABLE_RUNTIME_DRIVER_KINDS.has(driverKind);
}

/**
 * The providers Octant drives with its own agent loop. They are inference
 * transports only: every tool they are offered is app-managed and every call
 * passes the server's authority choke point before it runs. The outside family
 * is one of them by construction: an outside driver supplies only a transport
 * through the harness endpoint port, so it is held to the same verified-model
 * tool reach as a bundled endpoint, never more.
 */
export function isNativeHarnessDriverKind(
  driverKind: ProviderDriverKind,
): driverKind is
  | "openai-compatible"
  | "anthropic-compatible"
  | "azure-foundry"
  | "amazon-bedrock"
  | "ollama"
  | "outside-harness-endpoint" {
  return (
    driverKind === "openai-compatible" ||
    driverKind === "anthropic-compatible" ||
    driverKind === "azure-foundry" ||
    driverKind === "amazon-bedrock" ||
    driverKind === "ollama" ||
    driverKind === "outside-harness-endpoint"
  );
}

/**
 * Whether the provider keeps a thread's conversation in its own session, so a
 * follow-up must resume that session rather than replay history the host
 * holds. Mirrors each driver's `conversationOwnership`, which the server's
 * driver factory test pins: Chat and Work refuse a follow-up that moves a
 * thread between the two kinds, and a picker that offered the move led to that
 * refusal.
 */
export function providerKeepsConversation(driverKind: ProviderDriverKind): boolean {
  return !(isNativeHarnessDriverKind(driverKind) || isMediaProfileDriverKind(driverKind));
}

/**
 * Whether the provider's own session can be copied to another account of the
 * same provider, so a thread moved between the two may keep it. The host's
 * account session carrier keeps the text handoff for every provider this does
 * not name, and the server's driver factory test pins that each one it names
 * builds a driver that can carry a session. A window that told the person
 * their session might come along for any other provider promised a copy the
 * host never tries.
 */
export function providerCopiesSessionBetweenAccounts(driverKind: ProviderDriverKind): boolean {
  return driverKind === "claude";
}

/**
 * Whether two instances of this driver are accounts of one provider, which
 * list the same models under the same names. An endpoint driver
 * (`openai-compatible` and its kind) and an added ACP agent share only the
 * driver: each instance is a service of its own, and a model id one of them
 * names says nothing about the same id on another.
 */
export function providerInstancesAreAccounts(driverKind: ProviderDriverKind): boolean {
  return providerKeepsConversation(driverKind) && driverKind !== "acp-agent";
}

function nextVersion(version: AggregateVersion): AggregateVersion {
  return (version + 1) as AggregateVersion;
}

function normalizeName(
  name: string,
  existingInstances: ReadonlyArray<ProviderInstance>,
  currentInstanceId?: ProviderInstanceId,
): string {
  const normalized = name.trim();
  if (normalized.length === 0) reject("invalid-name", "Provider name cannot be empty.");
  const folded = normalized.toLowerCase();
  if (
    existingInstances.some(
      (instance) =>
        instance.id !== currentInstanceId && instance.displayName.trim().toLowerCase() === folded,
    )
  ) {
    reject("name-conflict", "Provider names must be unique.");
  }
  return normalized;
}

function normalizeBinaryPath(binaryPath: string): string {
  const normalized = binaryPath.trim();
  if (!normalized.startsWith("/")) {
    reject("invalid-binary-path", "Provider binary path must be absolute.");
  }
  return normalized;
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  const ipv4Parts = /^127(?:\.\d{1,3}){3}$/.test(normalized)
    ? normalized.split(".").map(Number)
    : [];
  return (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "[::1]" ||
    (ipv4Parts.length === 4 && ipv4Parts.every((part) => part <= 255))
  );
}

/**
 * Whether a compatible endpoint's host is this computer, the one place its
 * address may use plain HTTP. Shared so a form refuses an address by this
 * rule and never by a stricter one of its own.
 */
export const isEndpointLoopbackHostname: (hostname: string) => boolean = isLoopbackHostname;

export function normalizeOpenAiCompatibleBaseUrl(baseUrl: string): string {
  const normalized = baseUrl.trim();
  if (normalized.includes("?") || normalized.includes("#")) {
    reject("invalid-base-url", "Provider base URL cannot include query or fragment delimiters.");
  }
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    return reject("invalid-base-url", "Provider base URL is invalid.");
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    reject("invalid-base-url", "Provider base URL cannot include credentials, query, or fragment.");
  }
  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && isLoopbackHostname(url.hostname))
  ) {
    reject("invalid-base-url", "Provider base URL must use HTTPS or loopback HTTP.");
  }
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url.toString();
}

// Use one route for the normalized endpoint. Protocol fallback could submit
// the same private history a second time after an ambiguous response.
export function resolveToolsOffDirectRoute(
  config: OpenAiCompatibleProviderConfiguration | AnthropicCompatibleProviderConfiguration,
  url: URL,
) {
  const gemini = url.hostname === "generativelanguage.googleapis.com";
  const protocol =
    config.kind === "anthropic-compatible-http"
      ? "messages"
      : config.protocol !== "auto"
        ? config.protocol
        : url.origin === "https://api.openai.com"
          ? "responses"
          : "chat-completions";
  if (gemini && (protocol !== "chat-completions" || url.pathname !== "/v1beta/openai/")) {
    return {
      status: "unsupported",
      message: "Choose Gemini's OpenAI-compatible endpoint with Chat Completions for Tools off.",
    } as const;
  }
  return { status: "ready", protocol, gemini } as const;
}

/** Input to the Tools off thread's existing destination digest. Never persist the URL. */
export function toolsOffDirectDestination(
  instance: OpenAiCompatibleProviderInstance | AnthropicCompatibleProviderInstance,
  normalizedBaseUrl: string,
  protocol: string,
): string {
  const config = instance.configuration;
  return JSON.stringify([
    instance.id,
    config.kind,
    normalizedBaseUrl,
    protocol,
    config.authentication,
    config.kind === "anthropic-compatible-http" ? config.protocolVersion : null,
  ]);
}

function normalizeManualModelIds(modelIds: ReadonlyArray<string>): ReadonlyArray<string> {
  const normalized = modelIds.map((modelId) => modelId.trim());
  if (normalized.some((modelId) => modelId.length === 0)) {
    reject("invalid-model-id", "Manual model IDs cannot be empty.");
  }
  return [...new Set(normalized)];
}

/**
 * A gateway's organization sign-in: its own issuer, the public client it
 * registered there, and the one scope the gateway requires. Present exactly
 * for `directory-oauth`.
 */
interface GatewayDirectoryInput {
  readonly issuer: string;
  readonly clientId: string;
  readonly scope: string;
}

export interface OpenAiCompatibleConfigurationInput {
  readonly kind: OpenAiCompatibleProviderConfiguration["kind"];
  readonly baseUrl: string;
  readonly authentication: OpenAiCompatibleProviderConfiguration["authentication"];
  readonly protocol: OpenAiCompatibleProviderConfiguration["protocol"];
  readonly manualModelIds: ReadonlyArray<string>;
  readonly oauthDescriptorId?: string | undefined;
  readonly directory?: GatewayDirectoryInput;
}

function normalizeOpenAiCompatibleConfiguration(
  configuration: OpenAiCompatibleConfigurationInput,
): OpenAiCompatibleProviderConfiguration {
  const baseUrl = normalizeOpenAiCompatibleBaseUrl(configuration.baseUrl);
  const hostname = new URL(baseUrl).hostname;
  if (configuration.authentication === "none" && !isLoopbackHostname(hostname)) {
    reject("invalid-authentication", "Unauthenticated providers must use a loopback endpoint.");
  }
  const shared = {
    kind: configuration.kind,
    baseUrl,
    protocol: configuration.protocol,
    manualModelIds: normalizeManualModelIds(
      configuration.manualModelIds,
    ) as OpenAiCompatibleProviderConfiguration["manualModelIds"],
  };
  if (configuration.authentication === "directory-oauth") {
    return {
      ...shared,
      authentication: "directory-oauth",
      directory: gatewayDirectoryBinding(baseUrl, configuration),
    };
  }
  if (configuration.directory !== undefined) {
    reject("invalid-authentication", "Only an organization sign-in names an issuer.");
  }
  return {
    ...shared,
    authentication: configuration.authentication,
    ...(configuration.oauthDescriptorId === undefined
      ? {}
      : { oauthDescriptorId: configuration.oauthDescriptorId }),
  };
}

export interface AnthropicCompatibleConfigurationInput {
  readonly kind: AnthropicCompatibleProviderConfiguration["kind"];
  readonly baseUrl: string;
  readonly authentication: AnthropicCompatibleProviderConfiguration["authentication"];
  readonly protocol: AnthropicCompatibleProviderConfiguration["protocol"];
  readonly protocolVersion: string;
  readonly manualModelIds: ReadonlyArray<string>;
  readonly oauthDescriptorId?: string | undefined;
  readonly directory?: GatewayDirectoryInput;
}

function normalizeAnthropicCompatibleConfiguration(
  configuration: AnthropicCompatibleConfigurationInput,
): AnthropicCompatibleProviderConfiguration {
  const baseUrl = normalizeOpenAiCompatibleBaseUrl(configuration.baseUrl);
  const hostname = new URL(baseUrl).hostname;
  if (configuration.authentication === "none" && !isLoopbackHostname(hostname)) {
    reject("invalid-authentication", "Unauthenticated providers must use a loopback endpoint.");
  }
  const protocolVersion = configuration.protocolVersion.trim();
  if (protocolVersion.length === 0) {
    reject("invalid-base-url", "Anthropic protocol version cannot be empty.");
  }
  const shared = {
    kind: configuration.kind,
    baseUrl,
    protocol: configuration.protocol,
    protocolVersion: protocolVersion as AnthropicCompatibleProviderConfiguration["protocolVersion"],
    manualModelIds: normalizeManualModelIds(
      configuration.manualModelIds,
    ) as AnthropicCompatibleProviderConfiguration["manualModelIds"],
  };
  if (configuration.authentication === "directory-oauth") {
    return {
      ...shared,
      authentication: "directory-oauth",
      directory: gatewayDirectoryBinding(baseUrl, configuration),
    };
  }
  if (configuration.directory !== undefined) {
    reject("invalid-authentication", "Only an organization sign-in names an issuer.");
  }
  return {
    ...shared,
    authentication: configuration.authentication,
    ...(configuration.oauthDescriptorId === undefined
      ? {}
      : { oauthDescriptorId: configuration.oauthDescriptorId }),
  };
}

/**
 * A gateway sign-in's issuer, client, and scope, refused unless the issuer
 * is an https address an identity token can name exactly, the client is a
 * plain id, and the scope is one resource scope. The gateway's own address
 * must be https: its bearer never travels in the clear, even to loopback. A
 * catalog subscription sign-in cannot ride along.
 */
function gatewayDirectoryBinding(
  baseUrl: string,
  configuration: {
    readonly directory?: GatewayDirectoryInput;
    readonly oauthDescriptorId?: string | undefined;
  },
): DirectoryIssuerBinding {
  const directory = configuration.directory;
  if (directory === undefined || !Schema.is(DirectoryIssuer)(directory.issuer)) {
    return reject(
      "invalid-authentication",
      "Organization sign-in needs your organization's issuer: the https address its sign-in tokens name.",
    );
  }
  const { issuer, clientId, scope } = directory;
  if (!Schema.is(DirectoryIssuerClientId)(clientId)) {
    return reject(
      "invalid-authentication",
      "Organization sign-in needs the client ID your organization registered for Octant: letters, digits, '.', '_', '~', or '-'.",
    );
  }
  if (!Schema.is(DirectoryResourceScope)(scope)) {
    return reject(
      "invalid-authentication",
      "Organization sign-in needs the one scope your gateway requires, such as gateway.models; not openid, profile, offline_access, or email.",
    );
  }
  if (gatewayDirectoryOrigin(baseUrl) === undefined) {
    reject("invalid-base-url", "Organization sign-in needs an HTTPS gateway address.");
  }
  if (configuration.oauthDescriptorId !== undefined) {
    reject("invalid-authentication", "An organization sign-in is not also a subscription sign-in.");
  }
  return { issuer, clientId, scope };
}

/**
 * The issuer is where the person types their password, so it is fixed when a
 * gateway is created: an endpoint created with one never names another, and
 * an endpoint that does not sign in with its organization never starts to.
 * The client, scope, and address may change; the server then drops the
 * grant, and the person signs in again.
 */
function keepGatewayIssuer(
  current: OpenAiCompatibleProviderConfiguration | AnthropicCompatibleProviderConfiguration,
  next: OpenAiCompatibleProviderConfiguration | AnthropicCompatibleProviderConfiguration,
): void {
  const before =
    current.authentication === "directory-oauth" ? String(current.directory.issuer) : undefined;
  const after =
    next.authentication === "directory-oauth" ? String(next.directory.issuer) : undefined;
  if (before !== after) {
    reject(
      "invalid-authentication",
      "An organization sign-in's issuer is fixed when the endpoint is created. Add a new endpoint to sign in another way.",
    );
  }
}

export interface AzureFoundryConfigurationInput {
  readonly kind: AzureFoundryProviderConfiguration["kind"];
  readonly baseUrl: string;
  readonly authentication: AzureFoundryProviderConfiguration["authentication"];
  readonly protocol: AzureFoundryProviderConfiguration["protocol"];
  readonly manualModelIds: ReadonlyArray<string>;
  /** The organization's tenant and client; present exactly for `directory-oauth`. */
  readonly directory?: { readonly tenantId: string; readonly clientId: string };
  /** Whether the host-local command may sign this organization sign-in in with a device code. */
  readonly deviceCodeSignIn?: boolean | undefined;
}

const DIRECTORY_GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * A directory sign-in's tenant and client, refused unless each is a lowercase
 * GUID and the address lies under the Foundry host list: a typo or a crafted
 * address must not become a place a directory bearer is sent.
 */
function azureFoundryDirectoryBinding(
  baseUrl: string,
  directory: AzureFoundryConfigurationInput["directory"],
): DirectoryBinding {
  if (
    directory === undefined ||
    !DIRECTORY_GUID.test(directory.tenantId) ||
    !DIRECTORY_GUID.test(directory.clientId)
  ) {
    reject(
      "invalid-authentication",
      "Organization sign-in needs your directory's tenant ID and the application (client) ID your organization registered, each a GUID.",
    );
  }
  if (!isAzureFoundryDirectoryHost(baseUrl)) {
    reject(
      "invalid-base-url",
      "Organization sign-in works only with an Azure AI Foundry address under openai.azure.com, services.ai.azure.com, or cognitiveservices.azure.com.",
    );
  }
  return {
    tenantId: directory.tenantId as DirectoryBinding["tenantId"],
    clientId: directory.clientId as DirectoryBinding["clientId"],
  };
}

function normalizeAzureFoundryConfiguration(
  configuration: AzureFoundryConfigurationInput,
): AzureFoundryProviderConfiguration {
  const baseUrl = normalizeOpenAiCompatibleBaseUrl(configuration.baseUrl);
  const url = new URL(baseUrl);
  // Foundry reuses the OpenAI-compatible wire adapter against its documented
  // /openai/v1/ endpoint. Require that explicit path so a malformed resource
  // URL is rejected up front with an actionable error instead of routing
  // generic OpenAI requests at an unrelated Azure management path.
  if (!url.pathname.endsWith("/openai/v1/")) {
    reject("invalid-base-url", "Azure AI Foundry base URL must end with the /openai/v1/ path.");
  }
  if (
    configuration.authentication !== "api-key" &&
    configuration.authentication !== "directory-oauth"
  ) {
    reject(
      "invalid-authentication",
      "Azure AI Foundry signs in with an API key or an organization account.",
    );
  }
  // An API-key instance carries no directory binding: one left from an
  // earlier sign-in would read as a sign-in the instance no longer uses.
  if (configuration.authentication === "api-key" && configuration.directory !== undefined) {
    reject("invalid-authentication", "An API-key endpoint does not name a directory tenant.");
  }
  if (configuration.authentication === "api-key" && configuration.deviceCodeSignIn === true) {
    reject(
      "invalid-authentication",
      "Signing in with a device code needs an organization account; an API-key endpoint has no sign-in.",
    );
  }
  const manualModelIds = normalizeManualModelIds(
    configuration.manualModelIds,
  ) as AzureFoundryProviderConfiguration["manualModelIds"];
  // Foundry deployments are exposed as manual model IDs and the driver sends
  // the selected modelId as the v1 request model. An empty list leaves the
  // profile with no usable deployment and lets non-deployment catalog IDs leak
  // into Chat/Code selection, so reject it before saving.
  if (manualModelIds.length === 0) {
    reject("invalid-model-ids", "Azure AI Foundry requires at least one deployment ID.");
  }
  const shared = {
    kind: configuration.kind,
    baseUrl,
    protocol: configuration.protocol,
    manualModelIds,
  };
  if (configuration.authentication === "directory-oauth") {
    return {
      ...shared,
      authentication: "directory-oauth",
      directory: azureFoundryDirectoryBinding(baseUrl, configuration.directory),
      // Off is the absence of the opt-in, so one spelling reaches the journal.
      ...(configuration.deviceCodeSignIn === true ? { deviceCodeSignIn: true } : {}),
    };
  }
  return { ...shared, authentication: "api-key" };
}

export interface AmazonBedrockConfigurationInput {
  readonly kind: AmazonBedrockProviderConfiguration["kind"];
  readonly region: string;
  readonly authentication: AmazonBedrockProviderConfiguration["authentication"];
  readonly cloudIam: {
    readonly startUrl: string;
    readonly ssoRegion: string;
    readonly accountId: string;
    readonly roleName: string;
  };
  readonly manualModelIds: ReadonlyArray<string>;
}

// A Bedrock model, inference profile, or their ARN. The driver percent-encodes
// the id into the request path; anything else names no model Bedrock serves.
const BEDROCK_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/;

/**
 * Bedrock signs in only with the organization's single sign-on and its
 * temporary credentials (`cloud-iam`); a Bedrock API key belongs on an
 * OpenAI-compatible instance. The region picks the one host requests go to,
 * so the configuration names no address at all.
 */
function normalizeAmazonBedrockConfiguration(
  configuration: AmazonBedrockConfigurationInput,
): AmazonBedrockProviderConfiguration {
  if (configuration.authentication !== "cloud-iam") {
    reject(
      "invalid-authentication",
      "Amazon Bedrock signs in with your organization's single sign-on.",
    );
  }
  const region = configuration.region.trim();
  if (!Schema.is(CloudIamRegion)(region)) {
    reject("invalid-base-url", "Choose an Amazon Bedrock region such as us-east-1.");
  }
  const startUrl = stripTrailingSlashes(configuration.cloudIam.startUrl.trim());
  const ssoRegion = configuration.cloudIam.ssoRegion.trim();
  const accountId = configuration.cloudIam.accountId.trim();
  const roleName = configuration.cloudIam.roleName.trim();
  if (!Schema.is(CloudIamStartUrl)(startUrl) || !Schema.is(CloudIamRegion)(ssoRegion)) {
    reject(
      "invalid-authentication",
      "Single sign-on needs your organization's access portal URL (https://<name>.awsapps.com/start) and the region it runs in.",
    );
  }
  if (!Schema.is(CloudAccountId)(accountId) || !Schema.is(CloudRoleName)(roleName)) {
    reject(
      "invalid-authentication",
      "Single sign-on needs the 12-digit account ID and the role (permission set) name to use.",
    );
  }
  const manualModelIds = normalizeManualModelIds(configuration.manualModelIds);
  if (manualModelIds.length === 0 || manualModelIds.length > 64) {
    reject("invalid-model-ids", "Amazon Bedrock needs between 1 and 64 model IDs.");
  }
  if (!manualModelIds.every((modelId) => BEDROCK_MODEL_ID.test(modelId))) {
    reject("invalid-model-id", "A Bedrock model ID, inference profile ID, or ARN is expected.");
  }
  return {
    kind: configuration.kind,
    region,
    authentication: "cloud-iam",
    cloudIam: { startUrl, ssoRegion, accountId, roleName },
    manualModelIds: manualModelIds as AmazonBedrockProviderConfiguration["manualModelIds"],
  };
}

interface CreateProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly binaryPath: string;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
  readonly enabled?: boolean;
}

function normalizeProviderCreation(input: CreateProviderInput, external = false) {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    binaryPath: external ? "" : normalizeBinaryPath(input.binaryPath),
    enabled: input.enabled ?? true,
    environmentPolicy: "inherit-host" as const,
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

export interface ClaudeConfigurationInput {
  readonly kind: ClaudeProviderConfiguration["kind"];
  readonly binaryPath: string;
  readonly authentication: ClaudeAuthentication;
  readonly gatewayBaseUrl?: string | undefined;
  readonly configDirectory?: string | undefined;
  readonly accent?: ClaudeAccountAccent | undefined;
}

/**
 * Whether a Claude account signs in with a credential the host keeps for it:
 * an API key or a gateway token. Both live in the host credential store and
 * reach the runtime only through the account's own launch environment.
 */
export function claudeAccountUsesStoredKey(authentication: ClaudeAuthentication): boolean {
  return authentication !== "subscription";
}

/** Closed accent set mirrored from the contract so Settings can list it. */
export const CLAUDE_ACCOUNT_ACCENT_VALUES: ReadonlyArray<ClaudeAccountAccent> =
  CLAUDE_ACCOUNT_ACCENTS;

/**
 * Directory Claude owns for an additional account. The first/default instance
 * omits this and keeps Claude's usual `~/.claude` (or host `CLAUDE_CONFIG_DIR`).
 */
export function assignedClaudeAccountConfigDirectory(
  homeDirectory: string,
  instanceId: ProviderInstanceId,
): string {
  const home = stripTrailingSlashes(homeDirectory.trim());
  if (!isPosixAbsolutePath(home)) {
    reject("invalid-config-directory", "Claude account home must be an absolute directory.");
  }
  return assignedProviderAccountDirectory(CLAUDE_ACCOUNT_PROFILE, home, instanceId);
}

export function assignedCodexHome(homeDirectory: string, instanceId: ProviderInstanceId): string {
  const home = stripTrailingSlashes(homeDirectory.trim());
  if (!isPosixAbsolutePath(home)) {
    reject("invalid-config-directory", "Codex account home must be an absolute directory.");
  }
  return assignedProviderAccountDirectory(CODEX_ACCOUNT_PROFILE, home, instanceId);
}

/**
 * The directory a Claude account launches with, or `undefined` for the host
 * profile. An API-key or gateway account always has its assigned leaf, including one
 * stored before accounts carried a directory: the probe, the launch, resume
 * lookup and usage history must all name the same folder for it.
 */
export function effectiveClaudeAccountConfigDirectory(
  instance: Extract<ProviderInstance, { readonly driverKind: "claude" }>,
  homeDirectory: string,
): string | undefined {
  if (instance.configuration.configDirectory !== undefined) {
    return instance.configuration.configDirectory;
  }
  return claudeAccountUsesStoredKey(instance.configuration.authentication)
    ? assignedClaudeAccountConfigDirectory(homeDirectory, instance.id)
    : undefined;
}

export function formatClaudeAuthLoginCommand(input: {
  readonly binaryPath: string;
  readonly configDirectory?: string;
}): string {
  return formatProviderAccountSignInCommand({
    profile: CLAUDE_ACCOUNT_PROFILE,
    binaryPath: normalizeBinaryPath(input.binaryPath),
    ...(input.configDirectory === undefined ? {} : { stateDirectory: input.configDirectory }),
  });
}

/** Linear scan. A `/+$` replace is polynomial in the trailing slashes. */
function stripTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path.charAt(end - 1) === "/") {
    end -= 1;
  }
  return path.slice(0, end);
}

function isPosixAbsolutePath(path: string): boolean {
  return path.startsWith("/");
}

function pathBasename(path: string): string {
  const trimmed = stripTrailingSlashes(path);
  const slash = trimmed.lastIndexOf("/");
  return slash === -1 ? trimmed : trimmed.slice(slash + 1);
}

function normalizeClaudeConfigDirectory(path: string | undefined): string | undefined {
  if (path === undefined) return undefined;
  const normalized = path.trim();
  if (normalized.length === 0) return undefined;
  if (!isPosixAbsolutePath(normalized)) {
    reject("invalid-config-directory", "Claude config directory must be an absolute path.");
  }
  if (pathBasename(normalized) === ".credentials.json") {
    reject("invalid-config-directory", "Claude config directory cannot be a credential file.");
  }
  return normalized;
}

export interface PiConfigurationInput {
  readonly kind: PiProviderConfiguration["kind"];
  readonly binaryPath: string;
}

export interface OhMyPiConfigurationInput {
  readonly kind: OhMyPiProviderConfiguration["kind"];
  readonly binaryPath: string;
  readonly supportedVersion: string;
}

export interface OllamaConfigurationInput {
  readonly kind: OllamaProviderConfiguration["kind"];
  readonly baseUrl: string;
}

/** Where an Ollama address points, judged from its host alone. */
export type OllamaAddressReach = "loopback" | "private-network" | "public";

/**
 * Whether an Ollama host is this computer, a private network (a LAN, an
 * overlay network such as Tailscale, or an mDNS `.local` name), or anything
 * else, read as a paired device's listener address is. Nothing here resolves
 * DNS, so any other name counts as public.
 */
export function ollamaAddressReach(hostname: string): OllamaAddressReach {
  const host = hostname.toLowerCase().replace(/^\[(.*)\]$/, "$1");
  if (host.endsWith(".local")) return "private-network";
  const kind = classifyRemoteListenerAddress(host);
  if (kind === "loopback") return "loopback";
  return kind === "lan-private" || kind === "tailscale" ? "private-network" : "public";
}

/**
 * An Ollama address: HTTPS anywhere, as a hosted Ollama is reached, or plain
 * HTTP on loopback or a private network (maintainer decision, 2026-11-16).
 * A public address still needs HTTPS, so prompts never cross the internet
 * in the clear. The address is an origin with no path or credentials.
 */
export function normalizeOllamaBaseUrl(baseUrl: string): string {
  const normalized = baseUrl.trim();
  if (normalized.includes("?") || normalized.includes("#")) {
    reject("invalid-base-url", "Ollama base URL cannot include query or fragment delimiters.");
  }
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    return reject("invalid-base-url", "Ollama base URL is invalid.");
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== "" ||
    url.pathname !== "/"
  ) {
    reject(
      "invalid-base-url",
      "Ollama base URL must be an HTTP or HTTPS origin with no path, credentials, query, or fragment.",
    );
  }
  if (url.protocol === "http:" && ollamaAddressReach(url.hostname) === "public") {
    reject(
      "invalid-base-url",
      "Ollama on a public address must use HTTPS; plain HTTP is allowed on this computer or a private network.",
    );
  }
  return url.origin;
}

/**
 * The warning an Ollama address carries, or undefined: plain HTTP off this
 * computer sends prompts and replies unencrypted across the local network.
 */
export function ollamaAddressWarning(baseUrl: string): string | undefined {
  let url: URL;
  try {
    url = new URL(baseUrl.trim());
  } catch {
    return undefined;
  }
  return url.protocol === "http:" && ollamaAddressReach(url.hostname) === "private-network"
    ? "This address is on your network over plain HTTP, so prompts and replies travel unencrypted and anyone on the network can read them."
    : undefined;
}

/**
 * A Claude gateway address: HTTPS anywhere, or plain HTTP on this computer or
 * a private network, judged by the rule Ollama addresses follow so a token
 * never crosses the internet in the clear. A gateway may serve the Anthropic
 * API under a path, so a path is kept (less a trailing slash); credentials,
 * a query, or a fragment are refused, since the address is not a secret.
 */
export function normalizeClaudeGatewayBaseUrl(baseUrl: string): string {
  const normalized = baseUrl.trim();
  if (normalized.includes("?") || normalized.includes("#")) {
    reject("invalid-base-url", "Gateway address cannot include a query or fragment.");
  }
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    return reject("invalid-base-url", "Gateway address is not a valid URL.");
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username !== "" ||
    url.password !== ""
  ) {
    reject(
      "invalid-base-url",
      "Gateway address must be an HTTP or HTTPS URL with no credentials in it.",
    );
  }
  if (url.protocol === "http:" && ollamaAddressReach(url.hostname) === "public") {
    reject(
      "invalid-base-url",
      "A gateway on a public address must use HTTPS; plain HTTP is allowed on this computer or a private network.",
    );
  }
  return `${url.origin}${stripTrailingSlashes(url.pathname)}`;
}

/**
 * The warning a Claude gateway address carries, or undefined: the same
 * plain-HTTP-off-this-computer warning an Ollama address carries, since the
 * token travels with every request.
 */
export function claudeGatewayAddressWarning(baseUrl: string): string | undefined {
  return ollamaAddressWarning(baseUrl);
}

function normalizeOllamaConfiguration(
  configuration: OllamaConfigurationInput,
): OllamaProviderConfiguration {
  return { kind: "ollama-native-http", baseUrl: normalizeOllamaBaseUrl(configuration.baseUrl) };
}

function normalizePiConfiguration(configuration: PiConfigurationInput): PiProviderConfiguration {
  return { kind: "pi-rpc", binaryPath: normalizeBinaryPath(configuration.binaryPath) };
}

function normalizeOhMyPiConfiguration(
  configuration: OhMyPiConfigurationInput,
): OhMyPiProviderConfiguration {
  const supportedVersion = configuration.supportedVersion.trim();
  if (!/^\d+\.\d+\.\d+$/.test(supportedVersion)) {
    reject("invalid-version", "Oh My Pi supported version must be a pinned semver.");
  }
  return {
    kind: "oh-my-pi-rpc",
    binaryPath: normalizeBinaryPath(configuration.binaryPath),
    supportedVersion,
  };
}

function normalizeClaudeConfiguration(
  configuration: ClaudeConfigurationInput,
): ClaudeProviderConfiguration {
  if (
    configuration.authentication !== "subscription" &&
    configuration.authentication !== "api-key" &&
    configuration.authentication !== "gateway"
  ) {
    reject(
      "invalid-authentication",
      "Claude authentication must be subscription, api-key, or gateway.",
    );
  }
  let gatewayBaseUrl: string | undefined;
  if (configuration.authentication === "gateway") {
    if (configuration.gatewayBaseUrl === undefined || configuration.gatewayBaseUrl.trim() === "") {
      return reject("invalid-base-url", "A gateway account needs the gateway's address.");
    }
    gatewayBaseUrl = normalizeClaudeGatewayBaseUrl(configuration.gatewayBaseUrl);
  } else if (configuration.gatewayBaseUrl !== undefined) {
    reject("invalid-base-url", "Only a gateway account has a gateway address.");
  }
  if (
    configuration.accent !== undefined &&
    !CLAUDE_ACCOUNT_ACCENT_VALUES.includes(configuration.accent)
  ) {
    reject("invalid-accent", "Claude account accent must be one of the named swatches.");
  }
  const configDirectory = normalizeClaudeConfigDirectory(configuration.configDirectory);
  return {
    kind: "claude-agent-sdk",
    binaryPath: normalizeBinaryPath(configuration.binaryPath),
    authentication: configuration.authentication,
    ...(gatewayBaseUrl === undefined ? {} : { gatewayBaseUrl }),
    ...(configDirectory === undefined ? {} : { configDirectory }),
    ...(configuration.accent === undefined ? {} : { accent: configuration.accent }),
  };
}

export function isAcpAgentInstance(
  instance: ProviderInstance,
): instance is AcpAgentProviderInstance {
  return isAcpAgentKind(instance.driverKind);
}

const acpAgentCreateCommandKinds: ReadonlySet<string> = new Set(
  ACP_AGENT_KINDS.map(acpAgentCreateCommandKind),
);
const acpAgentChangeCommandKinds: ReadonlySet<string> = new Set(
  ACP_AGENT_KINDS.map(acpAgentChangeCommandKind),
);

export function isCreateAcpAgentProviderCommand(
  command: ProviderRegistryCommand,
): command is CreateAcpAgentProviderCommand {
  return acpAgentCreateCommandKinds.has(command.kind);
}

export function isChangeAcpAgentConfigurationCommand(
  command: ProviderRegistryCommand,
): command is ChangeAcpAgentConfigurationCommand {
  return acpAgentChangeCommandKinds.has(command.kind);
}

/**
 * Checks an ACP agent configuration against its profile: an absolute binary
 * and, when the profile lists postures, one of them; an agent whose profile
 * lists none takes no posture, and one that declares a personal sign-in may
 * name none, which keeps that sign-in. The Google Cloud project travels only
 * with the Agent Platform posture, which needs it.
 */
function normalizeAcpAgentConfiguration(
  configuration: AcpAgentConfiguration,
): AcpAgentConfiguration {
  const profile = acpAgentProfile(acpAgentKindOfConfiguration(configuration.kind));
  const binaryPath = normalizeBinaryPath(configuration.binaryPath);
  const { authentication, googleCloud } = configuration;
  if (profile.authentication.length === 0) {
    if (authentication !== undefined) {
      reject("invalid-authentication", `${profile.name} takes no authentication setting.`);
    }
    return { kind: configuration.kind, binaryPath };
  }
  if (
    authentication === undefined &&
    (profile.personalSignIn !== undefined || profile.allowsOmittedAuthentication === true)
  ) {
    if (googleCloud !== undefined) {
      reject("invalid-authentication", "Only Agent Platform takes a Google Cloud project.");
    }
    return { kind: configuration.kind, binaryPath };
  }
  if (authentication === undefined || !profile.authentication.includes(authentication)) {
    return reject(
      "invalid-authentication",
      `${profile.name} authentication must be ${profile.authentication.join(" or ")}.`,
    );
  }
  if (authentication === "agent-platform") {
    if (googleCloud === undefined) {
      return reject(
        "invalid-authentication",
        "Agent Platform needs a Google Cloud project and location.",
      );
    }
    return {
      kind: configuration.kind,
      binaryPath,
      authentication,
      googleCloud: { project: googleCloud.project, location: googleCloud.location },
    };
  }
  if (googleCloud !== undefined) {
    reject("invalid-authentication", "Only Agent Platform takes a Google Cloud project.");
  }
  return { kind: configuration.kind, binaryPath, authentication };
}

interface CreateAcpAgentProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: AcpAgentConfiguration;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
  readonly enabled?: boolean;
}

/** Creates an instance of the ACP agent its configuration names. */
export function createAcpAgentProvider(
  input: CreateAcpAgentProviderInput,
): AcpAgentProviderInstance {
  const configuration = normalizeAcpAgentConfiguration(input.configuration);
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: acpAgentKindOfConfiguration(configuration.kind),
    configuration,
    enabled: input.enabled ?? true,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

export function changeAcpAgentConfiguration(
  provider: AcpAgentProviderInstance,
  configuration: AcpAgentConfiguration,
  updatedAt: UtcTimestamp,
  activeSessionCount = 0,
): AcpAgentProviderInstance {
  if (activeSessionCount > 0) {
    reject("active-sessions", "Stop active sessions before changing this provider runtime.");
  }
  if (configuration.kind !== provider.configuration.kind) {
    reject("invalid-configuration", "The configuration names a different provider runtime.");
  }
  return {
    ...provider,
    configuration: normalizeAcpAgentConfiguration(configuration),
    version: nextVersion(provider.version),
    updatedAt,
  };
}

export function isAddedAcpAgentInstance(
  instance: ProviderInstance,
): instance is AddedAcpAgentProviderInstance {
  return instance.driverKind === "acp-agent";
}

/** The person's three steps for an added agent, as its record holds them. */
export function addedAcpAgentSteps(instance: AddedAcpAgentProviderInstance): {
  readonly installed: boolean;
  readonly trusted: boolean;
  readonly enabled: boolean;
} {
  return {
    installed: instance.configuration.install !== undefined,
    trusted: instance.configuration.trusted,
    enabled: instance.enabled,
  };
}

/**
 * Adds an agent from the registry or a local command: nothing installed,
 * untrusted and off, whatever the configuration it is handed says.
 */
export function createAddedAcpAgentProvider(input: {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: AddedAcpAgentConfiguration;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
}): AddedAcpAgentProviderInstance {
  const { install: _install, ...configuration } = input.configuration;
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "acp-agent",
    configuration: { ...configuration, trusted: false },
    enabled: false,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

/**
 * Records where the install step put the agent's executable and how it was
 * checked. A reinstall drops trust: the person trusts the bytes now on disk,
 * not the ones before them, and an agent left on starts in Octant's sandbox.
 */
export function installAddedAcpAgent(
  provider: AddedAcpAgentProviderInstance,
  install: NonNullable<AddedAcpAgentConfiguration["install"]>,
  updatedAt: UtcTimestamp,
  activeSessionCount = 0,
): AddedAcpAgentProviderInstance {
  if (activeSessionCount > 0) {
    reject("active-sessions", "Stop active sessions before reinstalling this agent.");
  }
  if (!install.executable.startsWith("/")) {
    reject("invalid-binary-path", "The installed agent's executable must be absolute.");
  }
  return {
    ...provider,
    configuration: { ...provider.configuration, install, trusted: false },
    version: nextVersion(provider.version),
    updatedAt,
  };
}

/** Trusts an installed agent or takes that trust back; neither changes `enabled`. */
export function setAddedAcpAgentTrust(
  provider: AddedAcpAgentProviderInstance,
  trusted: boolean,
  updatedAt: UtcTimestamp,
  options?: { readonly installScriptsCompleted?: boolean },
): AddedAcpAgentProviderInstance {
  if (trusted && provider.configuration.install === undefined) {
    reject("invalid-configuration", "Install this agent before trusting it.");
  }
  const install =
    provider.configuration.install === undefined
      ? undefined
      : options?.installScriptsCompleted === true
        ? { ...provider.configuration.install, installScriptsCompleted: true }
        : provider.configuration.install;
  return {
    ...provider,
    configuration: {
      ...provider.configuration,
      ...(install === undefined ? {} : { install }),
      trusted,
    },
    version: nextVersion(provider.version),
    updatedAt,
  };
}

interface CreateClaudeProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: ClaudeConfigurationInput;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
  readonly enabled?: boolean;
}

export function createClaudeProvider(input: CreateClaudeProviderInput): ClaudeProviderInstance {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "claude",
    configuration: normalizeClaudeConfiguration(input.configuration),
    enabled: input.enabled ?? true,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

interface CreatePiProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: PiConfigurationInput;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
  readonly enabled?: boolean;
}

export function createPiProvider(input: CreatePiProviderInput): PiProviderInstance {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "pi",
    configuration: normalizePiConfiguration(input.configuration),
    enabled: input.enabled ?? true,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

export function changePiConfiguration(
  provider: PiProviderInstance,
  configuration: PiConfigurationInput,
  updatedAt: UtcTimestamp,
  activeSessionCount = 0,
): PiProviderInstance {
  if (activeSessionCount > 0) {
    reject("active-sessions", "Stop active sessions before changing this provider runtime.");
  }
  return {
    ...provider,
    configuration: normalizePiConfiguration(configuration),
    version: nextVersion(provider.version),
    updatedAt,
  };
}

interface CreateOhMyPiProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: OhMyPiConfigurationInput;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
  readonly enabled?: boolean;
}

export function createOhMyPiProvider(input: CreateOhMyPiProviderInput): OhMyPiProviderInstance {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "oh-my-pi",
    configuration: normalizeOhMyPiConfiguration(input.configuration),
    enabled: input.enabled ?? true,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

export function changeOhMyPiConfiguration(
  provider: OhMyPiProviderInstance,
  configuration: OhMyPiConfigurationInput,
  updatedAt: UtcTimestamp,
  activeSessionCount = 0,
): OhMyPiProviderInstance {
  if (activeSessionCount > 0) {
    reject("active-sessions", "Stop active sessions before changing this provider runtime.");
  }
  return {
    ...provider,
    configuration: normalizeOhMyPiConfiguration(configuration),
    version: nextVersion(provider.version),
    updatedAt,
  };
}

interface CreateOllamaProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: OllamaConfigurationInput;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
  readonly enabled?: boolean;
}

export function createOllamaProvider(input: CreateOllamaProviderInput): OllamaProviderInstance {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "ollama",
    configuration: normalizeOllamaConfiguration(input.configuration),
    enabled: input.enabled ?? true,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

export function changeOllamaConfiguration(
  provider: OllamaProviderInstance,
  configuration: OllamaConfigurationInput,
  updatedAt: UtcTimestamp,
  activeSessionCount = 0,
): OllamaProviderInstance {
  if (activeSessionCount > 0) {
    reject("active-sessions", "Stop active sessions before changing this provider endpoint.");
  }
  return {
    ...provider,
    configuration: normalizeOllamaConfiguration(configuration),
    version: nextVersion(provider.version),
    updatedAt,
  };
}

interface CreateOutsideHarnessEndpointProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: OutsideHarnessEndpointProviderConfiguration;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
}

/**
 * A provider from an admitted outside driver. It is always created off: the
 * driver's process starts only once the person turns it on and checks it.
 * Its address follows the endpoint rule (HTTPS, or HTTP on loopback), and,
 * as for any endpoint, one that takes no key must be on loopback.
 */
export function createOutsideHarnessEndpointProvider(
  input: CreateOutsideHarnessEndpointProviderInput,
): OutsideHarnessEndpointProviderInstance {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "outside-harness-endpoint",
    configuration: normalizeOutsideHarnessEndpointConfiguration(input.configuration),
    enabled: false,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

function normalizeOutsideHarnessEndpointConfiguration(
  configuration: OutsideHarnessEndpointProviderConfiguration,
): OutsideHarnessEndpointProviderConfiguration {
  const baseUrl = normalizeOpenAiCompatibleBaseUrl(configuration.baseUrl);
  if (configuration.key === undefined && !isLoopbackHostname(new URL(baseUrl).hostname)) {
    reject("invalid-authentication", "Unauthenticated providers must use a loopback endpoint.");
  }
  return {
    kind: "outside-harness-endpoint",
    driver: configuration.driver,
    baseUrl,
    ...(configuration.key === undefined ? {} : { key: configuration.key }),
    modelIds: normalizeManualModelIds(
      configuration.modelIds,
    ) as OutsideHarnessEndpointProviderConfiguration["modelIds"],
  };
}

/**
 * Changes the address, key placement, or listed models of an outside provider.
 * The driver reference is never part of the change: the exact package, version,
 * and digest the provider binds stay as they are, so a change here cannot admit
 * another driver (that is a new provider, or a rebind after the person trusts
 * a new digest). The provider's switch, its crash-limit hold, and its threads
 * stay as they are. The same address and key rules as adding apply.
 */
export function changeOutsideHarnessEndpointConfiguration(
  provider: OutsideHarnessEndpointProviderInstance,
  configuration: OutsideHarnessEndpointProviderConfiguration,
  updatedAt: UtcTimestamp,
  activeSessionCount = 0,
): OutsideHarnessEndpointProviderInstance {
  const bound = provider.configuration.driver;
  const named = configuration.driver;
  if (
    String(bound.extensionId) !== String(named.extensionId) ||
    String(bound.packageId) !== String(named.packageId) ||
    String(bound.componentId) !== String(named.componentId) ||
    String(bound.version) !== String(named.version) ||
    String(bound.digest) !== String(named.digest)
  ) {
    reject(
      "invalid-configuration",
      "A provider keeps the driver it was added with; add a new provider to use another.",
    );
  }
  if (activeSessionCount > 0) {
    reject("active-sessions", "Stop active sessions before changing this provider endpoint.");
  }
  return {
    ...provider,
    configuration: normalizeOutsideHarnessEndpointConfiguration(configuration),
    version: nextVersion(provider.version),
    updatedAt,
  };
}

interface CreateOutsideMediaProviderInput<Configuration> {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: Configuration;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
}

/**
 * An image profile from an admitted outside image driver. Like an outside
 * harness endpoint it is created off, under the same address and key rules;
 * the host checks separately that every listed model is one the package
 * declares, since only a declared model has a price the host can reserve.
 */
export function createOutsideImageProvider(
  input: CreateOutsideMediaProviderInput<OutsideImageProviderConfiguration>,
): OutsideImageProviderInstance {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "outside-image",
    configuration: normalizeOutsideImageConfiguration(input.configuration),
    enabled: false,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

/** The address, key and model rules an outside media profile of either family follows. */
function normalizeOutsideMediaFields(
  configuration: OutsideImageProviderConfiguration | OutsideVideoProviderConfiguration,
  media: "image" | "video",
) {
  const baseUrl = normalizeOpenAiCompatibleBaseUrl(configuration.baseUrl);
  if (configuration.key === undefined && !isLoopbackHostname(new URL(baseUrl).hostname)) {
    reject("invalid-authentication", "Unauthenticated providers must use a loopback endpoint.");
  }
  const modelAllowlist = normalizeManualModelIds(configuration.modelAllowlist);
  if (!modelAllowlist.some((id) => String(id) === String(configuration.defaultModel))) {
    reject("invalid-configuration", `The default ${media} model must be one of the listed models.`);
  }
  return {
    driver: configuration.driver,
    baseUrl,
    ...(configuration.key === undefined ? {} : { key: configuration.key }),
    modelAllowlist: modelAllowlist as OutsideImageProviderConfiguration["modelAllowlist"],
    defaultModel: configuration.defaultModel,
  };
}

function normalizeOutsideImageConfiguration(
  configuration: OutsideImageProviderConfiguration,
): OutsideImageProviderConfiguration {
  return { kind: "outside-image", ...normalizeOutsideMediaFields(configuration, "image") };
}

function normalizeOutsideVideoConfiguration(
  configuration: OutsideVideoProviderConfiguration,
): OutsideVideoProviderConfiguration {
  return { kind: "outside-video", ...normalizeOutsideMediaFields(configuration, "video") };
}

function assertSameOutsideDriver(
  bound: OutsideProviderDriverReference,
  named: OutsideProviderDriverReference,
): void {
  if (!isSameOutsideDriver(bound, named)) {
    reject(
      "invalid-configuration",
      "A provider keeps the driver it was added with; add a new provider to use another.",
    );
  }
}

/**
 * Changes an outside image profile's address, key placement, or models. As
 * for a harness endpoint, the driver it binds is never part of the change.
 */
export function changeOutsideImageConfiguration(
  provider: OutsideImageProviderInstance,
  configuration: OutsideImageProviderConfiguration,
  updatedAt: UtcTimestamp,
): OutsideImageProviderInstance {
  assertSameOutsideDriver(provider.configuration.driver, configuration.driver);
  return {
    ...provider,
    configuration: normalizeOutsideImageConfiguration(configuration),
    version: nextVersion(provider.version),
    updatedAt,
  };
}

/**
 * A video profile from an admitted outside video driver, under exactly the
 * rules an outside image profile is added by: created off, and the host
 * checks separately that the package declares every listed model.
 */
export function createOutsideVideoProvider(
  input: CreateOutsideMediaProviderInput<OutsideVideoProviderConfiguration>,
): OutsideVideoProviderInstance {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "outside-video",
    configuration: normalizeOutsideVideoConfiguration(input.configuration),
    enabled: false,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

/** Changes an outside video profile's address, key placement, or models; never its driver. */
export function changeOutsideVideoConfiguration(
  provider: OutsideVideoProviderInstance,
  configuration: OutsideVideoProviderConfiguration,
  updatedAt: UtcTimestamp,
): OutsideVideoProviderInstance {
  assertSameOutsideDriver(provider.configuration.driver, configuration.driver);
  return {
    ...provider,
    configuration: normalizeOutsideVideoConfiguration(configuration),
    version: nextVersion(provider.version),
    updatedAt,
  };
}

function isSameOutsideDriver(
  bound: OutsideProviderDriverReference,
  named: OutsideProviderDriverReference,
): boolean {
  return (
    String(bound.extensionId) === String(named.extensionId) &&
    String(bound.packageId) === String(named.packageId) &&
    String(bound.componentId) === String(named.componentId) &&
    String(bound.version) === String(named.version) &&
    String(bound.digest) === String(named.digest)
  );
}

/**
 * Moves a provider to the digest its person trusted for the same driver. The
 * host makes it only once the person has trusted the new selection; the
 * address, key placement, listed models, and switch stay as the person set
 * them. A
 * reference to another package or component is refused: that is a different
 * driver, which takes a new provider.
 */
export function rebindOutsideProviderDriver(
  provider: OutsideDriverProviderInstance,
  driver: OutsideProviderDriverReference,
  updatedAt: UtcTimestamp,
): OutsideDriverProviderInstance {
  const bound = provider.configuration.driver;
  if (
    String(bound.extensionId) !== String(driver.extensionId) ||
    String(bound.packageId) !== String(driver.packageId) ||
    String(bound.componentId) !== String(driver.componentId)
  ) {
    reject("invalid-configuration", "A provider moves only to another version of its own driver.");
  }
  // A crash-limit hold belongs to the bytes that crashed: it stays while the
  // provider binds that digest and is left behind when it binds another.
  const held =
    provider.driverQuarantine !== undefined &&
    String(provider.driverQuarantine.digest) === String(driver.digest)
      ? { driverQuarantine: provider.driverQuarantine }
      : {};
  const moved = { version: nextVersion(provider.version), updatedAt, ...held };
  // Rebuilt per family so the compiler keeps each configuration with its own kind.
  if (provider.driverKind === "outside-image") {
    const { driverQuarantine: _left, ...rest } = provider;
    return { ...rest, configuration: { ...provider.configuration, driver }, ...moved };
  }
  if (provider.driverKind === "outside-video") {
    const { driverQuarantine: _left, ...rest } = provider;
    return { ...rest, configuration: { ...provider.configuration, driver }, ...moved };
  }
  const { driverQuarantine: _left, ...rest } = provider;
  return { ...rest, configuration: { ...provider.configuration, driver }, ...moved };
}

/**
 * Holds a provider's driver at the digest it binds because it crashed past
 * its limit. Returns the provider unchanged when it is already held there, so
 * a second report of the same crash loop journals nothing.
 */
export function quarantineOutsideProviderDriver(
  provider: OutsideDriverProviderInstance,
  quarantinedAt: UtcTimestamp,
): OutsideDriverProviderInstance {
  if (isOutsideDriverQuarantined(provider)) return provider;
  return {
    ...provider,
    driverQuarantine: {
      reason: "crash-limit",
      digest: provider.configuration.driver.digest,
      quarantinedAt,
    },
    version: nextVersion(provider.version),
    updatedAt: quarantinedAt,
  };
}

/** Whether the provider's driver is held at the digest the provider binds now. */
export function isOutsideDriverQuarantined(provider: OutsideDriverProviderInstance): boolean {
  return (
    provider.driverQuarantine !== undefined &&
    String(provider.driverQuarantine.digest) === String(provider.configuration.driver.digest)
  );
}

interface CreateOpenAiCompatibleProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: OpenAiCompatibleConfigurationInput;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
  readonly enabled?: boolean;
}

export function createOpenAiCompatibleProvider(
  input: CreateOpenAiCompatibleProviderInput,
): OpenAiCompatibleProviderInstance {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "openai-compatible",
    configuration: normalizeOpenAiCompatibleConfiguration(input.configuration),
    enabled: input.enabled ?? true,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

interface CreateAnthropicCompatibleProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: AnthropicCompatibleConfigurationInput;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
  readonly enabled?: boolean;
}

export function createAnthropicCompatibleProvider(
  input: CreateAnthropicCompatibleProviderInput,
): AnthropicCompatibleProviderInstance {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "anthropic-compatible",
    configuration: normalizeAnthropicCompatibleConfiguration(input.configuration),
    enabled: input.enabled ?? true,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

interface CreateAzureFoundryProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: AzureFoundryConfigurationInput;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
  readonly enabled?: boolean;
}

export function createAzureFoundryProvider(
  input: CreateAzureFoundryProviderInput,
): AzureFoundryProviderInstance {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "azure-foundry",
    configuration: normalizeAzureFoundryConfiguration(input.configuration),
    enabled: input.enabled ?? true,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

export interface CreateAmazonBedrockProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: AmazonBedrockConfigurationInput;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
  readonly enabled?: boolean;
}

export function createAmazonBedrockProvider(
  input: CreateAmazonBedrockProviderInput,
): AmazonBedrockProviderInstance {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "amazon-bedrock",
    configuration: normalizeAmazonBedrockConfiguration(input.configuration),
    enabled: input.enabled ?? true,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

export function changeAmazonBedrockConfiguration(
  current: AmazonBedrockProviderInstance,
  input: AmazonBedrockConfigurationInput,
  updatedAt: UtcTimestamp,
): AmazonBedrockProviderInstance {
  return {
    ...current,
    configuration: normalizeAmazonBedrockConfiguration(input),
    version: nextVersion(current.version),
    updatedAt,
  };
}

export interface OpenAiImageConfigurationInput {
  readonly kind: OpenAiImageProviderConfiguration["kind"];
  readonly modelAllowlist: ReadonlyArray<string>;
  readonly defaultModel: string;
  readonly quality?: OpenAiImageQuality | undefined;
  readonly size?: OpenAiImageSize | undefined;
}

function normalizeImageModelSelection(
  modelAllowlist: ReadonlyArray<string>,
  defaultModel: string,
): {
  readonly modelAllowlist: OpenAiImageProviderConfiguration["modelAllowlist"];
  readonly defaultModel: ProviderModelId;
} {
  const allowlist = normalizeManualModelIds(modelAllowlist);
  if (allowlist.length === 0) {
    reject("invalid-model-ids", "Image profiles require at least one model ID.");
  }
  const normalizedDefault = defaultModel.trim();
  if (normalizedDefault.length === 0) {
    reject("invalid-model-id", "Default model cannot be empty.");
  }
  if (!allowlist.some((id) => id === normalizedDefault)) {
    reject("invalid-model-id", "Default model must be a member of the model allowlist.");
  }
  return {
    modelAllowlist: allowlist as OpenAiImageProviderConfiguration["modelAllowlist"],
    defaultModel: normalizedDefault as ProviderModelId,
  };
}

function normalizeOpenAiImageConfiguration(
  configuration: OpenAiImageConfigurationInput,
): OpenAiImageProviderConfiguration {
  const { modelAllowlist, defaultModel } = normalizeImageModelSelection(
    configuration.modelAllowlist,
    configuration.defaultModel,
  );
  return {
    kind: "openai-image-http",
    modelAllowlist,
    defaultModel,
    ...(configuration.quality === undefined ? {} : { quality: configuration.quality }),
    ...(configuration.size === undefined ? {} : { size: configuration.size }),
  };
}

export interface GeminiImageConfigurationInput {
  readonly kind: GeminiImageProviderConfiguration["kind"];
  readonly modelAllowlist: ReadonlyArray<string>;
  readonly defaultModel: string;
  readonly aspectRatio?: GeminiImageAspectRatio | undefined;
  readonly resolution?: GeminiImageResolution | undefined;
}

export interface GeminiVideoConfigurationInput {
  readonly kind: GeminiVideoProviderConfiguration["kind"];
  readonly modelAllowlist: ReadonlyArray<string>;
  readonly defaultModel: string;
}

function normalizeGeminiVideoConfiguration(
  configuration: GeminiVideoConfigurationInput,
): GeminiVideoProviderConfiguration {
  const { modelAllowlist, defaultModel } = normalizeImageModelSelection(
    configuration.modelAllowlist,
    configuration.defaultModel,
  );
  return { kind: "gemini-video-http", modelAllowlist, defaultModel };
}

function normalizeGeminiImageConfiguration(
  configuration: GeminiImageConfigurationInput,
): GeminiImageProviderConfiguration {
  const { modelAllowlist, defaultModel } = normalizeImageModelSelection(
    configuration.modelAllowlist,
    configuration.defaultModel,
  );
  return {
    kind: "gemini-native-image-http",
    modelAllowlist,
    defaultModel,
    ...(configuration.aspectRatio === undefined ? {} : { aspectRatio: configuration.aspectRatio }),
    ...(configuration.resolution === undefined ? {} : { resolution: configuration.resolution }),
  };
}

export interface BflImageConfigurationInput {
  readonly kind: BflImageProviderConfiguration["kind"];
  readonly modelAllowlist: ReadonlyArray<string>;
  readonly defaultModel: string;
  readonly baseUrl?: string | undefined;
}

function normalizeBflImageConfiguration(
  configuration: BflImageConfigurationInput,
): BflImageProviderConfiguration {
  const { modelAllowlist, defaultModel } = normalizeImageModelSelection(
    configuration.modelAllowlist,
    configuration.defaultModel,
  );
  return {
    kind: "bfl-image-http",
    modelAllowlist,
    defaultModel,
    ...(configuration.baseUrl === undefined
      ? {}
      : { baseUrl: normalizeOpenAiCompatibleBaseUrl(configuration.baseUrl) }),
  };
}

export interface IdeogramImageConfigurationInput {
  readonly kind: IdeogramImageProviderConfiguration["kind"];
  readonly modelAllowlist: ReadonlyArray<string>;
  readonly defaultModel: string;
  readonly baseUrl?: string | undefined;
}

function normalizeIdeogramImageConfiguration(
  configuration: IdeogramImageConfigurationInput,
): IdeogramImageProviderConfiguration {
  const { modelAllowlist, defaultModel } = normalizeImageModelSelection(
    configuration.modelAllowlist,
    configuration.defaultModel,
  );
  return {
    kind: "ideogram-image-http",
    modelAllowlist,
    defaultModel,
    ...(configuration.baseUrl === undefined
      ? {}
      : { baseUrl: normalizeOpenAiCompatibleBaseUrl(configuration.baseUrl) }),
  };
}

interface CreateIdeogramImageProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: IdeogramImageConfigurationInput;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
  readonly enabled?: boolean;
}

export function createIdeogramImageProvider(
  input: CreateIdeogramImageProviderInput,
): IdeogramImageProviderInstance {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "ideogram-image",
    configuration: normalizeIdeogramImageConfiguration(input.configuration),
    enabled: input.enabled ?? true,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

interface CreateBflImageProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: BflImageConfigurationInput;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
  readonly enabled?: boolean;
}

export function createBflImageProvider(
  input: CreateBflImageProviderInput,
): BflImageProviderInstance {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "bfl-image",
    configuration: normalizeBflImageConfiguration(input.configuration),
    enabled: input.enabled ?? true,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

interface CreateOpenAiImageProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: OpenAiImageConfigurationInput;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
  readonly enabled?: boolean;
}

export function createOpenAiImageProvider(
  input: CreateOpenAiImageProviderInput,
): OpenAiImageProviderInstance {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "openai-image",
    configuration: normalizeOpenAiImageConfiguration(input.configuration),
    enabled: input.enabled ?? true,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

interface CreateGeminiImageProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: GeminiImageConfigurationInput;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
  readonly enabled?: boolean;
}

export function createGeminiImageProvider(
  input: CreateGeminiImageProviderInput,
): GeminiImageProviderInstance {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "gemini-native-image",
    configuration: normalizeGeminiImageConfiguration(input.configuration),
    enabled: input.enabled ?? true,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

interface CreateGeminiVideoProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: GeminiVideoConfigurationInput;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
  readonly enabled?: boolean;
}

export function createGeminiVideoProvider(
  input: CreateGeminiVideoProviderInput,
): GeminiVideoProviderInstance {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    driverKind: "gemini-video",
    configuration: normalizeGeminiVideoConfiguration(input.configuration),
    enabled: input.enabled ?? true,
    environmentPolicy: "inherit-host",
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

/** A Runway or fal video profile's settings: its models and the one it starts with. */
export interface VideoModelSelectionInput {
  readonly modelAllowlist: ReadonlyArray<string>;
  readonly defaultModel: string;
}

interface CreateVideoProviderInput {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly configuration: VideoModelSelectionInput;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
  readonly enabled?: boolean;
}

function newVideoInstance(input: CreateVideoProviderInput) {
  return {
    id: input.id,
    displayName: normalizeName(input.displayName, input.existingInstances),
    enabled: input.enabled ?? true,
    environmentPolicy: "inherit-host" as const,
    version: nextVersion(input.expectedVersion),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

function runwayVideoConfiguration(
  input: VideoModelSelectionInput,
): RunwayVideoProviderConfiguration {
  return {
    kind: "runway-video-http",
    ...normalizeImageModelSelection(input.modelAllowlist, input.defaultModel),
  };
}

function falVideoConfiguration(input: VideoModelSelectionInput): FalVideoProviderConfiguration {
  return {
    kind: "fal-video-http",
    ...normalizeImageModelSelection(input.modelAllowlist, input.defaultModel),
  };
}

export function createRunwayVideoProvider(
  input: CreateVideoProviderInput,
): RunwayVideoProviderInstance {
  return {
    ...newVideoInstance(input),
    driverKind: "runway-video",
    configuration: runwayVideoConfiguration(input.configuration),
  };
}

export function createFalVideoProvider(input: CreateVideoProviderInput): FalVideoProviderInstance {
  return {
    ...newVideoInstance(input),
    driverKind: "fal-video",
    configuration: falVideoConfiguration(input.configuration),
  };
}

export function changeRunwayVideoConfiguration(
  current: RunwayVideoProviderInstance,
  input: VideoModelSelectionInput,
  updatedAt: UtcTimestamp,
): RunwayVideoProviderInstance {
  return {
    ...current,
    configuration: runwayVideoConfiguration(input),
    version: nextVersion(current.version),
    updatedAt,
  };
}

export function changeFalVideoConfiguration(
  current: FalVideoProviderInstance,
  input: VideoModelSelectionInput,
  updatedAt: UtcTimestamp,
): FalVideoProviderInstance {
  return {
    ...current,
    configuration: falVideoConfiguration(input),
    version: nextVersion(current.version),
    updatedAt,
  };
}

export function changeGeminiVideoConfiguration(
  current: GeminiVideoProviderInstance,
  input: GeminiVideoConfigurationInput,
  updatedAt: UtcTimestamp,
): GeminiVideoProviderInstance {
  return {
    ...current,
    configuration: normalizeGeminiVideoConfiguration(input),
    version: nextVersion(current.version),
    updatedAt,
  };
}

export function createOpenCodeProvider(
  input: CreateProviderInput & { readonly serverUrl?: string | undefined },
): ProviderInstance {
  if (
    input.serverUrl !== undefined &&
    (!Schema.is(OpenCodeServerUrl)(input.serverUrl) || input.binaryPath !== "")
  )
    reject(
      "invalid-base-url",
      "Use an HTTPS server origin or HTTP on this computer, without a password or path.",
    );
  const { binaryPath, ...normalized } = normalizeProviderCreation(
    input,
    input.serverUrl !== undefined,
  );
  return {
    ...normalized,
    driverKind: "opencode",
    configuration: {
      kind: "opencode-cli",
      binaryPath,
      ...(input.serverUrl === undefined ? {} : { serverUrl: input.serverUrl }),
    },
  };
}

export function createCodexProvider(
  input: CreateProviderInput & {
    readonly accent?: ClaudeAccountAccent;
    readonly codexHome?: string;
  },
): ProviderInstance {
  const { binaryPath, ...normalized } = normalizeProviderCreation(input);
  return {
    ...normalized,
    driverKind: "codex",
    configuration: {
      kind: "codex-cli",
      binaryPath,
      ...(input.accent === undefined ? {} : { accent: input.accent }),
      ...(input.codexHome === undefined ? {} : { codexHome: input.codexHome }),
    },
  };
}

interface RenameProviderInput {
  readonly displayName: string;
  readonly existingInstances: ReadonlyArray<ProviderInstance>;
  readonly updatedAt: UtcTimestamp;
}

export function renameProvider(
  provider: ProviderInstance,
  input: RenameProviderInput,
): ProviderInstance {
  return {
    ...provider,
    displayName: normalizeName(input.displayName, input.existingInstances, provider.id),
    version: nextVersion(provider.version),
    updatedAt: input.updatedAt,
  };
}

interface ChangeProviderBinaryInput {
  readonly binaryPath: string;
  readonly activeSessionCount?: number;
  readonly updatedAt: UtcTimestamp;
}

export function changeProviderBinary(
  provider: OpenCodeProviderInstance | CodexProviderInstance,
  input: ChangeProviderBinaryInput,
): ProviderInstance {
  if ((input.activeSessionCount ?? 0) > 0) {
    reject("active-sessions", "Stop active sessions before changing this provider runtime.");
  }
  const binaryPath = normalizeBinaryPath(input.binaryPath);
  switch (provider.driverKind) {
    case "opencode":
      if (provider.configuration.serverUrl !== undefined)
        reject("invalid-binary-path", "An external OpenCode server runs its own executable.");
      return {
        ...provider,
        configuration: { ...provider.configuration, binaryPath },
        version: nextVersion(provider.version),
        updatedAt: input.updatedAt,
      };
    case "codex":
      return {
        ...provider,
        configuration: { ...provider.configuration, binaryPath },
        version: nextVersion(provider.version),
        updatedAt: input.updatedAt,
      };
  }
}

export function changeOpenAiCompatibleConfiguration(
  current: OpenAiCompatibleProviderInstance,
  input: OpenAiCompatibleConfigurationInput,
  updatedAt: UtcTimestamp,
): OpenAiCompatibleProviderInstance {
  const configuration = normalizeOpenAiCompatibleConfiguration(input);
  keepGatewayIssuer(current.configuration, configuration);
  return {
    ...current,
    configuration,
    version: nextVersion(current.version),
    updatedAt,
  };
}

export function changeAnthropicCompatibleConfiguration(
  current: AnthropicCompatibleProviderInstance,
  input: AnthropicCompatibleConfigurationInput,
  updatedAt: UtcTimestamp,
): AnthropicCompatibleProviderInstance {
  const configuration = normalizeAnthropicCompatibleConfiguration(input);
  keepGatewayIssuer(current.configuration, configuration);
  return {
    ...current,
    configuration,
    version: nextVersion(current.version),
    updatedAt,
  };
}

export function changeAzureFoundryConfiguration(
  current: AzureFoundryProviderInstance,
  input: AzureFoundryConfigurationInput,
  updatedAt: UtcTimestamp,
): AzureFoundryProviderInstance {
  return {
    ...current,
    configuration: normalizeAzureFoundryConfiguration(input),
    version: nextVersion(current.version),
    updatedAt,
  };
}

export function changeOpenAiImageConfiguration(
  current: OpenAiImageProviderInstance,
  input: OpenAiImageConfigurationInput,
  updatedAt: UtcTimestamp,
): OpenAiImageProviderInstance {
  return {
    ...current,
    configuration: normalizeOpenAiImageConfiguration(input),
    version: nextVersion(current.version),
    updatedAt,
  };
}

export function changeGeminiImageConfiguration(
  current: GeminiImageProviderInstance,
  input: GeminiImageConfigurationInput,
  updatedAt: UtcTimestamp,
): GeminiImageProviderInstance {
  return {
    ...current,
    configuration: normalizeGeminiImageConfiguration(input),
    version: nextVersion(current.version),
    updatedAt,
  };
}

export function changeBflImageConfiguration(
  current: BflImageProviderInstance,
  input: BflImageConfigurationInput,
  updatedAt: UtcTimestamp,
): BflImageProviderInstance {
  return {
    ...current,
    configuration: normalizeBflImageConfiguration(input),
    version: nextVersion(current.version),
    updatedAt,
  };
}

export function changeIdeogramImageConfiguration(
  current: IdeogramImageProviderInstance,
  input: IdeogramImageConfigurationInput,
  updatedAt: UtcTimestamp,
): IdeogramImageProviderInstance {
  return {
    ...current,
    configuration: normalizeIdeogramImageConfiguration(input),
    version: nextVersion(current.version),
    updatedAt,
  };
}

interface ChangeClaudeConfigurationInput {
  readonly configuration: ClaudeConfigurationInput;
  readonly activeSessionCount: number;
  readonly updatedAt: UtcTimestamp;
}

export interface CodexConfigurationInput {
  readonly kind: CodexProviderConfiguration["kind"];
  readonly binaryPath: string;
  readonly codexHome?: string | undefined;
  readonly accent?: ClaudeAccountAccent | undefined;
}

interface ChangeCodexConfigurationInput {
  readonly configuration: CodexConfigurationInput;
  readonly activeSessionCount: number;
  readonly updatedAt: UtcTimestamp;
}

type CodexRuntimeInputs = Pick<CodexConfigurationInput, "binaryPath" | "codexHome">;

/**
 * Whether a change leaves alone everything a Codex process reads: its binary
 * and its account home. Only the accent is left, and that is how Octant draws
 * the account, so a running session is unaffected.
 */
export function codexChangeKeepsRuntime(
  current: CodexRuntimeInputs,
  next: CodexRuntimeInputs,
): boolean {
  return current.binaryPath === next.binaryPath && current.codexHome === next.codexHome;
}

export function changeCodexConfiguration(
  current: CodexProviderInstance,
  input: ChangeCodexConfigurationInput,
): CodexProviderInstance {
  const configuration =
    input.configuration.codexHome === undefined && current.configuration.codexHome !== undefined
      ? {
          ...input.configuration,
          codexHome: current.configuration.codexHome,
        }
      : input.configuration;
  if (
    input.activeSessionCount > 0 &&
    !codexChangeKeepsRuntime(current.configuration, configuration)
  ) {
    reject("active-sessions", "Stop active sessions before reconfiguring this provider.");
  }
  return {
    ...current,
    configuration: {
      kind: "codex-cli",
      binaryPath: normalizeBinaryPath(configuration.binaryPath),
      ...(configuration.accent === undefined ? {} : { accent: configuration.accent }),
      ...(configuration.codexHome === undefined ? {} : { codexHome: configuration.codexHome }),
    },
    version: nextVersion(current.version),
    updatedAt: input.updatedAt,
  };
}

type ClaudeRuntimeInputs = Pick<
  ClaudeConfigurationInput,
  "binaryPath" | "authentication" | "gatewayBaseUrl" | "configDirectory"
>;

/**
 * Whether a change leaves alone everything a Claude process reads: its binary,
 * its authentication and gateway, and its account directory. Only the accent is left, and
 * that is how Octant draws the account, so a running session is unaffected.
 */
export function claudeChangeKeepsRuntime(
  current: ClaudeRuntimeInputs,
  next: ClaudeRuntimeInputs,
): boolean {
  return (
    current.binaryPath === next.binaryPath &&
    current.authentication === next.authentication &&
    current.gatewayBaseUrl === next.gatewayBaseUrl &&
    current.configDirectory === next.configDirectory
  );
}

export function changeClaudeConfiguration(
  current: ClaudeProviderInstance,
  input: ChangeClaudeConfigurationInput,
): ClaudeProviderInstance {
  const configuration =
    input.configuration.configDirectory === undefined &&
    current.configuration.configDirectory !== undefined
      ? {
          ...input.configuration,
          configDirectory: current.configuration.configDirectory,
        }
      : input.configuration;
  if (
    input.activeSessionCount > 0 &&
    !claudeChangeKeepsRuntime(current.configuration, configuration)
  ) {
    reject("active-sessions", "Stop active sessions before reconfiguring this provider.");
  }
  const normalized = normalizeClaudeConfiguration(configuration);
  // Artifact delivery is the person's own switch, never part of an account
  // edit. It holds only for a claude.ai sign-in: an API key has no claude.ai
  // account to publish to, so moving to one turns it off.
  const keepsArtifactDelivery =
    current.configuration.artifactDelivery === true && normalized.authentication === "subscription";
  // Code Mode is the person's own switch too, never part of an account edit.
  // Claude Code refuses Code Mode through a gateway, so moving to one turns it off.
  const keepsCodeMode =
    current.configuration.codeMode === true && normalized.authentication !== "gateway";
  return {
    ...current,
    configuration: {
      ...normalized,
      ...(keepsArtifactDelivery ? { artifactDelivery: true as const } : {}),
      ...(keepsCodeMode ? { codeMode: true as const } : {}),
    },
    version: nextVersion(current.version),
    updatedAt: input.updatedAt,
  };
}

/**
 * Turns Claude Code's experimental Code Mode on or off for this account.
 * Turning it on works for a claude.ai sign-in or direct API-key account;
 * Claude Code refuses Code Mode through a gateway. It changes no process
 * input of a running session: the driver reads the switch again on each launch.
 */
export function setClaudeCodeMode(
  current: ClaudeProviderInstance,
  input: { readonly enabled: boolean; readonly updatedAt: UtcTimestamp },
): ClaudeProviderInstance {
  if (input.enabled && current.configuration.authentication === "gateway") {
    reject("invalid-authentication", "Claude Code Mode does not work through a gateway account.");
  }
  const { codeMode: _previous, ...rest } = current.configuration;
  return {
    ...current,
    configuration: input.enabled ? { ...rest, codeMode: true } : rest,
    version: nextVersion(current.version),
    updatedAt: input.updatedAt,
  };
}

/**
 * Turns delivering documents as Claude artifacts on or off. Turning it on
 * needs a claude.ai sign-in, the only account Claude's Artifact tool can
 * publish to. It changes no process input, so a running session is kept: the
 * driver reads the switch again at every Artifact call.
 */
export function setClaudeArtifactDelivery(
  current: ClaudeProviderInstance,
  input: { readonly enabled: boolean; readonly updatedAt: UtcTimestamp },
): ClaudeProviderInstance {
  if (input.enabled && current.configuration.authentication !== "subscription") {
    reject(
      "invalid-authentication",
      "Claude artifacts need a claude.ai sign-in; an API-key or gateway account cannot publish them.",
    );
  }
  const { artifactDelivery: _previous, ...rest } = current.configuration;
  return {
    ...current,
    configuration: input.enabled ? { ...rest, artifactDelivery: true } : rest,
    version: nextVersion(current.version),
    updatedAt: input.updatedAt,
  };
}

/**
 * Lets a key provider account run as itself, or turns that off. Only Claude
 * Code, Codex, OpenCode, and Mistral Vibe accounts take it. It changes no
 * process input of a running session: the host resolves it again for each
 * session it starts or resumes.
 */
export function setProviderNativeSetup(
  current: ProviderInstance,
  input: { readonly enabled: boolean; readonly updatedAt: UtcTimestamp },
):
  | ClaudeProviderInstance
  | CodexProviderInstance
  | OpenCodeProviderInstance
  | AcpAgentProviderInstance {
  if (
    current.driverKind !== "claude" &&
    current.driverKind !== "codex" &&
    current.driverKind !== "opencode" &&
    !isAcpAgentInstance(current)
  ) {
    reject(
      "invalid-configuration",
      "Only a Claude Code, Codex, OpenCode, or ACP agent account runs as itself.",
    );
  }
  const { nativeSetup: _previous, ...rest } = current;
  return {
    ...rest,
    // On is the default and needs no field; only the person's off is kept.
    ...(input.enabled ? {} : { nativeSetup: false as const }),
    version: nextVersion(current.version),
    updatedAt: input.updatedAt,
  };
}

/**
 * Turns the provider's own memory on or off for one account. Only Claude Code
 * and Codex accounts take it: theirs are the runtimes with a memory of their
 * own behind a launch switch. Like the run-as-itself switch it changes no
 * input of a running process; the next launch reads it.
 */
export function setProviderOwnMemory(
  current: ProviderInstance,
  input: { readonly enabled: boolean; readonly updatedAt: UtcTimestamp },
): ClaudeProviderInstance | CodexProviderInstance {
  if (current.driverKind !== "claude" && current.driverKind !== "codex") {
    reject(
      "invalid-configuration",
      "Only a Claude Code or Codex account has a memory of its own to turn on.",
    );
  }
  const { ownMemory: _previous, ...rest } = current;
  return {
    ...rest,
    // On is the default and needs no field; only the person's off is kept.
    ...(input.enabled ? {} : { ownMemory: false as const }),
    version: nextVersion(current.version),
    updatedAt: input.updatedAt,
  };
}

interface SetProviderEnabledInput {
  readonly enabled: boolean;
  readonly updatedAt: UtcTimestamp;
}

export function setProviderEnabled(
  provider: ProviderInstance,
  input: SetProviderEnabledInput,
): ProviderInstance {
  return {
    ...provider,
    enabled: input.enabled,
    version: nextVersion(provider.version),
    updatedAt: input.updatedAt,
  };
}

export function setProviderDataTags(
  provider: ProviderInstance,
  dataTags: ProviderDataTags,
  updatedAt: UtcTimestamp,
): ProviderInstance {
  return {
    ...provider,
    dataTags,
    version: nextVersion(provider.version),
    updatedAt,
  };
}

export function setProviderModelDataTags(
  model: ProviderModel,
  dataTags: ProviderDataTags,
): ProviderModel {
  return { ...model, dataTags };
}

interface RemoveProviderInput {
  readonly activeSessionCount: number;
  readonly updatedAt?: UtcTimestamp;
}

export function removeProvider(
  provider: ProviderInstance,
  input: RemoveProviderInput,
): ProviderInstance {
  if (input.activeSessionCount > 0) {
    reject("active-sessions", "Stop active sessions before removing this provider.");
  }
  if (input.updatedAt === undefined) {
    reject("invalid-timestamp", "Provider removal requires a timestamp.");
  }
  return {
    ...provider,
    version: nextVersion(provider.version),
    updatedAt: input.updatedAt,
  };
}

export function updateProviderDefaults(
  defaults: ProviderDefaults,
  permissionPersistence: PermissionPersistence = "current-session",
  providerOrder: ProviderDefaults["providerOrder"] = defaults.providerOrder,
  agentEligibleModels: ProviderDefaults["agentEligibleModels"] = defaults.agentEligibleModels,
  hiddenModels: ProviderDefaults["hiddenModels"] = defaults.hiddenModels,
): ProviderDefaults {
  return {
    permissionPersistence,
    ...(providerOrder === undefined ? {} : { providerOrder }),
    // An explicit empty list clears the Settings-defined agent-eligible
    // pool; an omitted argument preserves the stored pool unchanged.
    ...(agentEligibleModels === undefined || agentEligibleModels.length === 0
      ? {}
      : { agentEligibleModels }),
    // An explicit empty list clears model visibility overrides; an omitted
    // argument preserves the stored list through unrelated defaults changes.
    ...(hiddenModels === undefined || hiddenModels.length === 0 ? {} : { hiddenModels }),
    version: nextVersion(defaults.version),
  };
}
