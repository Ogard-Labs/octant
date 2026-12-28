import { Schema } from "effect";
import { IntegrationPullRequestId } from "./integration";
import { PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ThreadId } from "./threadId";
import { UtcTimestamp } from "./events";
import {
  GithubRepositoryName,
  GithubRepositoryNodeId,
  GithubRepositoryOwner,
} from "./githubCatalogue";
import { ProjectId } from "./projects";
import { GithubRepositoryHost } from "./githubOnboarding";
import {
  ChangeRequestIdentity,
  ForgeRepository,
  ForgeRepositoryPath,
  MAX_FORGE_REPOSITORY_PATH_SEGMENTS,
} from "./forgeIdentity";

const encoder = new TextEncoder();

const boundedNonEmptyText = (maximumBytes: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.makeFilter(
      (value) => encoder.encode(value).byteLength <= maximumBytes && !value.includes("\0"),
    ),
  );

const branchName = boundedNonEmptyText(255).check(
  Schema.makeFilter((value) => !/\s/.test(value) && !value.includes("..")),
);

const PullRequestUrl = Schema.String.check(
  Schema.isMaxLength(2_048),
  Schema.makeFilter((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && url.username === "" && url.password === "";
    } catch {
      return false;
    }
  }),
);

/** Fork or base head owner login as observed on github.com; display-only. */
const PullRequestHeadOwner = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.-]{1,128}$/));

/**
 * The namespace a change request's head lives in, as observed: a GitHub
 * owner login, or a GitLab group path with its subgroups. Display-only.
 */
const ChangeRequestHeadNamespace = Schema.String.check(
  Schema.makeFilter((value) => {
    if (encoder.encode(value).byteLength > 1_024) return false;
    const segments = value.split("/");
    return (
      segments.length < MAX_FORGE_REPOSITORY_PATH_SEGMENTS &&
      segments.every(
        (segment) => /^[A-Za-z0-9_.-]{1,255}$/.test(segment) && segment !== "." && segment !== "..",
      )
    );
  }),
);

const uniqueArray = <S extends Schema.Top>(schema: S, maximum: number) =>
  Schema.Array(schema).check(
    Schema.makeFilter(
      (values) =>
        values.length <= maximum &&
        new Set(values.map((value) => String(value))).size === values.length,
    ),
  );

export const MAX_CODE_PULL_REQUEST_LINK_THREADS = 32;

/** Stable host-local identifier of one linked pull request record in the journal. */
export const PullRequestLinkId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("PullRequestLinkId"),
);
export type PullRequestLinkId = typeof PullRequestLinkId.Type;

/** Strict GitHub GraphQL / REST node identity for a pull request on github.com. */
export const GithubPullRequestNodeId = IntegrationPullRequestId;
export type GithubPullRequestNodeId = typeof GithubPullRequestNodeId.Type;

/** Which automated pull-request switch was reconciled during duplicate link merging. */
export const PullRequestSwitchKind = Schema.Literals(["merge-when-ready", "auto-fix", "watch"]);
export type PullRequestSwitchKind = typeof PullRequestSwitchKind.Type;

/** Aggregate type for every linked pull-request identity journal stream. */
export const CODE_PULL_REQUEST_LINK_AGGREGATE = "code-pull-request-link";

export const CODE_PULL_REQUEST_LINK_CREATED = "checkout.pull-request-link-created@1";
/** A link whose repository `@1` cannot hold, such as a nested GitLab path. */
export const CODE_PULL_REQUEST_LINK_CREATED_V2 = "checkout.pull-request-link-created@2";
export const CODE_PULL_REQUEST_LINK_THREAD_ATTACHED =
  "checkout.pull-request-link-thread-attached@1";
export const CODE_PULL_REQUEST_LINK_FORGE_IDS_BACKFILLED =
  "checkout.pull-request-link-forge-ids-backfilled@1";
export const CODE_PULL_REQUEST_LINK_DISPLAY_UPDATED =
  "checkout.pull-request-link-display-updated@1";
/** A display update whose path `@1` cannot hold. A link never changes forge or host. */
export const CODE_PULL_REQUEST_LINK_DISPLAY_UPDATED_V2 =
  "checkout.pull-request-link-display-updated@2";
export const CODE_PULL_REQUEST_LINK_MERGED_INTO = "checkout.pull-request-link-merged-into@1";

/**
 * First journal record of a linked pull request on github.com or a GitHub
 * Enterprise host.
 *
 * `pullRequestNodeId` and `baseRepositoryNodeId` (always the base repository,
 * never a fork's head repository) are recorded whenever GitHub supplied them,
 * and omitted when the host was offline or the forge could not supply them so
 * the link still works on `repositoryOwner`/`repositoryName` + `number` until
 * a later observation backfills the forge IDs.
 */
export const CodePullRequestLinkCreated = Schema.Struct({
  linkId: PullRequestLinkId,
  projectId: ProjectId,
  threadIds: uniqueArray(ThreadId, MAX_CODE_PULL_REQUEST_LINK_THREADS),
  host: GithubRepositoryHost,
  repositoryOwner: GithubRepositoryOwner,
  repositoryName: GithubRepositoryName,
  number: PositiveInt,
  url: Schema.optional(PullRequestUrl),
  baseBranch: Schema.optional(branchName),
  headOwner: Schema.optional(PullRequestHeadOwner),
  headBranch: Schema.optional(branchName),
  pullRequestNodeId: Schema.optional(GithubPullRequestNodeId),
  baseRepositoryNodeId: Schema.optional(GithubRepositoryNodeId),
  linkedAt: UtcTimestamp,
});
export type CodePullRequestLinkCreated = typeof CodePullRequestLinkCreated.Type;

/**
 * `@2` of {@link CodePullRequestLinkCreated}, written only when the identity
 * does not fit `@1`: a forge other than GitHub, a path that is not one
 * GitHub owner and name, or ids `@1` cannot hold. The repository's `forgeId`
 * is always the base (target) repository's.
 */
export const CodePullRequestLinkCreatedV2 = Schema.Struct({
  linkId: PullRequestLinkId,
  projectId: ProjectId,
  threadIds: uniqueArray(ThreadId, MAX_CODE_PULL_REQUEST_LINK_THREADS),
  repository: ForgeRepository,
  changeRequest: ChangeRequestIdentity,
  url: Schema.optional(PullRequestUrl),
  baseBranch: Schema.optional(branchName),
  headOwner: Schema.optional(ChangeRequestHeadNamespace),
  headBranch: Schema.optional(branchName),
  linkedAt: UtcTimestamp,
});
export type CodePullRequestLinkCreatedV2 = typeof CodePullRequestLinkCreatedV2.Type;

/**
 * Records an additional checkout thread linked to an existing pull-request link.
 * Forge-neutral already, so it stays `@1` for every forge.
 */
export const CheckoutPullRequestLinkThreadAttached = Schema.Struct({
  linkId: PullRequestLinkId,
  threadId: ThreadId,
});
export type CheckoutPullRequestLinkThreadAttached =
  typeof CheckoutPullRequestLinkThreadAttached.Type;

/**
 * Backfills missing github.com forge node IDs onto an existing pull-request
 * link without rewriting prior journal entries. It stays `@1` for every
 * forge: the link's `forge` says how to read the ids, so on a GitLab link
 * `pullRequestNodeId` is the merge request's global id and
 * `baseRepositoryNodeId` the target project's id.
 */
export const CodePullRequestLinkForgeIdsBackfilled = Schema.Struct({
  linkId: PullRequestLinkId,
  pullRequestNodeId: Schema.optional(GithubPullRequestNodeId),
  baseRepositoryNodeId: Schema.optional(GithubRepositoryNodeId),
}).check(
  Schema.makeFilter(
    (value) => value.pullRequestNodeId !== undefined || value.baseRepositoryNodeId !== undefined,
  ),
);
export type CodePullRequestLinkForgeIdsBackfilled =
  typeof CodePullRequestLinkForgeIdsBackfilled.Type;

/**
 * Updates mutable display and lookup fields (for example after a repository
 * rename or transfer) while preserving the link, its forge IDs, threads,
 * watches, and switches.
 */
export const CodePullRequestLinkDisplayUpdated = Schema.Struct({
  linkId: PullRequestLinkId,
  repositoryOwner: GithubRepositoryOwner,
  repositoryName: GithubRepositoryName,
  number: PositiveInt,
  url: Schema.optional(PullRequestUrl),
  baseBranch: Schema.optional(branchName),
  headOwner: Schema.optional(PullRequestHeadOwner),
  headBranch: Schema.optional(branchName),
});
export type CodePullRequestLinkDisplayUpdated = typeof CodePullRequestLinkDisplayUpdated.Type;

/** `@2` of {@link CodePullRequestLinkDisplayUpdated}, with the repository's path. */
export const CodePullRequestLinkDisplayUpdatedV2 = Schema.Struct({
  linkId: PullRequestLinkId,
  repositoryPath: ForgeRepositoryPath,
  number: PositiveInt,
  url: Schema.optional(PullRequestUrl),
  baseBranch: Schema.optional(branchName),
  headOwner: Schema.optional(ChangeRequestHeadNamespace),
  headBranch: Schema.optional(branchName),
});
export type CodePullRequestLinkDisplayUpdatedV2 = typeof CodePullRequestLinkDisplayUpdatedV2.Type;

/**
 * Marks a later duplicate link as merged into the earlier link that owns the
 * same github.com pull request node ID. Nothing is deleted from the journal;
 * linked threads move to `survivingLinkId`, and any switch that was on in only
 * one of the two links is recorded in `disabledSwitches`. It stays `@1` for
 * every forge; the ids are read by the surviving link's `forge`.
 */
export const CodePullRequestLinkMergedInto = Schema.Struct({
  linkId: PullRequestLinkId,
  survivingLinkId: PullRequestLinkId,
  pullRequestNodeId: GithubPullRequestNodeId,
  baseRepositoryNodeId: Schema.optional(GithubRepositoryNodeId),
  movedThreadIds: uniqueArray(ThreadId, MAX_CODE_PULL_REQUEST_LINK_THREADS),
  disabledSwitches: uniqueArray(PullRequestSwitchKind, 3),
}).check(Schema.makeFilter((value) => String(value.linkId) !== String(value.survivingLinkId)));
export type CodePullRequestLinkMergedInto = typeof CodePullRequestLinkMergedInto.Type;

export const decodePullRequestLinkId = Schema.decodeUnknownSync(
  PullRequestLinkId,
  STRICT_DECODE_OPTIONS,
);
export const decodeGithubPullRequestNodeId = Schema.decodeUnknownSync(
  GithubPullRequestNodeId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodePullRequestLinkCreated = Schema.decodeUnknownSync(
  CodePullRequestLinkCreated,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodePullRequestLinkCreatedV2 = Schema.decodeUnknownSync(
  CodePullRequestLinkCreatedV2,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodePullRequestLinkDisplayUpdatedV2 = Schema.decodeUnknownSync(
  CodePullRequestLinkDisplayUpdatedV2,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutPullRequestLinkThreadAttached = Schema.decodeUnknownSync(
  CheckoutPullRequestLinkThreadAttached,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodePullRequestLinkForgeIdsBackfilled = Schema.decodeUnknownSync(
  CodePullRequestLinkForgeIdsBackfilled,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodePullRequestLinkDisplayUpdated = Schema.decodeUnknownSync(
  CodePullRequestLinkDisplayUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodePullRequestLinkMergedInto = Schema.decodeUnknownSync(
  CodePullRequestLinkMergedInto,
  STRICT_DECODE_OPTIONS,
);
