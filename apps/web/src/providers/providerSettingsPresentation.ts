import {
  acpAgentProfile,
  isAcpAgentKind,
  isOutsideDriverProviderInstance,
  type AnthropicCompatibleProtocol,
  type ClaudeAuthentication,
  type DiscoverySnapshot,
  type HostPlatform,
  type OpenAiCompatibleProtocol,
  type ProviderInstance,
  type ProviderObservedState,
  type ProviderRefusalReason,
  type KeyProviderDriverKind,
} from "@octant/contracts";
import { isAcpAgentInstance, isOutsideDriverQuarantined } from "@octant/domain";
import { thisComputerName } from "../platform";

export const capabilityLabels: ReadonlyArray<
  readonly [
    Exclude<
      keyof ProviderObservedState["capabilities"],
      | "sessionCompaction"
      | "nativeArtifacts"
      | "nativeSetup"
      | "reviewVerdicts"
      | "sessionRollback"
      | "turnModes"
    >,
    string,
  ]
> = [
  ["streaming", "Streaming"],
  ["resume", "Resume"],
  ["interruption", "Interruption"],
  ["approvals", "Approvals"],
  ["userQuestions", "User questions"],
  ["reasoning", "Reasoning"],
  ["usage", "Usage"],
  ["toolActivity", "Tool activity"],
  ["appManagedTools", "Octant tools"],
  ["nativeAttachments", "Native attachments"],
  ["fileChanges", "File changes"],
  ["diffs", "Diffs"],
  ["taskProgress", "Task progress"],
  ["nativeChildAgents", "Native agents"],
];
/**
 * What a runtime's own reviewer reports per call at Reviewed, in plain words,
 * or nothing for a runtime with no reviewer of its own. A verdict the runtime
 * does not send is said to be missing, never filled in.
 */
export function reviewVerdictsLabel(
  capabilities: ProviderObservedState["capabilities"],
): string | undefined {
  if (capabilities.harnessAutoReview !== "supported") return undefined;
  const reported = capabilities.reviewVerdicts;
  const allow = reported?.allow === "supported";
  const deny = reported?.deny === "supported";
  if (allow && deny) return "Approvals and denials";
  if (deny) return "Denials only";
  if (allow) return "Approvals only";
  return "Not reported";
}

/**
 * Whether the runtime can cut its own session back when a thread is rewound,
 * said for every provider: one that cannot is not hidden, because the person
 * should know a rewind then starts a fresh session from the kept turns as text.
 */
/**
 * Where the runtime runs turns on this host, said only when that is narrower
 * than every mode, so a person reads why Chat or Plan does not offer it.
 */
export function turnModesLabel(
  capabilities: ProviderObservedState["capabilities"],
): string | undefined {
  const modes = capabilities.turnModes;
  if (modes === undefined) return undefined;
  const offered = [
    modes.chat === "supported" ? "Chat" : undefined,
    modes.work === "supported" ? "Work" : undefined,
    modes.code === "supported" ? "Code" : undefined,
  ].filter((mode) => mode !== undefined);
  const where =
    offered.length === 0
      ? "No mode on this computer"
      : `${offered.join(" and ")}${modes.plan === "supported" ? "" : " outside Plan"}`;
  return modes.unsupportedReason === "host-confinement"
    ? `${where}. This computer's sandbox cannot confine it in the other modes.`
    : `${where}.`;
}

/**
 * Honest Windows Chat capability notice for OpenCode and ACP agents. Outside
 * Strict on Windows they run in Chat without an Octant sandbox, under their
 * own permission handling; Strict stays refused until Windows has an Octant
 * sandbox. Returns undefined on macOS, Linux, and other providers.
 */
export function windowsChatBoundaryLabel(
  driverKind: ProviderInstance["driverKind"],
  hostPlatform: HostPlatform | undefined,
): string | undefined {
  if (hostPlatform !== "win32") return undefined;
  if (driverKind === "opencode") {
    return "Outside Strict on Windows, OpenCode’s own permission rules—not Octant—keep its file and shell tools off in Chat; its command templates and plugins run as they do in OpenCode itself. Strict stays refused until Windows has an Octant sandbox.";
  }
  if (isAcpAgentKind(driverKind) || driverKind === "acp-agent") {
    return "Outside Strict on Windows, this agent’s own permission handling—not Octant confinement—applies in Chat; Octant adds no sandbox around its built-in tools. Strict stays refused until Windows has an Octant sandbox.";
  }
  return undefined;
}

export function sessionRollbackLabel(capabilities: ProviderObservedState["capabilities"]): string {
  return capabilities.sessionRollback === "supported"
    ? "Supported. A rewound thread continues its own session from the kept turns."
    : "None. A rewound thread starts a fresh session with the kept turns as text.";
}

/**
 * Whether an agent on the ACP bridge has a reviewer of its own, said only for
 * the agent that has none: the person should read that Auto then falls to
 * Octant Shield, not wonder why the row is missing. Agents with one are
 * described by their reviewer verdicts instead.
 */
export function ownReviewerLabel(
  driverKind: string,
  capabilities: ProviderObservedState["capabilities"],
): string | undefined {
  if (!isAcpAgentKind(driverKind)) return undefined;
  // Only a reviewer the agent reported absent is "none": a failed connection
  // check reads unavailable for every capability and says nothing about this one.
  if (capabilities.harnessAutoReview !== "unsupported") return undefined;
  return "None. Octant Shield reviews at Auto.";
}

export const probeTimestampFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export function readinessLabel(value: ProviderObservedState["readiness"]): string {
  return value === "unauthenticated" ? "Authentication required" : titleCase(value);
}

export function providerRowReadinessLabel(
  value: ProviderObservedState["readiness"],
  modelCount: number,
): string {
  if (value === "unauthenticated") return "Sign in required";
  if (value === "incompatible") return "Incompatible";
  if (value === "degraded" && modelCount === 0) return "Needs setup";
  if (value === "degraded") return "Limited";
  return titleCase(value);
}

export function protocolLabel(
  value: OpenAiCompatibleProtocol | AnthropicCompatibleProtocol,
): string {
  if (value === "auto") return "Automatic";
  if (value === "responses") return "Responses";
  if (value === "chat-completions") return "Chat Completions";
  return "Messages";
}

/**
 * Why a binary-backed provider cannot be switched on. The copy names the scan
 * state rather than implying absence: a scan that has not run, failed, or was
 * cancelled is not evidence that the runtime is gone.
 */
export function providerDetectionBlockedReason(
  snapshot: DiscoverySnapshot | undefined,
  hostPlatform: HostPlatform | undefined,
): string {
  // The scan runs on the host, so the host's platform names the computer.
  const computer = thisComputerName(hostPlatform);
  if (snapshot === undefined) {
    return `${computer.charAt(0).toUpperCase()}${computer.slice(1)} has not been scanned for it yet. Use “Check again” to scan.`;
  }
  if (snapshot.status === "failed") {
    return "The last scan failed, so its presence is unknown. Use “Check again” to retry.";
  }
  if (snapshot.status === "cancelled") {
    return "The last scan was cancelled, so its presence is unknown. Use “Check again” to retry.";
  }
  if (snapshot.status === "partial") {
    return "The last scan did not finish, so it may have missed this binary. Use “Check again” to scan again.";
  }
  return `The latest scan did not find its binary on ${computer}. Use “Check again” to scan again.`;
}

/**
 * The chat-model endpoints Octant calls over HTTP itself, rather than an agent
 * runtime it drives. Settings lists them in the Model endpoints section of
 * Providers & Models, apart from the agent runtimes; the instances, their
 * configuration, and their authority are the same either way.
 */
export const MODEL_ENDPOINT_DRIVER_KINDS = [
  "openai-compatible",
  "anthropic-compatible",
  "ollama",
  "azure-foundry",
  "amazon-bedrock",
] as const satisfies ReadonlyArray<ProviderInstance["driverKind"]>;

export type ModelEndpointDriverKind = (typeof MODEL_ENDPOINT_DRIVER_KINDS)[number];

export function isModelEndpointDriverKind(
  driverKind: ProviderInstance["driverKind"],
): driverKind is ModelEndpointDriverKind {
  return MODEL_ENDPOINT_DRIVER_KINDS.some((kind) => kind === driverKind);
}

export function driverLabel(driverKind: ProviderInstance["driverKind"]): string {
  if (isAcpAgentKind(driverKind)) return acpAgentProfile(driverKind).name;
  if (driverKind === "opencode") return "OpenCode";
  if (driverKind === "codex") return "Codex";
  if (driverKind === "claude") return "Claude";
  if (driverKind === "pi") return "Pi";
  if (driverKind === "oh-my-pi") return "Oh My Pi";
  if (driverKind === "ollama") return "Ollama";
  if (driverKind === "anthropic-compatible") return "Anthropic-compatible";
  if (driverKind === "azure-foundry") return "Azure AI Foundry";
  if (driverKind === "amazon-bedrock") return "Amazon Bedrock";
  if (driverKind === "openai-image") return "OpenAI Image";
  if (driverKind === "gemini-native-image") return "Gemini Image";
  if (driverKind === "gemini-video") return "Gemini Video";
  if (driverKind === "runway-video") return "Runway Video";
  if (driverKind === "fal-video") return "fal Video";
  if (driverKind === "bfl-image") return "Black Forest Labs Image";
  if (driverKind === "ideogram-image") return "Ideogram Image";
  // An outside driver package never borrows a bundled provider's name.
  if (driverKind === "outside-harness-endpoint") return "Outside driver";
  if (driverKind === "outside-image") return "Outside image driver";
  if (driverKind === "outside-video") return "Outside video driver";
  if (driverKind === "acp-agent") return "Added ACP agent";
  return "OpenAI-compatible";
}

/** A key provider's product name, as its own-setup and Project trust controls show it. */
export function keyProviderLabel(driverKind: KeyProviderDriverKind): string {
  return driverKind === "claude" ? "Claude Code" : driverLabel(driverKind);
}

/** Sign-in support depends on the selected host and its account storage. */
export function separateAcpBrowserSignIn(instance: ProviderInstance): boolean {
  if (!isAcpAgentInstance(instance)) return false;
  const { authentication } = instance.configuration;
  return (
    authentication === "isolated-google" ||
    (authentication === "isolated-account" && instance.isolatedAccountSignIn === true)
  );
}

/**
 * What `providerRefusalCopy` reads: the wire refusal reason, or the local
 * `sign-in-not-offered` the caller derives from `signInNotOffered`, which is a
 * detail beside `authentication-required` rather than its own wire literal.
 */
type ProviderRefusalCopyReason = ProviderRefusalReason | "sign-in-not-offered";

export function providerRefusalCopy(
  reason: ProviderRefusalCopyReason,
  instance: ProviderInstance,
): { readonly reason: string; readonly nextStep: string } {
  const label = driverLabel(instance.driverKind);
  if (reason === "runtime-incompatible") {
    if (instance.driverKind === "opencode") {
      return {
        reason: "The installed OpenCode runtime is incompatible.",
        nextStep: "Review the installed OpenCode version, then check the connection again.",
      };
    }
    return {
      reason: `The installed ${label} runtime is incompatible.`,
      nextStep: `Review the installed and supported ${label} versions, then check the connection again.`,
    };
  }
  if (reason === "authentication-required") {
    // A key or Cloud project Octant passes is refused by the agent itself, so
    // a CLI login would not help: the advice names what Octant passed.
    const signIn =
      "authentication" in instance.configuration ? instance.configuration.authentication : "";
    return {
      reason: `${label} authentication is required.`,
      nextStep:
        signIn === "isolated-google"
          ? "Choose Sign in to open the Google page and paste the code back here."
          : signIn === "isolated-account"
            ? separateAcpBrowserSignIn(instance)
              ? "Choose Sign in and follow the instructions in your browser."
              : "Run this account's sign-in command from its settings, then check the connection again."
            : signIn === "api-key"
              ? "Check the API key, then check the connection again."
              : signIn === "agent-platform"
                ? "Check the project and location and run gcloud auth application-default login."
                : `Sign in to ${label} with its provider-owned login, then check the connection again.`,
    };
  }
  if (reason === "sign-in-not-offered") {
    // The agent's `initialize` never listed the sign-in the instance chose, so
    // checking the credential cannot help: the advice names the agent.
    return instance.driverKind === "antigravity"
      ? {
          reason: "Your agy doesn't offer this sign-in.",
          nextStep: "Update the Antigravity CLI, or choose another sign-in.",
        }
      : {
          reason: `${label} doesn't offer this sign-in.`,
          nextStep: `Update ${label}, or choose another sign-in.`,
        };
  }
  if (reason === "driver-not-admitted" && !isOutsideDriverProviderInstance(instance)) {
    // A bundled driver is never missing a package; the host withholds it and
    // sends the reason in the observed message.
    return {
      reason: `${label} is not offered yet.`,
      nextStep: `Octant offers ${label} again in a later release; until then, use another provider for new turns.`,
    };
  }
  if (reason === "driver-not-admitted") {
    return {
      reason: "This provider's driver package is not admitted, so it offers no models.",
      nextStep:
        "Octant runs this provider only once its driver package is installed, trusted, and enabled. After an update, trusting the new version moves this provider to it.",
    };
  }
  if (reason === "driver-incompatible") {
    return {
      reason: "This provider's driver package does not speak a protocol Octant can use.",
      nextStep:
        "Octant stopped the driver. Install a version of the package built for this Octant, then check the connection again.",
    };
  }
  if (reason === "runtime-unavailable" && isOutsideDriverProviderInstance(instance)) {
    const held = outsideDriverHoldGuidance(instance);
    if (held !== undefined) return held;
    return {
      reason: "Octant could not start this provider's driver, or the driver stopped.",
      nextStep:
        "Check the connection again. If the driver keeps stopping, Octant holds this version until you trust another version.",
    };
  }
  if (reason === "runtime-unavailable") {
    return {
      reason: `The ${label} runtime could not be started.`,
      nextStep: `Verify the binary path and that ${label} can start, then check the connection again.`,
    };
  }
  return {
    reason: `${label} did not report a usable model.`,
    nextStep: `Authenticate or configure a usable ${label} model, then check the connection again.`,
  };
}

const OUTSIDE_DRIVER_QUARANTINE_COPY = {
  reason:
    "This provider's driver stopped three times within a minute, so Octant holds this version of it.",
  nextStep:
    "Restarting Octant does not lift the hold. Install another version of the driver package and trust it; this provider moves to it.",
} as const;

/**
 * Why an outside provider's driver is held and what lifts it, or nothing. The
 * hold is journaled on the provider, so it is read from the record itself and
 * shown whether or not a check has run, and while the provider is off.
 */
export function outsideDriverHoldGuidance(
  instance: ProviderInstance,
): { readonly reason: string; readonly nextStep: string } | undefined {
  return isOutsideDriverProviderInstance(instance) && isOutsideDriverQuarantined(instance)
    ? OUTSIDE_DRIVER_QUARANTINE_COPY
    : undefined;
}

export function providerRefusalGuidance(
  instance: ProviderInstance,
  observed: ProviderObservedState | undefined,
): { readonly reason: string; readonly nextStep: string } | undefined {
  const held = outsideDriverHoldGuidance(instance);
  if (held !== undefined) return held;
  if (observed?.reason === undefined) return undefined;
  const copy = providerRefusalCopy(
    observed.signInNotOffered === true ? "sign-in-not-offered" : observed.reason,
    instance,
  );
  const withheld = providerWithheldReason(instance, observed);
  return withheld === undefined ? copy : { ...copy, reason: withheld };
}

/**
 * The host's reason a bundled driver is withheld, or undefined. The host sends
 * it for an Off instance too, so the card can say why before anyone turns it
 * on; the renderer keeps no copy of it.
 */
export function providerWithheldReason(
  instance: ProviderInstance,
  observed: ProviderObservedState | undefined,
): string | undefined {
  return observed?.reason === "driver-not-admitted" && !isOutsideDriverProviderInstance(instance)
    ? observed.message
    : undefined;
}

export function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).replaceAll("-", " ");
}

export function providerConfiguredBinaryPath(instance: ProviderInstance): string | undefined {
  return "binaryPath" in instance.configuration ? instance.configuration.binaryPath : undefined;
}

/** How a Claude account signs in, in the words Settings uses for it. */
export function claudeAuthenticationLabel(authentication: ClaudeAuthentication): string {
  switch (authentication) {
    case "api-key":
      return "Anthropic API key";
    case "gateway":
      return "Gateway";
    default:
      return "Claude subscription";
  }
}

export function providerAuthenticationFact(instance: ProviderInstance): string | undefined {
  const { configuration, driverKind } = instance;
  if (!("authentication" in configuration) || configuration.authentication === undefined) {
    return undefined;
  }
  if (driverKind === "claude") {
    return claudeAuthenticationLabel(configuration.authentication);
  }
  return titleCase(configuration.authentication);
}

/** Authoritative probe message, binary, version, auth, and capability confirmation. */
export function incompatibleReadinessFacts(
  instance: ProviderInstance,
  observed: ProviderObservedState | undefined,
): ReadonlyArray<{ readonly label: string; readonly value: string }> {
  const binaryPath = providerConfiguredBinaryPath(instance);
  const authentication = providerAuthenticationFact(instance);
  const capabilities = observed?.capabilities;
  const confirmed =
    capabilities === undefined
      ? []
      : capabilityLabels.filter(([key]) => capabilities[key] === "supported");
  const refused =
    capabilities === undefined
      ? []
      : capabilityLabels.filter(([key]) => capabilities[key] === "unsupported");
  const capabilityMismatch =
    confirmed.length === 0
      ? "Not confirmed"
      : refused.length === 0
        ? "None reported"
        : refused.map(([, label]) => label).join(", ");
  return [
    {
      label: "System check",
      value:
        providerRefusalGuidance(instance, observed)?.reason ??
        observed?.message ??
        "No incompatibility detail was recorded on this computer.",
    },
    ...(binaryPath === undefined ? [] : [{ label: "Binary", value: binaryPath }]),
    { label: "Version", value: observed?.detectedVersion ?? "Unavailable" },
    ...providerProcessDiagnosticFacts(observed),
    ...(authentication === undefined ? [] : [{ label: "Authentication", value: authentication }]),
    { label: "Capabilities", value: capabilityMismatch },
  ];
}

export function providerProcessDiagnosticFacts(
  observed: ProviderObservedState | undefined,
): ReadonlyArray<{ readonly label: string; readonly value: string }> {
  const diagnostic = observed?.diagnostic;
  if (diagnostic === undefined) return [];
  const processResult =
    diagnostic.kind === "exited" && diagnostic.exitCode !== undefined
      ? `Exited with code ${diagnostic.exitCode}`
      : diagnostic.kind === "signaled" && diagnostic.signal !== undefined
        ? `Ended by ${diagnostic.signal}`
        : titleCase(diagnostic.kind);
  return [
    { label: "Failure stage", value: titleCase(diagnostic.stage) },
    { label: "Process result", value: processResult },
    ...(diagnostic.stderrContext === undefined
      ? []
      : [{ label: "Safe stderr context", value: diagnostic.stderrContext }]),
  ];
}

/** One sentence naming how the provider process last failed, for the card's first line. */
export function providerProcessFailureSummary(
  label: string,
  observed: ProviderObservedState | undefined,
): string | undefined {
  const diagnostic = observed?.diagnostic;
  if (diagnostic === undefined) return undefined;
  const stage = diagnostic.stage.replaceAll("-", " ");
  const result =
    diagnostic.kind === "exited" && diagnostic.exitCode !== undefined
      ? `exited with code ${diagnostic.exitCode}`
      : diagnostic.kind === "signaled" && diagnostic.signal !== undefined
        ? `was ended by ${diagnostic.signal}`
        : diagnostic.kind === "spawn-failed"
          ? "could not be started"
          : diagnostic.kind === "timed-out"
            ? "timed out"
            : `stopped (${diagnostic.kind.replaceAll("-", " ")})`;
  const detail = diagnostic.stderrContext === undefined ? "" : ` ${diagnostic.stderrContext}`;
  return `${label} ${result} during ${stage}.${detail}`;
}

export function formatProbeTimestamp(value: string): string {
  return probeTimestampFormatter.format(new Date(value));
}

/** Whether the latest scan found this instance's own runtime on the host. */
export function isDetectedLocally(
  instance: ProviderInstance,
  snapshot: DiscoverySnapshot | undefined,
): boolean {
  if (snapshot === undefined || snapshot.status === "failed" || snapshot.status === "cancelled") {
    return false;
  }
  if (instance.driverKind === "ollama") {
    return snapshot.candidates.some((candidate) => candidate.driverKind === "ollama");
  }
  const binaryPath = providerBinaryPath(instance);
  return (
    binaryPath !== undefined &&
    snapshot.candidates.some(
      (candidate) =>
        candidate.driverKind === instance.driverKind &&
        (candidate.binaryPath === binaryPath || candidate.discoveredPath === binaryPath),
    )
  );
}

export function providerBinaryPath(instance: ProviderInstance): string | undefined {
  if (instance.driverKind === "opencode" && instance.configuration.serverUrl !== undefined)
    return undefined;
  return "binaryPath" in instance.configuration ? instance.configuration.binaryPath : undefined;
}

/**
 * Whether the current scan searched the directory holding this path and found
 * nothing for this provider. Silence about a directory the scan never visited,
 * or a driverKind the scan never finished, proves nothing, so a missing or
 * pre-`searchedDirectories` snapshot never proves absence.
 */
export function isAbsenceProven(
  binaryPath: string,
  driverKind: ProviderInstance["driverKind"],
  snapshot: DiscoverySnapshot | undefined,
): boolean {
  if (snapshot === undefined || snapshot.status === "failed" || snapshot.status === "cancelled") {
    return false;
  }
  const coverage = snapshot.searchedDirectories;
  if (coverage === undefined || coverage.length === 0) return false;
  const directory = directoryOf(binaryPath);
  const driverCoverage = coverage.find((entry) => entry.driverKind === driverKind);
  if (driverCoverage === undefined) return false;
  return driverCoverage.directories.some((candidate) => candidate === directory);
}

/** The parent directory of an absolute path, without node's path module. */
function directoryOf(path: string): string {
  const separator = path.lastIndexOf("/");
  return separator <= 0 ? "/" : path.slice(0, separator);
}
