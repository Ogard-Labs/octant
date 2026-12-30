import type {
  AgentProfileId,
  HubMemberId,
  PeerGrant,
  PeerProjectScope,
  PeerReadThreadsDepth,
  ProjectId,
  RosterMember,
  FolderThreadAccess,
} from "@octant/contracts";
import { clampFolderThreadAccess, folderThreadAccessWithin } from "./guardrailPolicy";

type BrandedId = HubMemberId | ProjectId | AgentProfileId;

const sameId = (a: BrandedId, b: BrandedId): boolean => String(a) === String(b);

const includesId = (ids: ReadonlyArray<BrandedId>, id: BrandedId): boolean =>
  ids.some((candidate) => sameId(candidate, id));

/** Another computer and what the person here lets it do. */
export type AuthorizedPeer = {
  readonly member: RosterMember;
  readonly grant: PeerGrant;
};

const scopeCovers = (scope: PeerProjectScope, projectId: ProjectId): boolean =>
  scope === "all" || includesId(scope, projectId);

/**
 * The Projects where a member's agents may start and steer threads here, or
 * undefined when off.
 */
export function peerGrantThreadActionProjects(peer: AuthorizedPeer): PeerProjectScope | undefined {
  if (peer.member.role === "guest") return undefined;
  const stored = peer.grant.threadActions;
  if (stored !== undefined) {
    if (stored.identityKeyFingerprint !== peer.member.identityKeyFingerprint) return undefined;
    return stored.projects === "all" || stored.projects.length > 0 ? stored.projects : undefined;
  }
  return undefined;
}

/**
 * The highest level a member's agents may run threads at in a Project here,
 * or undefined where Start and steer threads does not name it. Read on every
 * action, so a lowered grant holds the threads they started to it.
 */
export function peerGrantThreadActionLevel(
  peer: AuthorizedPeer,
  projectId: ProjectId,
): FolderThreadAccess | undefined {
  const scope = peerGrantThreadActionProjects(peer);
  if (scope === undefined || !scopeCovers(scope, projectId)) return undefined;
  return peerGrantThreadLevel(peer.grant, projectId);
}

/**
 * The highest level a thread a member's agent starts or acts on may run at in
 * a Project, under this grant alone: Full access where the person chose it
 * for that Project or for all of them, else the grant's level. Ask first when
 * the grant names none.
 */
export function peerGrantThreadLevel(grant: PeerGrant, projectId: ProjectId): FolderThreadAccess {
  // A grant with no delegation item, as a direct link's is, keeps its level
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
export function peerGrantLevel(grant: PeerGrant): FolderThreadAccess | undefined {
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
    readonly level: FolderThreadAccess;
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
  readonly level: FolderThreadAccess;
  /** Whether this member's agent started it here. */
  readonly startedByMember: boolean;
}

export type PeerThreadActionDecision =
  | {
      readonly status: "allowed";
      /** The lower of the caller's level and the grant's: nothing runs above it. */
      readonly ceiling: FolderThreadAccess;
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
  readonly callerLevel: FolderThreadAccess;
  readonly target?: PeerThreadActionTarget | undefined;
}): PeerThreadActionDecision {
  const scope = peerGrantThreadActionProjects(input.peer);
  if (scope === undefined || !scopeCovers(scope, input.projectId)) return { status: "refused" };
  const grantLevel = peerGrantThreadLevel(input.peer.grant, input.projectId);
  const ceiling = clampFolderThreadAccess(grantLevel, input.callerLevel);
  const fenced = grantLevel !== "full-access";
  const target = input.target;
  if (target !== undefined) {
    if (fenced && !target.startedByMember) return { status: "refused" };
    if (!folderThreadAccessWithin(target.level, ceiling)) return { status: "refused" };
  }
  return { status: "allowed", ceiling, fenced };
}

/** The thread-reading scope a peer grant allows for one member, or undefined when off or key-swapped. */
export interface EffectiveReadThreadsScope {
  readonly projects: "all" | ReadonlyArray<ProjectId>;
  readonly depth: PeerReadThreadsDepth;
}

/**
 * The effective thread-reading scope a peer grant yields for a member right
 * now. An absent `readThreads` is off, and a key fingerprint mismatch (swapped
 * key) drops the grant.
 */
export function peerGrantReadThreadsScope(
  peer: AuthorizedPeer,
): EffectiveReadThreadsScope | undefined {
  if (peer.member.role === "guest") return undefined;
  const readThreads = peer.grant.readThreads;
  if (readThreads === undefined) return undefined;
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
