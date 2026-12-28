// Generalized member sender check for both hub and spoke roles.
// A host whose hub role is on judges senders against the roster it signs and
// its own hub-level switches (`ownReadThreads`, `acceptsThreadActions`), never
// any stale spoke link; a spoke judges senders against its held roster and
// per-member peer grants (allowing hub, standby-hub, and spoke senders while
// refusing guests and self).

import {
  HubMemberId,
  type AuditActingPrincipal,
  type PeerGrant,
  type ProjectId,
  type RosterMember,
  type FolderThreadAccess,
} from "@octant/contracts";
import {
  fullMemberPeerGrant,
  peerAgentsMayDo,
  peerGrantThreadActionLevel,
  type PeerAgentsMayDo,
  peerThreadActionAllowed,
  type EffectiveReadThreadsScope,
  type PeerThreadActionDecision,
  type PeerThreadActionTarget,
} from "@octant/domain";
import { Schema } from "effect";
import { HubLinkVerifier } from "./hubLink";
import type { PrivateComputerRoutes } from "./privateRouteOrder";
import type { HubService } from "./hubService";
import type { MemberTarget, SpokeLinkService } from "./spokeLinkService";

const decodeMemberId = Schema.decodeUnknownSync(HubMemberId);

export interface MemberSignedRequest {
  readonly header: string | null;
  readonly publicKey: string | null;
  readonly method: string;
  readonly path: string;
  readonly body: string;
}

export type AuthenticatedMemberSender =
  | {
      readonly status: "member";
      readonly selfMemberId: HubMemberId;
      readonly member: RosterMember;
      readonly actingPrincipal: AuditActingPrincipal;
      readonly readThreads: EffectiveReadThreadsScope | undefined;
      /** False when the direct grant changed during an asynchronous read. */
      readonly current?: () => boolean;
      /** Called only for a successful operation, never discovery or authentication alone. */
      readonly used?: () => void;
      /** What this member's agents may do here, as this computer tells them. */
      readonly mayDo: PeerAgentsMayDo;
      /** Whether this member's agent may take a thread action here, and at most at what level. */
      readonly threadActions: (input: {
        readonly projectId: ProjectId;
        readonly callerLevel: FolderThreadAccess;
        readonly target?: PeerThreadActionTarget;
      }) => PeerThreadActionDecision;
    }
  | { readonly status: "refused" };

export interface HubMemberSenders {
  /** Absence from an unavailable roster is not evidence of revocation. */
  readonly hasRoster?: () => boolean;
  /** A historical reference can predate the first direct decision on this host. */
  readonly awaitingLink?: (memberId: string) => boolean;
  readonly canCheckpoint?: (memberId: string, direction: "send" | "receive") => boolean;
  readonly canMoveThreads?: (memberId: string, direction: "send" | "receive") => boolean;
  readonly authenticate: (request: MemberSignedRequest) => AuthenticatedMemberSender;
  readonly target: (memberId: string) => MemberTarget & {
    readonly routes?: PrivateComputerRoutes;
    readonly current?: () => boolean;
    readonly used?: () => void;
  };
  /** Other full members (spoke, standby-hub, hub; never guest or self) in the current roster. */
  readonly listFullMembers: () => ReadonlyArray<{
    readonly memberId: HubMemberId;
    readonly name: string;
  }>;
  /**
   * The highest level a member's agents may still run threads at in a Project
   * here, or undefined where they may no longer act there.
   */
  readonly threadActionsLevel: (
    memberId: string,
    projectId: ProjectId,
  ) => FolderThreadAccess | undefined;
  /**
   * The highest level a member's agents may run a thread at in a Project
   * here: the hub, which keeps no grants, holds every member at Ask first.
   */
  readonly threadLevelIn: (memberId: string, projectId: string) => FolderThreadAccess | undefined;
}

function threadActionsUnder(
  member: RosterMember,
  grant: PeerGrant | undefined,
): Extract<AuthenticatedMemberSender, { readonly status: "member" }>["threadActions"] {
  return (input) =>
    grant === undefined
      ? { status: "refused" }
      : peerThreadActionAllowed({ peer: { member, grant }, ...input });
}

export function createHubMemberSenders(options: {
  readonly spoke: Pick<
    SpokeLinkService,
    "authenticateMember" | "memberTarget" | "status" | "peerThreadActionLevel" | "peerThreadLevel"
  >;
  readonly hub: Pick<
    HubService,
    "status" | "memberKey" | "hubMemberId" | "ownReadThreads" | "acceptsThreadActions"
  >;
  readonly now: () => number;
}): HubMemberSenders {
  const verifier = new HubLinkVerifier({ now: options.now });
  const hubRoleOn = () => options.hub.status().enabled;
  const hubRoster = () => {
    const status = options.hub.status();
    return status.enabled ? status.roster?.roster : undefined;
  };

  return {
    hasRoster: () =>
      hubRoleOn() ? hubRoster() !== undefined : options.spoke.status().membership === "member",
    authenticate: (request) => {
      if (!hubRoleOn()) {
        const verified = options.spoke.authenticateMember(request);
        if (verified.status === "refused") return { status: "refused" };
        return {
          status: "member",
          selfMemberId: verified.selfMemberId,
          member: verified.member,
          actingPrincipal: verified.principal,
          readThreads: verified.readThreads,
          mayDo:
            verified.grant === undefined
              ? {}
              : peerAgentsMayDo({ member: verified.member, grant: verified.grant }),
          threadActions: threadActionsUnder(verified.member, verified.grant),
        };
      }
      const roster = hubRoster();
      if (roster === undefined) return { status: "refused" };
      const selfId = options.hub.hubMemberId();
      const verified = verifier.verify({
        header: request.header,
        method: request.method,
        path: request.path,
        body: request.body,
        recipientMemberId: selfId,
        publicKeyFor: (sender) => options.hub.memberKey(sender, request.publicKey ?? undefined),
      });
      if (verified.status === "refused") return { status: "refused" };
      const member = roster.members.find(
        (entry) => String(entry.memberId) === verified.senderMemberId,
      );
      if (
        member === undefined ||
        String(member.memberId) === selfId ||
        (member.role !== "spoke" && member.role !== "standby-hub")
      ) {
        return { status: "refused" };
      }
      return {
        status: "member",
        selfMemberId: decodeMemberId(selfId),
        member,
        actingPrincipal: { kind: "peer", memberId: member.memberId },
        readThreads: options.hub.ownReadThreads(),
        // The hub keeps no peer grants: its own switch stands for a
        // full-member grant to every member, at Ask first and fenced, with
        // no helpers through it.
        mayDo: options.hub.acceptsThreadActions()
          ? peerAgentsMayDo({ member, grant: fullMemberPeerGrant(member) })
          : {},
        threadActions: threadActionsUnder(
          member,
          options.hub.acceptsThreadActions() ? fullMemberPeerGrant(member) : undefined,
        ),
      };
    },
    target: (memberId) => {
      if (!hubRoleOn()) return options.spoke.memberTarget(memberId);
      const roster = hubRoster();
      const member = roster?.members.find((entry) => String(entry.memberId) === memberId);
      if (member === undefined) return { status: "refused", kind: "not-in-roster" };
      return {
        status: "member",
        self: decodeMemberId(options.hub.hubMemberId()),
        member,
      };
    },
    threadActionsLevel: (memberId, projectId) => {
      if (hubRoleOn()) {
        const member = hubRoster()?.members.find((entry) => String(entry.memberId) === memberId);
        return member !== undefined &&
          (member.role === "spoke" || member.role === "standby-hub") &&
          options.hub.acceptsThreadActions()
          ? peerGrantThreadActionLevel({ member, grant: fullMemberPeerGrant(member) }, projectId)
          : undefined;
      }
      return options.spoke.peerThreadActionLevel(memberId, projectId);
    },
    threadLevelIn: (memberId, projectId) =>
      hubRoleOn() ? "ask-first" : options.spoke.peerThreadLevel(memberId, projectId),
    listFullMembers: () => {
      if (hubRoleOn()) {
        const roster = hubRoster();
        const selfId = options.hub.hubMemberId();
        if (roster === undefined) return [];
        return roster.members
          .filter((member) => member.role !== "guest" && String(member.memberId) !== selfId)
          .map((member) => ({ memberId: member.memberId, name: member.name }));
      }
      const spoke = options.spoke.status();
      if (spoke.membership !== "member") return [];
      const self = options.spoke.memberTarget(String(spoke.hub.memberId));
      const selfId = self.status === "member" ? String(self.self) : undefined;
      return spoke.roster.roster.members
        .filter((member) => member.role !== "guest" && String(member.memberId) !== selfId)
        .map((member) => ({ memberId: member.memberId, name: member.name }));
    },
  };
}
