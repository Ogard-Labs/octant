// Who may ask for something on another linked computer's behalf, and what that
// computer's agents may do here: the shape direct links answer in, and every
// route between two computers reads.

import type {
  HubMemberId,
  AuditActingPrincipal,
  ProjectId,
  RosterMember,
  FolderThreadAccess,
} from "@octant/contracts";
import type {
  PeerAgentsMayDo,
  EffectiveReadThreadsScope,
  PeerThreadActionDecision,
  PeerThreadActionTarget,
} from "@octant/domain";
import type { PrivateComputerRoutes } from "./privateRouteOrder";

export type MemberTarget =
  | { readonly status: "member"; readonly self: HubMemberId; readonly member: RosterMember }
  | { readonly status: "refused"; readonly kind: "not-in-roster" };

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
  /** The computers linked to this one. */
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
  /** The highest level a member's agents may run a thread at in a Project here. */
  readonly threadLevelIn: (memberId: string, projectId: string) => FolderThreadAccess | undefined;
}
