import { Schema } from "effect";
import type { ForgeHost } from "./forgeIdentity";
import { GithubRepositoryHost } from "./githubOnboarding";

/**
 * What Settings › GitLab reads: the person's `glab` and one row per GitLab
 * host a Project's remote names. The login belongs to `glab`; Octant offers
 * no sign-in or sign-out of its own, only the command to run. No token, token
 * prefix or glab output ever appears here.
 */

/**
 * `ForgeHost`, rebuilt from the same host check rather than imported: a value
 * import made Settings › GitLab share `forgeIdentity` with the first-load
 * pull-request chunk, and the bundler split it into a chunk of its own, adding
 * about 320 B of gzip to the first renderer load. The annotation keeps the two
 * schemas the same type.
 */
const GitlabForgeHost: Schema.Codec<ForgeHost, string> = GithubRepositoryHost.pipe(
  Schema.brand("ForgeHost"),
);

const TOKENISH =
  /(?:\b(?:glpat|gloas|gldt|glrtr?|glcbt|gljsrt|glptt|glft|glimt|glagent|glwt|glsoat|glffct)-[A-Za-z0-9_-]{8,}|GR1348941[A-Za-z0-9_-]{8,}|bearer\s+|token=|private-token)/i;
const line = (limit: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(limit),
    Schema.makeFilter((value) => !TOKENISH.test(value) && !value.includes("\0")),
  );

/** A version as `major.minor` or `major.minor.patch`, such as `19.4` or `1.140.0`. */
const VersionText = Schema.String.check(Schema.isPattern(/^\d{1,4}\.\d{1,4}(?:\.\d{1,6})?$/));

/** A GitLab username. */
const GitlabLogin = Schema.String.check(
  Schema.isMaxLength(255),
  Schema.isPattern(/^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/),
);

export const GitlabTokenKind = Schema.Literals(["pat", "oauth2"]);
export type GitlabTokenKind = typeof GitlabTokenKind.Type;

export const GitlabSignedOutReason = Schema.Literals([
  /** glab holds no login on the host. */
  "no-login",
  /** glab could not renew an OAuth login. */
  "refresh-failed",
  /** The keychain was locked or could not be reached. */
  "keychain",
  /** glab did not answer within its deadline, as a hanging keychain does. */
  "timeout",
  /** GitLab refused the login, after glab read it again. */
  "refused",
  /** The login cannot read the GitLab API: a token without read_api. */
  "insufficient-scope",
  /** glab is not installed, or is older than 1.130.0. */
  "glab-missing",
]);
export type GitlabSignedOutReason = typeof GitlabSignedOutReason.Type;

export const GitlabUnconnectedReason = Schema.Literals([
  /** Another forge claims the host too, so neither answers for it. */
  "two-forges",
  /** glab sends the host's API calls to another host. */
  "different-api-host",
  /** glab holds a CI job token, which cannot act for a person. */
  "job-token",
  /** The host asks for a client certificate, which Octant does not send. */
  "client-certificate",
  /** The host's certificate is not trusted by the system store. */
  "untrusted-certificate",
  /** The host could not be reached. */
  "unreachable",
  /** A host that is no recognised GitLab name and where glab holds no login. */
  "unknown-host",
]);
export type GitlabUnconnectedReason = typeof GitlabUnconnectedReason.Type;

/**
 * One host's state. `line` is the sentence Settings shows, written by the
 * server; `signInCommand` is the command to copy.
 */
export const GitlabHostConnection = Schema.Union([
  Schema.Struct({
    state: Schema.Literal("connected"),
    host: GitlabForgeHost,
    login: GitlabLogin,
    gitlabVersion: VersionText,
    tokenKind: GitlabTokenKind,
    /** False when glab reaches the host over plain `http`. */
    encrypted: Schema.Boolean,
    line: line(320),
  }),
  Schema.Struct({
    state: Schema.Literal("signed-out"),
    host: GitlabForgeHost,
    reason: GitlabSignedOutReason,
    line: line(320),
    /** Absent when glab itself must be installed first. */
    signInCommand: Schema.optional(line(320)),
  }),
  Schema.Struct({
    state: Schema.Literal("unconnected"),
    /** Named only for a recognised host or one where glab holds a login. */
    host: Schema.optional(GitlabForgeHost),
    reason: GitlabUnconnectedReason,
    line: line(320),
  }),
  Schema.Struct({
    state: Schema.Literal("too-old"),
    host: GitlabForgeHost,
    gitlabVersion: VersionText,
    line: line(320),
  }),
]);
export type GitlabHostConnection = typeof GitlabHostConnection.Type;

export const GitlabCliState = Schema.Union([
  Schema.Struct({ status: Schema.Literal("installed"), version: VersionText }),
  Schema.Struct({ status: Schema.Literal("too-old"), version: VersionText }),
  Schema.Struct({ status: Schema.Literal("missing") }),
]);
export type GitlabCliState = typeof GitlabCliState.Type;

export const GitlabConnectionSnapshot = Schema.Struct({
  glab: GitlabCliState,
  /** The oldest glab Octant reads a login from. */
  minimumGlabVersion: VersionText,
  /** The oldest GitLab Octant connects to. */
  gitlabVersionFloor: VersionText,
  hosts: Schema.Array(GitlabHostConnection).check(Schema.isMaxLength(64)),
});
export type GitlabConnectionSnapshot = typeof GitlabConnectionSnapshot.Type;
