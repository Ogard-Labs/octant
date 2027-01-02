import type {
  DiscoveryCandidate,
  DiscoverySnapshot,
  FirstRunOnboardingStatus,
  ProviderDriverKind,
} from "@octant/contracts";
import { ACP_AGENT_KINDS } from "@octant/contracts/acp-agent-profiles";
import { isMediaProfileDriverKind } from "./providerPolicy";

export type DiscoveryPolicyDecision =
  | { readonly kind: "allowed" }
  | { readonly kind: "denied"; readonly reason: string };

export function isDuplicateInstallation(
  candidate: DiscoveryCandidate,
  existing: ReadonlyArray<DiscoveryCandidate>,
): boolean {
  return existing.some(
    (other) =>
      other.driverKind === candidate.driverKind && other.binaryPath === candidate.binaryPath,
  );
}

export function groupByDriverKind(
  candidates: ReadonlyArray<DiscoveryCandidate>,
): ReadonlyMap<string, ReadonlyArray<DiscoveryCandidate>> {
  const groups = new Map<string, DiscoveryCandidate[]>();
  for (const candidate of candidates) {
    const list = groups.get(candidate.driverKind) ?? [];
    list.push(candidate);
    groups.set(candidate.driverKind, list);
  }
  return groups;
}

export function isScanStale(snapshot: DiscoverySnapshot, maxAgeMs: number, now: number): boolean {
  const scannedAt = new Date(snapshot.scannedAt).getTime();
  return now - scannedAt > maxAgeMs;
}

/** CLI drivers that can be auto-detected by scanning PATH and platform locations. */
const AUTO_DETECTABLE_DRIVERS: ReadonlySet<ProviderDriverKind> = new Set([
  "codex",
  "claude",
  "opencode",
  "pi",
  "oh-my-pi",
  "ollama",
  ...ACP_AGENT_KINDS,
]);

const MANUAL_ENDPOINT_DRIVERS: ReadonlySet<ProviderDriverKind> = new Set([
  "openai-compatible",
  "anthropic-compatible",
  "azure-foundry",
  "amazon-bedrock",
]);

export function canAutoDetectDriverKind(driverKind: ProviderDriverKind): boolean {
  return AUTO_DETECTABLE_DRIVERS.has(driverKind);
}

export function requiresManualEndpoint(driverKind: ProviderDriverKind): boolean {
  return MANUAL_ENDPOINT_DRIVERS.has(driverKind);
}

export function isUnclassifiedDriverKind(driverKind: ProviderDriverKind): boolean {
  return (
    !canAutoDetectDriverKind(driverKind) &&
    !requiresManualEndpoint(driverKind) &&
    !isMediaProfileDriverKind(driverKind)
  );
}

function openCodeBinaryName(binaryPath: string): string {
  return binaryPath.toLowerCase().split(/[\\/]/u).at(-1) ?? "";
}

function isReleasedOpenCodeBinaryPath(binaryPath: string): boolean {
  const name = openCodeBinaryName(binaryPath);
  return name === "opencode" || name === "opencode.exe";
}

interface GrokCandidateSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly stable: boolean;
}

function grokCandidateVersion(version: string | undefined): GrokCandidateSemver | undefined {
  if (version === undefined) return undefined;
  const match =
    /^(?:grok\s+)?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?(?:\s|$)/.exec(
      version.trim(),
    );
  if (match === null) return undefined;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    stable: match[4] === undefined,
  };
}

function compareGrokSemver(left: GrokCandidateSemver, right: GrokCandidateSemver): number {
  if (left.major !== right.major) return left.major - right.major;
  if (left.minor !== right.minor) return left.minor - right.minor;
  if (left.patch !== right.patch) return left.patch - right.patch;
  return Number(left.stable) - Number(right.stable);
}

export function selectPreferredCandidate(
  candidates: ReadonlyArray<DiscoveryCandidate>,
): DiscoveryCandidate | undefined {
  // OpenCode 2 is the current provider runtime and ships as `opencode`;
  // `opencode2` is the earlier beta name. Both mark the OpenCode 2 runtime,
  // so the released name wins when both are discovered and a beta-only
  // install is still preferred over anything else in the family.
  const openCode2 =
    candidates.find(
      (candidate) =>
        candidate.driverKind === "opencode" && isReleasedOpenCodeBinaryPath(candidate.binaryPath),
    ) ??
    candidates.find(
      (candidate) =>
        candidate.driverKind === "opencode" && isOpenCode2BinaryPath(candidate.binaryPath),
    );
  if (openCode2 !== undefined) return openCode2;

  // Grok Build 2.x installs into `~/.local/bin/grok` (and `~/.grok/bin/grok`),
  // while older 1.x npm builds often remain earlier on PATH (for example
  // `/opt/homebrew/bin/grok`). Prefer the newest reported release (and stable
  // over prerelease when cores tie) so the unified 2.x binary wins over a
  // stale 1.x or prerelease install.
  if (candidates.some((candidate) => candidate.driverKind === "grok")) {
    let best: DiscoveryCandidate | undefined;
    let bestVersion: GrokCandidateSemver | undefined;
    for (const candidate of candidates) {
      if (candidate.driverKind !== "grok") continue;
      const version = grokCandidateVersion(candidate.version);
      if (best === undefined) {
        best = candidate;
        bestVersion = version;
        continue;
      }
      if (
        version !== undefined &&
        (bestVersion === undefined || compareGrokSemver(version, bestVersion) > 0)
      ) {
        best = candidate;
        bestVersion = version;
      }
    }
    if (best !== undefined) return best;
  }

  return candidates[0];
}

/**
 * The OpenCode 2 executables name the current runtime wherever it is
 * installed: released builds ship `opencode`, and `opencode2` names the
 * earlier beta kept as a fallback.
 *
 * Discovery's preference and the server's driver routing read this one rule,
 * so the candidate this policy prefers is the candidate the factory routes to
 * the OpenCode 2 profile. A display name is deliberately not consulted: it is
 * user-editable and would let a renamed row change which driver runs.
 */
export function isOpenCode2BinaryPath(binaryPath: string): boolean {
  const name = openCodeBinaryName(binaryPath);
  return (
    name === "opencode" ||
    name === "opencode.exe" ||
    name === "opencode2" ||
    name === "opencode2.exe"
  );
}

/**
 * Driver kinds first run may create enabled when a scan is eligible.
 * Every other auto-detected runtime stays disabled until the user switches it
 * on. This list is the product default, not a readiness ranking.
 */
const FIRST_RUN_ENABLED_DRIVER_KINDS: ReadonlySet<ProviderDriverKind> = new Set([
  "claude",
  "codex",
]);

/**
 * Whether this scan may create Claude Code or Codex enabled.
 *
 * Eligibility is a one-shot host fact: first-run onboarding still pending,
 * and no provider instance of any driver has been recorded yet. An empty
 * registry after completed or skipped onboarding must not reopen this
 * policy, and a pending host that already recorded a provider choice must
 * not enable a later detection. Callers decide this once per scan so both
 * supported defaults can enable together.
 */
export function isFirstRunDiscoveryEnablementEligible(input: {
  readonly firstRunOnboarding: FirstRunOnboardingStatus;
  readonly existingInstanceCount: number;
}): boolean {
  return input.firstRunOnboarding === "pending" && input.existingInstanceCount === 0;
}

/**
 * Initial enabled state for an auto-registered discovery candidate.
 *
 * Enabled is independent of candidate readiness: detection does not assert
 * authentication, reachability, or compatibility.
 */
export function initialEnabledForDiscovery(input: {
  readonly driverKind: ProviderDriverKind;
  readonly firstRunEnablementEligible: boolean;
}): boolean {
  return input.firstRunEnablementEligible && FIRST_RUN_ENABLED_DRIVER_KINDS.has(input.driverKind);
}

export function shouldAutoRegisterCandidate(input: {
  candidate: DiscoveryCandidate;
  existingInstances: ReadonlyArray<{ driverKind: ProviderDriverKind; binaryPath: string }>;
}): DiscoveryPolicyDecision {
  const { candidate, existingInstances } = input;

  if (!canAutoDetectDriverKind(candidate.driverKind)) {
    return {
      kind: "denied",
      reason: "Driver kind cannot be auto-detected from discovery scan.",
    };
  }

  if (existingInstances.some((instance) => instance.driverKind === candidate.driverKind)) {
    return {
      kind: "denied",
      reason: "An instance already exists for this driver family.",
    };
  }

  return { kind: "allowed" };
}
