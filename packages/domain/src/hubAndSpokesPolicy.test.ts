import { describe, expect, it } from "vitest";
import {
  decodePeerGrant,
  type HubMemberId,
  type PeerGrant,
  type ProjectId,
  type RosterMember,
} from "@octant/contracts";
import {
  peerAgentsMayDo,
  peerGrantReadThreadsScope,
  peerGrantThreadActionProjects,
  peerThreadActionAllowed,
  readThreadsScopeAllowsProject,
} from "./hubAndSpokesPolicy";

const id = (n: number) =>
  `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const memberId = (n: number) => id(n) as HubMemberId;
const hub = id(1);
const project = id(6);
const otherProject = id(7);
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

/** Everything a person can switch on for a linked computer below Full access. */
const grantFor = (to: RosterMember): PeerGrant => ({
  memberId: to.memberId,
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
    identityKeyFingerprint: to.identityKeyFingerprint,
  },
  threadActions: { projects: "all", identityKeyFingerprint: to.identityKeyFingerprint },
});

describe("PeerGrant.readThreads", () => {
  it("covers only the named Projects, at the depth granted, under the key it was granted to", () => {
    const spoke = member(3, "spoke");
    const readOnlyGrant: PeerGrant = {
      memberId: spoke.memberId,
      readStatus: true,
      readThreads: {
        projects: [project as never],
        depth: "status",
        identityKeyFingerprint: spoke.identityKeyFingerprint,
      },
    };
    const scope = peerGrantReadThreadsScope({ member: spoke, grant: readOnlyGrant });
    expect(readThreadsScopeAllowsProject(scope, project as never, "status")).toBe(true);
    expect(readThreadsScopeAllowsProject(scope, project as never, "status-and-text")).toBe(false);
    expect(readThreadsScopeAllowsProject(scope, otherProject as never, "status")).toBe(false);

    const swappedSpoke: RosterMember = { ...spoke, identityKeyFingerprint: key(9) };
    expect(
      peerGrantReadThreadsScope({ member: swappedSpoke, grant: readOnlyGrant }),
    ).toBeUndefined();
  });
});

describe("another computer's agents starting and steering threads here", () => {
  const spoke = member(3, "spoke");
  const fullGrant = () => grantFor(spoke);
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
      projectId: (input.projectId ?? project) as ProjectId,
      callerLevel: input.callerLevel ?? "full-access",
      ...(input.target === undefined ? {} : { target: input.target }),
    });

  it("a thread started for another computer never runs above the lower of its caller's level and the grant", () => {
    const full = fullGrant();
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
    const full = fullGrant();
    expect(allow(full, { target: { level: "ask-first", startedByMember: false } })).toEqual({
      status: "refused",
    });
  });

  it("a full grant reads and acts in every Project", () => {
    const full = fullGrant();
    expect(peerGrantReadThreadsScope({ member: spoke, grant: full })).toEqual({
      projects: "all",
      depth: "status-and-text",
    });
    expect(peerGrantThreadActionProjects({ member: spoke, grant: full })).toBe("all");
    expect(allow(full, { projectId: otherProject })).toMatchObject({ status: "allowed" });
  });

  it("a grant that names neither reading nor acting gives neither", () => {
    const { readThreads: _read, threadActions: _act, ...stored } = fullGrant();
    expect(peerGrantReadThreadsScope({ member: spoke, grant: stored })).toBeUndefined();
    expect(peerGrantThreadActionProjects({ member: spoke, grant: stored })).toBeUndefined();
    expect(allow(stored)).toEqual({ status: "refused" });

    const off = decodePeerGrant({
      ...stored,
      threadActions: { projects: [], identityKeyFingerprint: spoke.identityKeyFingerprint },
    });
    expect(peerGrantThreadActionProjects({ member: spoke, grant: off })).toBeUndefined();
    expect(allow(off)).toEqual({ status: "refused" });
  });

  it("a swapped identity key ends reading and Start and steer threads", () => {
    const swapped = { ...spoke, identityKeyFingerprint: key(9) };
    const granted = fullGrant();
    // Under the key it was granted to, a grant still acts; a stranger's does not.
    expect(peerGrantThreadActionProjects({ member: spoke, grant: granted })).toBe("all");
    expect(peerGrantThreadActionProjects({ member: swapped, grant: granted })).toBeUndefined();
    expect(peerGrantReadThreadsScope({ member: swapped, grant: granted })).toBeUndefined();
  });

  it("tells a member's agents the level, Projects and helper profiles its grant gives them, and nothing a guest or a swapped key lacks", () => {
    const full = fullGrant();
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
    const full = fullGrant();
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
  });
});
