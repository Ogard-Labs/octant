import { describe, expect, it } from "vitest";
import type { HubMemberId, PeerGrant, ProjectId, RosterMember } from "@octant/contracts";
import { createHubMemberSenders } from "./memberSenders";

const id = (n: number) =>
  `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const hubId = id(1) as HubMemberId;
const selfId = id(2) as HubMemberId;
const laptopId = id(3) as HubMemberId;
const projectId = id(4) as ProjectId;
const key = (n: number) => String(n).repeat(64).slice(0, 64);

const laptop: RosterMember = {
  memberId: laptopId,
  name: "Laptop",
  role: "spoke",
  identityKeyFingerprint: key(3),
  listenerPin: key(3),
  privateNames: [],
  addresses: ["100.64.0.3"],
  owner: true,
};
const hubMember: RosterMember = {
  memberId: hubId,
  name: "Mac mini",
  role: "hub",
  identityKeyFingerprint: key(1),
  listenerPin: key(1),
  privateNames: [],
  addresses: ["100.64.0.1"],
  owner: true,
};
const readGrant: PeerGrant = {
  memberId: laptopId,
  readStatus: true,
  readThreads: {
    projects: [projectId],
    depth: "status-and-text",
    identityKeyFingerprint: key(3),
  },
};

const request = { header: "v1.x", publicKey: null, method: "POST", path: "/", body: "" };

describe("hub member senders", () => {
  it("authenticates a spoke sender with its key-bound readThreads grant while hub role is off", () => {
    const senders = createHubMemberSenders({
      hub: {
        status: () => ({ enabled: false, alerts: [] }),
        memberKey: () => undefined,
        hubMemberId: () => String(selfId),
        acceptsMovedThreads: () => false,
        acceptsThreadActions: () => true,
        ownReadThreads: () => undefined,
      },
      spoke: {
        peerThreadActionLevel: () => undefined,
        peerThreadLevel: () => undefined,
        authenticateMember: () => ({
          status: "member",
          principal: { kind: "peer", memberId: laptopId },
          member: laptop,
          grant: readGrant,
          readThreads: { projects: [projectId], depth: "status-and-text" },
          selfMemberId: selfId,
        }),
        memberTarget: () => ({ status: "member", self: selfId, member: laptop }),
        status: () =>
          ({
            membership: "member",
            hub: { memberId: hubId, name: "Mac mini" },
            grant: { items: ["roster"], actProjects: [] },
            roster: {
              roster: {
                sequence: 1,
                members: [hubMember, laptop],
                standbyOrder: [],
                failoverAfterSeconds: 60,
              },
              signedBy: { kind: "hub", memberId: hubId },
              signature: "sig",
            },
            rosterSignedBy: "hub",
            peerReadThreads: [],
            acceptedMemberIds: [hubId, laptopId],
            owners: [],
            ownerCandidates: [],
            ownerKeyMismatches: [],
            confirmNewMembers: false,
            heldMembers: [],
            alerts: [],
            keyMismatch: false,
            acceptingMovedThreads: false,
          }) as unknown as ReturnType<
            Parameters<typeof createHubMemberSenders>[0]["spoke"]["status"]
          >,
      },
      now: Date.now,
    });

    expect(senders.authenticate(request)).toEqual({
      status: "member",
      selfMemberId: selfId,
      member: laptop,
      actingPrincipal: { kind: "peer", memberId: laptopId },
      moveIn: false,
      readThreads: { projects: [projectId], depth: "status-and-text" },
      // Read threads alone lets its agents start and steer nothing here.
      mayDo: {},
      threadActions: expect.any(Function),
    });
    expect(senders.target(String(laptopId)).status).toBe("member");
    expect(senders.listFullMembers().map((member) => String(member.memberId))).toEqual([
      String(hubId),
      String(laptopId),
    ]);
  });

  it("answers only as the hub once its hub role is on, ignoring stale spoke links", () => {
    const senders = createHubMemberSenders({
      hub: {
        status: () => ({ enabled: true, alerts: [] }),
        memberKey: () => undefined,
        hubMemberId: () => String(selfId),
        acceptsMovedThreads: () => false,
        acceptsThreadActions: () => true,
        ownReadThreads: () => ({ projects: [projectId], depth: "status" }),
      },
      spoke: {
        peerThreadActionLevel: () => undefined,
        peerThreadLevel: () => undefined,
        authenticateMember: () => ({
          status: "member",
          principal: { kind: "peer", memberId: laptopId },
          member: laptop,
          grant: readGrant,
          readThreads: { projects: [projectId], depth: "status-and-text" },
          selfMemberId: selfId,
        }),
        memberTarget: () => ({ status: "member", self: selfId, member: laptop }),
        status: () => ({ membership: "none" }),
      },
      now: Date.now,
    });

    expect(senders.authenticate(request)).toEqual({ status: "refused" });
    expect(senders.target(String(laptopId))).toEqual({ status: "refused", kind: "not-in-roster" });
  });
});
