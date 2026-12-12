import type {
  AgentProfileId,
  DelegatedAuthority,
  DelegationRequest,
  HostOwnerEntry,
  HubGrant,
  HubGrantItem,
  HubMemberId,
  HubRoster,
  NewMemberConfirmation,
  OwnerWindowAcceptance,
  PeerDelegationMode,
  PeerDelegationPosture,
  PeerGrant,
  PeerProjectScope,
  PeerReadThreadsDepth,
  ProjectId,
  RosterMember,
  SignedHubRoster,
  WorkAccess,
} from "@octant/contracts";
import { clampWorkAccess, workAccessWithin } from "./guardrailPolicy";
import { classifyRemoteListenerAddress } from "./remoteAccessPolicy";

/**
 * The address a new-device alert shows: the first private-network IP the device
 * named, an IPv4 one before IPv6, or none. A public address, a loopback one and
 * a hostname are never shown, so an alert can only point at the person's own
 * network (maintainer decision, 2026-11-19).
 */
export function newDevicePrivateAddress(addresses: ReadonlyArray<string>): string | undefined {
  const privateAddresses = addresses.filter((address) => {
    const literal = /^[0-9.]+$/.test(address) || address.includes(":");
    const kind = classifyRemoteListenerAddress(address);
    return literal && (kind === "lan-private" || kind === "tailscale");
  });
  return privateAddresses.find((address) => !address.includes(":")) ?? privateAddresses[0];
}

const postureRank: Record<PeerDelegationPosture, number> = {
  plan: 0,
  "approval-gated": 1,
  "auto-accept-edits": 2,
  auto: 3,
  "full-access": 4,
};

const narrowerPosture = (
  a: PeerDelegationPosture,
  b: PeerDelegationPosture,
): PeerDelegationPosture => (postureRank[a] <= postureRank[b] ? a : b);

/**
 * Whether a child may run at `requested` under a parent running at `ceiling`.
 * A remote child is equal or narrower than the thread that asked for it, as a
 * local child run is.
 */
export function delegationPostureWithin(
  requested: PeerDelegationPosture,
  ceiling: PeerDelegationPosture,
): boolean {
  return postureRank[requested] <= postureRank[ceiling];
}

type BrandedId = HubMemberId | ProjectId | AgentProfileId;

const sameId = (a: BrandedId, b: BrandedId): boolean => String(a) === String(b);

const includesId = (ids: ReadonlyArray<BrandedId>, id: BrandedId): boolean =>
  ids.some((candidate) => sameId(candidate, id));

/** A roster member the receiving spoke has a peer grant for. */
export type AuthorizedPeer = {
  readonly member: RosterMember;
  readonly grant: PeerGrant;
};

export type PeerAuthorization =
  | ({ readonly status: "authorized" } & AuthorizedPeer)
  | { readonly status: "refused"; readonly kind: "not-in-roster" | "no-peer-grant" };

/**
 * A member authorizes nothing by being in the roster. The roster says who the
 * hub vouches for; only a peer grant the receiving spoke gave says what that
 * member may do there.
 */
export function authorizePeer(input: {
  readonly roster: HubRoster;
  readonly grants: ReadonlyArray<PeerGrant>;
  readonly memberId: HubMemberId;
}): PeerAuthorization {
  const member = input.roster.members.find((entry) => sameId(entry.memberId, input.memberId));
  if (member === undefined) return { status: "refused", kind: "not-in-roster" };
  const grant = input.grants.find((entry) => sameId(entry.memberId, input.memberId));
  if (grant === undefined) return { status: "refused", kind: "no-peer-grant" };
  return { status: "authorized", member, grant };
}

/** What the receiving spoke's own Project allows, whatever any peer asks for. */
export type DelegationProjectAuthority = {
  readonly projectId: ProjectId;
  readonly modes: ReadonlyArray<PeerDelegationMode>;
  /** `full-access` only when the Project itself allows Full access. */
  readonly ceiling: PeerDelegationPosture;
};

export type DelegationClamp =
  | { readonly status: "clamped"; readonly authority: DelegatedAuthority }
  | {
      readonly status: "refused";
      readonly kind:
        | "guest-cannot-delegate"
        | "delegation-not-granted"
        | "project-mismatch"
        | "project-not-granted"
        | "mode-not-granted"
        | "profile-not-granted";
    };

/**
 * The authority a delegated run gets: the request, narrowed to the smaller of
 * the peer grant and the receiving Project. It never widens. Full access needs
 * an owner's recorded choice for this Project on the peer grant and a Project
 * that allows it; either one missing narrows the run to the grant's level.
 */
export function clampDelegation(input: {
  readonly peer: AuthorizedPeer;
  readonly request: DelegationRequest;
  readonly project: DelegationProjectAuthority;
}): DelegationClamp {
  const { peer, request, project } = input;
  if (peer.member.role === "guest") return { status: "refused", kind: "guest-cannot-delegate" };
  const delegation = peer.grant.delegation;
  if (delegation === undefined) return { status: "refused", kind: "delegation-not-granted" };
  if (!sameId(request.projectId, project.projectId)) {
    return { status: "refused", kind: "project-mismatch" };
  }
  if (delegation.projects !== "all" && !includesId(delegation.projects, project.projectId)) {
    return { status: "refused", kind: "project-not-granted" };
  }
  const { mode, profileId } = request.authority;
  if (!delegation.modes.includes(mode) || !project.modes.includes(mode)) {
    return { status: "refused", kind: "mode-not-granted" };
  }
  const profileAllowed =
    profileId === undefined
      ? delegation.providerProfiles.allowDefault
      : includesId(delegation.providerProfiles.profileIds, profileId);
  if (!profileAllowed) return { status: "refused", kind: "profile-not-granted" };

  // A helper takes at most the grant's delegation level, or Full access where
  // the grant gives it for the Project; the Project's own ceiling and the
  // level asked for lower it further.
  const grantCeiling: PeerDelegationPosture = fullAccessCovers(delegation, project.projectId)
    ? "full-access"
    : delegation.posture;
  const posture = narrowerPosture(
    request.authority.posture,
    narrowerPosture(grantCeiling, project.ceiling),
  );
  return {
    status: "clamped",
    authority: profileId === undefined ? { mode, posture } : { mode, posture, profileId },
  };
}

export type RosterReplacement =
  | { readonly status: "accepted" }
  | {
      readonly status: "refused";
      readonly kind:
        | "signature-invalid"
        | "stale-sequence"
        | "signer-not-hub"
        | "standby-not-named"
        | "hub-reachable"
        | "standby-changed-standby-order"
        | "standby-changed-hub-roles";
    };

const hubRoleEntries = (roster: HubRoster): ReadonlyArray<string> =>
  roster.members
    .filter((member) => member.role === "hub" || member.role === "standby-hub")
    .map((member) => `${String(member.memberId)}:${member.role}`)
    .sort();

const sameList = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  a.length === b.length && a.every((entry, index) => entry === b[index]);

/**
 * Whether a member replaces the roster it holds with a candidate. The caller
 * checks the signature against the signer's key and says so in
 * `signatureVerified`; this decides everything else.
 *
 * - An older or equal sequence never replaces a newer one.
 * - A hub-signed roster must come from the hub the latest hub-signed roster
 *   names.
 * - A standby-signed roster is accepted only from a standby the latest
 *   hub-signed roster names, only while the member cannot reach the hub, and
 *   only if it leaves the standby order and every hub and standby role as the
 *   hub signed them.
 */
export function decideRosterReplacement(input: {
  readonly held: {
    readonly latest?: SignedHubRoster;
    readonly latestHubSigned?: SignedHubRoster;
  };
  readonly candidate: SignedHubRoster;
  readonly signatureVerified: boolean;
  readonly hubReachable: boolean;
}): RosterReplacement {
  const { held, candidate } = input;
  if (!input.signatureVerified) return { status: "refused", kind: "signature-invalid" };
  if (held.latest !== undefined && candidate.roster.sequence <= held.latest.roster.sequence) {
    return { status: "refused", kind: "stale-sequence" };
  }
  const anchor = held.latestHubSigned;
  if (candidate.signedBy.kind === "hub") {
    const hub = anchor?.roster.members.find((member) => member.role === "hub");
    if (hub !== undefined && !sameId(hub.memberId, candidate.signedBy.memberId)) {
      return { status: "refused", kind: "signer-not-hub" };
    }
    return { status: "accepted" };
  }
  if (anchor === undefined) return { status: "refused", kind: "standby-not-named" };
  const named =
    includesId(anchor.roster.standbyOrder, candidate.signedBy.memberId) &&
    anchor.roster.members.some(
      (member) =>
        sameId(member.memberId, candidate.signedBy.memberId) && member.role === "standby-hub",
    );
  if (!named) return { status: "refused", kind: "standby-not-named" };
  if (input.hubReachable) return { status: "refused", kind: "hub-reachable" };
  if (
    !sameList(anchor.roster.standbyOrder.map(String), candidate.roster.standbyOrder.map(String))
  ) {
    return { status: "refused", kind: "standby-changed-standby-order" };
  }
  if (!sameList(hubRoleEntries(anchor.roster), hubRoleEntries(candidate.roster))) {
    return { status: "refused", kind: "standby-changed-hub-roles" };
  }
  return { status: "accepted" };
}

/** The membership changes a standby made while standing in, in the order it made them. */
export type StandInMembershipChanges = {
  readonly sequence: number;
  readonly added: ReadonlyArray<RosterMember>;
  readonly removed: ReadonlyArray<HubMemberId>;
};

export type StandInHandbackDecision =
  | { readonly status: "valid" }
  | { readonly status: "refused"; readonly kind: "handback-invalid" };

/**
 * Whether the hub may merge a standby's hand-back. The hub signs the merged
 * roster, so every member takes it as the hub's own word: a standby must not
 * be able to change through it what members refuse from a standby. It may
 * remove spokes and guests, never the hub, a standby (the sender included), or
 * a member of the standby order, and it may add only spokes the hub's roster
 * does not already hold as the hub or a standby. One entry that breaks this
 * refuses the whole hand-back.
 */
export function decideStandInHandback(input: {
  readonly hub: HubRoster;
  readonly senderMemberId: HubMemberId;
  readonly standby: StandInMembershipChanges;
}): StandInHandbackDecision {
  const { hub, standby } = input;
  const protectedId = (id: HubMemberId): boolean =>
    sameId(id, input.senderMemberId) ||
    includesId(hub.standbyOrder, id) ||
    hub.members.some(
      (member) =>
        sameId(member.memberId, id) && (member.role === "hub" || member.role === "standby-hub"),
    );
  const invalid =
    standby.removed.some(protectedId) ||
    standby.added.some((member) => member.role !== "spoke" || protectedId(member.memberId));
  return invalid ? { status: "refused", kind: "handback-invalid" } : { status: "valid" };
}

/**
 * The roster the hub signs next when a standby stands down. `hub` is the
 * hub's roster now, `hubRemovedSinceBase` every member the hub removed since
 * the stand-in began, and `standby` the changes the standby hands back.
 * Removals are passed as change lists rather than read off snapshots, because
 * a member added during the stand-in and removed by the other side is absent
 * from the start roster, so no comparison of snapshots can tell that removal
 * from a member that side never saw. A member removed by either side stays
 * removed. The standby order is the hub's.
 */
export function mergeStandInMembership(input: {
  readonly hub: HubRoster;
  readonly hubRemovedSinceBase: ReadonlyArray<HubMemberId>;
  readonly standby: StandInMembershipChanges;
}): HubRoster {
  const { hub, standby } = input;
  const removals = [...input.hubRemovedSinceBase, ...standby.removed];
  const removed = (id: HubMemberId) => includesId(removals, id);
  const joined = standby.added.filter(
    (member) => !hub.members.some((entry) => sameId(entry.memberId, member.memberId)),
  );
  const members = [...hub.members, ...joined].filter((member) => !removed(member.memberId));
  return {
    sequence: Math.max(hub.sequence, standby.sequence) + 1,
    members,
    standbyOrder: hub.standbyOrder.filter((id) =>
      members.some((member) => sameId(member.memberId, id)),
    ),
    failoverAfterSeconds: hub.failoverAfterSeconds,
  };
}

export type StandbyOrdering =
  | { readonly status: "ordered"; readonly roster: HubRoster }
  | {
      readonly status: "refused";
      readonly kind: "duplicate-member" | "unknown-member" | "not-a-spoke";
    };

/**
 * The roster the hub signs when the person names standby hubs. Only a spoke
 * can be a standby: the hub is already the hub and a guest runs nothing a
 * standby would. Members named take the standby role in the order given, and
 * a former standby not named returns to being a spoke. Whether a named spoke
 * ticked Standby is that spoke's answer, not the roster's.
 */
export function orderStandbys(input: {
  readonly roster: HubRoster;
  readonly memberIds: ReadonlyArray<HubMemberId>;
}): StandbyOrdering {
  const { roster, memberIds } = input;
  if (new Set(memberIds.map(String)).size !== memberIds.length) {
    return { status: "refused", kind: "duplicate-member" };
  }
  for (const id of memberIds) {
    const member = roster.members.find((entry) => sameId(entry.memberId, id));
    if (member === undefined) return { status: "refused", kind: "unknown-member" };
    if (member.role !== "spoke" && member.role !== "standby-hub") {
      return { status: "refused", kind: "not-a-spoke" };
    }
  }
  return {
    status: "ordered",
    roster: {
      ...roster,
      sequence: roster.sequence + 1,
      members: roster.members.map((member) => {
        if (member.role !== "spoke" && member.role !== "standby-hub") return member;
        return {
          ...member,
          role: includesId(memberIds, member.memberId) ? "standby-hub" : "spoke",
        };
      }),
      standbyOrder: memberIds,
    },
  };
}

export type StandInDecision =
  | { readonly status: "stand-in" }
  | {
      readonly status: "refused";
      readonly kind:
        | "already-standing-in"
        | "no-hub-roster"
        | "not-a-named-standby"
        | "standby-not-granted"
        | "hub-seen-recently";
    };

/**
 * Whether a standby starts acting as hub. It must be named in the latest
 * hub-signed roster (nobody else stands in), its own hub grant must tick
 * Standby, and it must have seen no hub for the whole failover time.
 */
export function decideStandIn(input: {
  readonly anchor: SignedHubRoster | undefined;
  readonly selfMemberId: HubMemberId;
  readonly grant: HubGrant | undefined;
  readonly silentForMs: number;
  readonly failoverAfterMs: number;
  readonly standingIn: boolean;
}): StandInDecision {
  if (input.standingIn) return { status: "refused", kind: "already-standing-in" };
  if (input.anchor === undefined) return { status: "refused", kind: "no-hub-roster" };
  const named =
    includesId(input.anchor.roster.standbyOrder, input.selfMemberId) &&
    input.anchor.roster.members.some(
      (member) => sameId(member.memberId, input.selfMemberId) && member.role === "standby-hub",
    );
  if (!named) return { status: "refused", kind: "not-a-named-standby" };
  if (authorizeHubRequest({ grant: input.grant, item: "standby" }).status === "refused") {
    return { status: "refused", kind: "standby-not-granted" };
  }
  if (input.silentForMs < input.failoverAfterMs) {
    return { status: "refused", kind: "hub-seen-recently" };
  }
  return { status: "stand-in" };
}

export type HubFollowDecision =
  | { readonly status: "follow" }
  | {
      readonly status: "refused";
      readonly kind:
        | "no-hub-roster"
        | "standby-not-granted"
        | "roster-not-granted"
        | "not-signed-as-hub"
        | "not-a-named-standby"
        | "key-mismatch"
        | "self-not-listed"
        | "stale-sequence"
        | "hub-seen-recently";
    };

/**
 * Whether a spoke takes a promoted standby as its hub without a person. The
 * spoke's own hub grant must tick Standby and Roster, the roster must be signed as hub by
 * a member the latest hub-signed roster named as standby, with the key that
 * roster fingerprints, and must list this spoke and move the sequence
 * forward. Like a standby-signed roster, it is taken only after the old hub
 * has been silent for the whole failover time. A refusal other than
 * `standby-not-granted` or `roster-not-granted` leaves the spoke as it was; a
 * spoke that did not tick both waits for its person to accept the new hub. The caller verifies the
 * signature against the key the promoted hub presented and passes the
 * fingerprint of the identity key it proved in `promoterKeyFingerprint`.
 */
export function decideHubFollow(input: {
  readonly anchor: SignedHubRoster | undefined;
  readonly heldSequence: number;
  readonly selfMemberId: HubMemberId;
  readonly grant: HubGrant | undefined;
  readonly candidate: SignedHubRoster;
  readonly promoterKeyFingerprint: string;
  readonly silentForMs: number;
  readonly failoverAfterMs: number;
}): HubFollowDecision {
  if (input.anchor === undefined) return { status: "refused", kind: "no-hub-roster" };
  if (authorizeHubRequest({ grant: input.grant, item: "standby" }).status === "refused") {
    return { status: "refused", kind: "standby-not-granted" };
  }
  // The new hub's roster is installed without a person, so the Roster item
  // governs it as it governs every roster that arrives.
  if (authorizeHubRequest({ grant: input.grant, item: "roster" }).status === "refused") {
    return { status: "refused", kind: "roster-not-granted" };
  }
  const { signedBy, roster: promoted } = input.candidate;
  if (
    signedBy.kind !== "hub" ||
    !promoted.members.some(
      (member) => sameId(member.memberId, signedBy.memberId) && member.role === "hub",
    )
  ) {
    return { status: "refused", kind: "not-signed-as-hub" };
  }
  const named = input.anchor.roster.members.find(
    (member) => sameId(member.memberId, signedBy.memberId) && member.role === "standby-hub",
  );
  if (named === undefined || !includesId(input.anchor.roster.standbyOrder, signedBy.memberId)) {
    return { status: "refused", kind: "not-a-named-standby" };
  }
  if (named.identityKeyFingerprint !== input.promoterKeyFingerprint) {
    return { status: "refused", kind: "key-mismatch" };
  }
  if (!promoted.members.some((member) => sameId(member.memberId, input.selfMemberId))) {
    return { status: "refused", kind: "self-not-listed" };
  }
  if (promoted.sequence <= input.heldSequence) return { status: "refused", kind: "stale-sequence" };
  if (input.silentForMs < input.failoverAfterMs) {
    return { status: "refused", kind: "hub-seen-recently" };
  }
  return { status: "follow" };
}

export type HeldGrantReconciliation = {
  readonly kept: ReadonlyArray<PeerGrant>;
  readonly dropped: ReadonlyArray<PeerGrant>;
};

/**
 * Grants held for a member end when a newer roster no longer lists it, whether
 * it left or was removed. A kept grant's `readThreads` item is bound to the
 * member's key fingerprint when granted, so a swapped key drops `readThreads`.
 * With no newer roster (the hub is merely unreachable) every grant stays.
 */
export function reconcileHeldGrants(input: {
  readonly grants: ReadonlyArray<PeerGrant>;
  readonly held: HubRoster;
  readonly newer?: HubRoster;
}): HeldGrantReconciliation {
  const { newer } = input;
  if (newer === undefined || newer.sequence <= input.held.sequence) {
    return { kept: input.grants, dropped: [] };
  }
  const memberById = new Map(newer.members.map((member) => [String(member.memberId), member]));
  const heldById = new Map(input.held.members.map((member) => [String(member.memberId), member]));
  const kept: PeerGrant[] = [];
  const dropped: PeerGrant[] = [];
  for (const stored of input.grants) {
    const member = memberById.get(String(stored.memberId));
    if (member === undefined) {
      dropped.push(stored);
      continue;
    }
    // Items an older grant only reads as on are written out first, bound to
    // the key the held roster names, so a key the newer roster swaps ends
    // them as it ends items granted since.
    // A grant for a member the held roster does not name has no key those
    // items were given to, so they are written out off rather than read as on
    // for whatever key the newer roster names.
    const held = heldById.get(String(stored.memberId));
    let grant =
      held !== undefined
        ? withEarlierFullMemberItems(stored, held)
        : member.role === "guest" || !holdsEarlierFullMemberItems(stored)
          ? stored
          : {
              ...stored,
              readThreads: stored.readThreads ?? {
                projects: [],
                depth: "status-and-text",
                identityKeyFingerprint: member.identityKeyFingerprint,
              },
              threadActions: stored.threadActions ?? {
                projects: [],
                identityKeyFingerprint: member.identityKeyFingerprint,
              },
            };
    if (
      grant.readThreads !== undefined &&
      grant.readThreads.identityKeyFingerprint !== member.identityKeyFingerprint
    ) {
      // A swapped key ends reading. Left on the grant as an empty choice, it
      // stays off rather than reading as the full-member default again.
      const { readThreads: _swapped, ...withoutReadThreads } = grant;
      grant = holdsEarlierFullMemberItems(withoutReadThreads)
        ? { ...grant, readThreads: { ...grant.readThreads, projects: [] } }
        : withoutReadThreads;
    }
    if (
      grant.threadActions !== undefined &&
      grant.threadActions.identityKeyFingerprint !== member.identityKeyFingerprint
    ) {
      // A swapped key ends Start and steer threads the same way.
      grant = { ...grant, threadActions: { ...grant.threadActions, projects: [] } };
    }
    kept.push(grant);
  }
  return { kept, dropped };
}

/** The grant a new full member gets (decision H2). */
export function fullMemberPeerGrant(member: RosterMember): PeerGrant {
  if (member.role === "guest") {
    return { memberId: member.memberId, readStatus: true, answerApprovals: true };
  }
  return {
    memberId: member.memberId,
    readStatus: true,
    moveIn: true,
    delegation: {
      projects: "all",
      modes: ["work", "code"],
      posture: "approval-gated",
      providerProfiles: { allowDefault: true, profileIds: [] },
    },
    readThreads: {
      projects: "all",
      depth: "status-and-text",
      identityKeyFingerprint: member.identityKeyFingerprint,
    },
    threadActions: { projects: "all", identityKeyFingerprint: member.identityKeyFingerprint },
  };
}

/**
 * The grant with the items an older grant only reads as on (Read threads and
 * Start and steer threads, see {@link holdsEarlierFullMemberItems}) written
 * out and bound to the member's key now. Any change to the grant stores them
 * first, so changing only its level keeps them on, and a later key swap ends
 * them as it ends any other bound item.
 */
export function withEarlierFullMemberItems(grant: PeerGrant, member: RosterMember): PeerGrant {
  if (member.role === "guest" || !holdsEarlierFullMemberItems(grant)) return grant;
  const fingerprint = member.identityKeyFingerprint;
  return {
    ...grant,
    ...(grant.readThreads === undefined
      ? {
          readThreads: {
            projects: "all",
            depth: "status-and-text",
            identityKeyFingerprint: fingerprint,
          },
        }
      : {}),
    ...(grant.threadActions === undefined
      ? { threadActions: { projects: "all", identityKeyFingerprint: fingerprint } }
      : {}),
  };
}

/**
 * Whether a grant holds the full-member items as they were before Read threads
 * and Start and steer threads joined it: a grant stored then reads both as on
 * until its person changes it, the rule Move in already follows. A grant whose
 * person narrowed anything else reads them as off.
 */
function holdsEarlierFullMemberItems(grant: PeerGrant): boolean {
  const delegation = grant.delegation;
  return (
    grant.readStatus &&
    grant.answerApprovals !== true &&
    grant.moveIn !== false &&
    delegation !== undefined &&
    delegation.projects === "all" &&
    delegation.modes.length === 2 &&
    delegation.modes.includes("work") &&
    delegation.modes.includes("code") &&
    delegation.posture === "approval-gated" &&
    delegation.fullAccess === undefined &&
    delegation.providerProfiles.allowDefault &&
    delegation.providerProfiles.profileIds.length === 0
  );
}

const scopeCovers = (scope: PeerProjectScope, projectId: ProjectId): boolean =>
  scope === "all" || includesId(scope, projectId);

const fullAccessCovers = (
  delegation: NonNullable<PeerGrant["delegation"]>,
  projectId: ProjectId,
): boolean =>
  delegation.fullAccess !== undefined && scopeCovers(delegation.fullAccess.projects, projectId);

/**
 * The Projects where a member's agents may start and steer threads here, or
 * undefined when off. A guest has none.
 */
export function peerGrantThreadActionProjects(peer: AuthorizedPeer): PeerProjectScope | undefined {
  if (peer.member.role === "guest") return undefined;
  const stored = peer.grant.threadActions;
  if (stored !== undefined) {
    if (stored.identityKeyFingerprint !== peer.member.identityKeyFingerprint) return undefined;
    return stored.projects === "all" || stored.projects.length > 0 ? stored.projects : undefined;
  }
  return holdsEarlierFullMemberItems(peer.grant) ? "all" : undefined;
}

/**
 * The highest level a member's agents may run threads at in a Project here,
 * or undefined where Start and steer threads does not name it. Read on every
 * action, so a lowered grant holds the threads they started to it.
 */
export function peerGrantThreadActionLevel(
  peer: AuthorizedPeer,
  projectId: ProjectId,
): WorkAccess | undefined {
  const scope = peerGrantThreadActionProjects(peer);
  if (scope === undefined || !scopeCovers(scope, projectId)) return undefined;
  return peerGrantThreadLevel(peer.grant, projectId);
}

/**
 * The highest level a thread a member's agent starts or acts on may run at in
 * a Project, under this grant alone: Full access where the person chose it
 * for that Project or for all of them, else the grant's level. Ask first when
 * the grant names none, as the full-member grant starts.
 */
export function peerGrantThreadLevel(grant: PeerGrant, projectId: ProjectId): WorkAccess {
  // A grant with no delegation item (the hub's, on a spoke) keeps its level
  // on the Start and steer threads item, so a level never brings helpers.
  const levels = grant.delegation ?? grant.threadActions;
  if (levels === undefined) return "ask-first";
  if (levels.fullAccess !== undefined && scopeCovers(levels.fullAccess.projects, projectId)) {
    return "full-access";
  }
  const posture = "posture" in levels ? levels.posture : levels.level;
  return posture === undefined || posture === "approval-gated" ? "ask-first" : posture;
}

/**
 * The level a grant lets a member's agents act at in every Project here: Full
 * access only where it covers all Projects, otherwise the level below it.
 * Undefined for a grant that lets them start or steer nothing.
 */
export function peerGrantLevel(grant: PeerGrant): WorkAccess | undefined {
  const levels = grant.delegation ?? grant.threadActions;
  if (levels === undefined) return undefined;
  if (levels.fullAccess?.projects === "all") return "full-access";
  const posture = "posture" in levels ? levels.posture : levels.level;
  return posture === undefined || posture === "approval-gated" ? "ask-first" : posture;
}

/** What a member's agents may do on the computer that gives this grant, as that computer tells them. */
export interface PeerAgentsMayDo {
  readonly threadActions?: {
    readonly projects: PeerProjectScope;
    /** The level below Full access. */
    readonly level: WorkAccess;
    /** The Projects where it is Full access instead. */
    readonly fullAccess?: PeerProjectScope;
  };
  /** The agent profiles a helper there may run; absent when the grant gives no helpers. */
  readonly providerProfiles?: {
    readonly allowDefault: boolean;
    readonly profileIds: ReadonlyArray<string>;
  };
}

/**
 * What this grant lets a member's agents do here, for the member's own asking
 * agent to choose well before it sends: Start and steer threads with its
 * Projects and level, and the provider profiles helpers may run.
 */
export function peerAgentsMayDo(peer: AuthorizedPeer): PeerAgentsMayDo {
  const projects = peerGrantThreadActionProjects(peer);
  const levels = peer.grant.delegation ?? peer.grant.threadActions;
  const posture =
    levels === undefined ? undefined : "posture" in levels ? levels.posture : levels.level;
  const delegation = peer.member.role === "guest" ? undefined : peer.grant.delegation;
  return {
    ...(projects === undefined
      ? {}
      : {
          threadActions: {
            projects,
            level: posture === undefined || posture === "approval-gated" ? "ask-first" : posture,
            ...(levels?.fullAccess === undefined ? {} : { fullAccess: levels.fullAccess.projects }),
          },
        }),
    ...(delegation === undefined
      ? {}
      : {
          providerProfiles: {
            allowDefault: delegation.providerProfiles.allowDefault,
            profileIds: delegation.providerProfiles.profileIds.map(String),
          },
        }),
  };
}

/** What the receiving computer knows of the thread an action names, when it names one. */
export interface PeerThreadActionTarget {
  /** The thread's level now. */
  readonly level: WorkAccess;
  /** Whether this member's agent started it here. */
  readonly startedByMember: boolean;
}

export type PeerThreadActionDecision =
  | {
      readonly status: "allowed";
      /** The lower of the caller's level and the grant's: nothing runs above it. */
      readonly ceiling: WorkAccess;
      /** Below Full access: writes reach only threads this member started, and those threads stay limited. */
      readonly fenced: boolean;
    }
  | { readonly status: "refused" };

/**
 * Whether another member's agent may take a thread action here, decided by the
 * receiving computer before any side effect. The grant must name the Project;
 * the ceiling is the lower of the calling turn's level and the grant's level;
 * a target thread above the ceiling is refused; and below a Full access grant
 * a target must be one that member's agent started here. Every refusal is the
 * same, so none confirms that a thread exists.
 */
export function peerThreadActionAllowed(input: {
  readonly peer: AuthorizedPeer;
  readonly projectId: ProjectId;
  readonly callerLevel: WorkAccess;
  readonly target?: PeerThreadActionTarget | undefined;
}): PeerThreadActionDecision {
  const scope = peerGrantThreadActionProjects(input.peer);
  if (scope === undefined || !scopeCovers(scope, input.projectId)) return { status: "refused" };
  const grantLevel = peerGrantThreadLevel(input.peer.grant, input.projectId);
  const ceiling = clampWorkAccess(grantLevel, input.callerLevel);
  const fenced = grantLevel !== "full-access";
  const target = input.target;
  if (target !== undefined) {
    if (fenced && !target.startedByMember) return { status: "refused" };
    if (!workAccessWithin(target.level, ceiling)) return { status: "refused" };
  }
  return { status: "allowed", ceiling, fenced };
}

/** The grant a member holds until confirmed, when Confirm new members is on. */
export function statusOnlyPeerGrant(member: RosterMember): PeerGrant {
  return { memberId: member.memberId, readStatus: true };
}

export type NewMemberAdmission =
  | { readonly status: "full-member"; readonly grant: PeerGrant }
  | {
      readonly status: "status-only";
      readonly kind: "awaiting-confirmation" | "confirmation-invalid";
      readonly reason?:
        | "wrong-spoke"
        | "wrong-member"
        | "wrong-key"
        | "not-an-owner"
        | "signature-invalid";
      readonly grant: PeerGrant;
    };

/**
 * A new member is a full member unless the spoke has Confirm new members on.
 * Then it stays status-only until an owner on the spoke's own owner list has
 * signed a confirmation naming this spoke, this member, and this identity key.
 * The caller verifies the signature with the owner's unlock key.
 */
export function admitNewMember(input: {
  readonly spokeId: HubMemberId;
  readonly member: RosterMember;
  readonly confirmNewMembers: boolean;
  readonly owners: ReadonlyArray<HostOwnerEntry>;
  readonly confirmation?: {
    readonly confirmation: NewMemberConfirmation;
    readonly signatureVerified: boolean;
  };
}): NewMemberAdmission {
  const { member } = input;
  if (!input.confirmNewMembers) {
    return { status: "full-member", grant: fullMemberPeerGrant(member) };
  }
  const held = statusOnlyPeerGrant(member);
  if (input.confirmation === undefined) {
    return { status: "status-only", kind: "awaiting-confirmation", grant: held };
  }
  const { confirmation, signatureVerified } = input.confirmation;
  const owner = input.owners.find((entry) => sameId(entry.memberId, confirmation.confirmedBy));
  const invalid = (
    reason: "wrong-spoke" | "wrong-member" | "wrong-key" | "not-an-owner" | "signature-invalid",
  ): NewMemberAdmission => ({
    status: "status-only",
    kind: "confirmation-invalid",
    reason,
    grant: held,
  });
  if (!sameId(confirmation.spokeId, input.spokeId)) return invalid("wrong-spoke");
  if (!sameId(confirmation.memberId, member.memberId)) return invalid("wrong-member");
  if (confirmation.identityKeyFingerprint !== member.identityKeyFingerprint) {
    return invalid("wrong-key");
  }
  if (owner === undefined || owner.unlockKeyFingerprint !== confirmation.unlockKeyFingerprint) {
    return invalid("not-an-owner");
  }
  if (!signatureVerified) return invalid("signature-invalid");
  return { status: "full-member", grant: fullMemberPeerGrant(member) };
}

export type OwnerHonoring =
  | { readonly status: "owner"; readonly entry: HostOwnerEntry }
  | {
      readonly status: "not-owner";
      readonly kind: "not-on-owner-list" | "identity-mismatch" | "not-in-roster";
    };

/**
 * A host honors an owner only if the member is on that host's own owner list
 * with the identity key it presents, and the held roster still lists it. The
 * roster's owner mark is never read: a hub that marks a member as an owner
 * changes nothing here.
 */
export function honorOwner(input: {
  readonly owners: ReadonlyArray<HostOwnerEntry>;
  readonly roster: HubRoster;
  readonly memberId: HubMemberId;
  readonly identityKeyFingerprint: string;
}): OwnerHonoring {
  const entry = input.owners.find((owner) => sameId(owner.memberId, input.memberId));
  if (entry === undefined) return { status: "not-owner", kind: "not-on-owner-list" };
  if (entry.identityKeyFingerprint !== input.identityKeyFingerprint) {
    return { status: "not-owner", kind: "identity-mismatch" };
  }
  if (!input.roster.members.some((member) => sameId(member.memberId, input.memberId))) {
    return { status: "not-owner", kind: "not-in-roster" };
  }
  return { status: "owner", entry };
}

export type HubRequestAuthorization =
  | { readonly status: "allowed" }
  | { readonly status: "refused"; readonly kind: "no-hub-grant" | "item-not-granted" };

/**
 * Whether a request that arrived from the hub may use one hub grant item. The
 * hub holds exactly the grant the spoke's person chose: no grant, or an item
 * left unticked, refuses.
 */
export function authorizeHubRequest(input: {
  readonly grant: HubGrant | undefined;
  readonly item: HubGrantItem;
}): HubRequestAuthorization {
  if (input.grant === undefined) return { status: "refused", kind: "no-hub-grant" };
  if (!input.grant.items.includes(input.item)) {
    return { status: "refused", kind: "item-not-granted" };
  }
  return { status: "allowed" };
}

const TAILSCALE_NAME = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/;
const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The origin a browser reaches a member's own web app at: its listener on its
 * Tailscale name, which the host's Tailscale certificate makes a browser trust.
 * A member that lists no `.ts.net` name serves its browser no web app (a LAN
 * address or a bare IP cannot carry that certificate), and a guest serves none.
 * The origin comes from the signed roster entry alone, so the hub adds no
 * claim of its own and never sits in the path.
 */
export function rosterMemberWebOrigin(member: RosterMember): string | undefined {
  if (member.role === "guest") return undefined;
  const name = member.privateNames
    .map((candidate) => candidate.trim().toLowerCase())
    .find((candidate) => TAILSCALE_NAME.test(candidate));
  if (name === undefined) return undefined;
  return `https://${name}${member.listenerPort === undefined ? "" : `:${member.listenerPort}`}`;
}

/**
 * The page on a member's own web app that opens one of its threads: the
 * member's web origin with the continue link its paired-browser screen reads
 * at load (`continueMode` and `continueThread`), which opens a Chat, Work, or
 * Code thread by its id with no Project. Undefined for an origin that is not
 * a member's Tailscale web app as `rosterMemberWebOrigin` names one (https,
 * a `.ts.net` name, an optional port, and nothing else), or for an id that is
 * not a thread id, so nothing else can be dressed as a member's page. Opening
 * it grants nothing: the member's page admits the browser as it already
 * would, as a guest or with an owner's passkey, or asks it to pair.
 */
export function memberThreadPage(
  webOrigin: string,
  thread: { readonly mode: "chat" | "work" | "code"; readonly threadId: string },
): string | undefined {
  if (!THREAD_ID.test(thread.threadId)) return undefined;
  let url: URL;
  try {
    url = new URL(webOrigin);
  } catch {
    return undefined;
  }
  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    !TAILSCALE_NAME.test(url.hostname) ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    return undefined;
  }
  url.searchParams.set("continueMode", thread.mode);
  url.searchParams.set("continueThread", thread.threadId.toLowerCase());
  return url.toString();
}

export type HubIntroducedActDecision =
  | { readonly status: "allowed" }
  /** This host is in no hub, so no hub grant speaks for the device. */
  | { readonly status: "not-in-a-hub" }
  | {
      readonly status: "refused";
      readonly kind:
        | "removed-from-hub"
        | "act-not-granted"
        | "project-not-named"
        | "hub-project-not-named";
    };

/**
 * Whether a device only the hub introduced may act in a Project on this
 * member: start a thread there, answer its threads' approvals and questions,
 * or Stop their turns. Only while the member's grant to its hub ticks Act and
 * names that Project. The grant is read at each request, so unticking Act or
 * dropping a Project refuses the next one (hub and spokes, "What a
 * hub-introduced device may do"). A device the member's own person paired
 * never reaches this rule.
 */
export function decideHubIntroducedAct(input: {
  readonly membership: "none" | "member" | "removed";
  readonly grant: HubGrant | undefined;
  readonly projectId: string;
}): HubIntroducedActDecision {
  if (input.membership === "none") return { status: "not-in-a-hub" };
  if (input.membership === "removed" || input.grant === undefined) {
    return { status: "refused", kind: "removed-from-hub" };
  }
  if (!input.grant.items.includes("act")) return { status: "refused", kind: "act-not-granted" };
  return input.grant.actProjects.some((projectId) => String(projectId) === input.projectId)
    ? { status: "allowed" }
    : { status: "refused", kind: "project-not-named" };
}

/**
 * On the hub, whether a member's own desktop window, which the hub admitted
 * because the roster lists it, may act in a Project here: only when the hub's
 * own Act list names it. The hub has no grant to itself, so its person names
 * these Projects in the hub settings, and an empty list leaves such a window
 * nothing to start, answer, or stop here (maintainer decision, 2026-11-21).
 * Read at each request, like a member's Act item.
 */
export function decideHubOwnAct(input: {
  readonly actProjects: ReadonlyArray<string>;
  readonly projectId: string;
}): HubIntroducedActDecision {
  return input.actProjects.some((projectId) => String(projectId) === input.projectId)
    ? { status: "allowed" }
    : { status: "refused", kind: "hub-project-not-named" };
}

/** The hub grant a spoke starts with: the roster, Introduce, and Owners ticked, the rest off. */
export function defaultHubGrant(): HubGrant {
  return { items: ["roster", "introduce", "owners"], actProjects: [] };
}

/**
 * The exact text a roster signature covers. Fields are written in a fixed order
 * so the signer and every verifier agree on the bytes whatever order a decoder
 * produced them in.
 */
export function hubRosterSigningPayload(roster: HubRoster): string {
  return `octant-hub-roster-v1\n${JSON.stringify({
    sequence: roster.sequence,
    members: roster.members.map((member) => ({
      memberId: member.memberId,
      name: member.name,
      role: member.role,
      identityKeyFingerprint: member.identityKeyFingerprint,
      listenerPin: member.listenerPin,
      privateNames: member.privateNames,
      addresses: member.addresses,
      // Written only when present, so a roster signed before ports were named
      // keeps the bytes it was signed over.
      ...(member.listenerPort === undefined ? {} : { listenerPort: member.listenerPort }),
      owner: member.owner,
      // Written only when present, so the key is covered by the hub's signature
      // and a roster without one keeps the bytes it was signed over.
      ...(member.ownerUnlockPublicKey === undefined
        ? {}
        : { ownerUnlockPublicKey: member.ownerUnlockPublicKey }),
    })),
    standbyOrder: roster.standbyOrder,
    failoverAfterSeconds: roster.failoverAfterSeconds,
  })}`;
}

/**
 * How long a host's challenge stays good. A person's Face ID, Touch ID or
 * passkey check takes seconds, and the request that follows is one local
 * round trip; a minute covers a slow prompt while a challenge copied off the
 * wire is useless almost at once. Under the two minutes the member link allows.
 */
export const OWNER_UNLOCK_LIFETIME_MS = 60_000;

/**
 * How long one verified unlock keeps covering administration screens (decision
 * H17). It is short enough that a phone left on a table stops being useful
 * quickly, and long enough to change a handful of settings in one sitting.
 */
export const OWNER_ADMINISTRATION_SESSION_MS = 5 * 60_000;

/**
 * Which unlock an owner action asks for. `administration` is covered by an
 * open session; `own` (Full access, merge, credential copy, owner changes, and
 * opening a session itself) always needs a fresh per-request challenge.
 */
export type OwnerUnlockClass = "administration" | "own";

/** Full access is the one posture a session cannot reach; every other posture lowers or keeps authority. */
export function ownerPostureUnlockClass(posture: string): OwnerUnlockClass {
  return posture === "full-access" ? "own" : "administration";
}

/**
 * The exact text an owner's unlock key answers for one action. The host
 * issued the challenge for this owner, this method, this path, and this body
 * hash, so a signature for one action opens no other. A WebAuthn assertion
 * carries the SHA-256 of this text as its challenge.
 */
export function ownerUnlockSigningPayload(input: {
  readonly challengeId: string;
  readonly nonce: string;
  readonly hostMemberId: string;
  readonly ownerMemberId: string;
  readonly method: string;
  readonly path: string;
  readonly bodyHash: string;
  readonly expiresAt: number;
}): string {
  return [
    "octant-owner-unlock-v1",
    input.challengeId,
    input.nonce,
    input.hostMemberId,
    input.ownerMemberId,
    input.method.toUpperCase(),
    input.path,
    input.bodyHash,
    String(input.expiresAt),
  ].join("\n");
}

/** The text an owner's unlock key signs to confirm one new member on one spoke. */
export function newMemberConfirmationSigningPayload(
  confirmation: Omit<NewMemberConfirmation, "signature">,
): string {
  return [
    "octant-new-member-confirmation-v1",
    confirmation.spokeId,
    confirmation.memberId,
    confirmation.identityKeyFingerprint,
    confirmation.confirmedBy,
    confirmation.unlockKeyFingerprint,
    confirmation.confirmedAt,
  ].join("\n");
}

/** A grant that lets the member read status and nothing else: what a new member holds until confirmed. */
export function holdsOnlyStatusGrant(grant: PeerGrant): boolean {
  return (
    grant.delegation === undefined &&
    grant.answerApprovals !== true &&
    grant.moveIn !== true &&
    grant.readThreads === undefined &&
    grant.threadActions === undefined
  );
}

/** The thread-reading scope a spoke's peer grant allows for one member, or undefined when off or key-swapped. */
export interface EffectiveReadThreadsScope {
  readonly projects: "all" | ReadonlyArray<ProjectId>;
  readonly depth: PeerReadThreadsDepth;
}

/**
 * The effective thread-reading scope a spoke's peer grant yields for a roster
 * member right now. Guests read nothing, an absent `readThreads` is off, and a
 * key fingerprint mismatch (swapped key) drops the grant.
 */
export function peerGrantReadThreadsScope(
  peer: AuthorizedPeer,
): EffectiveReadThreadsScope | undefined {
  if (peer.member.role === "guest") return undefined;
  const readThreads = peer.grant.readThreads;
  if (readThreads === undefined) {
    return holdsEarlierFullMemberItems(peer.grant)
      ? { projects: "all", depth: "status-and-text" }
      : undefined;
  }
  if (readThreads.identityKeyFingerprint !== peer.member.identityKeyFingerprint) return undefined;
  if (readThreads.projects !== "all" && readThreads.projects.length === 0) return undefined;
  return { projects: readThreads.projects, depth: readThreads.depth };
}

/** Whether a member's effective read-threads scope covers a Project at the requested depth. */
export function readThreadsScopeAllowsProject(
  scope: EffectiveReadThreadsScope | undefined,
  projectId: ProjectId,
  requiredDepth: PeerReadThreadsDepth,
): boolean {
  if (scope === undefined) return false;
  if (requiredDepth === "status-and-text" && scope.depth !== "status-and-text") return false;
  return scopeCovers(scope.projects, projectId);
}

export type OwnerRequestAuthorization =
  | { readonly status: "allowed"; readonly entry: HostOwnerEntry }
  | {
      readonly status: "refused";
      readonly kind:
        | "hub-principal"
        | "owners-not-honored"
        | "not-an-owner"
        | "identity-mismatch"
        | "not-in-roster"
        | "unlock-required"
        | "own-unlock-required";
    };

/**
 * Whether a request from a member may use a window's powers on this host.
 * Checked in this order so the first failing reason is the one reported: the
 * hub and a standby never carry owner powers; a spoke honors owners only while
 * its hub grant ticks Owners (the hub honors them always); the sender must be
 * on this host's own owner list with the identity key it presents and still be
 * in the held roster; and the request must carry a fresh unlock the caller
 * already verified. The roster's owner mark is never read.
 */
export function authorizeOwnerRequest(input: {
  readonly host: "hub" | "spoke";
  readonly grant: HubGrant | undefined;
  readonly owners: ReadonlyArray<HostOwnerEntry>;
  readonly roster: HubRoster;
  readonly memberId: HubMemberId;
  readonly identityKeyFingerprint: string;
  /**
   * `fresh` is a per-request challenge the caller verified; `session` is an
   * open administration session the caller verified. `not-needed` is for asking
   * the host for a challenge or reading an alert, which change nothing.
   */
  readonly unlock: "fresh" | "session" | "absent" | "not-needed";
  /** What the action asks for; an action that does not say is treated as `own`. */
  readonly unlockClass?: OwnerUnlockClass;
}): OwnerRequestAuthorization {
  const listed = input.roster.members.find((member) => sameId(member.memberId, input.memberId));
  if (listed?.role === "hub" || listed?.role === "standby-hub") {
    return { status: "refused", kind: "hub-principal" };
  }
  if (input.host === "spoke" && input.grant?.items.includes("owners") !== true) {
    return { status: "refused", kind: "owners-not-honored" };
  }
  const honored = honorOwner({
    owners: input.owners,
    roster: input.roster,
    memberId: input.memberId,
    identityKeyFingerprint: input.identityKeyFingerprint,
  });
  if (honored.status === "not-owner") {
    return {
      status: "refused",
      kind: honored.kind === "not-on-owner-list" ? "not-an-owner" : honored.kind,
    };
  }
  if (input.unlock === "absent") return { status: "refused", kind: "unlock-required" };
  if (input.unlock === "session" && (input.unlockClass ?? "own") === "own") {
    return { status: "refused", kind: "own-unlock-required" };
  }
  return { status: "allowed", entry: honored.entry };
}

/**
 * Whether a device this host knows only through the hub's roster acts here as
 * the host's own person, with no unlock. It does when it passes every check an
 * owner request meets short of the unlock (not the hub or a standby, Owners
 * ticked on a spoke, on this host's own list with the key it holds, still in
 * the roster), unless the person requires an unlock of that device. All of a
 * person's devices are their own, so the ones they confirmed on a host hold a
 * window's powers there as a device they paired with it does (maintainer
 * decision, 2026-11-30). `identityKeyFingerprint` is the key of the device
 * registration this host made, never the roster's current entry: a hub that
 * swaps a member's key gets a device this host's list does not name.
 *
 * A desktop window that presented its owner computer's signed note at
 * admission (`window`) is judged by the same checks for the computer that
 * signed, with that computer's key, and acts as the person only while its
 * device still holds the key the note named and the roster still lists it
 * (maintainer decision, 2026-12-01). The member and key differ; the rule does
 * not, so removing the computer, unticking Owners or requiring an unlock of
 * the computer ends its window's standing too.
 */
export function ownerDeviceActsAsPerson(input: {
  readonly host: "hub" | "spoke";
  readonly grant: HubGrant | undefined;
  readonly owners: ReadonlyArray<HostOwnerEntry>;
  readonly roster: HubRoster;
  readonly memberId: HubMemberId;
  readonly identityKeyFingerprint: string;
  readonly window?: OwnerWindowAcceptance;
}): boolean {
  const { window, ...device } = input;
  if (window !== undefined) {
    if (device.identityKeyFingerprint !== window.windowKeyFingerprint) return false;
    const listed = device.roster.members.some(
      (member) => sameId(member.memberId, device.memberId) && member.role === "guest",
    );
    if (!listed) return false;
  }
  const honored = authorizeOwnerRequest({
    ...device,
    ...(window === undefined
      ? {}
      : {
          memberId: window.computerMemberId,
          identityKeyFingerprint: window.computerKeyFingerprint,
        }),
    unlock: "not-needed",
  });
  return honored.status === "allowed" && honored.entry.requiresUnlock !== true;
}

/** How long a desktop window's note holds after its computer signed it. */
export const HUB_WINDOW_NOTE_LIFETIME_MS = 5 * 60_000;

/** How far a host lets the signing computer's clock differ from its own, either way. */
export const HUB_WINDOW_NOTE_CLOCK_ALLOWANCE_MS = 60_000;

/** The fields of a window's note its computer signs; the key it carries is checked, not signed. */
export interface HubWindowNoteFields {
  readonly hubMemberId: HubMemberId;
  readonly computerMemberId: HubMemberId;
  readonly windowMemberId: HubMemberId;
  readonly windowKeyFingerprint: string;
  readonly signedAt: number;
  readonly expiresAt: number;
}

/** The text an owner computer's identity key signs for its own desktop window. */
export function hubWindowNoteSigningPayload(note: HubWindowNoteFields): string {
  return [
    "octant-hub-window-v1",
    note.hubMemberId,
    note.computerMemberId,
    note.windowMemberId,
    note.windowKeyFingerprint,
    String(note.signedAt),
    String(note.expiresAt),
  ].join("\n");
}

export type HubWindowNoteReading =
  | { readonly status: "accepted"; readonly acceptance: OwnerWindowAcceptance }
  | {
      readonly status: "refused";
      readonly kind:
        | "other-hub"
        | "other-window"
        | "other-window-key"
        | "lifetime-too-long"
        | "expired"
        | "not-yet-valid"
        | "not-an-owner"
        | "identity-mismatch"
        | "signature-invalid";
    };

/**
 * Whether a host accepts the note a desktop window presented with its
 * admission. It must name this hub, the window asking, and the key that
 * signed the admission; be within its five minutes, a minute allowed for
 * clocks; come from a computer on this host's own owner list, whose pinned
 * identity fingerprint is the key the note carries; and that key's signature
 * must verify (the caller checked it). A note never names an owner the list
 * does not, so a hub that rewrites the roster cannot make its own guest an
 * owner's window. The person rule is judged at each request from what this
 * returns, never from the note again.
 */
export function acceptHubWindowNote(input: {
  readonly note: HubWindowNoteFields;
  /** SHA-256 of the identity public key the note carries. */
  readonly computerKeyFingerprint: string;
  readonly signatureVerified: boolean;
  readonly owners: ReadonlyArray<HostOwnerEntry>;
  readonly hubMemberId: HubMemberId | string;
  readonly windowMemberId: HubMemberId | string;
  /** SHA-256 of the key the window signed its admission with. */
  readonly windowKeyFingerprint: string;
  readonly now: number;
}): HubWindowNoteReading {
  const { note } = input;
  if (String(note.hubMemberId) !== String(input.hubMemberId)) {
    return { status: "refused", kind: "other-hub" };
  }
  if (String(note.windowMemberId) !== String(input.windowMemberId)) {
    return { status: "refused", kind: "other-window" };
  }
  if (note.windowKeyFingerprint !== input.windowKeyFingerprint) {
    return { status: "refused", kind: "other-window-key" };
  }
  if (
    note.expiresAt < note.signedAt ||
    note.expiresAt - note.signedAt > HUB_WINDOW_NOTE_LIFETIME_MS
  ) {
    return { status: "refused", kind: "lifetime-too-long" };
  }
  if (input.now > note.expiresAt + HUB_WINDOW_NOTE_CLOCK_ALLOWANCE_MS) {
    return { status: "refused", kind: "expired" };
  }
  if (input.now < note.signedAt - HUB_WINDOW_NOTE_CLOCK_ALLOWANCE_MS) {
    return { status: "refused", kind: "not-yet-valid" };
  }
  const owner = input.owners.find((entry) => sameId(entry.memberId, note.computerMemberId));
  if (owner === undefined) return { status: "refused", kind: "not-an-owner" };
  if (owner.identityKeyFingerprint !== input.computerKeyFingerprint) {
    return { status: "refused", kind: "identity-mismatch" };
  }
  if (!input.signatureVerified) return { status: "refused", kind: "signature-invalid" };
  return {
    status: "accepted",
    acceptance: {
      computerMemberId: note.computerMemberId,
      computerKeyFingerprint: input.computerKeyFingerprint,
      windowKeyFingerprint: note.windowKeyFingerprint,
    },
  };
}
