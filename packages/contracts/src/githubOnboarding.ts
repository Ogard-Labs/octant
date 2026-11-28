import { Schema } from "effect";

const strict = { parseOptions: { onExcessProperty: "error" as const } };
const SECRETISH =
  /(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,}|bearer\s+|token=|authorization)/i;
const safeText = (limit: number) =>
  Schema.NonEmptyTrimmedString.pipe(
    Schema.maxLength(limit),
    Schema.filter((value) => !SECRETISH.test(value) && !value.includes("\0")),
  );

const HOSTNAME_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Strict lowercase multi-label DNS hostname for github.com or GitHub Enterprise. */
export const GithubHostname = Schema.String.pipe(
  Schema.maxLength(253),
  Schema.filter(
    (value) =>
      HOSTNAME_PATTERN.test(value) && !SECRETISH.test(value) && !/^\d+(?:\.\d+)+$/.test(value),
  ),
);
export type GithubHostname = typeof GithubHostname.Type;

/** Strict `gh` account login, including GitHub Enterprise Managed User underscores. */
export const GithubProfileLogin = safeText(128).pipe(
  Schema.filter((value) => /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,126}[A-Za-z0-9])?$/.test(value)),
);
export type GithubProfileLogin = typeof GithubProfileLogin.Type;

/** Identifies one signed-in `gh` profile on this host. */
export const GithubProfileRef = Schema.Struct({
  host: GithubHostname,
  login: GithubProfileLogin,
}).annotations(strict);
export type GithubProfileRef = typeof GithubProfileRef.Type;

export const GithubProfileState = Schema.Literal(
  "ready",
  "insecure-storage",
  "non-https",
  "error",
  "unavailable",
);
export type GithubProfileState = typeof GithubProfileState.Type;

/** One signed-in `gh` account observed on this host, across github.com and Enterprise hosts. */
export const GithubConnectedProfile = Schema.Struct({
  host: GithubHostname,
  login: GithubProfileLogin,
  active: Schema.Boolean,
  gitProtocol: Schema.Literal("https", "ssh", "unknown"),
  scopes: Schema.Array(safeText(128)).pipe(Schema.maxItems(64)),
  state: GithubProfileState,
  remediation: Schema.optional(safeText(256)),
}).annotations(strict);
export type GithubConnectedProfile = typeof GithubConnectedProfile.Type;

export const GithubProfileList = Schema.Struct({
  status: Schema.Literal("ready", "external-token", "unavailable"),
  profiles: Schema.Array(GithubConnectedProfile).pipe(Schema.maxItems(32)),
  remediation: Schema.optional(safeText(256)),
}).annotations(strict);
export type GithubProfileList = typeof GithubProfileList.Type;

export const GithubAuthenticationState = Schema.Literal(
  "ready",
  "scope-limited",
  "unauthorized",
  "insecure-storage",
  "external-token",
  "rate-limited",
  "unavailable",
);
export type GithubAuthenticationState = typeof GithubAuthenticationState.Type;

export const GithubCapabilityKind = Schema.Literal(
  "repository-catalogue",
  "issues-read",
  "pull-requests-read",
  "projects-read",
);
export type GithubCapabilityKind = typeof GithubCapabilityKind.Type;

export const GithubCapability = Schema.Struct({
  kind: GithubCapabilityKind,
  available: Schema.Boolean,
  remediation: Schema.optional(safeText(160)),
}).annotations(strict);
export type GithubCapability = typeof GithubCapability.Type;

export const GithubAccount = Schema.Struct({
  login: safeText(128),
  gitProtocol: Schema.Literal("https"),
  scopes: Schema.Array(safeText(128)).pipe(Schema.maxItems(64)),
}).annotations(strict);
export type GithubAccount = typeof GithubAccount.Type;

/** A pinned, token-free device-flow handoff for a paired headless client. */
export const GithubAuthenticationInteraction = Schema.Struct({
  kind: Schema.Literal("device-flow"),
  // This endpoint is fixed by GitHub's device flow; never relay a URL parsed
  // from interactive CLI output into a renderer.
  verificationUri: Schema.Literal("https://github.com/login/device"),
  userCode: safeText(64).pipe(Schema.filter((value) => /^[A-Z0-9-]+$/.test(value))),
}).annotations(strict);
export type GithubAuthenticationInteraction = typeof GithubAuthenticationInteraction.Type;

export const GithubAuthenticationSnapshot = Schema.Struct({
  state: GithubAuthenticationState,
  account: Schema.optional(GithubAccount),
  capabilities: Schema.Array(GithubCapability).pipe(Schema.maxItems(8)),
  remediation: Schema.optional(safeText(256)),
  interaction: Schema.optional(GithubAuthenticationInteraction),
}).annotations(strict);
export type GithubAuthenticationSnapshot = typeof GithubAuthenticationSnapshot.Type;

export const GithubAuthenticationCommand = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal("setup"),
    confirmation: Schema.Literal("confirm-github-setup"),
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("refresh"),
    confirmation: Schema.Literal("confirm-github-refresh"),
    scopes: Schema.Array(Schema.Literal("read:project")).pipe(
      Schema.minItems(1),
      Schema.maxItems(1),
    ),
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("logout"),
    confirmation: Schema.Literal("confirm-github-local-logout"),
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("migrate-storage"),
    confirmation: Schema.Literal("confirm-github-storage-migration"),
  }).annotations(strict),
);
export type GithubAuthenticationCommand = typeof GithubAuthenticationCommand.Type;

export const decodeGithubAuthenticationSnapshot = Schema.decodeUnknownSync(
  GithubAuthenticationSnapshot,
);
export const decodeGithubAuthenticationCommand = Schema.decodeUnknownSync(
  GithubAuthenticationCommand,
);
export const decodeGithubProfileList = Schema.decodeUnknownSync(GithubProfileList);
export const decodeGithubProfileRef = Schema.decodeUnknownSync(GithubProfileRef);
