import { HubAutoApplyKind } from "./hubProvision";
import { Schema } from "effect";
import { HubMemberId, PeerProjectScope } from "./hubAndSpokes";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { UtcTimestamp } from "./events";
import { ConnectedGitHubRepository, ProjectId } from "./projects";
import { RemoteSiblingThreadReference } from "./siblingThreads";

const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const version = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const MAX_COMPUTER_LINK_ALTERNATES = 7;
const routeOrigin = Schema.String.check(Schema.isMaxLength(320));
const routeOrder = Schema.NullOr(
  Schema.Array(routeOrigin).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(MAX_COMPUTER_LINK_ALTERNATES + 2),
  ),
);

/** Public fields of a host, read over an existing owner connection. */
export const ComputerEndpoint = Schema.Struct({
  id: HubMemberId,
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  origin: Schema.String.check(Schema.isMaxLength(320)),
  /** Additional private origins. Absent for single-address protocol clients. */
  routes: Schema.optional(
    Schema.Array(Schema.String.check(Schema.isMaxLength(320))).check(
      Schema.isMaxLength(MAX_COMPUTER_LINK_ALTERNATES),
    ),
  ),
  pin: digest,
  fingerprint: digest,
});
export type ComputerEndpoint = typeof ComputerEndpoint.Type;

export const ComputerPullRequestScope = Schema.Struct({
  projectId: ProjectId,
  repository: ConnectedGitHubRepository,
  account: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
});
export type ComputerPullRequestScope = typeof ComputerPullRequestScope.Type;
export const decodeComputerPullRequestScope = Schema.decodeUnknownSync(
  ComputerPullRequestScope,
  STRICT_DECODE_OPTIONS,
);
const pullRequestGrant = Schema.Struct({
  ...ComputerPullRequestScope.fields,
  level: Schema.Literals(["read", "act"]),
});
const pullRequestNumber = Schema.Int.check(Schema.isGreaterThan(0));
const commit = Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/));
const pullRequest = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("read"), number: pullRequestNumber }),
  Schema.Struct({
    kind: Schema.Literal("review-comment"),
    number: pullRequestNumber,
    headSha: commit,
    providerVersion: version,
    body: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(4096)),
  }),
]);
const signedPullRequest = Schema.Struct({ grant: pullRequestGrant, request: pullRequest });
export const decodeSignedPullRequest = Schema.decodeUnknownSync(
  signedPullRequest,
  STRICT_DECODE_OPTIONS,
);
const sharedPullRequestResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("read"),
    number: pullRequestNumber,
    title: Schema.String.check(Schema.isMaxLength(512)),
    state: Schema.Literals(["open", "closed", "merged"]),
    headSha: commit,
    providerVersion: version,
    canComment: Schema.Boolean,
  }),
  Schema.Struct({ status: Schema.Literal("done") }),
  Schema.Struct({ status: Schema.Literal("refused") }),
]);
export type SharedPullRequestResult = typeof sharedPullRequestResult.Type;
export const decodeSharedPullRequestResult = Schema.decodeUnknownSync(
  sharedPullRequestResult,
  STRICT_DECODE_OPTIONS,
);

export const COMPUTER_LINK_INACTIVITY_DAYS = [1, 7, 30, 90] as const;
export const ComputerWakeMode = Schema.Literals(["nudge", "lan"]);
export const ComputerLinkAccess = Schema.Struct({
  incoming: Schema.Literals(["off", "view", "ask", "full"]),
  outgoing: Schema.Boolean,
  projects: PeerProjectScope,
  sendMoves: Schema.Boolean,
  receiveMoves: Schema.Boolean,
  movePhone: Schema.optional(GuidString),
  sendCheckpoints: Schema.optional(Schema.Literal(true)),
  receiveCheckpoints: Schema.optional(Schema.Literal(true)),
  /** Omission keeps access off independently at either end of the link. */
  offerUsage: Schema.optional(Schema.Boolean),
  useUsage: Schema.optional(Schema.Boolean),
  syncMemory: Schema.optional(Schema.Boolean),
  offerWake: Schema.optional(ComputerWakeMode),
  useWake: Schema.optional(ComputerWakeMode),
  offerSetup: Schema.optional(Schema.Literal(true)),
  receiveSetup: Schema.optional(Schema.Literal(true)),
  autoApplySetup: Schema.optional(Schema.Array(HubAutoApplyKind).check(Schema.isMaxLength(3))),
  requestSignIn: Schema.optional(Schema.Literal(true)),
  receiveSignIn: Schema.optional(Schema.Literal(true)),
  offerPush: Schema.optional(Schema.Literal(true)),
  usePush: Schema.optional(Schema.Literal(true)),
  offerPullRequests: Schema.optional(pullRequestGrant),
  usePullRequests: Schema.optional(pullRequestGrant),
  expiresAt: Schema.optional(UtcTimestamp),
  inactivityDays: Schema.optional(Schema.Literals(COMPUTER_LINK_INACTIVITY_DAYS)),
});
export type ComputerLinkAccess = typeof ComputerLinkAccess.Type;

export const ComputerLinkCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("inspect"),
    includeRoutes: Schema.optional(Schema.Literal(true)),
    includeRouteStatus: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({
    kind: Schema.Literal("ssh-route"),
    id: HubMemberId,
    expectedVersion: version,
    expectedOrderVersion: version,
    binding: Schema.NullOr(digest),
  }),
  Schema.Struct({
    kind: Schema.Literal("order-routes"),
    id: HubMemberId,
    expectedVersion: version,
    expectedOrderVersion: version,
    order: routeOrder,
  }),
  Schema.Struct({
    kind: Schema.Literal("list-threads"),
    id: HubMemberId,
    expectedVersion: version,
  }),
  Schema.Struct({
    kind: Schema.Literal("read-thread"),
    id: HubMemberId,
    expectedVersion: version,
    reference: RemoteSiblingThreadReference,
  }),
  Schema.Struct({ kind: Schema.Literal("pull-request-scope"), projectId: ProjectId }),
  Schema.Struct({
    kind: Schema.Literal("pull-request"),
    id: HubMemberId,
    expectedVersion: version,
    request: pullRequest,
  }),
  Schema.Struct({ kind: Schema.Literal("revoke"), id: HubMemberId, expectedVersion: version }),
  Schema.Struct({
    kind: Schema.Literal("approve"),
    peer: ComputerEndpoint,
    access: ComputerLinkAccess,
    expectedVersion: version,
  }),
]);
export type ComputerLinkCommand = typeof ComputerLinkCommand.Type;
export const decodeComputerLinkCommand = Schema.decodeUnknownSync(
  ComputerLinkCommand,
  STRICT_DECODE_OPTIONS,
);

export const COMPUTER_LINK_CHANGED = "remote.computer-link-changed@1";
export const ComputerLinkChanged = Schema.Struct({
  localId: HubMemberId,
  localKey: digest,
  /** Local link version that last invalidated a separate memory enrollment. */
  memoryReset: Schema.optional(version),
  peer: ComputerEndpoint,
  /** A revocation supersedes all grants, including older introductions. */
  access: Schema.NullOr(ComputerLinkAccess),
  changedAt: UtcTimestamp,
});
export type ComputerLinkChanged = typeof ComputerLinkChanged.Type;
export const decodeComputerLinkChanged = Schema.decodeUnknownSync(
  ComputerLinkChanged,
  STRICT_DECODE_OPTIONS,
);

export const COMPUTER_LINK_USED = "remote.computer-link-used@1";
export const COMPUTER_ROUTES_ORDERED = "remote.computer-routes-ordered@1";
export const ComputerRoutesOrdered = Schema.Struct({
  linkVersion: Schema.Int.check(Schema.isGreaterThan(0)),
  order: routeOrder,
  sshBinding: Schema.optional(digest),
});
export const decodeComputerRoutesOrdered = Schema.decodeUnknownSync(
  ComputerRoutesOrdered,
  STRICT_DECODE_OPTIONS,
);
export const ComputerLinkUsed = Schema.Struct({
  linkVersion: Schema.Int.check(Schema.isGreaterThan(0)),
  lastUsedAt: UtcTimestamp,
});
export const decodeComputerLinkUsed = Schema.decodeUnknownSync(
  ComputerLinkUsed,
  STRICT_DECODE_OPTIONS,
);

export const ComputerLinkInventory = Schema.Struct({
  movePhones: Schema.optional(Schema.Array(Schema.Struct({ id: GuidString, name: Schema.String }))),
  endpoint: Schema.NullOr(ComputerEndpoint),
  projects: Schema.Array(Schema.Struct({ id: ProjectId, name: Schema.String })),
  links: Schema.Array(
    Schema.Struct({
      peer: ComputerEndpoint,
      access: Schema.NullOr(ComputerLinkAccess),
      version,
      lastUsedAt: Schema.optional(UtcTimestamp),
      routing: Schema.optional(
        Schema.Struct({
          version,
          manual: Schema.Boolean,
          ssh: Schema.optional(
            Schema.Struct({
              binding: Schema.NullOr(digest),
              name: Schema.String,
              enabled: Schema.Boolean,
            }),
          ),
          paths: Schema.Array(
            Schema.Struct({
              origin: routeOrigin,
              state: Schema.Literals(["last-used", "standby", "unreachable", "untried"]),
            }),
          ),
        }),
      ),
    }),
  ),
});
export type ComputerLinkInventory = typeof ComputerLinkInventory.Type;
export const decodeComputerLinkInventory = Schema.decodeUnknownSync(
  ComputerLinkInventory,
  STRICT_DECODE_OPTIONS,
);
