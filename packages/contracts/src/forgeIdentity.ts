import { Schema } from "effect";
import { GITHUB_SECRET, GITLAB_SECRET, GitlabLogin } from "./forgeAccountText";
import { GithubProfileLogin, GithubRepositoryHost } from "./githubOnboarding";
import { PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

const encoder = new TextEncoder();

/**
 * The forge a repository lives on, as an open token such as `github` or
 * `gitlab`. Domain code that meets a forge it does not know fails closed.
 */
export const ForgeKind = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{1,31}$/)).pipe(
  Schema.brand("ForgeKind"),
);
export type ForgeKind = typeof ForgeKind.Type;

/**
 * A forge host: a DNS name (never an IP literal) with an optional port from 1
 * to 65535, held to the same check as a GitHub repository host.
 */
export const ForgeHost = GithubRepositoryHost.pipe(Schema.brand("ForgeHost"));
export type ForgeHost = typeof ForgeHost.Type;

/** Only the host and username needed to match the person's review requests. */
export const ForgeAccount = Schema.Union([
  Schema.Struct({
    forge: Schema.Literal("github"),
    host: GithubRepositoryHost,
    login: GithubProfileLogin,
  }),
  Schema.Struct({
    forge: Schema.Literal("gitlab"),
    host: GithubRepositoryHost,
    login: GitlabLogin,
  }),
]).check(
  Schema.makeFilter(
    ({ host, login }) =>
      !GITLAB_SECRET.test(host) && !GITLAB_SECRET.test(login) && !GITHUB_SECRET.test(login),
  ),
);
export type ForgeAccount = typeof ForgeAccount.Type;

/** Up to 32 GitHub profiles and 64 GitLab hosts. */
export const ForgeAccounts = Schema.Array(ForgeAccount).check(Schema.isMaxLength(96));
export type ForgeAccounts = typeof ForgeAccounts.Type;

export const MIN_FORGE_REPOSITORY_PATH_SEGMENTS = 2;
export const MAX_FORGE_REPOSITORY_PATH_SEGMENTS = 22;
export const MAX_FORGE_REPOSITORY_PATH_BYTES = 1_024;

const FORGE_PATH_SEGMENT = /^[A-Za-z0-9_.-]{1,255}$/;

/**
 * A repository's path on its host: 2 to 22 segments joined by `/`, such as
 * GitHub's `owner/name` or a GitLab project nested in subgroups. Each segment
 * is 1 to 255 characters of `[A-Za-z0-9_.-]` and never `.` or `..`, which
 * admits every owner and name GitHub's own patterns admit (`.github`, a name
 * starting with `-`). Stored as observed; compared ignoring ASCII case.
 */
export const ForgeRepositoryPath = Schema.String.check(
  Schema.makeFilter((value) => {
    if (encoder.encode(value).byteLength > MAX_FORGE_REPOSITORY_PATH_BYTES) return false;
    const segments = value.split("/");
    return (
      segments.length >= MIN_FORGE_REPOSITORY_PATH_SEGMENTS &&
      segments.length <= MAX_FORGE_REPOSITORY_PATH_SEGMENTS &&
      segments.every(
        (segment) => FORGE_PATH_SEGMENT.test(segment) && segment !== "." && segment !== "..",
      )
    );
  }),
).pipe(Schema.brand("ForgeRepositoryPath"));
export type ForgeRepositoryPath = typeof ForgeRepositoryPath.Type;

/**
 * The forge's own id for the base (target) repository: GitHub's repository
 * node ID, or GitLab's numeric `target_project_id` as a decimal string.
 */
export const ForgeRepositoryId = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9+/=_-]{1,128}$/),
).pipe(Schema.brand("ForgeRepositoryId"));
export type ForgeRepositoryId = typeof ForgeRepositoryId.Type;

/**
 * The forge's own id for one change request, read according to its
 * repository's forge: GitHub's pull-request node ID, or a GitLab merge
 * request's REST global `id` as a decimal string (never a `gid://` URI).
 */
export const ChangeRequestForgeId = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9+/=_-]{1,128}$/),
).pipe(Schema.brand("ChangeRequestForgeId"));
export type ChangeRequestForgeId = typeof ChangeRequestForgeId.Type;

/** Which repository on which host of which forge; equal when all three match. */
export const ForgeRepositoryCoordinates = Schema.Struct({
  forge: ForgeKind,
  host: ForgeHost,
  path: ForgeRepositoryPath,
});
export type ForgeRepositoryCoordinates = typeof ForgeRepositoryCoordinates.Type;

/** A repository with the forge's own id for it, once the forge supplied one. */
export const ForgeRepository = Schema.Struct({
  ...ForgeRepositoryCoordinates.fields,
  forgeId: Schema.optional(ForgeRepositoryId),
});
export type ForgeRepository = typeof ForgeRepository.Type;

/**
 * One change request in its repository: GitHub's pull request `#n` or
 * GitLab's merge request `!iid`, with the forge's own id once supplied.
 */
export const ChangeRequestIdentity = Schema.Struct({
  number: PositiveInt,
  forgeId: Schema.optional(ChangeRequestForgeId),
});
export type ChangeRequestIdentity = typeof ChangeRequestIdentity.Type;

export const decodeForgeKind = Schema.decodeUnknownSync(ForgeKind, STRICT_DECODE_OPTIONS);
export const decodeForgeHost = Schema.decodeUnknownSync(ForgeHost, STRICT_DECODE_OPTIONS);
export const decodeForgeRepositoryPath = Schema.decodeUnknownSync(
  ForgeRepositoryPath,
  STRICT_DECODE_OPTIONS,
);
export const decodeForgeRepository = Schema.decodeUnknownSync(
  ForgeRepository,
  STRICT_DECODE_OPTIONS,
);
export const decodeChangeRequestIdentity = Schema.decodeUnknownSync(
  ChangeRequestIdentity,
  STRICT_DECODE_OPTIONS,
);
