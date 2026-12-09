import { describe, expect, it } from "vitest";
import {
  decodeDelegationRequest,
  decodePeerGrant,
  decodeSignedHubRoster,
  type DelegationRequest,
  type HostOwnerEntry,
  type HubMemberId,
  type HubRoster,
  type NewMemberConfirmation,
  type PeerGrant,
  type ProjectId,
  type RosterMember,
  type SignedHubRoster,
} from "@octant/contracts";
import {
  acceptHubWindowNote,
  admitNewMember,
  authorizeHubRequest,
  authorizeOwnerRequest,
  authorizePeer,
  clampDelegation,
  decideHubFollow,
  decideHubIntroducedAct,
  decideHubOwnAct,
  decideRosterReplacement,
  decideStandIn,
  decideStandInHandback,
  defaultHubGrant,
  delegationPostureWithin,
  fullMemberPeerGrant,
  holdsOnlyStatusGrant,
  honorOwner,
  HUB_WINDOW_NOTE_CLOCK_ALLOWANCE_MS,
  HUB_WINDOW_NOTE_LIFETIME_MS,
  hubRosterSigningPayload,
  hubWindowNoteSigningPayload,
  mergeStandInMembership,
  newDevicePrivateAddress,
  newMemberConfirmationSigningPayload,
  orderStandbys,
  ownerDeviceActsAsPerson,
  OWNER_ADMINISTRATION_SESSION_MS,
  OWNER_UNLOCK_LIFETIME_MS,
  ownerPostureUnlockClass,
  ownerUnlockSigningPayload,
  peerGrantReadThreadsScope,
  peerGrantThreadActionProjects,
  peerAgentsMayDo,
  peerThreadActionAllowed,
  readThreadsScopeAllowsProject,
  reconcileHeldGrants,
  withEarlierFullMemberItems,
  peerGrantThreadActionLevel,
  memberThreadPage,
  rosterMemberWebOrigin,
  type StandInMembershipChanges,
} from "./hubAndSpokesPolicy";

const id = (n: number) =>
  `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const memberId = (n: number) => id(n) as HubMemberId;
const hub = id(1);
const laptop = id(3);
const phone = id(4);
const project = id(6);
const otherProject = id(7);
const thread = id(8);
const profile = id(9);
const key = (n: number) => String(n).repeat(64).slice(0, 64);

const member = (n: number, role: RosterMember["role"], owner = false): RosterMember => ({
  memberId: memberId(n),
  name: `member ${n}`,
  role,
  identityKeyFingerprint: key(n),
  listenerPin: key(n),
  privateNames: [],
  addresses: ["100.64.0.1"],
  owner,
});

const roster = (
  sequence: number,
  members: ReadonlyArray<RosterMember>,
  standbyOrder: ReadonlyArray<number> = [2],
): HubRoster => ({
  sequence,
  members,
  standbyOrder: standbyOrder.map(memberId),
  failoverAfterSeconds: 300,
});

const baseMembers = [
  member(1, "hub"),
  member(2, "standby-hub"),
  member(3, "spoke"),
  member(4, "guest"),
];

const signed = (
  body: HubRoster,
  kind: "hub" | "standby" = "hub",
  signer: number = kind === "hub" ? 1 : 2,
): SignedHubRoster =>
  decodeSignedHubRoster({
    roster: body,
    signedBy: { kind, memberId: id(signer) },
    signature: "c2lnbmF0dXJl",
  });

const grant = (overrides: Record<string, unknown> = {}): PeerGrant =>
  decodePeerGrant({
    memberId: laptop,
    readStatus: true,
    delegation: {
      projects: "all",
      modes: ["work", "code"],
      posture: "approval-gated",
      providerProfiles: { allowDefault: true, profileIds: [] },
      ...overrides,
    },
  });

const request = (authority: Record<string, unknown> = {}): DelegationRequest =>
  decodeDelegationRequest({
    requestId: id(9),
    projectId: project,
    task: "Run the tests",
    authority: { mode: "code", posture: "approval-gated", ...authority },
    delegatedFrom: { kind: "code", memberId: hub, threadId: thread },
  });

const projectAuthority = {
  projectId: project as DelegationRequest["projectId"],
  modes: ["work", "code"] as const,
  ceiling: "full-access" as const,
};

const peerFor = (grantValue: PeerGrant, role: RosterMember["role"] = "spoke") => ({
  member: { ...member(3, role) },
  grant: grantValue,
});

const clampPosture = (
  grantValue: PeerGrant,
  posture: string,
  ceiling: "plan" | "approval-gated" | "full-access" = "full-access",
) => {
  const result = clampDelegation({
    peer: peerFor(grantValue),
    request: request({ posture }),
    project: { ...projectAuthority, ceiling },
  });
  return result.status === "clamped" ? result.authority.posture : result.kind;
};

describe("newDevicePrivateAddress", () => {
  it("names a new device by its private-network address and never a public one", () => {
    expect(newDevicePrivateAddress(["fd7a:115c:a1e0::5", "100.101.102.103"])).toBe(
      "100.101.102.103",
    );
    expect(newDevicePrivateAddress(["203.0.113.9", "192.168.1.20"])).toBe("192.168.1.20");
    expect(newDevicePrivateAddress(["fd12:3456::1"])).toBe("fd12:3456::1");
    expect(newDevicePrivateAddress(["203.0.113.9", "127.0.0.1", "spare.tail1234.ts.net"])).toBe(
      undefined,
    );
    expect(newDevicePrivateAddress([])).toBe(undefined);
  });
});

describe("clampDelegation", () => {
  it("never widens a request past the peer grant", () => {
    expect(clampPosture(grant(), "full-access")).toBe("approval-gated");
    expect(clampPosture(grant({ posture: "plan" }), "approval-gated")).toBe("plan");
    expect(clampPosture(grant(), "plan")).toBe("plan");
  });

  it("never widens a request past the receiving Project", () => {
    expect(clampPosture(grant(), "approval-gated", "plan")).toBe("plan");
    const owned = grant({
      fullAccess: { chosenBy: phone, chosenAt: "2026-10-28T10:00:00.000Z", projects: [project] },
    });
    expect(clampPosture(owned, "full-access", "approval-gated")).toBe("approval-gated");
  });

  it("grants Full access only when an owner chose it for this Project and the Project allows it", () => {
    const owned = grant({
      fullAccess: { chosenBy: phone, chosenAt: "2026-10-28T10:00:00.000Z", projects: [project] },
    });
    expect(clampPosture(owned, "full-access")).toBe("full-access");
    const otherOnly = grant({
      fullAccess: {
        chosenBy: phone,
        chosenAt: "2026-10-28T10:00:00.000Z",
        projects: [otherProject],
      },
    });
    expect(clampPosture(otherOnly, "full-access")).toBe("approval-gated");
  });

  it("keeps the requested profile and mode when the grant allows them", () => {
    const result = clampDelegation({
      peer: peerFor(grant({ providerProfiles: { allowDefault: false, profileIds: [profile] } })),
      request: request({ profileId: profile }),
      project: projectAuthority,
    });
    expect(result).toEqual({
      status: "clamped",
      authority: { mode: "code", posture: "approval-gated", profileId: profile },
    });
  });

  it("refuses a Project, mode, or profile the grant does not name", () => {
    const refusal = (g: PeerGrant, r = request()) => {
      const result = clampDelegation({ peer: peerFor(g), request: r, project: projectAuthority });
      return result.status === "refused" ? result.kind : result.status;
    };
    expect(refusal(grant({ projects: [otherProject] }))).toBe("project-not-granted");
    expect(refusal(grant({ modes: ["work"] }))).toBe("mode-not-granted");
    expect(refusal(grant({ providerProfiles: { allowDefault: false, profileIds: [] } }))).toBe(
      "profile-not-granted",
    );
    expect(refusal(grant(), request({ profileId: profile }))).toBe("profile-not-granted");
  });

  it("refuses a mode the receiving Project does not run", () => {
    const result = clampDelegation({
      peer: peerFor(grant()),
      request: request({ mode: "code" }),
      project: { ...projectAuthority, modes: ["work"] },
    });
    expect(result).toEqual({ status: "refused", kind: "mode-not-granted" });
  });

  it("refuses a grant without delegation and a guest that holds one", () => {
    const noDelegation = decodePeerGrant({ memberId: laptop, readStatus: true });
    expect(
      clampDelegation({
        peer: peerFor(noDelegation),
        request: request(),
        project: projectAuthority,
      }),
    ).toEqual({ status: "refused", kind: "delegation-not-granted" });
    expect(
      clampDelegation({
        peer: peerFor(grant(), "guest"),
        request: request(),
        project: projectAuthority,
      }),
    ).toEqual({ status: "refused", kind: "guest-cannot-delegate" });
  });

  it("refuses a request that names a different Project than the one it is checked against", () => {
    expect(
      clampDelegation({
        peer: peerFor(grant()),
        request: request(),
        project: { ...projectAuthority, projectId: otherProject as DelegationRequest["projectId"] },
      }),
    ).toEqual({ status: "refused", kind: "project-mismatch" });
  });
});

describe("delegationPostureWithin", () => {
  it("lets a child run at or below the posture its parent runs at, never above", () => {
    expect(delegationPostureWithin("plan", "approval-gated")).toBe(true);
    expect(delegationPostureWithin("approval-gated", "approval-gated")).toBe(true);
    expect(delegationPostureWithin("approval-gated", "plan")).toBe(false);
    expect(delegationPostureWithin("full-access", "approval-gated")).toBe(false);
    expect(delegationPostureWithin("full-access", "full-access")).toBe(true);
  });
});

describe("authorizePeer", () => {
  const body = roster(4, baseMembers);

  it("authorizes nothing for a roster entry without a peer grant", () => {
    expect(authorizePeer({ roster: body, grants: [], memberId: memberId(3) })).toEqual({
      status: "refused",
      kind: "no-peer-grant",
    });
  });

  it("authorizes nothing for a grant whose member the roster does not list", () => {
    expect(authorizePeer({ roster: body, grants: [grant({})], memberId: memberId(5) })).toEqual({
      status: "refused",
      kind: "not-in-roster",
    });
  });

  it("authorizes a listed member that holds a peer grant", () => {
    const result = authorizePeer({ roster: body, grants: [grant()], memberId: memberId(3) });
    expect(result.status).toBe("authorized");
  });
});

describe("decideRosterReplacement", () => {
  const hubRoster = signed(roster(5, baseMembers));
  const held = { latest: hubRoster, latestHubSigned: hubRoster };
  const decide = (
    candidate: SignedHubRoster,
    overrides: Partial<Parameters<typeof decideRosterReplacement>[0]> = {},
  ) =>
    decideRosterReplacement({
      held,
      candidate,
      signatureVerified: true,
      hubReachable: true,
      ...overrides,
    });

  it("never replaces a newer roster with an older or equal one", () => {
    expect(decide(signed(roster(4, baseMembers)))).toEqual({
      status: "refused",
      kind: "stale-sequence",
    });
    expect(decide(signed(roster(5, [member(1, "hub")])))).toEqual({
      status: "refused",
      kind: "stale-sequence",
    });
  });

  it("replaces the roster with a newer one signed by the hub", () => {
    expect(decide(signed(roster(6, [...baseMembers, member(5, "spoke")])))).toEqual({
      status: "accepted",
    });
  });

  it("refuses a roster whose signature did not verify", () => {
    expect(decide(signed(roster(6, baseMembers)), { signatureVerified: false })).toEqual({
      status: "refused",
      kind: "signature-invalid",
    });
  });

  it("refuses a hub-signed roster from a member that is not the hub", () => {
    expect(decide(signed(roster(6, baseMembers), "hub", 3))).toEqual({
      status: "refused",
      kind: "signer-not-hub",
    });
  });

  it("accepts a standby-signed roster from a named standby while the hub is unreachable", () => {
    const standIn = signed(roster(6, [...baseMembers, member(5, "spoke")]), "standby");
    expect(decide(standIn, { hubReachable: false })).toEqual({ status: "accepted" });
  });

  it("refuses a standby-signed roster while the hub is reachable", () => {
    const standIn = signed(roster(6, baseMembers), "standby");
    expect(decide(standIn, { hubReachable: true })).toEqual({
      status: "refused",
      kind: "hub-reachable",
    });
  });

  it("refuses a standby-signed roster from a spoke the hub never named as standby", () => {
    const standIn = signed(roster(6, baseMembers), "standby", 3);
    expect(decide(standIn, { hubReachable: false })).toEqual({
      status: "refused",
      kind: "standby-not-named",
    });
  });

  it("refuses a standby-signed roster when the member holds no hub-signed roster", () => {
    const standIn = signed(roster(6, baseMembers), "standby");
    expect(decide(standIn, { held: {}, hubReachable: false })).toEqual({
      status: "refused",
      kind: "standby-not-named",
    });
  });

  it("refuses a stand-in that changes the standby order or promotes itself", () => {
    const reordered = signed(roster(6, baseMembers, [2, 3]), "standby");
    expect(decide(reordered, { hubReachable: false })).toEqual({
      status: "refused",
      kind: "standby-changed-standby-order",
    });
    const promoted = signed(
      roster(6, [
        member(1, "hub"),
        member(2, "standby-hub"),
        member(3, "standby-hub"),
        member(4, "guest"),
      ]),
      "standby",
    );
    expect(decide(promoted, { hubReachable: false })).toEqual({
      status: "refused",
      kind: "standby-changed-hub-roles",
    });
  });
});

describe("mergeStandInMembership", () => {
  const base = roster(5, baseMembers);
  const ids = (merged: HubRoster) => merged.members.map((entry) => String(entry.memberId));

  it("takes in members the standby added", () => {
    const merged = mergeStandInMembership({
      hub: base,
      hubRemovedSinceBase: [],
      standby: { sequence: 6, added: [member(5, "spoke")], removed: [] },
    });
    expect(ids(merged)).toContain(id(5));
    expect(merged.sequence).toBe(7);
  });

  it("lets a removal win over the other side keeping the member", () => {
    const standbyRemoved = mergeStandInMembership({
      hub: base,
      hubRemovedSinceBase: [],
      standby: { sequence: 6, added: [], removed: [memberId(4)] },
    });
    expect(ids(standbyRemoved)).not.toContain(id(4));

    const hubRemoved = mergeStandInMembership({
      hub: roster(
        6,
        baseMembers.filter((entry) => entry.role !== "spoke"),
      ),
      hubRemovedSinceBase: [memberId(3)],
      standby: { sequence: 6, added: [], removed: [] },
    });
    expect(ids(hubRemoved)).not.toContain(id(3));
  });

  it("keeps a member removed that joined during the stand-in and the hub then removed", () => {
    const merged = mergeStandInMembership({
      hub: base,
      hubRemovedSinceBase: [memberId(5)],
      standby: { sequence: 6, added: [member(5, "spoke")], removed: [] },
    });
    expect(ids(merged)).not.toContain(id(5));
  });

  it("keeps the hub's standby order and drops a removed standby from it", () => {
    const merged = mergeStandInMembership({
      hub: base,
      hubRemovedSinceBase: [],
      standby: { sequence: 6, added: [], removed: [memberId(2)] },
    });
    expect(merged.standbyOrder).toEqual([]);
  });
});

describe("decideStandInHandback", () => {
  const base = roster(5, baseMembers);
  const decide = (changes: Partial<StandInMembershipChanges>, sender = 2) =>
    decideStandInHandback({
      hub: base,
      senderMemberId: memberId(sender),
      standby: { sequence: 6, added: [], removed: [], ...changes },
    });

  it("accepts a hand-back that adds spokes and removes a spoke or a guest", () => {
    expect(decide({ added: [member(5, "spoke")], removed: [memberId(3), memberId(4)] })).toEqual({
      status: "valid",
    });
  });

  it("refuses a hand-back that removes the hub", () => {
    expect(decide({ removed: [memberId(1)] })).toEqual({
      status: "refused",
      kind: "handback-invalid",
    });
  });

  it("refuses a hand-back that removes another standby or the sender itself", () => {
    const withTwo = decideStandInHandback({
      hub: roster(
        5,
        [...baseMembers.slice(0, 3), member(5, "standby-hub"), member(4, "guest")],
        [2, 5],
      ),
      senderMemberId: memberId(2),
      standby: { sequence: 6, added: [], removed: [memberId(5)] },
    });
    expect(withTwo).toEqual({ status: "refused", kind: "handback-invalid" });
    expect(decide({ removed: [memberId(2)] })).toEqual({
      status: "refused",
      kind: "handback-invalid",
    });
  });

  it("refuses a hand-back that adds a hub, a standby, or a guest", () => {
    for (const role of ["hub", "standby-hub", "guest"] as const) {
      expect(decide({ added: [member(5, role)] })).toEqual({
        status: "refused",
        kind: "handback-invalid",
      });
    }
  });

  it("refuses a hand-back that re-adds a member the roster holds under another role", () => {
    expect(decide({ added: [member(1, "spoke")] })).toEqual({
      status: "refused",
      kind: "handback-invalid",
    });
  });
});

describe("orderStandbys", () => {
  const base = roster(5, baseMembers, [2]);
  const roles = (ordered: HubRoster) => ordered.members.map((entry) => entry.role);

  it("gives the named spokes the standby role in order and returns the others to spoke", () => {
    const result = orderStandbys({ roster: base, memberIds: [memberId(3)] });
    if (result.status !== "ordered") throw new Error(result.kind);
    expect(result.roster.standbyOrder).toEqual([memberId(3)]);
    expect(roles(result.roster)).toEqual(["hub", "spoke", "standby-hub", "guest"]);
    expect(result.roster.sequence).toBe(6);
  });

  it("clears the standbys when none are named", () => {
    const result = orderStandbys({ roster: base, memberIds: [] });
    if (result.status !== "ordered") throw new Error(result.kind);
    expect(result.roster.standbyOrder).toEqual([]);
    expect(roles(result.roster)).toEqual(["hub", "spoke", "spoke", "guest"]);
  });

  it("refuses the hub, a guest, an unknown member, and a repeated member", () => {
    const kindFor = (ids: ReadonlyArray<HubMemberId>) => {
      const result = orderStandbys({ roster: base, memberIds: ids });
      return result.status === "refused" ? result.kind : result.status;
    };
    expect(kindFor([memberId(1)])).toBe("not-a-spoke");
    expect(kindFor([memberId(4)])).toBe("not-a-spoke");
    expect(kindFor([memberId(9)])).toBe("unknown-member");
    expect(kindFor([memberId(3), memberId(3)])).toBe("duplicate-member");
  });
});

describe("decideStandIn", () => {
  const anchor = signed(roster(5, baseMembers, [2]));
  const decide = (overrides: Partial<Parameters<typeof decideStandIn>[0]> = {}) =>
    decideStandIn({
      anchor,
      selfMemberId: memberId(2),
      grant: { items: ["roster", "standby"], actProjects: [] },
      silentForMs: 300_000,
      failoverAfterMs: 300_000,
      standingIn: false,
      ...overrides,
    });
  const kind = (result: ReturnType<typeof decideStandIn>) =>
    result.status === "refused" ? result.kind : result.status;

  it("stands in for a named standby that ticked Standby after the whole failover time", () => {
    expect(kind(decide())).toBe("stand-in");
  });

  it("does not stand in for a spoke the hub did not name", () => {
    expect(kind(decide({ selfMemberId: memberId(3) }))).toBe("not-a-named-standby");
  });

  it("does not stand in without the Standby tick, before the time, or twice", () => {
    expect(kind(decide({ grant: { items: ["roster"], actProjects: [] } }))).toBe(
      "standby-not-granted",
    );
    expect(kind(decide({ silentForMs: 299_999 }))).toBe("hub-seen-recently");
    expect(kind(decide({ standingIn: true }))).toBe("already-standing-in");
    expect(kind(decide({ anchor: undefined }))).toBe("no-hub-roster");
  });
});

describe("decideHubFollow", () => {
  const anchor = signed(roster(5, baseMembers, [2]));
  // Standby 2 promoted itself: it signs as hub, the old hub is gone, the order is empty.
  const promoted = (sequence = 6, members: ReadonlyArray<RosterMember> = promotedMembers) =>
    signed(roster(sequence, members, []), "hub", 2);
  const promotedMembers = [member(2, "hub"), member(3, "spoke"), member(4, "guest")];
  const decide = (overrides: Partial<Parameters<typeof decideHubFollow>[0]> = {}) =>
    decideHubFollow({
      anchor,
      heldSequence: 5,
      selfMemberId: memberId(3),
      grant: { items: ["roster", "standby"], actProjects: [] },
      candidate: promoted(),
      promoterKeyFingerprint: key(2),
      silentForMs: 300_000,
      failoverAfterMs: 300_000,
      ...overrides,
    });
  const kind = (result: ReturnType<typeof decideHubFollow>) =>
    result.status === "refused" ? result.kind : result.status;

  it("follows a named standby's promotion for a spoke that ticked Standby once the old hub has been silent", () => {
    expect(kind(decide())).toBe("follow");
  });

  it("leaves a spoke that did not tick Standby to accept the new hub itself", () => {
    expect(kind(decide({ grant: { items: ["roster"], actProjects: [] } }))).toBe(
      "standby-not-granted",
    );
    expect(kind(decide({ grant: undefined }))).toBe("standby-not-granted");
  });

  it("does not follow for a spoke that ticked Standby but unticked Roster", () => {
    expect(kind(decide({ grant: { items: ["standby"], actProjects: [] } }))).toBe(
      "roster-not-granted",
    );
  });

  it("refuses a promotion from a member the last hub-signed roster did not name as standby", () => {
    expect(kind(decide({ candidate: signed(roster(6, promotedMembers, []), "hub", 4) }))).toBe(
      "not-signed-as-hub",
    );
    const impostor = [member(4, "hub"), member(3, "spoke")];
    expect(kind(decide({ candidate: signed(roster(6, impostor, []), "hub", 4) }))).toBe(
      "not-a-named-standby",
    );
    expect(kind(decide({ anchor: signed(roster(5, baseMembers, [])) }))).toBe(
      "not-a-named-standby",
    );
    expect(kind(decide({ anchor: undefined }))).toBe("no-hub-roster");
  });

  it("refuses a promotion signed by a standby, or one that does not make the signer the hub", () => {
    expect(kind(decide({ candidate: signed(roster(6, promotedMembers, []), "standby", 2) }))).toBe(
      "not-signed-as-hub",
    );
    const stillStandby = [member(1, "hub"), member(2, "standby-hub"), member(3, "spoke")];
    expect(kind(decide({ candidate: signed(roster(6, stillStandby, [2]), "hub", 2) }))).toBe(
      "not-signed-as-hub",
    );
  });

  it("refuses a key that is not the one the last hub-signed roster fingerprints", () => {
    expect(kind(decide({ promoterKeyFingerprint: key(9) }))).toBe("key-mismatch");
  });

  it("refuses a roster whose sequence does not move forward", () => {
    expect(kind(decide({ candidate: promoted(5) }))).toBe("stale-sequence");
    expect(kind(decide({ candidate: promoted(4) }))).toBe("stale-sequence");
  });

  it("refuses a roster that does not list this spoke", () => {
    expect(kind(decide({ candidate: promoted(6, [member(2, "hub"), member(4, "guest")]) }))).toBe(
      "self-not-listed",
    );
  });

  it("refuses while the old hub has not been silent for the whole failover time", () => {
    expect(kind(decide({ silentForMs: 299_999 }))).toBe("hub-seen-recently");
  });
});

describe("reconcileHeldGrants", () => {
  const held = roster(5, baseMembers);
  const laptopGrant = grant();

  it("drops the grants held for a member a newer roster no longer lists", () => {
    const result = reconcileHeldGrants({
      grants: [laptopGrant],
      held,
      newer: roster(
        6,
        baseMembers.filter((entry) => entry.role !== "spoke"),
      ),
    });
    expect(result.dropped).toEqual([laptopGrant]);
    expect(result.kept).toEqual([]);
  });

  it("keeps every grant while the hub is merely unreachable", () => {
    expect(reconcileHeldGrants({ grants: [laptopGrant], held })).toEqual({
      kept: [laptopGrant],
      dropped: [],
    });
  });

  it("keeps a grant when a roster that is not newer omits its member", () => {
    const result = reconcileHeldGrants({
      grants: [laptopGrant],
      held,
      newer: roster(5, [member(1, "hub")]),
    });
    expect(result.dropped).toEqual([]);
  });

  it("keeps the grants of members a newer roster still lists, the items an older grant reads as on written out under the held key", () => {
    const result = reconcileHeldGrants({
      grants: [laptopGrant],
      held,
      newer: roster(6, baseMembers),
    });
    expect(result.kept).toEqual([withEarlierFullMemberItems(laptopGrant, member(3, "spoke"))]);
  });

  it("ends what a grant stored before Read threads and Start and steer threads reads as on once the member's key is swapped", () => {
    const swapped = { ...member(3, "spoke"), identityKeyFingerprint: key(9) };
    const before = { member: member(3, "spoke"), grant: laptopGrant };
    // Before the swap the stored grant reads both items as on.
    expect(peerGrantReadThreadsScope(before)).toEqual({
      projects: "all",
      depth: "status-and-text",
    });
    expect(peerGrantThreadActionProjects(before)).toBe("all");
    const newer = roster(6, [member(1, "hub"), member(2, "standby-hub"), swapped]);
    for (const heldRoster of [held, roster(5, [member(1, "hub"), member(2, "standby-hub")])]) {
      const result = reconcileHeldGrants({ grants: [laptopGrant], held: heldRoster, newer });
      const [kept] = result.kept;
      expect(kept).toBeDefined();
      if (kept === undefined) return;
      const after = { member: swapped, grant: kept };
      expect(peerGrantReadThreadsScope(after)).toBeUndefined();
      expect(peerGrantThreadActionProjects(after)).toBeUndefined();
      // It stays off: the grant no longer reads as one stored before the items existed.
      expect(kept.readThreads).toBeDefined();
      expect(kept.threadActions).toBeDefined();
    }
  });
});

describe("admitNewMember", () => {
  const spokeId = memberId(3);
  const newGuest = member(4, "guest");
  const owner: HostOwnerEntry = {
    memberId: memberId(1),
    identityKeyFingerprint: key(1),
    unlockKeyFingerprint: key(8),
  };
  const confirmation: NewMemberConfirmation = {
    spokeId,
    memberId: newGuest.memberId,
    identityKeyFingerprint: newGuest.identityKeyFingerprint,
    confirmedBy: owner.memberId,
    unlockKeyFingerprint: owner.unlockKeyFingerprint,
    confirmedAt: "2026-10-28T10:00:00.000Z" as NewMemberConfirmation["confirmedAt"],
    signature: "c2ln" as NewMemberConfirmation["signature"],
  };
  const admit = (overrides: Partial<Parameters<typeof admitNewMember>[0]> = {}) =>
    admitNewMember({
      spokeId,
      member: newGuest,
      confirmNewMembers: false,
      owners: [owner],
      ...overrides,
    });

  it("admits a new member as a full member by default", () => {
    const result = admit();
    expect(result.status).toBe("full-member");
    expect(result.grant.delegation).toBeUndefined();
    expect(result.grant.answerApprovals).toBe(true);
    const spoke = admit({ member: member(5, "spoke") });
    expect(spoke.grant.delegation?.posture).toBe("approval-gated");
    expect(spoke.grant.delegation?.fullAccess).toBeUndefined();
  });

  it("holds a new member at status-only while Confirm new members is on and nothing confirms it", () => {
    expect(admit({ confirmNewMembers: true })).toEqual({
      status: "status-only",
      kind: "awaiting-confirmation",
      grant: { memberId: newGuest.memberId, readStatus: true },
    });
  });

  it("admits the member as a full member once an owner's verified confirmation names it", () => {
    const result = admit({
      confirmNewMembers: true,
      confirmation: { confirmation, signatureVerified: true },
    });
    expect(result.status).toBe("full-member");
  });

  it("keeps the member status-only when the confirmation is not valid for it", () => {
    const reasonFor = (
      confirmationValue: NewMemberConfirmation,
      signatureVerified = true,
      owners: ReadonlyArray<HostOwnerEntry> = [owner],
    ) => {
      const result = admit({
        confirmNewMembers: true,
        owners,
        confirmation: { confirmation: confirmationValue, signatureVerified },
      });
      return result.status === "status-only" ? result.reason : result.status;
    };
    expect(reasonFor({ ...confirmation, spokeId: memberId(5) })).toBe("wrong-spoke");
    expect(reasonFor({ ...confirmation, memberId: memberId(5) })).toBe("wrong-member");
    expect(reasonFor({ ...confirmation, identityKeyFingerprint: key(7) })).toBe("wrong-key");
    expect(reasonFor(confirmation, true, [])).toBe("not-an-owner");
    expect(reasonFor({ ...confirmation, unlockKeyFingerprint: key(7) })).toBe("not-an-owner");
    expect(reasonFor(confirmation, false)).toBe("signature-invalid");
  });
});

describe("honorOwner", () => {
  const owners: HostOwnerEntry[] = [
    { memberId: memberId(4), identityKeyFingerprint: key(4), unlockKeyFingerprint: key(8) },
  ];
  const marked = roster(5, [
    ...baseMembers.slice(0, 3),
    member(4, "guest", true),
    member(5, "guest", true),
  ]);

  it("honors a member on the host's own owner list", () => {
    const result = honorOwner({
      owners,
      roster: marked,
      memberId: memberId(4),
      identityKeyFingerprint: key(4),
    });
    expect(result.status).toBe("owner");
  });

  it("never makes an owner of a member that only the roster marks", () => {
    expect(
      honorOwner({ owners, roster: marked, memberId: memberId(5), identityKeyFingerprint: key(5) }),
    ).toEqual({ status: "not-owner", kind: "not-on-owner-list" });
  });

  it("refuses an owner that presents a different identity key", () => {
    expect(
      honorOwner({ owners, roster: marked, memberId: memberId(4), identityKeyFingerprint: key(7) }),
    ).toEqual({ status: "not-owner", kind: "identity-mismatch" });
  });

  it("ends owner powers once the roster no longer lists the member", () => {
    expect(
      honorOwner({
        owners,
        roster: roster(6, baseMembers.slice(0, 3)),
        memberId: memberId(4),
        identityKeyFingerprint: key(4),
      }),
    ).toEqual({ status: "not-owner", kind: "not-in-roster" });
  });
});

describe("an owner device acting as the host's person", () => {
  const listed: HostOwnerEntry = {
    memberId: memberId(4),
    identityKeyFingerprint: key(4),
    unlockKeyFingerprint: key(8),
  };
  const owners: HostOwnerEntry[] = [listed];
  const held = roster(5, [...baseMembers, member(5, "spoke", true)]);
  const judge = (overrides: Partial<Parameters<typeof ownerDeviceActsAsPerson>[0]> = {}) =>
    ownerDeviceActsAsPerson({
      host: "spoke",
      grant: defaultHubGrant(),
      owners,
      roster: held,
      memberId: memberId(4),
      identityKeyFingerprint: key(4),
      ...overrides,
    });

  it("acts as the person, with no unlock, on a spoke that honors owners and on the hub", () => {
    expect(judge()).toBe(true);
    expect(judge({ host: "hub", grant: undefined })).toBe(true);
  });

  it("keeps only its hub grant on a spoke that left Owners unticked", () => {
    expect(judge({ grant: { items: ["roster", "act"], actProjects: [] } })).toBe(false);
    expect(judge({ grant: undefined })).toBe(false);
  });

  it("is not the person when this host never listed it, whatever the roster marks", () => {
    expect(judge({ memberId: memberId(5), identityKeyFingerprint: key(5) })).toBe(false);
  });

  it("is not the person when its key is not the one this host confirmed", () => {
    expect(judge({ identityKeyFingerprint: key(7) })).toBe(false);
  });

  it("is not the person once the roster no longer lists it, and never for the hub or a standby", () => {
    expect(judge({ roster: roster(6, baseMembers.slice(0, 3)) })).toBe(false);
    const withHub: HostOwnerEntry[] = [
      ...owners,
      { memberId: memberId(1), identityKeyFingerprint: key(1), unlockKeyFingerprint: key(8) },
      { memberId: memberId(2), identityKeyFingerprint: key(2), unlockKeyFingerprint: key(8) },
    ];
    expect(judge({ owners: withHub, memberId: memberId(1), identityKeyFingerprint: key(1) })).toBe(
      false,
    );
    expect(judge({ owners: withHub, memberId: memberId(2), identityKeyFingerprint: key(2) })).toBe(
      false,
    );
  });

  it("keeps the unlock rules while the person requires an unlock of that device", () => {
    const required: HostOwnerEntry[] = [{ ...listed, requiresUnlock: true }];
    expect(judge({ owners: required })).toBe(false);
    // The owner routes still honor it: a fresh unlock opens each action.
    expect(
      authorizeOwnerRequest({
        host: "spoke",
        grant: defaultHubGrant(),
        owners: required,
        roster: held,
        memberId: memberId(4),
        identityKeyFingerprint: key(4),
        unlock: "fresh",
      }).status,
    ).toBe("allowed");
  });
});

describe("an owner computer's desktop window acting as the host's person", () => {
  // Member 3 is the laptop, an owner here; member 9 is its window, a guest.
  const laptopOwner: HostOwnerEntry = {
    memberId: memberId(3),
    identityKeyFingerprint: key(3),
    unlockKeyFingerprint: key(8),
  };
  const windowMember: RosterMember = { ...member(9, "guest"), identityKeyFingerprint: key(9) };
  const held = roster(5, [...baseMembers, windowMember]);
  const acceptance = {
    computerMemberId: memberId(3),
    computerKeyFingerprint: key(3),
    windowKeyFingerprint: key(9),
  };
  const judge = (overrides: Partial<Parameters<typeof ownerDeviceActsAsPerson>[0]> = {}) =>
    ownerDeviceActsAsPerson({
      host: "spoke",
      grant: defaultHubGrant(),
      owners: [laptopOwner],
      roster: held,
      memberId: memberId(9),
      identityKeyFingerprint: key(9),
      window: acceptance,
      ...overrides,
    });

  it("acts as the person, with no unlock, while the computer that signed for it is an owner here", () => {
    expect(judge()).toBe(true);
    expect(judge({ host: "hub", grant: undefined })).toBe(true);
  });

  it("is a guest without a note its computer signed, whatever the roster says", () => {
    const { window: _noNote, ...withoutNote } = {
      host: "spoke" as const,
      grant: defaultHubGrant(),
      owners: [laptopOwner],
      roster: held,
      memberId: memberId(9),
      identityKeyFingerprint: key(9),
      window: acceptance,
    };
    expect(ownerDeviceActsAsPerson(withoutNote)).toBe(false);
  });

  it("is not the person once its device holds a key the note did not name", () => {
    expect(judge({ identityKeyFingerprint: key(7) })).toBe(false);
  });

  it("ends with the computer's standing: removed, re-keyed, unticked, or held to an unlock", () => {
    expect(judge({ owners: [] })).toBe(false);
    expect(judge({ owners: [{ ...laptopOwner, identityKeyFingerprint: key(7) }] })).toBe(false);
    expect(judge({ grant: { items: ["roster", "act"], actProjects: [] } })).toBe(false);
    expect(judge({ owners: [{ ...laptopOwner, requiresUnlock: true }] })).toBe(false);
  });

  it("ends once the roster drops the window or the computer", () => {
    expect(judge({ roster: roster(6, baseMembers) })).toBe(false);
    expect(
      judge({
        roster: roster(6, [...baseMembers.filter((entry) => entry.role !== "spoke"), windowMember]),
      }),
    ).toBe(false);
  });

  it("never acts for the hub or a standby, even one an owner list names", () => {
    const withHub: HostOwnerEntry[] = [
      { memberId: memberId(1), identityKeyFingerprint: key(1), unlockKeyFingerprint: key(8) },
      { memberId: memberId(2), identityKeyFingerprint: key(2), unlockKeyFingerprint: key(8) },
    ];
    for (const signer of [1, 2]) {
      expect(
        judge({
          owners: withHub,
          window: {
            ...acceptance,
            computerMemberId: memberId(signer),
            computerKeyFingerprint: key(signer),
          },
        }),
      ).toBe(false);
    }
  });
});

describe("a host reading the note a desktop window presents", () => {
  const laptopOwner: HostOwnerEntry = {
    memberId: memberId(3),
    identityKeyFingerprint: key(3),
    unlockKeyFingerprint: key(8),
  };
  const signedAt = 1_800_000_000_000;
  const note = {
    hubMemberId: memberId(1),
    computerMemberId: memberId(3),
    windowMemberId: memberId(9),
    windowKeyFingerprint: key(9),
    signedAt,
    expiresAt: signedAt + HUB_WINDOW_NOTE_LIFETIME_MS,
  };
  const read = (overrides: Partial<Parameters<typeof acceptHubWindowNote>[0]> = {}) =>
    acceptHubWindowNote({
      note,
      computerKeyFingerprint: key(3),
      signatureVerified: true,
      owners: [laptopOwner],
      hubMemberId: memberId(1),
      windowMemberId: memberId(9),
      windowKeyFingerprint: key(9),
      now: signedAt + 1_000,
      ...overrides,
    });

  it("accepts a fresh note an owner computer signed for this window, this key and this hub", () => {
    expect(read()).toEqual({
      status: "accepted",
      acceptance: {
        computerMemberId: memberId(3),
        computerKeyFingerprint: key(3),
        windowKeyFingerprint: key(9),
      },
    });
  });

  it("refuses a note signed by a key this host's owner list does not pin, or not signed at all", () => {
    expect(read({ computerKeyFingerprint: key(7) })).toEqual({
      status: "refused",
      kind: "identity-mismatch",
    });
    expect(read({ signatureVerified: false })).toEqual({
      status: "refused",
      kind: "signature-invalid",
    });
    expect(read({ owners: [] })).toEqual({ status: "refused", kind: "not-an-owner" });
  });

  it("refuses a note naming another hub, another window, or another window key", () => {
    expect(read({ hubMemberId: memberId(2) })).toEqual({ status: "refused", kind: "other-hub" });
    expect(read({ windowMemberId: memberId(4) })).toEqual({
      status: "refused",
      kind: "other-window",
    });
    expect(read({ windowKeyFingerprint: key(7) })).toEqual({
      status: "refused",
      kind: "other-window-key",
    });
  });

  it("allows a minute for clocks either side, and refuses a note past that or one held longer than five minutes", () => {
    expect(read({ now: note.expiresAt + HUB_WINDOW_NOTE_CLOCK_ALLOWANCE_MS }).status).toBe(
      "accepted",
    );
    expect(read({ now: note.expiresAt + HUB_WINDOW_NOTE_CLOCK_ALLOWANCE_MS + 1 })).toEqual({
      status: "refused",
      kind: "expired",
    });
    expect(read({ now: signedAt - HUB_WINDOW_NOTE_CLOCK_ALLOWANCE_MS }).status).toBe("accepted");
    expect(read({ now: signedAt - HUB_WINDOW_NOTE_CLOCK_ALLOWANCE_MS - 1 })).toEqual({
      status: "refused",
      kind: "not-yet-valid",
    });
    expect(read({ note: { ...note, expiresAt: note.expiresAt + 1 } })).toEqual({
      status: "refused",
      kind: "lifetime-too-long",
    });
  });

  it("signs a text that names every field but the key it is checked with", () => {
    expect(hubWindowNoteSigningPayload(note)).toBe(
      [
        "octant-hub-window-v1",
        memberId(1),
        memberId(3),
        memberId(9),
        key(9),
        String(signedAt),
        String(note.expiresAt),
      ].join("\n"),
    );
  });
});

describe("authorizeOwnerRequest", () => {
  const owners: HostOwnerEntry[] = [
    { memberId: memberId(4), identityKeyFingerprint: key(4), unlockKeyFingerprint: key(8) },
  ];
  const held = roster(5, [...baseMembers, member(5, "spoke", true)]);
  const ask = (overrides: Partial<Parameters<typeof authorizeOwnerRequest>[0]> = {}) =>
    authorizeOwnerRequest({
      host: "spoke",
      grant: defaultHubGrant(),
      owners,
      roster: held,
      memberId: memberId(4),
      identityKeyFingerprint: key(4),
      unlock: "fresh",
      ...overrides,
    });

  it("allows a listed owner with a fresh unlock on a spoke that ticked Owners", () => {
    expect(ask().status).toBe("allowed");
  });

  it("refuses an owner without a fresh unlock", () => {
    expect(ask({ unlock: "absent" })).toEqual({ status: "refused", kind: "unlock-required" });
  });

  it("asks for no unlock when the request only reads or asks for a challenge", () => {
    expect(ask({ unlock: "not-needed" }).status).toBe("allowed");
    expect(
      ask({ unlock: "not-needed", memberId: memberId(5), identityKeyFingerprint: key(5) }),
    ).toEqual({ status: "refused", kind: "not-an-owner" });
  });

  it("refuses the hub and a standby even if an owner list names them", () => {
    const withHub: HostOwnerEntry[] = [
      ...owners,
      { memberId: memberId(1), identityKeyFingerprint: key(1), unlockKeyFingerprint: key(8) },
      { memberId: memberId(2), identityKeyFingerprint: key(2), unlockKeyFingerprint: key(8) },
    ];

    expect(ask({ owners: withHub, memberId: memberId(1), identityKeyFingerprint: key(1) })).toEqual(
      {
        status: "refused",
        kind: "hub-principal",
      },
    );
    expect(ask({ owners: withHub, memberId: memberId(2), identityKeyFingerprint: key(2) })).toEqual(
      {
        status: "refused",
        kind: "hub-principal",
      },
    );
  });

  it("refuses on a spoke whose hub grant leaves Owners unticked, but not on the hub", () => {
    const unticked = { items: ["roster"], actProjects: [] } as const;

    expect(ask({ grant: unticked })).toEqual({ status: "refused", kind: "owners-not-honored" });
    expect(ask({ grant: undefined })).toEqual({ status: "refused", kind: "owners-not-honored" });
    expect(ask({ host: "hub", grant: undefined }).status).toBe("allowed");
  });

  it("refuses a member that the roster marks as an owner but this host never listed", () => {
    expect(ask({ memberId: memberId(5), identityKeyFingerprint: key(5) })).toEqual({
      status: "refused",
      kind: "not-an-owner",
    });
  });

  it("refuses an owner that presents another identity key", () => {
    expect(ask({ identityKeyFingerprint: key(7) })).toEqual({
      status: "refused",
      kind: "identity-mismatch",
    });
  });

  it("lets an open session cover an administration action but never an own-unlock one", () => {
    expect(ask({ unlock: "session", unlockClass: "administration" }).status).toBe("allowed");
    expect(ask({ unlock: "session", unlockClass: "own" })).toEqual({
      status: "refused",
      kind: "own-unlock-required",
    });
    expect(ask({ unlock: "session" })).toEqual({
      status: "refused",
      kind: "own-unlock-required",
    });
    expect(ask({ unlock: "fresh", unlockClass: "own" }).status).toBe("allowed");
  });

  it("still refuses a session from the hub, from a stranger, and where Owners is unticked", () => {
    const session = { unlock: "session", unlockClass: "administration" } as const;
    expect(ask({ ...session, memberId: memberId(1), identityKeyFingerprint: key(1) }).status).toBe(
      "refused",
    );
    expect(ask({ ...session, memberId: memberId(5), identityKeyFingerprint: key(5) })).toEqual({
      status: "refused",
      kind: "not-an-owner",
    });
    expect(ask({ ...session, grant: undefined })).toEqual({
      status: "refused",
      kind: "owners-not-honored",
    });
  });
});

describe("the administration session", () => {
  it("lasts five minutes, longer than one challenge", () => {
    expect(OWNER_ADMINISTRATION_SESSION_MS).toBe(300_000);
    expect(OWNER_ADMINISTRATION_SESSION_MS).toBeGreaterThan(OWNER_UNLOCK_LIFETIME_MS);
  });

  it("keeps Full access out of a session and lets every other posture in", () => {
    expect(ownerPostureUnlockClass("full-access")).toBe("own");
    for (const posture of ["auto-accept-edits", "approval-gated", "plan"]) {
      expect(ownerPostureUnlockClass(posture)).toBe("administration");
    }
  });
});

describe("the text an owner's unlock key signs", () => {
  const unlock = {
    challengeId: "c",
    nonce: "n",
    hostMemberId: "h",
    ownerMemberId: "o",
    method: "post",
    path: "/api/hub/owner/grant",
    bodyHash: key(1),
    expiresAt: 1,
  };

  it("binds the owner, the host, the method, the path, the body, and the expiry", () => {
    const base = ownerUnlockSigningPayload(unlock);

    expect(base).toBe(ownerUnlockSigningPayload({ ...unlock, method: "POST" }));
    for (const changed of [
      { challengeId: "x" },
      { nonce: "x" },
      { hostMemberId: "x" },
      { ownerMemberId: "x" },
      { method: "put" },
      { path: "/api/hub/owner/leave" },
      { bodyHash: key(2) },
      { expiresAt: 2 },
    ]) {
      expect(ownerUnlockSigningPayload({ ...unlock, ...changed })).not.toBe(base);
    }
  });

  it("names the spoke, the member, the key, and the owner a confirmation covers", () => {
    const confirmation = {
      spokeId: memberId(3),
      memberId: memberId(4),
      identityKeyFingerprint: key(4),
      confirmedBy: memberId(5),
      unlockKeyFingerprint: key(8),
      confirmedAt: "2026-10-29T10:00:00.000Z" as NewMemberConfirmation["confirmedAt"],
    };
    const base = newMemberConfirmationSigningPayload(confirmation);

    expect(
      newMemberConfirmationSigningPayload({ ...confirmation, memberId: memberId(6) }),
    ).not.toBe(base);
    expect(newMemberConfirmationSigningPayload({ ...confirmation, spokeId: memberId(6) })).not.toBe(
      base,
    );
  });

  it("keeps a challenge for under two minutes", () => {
    expect(OWNER_UNLOCK_LIFETIME_MS).toBeLessThanOrEqual(120_000);
  });
});

describe("what the hub may use of a spoke's hub grant", () => {
  it("allows an item the spoke ticked and nothing else", () => {
    const grant = defaultHubGrant();

    expect(authorizeHubRequest({ grant, item: "roster" })).toEqual({ status: "allowed" });
    expect(authorizeHubRequest({ grant, item: "status" })).toEqual({
      status: "refused",
      kind: "item-not-granted",
    });
    expect(authorizeHubRequest({ grant, item: "act" })).toEqual({
      status: "refused",
      kind: "item-not-granted",
    });
  });

  it("refuses everything when the spoke holds no hub grant", () => {
    expect(authorizeHubRequest({ grant: undefined, item: "roster" })).toEqual({
      status: "refused",
      kind: "no-hub-grant",
    });
  });

  it("starts a new grant with the roster, Introduce, and Owners ticked and Projects unnamed", () => {
    expect(defaultHubGrant()).toEqual({
      items: ["roster", "introduce", "owners"],
      actProjects: [],
    });
  });
});

describe("the text a roster signature covers", () => {
  it("is the same whatever order a decoder produced the fields in", () => {
    const body = roster(3, baseMembers);
    const reordered: HubRoster = {
      failoverAfterSeconds: body.failoverAfterSeconds,
      standbyOrder: body.standbyOrder,
      members: body.members.map((entry) => ({
        owner: entry.owner,
        addresses: entry.addresses,
        privateNames: entry.privateNames,
        listenerPin: entry.listenerPin,
        identityKeyFingerprint: entry.identityKeyFingerprint,
        role: entry.role,
        name: entry.name,
        memberId: entry.memberId,
      })),
      sequence: body.sequence,
    };

    expect(hubRosterSigningPayload(reordered)).toBe(hubRosterSigningPayload(body));
  });

  it("changes when any member, role, or the sequence changes", () => {
    const body = roster(3, baseMembers);

    expect(hubRosterSigningPayload(roster(4, baseMembers))).not.toBe(hubRosterSigningPayload(body));
    expect(hubRosterSigningPayload(roster(3, baseMembers.slice(0, 3)))).not.toBe(
      hubRosterSigningPayload(body),
    );
    expect(
      hubRosterSigningPayload(roster(3, [...baseMembers.slice(0, 3), member(4, "spoke")])),
    ).not.toBe(hubRosterSigningPayload(body));
  });

  it("covers an owner's unlock key when a member carries one, and nothing extra when it does not", () => {
    const body = roster(3, baseMembers);
    const [first, ...rest] = baseMembers;
    if (first === undefined) throw new Error("No members.");
    const withKey = roster(3, [{ ...first, ownerUnlockPublicKey: "a_b-c" }, ...rest]);
    const otherKey = roster(3, [{ ...first, ownerUnlockPublicKey: "d_e-f" }, ...rest]);

    expect(hubRosterSigningPayload(withKey)).not.toBe(hubRosterSigningPayload(body));
    expect(hubRosterSigningPayload(withKey)).not.toBe(hubRosterSigningPayload(otherKey));
    expect(hubRosterSigningPayload(body)).not.toContain("ownerUnlockPublicKey");
  });
});

describe("the web app origin a roster entry gives a browser", () => {
  const named = (
    names: ReadonlyArray<string>,
    extra: Partial<RosterMember> = {},
  ): RosterMember => ({ ...member(3, "spoke"), privateNames: names, ...extra });

  it("names the Tailscale name and the listener port", () => {
    expect(rosterMemberWebOrigin(named(["Studio.tail1234.ts.net"], { listenerPort: 8443 }))).toBe(
      "https://studio.tail1234.ts.net:8443",
    );
    expect(rosterMemberWebOrigin(named(["studio.tail1234.ts.net"]))).toBe(
      "https://studio.tail1234.ts.net",
    );
  });

  it("names nothing for a member without a Tailscale name, or for a guest", () => {
    expect(rosterMemberWebOrigin(named([]))).toBeUndefined();
    expect(rosterMemberWebOrigin(named(["mac.local"]))).toBeUndefined();
    expect(rosterMemberWebOrigin(named(["evil.ts.net.example.com"]))).toBeUndefined();
    expect(
      rosterMemberWebOrigin(named(["phone.tail1234.ts.net"], { role: "guest" })),
    ).toBeUndefined();
  });
});

describe("the page on a member's own web app that opens one of its threads", () => {
  const arrived = "0b2c4d6e-8f10-4a12-9b14-c16d18e20f22";

  it("opens each mode's thread on the member's web app, the way its paired browser reads a continue link", () => {
    for (const mode of ["chat", "work", "code"] as const) {
      expect(
        memberThreadPage("https://studio.tail1234.ts.net:8443", { mode, threadId: arrived }),
      ).toBe(`https://studio.tail1234.ts.net:8443/?continueMode=${mode}&continueThread=${arrived}`);
    }
    expect(
      memberThreadPage("https://studio.tail1234.ts.net", { mode: "work", threadId: arrived }),
    ).toBe(`https://studio.tail1234.ts.net/?continueMode=work&continueThread=${arrived}`);
  });

  it("refuses an origin that is not a member's Tailscale web app", () => {
    for (const origin of [
      "http://studio.tail1234.ts.net",
      "https://studio.example.com",
      "https://evil.ts.net.example.com",
      "https://100.64.0.1",
      "https://user:secret@studio.tail1234.ts.net",
      "https://studio.tail1234.ts.net/elsewhere",
      "https://studio.tail1234.ts.net/?next=elsewhere",
      "octant://hosts/studio",
      "not a url",
    ]) {
      expect(memberThreadPage(origin, { mode: "code", threadId: arrived })).toBeUndefined();
    }
  });

  it("refuses a thread id that is not one", () => {
    expect(
      memberThreadPage("https://studio.tail1234.ts.net", { mode: "code", threadId: "../settings" }),
    ).toBeUndefined();
  });
});

describe("a hub-introduced device starting a thread", () => {
  const studio = "40000000-0000-4000-8000-000000000001";
  const other = "40000000-0000-4000-8000-000000000002";
  const actOn = (projects: ReadonlyArray<string>) =>
    ({ items: ["roster", "introduce", "act"], actProjects: projects }) as never;

  it("starts a thread only in a Project the member's Act item names", () => {
    expect(
      decideHubIntroducedAct({
        membership: "member",
        grant: actOn([studio]),
        projectId: studio,
      }),
    ).toEqual({ status: "allowed" });
    expect(
      decideHubIntroducedAct({
        membership: "member",
        grant: actOn([studio]),
        projectId: other,
      }),
    ).toEqual({ status: "refused", kind: "project-not-named" });
  });

  it("refuses the next start once the member unticks Act", () => {
    expect(
      decideHubIntroducedAct({
        membership: "member",
        grant: defaultHubGrant(),
        projectId: studio,
      }),
    ).toEqual({ status: "refused", kind: "act-not-granted" });
  });

  it("refuses every start on a member the hub removed", () => {
    expect(
      decideHubIntroducedAct({
        membership: "removed",
        grant: actOn([studio]),
        projectId: studio,
      }),
    ).toEqual({ status: "refused", kind: "removed-from-hub" });
  });

  it("leaves a host that is in no hub to its own rules", () => {
    expect(
      decideHubIntroducedAct({ membership: "none", grant: undefined, projectId: studio }),
    ).toEqual({ status: "not-in-a-hub" });
  });
});

describe("a member's window acting on the hub", () => {
  const studio = "40000000-0000-4000-8000-000000000001";
  const other = "40000000-0000-4000-8000-000000000002";

  it("acts only in a Project the hub's own Act list names", () => {
    expect(decideHubOwnAct({ actProjects: [studio], projectId: studio })).toEqual({
      status: "allowed",
    });
    expect(decideHubOwnAct({ actProjects: [studio], projectId: other })).toEqual({
      status: "refused",
      kind: "hub-project-not-named",
    });
  });

  it("refuses every Project while the hub's Act list names none", () => {
    expect(decideHubOwnAct({ actProjects: [], projectId: studio })).toEqual({
      status: "refused",
      kind: "hub-project-not-named",
    });
  });
});

describe("PeerGrant.readThreads", () => {
  it("is in full-member grants, clears holdsOnlyStatusGrant when set, and drops when a member's key swaps", () => {
    const spoke = member(3, "spoke");
    const full = fullMemberPeerGrant(spoke);
    expect(full.readThreads).toMatchObject({ projects: "all", depth: "status-and-text" });
    // A full member whose key swaps stops reading, and stays off.
    const swappedFull = reconcileHeldGrants({
      grants: [full],
      held: roster(1, [member(1, "hub"), spoke]),
      newer: roster(2, [member(1, "hub"), { ...spoke, identityKeyFingerprint: key(9) }]),
    }).kept[0];
    expect(
      swappedFull === undefined
        ? "dropped"
        : peerGrantReadThreadsScope({
            member: { ...spoke, identityKeyFingerprint: key(9) },
            grant: swappedFull,
          }),
    ).toBeUndefined();

    const readOnlyGrant: PeerGrant = {
      memberId: spoke.memberId,
      readStatus: true,
      readThreads: {
        projects: [project as never],
        depth: "status",
        identityKeyFingerprint: spoke.identityKeyFingerprint,
      },
    };
    expect(holdsOnlyStatusGrant(readOnlyGrant)).toBe(false);
    expect(holdsOnlyStatusGrant({ memberId: spoke.memberId, readStatus: true })).toBe(true);

    const scope = peerGrantReadThreadsScope({ member: spoke, grant: readOnlyGrant });
    expect(readThreadsScopeAllowsProject(scope, project as never, "status")).toBe(true);
    expect(readThreadsScopeAllowsProject(scope, project as never, "status-and-text")).toBe(false);
    expect(readThreadsScopeAllowsProject(scope, otherProject as never, "status")).toBe(false);

    // A swapped identity key invalidates readThreads immediately and strips it on roster reconcile.
    const swappedSpoke: RosterMember = { ...spoke, identityKeyFingerprint: key(9) };
    expect(
      peerGrantReadThreadsScope({ member: swappedSpoke, grant: readOnlyGrant }),
    ).toBeUndefined();
    const reconciled = reconcileHeldGrants({
      grants: [readOnlyGrant],
      held: roster(1, [member(1, "hub"), spoke]),
      newer: roster(2, [member(1, "hub"), swappedSpoke]),
    });
    expect(reconciled.kept).toEqual([{ memberId: spoke.memberId, readStatus: true }]);
  });
});

describe("another computer's agents starting and steering threads here", () => {
  const spoke = member(3, "spoke");
  const allow = (
    grantValue: PeerGrant,
    input: {
      readonly callerLevel?: Parameters<typeof peerThreadActionAllowed>[0]["callerLevel"];
      readonly target?: Parameters<typeof peerThreadActionAllowed>[0]["target"];
      readonly projectId?: string;
    } = {},
  ) =>
    peerThreadActionAllowed({
      peer: { member: spoke, grant: grantValue },
      projectId: (input.projectId ?? project) as DelegationRequest["projectId"],
      callerLevel: input.callerLevel ?? "full-access",
      ...(input.target === undefined ? {} : { target: input.target }),
    });

  it("a thread started for another computer never runs above the lower of its caller's level and the grant", () => {
    const full = fullMemberPeerGrant(spoke);
    expect(allow(full, { callerLevel: "full-access" })).toEqual({
      status: "allowed",
      ceiling: "ask-first",
      fenced: true,
    });
    expect(allow(full, { callerLevel: "plan" })).toMatchObject({ ceiling: "plan" });
    const auto = decodePeerGrant({
      ...full,
      delegation: { ...full.delegation, posture: "auto" },
    });
    expect(allow(auto, { callerLevel: "auto-accept-edits" })).toMatchObject({
      ceiling: "ask-first",
    });
    expect(allow(auto, { callerLevel: "auto" })).toMatchObject({ ceiling: "auto" });
    // A target already above the ceiling is refused, even one the member started.
    expect(allow(full, { target: { level: "full-access", startedByMember: true } })).toEqual({
      status: "refused",
    });
    expect(allow(full, { target: { level: "ask-first", startedByMember: true } })).toMatchObject({
      status: "allowed",
    });
  });

  it("below Full access a member's agents change only threads that member started here", () => {
    const full = fullMemberPeerGrant(spoke);
    expect(allow(full, { target: { level: "ask-first", startedByMember: false } })).toEqual({
      status: "refused",
    });
  });

  it("a full-member grant reads and acts in every Project", () => {
    const full = fullMemberPeerGrant(spoke);
    expect(peerGrantReadThreadsScope({ member: spoke, grant: full })).toEqual({
      projects: "all",
      depth: "status-and-text",
    });
    expect(peerGrantThreadActionProjects({ member: spoke, grant: full })).toBe("all");
    expect(allow(full, { projectId: otherProject })).toMatchObject({ status: "allowed" });
  });

  it("a grant stored before these items existed reads them as on until the person narrows it", () => {
    const { readThreads: _read, threadActions: _act, ...stored } = fullMemberPeerGrant(spoke);
    expect(peerGrantReadThreadsScope({ member: spoke, grant: stored })).toEqual({
      projects: "all",
      depth: "status-and-text",
    });
    expect(peerGrantThreadActionProjects({ member: spoke, grant: stored })).toBe("all");

    const narrowed = decodePeerGrant({
      ...stored,
      delegation: { ...stored.delegation, modes: ["work"] },
    });
    expect(peerGrantReadThreadsScope({ member: spoke, grant: narrowed })).toBeUndefined();
    expect(peerGrantThreadActionProjects({ member: spoke, grant: narrowed })).toBeUndefined();

    // Turned off on its own, an item stays off with the rest left as it was.
    const off = decodePeerGrant({
      ...stored,
      threadActions: { projects: [], identityKeyFingerprint: spoke.identityKeyFingerprint },
    });
    expect(peerGrantThreadActionProjects({ member: spoke, grant: off })).toBeUndefined();
    expect(allow(off)).toEqual({ status: "refused" });
  });

  it("changing only the level of a grant stored before these items keeps reading and acting on", () => {
    const { readThreads: _read, threadActions: _act, ...stored } = fullMemberPeerGrant(spoke);
    const written = withEarlierFullMemberItems(stored, spoke);
    const lowered = decodePeerGrant({
      ...written,
      delegation: { ...written.delegation, posture: "plan" },
    });
    expect(peerGrantReadThreadsScope({ member: spoke, grant: lowered })).toEqual({
      projects: "all",
      depth: "status-and-text",
    });
    expect(peerGrantThreadActionProjects({ member: spoke, grant: lowered })).toBe("all");
    expect(
      peerGrantThreadActionLevel({ member: spoke, grant: lowered }, otherProject as ProjectId),
    ).toBe("plan");
  });

  it("a swapped identity key ends Start and steer threads, granted or only inferred from an older grant", () => {
    const swapped = { ...spoke, identityKeyFingerprint: key(9) };
    const { readThreads: _read, threadActions: _act, ...stored } = fullMemberPeerGrant(spoke);
    const granted = fullMemberPeerGrant(spoke);
    const { kept } = reconcileHeldGrants({
      grants: [stored, granted],
      held: roster(5, [member(1, "hub"), spoke]),
      newer: roster(6, [member(1, "hub"), swapped]),
    });
    expect(kept).toHaveLength(2);
    for (const grant of kept) {
      expect(peerGrantThreadActionProjects({ member: swapped, grant })).toBeUndefined();
      expect(peerGrantReadThreadsScope({ member: swapped, grant })).toBeUndefined();
    }
    // Under the key it was granted to, a grant still acts; a stranger's does not.
    expect(peerGrantThreadActionProjects({ member: spoke, grant: granted })).toBe("all");
    expect(peerGrantThreadActionProjects({ member: swapped, grant: granted })).toBeUndefined();
  });

  it("tells a member's agents the level, Projects and helper profiles its grant gives them, and nothing a guest or a swapped key lacks", () => {
    const full = fullMemberPeerGrant(spoke);
    const auto = decodePeerGrant({
      ...full,
      delegation: {
        ...full.delegation,
        posture: "auto",
        fullAccess: { chosenBy: hub, chosenAt: "2026-12-09T00:00:00.000Z", projects: "all" },
      },
    });
    expect(peerAgentsMayDo({ member: spoke, grant: full })).toEqual({
      threadActions: { projects: "all", level: "ask-first" },
      providerProfiles: {
        allowDefault: full.delegation?.providerProfiles.allowDefault,
        profileIds: [],
      },
    });
    expect(peerAgentsMayDo({ member: spoke, grant: auto }).threadActions).toEqual({
      projects: "all",
      level: "auto",
      fullAccess: "all",
    });
    expect(
      peerAgentsMayDo({ member: { ...spoke, identityKeyFingerprint: key(9) }, grant: full })
        .threadActions,
    ).toBeUndefined();
    expect(
      peerAgentsMayDo({ member: { ...spoke, role: "guest" }, grant: full }).providerProfiles,
    ).toBeUndefined();
  });

  it("a grant may let another computer's agents run at any level, and Full access may cover every Project in one choice", () => {
    const full = fullMemberPeerGrant(spoke);
    for (const posture of ["plan", "approval-gated", "auto-accept-edits", "auto"] as const) {
      expect(() =>
        decodePeerGrant({ ...full, delegation: { ...full.delegation, posture } }),
      ).not.toThrow();
    }
    const everywhere = decodePeerGrant({
      ...full,
      delegation: {
        ...full.delegation,
        fullAccess: { chosenBy: hub, chosenAt: "2026-12-09T00:00:00.000Z", projects: "all" },
      },
    });
    expect(allow(everywhere, { projectId: otherProject })).toEqual({
      status: "allowed",
      ceiling: "full-access",
      fenced: false,
    });
    // Under Full access the fence lifts: the person's own threads may be steered.
    expect(
      allow(everywhere, { target: { level: "full-access", startedByMember: false } }),
    ).toMatchObject({ status: "allowed" });
    // A delegated helper takes the grant's level whole, and never more.
    const auto = decodePeerGrant({ ...full, delegation: { ...full.delegation, posture: "auto" } });
    expect(clampPosture(auto, "full-access")).toBe("auto");
    expect(clampPosture(auto, "auto-accept-edits")).toBe("auto-accept-edits");
  });
});
