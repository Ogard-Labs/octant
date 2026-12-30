import { FolderBoundRoute } from "./threadRoute";
import { THREAD_ROUTE } from "./threadProtocol";
import { Schema } from "effect";
import { PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { AgentProfileId } from "./agentProfile";
import { ThreadId } from "./threadId";
import { UtcTimestamp } from "./events";
import { ProjectId } from "./projects";

const positiveInteger = PositiveInt;
const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const base64Url = (maxLength: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(maxLength),
    Schema.isPattern(/^[A-Za-z0-9_-]+$/),
  );
const bounded = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));
const unique = <A>(items: ReadonlyArray<A>) => new Set(items.map(String)).size === items.length;
const uniqueMessage = { message: "Entries must not repeat." };

/**
 * A computer's place in an old group. A direct link still builds the `spoke`
 * shape for the signed transport; the rest stands in stored state and journals.
 */
export const HubMemberId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("HubMemberId"),
);
export type HubMemberId = typeof HubMemberId.Type;

export const HubMemberRole = Schema.Literals(["hub", "standby-hub", "spoke", "guest"]);
export type HubMemberRole = typeof HubMemberRole.Type;

/**
 * Principals for a request that arrives from another computer. `peer` is held
 * to the grant the receiving computer gave it; `hub` marks a linked computer that
 * sends a setup offer, a sign-in request or a wake. Neither carries a window's
 * authority or the right to answer an approval.
 */
export const HubPrincipal = Schema.Struct({
  kind: Schema.Literal("hub"),
  memberId: HubMemberId,
});
export type HubPrincipal = typeof HubPrincipal.Type;

export const PeerPrincipal = Schema.Struct({
  kind: Schema.Literal("peer"),
  memberId: HubMemberId,
});
export type PeerPrincipal = typeof PeerPrincipal.Type;

/**
 * An owner device of an old group, as journals name it. No request resolves to
 * it any more.
 */
export const OwnerUnlockPrincipal = Schema.Struct({
  kind: Schema.Literal("owner-unlock"),
  memberId: HubMemberId,
});
export type OwnerUnlockPrincipal = typeof OwnerUnlockPrincipal.Type;

export const HubAndSpokesPrincipal = Schema.Union([HubPrincipal, PeerPrincipal]);
export type HubAndSpokesPrincipal = typeof HubAndSpokesPrincipal.Type;

export const HUB_GRANT_ITEMS = [
  "roster",
  "status",
  "introduce",
  "wake",
  "owners",
  "standby",
  "push",
  "provision",
  "sign-in",
  "act",
  "usage",
  "public",
  "relay",
] as const;
export const HubGrantItem = Schema.Literals(HUB_GRANT_ITEMS);
export type HubGrantItem = typeof HubGrantItem.Type;

/**
 * What a computer let its hub do, as an older state file holds it. The list is closed; `act` is the only item
 * that names Projects, and Projects are named only when `act` is ticked.
 */
export const HubGrant = Schema.Struct({
  items: Schema.Array(HubGrantItem).check(Schema.makeFilter(unique, uniqueMessage)),
  actProjects: Schema.Array(ProjectId).check(Schema.makeFilter(unique, uniqueMessage)),
}).check(
  Schema.makeFilter((grant) =>
    grant.actProjects.length === 0 || grant.items.includes("act")
      ? true
      : "Projects may be named only when Act is ticked.",
  ),
);
export type HubGrant = typeof HubGrant.Type;

/** The modes delegated work can run in. Chat has no folder and takes none. */
export const PeerDelegationMode = FolderBoundRoute;
export type PeerDelegationMode = typeof PeerDelegationMode.Type;

/**
 * The levels a delegation can name, lowest first: Plan is read-only, Work
 * ask-first and Code approval-gated both read `approval-gated`, then Accept
 * edits, Auto (asking first with a reviewer answering), and `full-access`,
 * reached only through a person's choice recorded on the grant.
 */
export const PeerDelegationPosture = Schema.Literals([
  "plan",
  "approval-gated",
  "auto-accept-edits",
  "auto",
  "full-access",
]);
export type PeerDelegationPosture = typeof PeerDelegationPosture.Type;

export const PeerProjectScope = Schema.Union([
  Schema.Literal("all"),
  Schema.Array(ProjectId).check(Schema.makeFilter(unique, uniqueMessage)),
]);
export type PeerProjectScope = typeof PeerProjectScope.Type;

/** A person's recorded choice to let one peer run at Full access in named Projects, or in all of them. */
export const PeerFullAccessChoice = Schema.Struct({
  chosenBy: HubMemberId,
  chosenAt: UtcTimestamp,
  projects: Schema.Union([
    Schema.Literal("all"),
    Schema.Array(ProjectId).check(Schema.isMinLength(1), Schema.makeFilter(unique, uniqueMessage)),
  ]),
});
export type PeerFullAccessChoice = typeof PeerFullAccessChoice.Type;

export const PeerDelegationGrant = Schema.Struct({
  projects: PeerProjectScope,
  modes: Schema.Array(PeerDelegationMode).check(
    Schema.isMinLength(1),
    Schema.makeFilter(unique, uniqueMessage),
  ),
  /**
   * The grant's level without `fullAccess`: the highest a member's agents may
   * run at here, never `full-access`. A delegated helper, and a thread another
   * member's agent starts or acts on, run at most at it.
   */
  posture: Schema.Literals(["plan", "approval-gated", "auto-accept-edits", "auto"]),
  fullAccess: Schema.optional(PeerFullAccessChoice),
  providerProfiles: Schema.Struct({
    allowDefault: Schema.Boolean,
    profileIds: Schema.Array(AgentProfileId).check(Schema.makeFilter(unique, uniqueMessage)),
  }),
});
export type PeerDelegationGrant = typeof PeerDelegationGrant.Type;

/** How much of a Project's open folder and checkout threads another member may read. */
export const PEER_READ_THREADS_DEPTHS = ["status", "status-and-text"] as const;
export const PeerReadThreadsDepth = Schema.Literals(PEER_READ_THREADS_DEPTHS);
export type PeerReadThreadsDepth = typeof PeerReadThreadsDepth.Type;

/**
 * What a computer lets one other computer read of its open folder and checkout threads:
 * every Project or named ones (none is off), at the chosen depth, bound to the
 * member's identity key fingerprint when granted. A swapped key
 * drops it.
 */
export const PeerReadThreadsGrant = Schema.Struct({
  projects: Schema.Union([
    Schema.Literal("all"),
    Schema.Array(ProjectId).check(
      Schema.isMaxLength(1_024),
      Schema.makeFilter(unique, uniqueMessage),
    ),
  ]),
  depth: PeerReadThreadsDepth,
  identityKeyFingerprint: digest,
});
export type PeerReadThreadsGrant = typeof PeerReadThreadsGrant.Type;

/**
 * The Projects an old hub let its members read, as an older state file holds it.
 */
export const HubReadThreadsScope = Schema.Struct({
  /** Every Project, named ones, or none (the hub's person turned reads off). */
  projects: Schema.Union([
    Schema.Literal("all"),
    Schema.Array(ProjectId).check(
      Schema.isMaxLength(1_024),
      Schema.makeFilter(unique, uniqueMessage),
    ),
  ]),
  depth: PeerReadThreadsDepth,
});
export type HubReadThreadsScope = typeof HubReadThreadsScope.Type;

/**
 * Where another member's agents may start and steer threads here, bound to the
 * member's identity key fingerprint when granted, as Read threads is: a
 * swapped key ends it.
 */
export const PeerThreadActionsGrant = Schema.Struct({
  projects: PeerProjectScope,
  identityKeyFingerprint: digest,
  /**
   * The level for a grant that holds no delegation item, as a
   * direct link's is: the delegation item's own `posture` and
   * `fullAccess` otherwise, so setting it never hands that member helpers.
   * Absent is Ask first.
   */
  level: Schema.optional(Schema.Literals(["plan", "approval-gated", "auto-accept-edits", "auto"])),
  fullAccess: Schema.optional(PeerFullAccessChoice),
});
export type PeerThreadActionsGrant = typeof PeerThreadActionsGrant.Type;

/**
 * What a computer lets another one do to it. `delegation` and `answerApprovals`
 * stand only in grants an old group stored.
 */
export const PeerGrant = Schema.Struct({
  memberId: HubMemberId,
  delegation: Schema.optional(PeerDelegationGrant),
  readStatus: Schema.Boolean,
  answerApprovals: Schema.optional(Schema.Boolean),
  /**
   * Move in: the member may move a thread here. Absent reads as off.
   */
  moveIn: Schema.optional(Schema.Boolean),
  /**
   * Read threads: named Projects and depth (`status` or `status-and-text`),
   * bound to the member's identity key fingerprint when granted. Absent is off.
   */
  readThreads: Schema.optional(PeerReadThreadsGrant),
  /**
   * Start and steer threads: the Projects where the member's agents may start
   * threads and send, steer, stop and organize them, at most at the grant's
   * level. Below Full access they change only threads that member's agents
   * started here. An empty list is off.
   */
  threadActions: Schema.optional(PeerThreadActionsGrant),
});
export type PeerGrant = typeof PeerGrant.Type;

/**
 * The pin a guest's roster entry holds. A guest runs no listener, so it has
 * nothing to pin; the all-zero digest names no certificate and no member is
 * ever held to it.
 */
export const NO_LISTENER_PIN = "0".repeat(64);

export const RosterMember = Schema.Struct({
  memberId: HubMemberId,
  name: bounded(128),
  role: HubMemberRole,
  identityKeyFingerprint: digest,
  listenerPin: digest,
  privateNames: Schema.Array(bounded(253)).check(Schema.isMaxLength(16)),
  addresses: Schema.Array(bounded(64)).check(Schema.isMaxLength(16)),
  /** The port the member's listener serves on; absent means the HTTPS default. */
  listenerPort: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 })),
  ),
  owner: Schema.Boolean,
  /**
   * The unlock public key the hub recorded when this member joined with an
   * owner code. It authorizes nothing: a host lists an owner only after its own
   * person confirms the name and both fingerprints.
   */
  ownerUnlockPublicKey: Schema.optional(base64Url(512)),
});
export type RosterMember = typeof RosterMember.Type;

/**
 * The roster's signed body. Online state and the delegation a spoke accepts
 * stay out: they are advisory and travel beside the roster, unsigned.
 */
export const HubRoster = Schema.Struct({
  sequence: positiveInteger,
  members: Schema.Array(RosterMember).check(
    Schema.isMaxLength(256),
    Schema.makeFilter((members) => unique(members.map((member) => member.memberId)), uniqueMessage),
  ),
  standbyOrder: Schema.Array(HubMemberId).check(Schema.makeFilter(unique, uniqueMessage)),
  failoverAfterSeconds: positiveInteger,
});
export type HubRoster = typeof HubRoster.Type;

export const RosterSigner = Schema.Struct({
  kind: Schema.Literals(["hub", "standby"]),
  memberId: HubMemberId,
});
export type RosterSigner = typeof RosterSigner.Type;

export const SignedHubRoster = Schema.Struct({
  roster: HubRoster,
  signedBy: RosterSigner,
  signature: base64Url(512),
});
export type SignedHubRoster = typeof SignedHubRoster.Type;

/**
 * What an older state file keeps beside a desktop window an old group admitted.
 * Nothing is admitted by it any more.
 */
export const OwnerWindowAcceptance = Schema.Struct({
  computerMemberId: HubMemberId,
  computerKeyFingerprint: digest,
  windowKeyFingerprint: digest,
});
export type OwnerWindowAcceptance = typeof OwnerWindowAcceptance.Type;

export const DelegatingThreadReference = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal(THREAD_ROUTE.checkout),
    memberId: HubMemberId,
    threadId: ThreadId,
  }),
  Schema.Struct({
    kind: Schema.Literal(THREAD_ROUTE.folder),
    memberId: HubMemberId,
    threadId: ThreadId,
  }),
]);
export type DelegatingThreadReference = typeof DelegatingThreadReference.Type;

/** The authority a delegation asks for; the receiver clamps it, never widens it. */
export const DelegatedAuthority = Schema.Struct({
  mode: PeerDelegationMode,
  posture: PeerDelegationPosture,
  profileId: Schema.optional(AgentProfileId),
});
export type DelegatedAuthority = typeof DelegatedAuthority.Type;

export const DelegationRequestId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("DelegationRequestId"),
);
export type DelegationRequestId = typeof DelegationRequestId.Type;

export const decodeHubGrant = Schema.decodeUnknownSync(HubGrant, STRICT_DECODE_OPTIONS);
export const decodePeerGrant = Schema.decodeUnknownSync(PeerGrant, STRICT_DECODE_OPTIONS);
export const decodeHubAndSpokesPrincipal = Schema.decodeUnknownSync(
  HubAndSpokesPrincipal,
  STRICT_DECODE_OPTIONS,
);
export const decodeSignedHubRoster = Schema.decodeUnknownSync(
  SignedHubRoster,
  STRICT_DECODE_OPTIONS,
);
export const encodeSignedHubRoster = Schema.encodeSync(SignedHubRoster);
