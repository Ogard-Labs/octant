import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { Schema } from "effect";

const SECRETISH =
  /(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,}|bearer\s+|token=|authorization)/i;
const safeText = (limit: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(limit),
    Schema.makeFilter((value) => !SECRETISH.test(value) && !value.includes("\0")),
  );

const HOSTNAME_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Strict lowercase multi-label DNS hostname for github.com or GitHub Enterprise. */
export const GithubHostname = Schema.String.check(
  Schema.isMaxLength(253),
  Schema.makeFilter(
    (value) =>
      HOSTNAME_PATTERN.test(value) && !SECRETISH.test(value) && !/^\d+(?:\.\d+)+$/.test(value),
  ),
);
export type GithubHostname = typeof GithubHostname.Type;

/**
 * The host a GitHub repository lives on: a {@link GithubHostname}, with the
 * port an HTTPS remote names, such as `ghe.example.com:8443`. `gh` is
 * addressed with this whole value and matches its profiles against it.
 */
export const GithubRepositoryHost = Schema.String.check(
  Schema.makeFilter((value) => {
    const [name = "", port, ...rest] = value.split(":");
    return (
      rest.length === 0 &&
      Schema.is(GithubHostname)(name) &&
      (port === undefined || (/^[1-9]\d{0,4}$/.test(port) && Number(port) < 65_536))
    );
  }),
);
export type GithubRepositoryHost = typeof GithubRepositoryHost.Type;

/** Strict `gh` account login, including GitHub Enterprise Managed User underscores. */
export const GithubProfileLogin = safeText(128).check(
  Schema.makeFilter((value) => /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,126}[A-Za-z0-9])?$/.test(value)),
);
export type GithubProfileLogin = typeof GithubProfileLogin.Type;

/**
 * Identifies one signed-in `gh` profile on this host. Its host carries the
 * port `gh auth login --hostname` was given, like a repository host.
 */
export const GithubProfileRef = Schema.Struct({
  host: GithubRepositoryHost,
  login: GithubProfileLogin,
});
export type GithubProfileRef = typeof GithubProfileRef.Type;

export const GithubProfileState = Schema.Literals([
  "ready",
  "insecure-storage",
  "non-https",
  "error",
  "unavailable",
]);
export type GithubProfileState = typeof GithubProfileState.Type;

/** One signed-in `gh` account observed on this host, across github.com and Enterprise hosts. */
export const GithubConnectedProfile = Schema.Struct({
  host: GithubRepositoryHost,
  login: GithubProfileLogin,
  active: Schema.Boolean,
  gitProtocol: Schema.Literals(["https", "ssh", "unknown"]),
  scopes: Schema.Array(safeText(128)).check(Schema.isMaxLength(64)),
  state: GithubProfileState,
  remediation: Schema.optional(safeText(256)),
});
export type GithubConnectedProfile = typeof GithubConnectedProfile.Type;

export const GithubProfileList = Schema.Struct({
  status: Schema.Literals(["ready", "external-token", "unavailable"]),
  profiles: Schema.Array(GithubConnectedProfile).check(Schema.isMaxLength(32)),
  remediation: Schema.optional(safeText(256)),
});
export type GithubProfileList = typeof GithubProfileList.Type;

export const GithubAuthenticationState = Schema.Literals([
  "ready",
  "scope-limited",
  "unauthorized",
  "insecure-storage",
  "external-token",
  "rate-limited",
  "unavailable",
]);
export type GithubAuthenticationState = typeof GithubAuthenticationState.Type;

export const GithubCapabilityKind = Schema.Literals([
  "repository-catalogue",
  "issues-read",
  "pull-requests-read",
  "projects-read",
]);
export type GithubCapabilityKind = typeof GithubCapabilityKind.Type;

export const GithubCapability = Schema.Struct({
  kind: GithubCapabilityKind,
  available: Schema.Boolean,
  remediation: Schema.optional(safeText(160)),
});
export type GithubCapability = typeof GithubCapability.Type;

export const GithubAccount = Schema.Struct({
  login: safeText(128),
  gitProtocol: Schema.Literal("https"),
  scopes: Schema.Array(safeText(128)).check(Schema.isMaxLength(64)),
});
export type GithubAccount = typeof GithubAccount.Type;

/** A pinned, token-free device-flow handoff for a paired headless client. */
export const GithubAuthenticationInteraction = Schema.Struct({
  kind: Schema.Literal("device-flow"),
  // This endpoint is fixed by GitHub's device flow; never relay a URL parsed
  // from interactive CLI output into a renderer.
  verificationUri: Schema.Literal("https://github.com/login/device"),
  userCode: safeText(64).check(Schema.makeFilter((value) => /^[A-Z0-9-]+$/.test(value))),
});
export type GithubAuthenticationInteraction = typeof GithubAuthenticationInteraction.Type;

export const GithubAuthenticationSnapshot = Schema.Struct({
  state: GithubAuthenticationState,
  account: Schema.optional(GithubAccount),
  capabilities: Schema.Array(GithubCapability).check(Schema.isMaxLength(8)),
  remediation: Schema.optional(safeText(256)),
  interaction: Schema.optional(GithubAuthenticationInteraction),
});
export type GithubAuthenticationSnapshot = typeof GithubAuthenticationSnapshot.Type;

export const GithubAuthenticationCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("setup"),
    confirmation: Schema.Literal("confirm-github-setup"),
  }),
  Schema.Struct({
    kind: Schema.Literal("refresh"),
    confirmation: Schema.Literal("confirm-github-refresh"),
    scopes: Schema.Array(Schema.Literal("read:project")).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(1),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("logout"),
    confirmation: Schema.Literal("confirm-github-local-logout"),
  }),
  Schema.Struct({
    kind: Schema.Literal("migrate-storage"),
    confirmation: Schema.Literal("confirm-github-storage-migration"),
  }),
]);
export type GithubAuthenticationCommand = typeof GithubAuthenticationCommand.Type;

export const decodeGithubAuthenticationSnapshot = Schema.decodeUnknownSync(
  GithubAuthenticationSnapshot,
  STRICT_DECODE_OPTIONS,
);
export const decodeGithubAuthenticationCommand = Schema.decodeUnknownSync(
  GithubAuthenticationCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeGithubProfileList = Schema.decodeUnknownSync(
  GithubProfileList,
  STRICT_DECODE_OPTIONS,
);
export const decodeGithubProfileRef = Schema.decodeUnknownSync(
  GithubProfileRef,
  STRICT_DECODE_OPTIONS,
);
