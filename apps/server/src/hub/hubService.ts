// The hub role of a host: it keeps the roster, signs it with its own key, makes
// join codes, admits a member that paired with it, and removes one. Turning
// the role on or off, making a code, and removing a member are the loopback
// administration channel's alone (see hubAdministrationRoutes); a member's
// join and leave arrive signed with its identity key (see hubLinkRoutes).

import { randomUUID } from "node:crypto";
import {
  EventActorDeviceId,
  HubMemberId,
  NO_LISTENER_PIN,
  NewMemberAlertId,
  ProviderDriverKind,
  ProviderUsageLimitsSnapshot,
  UtcTimestamp,
  decodeProviderUsageLimitsSnapshot,
  encodeSignedHubRoster,
  type AuditActingPrincipal,
  type HubHeartbeatResponse,
  type HubJoinRequest,
  type HubJoinResponse,
  type HubGuestAdmissionRequest,
  type HubMembershipChangedPayload,
  type HubThreadActionsGrantChangedPayload,
  type HubReadThreadsScope,
  type HubStandInHandback,
  type NewMemberAlert,
  type OwnerCandidate,
  type OwnerListEntry,
  type OwnerWindowAcceptance,
  type PeerReadThreadsDepth,
  type ProjectId,
  type RosterMember,
  type SignedHubRoster,
} from "@octant/contracts";
import type { StableHostId } from "@octant/contracts/remote-access";
import {
  buildPairingCode,
  hubRosterSigningPayload,
  decideStandInHandback,
  mergeStandInMembership,
  newDevicePrivateAddress,
  orderStandbys,
  ownerDeviceActsAsPerson,
} from "@octant/domain";
import { Schema } from "effect";
import type { PrivateListenerHostStatus } from "../remote/privateListenerLifecycleController";
import type { HostSigningPort } from "../remote/remoteProtocolService";
import { listenerPinFromDigest, publicKeyFingerprint } from "./hubCrypto";
import type { DirectComputerLinks } from "./directComputerLinks";
import {
  HUB_PEER_KEY_HEADER,
  HubLinkVerifier,
  sendHubLinkRequest,
  type HubLinkVerification,
} from "./hubLink";
import { readHubWindowNote, sameOwnerWindow } from "./hubWindowNote";
import { memberOrigin } from "./memberOrigin";
import type { HostOwnerRecord, HubMemberRecord, HubSideState, HubStatePort } from "./hubStateStore";
import {
  addOwnerRecords,
  isUnlockPublicKey,
  ownerEntries,
  ownerListView,
  readRosterOwners,
  withOwnerUnlockRequirement,
  withoutOwner,
  type OwnerCandidateView,
  type OwnerChange,
} from "./ownerRecords";
import type { HubTransport } from "./pinnedHubTransport";
import { originIsPrivate, readPrivateListener } from "./privateListenerReading";
import type { RosterSigningKeyStore } from "./rosterSigningKey";
import type { SpokeDeviceLifecycle } from "./spokeLinkService";

const decodeMemberId = Schema.decodeUnknownSync(HubMemberId);
const decodeDeviceId = Schema.decodeUnknownSync(EventActorDeviceId);
const decodeDriverKind = Schema.decodeUnknownSync(ProviderDriverKind);
const encodeProviderUsageLimitsSnapshot = Schema.encodeSync(ProviderUsageLimitsSnapshot);
const decodeAlertId = Schema.decodeUnknownSync(NewMemberAlertId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const DEFAULT_FAILOVER_AFTER_SECONDS = 300;
/** As many new-member alerts as a spoke keeps; the oldest go first. */
const MAX_HUB_ALERTS = 64;

export interface HubHostIdentity {
  readonly hostId: StableHostId;
  readonly displayName: string;
  readonly signing: HostSigningPort;
}

/** What the hub needs of its own pairing: a ticket for a code, and the device an approved one made. */
export interface HubPairingPort {
  readonly createTicket: (sourceClass: "lan-private" | "tailscale") => {
    readonly ticketId: string;
    readonly ticketProof: string;
    readonly expiresAt: number;
  };
  readonly approvedDeviceFor: (ticket: {
    readonly ticketId: string;
    readonly ticketProof: string;
  }) => string | undefined;
  readonly revokeDevice: (deviceId: string) => void;
  /** The key fingerprint of a device this hub paired, so a guest's identity key can be tied to it. */
  readonly deviceKeyFingerprint: (deviceId: string) => string | undefined;
  /** False for a device that is revoked, expired, or not held here. */
  readonly deviceActive: (deviceId: string) => boolean;
  /**
   * Makes a paired device for a member's desktop window the roster lists, as a
   * spoke does for a guest. No person approves it here, so the hub's own Act
   * list bounds what it does.
   */
  readonly admitIntroducedDevice: (input: {
    readonly devicePublicKey: string;
    readonly deviceLabel: string;
    readonly origin: string;
    readonly sourceClass: "lan-private" | "tailscale";
  }) => { readonly deviceId: string };
  readonly deviceLifecycle: (deviceId: string, now: number) => SpokeDeviceLifecycle;
  /** The listener origin a device was registered at; it signs in only there. */
  readonly deviceOrigin: (deviceId: string) => string | undefined;
  /** Ends these devices' open sessions because they stopped acting as the person here; each stays registered. */
  readonly endOwnerSessions: (deviceIds: ReadonlyArray<string>) => void;
}

export interface HubServiceOptions {
  readonly usageLinks?: () => Pick<DirectComputerLinks, "usageTargets" | "has">;
  readonly state: HubStatePort;
  readonly rosterKey: RosterSigningKeyStore;
  readonly identity: () => HubHostIdentity;
  readonly listener: () => PrivateListenerHostStatus;
  readonly pairing: () => HubPairingPort | undefined;
  readonly transport: HubTransport;
  readonly record: (
    change: HubMembershipChangedPayload | HubThreadActionsGrantChangedPayload,
  ) => void;
  /**
   * A member's window was given its first device here. No person approved it
   * on the hub, so every device connected to the hub is told, by the roster's
   * name for it and the private address it was admitted over, with Remove
   * (maintainer decision, 2026-11-21).
   */
  readonly onWindowAdmitted?: (device: {
    readonly deviceId: string;
    readonly name: string;
    readonly deviceKeyFingerprint: string;
    readonly privateAddress?: string;
  }) => void;
  /**
   * A paired ticket's device just joined as a spoke member on the hub roster.
   * Any preliminary direct-pairing alert for that device is replaced by the
   * hub's own member alert so the hub window sees one alert, not two.
   */
  readonly onMemberJoinedDevice?: (deviceId: string) => void;
  readonly now: () => number;
}

const hubMemberId = (identity: HubHostIdentity) => decodeMemberId(String(identity.hostId));

function withoutWindowDevice(record: HubMemberRecord): HubMemberRecord {
  const { windowDeviceId: _revoked, ownerWindow: _signedFor, ...rest } = record;
  return rest;
}

/** The record with what the window's latest admission proved: a note this hub accepted, or none. */
function withOwnerWindow(
  record: HubMemberRecord,
  ownerWindow: OwnerWindowAcceptance | undefined,
): HubMemberRecord {
  const { ownerWindow: _previous, ...rest } = record;
  return ownerWindow === undefined ? rest : { ...rest, ownerWindow };
}

/** The port a member's listener origin names, which the hub states in the roster instead of trusting a claim. */
export function listenerPortOf(origin: string | undefined): { readonly listenerPort?: number } {
  if (origin === undefined) return {};
  const port = new URL(origin).port;
  return port === "" ? {} : { listenerPort: Number(port) };
}

export type HubRoleRefusal =
  | "listener-not-running"
  | "listener-not-private"
  | "listener-has-no-pin"
  | "hub-role-off";

export type HubRoleOutcome =
  | { readonly status: "enabled"; readonly roster: SignedHubRoster }
  | { readonly status: "disabled" }
  | { readonly status: "refused"; readonly kind: HubRoleRefusal };

export type JoinCodeOutcome =
  | {
      readonly status: "minted";
      readonly code: string;
      readonly expiresAt: number;
      readonly owner: boolean;
    }
  | { readonly status: "refused"; readonly kind: HubRoleRefusal | "pairing-unavailable" };

export type JoinOutcome =
  | { readonly status: "joined"; readonly response: HubJoinResponse }
  | {
      readonly status: "refused";
      readonly kind:
        | "hub-role-off"
        | "identity-mismatch"
        | "member-origin-not-private"
        | "not-a-join-code"
        | "not-approved"
        | "already-member"
        | "unlock-key-invalid"
        | "listener-not-running"
        | "listener-not-private"
        | "listener-has-no-pin";
    };

export type RemoveOutcome =
  | { readonly status: "removed"; readonly sequence: number }
  | {
      readonly status: "refused";
      readonly kind: "hub-role-off" | "not-a-member" | "cannot-remove-the-hub";
    };

export type StandbyOrderOutcome =
  | { readonly status: "ordered"; readonly roster: SignedHubRoster }
  | {
      readonly status: "refused";
      readonly kind:
        | "hub-role-off"
        | "duplicate-member"
        | "unknown-member"
        | "not-a-spoke"
        | "member-unreachable"
        | "standby-not-granted";
      readonly memberId?: string;
    };

export type HandbackOutcome =
  | { readonly status: "merged"; readonly roster: SignedHubRoster }
  | {
      readonly status: "refused";
      readonly kind: "hub-role-off" | "not-a-named-standby" | "invalid-member" | "handback-invalid";
    };

export type PromoteOutcome =
  | { readonly status: "promoted"; readonly roster: SignedHubRoster }
  | {
      readonly status: "refused";
      readonly kind:
        | "already-hub"
        | "not-a-spoke"
        | "not-a-named-standby"
        | "listener-not-running"
        | "listener-not-private"
        | "listener-has-no-pin";
    };

export type WindowGuestOutcome =
  | { readonly status: "introduced"; readonly sequence: number }
  | { readonly status: "unchanged" }
  | {
      readonly status: "refused";
      readonly kind:
        | "hub-role-off"
        | "not-a-member"
        | "already-member"
        | "key-invalid"
        | "removed-from-hub";
    };

export type HubWindowAdmission =
  | { readonly status: "admitted"; readonly hubMemberId: HubMemberId; readonly deviceId: string }
  | {
      readonly status: "refused";
      readonly kind:
        | Extract<HubLinkVerification, { readonly status: "refused" }>["kind"]
        | "hub-role-off"
        | "not-in-roster"
        | "not-a-member-window"
        | "key-mismatch"
        | "listener-not-running"
        | "listener-not-private"
        | "listener-has-no-pin"
        | "devices-unavailable"
        | "device-revoked";
    };

export type HubAlertOutcome =
  | { readonly status: "dismissed"; readonly alertId: string }
  | { readonly status: "removed"; readonly alertId: string }
  | { readonly status: "refused"; readonly kind: "hub-role-off" | "no-such-alert" };

export type HubActProjectsOutcome =
  | { readonly status: "changed"; readonly actProjects: ReadonlyArray<ProjectId> }
  | { readonly status: "refused"; readonly kind: "hub-role-off" };

export type HubReadThreadsOutcome =
  | { readonly status: "changed"; readonly readThreads: HubReadThreadsScope | null }
  | { readonly status: "refused"; readonly kind: "hub-role-off" };

export interface HubMemberUsageProvider {
  readonly id: string;
  readonly displayName: string;
  readonly driverKind: ProviderDriverKind;
}

export interface HubMemberUsageReading {
  readonly through?: "direct";
  readonly memberId: HubMemberId;
  readonly name: string;
  readonly freshness: "ready" | "stale" | "refused" | "unavailable";
  readonly limits?: ReturnType<typeof encodeProviderUsageLimitsSnapshot>;
  readonly providers?: ReadonlyArray<HubMemberUsageProvider>;
}

export type HubMembersUsageOutcome =
  | { readonly status: "read"; readonly members: ReadonlyArray<HubMemberUsageReading> }
  | { readonly status: "refused"; readonly kind: "hub-role-off" };

const publicKeyPem = (publicKey: string): string => {
  const body = Buffer.from(publicKey, "base64url").toString("base64");
  return `-----BEGIN PUBLIC KEY-----\n${body.match(/.{1,64}/g)?.join("\n") ?? body}\n-----END PUBLIC KEY-----`;
};

/** The most removals the hub remembers for merging a standby's changes back. */
const MAX_REMEMBERED_REMOVALS = 256;

interface UsageCacheEntry {
  readonly identityKeyFingerprint: string;
  readonly directVersion: number | undefined;
  reading?: {
    readonly limits: ReturnType<typeof encodeProviderUsageLimitsSnapshot>;
    readonly providers: ReadonlyArray<HubMemberUsageProvider>;
  };
}

export class HubService {
  readonly #options: HubServiceOptions;
  readonly #verifier: HubLinkVerifier;
  readonly #usageCache = new Map<string, UsageCacheEntry>();
  #ownerListRevision = 0;

  constructor(options: HubServiceOptions) {
    this.#options = options;
    this.#verifier = new HubLinkVerifier({ now: options.now });
  }

  /** Whether the hub role is on, the roster it holds, and any unsettled new-member alerts. */
  status(): {
    readonly enabled: boolean;
    readonly roster?: SignedHubRoster;
    readonly alerts: ReadonlyArray<NewMemberAlert>;
  } {
    const hub = this.#options.state.load().hub;
    return {
      enabled: hub?.enabled === true,
      ...(hub?.roster === undefined ? {} : { roster: hub.roster }),
      alerts: hub?.enabled === true ? (hub.alerts ?? []) : [],
    };
  }

  /**
   * The key the hub trusts for a member's requests: the one the member joined
   * with. A member this hub holds no key for, such as one a promoted standby
   * carried over, may present its key; it is trusted only if its fingerprint is
   * the one the hub's own signed roster lists for that member.
   */
  memberKey(memberId: string, presentedKey?: string): string | undefined {
    const hub = this.#options.state.load().hub;
    if (hub?.enabled !== true) return undefined;
    const recorded = hub.members.find((member) => String(member.memberId) === memberId);
    if (recorded !== undefined) return recorded.identityPublicKey;
    const listed = hub.roster?.roster.members.find(
      (member) => String(member.memberId) === memberId,
    );
    return listed !== undefined &&
      listed.role !== "hub" &&
      presentedKey !== undefined &&
      publicKeyFingerprint(presentedKey) === listed.identityKeyFingerprint
      ? presentedKey
      : undefined;
  }

  /**
   * The key for a request only a spoke or a standby may make, such as handing
   * the hub public webhook endpoints or visitor links. A guest is a device, not
   * a host that owns threads or routines, so it has none here.
   */
  hostMemberKey(memberId: string, presentedKey?: string): string | undefined {
    const listed = this.#options.state
      .load()
      .hub?.roster?.roster.members.find((member) => String(member.memberId) === memberId);
    if (listed?.role !== "spoke" && listed?.role !== "standby-hub") return undefined;
    return this.memberKey(memberId, presentedKey);
  }

  /**
   * What the hub answers a member that asks whether it is there: its latest
   * roster, and the identity facts a spoke pins when it accepts a promoted hub.
   */
  heartbeat(): HubHeartbeatResponse | undefined {
    const hub = this.#options.state.load().hub;
    if (hub?.enabled !== true || hub.roster === undefined) return undefined;
    const reading = readPrivateListener(this.#options.listener());
    const identity = this.#options.identity();
    return {
      standingIn: false,
      roster: hub.roster,
      wakeGeneration: hub.wake?.generation ?? 0,
      ...(reading.status === "refused"
        ? {}
        : {
            hub: {
              memberId: hubMemberId(identity),
              name: identity.displayName,
              identityPublicKey: identity.signing.hostPublicKey,
              identityKeyFingerprint: identity.signing.hostKeyFingerprint,
              rosterSigningPublicKey: this.#options.rosterKey.signer().publicKey,
              listenerPin: reading.pinDigest,
            },
          }),
    };
  }

  /**
   * The key a guest's request to the hub is checked against: the device key it
   * joined with. A spoke, a standby, or an unknown id has none here, so a
   * member that is not a guest cannot use the guest routes.
   */
  guestKey(memberId: string): string | undefined {
    const hub = this.#options.state.load().hub;
    if (hub?.enabled !== true) return undefined;
    const listed = hub.roster?.roster.members.find(
      (member) => String(member.memberId) === memberId,
    );
    return listed?.role === "guest" ? this.memberKey(memberId) : undefined;
  }

  /** The current signed roster, for a guest that has proved it holds its key. */
  rosterForGuest(): SignedHubRoster | undefined {
    const hub = this.#options.state.load().hub;
    return hub?.enabled === true ? hub.roster : undefined;
  }

  hubMemberId(): string {
    return String(hubMemberId(this.#options.identity()));
  }

  /**
   * Whether agents on the hub's members may start and steer threads here. On
   * unless a window on the hub turned it off.
   */
  acceptsThreadActions(): boolean {
    const hub = this.#options.state.load().hub;
    return hub?.enabled === true && hub.acceptThreadActions !== false;
  }

  /** Only a window on the hub turns other computers' thread actions on or off. */
  setAcceptThreadActions(
    enabled: boolean,
    principal: AuditActingPrincipal,
  ):
    | { readonly status: "changed"; readonly enabled: boolean }
    | { readonly status: "refused"; readonly kind: "hub-role-off" } {
    const state = this.#options.state.load();
    const hub = state.hub;
    if (hub?.enabled !== true) return { status: "refused", kind: "hub-role-off" };
    const { acceptThreadActions: _previous, ...rest } = hub;
    this.#options.state.save({
      ...state,
      hub: enabled ? rest : { ...rest, acceptThreadActions: false },
    });
    this.#options.record({ change: "accept-thread-actions-changed", actingPrincipal: principal });
    return { status: "changed", enabled };
  }

  /**
   * The hub's own Act list while the hub role is on: the Projects here a
   * member's desktop window may start threads in, answer, and stop. Undefined
   * while this host is not the hub, so a member's grant speaks instead.
   */
  ownActProjects(): ReadonlyArray<ProjectId> | undefined {
    const hub = this.#options.state.load().hub;
    return hub?.enabled === true ? (hub.actProjects ?? []) : undefined;
  }

  /**
   * Only a window on the hub names the Projects a member's window may act in
   * here. The list is read at each request, so a Project taken off refuses
   * the next one; the journal keeps the change and its principal, never the
   * Projects, as a member's Act change does.
   */
  setActProjects(
    actProjects: ReadonlyArray<ProjectId>,
    principal: AuditActingPrincipal,
  ): HubActProjectsOutcome {
    const state = this.#options.state.load();
    const hub = state.hub;
    if (hub?.enabled !== true) return { status: "refused", kind: "hub-role-off" };
    const { actProjects: _previous, ...rest } = hub;
    this.#options.state.save({
      ...state,
      hub: actProjects.length === 0 ? rest : { ...rest, actProjects: [...actProjects] },
    });
    this.#options.record({ change: "hub-act-changed", actingPrincipal: principal });
    return { status: "changed", actProjects };
  }

  /**
   * The hub's own thread-reading list while the hub role is on: the Projects
   * here full members may read, and at what depth. Undefined when off or when
   * this host is not the hub.
   */
  ownReadThreads(): HubReadThreadsScope | undefined {
    const hub = this.#options.state.load().hub;
    if (hub?.enabled !== true) return undefined;
    // Reads need no opt-in: unset is every Project with text, and an empty
    // list is the person's own off.
    const stored = hub.readThreads ?? { projects: "all", depth: "status-and-text" };
    return stored.projects !== "all" && stored.projects.length === 0 ? undefined : stored;
  }

  /** Only a window or local control on the hub changes its own thread-reading list. */
  setReadThreads(
    input: {
      readonly projects: "all" | ReadonlyArray<ProjectId>;
      readonly depth: PeerReadThreadsDepth;
    },
    principal: AuditActingPrincipal,
  ): HubReadThreadsOutcome {
    const state = this.#options.state.load();
    const hub = state.hub;
    if (hub?.enabled !== true) return { status: "refused", kind: "hub-role-off" };
    const nextScope: HubReadThreadsScope | undefined =
      input.projects !== "all" && input.projects.length === 0
        ? undefined
        : {
            projects: input.projects === "all" ? "all" : [...input.projects],
            depth: input.depth,
          };
    this.#options.state.save({
      ...state,
      hub: {
        ...hub,
        readThreads: nextScope ?? { projects: [], depth: input.depth },
      },
    });
    this.#options.record({ change: "hub-read-threads-changed", actingPrincipal: principal });
    return { status: "changed", readThreads: nextScope ?? null };
  }

  enable(principal: AuditActingPrincipal): HubRoleOutcome {
    const reading = readPrivateListener(this.#options.listener());
    if (reading.status === "refused") return { status: "refused", kind: reading.kind };
    const current = this.#options.state.load();
    const hub = current.hub;
    if (hub?.enabled === true) {
      return hub.roster === undefined
        ? { status: "refused", kind: "hub-role-off" }
        : { status: "enabled", roster: hub.roster };
    }
    const identity = this.#options.identity();
    const self = this.#hubMember(identity, reading);
    // A hub turned back on keeps the members it had and re-signs with the hub
    // entry as it stands now, because its listener may have moved.
    const previous = hub?.roster?.roster;
    const roster = this.#sign({
      sequence: (previous?.sequence ?? 0) + 1,
      members: [self, ...(previous?.members.filter((member) => member.role !== "hub") ?? [])],
      standbyOrder: previous?.standbyOrder ?? [],
      failoverAfterSeconds: previous?.failoverAfterSeconds ?? DEFAULT_FAILOVER_AFTER_SECONDS,
    });
    this.#options.state.save({
      ...current,
      hub: {
        enabled: true,
        roster,
        members: hub?.members ?? [],
        joinTickets: [],
        // The switch and held times start over, but the copy number must not: a standby
        // that held a higher number would refuse every copy as stale until it caught up.
        // The generation moves too, so a spoke that reported under the old one sees the
        // hub dropped its times and sends them again; it never goes backwards.
        ...(hub?.wake === undefined
          ? {}
          : {
              wake: {
                enabled: false,
                spokes: [],
                generation: Math.max((hub.wake.generation ?? 0) + 1, this.#options.now()),
                ...(hub.wake.copyRevision === undefined
                  ? {}
                  : { copyRevision: hub.wake.copyRevision }),
              },
            }),
        ...(hub?.owners === undefined ? {} : { owners: hub.owners }),
        ...(hub?.actProjects === undefined ? {} : { actProjects: hub.actProjects }),
        ...(hub?.readThreads === undefined ? {} : { readThreads: hub.readThreads }),
        ...(hub?.acceptThreadActions === undefined
          ? {}
          : { acceptThreadActions: hub.acceptThreadActions }),
      },
    });
    this.#options.record({
      change: "hub-role-enabled",
      actingPrincipal: principal,
      sequence: roster.roster.sequence,
    });
    return { status: "enabled", roster };
  }

  disable(principal: AuditActingPrincipal): HubRoleOutcome {
    const current = this.#options.state.load();
    if (current.hub?.enabled !== true) return { status: "refused", kind: "hub-role-off" };
    // Members and the roster stay, so turning the role back on resumes them;
    // outstanding join codes do not. A member window's device here goes: with
    // the role off no Act list bounds it, and the window asks again once the
    // role is back on. A device the person already revoked keeps its link, so
    // admission still finds it revoked after the role comes back: forgetting
    // it let the window's next ask mint a fresh device, undoing the revoke.
    const pairing = this.#options.pairing();
    const now = this.#options.now();
    const revokedByPerson = (deviceId: string | undefined) =>
      deviceId !== undefined &&
      pairing !== undefined &&
      pairing.deviceLifecycle(deviceId, now) === "revoked";
    this.#options.state.save({
      ...current,
      hub: {
        ...current.hub,
        enabled: false,
        joinTickets: [],
        members: current.hub.members.map((member) =>
          revokedByPerson(member.windowDeviceId) ? member : withoutWindowDevice(member),
        ),
      },
    });
    for (const [id, cached] of this.#usageCache) {
      if (cached.directVersion === undefined) this.#usageCache.delete(id);
    }
    this.#revokeMemberDevices(current.hub.members.map((member) => member.windowDeviceId));
    this.#options.record({ change: "hub-role-disabled", actingPrincipal: principal });
    return { status: "disabled" };
  }

  /**
   * A join code for the person to type or scan on the device that is joining.
   * The loopback channel's call is the window's own act and is not journaled
   * here; an owner device's call passes its principal and is.
   */
  mintJoinCode(
    input: { readonly owner: boolean },
    principal?: AuditActingPrincipal,
  ): JoinCodeOutcome {
    const current = this.#options.state.load();
    const hub = current.hub;
    if (hub?.enabled !== true) return { status: "refused", kind: "hub-role-off" };
    const reading = readPrivateListener(this.#options.listener());
    if (reading.status === "refused") return { status: "refused", kind: reading.kind };
    const pairing = this.#options.pairing();
    if (pairing === undefined) return { status: "refused", kind: "pairing-unavailable" };
    const ticket = pairing.createTicket(reading.sourceClass);
    const pin = this.#options.listener().tlsPin;
    if (pin === null) return { status: "refused", kind: "listener-has-no-pin" };
    const built = buildPairingCode({
      origin: reading.origin,
      ticketId: ticket.ticketId,
      ticketProof: ticket.ticketProof,
      pin,
    });
    if (built.status === "refused") return { status: "refused", kind: "listener-not-private" };
    this.#options.state.save({
      ...current,
      hub: {
        ...hub,
        joinTickets: [...hub.joinTickets, { ticketId: ticket.ticketId, owner: input.owner }],
      },
    });
    if (principal !== undefined) {
      this.#options.record({ change: "join-code-minted", actingPrincipal: principal });
    }
    return {
      status: "minted",
      code: built.code,
      expiresAt: ticket.expiresAt,
      owner: input.owner,
    };
  }

  /** What the owner routes check a request against: the roster this hub signed and its own owner list. */
  ownerContext():
    | {
        readonly roster: SignedHubRoster["roster"];
        readonly owners: ReadonlyArray<HostOwnerRecord>;
        /** Members whose paired device on this hub is revoked or unknown: they hold no owner powers here. */
        readonly inactiveDeviceMemberIds: ReadonlyArray<string>;
        /** Rises with every owner added or removed since this process started, so an open unlock session ends even when the list ends up as it was. */
        readonly ownerListRevision: number;
        /** Owner computers whose desktop window acts here as the person now. */
        readonly windowsActingAsPerson: ReadonlyArray<string>;
      }
    | undefined {
    const hub = this.#options.state.load().hub;
    if (hub?.roster === undefined) return undefined;
    const pairing = this.#options.pairing();
    return {
      roster: hub.roster.roster,
      owners: hub.owners ?? [],
      ownerListRevision: this.#ownerListRevision,
      windowsActingAsPerson: this.#ownersWithActingWindow(hub),
      // A failed lookup counts as inactive, so owner powers fail closed.
      inactiveDeviceMemberIds: hub.members
        .filter(
          (member) =>
            member.deviceId === undefined || pairing?.deviceActive(member.deviceId) !== true,
        )
        .map((member) => String(member.memberId)),
    };
  }

  listOwners(): ReadonlyArray<OwnerListEntry> {
    const hub = this.#options.state.load().hub;
    return hub === undefined
      ? []
      : ownerListView(hub.owners ?? [], this.#ownersWithActingWindow(hub));
  }

  /** Roster members that list an unlock key but are not owners here, for the person to confirm. */
  ownerCandidates(): ReadonlyArray<OwnerCandidateView> {
    const hub = this.#options.state.load().hub;
    if (hub?.roster === undefined) return [];
    return readRosterOwners({
      roster: hub.roster.roster,
      selfMemberId: this.hubMemberId(),
      owners: hub.owners ?? [],
    }).candidates;
  }

  /**
   * Whether a device this hub made for a roster member acts here as the hub's
   * own person: an owner on this hub's list, with the key the registration
   * holds, of whom no unlock is required. A member's desktop window is the
   * device this decides; a phone that joined with the hub's code is already
   * the person here by its pairing. Read from the held state at each asking.
   */
  ownerDeviceActsAsPerson(deviceId: string): boolean {
    const hub = this.#options.state.load().hub;
    return hub !== undefined && this.#actsAsPerson(hub, deviceId);
  }

  #actsAsPerson(hub: HubSideState, deviceId: string): boolean {
    // A hub whose role is off keeps its owner list, which then holds no powers.
    if (!hub.enabled || hub.roster === undefined) return false;
    const member = hub.members.find(
      (record) => record.deviceId === deviceId || record.windowDeviceId === deviceId,
    );
    if (member === undefined) return false;
    const identityKeyFingerprint = this.#options.pairing()?.deviceKeyFingerprint(deviceId);
    if (identityKeyFingerprint === undefined) return false;
    return ownerDeviceActsAsPerson({
      host: "hub",
      grant: undefined,
      owners: ownerEntries(hub.owners ?? []),
      roster: hub.roster.roster,
      memberId: member.memberId,
      identityKeyFingerprint,
      // A member's desktop window is judged for the computer that signed its
      // note, never for the member this hub recorded as introducing it.
      ...(member.windowDeviceId === deviceId && member.ownerWindow !== undefined
        ? { window: member.ownerWindow }
        : {}),
    });
  }

  /** The owner computers whose desktop window acts here as the person now. */
  #ownersWithActingWindow(hub: HubSideState): ReadonlyArray<string> {
    return hub.members.flatMap((record) =>
      record.windowDeviceId !== undefined &&
      record.ownerWindow !== undefined &&
      this.#actsAsPerson(hub, record.windowDeviceId)
        ? [String(record.ownerWindow.computerMemberId)]
        : [],
    );
  }

  /** Ends what a device had open as the person once a change here took that standing away. */
  #endLostOwnerStanding(before: HubSideState): void {
    const after = this.#options.state.load().hub;
    const lost = before.members
      .flatMap((record) => [record.deviceId, record.windowDeviceId])
      .filter((deviceId): deviceId is string => deviceId !== undefined)
      .filter(
        (deviceId) =>
          this.#actsAsPerson(before, deviceId) &&
          (after === undefined || !this.#actsAsPerson(after, deviceId)),
      );
    if (lost.length > 0) this.#options.pairing()?.endOwnerSessions(lost);
  }

  /**
   * Sets whether one owner device must unlock for each action on this hub; the
   * caller has checked who may ask. Off, the default, it acts as the person.
   */
  setOwnerRequiresUnlock(
    memberId: string,
    required: boolean,
    principal: AuditActingPrincipal,
  ): OwnerChange {
    const current = this.#options.state.load();
    const hub = current.hub;
    if (hub === undefined) return { status: "refused", kind: "hub-role-off" };
    const owners = withOwnerUnlockRequirement(hub.owners ?? [], memberId, required);
    const target = owners?.find((owner) => String(owner.memberId) === memberId);
    if (owners === undefined || target === undefined) {
      return { status: "refused", kind: "not-an-owner", memberId };
    }
    this.#options.state.save({ ...current, hub: { ...hub, owners } });
    this.#options.record({
      change: required ? "owner-unlock-required-on" : "owner-unlock-required-off",
      actingPrincipal: principal,
      memberId: target.memberId,
    });
    this.#endLostOwnerStanding(hub);
    return {
      status: "changed",
      owners: ownerListView(owners, this.#ownersWithActingWindow({ ...hub, owners })),
    };
  }

  /**
   * Adds devices to this hub's owner list. Only a window on this host, or an
   * owner already on the list with a fresh unlock, reaches this; the caller
   * has checked which.
   */
  addOwners(
    candidates: ReadonlyArray<OwnerCandidate>,
    principal: AuditActingPrincipal,
  ): OwnerChange {
    const current = this.#options.state.load();
    const hub = current.hub;
    if (hub?.roster === undefined) return { status: "refused", kind: "hub-role-off" };
    const added = addOwnerRecords({
      roster: hub.roster.roster,
      selfMemberId: this.hubMemberId(),
      owners: hub.owners ?? [],
      candidates,
    });
    if (added.status === "refused") return added;
    this.#options.state.save({ ...current, hub: { ...hub, owners: added.owners } });
    this.#ownerListRevision += 1;
    for (const candidate of candidates) {
      this.#options.record({
        change: "owner-added",
        actingPrincipal: principal,
        memberId: candidate.memberId,
      });
    }
    return {
      status: "changed",
      owners: ownerListView(
        added.owners,
        this.#ownersWithActingWindow({ ...hub, owners: added.owners }),
      ),
    };
  }

  removeOwner(memberId: string, principal: AuditActingPrincipal): OwnerChange {
    const current = this.#options.state.load();
    const hub = current.hub;
    if (hub === undefined) return { status: "refused", kind: "hub-role-off" };
    const owners = hub.owners ?? [];
    const target = owners.find((owner) => String(owner.memberId) === memberId);
    if (target === undefined) return { status: "refused", kind: "not-an-owner", memberId };
    const remaining = withoutOwner(owners, memberId);
    this.#options.state.save({ ...current, hub: { ...hub, owners: remaining } });
    this.#ownerListRevision += 1;
    this.#options.record({
      change: "owner-removed",
      actingPrincipal: principal,
      memberId: target.memberId,
    });
    this.#endLostOwnerStanding(hub);
    return {
      status: "changed",
      owners: ownerListView(remaining, this.#ownersWithActingWindow({ ...hub, owners: remaining })),
    };
  }

  /**
   * Admits the member that paired with this hub's join code. The caller has
   * checked the request's signature against the key the request names; that
   * only proves the member holds the key. The ticket proof, the person's
   * approval on this hub, and the key's fingerprint are what tie the key to the
   * device the person approved.
   */
  acceptJoin(request: HubJoinRequest): JoinOutcome {
    const current = this.#options.state.load();
    const hub = current.hub;
    if (hub?.enabled !== true || hub.roster === undefined) {
      return { status: "refused", kind: "hub-role-off" };
    }
    if (publicKeyFingerprint(request.identityPublicKey) !== request.member.identityKeyFingerprint) {
      return { status: "refused", kind: "identity-mismatch" };
    }
    const asGuest = request.asGuest === true;
    // A guest runs no listener; any other member must name a private one.
    if (
      !asGuest &&
      !(request.listenerOrigin !== undefined && originIsPrivate(request.listenerOrigin))
    ) {
      return { status: "refused", kind: "member-origin-not-private" };
    }
    const ticket = hub.joinTickets.find((entry) => entry.ticketId === request.ticketId);
    if (ticket === undefined) return { status: "refused", kind: "not-a-join-code" };
    const deviceId = this.#options.pairing()?.approvedDeviceFor({
      ticketId: request.ticketId,
      ticketProof: request.ticketProof,
    });
    if (deviceId === undefined) return { status: "refused", kind: "not-approved" };
    const roster = hub.roster.roster;
    if (
      roster.members.some((member) => String(member.memberId) === String(request.member.memberId))
    ) {
      return { status: "refused", kind: "already-member" };
    }
    const reading = readPrivateListener(this.#options.listener());
    if (reading.status === "refused") return { status: "refused", kind: reading.kind };
    // A guest's identity key is the device key the person approved on this
    // hub, so a spoke can later tie the roster entry to that device's key.
    if (
      asGuest &&
      this.#options.pairing()?.deviceKeyFingerprint(deviceId) !==
        request.member.identityKeyFingerprint
    ) {
      return { status: "refused", kind: "identity-mismatch" };
    }

    // The roster states what the hub checked, not what the member claimed: a
    // guest has no listener, no names, no addresses, and no owner mark.
    const { listenerPort: _claimedPort, ...claimed } = request.member;
    // Only an owner code adds the joiner to this hub's owner list, with the
    // unlock key it presented; the roster's owner mark alone never does. The
    // roster entry then carries that key, signed by the hub, so a spoke's
    // person can confirm it by fingerprint instead of pasting it.
    const presented = ticket.owner ? request.ownerUnlockPublicKey : undefined;
    if (presented !== undefined && !isUnlockPublicKey(presented)) {
      return { status: "refused", kind: "unlock-key-invalid" };
    }
    const listedKey = presented === undefined ? {} : { ownerUnlockPublicKey: presented };
    const member: RosterMember = asGuest
      ? {
          ...claimed,
          role: "guest",
          listenerPin: NO_LISTENER_PIN,
          privateNames: [],
          addresses: [],
          owner: false,
          ...listedKey,
        }
      : {
          ...claimed,
          role: "spoke",
          ...listenerPortOf(request.listenerOrigin),
          owner: ticket.owner,
          ...listedKey,
        };
    const owners: ReadonlyArray<HostOwnerRecord> =
      presented === undefined
        ? (hub.owners ?? [])
        : [
            ...(hub.owners ?? []),
            {
              memberId: member.memberId,
              name: member.name,
              identityKeyFingerprint: member.identityKeyFingerprint,
              unlockKeyFingerprint: publicKeyFingerprint(presented),
              unlockPublicKey: presented,
            },
          ];
    const signed = this.#sign({
      ...roster,
      sequence: roster.sequence + 1,
      members: [...roster.members, member],
    });
    const raisedAlert = asGuest
      ? undefined
      : this.#memberAlert(member, decodeTimestamp(new Date(this.#options.now()).toISOString()));
    const alerts =
      raisedAlert === undefined
        ? hub.alerts
        : [...(hub.alerts ?? []), raisedAlert].slice(-MAX_HUB_ALERTS);
    this.#options.state.save({
      ...current,
      hub: {
        ...hub,
        ...(owners.length === 0 ? {} : { owners }),
        ...(alerts === undefined ? {} : { alerts }),
        roster: signed,
        members: [
          ...hub.members,
          {
            memberId: member.memberId,
            identityPublicKey: request.identityPublicKey,
            deviceId,
            ...(asGuest || request.listenerOrigin === undefined
              ? {}
              : { listenerOrigin: request.listenerOrigin }),
          },
        ],
        joinTickets: hub.joinTickets.filter((entry) => entry.ticketId !== request.ticketId),
      },
    });
    if (raisedAlert !== undefined) {
      this.#options.onMemberJoinedDevice?.(deviceId);
    }
    this.#options.record({
      change: "member-added",
      actingPrincipal: { kind: "remote-device", deviceId: decodeDeviceId(deviceId) },
      memberId: member.memberId,
      sequence: signed.roster.sequence,
    });
    if (raisedAlert !== undefined) {
      this.#options.record({
        change: "new-member-alerted",
        actingPrincipal: { kind: "remote-device", deviceId: decodeDeviceId(deviceId) },
        memberId: raisedAlert.memberId,
        sequence: signed.roster.sequence,
      });
    }
    if (presented !== undefined) {
      this.#options.record({
        change: "owner-added",
        actingPrincipal: { kind: "remote-device", deviceId: decodeDeviceId(deviceId) },
        memberId: member.memberId,
      });
    }
    void this.#publish(signed, hub, roster.members, []);
    const identity = this.#options.identity();
    return {
      status: "joined",
      response: {
        hub: {
          memberId: hubMemberId(identity),
          name: identity.displayName,
          identityPublicKey: identity.signing.hostPublicKey,
          identityKeyFingerprint: identity.signing.hostKeyFingerprint,
          rosterSigningPublicKey: this.#options.rosterKey.signer().publicKey,
          listenerPin: reading.pinDigest,
        },
        roster: signed,
      },
    };
  }

  /**
   * Lists a member's desktop window as a guest, so every member that ticked
   * Introduce lets that window ask it, directly, for a device of its own, as a
   * phone that joined the hub does. The window generated the key and holds it;
   * only the public key comes here. `introducedBy` is the member whose window it
   * is: this hub for its own window (a person at this hub's window), or a spoke
   * whose signed request the caller verified. The guest leaves the roster with
   * that member, and a newer window guest of the same member replaces the
   * older one, so a window that lost its key does not leave a stale guest
   * behind.
   */
  async introduceWindowGuest(
    input: {
      readonly memberId: HubMemberId;
      readonly devicePublicKey: string;
      readonly introducedBy: string;
    },
    principal: AuditActingPrincipal,
  ): Promise<WindowGuestOutcome> {
    const current = this.#options.state.load();
    const hub = current.hub;
    if (hub?.enabled !== true || hub.roster === undefined) {
      return { status: "refused", kind: "hub-role-off" };
    }
    const roster = hub.roster.roster;
    const introducer = roster.members.find(
      (member) => String(member.memberId) === input.introducedBy,
    );
    // A guest's window is not a member's window: only the hub and its spokes
    // run a window that can ask.
    if (introducer === undefined || introducer.role === "guest") {
      return { status: "refused", kind: "not-a-member" };
    }
    if (!isUnlockPublicKey(input.devicePublicKey))
      return { status: "refused", kind: "key-invalid" };
    // A window guest the operator removed stays out: the window asks again on
    // every refresh, and accepting it put it straight back on the roster for
    // accepting members to give fresh credentials.
    if (
      (hub.removals ?? []).some((removal) => String(removal.memberId) === String(input.memberId))
    ) {
      return { status: "refused", kind: "removed-from-hub" };
    }
    const fingerprint = publicKeyFingerprint(input.devicePublicKey);
    const listed = roster.members.find(
      (member) => String(member.memberId) === String(input.memberId),
    );
    const listedRecord = hub.members.find(
      (member) => String(member.memberId) === String(input.memberId),
    );
    // A standby promoted to hub keeps the roster's guests but holds no record
    // of whose window each is, so a window it already lists with this key is
    // attributed again by the member that asks, as a first listing would be.
    // Without it the window could never be admitted on the promoted hub.
    const unattributed =
      listed !== undefined &&
      listedRecord === undefined &&
      listed.role === "guest" &&
      listed.identityKeyFingerprint === fingerprint;
    if (listed !== undefined && !unattributed) {
      return listed.role === "guest" &&
        listed.identityKeyFingerprint === fingerprint &&
        String(listedRecord?.introducedBy) === input.introducedBy
        ? { status: "unchanged" }
        : { status: "refused", kind: "already-member" };
    }
    const replacedRecords = hub.members.filter(
      (member) => String(member.introducedBy) === input.introducedBy,
    );
    const replaced = new Set([
      ...replacedRecords.map((member) => String(member.memberId)),
      String(input.memberId),
    ]);
    const member: RosterMember = {
      memberId: input.memberId,
      // The roster states what the hub knows: whose window this is.
      name: `${introducer.name} window`.slice(0, 128).trimEnd(),
      role: "guest",
      identityKeyFingerprint: fingerprint,
      listenerPin: NO_LISTENER_PIN,
      privateNames: [],
      addresses: [],
      owner: false,
    };
    const signed = this.#sign({
      ...roster,
      sequence: roster.sequence + 1,
      members: [...roster.members.filter((entry) => !replaced.has(String(entry.memberId))), member],
    });
    this.#options.state.save({
      ...current,
      hub: {
        ...hub,
        roster: signed,
        members: [
          ...hub.members.filter((entry) => !replaced.has(String(entry.memberId))),
          {
            memberId: input.memberId,
            identityPublicKey: input.devicePublicKey,
            introducedBy: decodeMemberId(input.introducedBy),
          },
        ],
      },
    });
    // The older window's device here goes with its roster entry.
    this.#revokeMemberDevices(replacedRecords.map((member) => member.windowDeviceId));
    this.#options.record({
      change: "member-added",
      actingPrincipal: principal,
      memberId: input.memberId,
      sequence: signed.roster.sequence,
    });
    // Sent before answering, so a window that asks a spoke for its device next
    // finds itself on the roster that spoke holds.
    await this.#publish(signed, hub, roster.members, []);
    return { status: "introduced", sequence: signed.roster.sequence };
  }

  /**
   * A member's desktop window asking the hub, directly, to admit it as a
   * paired device, as it asks every spoke (maintainer decision, 2026-11-21).
   * Only a window guest a spoke or standby asked the hub to list is admitted:
   * the hub's own window, a phone, and any other guest keep their own rules.
   * The roster must list it with the key it presents, and the request must be
   * signed with that key. The device carries no person's approval here, so
   * the hub's own Act list bounds it, read at each request.
   */
  admitWindowGuest(input: {
    readonly header: string | null;
    readonly method: string;
    readonly path: string;
    readonly body: string;
    readonly request: HubGuestAdmissionRequest;
    /** The window's private-network address from its connection, for its alert. */
    readonly privateAddress?: string;
    /**
     * The note the window's own computer signed for it, as its request header
     * carried it. This hub reads it exactly as a spoke does, against its own
     * owner list, and never takes `introducedBy` in its place.
     */
    readonly windowNote?: string | null;
  }): HubWindowAdmission {
    const state = this.#options.state.load();
    const hub = state.hub;
    if (hub?.enabled !== true || hub.roster === undefined) {
      return { status: "refused", kind: "hub-role-off" };
    }
    const { request } = input;
    const listed = hub.roster.roster.members.find(
      (member) => String(member.memberId) === String(request.memberId) && member.role === "guest",
    );
    if (listed === undefined) return { status: "refused", kind: "not-in-roster" };
    const record = hub.members.find(
      (member) => String(member.memberId) === String(request.memberId),
    );
    const selfId = this.hubMemberId();
    const introducer = hub.roster.roster.members.find(
      (member) => String(member.memberId) === String(record?.introducedBy),
    );
    if (
      record?.introducedBy === undefined ||
      String(record.introducedBy) === selfId ||
      introducer === undefined ||
      (introducer.role !== "spoke" && introducer.role !== "standby-hub")
    ) {
      return { status: "refused", kind: "not-a-member-window" };
    }
    if (publicKeyFingerprint(request.devicePublicKey) !== listed.identityKeyFingerprint) {
      return { status: "refused", kind: "key-mismatch" };
    }
    const verified = this.#verifier.verify({
      header: input.header,
      method: input.method,
      path: input.path,
      body: input.body,
      recipientMemberId: selfId,
      publicKeyFor: (sender) =>
        sender === String(request.memberId) ? request.devicePublicKey : undefined,
    });
    if (verified.status === "refused") return { status: "refused", kind: verified.kind };
    const noted = readHubWindowNote({
      header: input.windowNote,
      owners: ownerEntries(hub.owners ?? []),
      hubMemberId: selfId,
      windowMemberId: request.memberId,
      windowPublicKey: request.devicePublicKey,
      now: this.#options.now(),
    });
    const ownerWindow = noted.status === "accepted" ? noted.acceptance : undefined;
    const pairing = this.#options.pairing();
    const hubId = decodeMemberId(selfId);
    if (record.windowDeviceId !== undefined) {
      // As on a spoke: an expired or lost device is replaced, a revoked one is
      // the person's decision and stays refused.
      if (pairing === undefined) return { status: "refused", kind: "devices-unavailable" };
      const lifecycle = pairing.deviceLifecycle(record.windowDeviceId, this.#options.now());
      if (lifecycle === "revoked") return { status: "refused", kind: "device-revoked" };
    }
    const own = readPrivateListener(this.#options.listener());
    if (own.status === "refused") return { status: "refused", kind: own.kind };
    // As on a spoke: a device made before this listener moved signs in only at
    // the old origin, so it is replaced rather than handed out again.
    if (
      record.windowDeviceId !== undefined &&
      pairing !== undefined &&
      pairing.deviceLifecycle(record.windowDeviceId, this.#options.now()) === "active" &&
      pairing.deviceOrigin(record.windowDeviceId) === own.origin
    ) {
      this.#keepOwnerWindow(request.memberId, record.windowDeviceId, ownerWindow);
      return { status: "admitted", hubMemberId: hubId, deviceId: record.windowDeviceId };
    }
    if (pairing === undefined) return { status: "refused", kind: "devices-unavailable" };
    const device = pairing.admitIntroducedDevice({
      devicePublicKey: publicKeyPem(request.devicePublicKey),
      deviceLabel: request.deviceLabel,
      origin: own.origin,
      sourceClass: own.sourceClass,
    });
    this.#options.state.save({
      ...state,
      hub: {
        ...hub,
        members: hub.members.map((member) =>
          String(member.memberId) === String(request.memberId)
            ? withOwnerWindow({ ...member, windowDeviceId: device.deviceId }, ownerWindow)
            : member,
        ),
      },
    });
    this.#revokeMemberDevices([record.windowDeviceId]);
    this.#options.record({
      change: "guest-admitted",
      actingPrincipal: { kind: "hub", memberId: hubId },
      memberId: request.memberId,
      sequence: hub.roster.roster.sequence,
    });
    if (ownerWindow !== undefined) this.#recordOwnerWindow(request.memberId, ownerWindow);
    // Only a window's first device here is new to the hub's devices: a device
    // replaced after it expired or the listener moved is the same window.
    const deviceKeyFingerprint = pairing.deviceKeyFingerprint(device.deviceId);
    if (record.windowDeviceId === undefined && deviceKeyFingerprint !== undefined) {
      this.#options.onWindowAdmitted?.({
        deviceId: device.deviceId,
        name: listed.name,
        deviceKeyFingerprint,
        ...(input.privateAddress === undefined ? {} : { privateAddress: input.privateAddress }),
      });
    }
    return { status: "admitted", hubMemberId: hubId, deviceId: device.deviceId };
  }

  /**
   * Keeps what a window's latest admission proved beside the device it already
   * holds here, as a spoke does: a window that asks again without a note this
   * hub accepts is a guest from then on, and what it had open as the person ends.
   */
  #keepOwnerWindow(
    windowMemberId: HubMemberId,
    windowDeviceId: string,
    ownerWindow: OwnerWindowAcceptance | undefined,
  ): void {
    const current = this.#options.state.load();
    const hub = current.hub;
    if (hub === undefined) return;
    const held = hub.members.find((member) => member.windowDeviceId === windowDeviceId);
    if (held === undefined || sameOwnerWindow(held.ownerWindow, ownerWindow)) return;
    this.#options.state.save({
      ...current,
      hub: {
        ...hub,
        members: hub.members.map((member) =>
          member.windowDeviceId === windowDeviceId ? withOwnerWindow(member, ownerWindow) : member,
        ),
      },
    });
    if (ownerWindow !== undefined) this.#recordOwnerWindow(windowMemberId, ownerWindow);
    this.#endLostOwnerStanding(hub);
  }

  /** Journals that this hub accepted a computer's note for its window, as that computer's act. */
  #recordOwnerWindow(windowMemberId: HubMemberId, ownerWindow: OwnerWindowAcceptance): void {
    this.#options.record({
      change: "owner-window-accepted",
      actingPrincipal: { kind: "peer", memberId: ownerWindow.computerMemberId },
      memberId: windowMemberId,
    });
  }

  /** Dismisses one hub new-member alert without removing the member. */
  dismissAlert(alertId: string, principal: AuditActingPrincipal): HubAlertOutcome {
    const current = this.#options.state.load();
    const hub = current.hub;
    if (hub?.enabled !== true) return { status: "refused", kind: "hub-role-off" };
    const alert = hub.alerts?.find((entry) => String(entry.alertId) === alertId);
    if (alert === undefined) return { status: "refused", kind: "no-such-alert" };
    this.#options.state.save({
      ...current,
      hub: {
        ...hub,
        alerts: (hub.alerts ?? []).filter((entry) => String(entry.alertId) !== alertId),
      },
    });
    this.#options.record({
      change: "alert-dismissed",
      actingPrincipal: principal,
      memberId: alert.memberId,
    });
    return { status: "dismissed", alertId };
  }

  /** Remove on a hub alert: removes the member from the hub roster, revokes its device, and clears the alert. */
  async removeFromAlert(
    alertId: string,
    principal: AuditActingPrincipal,
  ): Promise<HubAlertOutcome> {
    const current = this.#options.state.load();
    const hub = current.hub;
    if (hub?.enabled !== true) return { status: "refused", kind: "hub-role-off" };
    const alert = hub.alerts?.find((entry) => String(entry.alertId) === alertId);
    if (alert === undefined) return { status: "refused", kind: "no-such-alert" };
    const outcome = await this.removeMember({ memberId: String(alert.memberId) }, principal);
    if (outcome.status === "refused" && outcome.kind === "hub-role-off") {
      return { status: "refused", kind: "hub-role-off" };
    }
    if (outcome.status === "refused") {
      // The member is already gone from the roster; clear the lingering alert.
      const latest = this.#options.state.load();
      if (latest.hub !== undefined) {
        this.#options.state.save({
          ...latest,
          hub: {
            ...latest.hub,
            alerts: (latest.hub.alerts ?? []).filter((entry) => String(entry.alertId) !== alertId),
          },
        });
      }
    }
    return { status: "removed", alertId };
  }

  /** Remove runs on the hub: it revokes the member's device and drops it from the next roster. */
  async removeMember(
    input: { readonly memberId: string },
    principal: AuditActingPrincipal,
  ): Promise<RemoveOutcome> {
    return this.#drop(input.memberId, "member-removed", principal, true);
  }

  /**
   * A member told the hub it left, signed with the key it joined with. The hub
   * drops it from the next roster and revokes its device, acting for that
   * member's device.
   */
  async receiveLeave(memberId: string): Promise<RemoveOutcome> {
    const hub = this.#options.state.load().hub;
    const record = hub?.members.find((member) => String(member.memberId) === memberId);
    const listed = hub?.roster?.roster.members.find(
      (member) => String(member.memberId) === memberId,
    );
    if (record === undefined && listed === undefined) {
      return { status: "refused", kind: "not-a-member" };
    }
    return this.#drop(
      memberId,
      "member-left",
      record?.deviceId === undefined
        ? { kind: "peer", memberId: decodeMemberId(memberId) }
        : { kind: "remote-device", deviceId: decodeDeviceId(record.deviceId) },
      false,
    );
  }

  /**
   * Names the standby hubs, in order. Each named spoke is asked, over a signed
   * request, whether its person ticked Standby; the order changes only if every
   * one says yes. The order is the hub's alone: a standby that stands in cannot
   * change it (decision H10).
   */
  async setStandbyOrder(
    memberIds: ReadonlyArray<HubMemberId>,
    principal: AuditActingPrincipal,
  ): Promise<StandbyOrderOutcome> {
    const before = this.#options.state.load().hub;
    if (before?.enabled !== true || before.roster === undefined) {
      return { status: "refused", kind: "hub-role-off" };
    }
    const checked = orderStandbys({ roster: before.roster.roster, memberIds });
    if (checked.status === "refused") return checked;
    const identity = this.#options.identity();
    for (const id of memberIds) {
      const member = before.roster.roster.members.find(
        (entry) => String(entry.memberId) === String(id),
      );
      const origin =
        before.members.find((record) => String(record.memberId) === String(id))?.listenerOrigin ??
        (member === undefined ? undefined : memberOrigin(member));
      if (member === undefined || origin === undefined) {
        return { status: "refused", kind: "member-unreachable", memberId: String(id) };
      }
      const answer = await sendHubLinkRequest({
        transport: this.#options.transport,
        target: { origin, pin: listenerPinFromDigest(member.listenerPin) },
        signHostPayload: identity.signing.signHostPayload,
        senderMemberId: String(hubMemberId(identity)),
        recipientMemberId: String(id),
        method: "PUT",
        path: "/api/hub/standby",
        body: "{}",
        now: this.#options.now(),
      });
      if (answer.status === "unreachable") {
        return { status: "refused", kind: "member-unreachable", memberId: String(id) };
      }
      if (answer.response.status === 403) {
        return { status: "refused", kind: "standby-not-granted", memberId: String(id) };
      }
      if (!answer.response.ok) {
        return { status: "refused", kind: "member-unreachable", memberId: String(id) };
      }
    }
    // The roster is read again: members may have joined or left while the
    // spokes were being asked, and their changes must not be overwritten.
    const current = this.#options.state.load();
    const hub = current.hub;
    if (hub?.enabled !== true || hub.roster === undefined) {
      return { status: "refused", kind: "hub-role-off" };
    }
    const ordering = orderStandbys({ roster: hub.roster.roster, memberIds });
    if (ordering.status === "refused") return ordering;
    const signed = this.#sign(ordering.roster);
    const updatedAlerts =
      hub.alerts === undefined
        ? undefined
        : hub.alerts.map((alert) => {
            const currentMember = ordering.roster.members.find(
              (entry) => String(entry.memberId) === String(alert.memberId),
            );
            return currentMember === undefined || currentMember.role === alert.role
              ? alert
              : { ...alert, role: currentMember.role };
          });
    this.#options.state.save({
      ...current,
      hub: {
        ...hub,
        ...(updatedAlerts === undefined ? {} : { alerts: updatedAlerts }),
        roster: signed,
      },
    });
    this.#options.record({
      change: "standby-order-changed",
      actingPrincipal: principal,
      memberIds,
      sequence: signed.roster.sequence,
    });
    await this.#publish(signed, hub, signed.roster.members, []);
    return { status: "ordered", roster: signed };
  }

  /**
   * A standby that stood in hands back the membership changes it made. The
   * hub's next signed roster includes them, and a member either side removed
   * stays removed. Only a standby the hub's roster names is heard, so a spoke
   * that was never named cannot add or remove anyone this way.
   */
  async receiveHandback(
    senderMemberId: string,
    handback: HubStandInHandback,
    /**
     * Runs once the merged roster is saved and before it is published. A spoke
     * that gets the roster can report to the hub at once, so whatever the hub
     * takes from the hand-back must be in place by then.
     */
    beforePublish: () => void = () => undefined,
  ): Promise<HandbackOutcome> {
    const current = this.#options.state.load();
    const hub = current.hub;
    if (hub?.enabled !== true || hub.roster === undefined) {
      return { status: "refused", kind: "hub-role-off" };
    }
    const roster = hub.roster.roster;
    const sender = roster.members.find((member) => String(member.memberId) === senderMemberId);
    if (
      sender?.role !== "standby-hub" ||
      !roster.standbyOrder.some((id) => String(id) === senderMemberId)
    ) {
      return { status: "refused", kind: "not-a-named-standby" };
    }
    // The hub signs the merge, so a standby that names the hub or a standby in
    // its removals, or adds anything but a spoke, is refused whole.
    const decision = decideStandInHandback({
      hub: roster,
      senderMemberId: sender.memberId,
      standby: {
        sequence: handback.sequence,
        added: handback.added.map((entry) => entry.member),
        removed: handback.removed,
      },
    });
    if (decision.status === "refused") {
      this.#options.record({
        change: "stand-in-refused",
        actingPrincipal: { kind: "hub", memberId: sender.memberId },
        memberId: sender.memberId,
        sequence: roster.sequence,
      });
      return decision;
    }
    // The roster states what the hub checked: a standby's claim of an owner
    // mark, an unlock key, or a port the origin does not carry is not kept.
    const added: Array<{
      readonly member: RosterMember;
      readonly origin: string;
      readonly key: string;
    }> = [];
    for (const entry of handback.added) {
      if (
        entry.member.role !== "spoke" ||
        publicKeyFingerprint(entry.identityPublicKey) !== entry.member.identityKeyFingerprint ||
        !originIsPrivate(entry.listenerOrigin)
      ) {
        return { status: "refused", kind: "invalid-member" };
      }
      const { listenerPort: _port, ownerUnlockPublicKey: _unlock, ...claimed } = entry.member;
      added.push({
        member: { ...claimed, owner: false, ...listenerPortOf(entry.listenerOrigin) },
        origin: entry.listenerOrigin,
        key: entry.identityPublicKey,
      });
    }
    const mergedByStandby = mergeStandInMembership({
      hub: roster,
      hubRemovedSinceBase: (hub.removals ?? [])
        .filter((removal) => removal.sequence > handback.baseSequence)
        .map((removal) => removal.memberId),
      standby: {
        sequence: handback.sequence,
        added: added.map((entry) => entry.member),
        removed: handback.removed,
      },
    });
    // A spoke's desktop window was listed as a guest because of it, and goes
    // with it, as it does when the hub itself removes the spoke: the standby
    // only names the spoke, so without this its window kept its device here.
    const leftByStandby = new Set(
      roster.members
        .filter(
          (member) =>
            !mergedByStandby.members.some(
              (each) => String(each.memberId) === String(member.memberId),
            ),
        )
        .map((member) => String(member.memberId)),
    );
    const merged = {
      ...mergedByStandby,
      members: mergedByStandby.members.filter(
        (member) =>
          !hub.members.some(
            (record) =>
              String(record.memberId) === String(member.memberId) &&
              record.introducedBy !== undefined &&
              leftByStandby.has(String(record.introducedBy)),
          ),
      ),
    };
    const kept = (memberId: string) =>
      merged.members.some((member) => String(member.memberId) === memberId);
    const dropped = roster.members.filter((member) => !kept(String(member.memberId)));
    const droppedRecords = hub.members.filter((record) =>
      dropped.some((member) => String(member.memberId) === String(record.memberId)),
    );
    for (const record of droppedRecords) this.#revokeMemberDevice(record.deviceId);
    const known = new Set(hub.members.map((record) => String(record.memberId)));
    const newlyAdded = added.filter(
      (entry) => kept(String(entry.member.memberId)) && !known.has(String(entry.member.memberId)),
    );
    const handbackRaisedAt = decodeTimestamp(new Date(this.#options.now()).toISOString());
    const raisedAlerts = newlyAdded.map((entry) =>
      this.#memberAlert(entry.member, handbackRaisedAt),
    );
    const survivingAlerts = (hub.alerts ?? []).filter((alert) => kept(String(alert.memberId)));
    const nextAlerts =
      hub.alerts === undefined && raisedAlerts.length === 0
        ? undefined
        : [...survivingAlerts, ...raisedAlerts].slice(-MAX_HUB_ALERTS);
    const signed = this.#sign(merged);
    const nextHub: HubSideState = {
      ...hub,
      ...(nextAlerts === undefined ? {} : { alerts: nextAlerts }),
      roster: signed,
      members: [
        ...hub.members.filter((record) => kept(String(record.memberId))),
        ...newlyAdded.map((entry) => ({
          memberId: entry.member.memberId,
          identityPublicKey: entry.key,
          listenerOrigin: entry.origin,
        })),
      ],
      ...(hub.owners === undefined
        ? {}
        : { owners: hub.owners.filter((owner) => kept(String(owner.memberId))) }),
      removals: [
        ...(hub.removals ?? []),
        ...dropped.map((member) => ({
          memberId: member.memberId,
          sequence: signed.roster.sequence,
        })),
      ].slice(-MAX_REMEMBERED_REMOVALS),
    };
    this.#options.state.save({ ...current, hub: nextHub });
    this.#revokeMemberDevices(droppedRecords.map((record) => record.windowDeviceId));
    for (const alert of raisedAlerts) {
      this.#options.record({
        change: "new-member-alerted",
        actingPrincipal: { kind: "hub", memberId: sender.memberId },
        memberId: alert.memberId,
        sequence: signed.roster.sequence,
      });
    }
    this.#options.record({
      change: "stand-in-merged",
      actingPrincipal: { kind: "hub", memberId: sender.memberId },
      memberId: sender.memberId,
      sequence: signed.roster.sequence,
    });
    beforePublish();
    // Members that were removed are told by the roster that no longer lists them.
    await this.#publish(signed, nextHub, [...roster.members, ...added.map((e) => e.member)], []);
    return { status: "merged", roster: signed };
  }

  /**
   * Replaces the hub for good: a named standby, on its own host and at the
   * person's confirmation, becomes the hub. The old hub leaves the roster, the
   * standbys are cleared, and the roster is signed with this host's own key. No
   * member follows by itself: each spoke's person accepts the new hub in their
   * own window (decision H11).
   */
  promote(principal: AuditActingPrincipal): PromoteOutcome {
    const current = this.#options.state.load();
    if (current.hub?.enabled === true) return { status: "refused", kind: "already-hub" };
    const link = current.link;
    if (link === undefined || link.removed === true) {
      return { status: "refused", kind: "not-a-spoke" };
    }
    const selfId = String(link.selfMemberId);
    const anchor = link.roster.signedBy.kind === "hub" ? link.roster : link.hubSignedRoster;
    const named =
      anchor !== undefined &&
      anchor.roster.standbyOrder.some((id) => String(id) === selfId) &&
      anchor.roster.members.some(
        (member) => String(member.memberId) === selfId && member.role === "standby-hub",
      );
    if (!named) return { status: "refused", kind: "not-a-named-standby" };
    const reading = readPrivateListener(this.#options.listener());
    if (reading.status === "refused") return { status: "refused", kind: reading.kind };
    const held = link.roster.roster;
    const others = held.members
      .filter((member) => member.role !== "hub" && String(member.memberId) !== selfId)
      .map(
        (member): RosterMember =>
          member.role === "standby-hub" ? { ...member, role: "spoke" } : member,
      );
    const roster = this.#sign({
      sequence: held.sequence + 1,
      members: [this.#hubMember(this.#options.identity(), reading), ...others],
      standbyOrder: [],
      failoverAfterSeconds: held.failoverAfterSeconds,
    });
    // Guests this host admitted as a spoke are not a hub's to keep: each guest
    // knocks again on the spokes that accept it.
    for (const guest of link.guestDevices ?? []) this.#revokeMemberDevice(guest.deviceId);
    const owners = (link.owners ?? []).filter((owner) =>
      others.some((member) => String(member.memberId) === String(owner.memberId)),
    );
    const { link: _link, ...rest } = current;
    this.#options.state.save({
      ...rest,
      hub: {
        enabled: true,
        roster,
        members: (link.standIn?.added ?? [])
          .filter((entry) =>
            others.some((member) => String(member.memberId) === String(entry.member.memberId)),
          )
          .map((entry) => ({
            memberId: entry.member.memberId,
            identityPublicKey: entry.identityPublicKey,
            deviceId: entry.deviceId,
            listenerOrigin: entry.listenerOrigin,
          })),
        joinTickets: [],
        ...(owners.length === 0 ? {} : { owners }),
      },
    });
    this.#options.record({
      change: "hub-promoted",
      actingPrincipal: principal,
      memberId: link.selfMemberId,
      sequence: roster.roster.sequence,
    });
    return { status: "promoted", roster };
  }

  async #drop(
    memberId: string,
    change: "member-removed" | "member-left",
    principal: AuditActingPrincipal,
    tellMember: boolean,
  ): Promise<RemoveOutcome> {
    const current = this.#options.state.load();
    const hub = current.hub;
    if (hub?.enabled !== true || hub.roster === undefined) {
      return { status: "refused", kind: "hub-role-off" };
    }
    const roster = hub.roster.roster;
    const entry = roster.members.find((member) => String(member.memberId) === memberId);
    const record = hub.members.find((member) => String(member.memberId) === memberId);
    if (entry === undefined) return { status: "refused", kind: "not-a-member" };
    if (entry.role === "hub") return { status: "refused", kind: "cannot-remove-the-hub" };
    this.#revokeMemberDevice(record?.deviceId);
    // The member's desktop window was listed as a guest because of it, and goes with it.
    const leaving = new Set([
      memberId,
      ...hub.members
        .filter((member) => String(member.introducedBy) === memberId)
        .map((member) => String(member.memberId)),
    ]);
    for (const removedId of leaving) {
      if (this.#usageCache.get(removedId)?.directVersion === undefined)
        this.#usageCache.delete(removedId);
    }
    const members = roster.members.filter((member) => !leaving.has(String(member.memberId)));
    const signed = this.#sign({
      ...roster,
      sequence: roster.sequence + 1,
      members,
      standbyOrder: roster.standbyOrder.filter((id) => String(id) !== memberId),
    });
    this.#options.state.save({
      ...current,
      hub: {
        ...hub,
        roster: signed,
        members: hub.members.filter((member) => !leaving.has(String(member.memberId))),
        // What the hub held to wake the member goes with it, hardware address included.
        ...(hub.wake === undefined
          ? {}
          : {
              wake: {
                ...hub.wake,
                spokes: hub.wake.spokes.filter((spoke) => String(spoke.memberId) !== memberId),
                ...(hub.wake.withdrawals === undefined
                  ? {}
                  : {
                      withdrawals: hub.wake.withdrawals.filter(
                        (withdrawal) => String(withdrawal.memberId) !== memberId,
                      ),
                    }),
              },
            }),
        // A removed member loses its owner powers here with the roster entry.
        ...(hub.owners === undefined ? {} : { owners: withoutOwner(hub.owners, memberId) }),
        ...(hub.alerts === undefined
          ? {}
          : { alerts: hub.alerts.filter((alert) => !leaving.has(String(alert.memberId))) }),
        removals: [
          ...(hub.removals ?? []),
          { memberId: entry.memberId, sequence: signed.roster.sequence },
        ].slice(-MAX_REMEMBERED_REMOVALS),
      },
    });
    this.#revokeMemberDevices(
      hub.members
        .filter((member) => leaving.has(String(member.memberId)))
        .map((member) => member.windowDeviceId),
    );
    this.#options.record({
      change,
      actingPrincipal: principal,
      memberId: entry.memberId,
      sequence: signed.roster.sequence,
    });
    // The removed member learns of its removal from the roster that no longer
    // lists it, so it is told too. A member that left already knows.
    await this.#publish(signed, hub, roster.members, tellMember ? [] : [memberId]);
    return { status: "removed", sequence: signed.roster.sequence };
  }

  #revokeMemberDevice(deviceId: string | undefined): void {
    if (deviceId === undefined) return;
    try {
      this.#options.pairing()?.revokeDevice(deviceId);
    } catch {
      // A device already revoked, or one the host no longer holds, leaves nothing to revoke.
    }
  }

  /**
   * Revokes these devices, keeping on the pending list any the device pairing
   * cannot reach yet: a member window's device left active would act with no
   * Act list once the pairing starts.
   */
  #revokeMemberDevices(deviceIds: ReadonlyArray<string | undefined>): void {
    const ids = deviceIds.filter((deviceId) => deviceId !== undefined);
    if (ids.length === 0) return;
    if (this.#options.pairing() === undefined) {
      const state = this.#options.state.load();
      this.#options.state.save({
        ...state,
        pendingDeviceRevocations: [...(state.pendingDeviceRevocations ?? []), ...ids],
      });
      return;
    }
    for (const deviceId of ids) this.#revokeMemberDevice(deviceId);
  }

  /** A direct decision always shadows a previous membership, including when off. */
  async readMembersUsage(): Promise<HubMembersUsageOutcome> {
    const hub = this.#options.state.load().hub;
    const links = this.#options.usageLinks?.();
    const direct = new Map(
      (links?.usageTargets() ?? []).map((target) => [String(target.member.memberId), target]),
    );
    const roster = hub?.enabled ? hub.roster?.roster : undefined;
    const targets = [
      ...Array.from(direct.values(), (target) => target.member),
      ...(roster?.members ?? []).filter(
        (member) =>
          member.role !== "hub" && member.role !== "guest" && !links?.has(member.memberId),
      ),
    ];
    const activeIds = new Set(targets.map((member) => String(member.memberId)));
    for (const id of this.#usageCache.keys()) {
      if (!activeIds.has(id)) this.#usageCache.delete(id);
    }
    if (!roster && direct.size === 0) return { status: "refused", kind: "hub-role-off" };
    const identity = this.#options.identity();
    const current = (id: string) => direct.get(id)?.current() ?? !links?.has(id);
    const checked = new Map<string, UsageCacheEntry>();
    const readings = await Promise.all(
      targets.map(async (member): Promise<HubMemberUsageReading> => {
        const key = String(member.memberId);
        const grant = direct.get(key);
        const host = {
          memberId: member.memberId,
          name: member.name,
          ...(grant ? { through: "direct" as const } : {}),
        };
        // A refusal invalidates all outstanding requests against this same
        // cache entry. A later approval starts with no prior reading.
        const previous = this.#usageCache.get(key);
        const cache: UsageCacheEntry =
          previous &&
          previous.identityKeyFingerprint === member.identityKeyFingerprint &&
          previous.directVersion === grant?.version
            ? previous
            : {
                identityKeyFingerprint: member.identityKeyFingerprint,
                directVersion: grant?.version,
              };
        this.#usageCache.set(key, cache);
        checked.set(key, cache);
        const valid = () => this.#usageCache.get(key) === cache && current(key);
        const stale = (): HubMemberUsageReading =>
          !valid() || !cache.reading
            ? { ...host, freshness: "unavailable" }
            : { ...host, freshness: "stale", ...cache.reading };
        const origin =
          grant?.origin ??
          hub?.members.find((record) => String(record.memberId) === key)?.listenerOrigin ??
          memberOrigin(member);
        if (origin === undefined) return stale();
        const answer = await sendHubLinkRequest({
          transport: this.#options.transport,
          target: {
            origin,
            pin: listenerPinFromDigest(member.listenerPin),
            ...(grant?.routes ? { routes: grant.routes } : {}),
            current: valid,
          },
          signHostPayload: identity.signing.signHostPayload,
          senderMemberId: String(hubMemberId(identity)),
          recipientMemberId: key,
          ...(grant ? { headers: { [HUB_PEER_KEY_HEADER]: identity.signing.hostPublicKey } } : {}),
          method: "GET",
          path: grant ? "/api/computers/usage" : "/api/hub/usage",
          maxResponseBytes: 524_288,
          now: this.#options.now(),
        });
        if (answer.status !== "answered") {
          if (!answer.transportRefused) return stale();
          // Never show a private cache for a route that failed listener verification.
          if (valid()) this.#usageCache.delete(key);
          return { ...host, freshness: "unavailable" };
        }
        if (answer.response.status === 401 || answer.response.status === 403) {
          if (valid()) this.#usageCache.delete(key);
          return { ...host, freshness: "refused" };
        }
        if (!answer.response.ok) return stale();
        try {
          const body = (await answer.response.json()) as {
            readonly limits?: unknown;
            readonly providers?: unknown;
          };
          const limits = encodeProviderUsageLimitsSnapshot(
            decodeProviderUsageLimitsSnapshot(body.limits),
          );
          const providers = parseUsageProviders(body.providers);
          if (!valid()) return { ...host, freshness: "refused" };
          cache.reading = { limits, providers };
          grant?.used();
          return { ...host, freshness: "ready", limits, providers };
        } catch {
          return stale();
        }
      }),
    );
    // A fast computer's grant can disappear while another is still answering.
    const members = readings.filter(
      (item) =>
        current(item.memberId) &&
        (item.limits === undefined ||
          this.#usageCache.get(item.memberId) === checked.get(item.memberId)),
    );
    return { status: "read", members };
  }

  /**
   * Sends the roster to the listed members that run a listener the hub can
   * reach, standbys included. A member's origin is the one it joined with, or
   * the one its roster entry names when the hub never held it. Failures are not
   * retried here: a member catches up on its next heartbeat.
   */
  async #publish(
    signed: SignedHubRoster,
    hub: HubSideState,
    recipients: ReadonlyArray<RosterMember>,
    skip: ReadonlyArray<string>,
  ): Promise<void> {
    const identity = this.#options.identity();
    const body = JSON.stringify(encodeSignedHubRoster(signed));
    const targets = recipients.filter(
      (member) =>
        member.role !== "hub" && member.role !== "guest" && !skip.includes(String(member.memberId)),
    );
    await Promise.allSettled(
      targets.map(async (member) => {
        const origin =
          hub.members.find((record) => String(record.memberId) === String(member.memberId))
            ?.listenerOrigin ?? memberOrigin(member);
        if (origin === undefined) return;
        await sendHubLinkRequest({
          transport: this.#options.transport,
          target: { origin, pin: listenerPinFromDigest(member.listenerPin) },
          signHostPayload: identity.signing.signHostPayload,
          senderMemberId: String(hubMemberId(identity)),
          recipientMemberId: String(member.memberId),
          method: "PUT",
          path: "/api/hub/roster",
          body,
          now: this.#options.now(),
        });
      }),
    );
  }

  #memberAlert(member: RosterMember, raisedAt: UtcTimestamp): NewMemberAlert {
    const privateAddress = newDevicePrivateAddress(member.addresses);
    return {
      alertId: decodeAlertId(randomUUID()),
      memberId: member.memberId,
      name: member.name,
      role: member.role,
      identityKeyFingerprint: member.identityKeyFingerprint,
      raisedAt,
      ...(privateAddress === undefined ? {} : { privateAddress }),
    };
  }

  #hubMember(
    identity: HubHostIdentity,
    reading: Extract<ReturnType<typeof readPrivateListener>, { readonly status: "private" }>,
  ): RosterMember {
    return {
      memberId: hubMemberId(identity),
      name: identity.displayName,
      role: "hub",
      identityKeyFingerprint: identity.signing.hostKeyFingerprint,
      listenerPin: reading.pinDigest,
      privateNames: reading.privateNames,
      addresses: reading.addresses,
      ...(reading.port === undefined ? {} : { listenerPort: reading.port }),
      owner: false,
    };
  }

  #sign(roster: SignedHubRoster["roster"]): SignedHubRoster {
    const identity = this.#options.identity();
    const signer = this.#options.rosterKey.signer();
    return {
      roster,
      signedBy: { kind: "hub", memberId: hubMemberId(identity) },
      signature: signer.sign(hubRosterSigningPayload(roster)),
    };
  }
}

function parseUsageProviders(value: unknown): ReadonlyArray<HubMemberUsageProvider> {
  if (!Array.isArray(value)) return [];
  const providers: HubMemberUsageProvider[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as {
      readonly id?: unknown;
      readonly displayName?: unknown;
      readonly driverKind?: unknown;
    };
    if (typeof record.id !== "string" || typeof record.displayName !== "string") continue;
    try {
      const driverKind = decodeDriverKind(record.driverKind);
      providers.push({ id: record.id, displayName: record.displayName, driverKind });
    } catch {
      continue;
    }
  }
  return providers;
}
