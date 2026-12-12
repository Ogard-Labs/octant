// The spoke side of a hub: joining one, the hub grant, leaving, and what a
// request from the hub may do here. Only this host, through its loopback
// administration channel, joins, leaves, or changes the grant. The hub is a
// principal of kind `hub` whose authority is exactly that grant; it never
// carries a window's authority and never answers an approval.

import { randomUUID } from "node:crypto";
import {
  HubMemberId as HubMemberIdSchema,
  NewMemberAlertId,
  UtcTimestamp,
  decodeHubHeartbeatResponse,
  decodeHubJoinResponse,
  type AuditActingPrincipal,
  type HubGrant,
  type HubFollowReason,
  type HubGrantItem,
  type HeldMember,
  type HubGuestAdmissionRequest,
  type HubJoinRequest,
  type HubJoinResponse,
  type HubMemberId,
  type HubPrincipal,
  type PeerPrincipal,
  type HubSpokeStatus,
  type HubWindowComputers,
  type HubWindowGuestRequest,
  type HubWindowNoteAnswer,
  type HubWindowNoteRequest,
  type OwnerWindowAcceptance,
  type NewMemberAlert,
  type NewMemberConfirmation,
  type OwnerCandidate,
  type OwnerListEntry,
  type PeerGrant,
  type PeerReadThreadsDepth,
  type ProjectId,
  ProjectId as ProjectIdSchema,
  type WorkAccess,
  type RosterMember,
  type SignedHubRoster,
} from "@octant/contracts";
import {
  type MemberLoadLevel,
  admitNewMember,
  authorizeHubRequest,
  authorizePeer,
  decideHubFollow,
  decideRosterReplacement,
  defaultHubGrant,
  evaluateDeviceRegistration,
  fullMemberPeerGrant,
  holdsOnlyStatusGrant,
  hubRosterSigningPayload,
  introduceGuests,
  newDevicePrivateAddress,
  newMemberConfirmationSigningPayload,
  ownerDeviceActsAsPerson,
  peerGrantReadThreadsScope,
  peerGrantThreadActionLevel,
  peerGrantThreadActionProjects,
  withEarlierFullMemberItems,
  peerGrantLevel,
  peerGrantThreadLevel,
  reconcileHeldGrants,
  rosterMemberWebOrigin,
  type AuthorizedPeer,
  type EffectiveReadThreadsScope,
  type HubFollowDecision,
  type NewMemberAdmission,
  type RosterReplacement,
} from "@octant/domain";
import { Option, Schema } from "effect";
import type { PrivateListenerHostStatus } from "../remote/privateListenerLifecycleController";
import { listenerPinFromDigest, publicKeyFingerprint, verifySignature } from "./hubCrypto";
import { HUB_PEER_KEY_HEADER, HubLinkVerifier, sendHubLinkRequest } from "./hubLink";
import { openHubPairing, type HubPairingRefusal, type HubPairingSession } from "./hubPairing";
import { readHubWindowNote, sameOwnerWindow, signHubWindowNote } from "./hubWindowNote";
import type { HubHostIdentity } from "./hubService";
import type { HostOwnerRecord, HubLinkState, HubState, HubStatePort } from "./hubStateStore";
import { memberOrigin, windowComputersFrom } from "./memberOrigin";
import {
  addOwnerRecords,
  ownerEntries,
  ownerListView,
  readRosterOwners,
  withOwnerUnlockRequirement,
  withoutOwner,
  type OwnerCandidateView,
  type OwnerChange,
  type OwnerKeyMismatch,
} from "./ownerRecords";
import { verifyOwnerAssertion } from "./ownerUnlock";
import type { HubTransport } from "./pinnedHubTransport";
import { originIsPrivate, readPrivateListener } from "./privateListenerReading";

const decodeMemberId = Schema.decodeUnknownSync(HubMemberIdSchema);
const decodeAlertId = Schema.decodeUnknownSync(NewMemberAlertId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
export type NewHubRefusal =
  | "not-a-spoke"
  | "hub-revoked"
  | "not-a-named-standby"
  | "hub-unreachable"
  | "hub-answer-invalid"
  | "roster-not-newer";

type HubFollowRefusal = Extract<HubFollowDecision, { status: "refused" }>["kind"];

/** Alerts a spoke keeps; the oldest go first once a person leaves them undismissed. */
const MAX_ALERTS = 64;

/**
 * Whether a paired device can still sign in: `expired` once its inactivity or
 * absolute window has passed, `unknown` when this host holds no such device.
 */
export type SpokeDeviceLifecycle = "active" | "expired" | "revoked" | "unknown";

/** What the spoke needs of its own device pairing to admit and drop a guest. */
export interface SpokeDevicePort {
  readonly admitIntroducedDevice: (input: {
    readonly devicePublicKey: string;
    readonly deviceLabel: string;
    readonly origin: string;
    readonly sourceClass: "lan-private" | "tailscale";
  }) => { readonly deviceId: string };
  readonly deviceLifecycle: (deviceId: string, now: number) => SpokeDeviceLifecycle;
  /** The listener origin a device was registered at; it signs in only there. */
  readonly deviceOrigin: (deviceId: string) => string | undefined;
  readonly revokeDevice: (deviceId: string) => void;
  /** False for a device that is revoked, expired, or not held here. */
  readonly deviceActive: (deviceId: string) => boolean;
  /** Ends these devices' open sessions because Act was withdrawn; each stays registered. */
  readonly endActSessions: (deviceIds: ReadonlyArray<string>) => void;
  /** The key of the device registration this host made, by fingerprint. */
  readonly deviceKeyFingerprint: (deviceId: string) => string | undefined;
  /** Ends these devices' open sessions because they stopped acting as the person here; each stays registered. */
  readonly endOwnerSessions: (deviceIds: ReadonlyArray<string>) => void;
}

/** Reads one device's lifecycle from the host's device list under the pairing's own expiry policy. */
export function deviceLifecycleAt(
  devices: ReadonlyArray<{
    readonly deviceId: string;
    readonly state: "active" | "revoked" | "expired";
    readonly expiresAt: string;
  }>,
  deviceId: string,
  now: number,
): SpokeDeviceLifecycle {
  const device = devices.find((entry) => entry.deviceId === deviceId);
  if (device === undefined) return "unknown";
  if (device.state === "revoked") return "revoked";
  const verdict = evaluateDeviceRegistration({
    state: device.state,
    now,
    expiresAt: Date.parse(device.expiresAt),
  });
  return verdict.kind === "active" ? "active" : "expired";
}

export type GuestAdmission =
  | { readonly status: "admitted"; readonly spokeMemberId: HubMemberId; readonly deviceId: string }
  | {
      readonly status: "refused";
      readonly kind:
        | "not-a-spoke"
        | "hub-revoked"
        | "missing"
        | "malformed"
        | "stale"
        | "unknown-sender"
        | "signature-invalid"
        | "replayed"
        | "not-in-roster"
        | "key-mismatch"
        | "guest-not-accepted"
        | "guest-not-confirmed"
        | "listener-not-running"
        | "listener-not-private"
        | "listener-has-no-pin"
        | "devices-unavailable"
        | "device-revoked";
    };

/** A raw key signs the confirmation text; a passkey answers it as a WebAuthn challenge, as for an unlock. */
function confirmationSignatureHolds(
  confirmation: NewMemberConfirmation,
  unlockPublicKey: string,
): boolean {
  const payload = newMemberConfirmationSigningPayload(confirmation);
  if ("authenticatorData" in confirmation) {
    return (
      verifyOwnerAssertion({ payload, assertion: confirmation, unlockPublicKey }).status === "fresh"
    );
  }
  return verifySignature({
    payload,
    signature: confirmation.signature,
    publicKey: unlockPublicKey,
  });
}

const publicKeyPem = (publicKey: string): string => {
  const body = Buffer.from(publicKey, "base64url").toString("base64");
  return `-----BEGIN PUBLIC KEY-----\n${body.match(/.{1,64}/g)?.join("\n") ?? body}\n-----END PUBLIC KEY-----`;
};

export interface SpokeLinkOptions {
  readonly state: HubStatePort;
  readonly identity: () => HubHostIdentity;
  readonly listener: () => PrivateListenerHostStatus;
  readonly transport: HubTransport;
  /** The paired devices of this host, which an introduced guest becomes one of. */
  readonly devices: () => SpokeDevicePort | undefined;
  readonly record: (change: {
    readonly change:
      | "joined-hub"
      | "left-hub"
      | "hub-grant-changed"
      | "roster-accepted"
      | "guest-admitted"
      | "guest-dropped"
      | "owner-added"
      | "owner-removed"
      | "owner-unlock-required-on"
      | "owner-unlock-required-off"
      | "owner-window-accepted"
      | "new-member-alerted"
      | "new-member-confirmed"
      | "new-member-removed"
      | "alert-dismissed"
      | "confirm-new-members-changed"
      | "new-hub-accepted"
      | "peer-read-threads-changed"
      | "peer-thread-actions-changed"
      | "peer-grant-level-changed";
    readonly actingPrincipal: AuditActingPrincipal;
    readonly memberId?: HubMemberId;
    readonly sequence?: number;
    readonly items?: ReadonlyArray<HubGrantItem>;
    readonly followReason?: HubFollowReason;
  }) => void;
  readonly serverBuildVersion: string;
  /** What the spoke's status read says about placing work here: its load, and whether it takes delegated work. */
  readonly placement?: {
    readonly load: () => MemberLoadLevel;
    readonly accepting: () => boolean;
  };
  readonly now: () => number;
}

export type JoinStartOutcome =
  | {
      readonly status: "awaiting-approval";
      readonly hubName: string;
      readonly hubKeyFingerprint: string;
      readonly comparisonCode: string;
    }
  | {
      readonly status: "refused";
      readonly kind:
        | HubPairingRefusal
        | "already-joined"
        | "listener-not-running"
        | "listener-not-private"
        | "listener-has-no-pin"
        | "hub-unreachable";
    };

export type JoinFinishOutcome =
  | { readonly status: "awaiting-approval" }
  | { readonly status: "joined"; readonly rosterSequence: number; readonly grant: HubGrant }
  | {
      readonly status: "refused";
      readonly kind:
        | "no-join-in-progress"
        | "hub-declined"
        | "hub-unreachable"
        | "hub-refused-join"
        | "hub-answer-invalid";
    };

export type SpokeLinkStatus =
  | { readonly membership: "none" }
  | {
      readonly membership: "member" | "removed";
      readonly hub: { readonly memberId: HubMemberId; readonly name: string };
      readonly grant: HubGrant;
      readonly roster: SignedHubRoster;
      /** The roster members this host accepted: the ones it gave a peer grant, so a guest among them may knock. */
      readonly acceptedMemberIds: ReadonlyArray<string>;
      /** Active per-member `readThreads` grants (matching the member's current key fingerprint). */
      readonly peerReadThreads: ReadonlyArray<{
        readonly memberId: HubMemberId;
        readonly projects: "all" | ReadonlyArray<ProjectId>;
        readonly depth: PeerReadThreadsDepth;
      }>;
      /**
       * Each full member's Start and steer threads here: the Projects its
       * agents may act in (none when off), the level they act at, and the
       * Projects where that is Full access.
       */
      readonly peerThreadActions: ReadonlyArray<{
        readonly memberId: HubMemberId;
        readonly projects: "all" | ReadonlyArray<ProjectId>;
        readonly level: "plan" | "approval-gated" | "auto-accept-edits" | "auto";
        readonly fullAccess?: "all" | ReadonlyArray<ProjectId>;
      }>;
      /** This host's own owner list, by name and fingerprint. */
      readonly owners: ReadonlyArray<OwnerListEntry>;
      /** Roster members that list an unlock key and are not on the owner list: a window confirms each by name and both fingerprints. */
      readonly ownerCandidates: ReadonlyArray<OwnerCandidateView>;
      /** Owners whose roster entry lists a different unlock key than the one this host confirmed; the list is unchanged. */
      readonly ownerKeyMismatches: ReadonlyArray<OwnerKeyMismatch>;
      readonly confirmNewMembers: boolean;
      /** Members this host holds status-only until a window or an owner's signed unlock confirms them. */
      readonly awaitingConfirmation: ReadonlyArray<string>;
      readonly heldMembers: ReadonlyArray<HeldMember>;
      readonly alerts: ReadonlyArray<NewMemberAlert>;
      /** `standby` means the held roster is one a standby signed while the hub was unreachable. */
      readonly rosterSignedBy: "hub" | "standby";
      /** The latest hub-signed roster this computer holds names it a standby, so its own window may promote it. */
      readonly namedStandby: boolean;
      /** Set while this host, a named standby, stands in for a hub it cannot reach. */
      readonly standIn?: {
        readonly startedAt: number;
        readonly baseSequence: number;
        readonly added: number;
        readonly removed: number;
      };
    };

export type SpokeOwnerContext = {
  readonly roster: SignedHubRoster["roster"];
  readonly owners: ReadonlyArray<HostOwnerRecord>;
  readonly grant: HubGrant;
  readonly hubMemberId: HubMemberId;
  /** Members whose paired device on this host is revoked or unknown: they hold no owner powers here. */
  readonly inactiveDeviceMemberIds: ReadonlyArray<string>;
  /** Rises with every owner added or removed since this process started, so an open unlock session ends even when the list ends up as it was. */
  readonly ownerListRevision: number;
  /** Owner computers whose desktop window acts here as the person now. */
  readonly windowsActingAsPerson: ReadonlyArray<string>;
};

export type MemberConfirmation =
  | { readonly status: "confirmed"; readonly memberId: HubMemberId }
  | {
      readonly status: "refused";
      readonly kind:
        | "not-a-spoke"
        | "hub-revoked"
        | "not-awaiting-confirmation"
        | "confirmation-invalid";
      readonly reason?: string;
    };

export type AlertOutcome =
  | { readonly status: "dismissed" | "removed"; readonly alertId: string }
  | {
      readonly status: "refused";
      readonly kind: "not-a-spoke" | "hub-revoked" | "no-such-alert";
    };

export type HubRequestOutcome =
  | { readonly status: "hub"; readonly principal: HubPrincipal }
  | {
      readonly status: "refused";
      readonly kind:
        | "not-a-spoke"
        | "hub-revoked"
        | "missing"
        | "malformed"
        | "stale"
        | "unknown-sender"
        | "signature-invalid"
        | "replayed";
    };

export type MemberRequestOutcome =
  | {
      readonly status: "member";
      readonly principal: PeerPrincipal | HubPrincipal;
      readonly member: RosterMember;
      readonly grant: PeerGrant | undefined;
      readonly readThreads: EffectiveReadThreadsScope | undefined;
      readonly selfMemberId: HubMemberId;
    }
  | {
      readonly status: "refused";
      readonly kind:
        | "not-a-spoke"
        | "hub-revoked"
        | "missing"
        | "malformed"
        | "stale"
        | "unknown-sender"
        | "key-mismatch"
        | "signature-invalid"
        | "replayed"
        | "not-in-roster"
        | "guest-not-allowed";
    };

export type PeerReadThreadsOutcome =
  | {
      readonly status: "changed";
      readonly memberId: HubMemberId;
      readonly readThreads: {
        readonly projects: "all" | ReadonlyArray<ProjectId>;
        readonly depth: PeerReadThreadsDepth;
      } | null;
    }
  | {
      readonly status: "refused";
      readonly kind:
        | "not-a-spoke"
        | "hub-revoked"
        | "not-in-roster"
        | "guest-not-allowed"
        | "awaiting-confirmation";
    };

export type PeerGrantItemOutcome =
  | { readonly status: "changed"; readonly memberId: HubMemberId }
  | {
      readonly status: "refused";
      readonly kind:
        | "not-a-spoke"
        | "hub-revoked"
        | "not-in-roster"
        | "guest-not-allowed"
        | "awaiting-confirmation"
        | "no-delegation";
    };

export type PeerRequestOutcome =
  | {
      readonly status: "peer";
      readonly principal: PeerPrincipal;
      readonly peer: AuthorizedPeer;
      /** This host's own member id, which a result it returns names as its source. */
      readonly selfMemberId: HubMemberId;
    }
  | {
      readonly status: "refused";
      readonly kind:
        | "not-a-spoke"
        | "hub-revoked"
        | "missing"
        | "malformed"
        | "stale"
        | "unknown-sender"
        | "key-mismatch"
        | "signature-invalid"
        | "replayed"
        | "not-in-roster"
        | "hub-cannot-delegate"
        | "no-peer-grant";
    };

export type MemberTarget =
  | { readonly status: "member"; readonly self: HubMemberId; readonly member: RosterMember }
  | {
      readonly status: "refused";
      readonly kind: "not-a-spoke" | "hub-revoked" | "not-in-roster";
    };

export type RosterReceipt =
  | { readonly status: "accepted"; readonly sequence: number; readonly removed: boolean }
  | {
      readonly status: "refused";
      readonly kind:
        | Extract<RosterReplacement, { readonly status: "refused" }>["kind"]
        | "no-hub-grant"
        | "item-not-granted"
        | "standby-not-granted"
        | "not-a-spoke"
        | "hub-revoked";
    };

/** Who sent a roster: the hub, or a named standby that presents the identity key its roster entry fingerprints. */
export type RosterSenderOutcome =
  | { readonly status: "hub"; readonly principal: HubPrincipal }
  | { readonly status: "standby"; readonly memberId: HubMemberId }
  | {
      readonly status: "refused";
      readonly kind:
        | "not-a-spoke"
        | "hub-revoked"
        | "missing"
        | "malformed"
        | "stale"
        | "unknown-sender"
        | "signature-invalid"
        | "replayed"
        | "not-a-named-standby"
        | "key-mismatch";
    };

/** The latest hub-signed roster this spoke holds: the one it holds, or the one that named the standby that signed it. */
export function hubSignedAnchor(link: HubLinkState): SignedHubRoster | undefined {
  return link.roster.signedBy.kind === "hub" ? link.roster : link.hubSignedRoster;
}

interface PendingJoin {
  readonly session: HubPairingSession;
  readonly ownListener: Extract<
    ReturnType<typeof readPrivateListener>,
    { readonly status: "private" }
  >;
}

export class SpokeLinkService {
  readonly #options: SpokeLinkOptions;
  #ownerListRevision = 0;
  readonly #verifier: HubLinkVerifier;
  #pending: PendingJoin | undefined;
  /**
   * The desktop window the hub last confirmed this computer introduced, by
   * member id and key fingerprint. Only it gets a note: the roster lists other
   * guests too (another member's window, a phone that joined), and a note for
   * one of them would make an outsider's device act as the person on every
   * host that lists this computer as an owner. Held in memory: the window
   * introduces itself before every round of asks, so a restart costs notes only
   * until the hub next answers.
   */
  #ownWindow: { readonly memberId: string; readonly keyFingerprint: string } | undefined;

  constructor(options: SpokeLinkOptions) {
    this.#options = options;
    this.#verifier = new HubLinkVerifier({ now: options.now });
  }

  status(): SpokeLinkStatus {
    this.settlePendingRevocations();
    const link = this.#options.state.load().link;
    if (link === undefined) return { membership: "none" };
    return {
      membership: link.removed === true ? "removed" : "member",
      hub: { memberId: link.hubMemberId, name: link.hubName },
      grant: link.grant,
      roster: link.roster,
      acceptedMemberIds: link.peerGrants.map((grant) => String(grant.memberId)),
      peerReadThreads: link.peerGrants.flatMap((grant) => {
        const member = link.roster.roster.members.find(
          (entry) => String(entry.memberId) === String(grant.memberId),
        );
        if (member === undefined) return [];
        const scope = peerGrantReadThreadsScope({ member, grant });
        return scope === undefined
          ? []
          : [{ memberId: member.memberId, projects: scope.projects, depth: scope.depth }];
      }),
      peerThreadActions: link.peerGrants.flatMap((grant) => {
        const member = link.roster.roster.members.find(
          (entry) => String(entry.memberId) === String(grant.memberId),
        );
        if (member === undefined || member.role === "guest" || holdsOnlyStatusGrant(grant)) {
          return [];
        }
        const delegation = grant.delegation;
        const actions = grant.threadActions;
        const fullAccess = delegation === undefined ? actions?.fullAccess : delegation.fullAccess;
        return [
          {
            memberId: member.memberId,
            projects: peerGrantThreadActionProjects({ member, grant }) ?? [],
            level:
              (delegation === undefined ? actions?.level : delegation.posture) ?? "approval-gated",
            ...(fullAccess === undefined ? {} : { fullAccess: fullAccess.projects }),
          },
        ];
      }),
      owners: ownerListView(link.owners ?? [], this.#ownersWithActingWindow(link)),
      ...(link.removed === true
        ? { ownerCandidates: [], ownerKeyMismatches: [] }
        : this.#rosterOwners(link)),
      confirmNewMembers: link.confirmNewMembers === true,
      awaitingConfirmation: link.peerGrants
        .filter(holdsOnlyStatusGrant)
        .map((grant) => String(grant.memberId)),
      heldMembers: this.heldMembers(),
      alerts: link.alerts ?? [],
      rosterSignedBy: link.roster.signedBy.kind,
      namedStandby:
        link.removed !== true &&
        (hubSignedAnchor(link)?.roster.members.some(
          (member) =>
            member.role === "standby-hub" && String(member.memberId) === String(link.selfMemberId),
        ) ??
          false),
      ...(link.standIn === undefined
        ? {}
        : {
            standIn: {
              startedAt: link.standIn.startedAt,
              baseSequence: link.standIn.baseSequence,
              added: link.standIn.added.length,
              removed: link.standIn.removed.length,
            },
          }),
    };
  }

  /**
   * The members this host holds status-only under Confirm new members: the ones
   * its window, or an owner device with a fresh unlock, may confirm.
   */
  heldMembers(): ReadonlyArray<HeldMember> {
    const link = this.#options.state.load().link;
    if (link === undefined || link.removed === true) return [];
    return link.roster.roster.members
      .filter((member) =>
        link.peerGrants.some(
          (grant) =>
            String(grant.memberId) === String(member.memberId) && holdsOnlyStatusGrant(grant),
        ),
      )
      .map(({ memberId, name, role, identityKeyFingerprint }) => ({
        memberId,
        name,
        role,
        identityKeyFingerprint,
      }));
  }

  /** Owners the held roster lists a key for: ones to confirm, and ones whose listed key changed since this host confirmed them. */
  #rosterOwners(link: HubLinkState): {
    readonly ownerCandidates: ReadonlyArray<OwnerCandidateView>;
    readonly ownerKeyMismatches: ReadonlyArray<OwnerKeyMismatch>;
  } {
    const read = readRosterOwners({
      roster: link.roster.roster,
      selfMemberId: String(link.selfMemberId),
      owners: link.owners ?? [],
      rejectedMemberIds: link.rejectedMemberIds ?? [],
    });
    return { ownerCandidates: read.candidates, ownerKeyMismatches: read.mismatches };
  }

  /**
   * The origin the hub's own web app is served at, from the roster this spoke
   * holds. A browser guest on that page may make the few signed requests the
   * route policy lists to this spoke directly; no other origin may.
   */
  hubWebOrigin(): string | undefined {
    const link = this.#options.state.load().link;
    if (link === undefined || link.removed === true || link.leaving === true) return undefined;
    const hub = link.roster.roster.members.find(
      (member) => String(member.memberId) === String(link.hubMemberId),
    );
    return hub === undefined ? undefined : rosterMemberWebOrigin(hub);
  }

  /** What the owner routes check a request against; absent when this host is not a member of a hub. */
  ownerContext(): SpokeOwnerContext | undefined {
    const link = this.#options.state.load().link;
    if (link === undefined || link.removed === true) return undefined;
    return {
      roster: link.roster.roster,
      owners: link.owners ?? [],
      grant: link.grant,
      hubMemberId: link.hubMemberId,
      // Only a guest holds a paired device on a spoke; a failed lookup counts as inactive.
      inactiveDeviceMemberIds: (link.guestDevices ?? [])
        .filter((entry) => this.#options.devices()?.deviceActive(entry.deviceId) !== true)
        .map((entry) => String(entry.memberId)),
      ownerListRevision: this.#ownerListRevision,
      windowsActingAsPerson: this.#ownersWithActingWindow(link),
    };
  }

  /**
   * The paired devices this spoke made for guests on its owner list: the
   * phones that can confirm a move held here. A guest's device on a spoke is
   * the only pairing a hub member holds here, so a phone paired some other way
   * is never an owner device.
   */
  ownerDeviceIds(): ReadonlyArray<string> {
    const link = this.#options.state.load().link;
    if (link === undefined || link.removed === true) return [];
    const owners = new Set((link.owners ?? []).map((owner) => String(owner.memberId)));
    return (link.guestDevices ?? [])
      .filter((entry) => owners.has(String(entry.memberId)))
      .map((entry) => entry.deviceId);
  }

  /**
   * Whether a device this spoke made for a roster guest acts here as the
   * spoke's own person: an owner on this spoke's list, with the key the
   * registration holds, while Owners is ticked and no unlock is required of
   * it. Read from the held state at each asking, so removing the owner,
   * unticking Owners or a roster that drops the member ends it at the next
   * request.
   */
  ownerDeviceActsAsPerson(deviceId: string): boolean {
    const link = this.#options.state.load().link;
    if (link === undefined || link.removed === true) return false;
    return this.#actsAsPerson(link, deviceId);
  }

  #actsAsPerson(link: HubLinkState, deviceId: string): boolean {
    const guest = (link.guestDevices ?? []).find((entry) => entry.deviceId === deviceId);
    if (guest === undefined) return false;
    const identityKeyFingerprint = this.#options.devices()?.deviceKeyFingerprint(deviceId);
    if (identityKeyFingerprint === undefined) return false;
    return ownerDeviceActsAsPerson({
      host: "spoke",
      grant: link.grant,
      owners: ownerEntries(link.owners ?? []),
      roster: link.roster.roster,
      memberId: guest.memberId,
      identityKeyFingerprint,
      // A desktop window is judged for the computer that signed its note.
      ...(guest.ownerWindow === undefined ? {} : { window: guest.ownerWindow }),
    });
  }

  /** The owner computers whose desktop window acts here as the person now. */
  #ownersWithActingWindow(link: HubLinkState): ReadonlyArray<string> {
    if (link.removed === true) return [];
    return (link.guestDevices ?? []).flatMap((entry) =>
      entry.ownerWindow !== undefined && this.#actsAsPerson(link, entry.deviceId)
        ? [String(entry.ownerWindow.computerMemberId)]
        : [],
    );
  }

  /**
   * Ends what a device had open as the person once a change here took that
   * standing away, as unticking Act does for what was opened under Act: a
   * session must not outlive the rule it was opened under. The device stays
   * paired and signs in again under the rules it has now.
   */
  #endLostOwnerStanding(before: HubLinkState): void {
    const after = this.#options.state.load().link;
    const lost = (before.guestDevices ?? [])
      .map((entry) => entry.deviceId)
      .filter(
        (deviceId) =>
          this.#actsAsPerson(before, deviceId) &&
          (after === undefined || after.removed === true || !this.#actsAsPerson(after, deviceId)),
      );
    if (lost.length > 0) this.#options.devices()?.endOwnerSessions(lost);
  }

  /**
   * Sets whether one owner device must unlock for each action here; the caller
   * has checked who may ask. Off, the default, the device acts as the person.
   */
  setOwnerRequiresUnlock(
    memberId: string,
    required: boolean,
    principal: AuditActingPrincipal,
  ): OwnerChange {
    const state = this.#options.state.load();
    const link = state.link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    const owners = withOwnerUnlockRequirement(link.owners ?? [], memberId, required);
    const target = owners?.find((owner) => String(owner.memberId) === memberId);
    if (owners === undefined || target === undefined) {
      return { status: "refused", kind: "not-an-owner", memberId };
    }
    this.#options.state.save({ ...state, link: { ...link, owners } });
    this.#options.record({
      change: required ? "owner-unlock-required-on" : "owner-unlock-required-off",
      actingPrincipal: principal,
      memberId: target.memberId,
    });
    this.#endLostOwnerStanding(link);
    return {
      status: "changed",
      owners: ownerListView(owners, this.#ownersWithActingWindow({ ...link, owners })),
    };
  }

  /** Adds devices to this spoke's owner list; the caller has checked who may ask. */
  addOwners(
    candidates: ReadonlyArray<OwnerCandidate>,
    principal: AuditActingPrincipal,
  ): OwnerChange {
    const state = this.#options.state.load();
    const link = state.link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    const added = addOwnerRecords({
      roster: link.roster.roster,
      selfMemberId: String(link.selfMemberId),
      owners: link.owners ?? [],
      candidates,
    });
    if (added.status === "refused") return added;
    this.#options.state.save({ ...state, link: { ...link, owners: added.owners } });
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
        this.#ownersWithActingWindow({ ...link, owners: added.owners }),
      ),
    };
  }

  removeOwner(memberId: string, principal: AuditActingPrincipal): OwnerChange {
    const state = this.#options.state.load();
    const link = state.link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    const owners = link.owners ?? [];
    const target = owners.find((owner) => String(owner.memberId) === memberId);
    if (target === undefined) return { status: "refused", kind: "not-an-owner", memberId };
    const remaining = withoutOwner(owners, memberId);
    this.#options.state.save({ ...state, link: { ...link, owners: remaining } });
    this.#ownerListRevision += 1;
    this.#options.record({
      change: "owner-removed",
      actingPrincipal: principal,
      memberId: target.memberId,
    });
    this.#endLostOwnerStanding(link);
    return {
      status: "changed",
      owners: ownerListView(
        remaining,
        this.#ownersWithActingWindow({ ...link, owners: remaining }),
      ),
    };
  }

  /** Confirm new members is this spoke's own setting, off by default. */
  setConfirmNewMembers(
    enabled: boolean,
    principal: AuditActingPrincipal,
  ):
    | { readonly status: "changed"; readonly enabled: boolean }
    | { readonly status: "refused"; readonly kind: "not-a-spoke" | "hub-revoked" } {
    const state = this.#options.state.load();
    const link = state.link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    const { confirmNewMembers: _previous, ...rest } = link;
    this.#options.state.save({
      ...state,
      link: enabled ? { ...rest, confirmNewMembers: true } : rest,
    });
    this.#options.record({
      change: "confirm-new-members-changed",
      actingPrincipal: principal,
      memberId: link.hubMemberId,
    });
    return { status: "changed", enabled };
  }

  /** A window on this spoke confirms a member it holds status-only. */
  confirmMemberFromWindow(memberId: string, principal: AuditActingPrincipal): MemberConfirmation {
    return this.#confirm(memberId, principal, (member) => ({
      status: "full-member",
      grant: fullMemberPeerGrant(member),
    }));
  }

  /**
   * An owner device confirms a member with a `NewMemberConfirmation` signed by
   * its unlock key. The owner must be on this spoke's own list and the
   * signature must verify against the unlock key recorded there; the hub holds
   * neither, so it cannot produce one.
   */
  confirmMemberByOwner(
    confirmation: NewMemberConfirmation,
    principal: AuditActingPrincipal,
  ): MemberConfirmation {
    const link = this.#options.state.load().link;
    const owners = link?.owners ?? [];
    const owner = owners.find(
      (entry) => String(entry.memberId) === String(confirmation.confirmedBy),
    );
    const signatureVerified =
      owner !== undefined && confirmationSignatureHolds(confirmation, owner.unlockPublicKey);
    return this.#confirm(String(confirmation.memberId), principal, (member) =>
      admitNewMember({
        spokeId: link?.selfMemberId ?? confirmation.spokeId,
        member,
        confirmNewMembers: true,
        owners: ownerEntries(owners),
        confirmation: { confirmation, signatureVerified },
      }),
    );
  }

  #confirm(
    memberId: string,
    principal: AuditActingPrincipal,
    admit: (member: RosterMember) => NewMemberAdmission,
  ): MemberConfirmation {
    const state = this.#options.state.load();
    const link = state.link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    const member = link.roster.roster.members.find((entry) => String(entry.memberId) === memberId);
    const held = link.peerGrants.find((grant) => String(grant.memberId) === memberId);
    if (member === undefined || held === undefined || !holdsOnlyStatusGrant(held)) {
      return { status: "refused", kind: "not-awaiting-confirmation" };
    }
    const admission = admit(member);
    if (admission.status !== "full-member") {
      return {
        status: "refused",
        kind: "confirmation-invalid",
        ...(admission.reason === undefined ? {} : { reason: admission.reason }),
      };
    }
    this.#options.state.save({
      ...state,
      link: {
        ...link,
        peerGrants: link.peerGrants.map((grant) =>
          String(grant.memberId) === memberId ? admission.grant : grant,
        ),
      },
    });
    this.#options.record({
      change: "new-member-confirmed",
      actingPrincipal: principal,
      memberId: member.memberId,
    });
    return { status: "confirmed", memberId: member.memberId };
  }

  /** Dismisses an alert. Owner devices and windows read and dismiss; the hub does neither. */
  dismissAlert(alertId: string, principal: AuditActingPrincipal): AlertOutcome {
    const state = this.#options.state.load();
    const link = state.link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    const alert = link.alerts?.find((entry) => String(entry.alertId) === alertId);
    if (alert === undefined) return { status: "refused", kind: "no-such-alert" };
    this.#options.state.save({
      ...state,
      link: { ...link, alerts: (link.alerts ?? []).filter((entry) => entry !== alert) },
    });
    this.#options.record({
      change: "alert-dismissed",
      actingPrincipal: principal,
      memberId: alert.memberId,
    });
    return { status: "dismissed", alertId };
  }

  /**
   * Remove on an alert: revokes what this spoke gave the member (its peer
   * grant and any paired device) and marks it not accepted, so a later roster
   * that still lists it does not bring it back. Removing the member from the
   * hub's roster needs the hub's own authority and is not done here.
   */
  removeFromAlert(alertId: string, principal: AuditActingPrincipal): AlertOutcome {
    const state = this.#options.state.load();
    const link = state.link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    const alert = link.alerts?.find((entry) => String(entry.alertId) === alertId);
    if (alert === undefined) return { status: "refused", kind: "no-such-alert" };
    this.#endMember(state, link, alert.memberId, principal);
    return { status: "removed", alertId };
  }

  /**
   * An agent forgetting a computer the hub introduced: as Remove on an alert,
   * this spoke ends what it gave the member and keeps it out while the roster
   * lists it. The roster stays the hub's.
   */
  forgetMember(
    memberId: string,
    principal: AuditActingPrincipal,
  ): "forgotten" | "not-a-spoke" | "not-in-roster" {
    const state = this.#options.state.load();
    const link = state.link;
    if (link === undefined || link.removed === true) return "not-a-spoke";
    const member = link.roster.roster.members.find((entry) => String(entry.memberId) === memberId);
    if (
      member === undefined ||
      String(member.memberId) === String(link.selfMemberId) ||
      String(member.memberId) === String(link.hubMemberId)
    ) {
      return "not-in-roster";
    }
    this.#endMember(state, link, member.memberId, principal);
    return "forgotten";
  }

  #endMember(
    state: HubState,
    link: HubLinkState,
    member: HubMemberId,
    principal: AuditActingPrincipal,
  ): void {
    const memberId = String(member);
    const guestDevices = (link.guestDevices ?? []).filter(
      (entry) => String(entry.memberId) === memberId,
    );
    // A spoke that joined during a stand-in holds a paired device recorded on
    // `link.standIn.added` rather than `guestDevices`; revoke it alongside any
    // guest device and mark the member removed for stand-in hand-back.
    const standInDevices = (link.standIn?.added ?? []).filter(
      (entry) => String(entry.member.memberId) === memberId,
    );
    const deviceIds = [
      ...new Set([
        ...guestDevices.map((entry) => entry.deviceId),
        ...standInDevices.map((entry) => entry.deviceId),
      ]),
    ];
    const rejected = link.rejectedMemberIds ?? [];
    this.#options.state.save({
      ...state,
      link: {
        ...link,
        peerGrants: link.peerGrants.filter((grant) => String(grant.memberId) !== memberId),
        guestDevices: (link.guestDevices ?? []).filter(
          (entry) => String(entry.memberId) !== memberId,
        ),
        alerts: (link.alerts ?? []).filter((entry) => String(entry.memberId) !== memberId),
        ...(link.standIn === undefined || standInDevices.length === 0
          ? {}
          : {
              standIn: {
                ...link.standIn,
                removed: link.standIn.removed.some((id) => String(id) === memberId)
                  ? link.standIn.removed
                  : [...link.standIn.removed, member],
              },
            }),
        // A member this spoke refuses loses any owner entry here with it.
        ...(link.owners === undefined ? {} : { owners: withoutOwner(link.owners, memberId) }),
        rejectedMemberIds: rejected.some((id) => String(id) === memberId)
          ? rejected
          : [...rejected, member],
      },
    });
    this.#revokeOrKeepDevices(deviceIds);
    this.#options.record({
      change: "new-member-removed",
      actingPrincipal: principal,
      memberId: member,
    });
  }

  /** The peer grants this spoke has given, which a newer roster or Leave can end. */
  peerGrantCount(): number {
    return this.#options.state.load().link?.peerGrants.length ?? 0;
  }

  /**
   * Sets or clears `PeerGrant.readThreads` for one full member in the roster
   * (another spoke, standby, or the hub), bound to that member's current
   * identity key fingerprint. Changed only on this host.
   */
  setPeerReadThreads(
    input: {
      readonly memberId: string;
      readonly projects: "all" | ReadonlyArray<ProjectId>;
      readonly depth: PeerReadThreadsDepth;
    },
    principal: AuditActingPrincipal,
  ): PeerReadThreadsOutcome {
    const state = this.#options.state.load();
    const link = state.link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    const member = link.roster.roster.members.find(
      (entry) => String(entry.memberId) === input.memberId,
    );
    if (member === undefined || String(member.memberId) === String(link.selfMemberId)) {
      return { status: "refused", kind: "not-in-roster" };
    }
    if (member.role === "guest") return { status: "refused", kind: "guest-not-allowed" };
    const existing = link.peerGrants.find(
      (grant) => String(grant.memberId) === String(member.memberId),
    );
    // A member held status-only under Confirm new members must be confirmed first.
    if (existing !== undefined && holdsOnlyStatusGrant(existing)) {
      return { status: "refused", kind: "awaiting-confirmation" };
    }

    let nextGrants: PeerGrant[];
    let resultScope: {
      readonly projects: "all" | ReadonlyArray<ProjectId>;
      readonly depth: PeerReadThreadsDepth;
    } | null;

    if (input.projects !== "all" && input.projects.length === 0) {
      resultScope = null;
      nextGrants = link.peerGrants.flatMap((grant) => {
        if (String(grant.memberId) !== String(member.memberId)) return [grant];
        const { readThreads: _cleared, ...withoutReadThreads } = withEarlierFullMemberItems(
          grant,
          member,
        );
        // If this grant existed solely for readThreads (e.g. for the hub), drop
        // it completely rather than leaving a status-only entry behind.
        // Otherwise reads stay on the grant as an empty choice, so a grant that
        // otherwise matches the full-member one does not read as on again.
        if (holdsOnlyStatusGrant(withoutReadThreads)) return [];
        return [
          {
            ...withoutReadThreads,
            readThreads: {
              projects: [],
              depth: input.depth,
              identityKeyFingerprint: member.identityKeyFingerprint,
            },
          },
        ];
      });
    } else {
      const projects = input.projects === "all" ? ("all" as const) : [...input.projects];
      const readThreads = {
        projects,
        depth: input.depth,
        identityKeyFingerprint: member.identityKeyFingerprint,
      };
      resultScope = { projects, depth: input.depth };
      if (existing !== undefined) {
        nextGrants = link.peerGrants.map((grant) =>
          String(grant.memberId) === String(member.memberId)
            ? { ...withEarlierFullMemberItems(grant, member), readThreads }
            : grant,
        );
      } else {
        nextGrants = [
          ...link.peerGrants,
          { memberId: member.memberId, readStatus: true, readThreads },
        ];
      }
    }

    this.#options.state.save({
      ...state,
      link: { ...link, peerGrants: nextGrants },
    });
    this.#options.record({
      change: "peer-read-threads-changed",
      actingPrincipal: principal,
      memberId: member.memberId,
    });
    return { status: "changed", memberId: member.memberId, readThreads: resultScope };
  }

  /**
   * Sets Start and steer threads for one full member: every Project, named
   * ones, or none. Stored even when off, so a grant that otherwise matches
   * the full-member one does not read as on again. Changed only on this host.
   */
  setPeerThreadActions(
    input: { readonly memberId: string; readonly projects: "all" | ReadonlyArray<ProjectId> },
    principal: AuditActingPrincipal,
  ): PeerGrantItemOutcome {
    return this.#changePeerGrant(
      input.memberId,
      "peer-thread-actions-changed",
      principal,
      (grant, member) => ({
        ...grant,
        threadActions: {
          projects: input.projects === "all" ? "all" : [...input.projects],
          identityKeyFingerprint: member.identityKeyFingerprint,
        },
      }),
      // This computer keeps no grant for the hub until its person shares
      // something with it, as thread reads do; its agents then act at Ask first.
      { createForHub: true },
    );
  }

  /**
   * The Projects where a member's agents may still start and steer threads
   * here, or undefined when none: read again for every action a thread they
   * started takes, so turning the grant off holds those threads too.
   */
  peerThreadActionProjects(memberId: string): "all" | ReadonlyArray<ProjectId> | undefined {
    const peer = this.#peerOf(memberId);
    return peer === undefined ? undefined : peerGrantThreadActionProjects(peer);
  }

  /**
   * The highest level a member's agents may run threads at in a Project here,
   * or undefined where they may not act there: read again for every action a
   * thread they started takes, so a lowered or ended grant holds it.
   */
  peerThreadActionLevel(memberId: string, projectId: ProjectId): WorkAccess | undefined {
    const peer = this.#peerOf(memberId);
    return peer === undefined ? undefined : peerGrantThreadActionLevel(peer, projectId);
  }

  #peerOf(memberId: string): AuthorizedPeer | undefined {
    const link = this.#options.state.load().link;
    if (link === undefined || link.removed === true) return undefined;
    const member = link.roster.roster.members.find((entry) => String(entry.memberId) === memberId);
    const grant = link.peerGrants.find((entry) => String(entry.memberId) === memberId);
    return member === undefined || grant === undefined ? undefined : { member, grant };
  }

  /**
   * The highest level a member's agents may run a thread at in a Project
   * here, or undefined when this host keeps no grant for that member.
   */
  peerThreadLevel(memberId: string, projectId: string): WorkAccess | undefined {
    const link = this.#options.state.load().link;
    if (link === undefined || link.removed === true) return undefined;
    const grant = link.peerGrants.find((entry) => String(entry.memberId) === memberId);
    const project = Schema.decodeUnknownOption(ProjectIdSchema)(projectId);
    return grant === undefined || Option.isNone(project)
      ? undefined
      : peerGrantThreadLevel(grant, project.value);
  }

  /** The level a member's agents may act at in every Project here, where this host gives it one. */
  peerLevel(memberId: string): WorkAccess | undefined {
    const link = this.#options.state.load().link;
    if (link === undefined || link.removed === true) return undefined;
    const grant = link.peerGrants.find((entry) => String(entry.memberId) === memberId);
    return grant === undefined ? undefined : peerGrantLevel(grant);
  }

  /**
   * Sets the level one full member's agents may run threads at here: Plan,
   * Ask first, Accept edits or Auto, or Full access in named Projects or all
   * of them, recorded as this host's own choice. Changed only on this host.
   */
  setPeerGrantLevel(
    input:
      | {
          readonly memberId: string;
          readonly level: "plan" | "approval-gated" | "auto-accept-edits" | "auto";
        }
      | {
          readonly memberId: string;
          readonly level: "full-access";
          readonly projects: "all" | ReadonlyArray<ProjectId>;
        },
    principal: AuditActingPrincipal,
  ): PeerGrantItemOutcome {
    const self = this.#options.state.load().link?.selfMemberId;
    return this.#changePeerGrant(input.memberId, "peer-grant-level-changed", principal, (grant) => {
      // The level is the delegation item's. A grant without one (the hub's,
      // made when its person turned Start and steer threads on for it) keeps
      // the level on that item instead: setting a level here never hands a
      // member delegation the person never gave.
      if (self === undefined) return "no-delegation";
      // Full access names its Projects and keeps the level below it; any
      // other level replaces the level and ends Full access.
      const fullAccess =
        input.level === "full-access"
          ? {
              chosenBy: self,
              chosenAt: decodeTimestamp(new Date(this.#options.now()).toISOString()),
              projects: input.projects === "all" ? ("all" as const) : [...input.projects],
            }
          : undefined;
      const delegation = grant.delegation;
      if (delegation === undefined) {
        const actions = grant.threadActions;
        if (actions === undefined) return "no-delegation";
        const { fullAccess: _previous, ...rest } = actions;
        return {
          ...grant,
          threadActions:
            input.level === "full-access"
              ? { ...rest, fullAccess }
              : { ...rest, level: input.level },
        };
      }
      const { fullAccess: _previous, ...rest } = delegation;
      return {
        ...grant,
        delegation:
          input.level === "full-access"
            ? { ...rest, fullAccess }
            : { ...rest, posture: input.level },
      };
    });
  }

  #changePeerGrant(
    memberId: string,
    change: "peer-thread-actions-changed" | "peer-grant-level-changed",
    principal: AuditActingPrincipal,
    next: (grant: PeerGrant, member: RosterMember) => PeerGrant | "no-delegation",
    options?: { readonly createForHub?: boolean },
  ): PeerGrantItemOutcome {
    const state = this.#options.state.load();
    const link = state.link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    const member = link.roster.roster.members.find((entry) => String(entry.memberId) === memberId);
    if (member === undefined || String(member.memberId) === String(link.selfMemberId)) {
      return { status: "refused", kind: "not-in-roster" };
    }
    if (member.role === "guest") return { status: "refused", kind: "guest-not-allowed" };
    const stored = link.peerGrants.find(
      (grant) => String(grant.memberId) === String(member.memberId),
    );
    const mayCreate = options?.createForHub === true && member.role === "hub";
    if (stored === undefined ? !mayCreate : holdsOnlyStatusGrant(stored)) {
      return { status: "refused", kind: "awaiting-confirmation" };
    }
    // Items an older grant only reads as on are stored first, so changing one
    // item (the level, say) never turns the others off.
    const updated = next(
      stored === undefined
        ? { memberId: member.memberId, readStatus: true }
        : withEarlierFullMemberItems(stored, member),
      member,
    );
    if (updated === "no-delegation") return { status: "refused", kind: "no-delegation" };
    this.#options.state.save({
      ...state,
      link: {
        ...link,
        peerGrants:
          stored === undefined
            ? [...link.peerGrants, updated]
            : link.peerGrants.map((grant) =>
                String(grant.memberId) === String(member.memberId) ? updated : grant,
              ),
      },
    });
    this.#options.record({ change, actingPrincipal: principal, memberId: member.memberId });
    return { status: "changed", memberId: member.memberId };
  }

  /**
   * Step one of joining: read the join code, reach the hub over a connection
   * held to its pin, and claim the pairing. The person then compares the short
   * code and approves on the hub.
   */
  async startJoin(input: { readonly code: string }): Promise<JoinStartOutcome> {
    const link = this.#options.state.load().link;
    if (link !== undefined && link.removed !== true) {
      return { status: "refused", kind: "already-joined" };
    }
    // The hub must be able to reach this host back, so the listener is checked first.
    const own = readPrivateListener(this.#options.listener());
    if (own.status === "refused") return { status: "refused", kind: own.kind };
    const identity = this.#options.identity();
    const opening = await openHubPairing({
      code: input.code,
      deviceLabel: identity.displayName,
      transport: this.#options.transport,
      webBuildVersion: this.#options.serverBuildVersion,
      now: this.#options.now,
    });
    if (opening.status === "refused") return { status: "refused", kind: opening.kind };
    if (opening.status === "failed") return { status: "refused", kind: "hub-unreachable" };
    this.#pending = { session: opening.session, ownListener: own };
    return {
      status: "awaiting-approval",
      hubName: opening.session.hub.displayName,
      hubKeyFingerprint: opening.session.hub.hostKeyFingerprint,
      comparisonCode: opening.session.comparisonCode,
    };
  }

  /**
   * Step two: once the person approved on the hub, finish pairing, hand the
   * hub this host's identity key and listener, and keep the signed roster it
   * answers with. Until then it reports that approval is still awaited.
   */
  async finishJoin(
    principal: AuditActingPrincipal,
    options: { readonly unlockPublicKey?: string } = {},
  ): Promise<JoinFinishOutcome> {
    const pending = this.#pending;
    if (pending === undefined) return { status: "refused", kind: "no-join-in-progress" };
    const { session, ownListener } = pending;
    const polled = await session.poll().catch(() => undefined);
    if (polled === undefined) return { status: "refused", kind: "hub-unreachable" };
    if (polled.kind === "pending") return { status: "awaiting-approval" };
    if (polled.kind === "failed") {
      this.#pending = undefined;
      return { status: "refused", kind: "hub-declined" };
    }
    const identity = this.#options.identity();
    const hubIdentityKey = session.hub.hostPublicKey;
    const selfMemberId = decodeMemberId(String(identity.hostId));
    const request: HubJoinRequest = {
      ticketId: session.ticket.ticketId,
      ticketProof: session.ticket.ticketProof,
      member: {
        memberId: selfMemberId,
        name: identity.displayName,
        identityKeyFingerprint: identity.signing.hostKeyFingerprint,
        listenerPin: ownListener.pinDigest,
        privateNames: ownListener.privateNames,
        addresses: ownListener.addresses,
      },
      identityPublicKey: identity.signing.hostPublicKey,
      listenerOrigin: ownListener.origin,
      // The hub adds this key to its owner list only if the code was an owner
      // code; for any other code it is ignored.
      ...(options.unlockPublicKey === undefined
        ? {}
        : { ownerUnlockPublicKey: options.unlockPublicKey }),
    };
    const answer = await sendHubLinkRequest({
      transport: this.#options.transport,
      target: { origin: session.hub.origin, pin: session.hub.pin },
      signHostPayload: identity.signing.signHostPayload,
      senderMemberId: String(selfMemberId),
      recipientMemberId: session.hub.hostId,
      method: "POST",
      path: "/api/hub/join",
      body: JSON.stringify(request),
      now: this.#options.now(),
    });
    if (answer.status === "unreachable") return { status: "refused", kind: "hub-unreachable" };
    this.#pending = undefined;
    if (!answer.response.ok) return { status: "refused", kind: "hub-refused-join" };
    let response;
    try {
      response = decodeHubJoinResponse(await answer.response.json());
    } catch {
      return { status: "refused", kind: "hub-answer-invalid" };
    }
    if (response.standIn !== undefined) {
      return this.#finishJoinThroughStandby({
        response,
        standIn: response.standIn,
        standby: session.hub,
        selfMemberId,
        principal,
      });
    }
    // The hub is who its hello proved it to be, and the roster is signed by the
    // key the hub announced and lists this host. Anything else is not a join.
    const rosterSigned = verifySignature({
      payload: hubRosterSigningPayload(response.roster.roster),
      signature: response.roster.signature,
      publicKey: response.hub.rosterSigningPublicKey,
    });
    const listsSelf = response.roster.roster.members.some(
      (member) => String(member.memberId) === String(selfMemberId),
    );
    if (
      String(response.hub.memberId) !== session.hub.hostId ||
      response.hub.identityPublicKey !== hubIdentityKey ||
      publicKeyFingerprint(hubIdentityKey) !== session.hub.hostKeyFingerprint ||
      String(response.roster.signedBy.memberId) !== session.hub.hostId ||
      response.roster.signedBy.kind !== "hub" ||
      !rosterSigned ||
      !listsSelf
    ) {
      return { status: "refused", kind: "hub-answer-invalid" };
    }
    const grant = defaultHubGrant();
    const state = this.#options.state.load();
    this.#options.state.save({
      ...state,
      link: {
        selfMemberId,
        hubMemberId: response.hub.memberId,
        hubName: response.hub.name,
        hubOrigin: session.hub.origin,
        hubListenerPin: response.hub.listenerPin,
        hubIdentityPublicKey: hubIdentityKey,
        rosterSigningPublicKey: response.hub.rosterSigningPublicKey,
        grant,
        roster: response.roster,
        // Introduce is ticked by default, so guests already in the roster are
        // accepted here; they still knock before they hold a device.
        peerGrants: introduceGuests({
          spokeId: selfMemberId,
          roster: response.roster.roster,
          grants: [],
          introduce: grant.items.includes("introduce"),
          confirmNewMembers: false,
        }).grants,
      },
    });
    this.#options.record({
      change: "joined-hub",
      actingPrincipal: principal,
      memberId: response.hub.memberId,
      sequence: response.roster.roster.sequence,
      items: grant.items,
    });
    return { status: "joined", rosterSequence: response.roster.roster.sequence, grant };
  }

  /**
   * A join answered by a standby that is standing in. The person compared codes
   * with the standby, so this host trusts it the way it would trust a hub it
   * joined: the standby's own key signs the update, and the hub-signed roster
   * that names the standby comes along with the hub's keys and origin, so this
   * host can reach the hub when it returns.
   */
  #finishJoinThroughStandby(input: {
    readonly response: HubJoinResponse;
    readonly standIn: NonNullable<HubJoinResponse["standIn"]>;
    readonly standby: {
      readonly hostId: string;
      readonly hostKeyFingerprint: string;
      readonly hostPublicKey: string;
    };
    readonly selfMemberId: HubMemberId;
    readonly principal: AuditActingPrincipal;
  }): JoinFinishOutcome {
    const { response, standIn, standby, selfMemberId } = input;
    const hubRoster = standIn.hubRoster;
    const update = response.roster;
    const hubEntry = hubRoster.roster.members.find(
      (member) =>
        member.role === "hub" && String(member.memberId) === String(response.hub.memberId),
    );
    const standbyEntry = hubRoster.roster.members.find(
      (member) => member.role === "standby-hub" && String(member.memberId) === standby.hostId,
    );
    const valid =
      hubEntry !== undefined &&
      standbyEntry !== undefined &&
      standbyEntry.identityKeyFingerprint === standby.hostKeyFingerprint &&
      hubRoster.roster.standbyOrder.some((id) => String(id) === standby.hostId) &&
      hubRoster.signedBy.kind === "hub" &&
      verifySignature({
        payload: hubRosterSigningPayload(hubRoster.roster),
        signature: hubRoster.signature,
        publicKey: response.hub.rosterSigningPublicKey,
      }) &&
      publicKeyFingerprint(response.hub.identityPublicKey) ===
        response.hub.identityKeyFingerprint &&
      response.hub.identityKeyFingerprint === hubEntry.identityKeyFingerprint &&
      response.hub.listenerPin === hubEntry.listenerPin &&
      originIsPrivate(standIn.hubOrigin) &&
      update.signedBy.kind === "standby" &&
      String(update.signedBy.memberId) === standby.hostId &&
      update.roster.sequence > hubRoster.roster.sequence &&
      verifySignature({
        payload: hubRosterSigningPayload(update.roster),
        signature: update.signature,
        publicKey: standby.hostPublicKey,
      }) &&
      update.roster.members.some((member) => String(member.memberId) === String(selfMemberId));
    if (!valid) return { status: "refused", kind: "hub-answer-invalid" };
    const grant = defaultHubGrant();
    const state = this.#options.state.load();
    this.#options.state.save({
      ...state,
      link: {
        selfMemberId,
        hubMemberId: response.hub.memberId,
        hubName: response.hub.name,
        hubOrigin: standIn.hubOrigin,
        hubListenerPin: response.hub.listenerPin,
        hubIdentityPublicKey: response.hub.identityPublicKey,
        rosterSigningPublicKey: response.hub.rosterSigningPublicKey,
        grant,
        roster: update,
        hubSignedRoster: hubRoster,
        peerGrants: introduceGuests({
          spokeId: selfMemberId,
          roster: update.roster,
          grants: [],
          introduce: grant.items.includes("introduce"),
          confirmNewMembers: false,
        }).grants,
      },
    });
    this.#options.record({
      change: "joined-hub",
      actingPrincipal: input.principal,
      memberId: response.hub.memberId,
      sequence: update.roster.sequence,
      items: grant.items,
    });
    return { status: "joined", rosterSequence: update.roster.sequence, grant };
  }

  /**
   * The person's acceptance, in this spoke's own window, of a standby that was
   * promoted to hub for good. The named standby is asked over a connection held
   * to the pin its roster entry lists; it must answer as a hub with the key its
   * entry fingerprints and a roster that lists this spoke. Nothing a remote
   * request says can do this: only the window reaches it (decision H11).
   */
  async acceptNewHub(
    hubMemberId: string,
    principal: AuditActingPrincipal,
  ): Promise<
    | { readonly status: "accepted"; readonly sequence: number }
    | { readonly status: "refused"; readonly kind: NewHubRefusal | HubFollowRefusal }
  > {
    return this.#takeNewHub(hubMemberId, { principal });
  }

  /**
   * Takes a promoted standby as the hub without a person, for a spoke whose
   * person ticked Standby. The old hub must have been silent for the whole
   * failover time and every rule `decideHubFollow` states must hold. The
   * spoke's own grant, peer grants, and owners carry over unchanged, so the
   * new hub gets exactly what the old one had. A spoke that did not tick
   * Standby does nothing here and waits for `acceptNewHub` in its own window.
   */
  async followPromotedHub(input: {
    readonly silentForMs: number;
    readonly failoverAfterMs: number;
  }): Promise<
    | { readonly status: "followed"; readonly sequence: number }
    | { readonly status: "refused"; readonly kind: NewHubRefusal | HubFollowRefusal }
  > {
    const link = this.#options.state.load().link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    if (authorizeHubRequest({ grant: link.grant, item: "standby" }).status === "refused") {
      return { status: "refused", kind: "standby-not-granted" };
    }
    let last: NewHubRefusal | HubFollowRefusal = "not-a-named-standby";
    for (const id of hubSignedAnchor(link)?.roster.standbyOrder ?? []) {
      if (String(id) === String(link.selfMemberId)) continue;
      const taken = await this.#takeNewHub(String(id), { follow: input });
      if (taken.status === "accepted") return { status: "followed", sequence: taken.sequence };
      last = taken.kind;
    }
    return { status: "refused", kind: last };
  }

  async #takeNewHub(
    hubMemberId: string,
    by:
      | { readonly principal: AuditActingPrincipal }
      | { readonly follow: { readonly silentForMs: number; readonly failoverAfterMs: number } },
  ): Promise<
    | { readonly status: "accepted"; readonly sequence: number }
    | { readonly status: "refused"; readonly kind: NewHubRefusal | HubFollowRefusal }
  > {
    const state = this.#options.state.load();
    const link = state.link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    const anchor = hubSignedAnchor(link);
    const target = anchor?.roster.members.find(
      (member) => member.role === "standby-hub" && String(member.memberId) === hubMemberId,
    );
    const origin = target === undefined ? undefined : memberOrigin(target);
    if (target === undefined || origin === undefined) {
      return { status: "refused", kind: "not-a-named-standby" };
    }
    const identity = this.#options.identity();
    const answer = await sendHubLinkRequest({
      transport: this.#options.transport,
      target: { origin, pin: listenerPinFromDigest(target.listenerPin) },
      signHostPayload: identity.signing.signHostPayload,
      senderMemberId: String(link.selfMemberId),
      recipientMemberId: hubMemberId,
      method: "GET",
      path: "/api/hub/heartbeat",
      headers: { [HUB_PEER_KEY_HEADER]: identity.signing.hostPublicKey },
      now: this.#options.now(),
    });
    if (answer.status === "unreachable") return { status: "refused", kind: "hub-unreachable" };
    let heartbeat;
    try {
      heartbeat = decodeHubHeartbeatResponse(await answer.response.json());
    } catch {
      return { status: "refused", kind: "hub-answer-invalid" };
    }
    const facts = heartbeat.hub;
    const roster = heartbeat.roster;
    const valid =
      !heartbeat.standingIn &&
      facts !== undefined &&
      String(facts.memberId) === hubMemberId &&
      facts.identityKeyFingerprint === target.identityKeyFingerprint &&
      publicKeyFingerprint(facts.identityPublicKey) === facts.identityKeyFingerprint &&
      facts.listenerPin === target.listenerPin &&
      roster.signedBy.kind === "hub" &&
      String(roster.signedBy.memberId) === hubMemberId &&
      verifySignature({
        payload: hubRosterSigningPayload(roster.roster),
        signature: roster.signature,
        publicKey: facts.rosterSigningPublicKey,
      }) &&
      roster.roster.members.some((member) => String(member.memberId) === String(link.selfMemberId));
    if (!valid) return { status: "refused", kind: "hub-answer-invalid" };
    // The state is read again: the person may have left, or narrowed the grant,
    // while the new hub was being asked, and an install on the state read
    // before the await would undo that.
    const latest = this.#options.state.load();
    const current = latest.link;
    if (
      current === undefined ||
      current.leaving === true ||
      String(current.hubMemberId) !== String(link.hubMemberId) ||
      String(current.selfMemberId) !== String(link.selfMemberId)
    ) {
      return { status: "refused", kind: "not-a-spoke" };
    }
    if (current.removed === true) return { status: "refused", kind: "hub-revoked" };
    if (roster.roster.sequence <= current.roster.roster.sequence) {
      return { status: "refused", kind: "roster-not-newer" };
    }
    // Judged on the state read now, so a grant the person narrowed meanwhile counts.
    if ("follow" in by) {
      const decision = decideHubFollow({
        anchor: hubSignedAnchor(current),
        heldSequence: current.roster.roster.sequence,
        selfMemberId: current.selfMemberId,
        grant: current.grant,
        candidate: roster,
        promoterKeyFingerprint: publicKeyFingerprint(facts.identityPublicKey),
        silentForMs: by.follow.silentForMs,
        failoverAfterMs: by.follow.failoverAfterMs,
      });
      if (decision.status === "refused") return decision;
    }
    const { hubSignedRoster: _anchor, standIn: _standIn, ...rest } = current;
    const switched = this.#installRoster(
      latest,
      {
        ...rest,
        hubMemberId: facts.memberId,
        hubName: facts.name,
        hubOrigin: origin,
        hubListenerPin: facts.listenerPin,
        hubIdentityPublicKey: facts.identityPublicKey,
        rosterSigningPublicKey: facts.rosterSigningPublicKey,
        // The old hub's roster is no longer the one that names a hub.
        roster: current.roster,
      },
      roster,
      undefined,
    );
    if (switched.status === "refused") return { status: "refused", kind: "hub-answer-invalid" };
    this.#options.record({
      change: "new-hub-accepted",
      actingPrincipal: "principal" in by ? by.principal : { kind: "hub", memberId: facts.memberId },
      memberId: facts.memberId,
      sequence: roster.roster.sequence,
      ...("follow" in by ? { followReason: "standby-granted-hub-silent" as const } : {}),
    });
    return { status: "accepted", sequence: roster.roster.sequence };
  }

  /** Only this host changes what its hub may do. */
  setGrant(
    grant: HubGrant,
    principal: AuditActingPrincipal,
  ):
    | { readonly status: "changed"; readonly grant: HubGrant }
    | { readonly status: "refused"; readonly kind: "not-a-spoke" | "hub-revoked" } {
    const state = this.#options.state.load();
    const link = state.link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    this.#options.state.save({ ...state, link: { ...link, grant } });
    this.#options.record({
      change: "hub-grant-changed",
      actingPrincipal: principal,
      memberId: link.hubMemberId,
      items: grant.items,
    });
    // Unticking Act refuses a hub-introduced device's next start and also ends
    // what it has open here (maintainer decision, 2026-11-20): a session opened
    // under Act must not outlive it. The devices stay paired, so re-ticking Act
    // lets them sign in again.
    if (link.grant.items.includes("act") && !grant.items.includes("act")) {
      const deviceIds = (link.guestDevices ?? []).map((entry) => entry.deviceId);
      if (deviceIds.length > 0) this.#options.devices()?.endActSessions(deviceIds);
    }
    // Unticking Owners takes an owner device's standing as the person away.
    this.#endLostOwnerStanding(link);
    return { status: "changed", grant };
  }

  /**
   * Asks the hub to list this host's own desktop window as a guest, signed as
   * this member, and answers with the other members that window may then ask
   * for a device of its own. The members come from the roster this host holds,
   * so a hub that cannot be reached still leaves the window the members that
   * accepted it before.
   */
  async introduceWindow(request: HubWindowGuestRequest): Promise<HubWindowComputers> {
    const link = this.#options.state.load().link;
    if (link === undefined || link.removed === true || link.leaving === true) {
      return { membership: "none" };
    }
    const identity = this.#options.identity();
    const answer = await sendHubLinkRequest({
      transport: this.#options.transport,
      target: { origin: link.hubOrigin, pin: listenerPinFromDigest(link.hubListenerPin) },
      signHostPayload: identity.signing.signHostPayload,
      senderMemberId: String(link.selfMemberId),
      recipientMemberId: String(link.hubMemberId),
      method: "POST",
      path: "/api/hub/window-guest",
      body: JSON.stringify(request),
      // A hub that never held this key (a promoted standby) checks it against the roster.
      headers: { [HUB_PEER_KEY_HEADER]: identity.signing.hostPublicKey },
      now: this.#options.now(),
    });
    let introduction: "introduced" | "unchanged" | "refused" | "hub-unreachable" =
      "hub-unreachable";
    if (answer.status === "answered") {
      const said = (await answer.response.json().catch(() => undefined)) as
        | { readonly status?: unknown }
        | undefined;
      introduction =
        answer.response.ok && (said?.status === "introduced" || said?.status === "unchanged")
          ? said.status
          : "refused";
    }
    if (introduction === "introduced" || introduction === "unchanged") {
      this.#ownWindow = {
        memberId: String(request.memberId),
        keyFingerprint: publicKeyFingerprint(request.devicePublicKey),
      };
    } else if (introduction === "refused") this.#ownWindow = undefined;
    const held = this.#options.state.load().link ?? link;
    return {
      membership: "member",
      introduction,
      hubMemberId: held.hubMemberId,
      members: windowComputersFrom({
        roster: held.roster,
        selfMemberId: String(held.selfMemberId),
      }),
    };
  }

  /**
   * Signs a note for this host's own desktop window, which it presents to each
   * member it asks for a device, so a member that lists this computer as an
   * owner can judge the window as the person (maintainer decision,
   * 2026-12-01). The caller has checked that a window on this host asks. The
   * note names only the window the hub confirmed this computer introduced,
   * under the key the held roster lists for it; a standby signs none, because
   * no host lists a standby as an owner.
   */
  signWindowNote(request: HubWindowNoteRequest): HubWindowNoteAnswer {
    const link = this.#options.state.load().link;
    if (link === undefined || link.leaving === true) {
      return { status: "refused", kind: "not-a-spoke" };
    }
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    const roster = link.roster.roster;
    const self = roster.members.find(
      (member) => String(member.memberId) === String(link.selfMemberId),
    );
    if (self?.role === "standby-hub") return { status: "refused", kind: "standby-window" };
    const windowKeyFingerprint = publicKeyFingerprint(request.devicePublicKey);
    const listed = roster.members.some(
      (member) =>
        String(member.memberId) === String(request.memberId) &&
        member.role === "guest" &&
        member.identityKeyFingerprint === windowKeyFingerprint,
    );
    if (!listed) return { status: "refused", kind: "not-in-roster" };
    if (
      this.#ownWindow?.memberId !== String(request.memberId) ||
      this.#ownWindow.keyFingerprint !== windowKeyFingerprint
    )
      return { status: "refused", kind: "not-own-window" };
    const identity = this.#options.identity();
    return {
      status: "signed",
      note: signHubWindowNote({
        hubMemberId: link.hubMemberId,
        computerMemberId: link.selfMemberId,
        windowMemberId: request.memberId,
        windowKeyFingerprint,
        computerPublicKey: identity.signing.hostPublicKey,
        sign: identity.signing.signHostPayload,
        now: this.#options.now(),
      }),
    };
  }

  /**
   * Leave revokes the hub principal, drops the grants this spoke gave, and
   * forgets the roster. It tells the hub when the hub is reachable, so the hub
   * drops this spoke from its next roster; this spoke's own threads, Projects,
   * and credentials are untouched.
   */
  async leave(
    principal: AuditActingPrincipal,
  ): Promise<
    | { readonly status: "left"; readonly hubNotified: boolean }
    | { readonly status: "refused"; readonly kind: "not-a-spoke" }
  > {
    const state = this.#options.state.load();
    const link = state.link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    let hubNotified = false;
    if (link.removed !== true) {
      // Marked before the first await: a guest admitted while the hub is
      // being told would hold a device no revocation below knows about.
      this.#options.state.save({ ...state, link: { ...link, leaving: true } });
      const identity = this.#options.identity();
      const body = JSON.stringify({ memberId: link.selfMemberId });
      const answer = await sendHubLinkRequest({
        transport: this.#options.transport,
        target: { origin: link.hubOrigin, pin: listenerPinFromDigest(link.hubListenerPin) },
        signHostPayload: identity.signing.signHostPayload,
        senderMemberId: String(link.selfMemberId),
        recipientMemberId: String(link.hubMemberId),
        method: "POST",
        path: "/api/hub/leave",
        body,
        // A hub that never held this key (a promoted standby) checks it against the roster.
        headers: { [HUB_PEER_KEY_HEADER]: identity.signing.hostPublicKey },
        now: this.#options.now(),
      });
      hubNotified = answer.status === "answered" && answer.response.ok;
    }
    // The link is read again: a roster that arrived while the hub was being
    // told may have changed which guest devices exist.
    const current = this.#options.state.load();
    // Only the link goes: direct pairings, their alerts, and host-wide switches
    // the window set do not belong to the hub and outlive leaving it.
    const { link: _leftLink, ...kept } = current;
    this.#options.state.save(kept);
    this.#revokeGuestDevices(
      current.link?.guestDevices ?? link.guestDevices ?? [],
      link.hubMemberId,
    );
    this.#pending = undefined;
    this.#options.record({
      change: "left-hub",
      actingPrincipal: principal,
      memberId: link.hubMemberId,
    });
    return { status: "left", hubNotified };
  }

  /**
   * Resolves a request that claims to come from the hub. It is the hub only if
   * it is signed with the key this spoke recorded when it joined, and only
   * while the hub principal has not been revoked.
   */
  authenticateHub(input: {
    readonly header: string | null;
    readonly method: string;
    readonly path: string;
    readonly body: string;
  }): HubRequestOutcome {
    const link = this.#options.state.load().link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    const verified = this.#verifier.verify({
      header: input.header,
      method: input.method,
      path: input.path,
      body: input.body,
      recipientMemberId: String(link.selfMemberId),
      publicKeyFor: (sender) =>
        sender === String(link.hubMemberId) ? link.hubIdentityPublicKey : undefined,
    });
    if (verified.status === "refused") return { status: "refused", kind: verified.kind };
    return { status: "hub", principal: { kind: "hub", memberId: link.hubMemberId } };
  }

  /**
   * Resolves the sender of a roster: the hub, signed with the key recorded when
   * this spoke joined, or a standby the latest hub-signed roster names, signed
   * with the identity key it presents and the roster fingerprints. Whether this
   * spoke lets that sender use its grant is checked separately.
   */
  authenticateRosterSender(input: {
    readonly header: string | null;
    readonly publicKey: string | null;
    readonly method: string;
    readonly path: string;
    readonly body: string;
  }): RosterSenderOutcome {
    const link = this.#options.state.load().link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    if (input.header === null) return { status: "refused", kind: "missing" };
    const claimed = input.header.split(".")[1];
    if (claimed === undefined) return { status: "refused", kind: "malformed" };
    if (claimed === String(link.hubMemberId)) return this.authenticateHub(input);
    const anchor = hubSignedAnchor(link);
    const entry = anchor?.roster.members.find(
      (member) => String(member.memberId) === claimed && member.role === "standby-hub",
    );
    if (
      anchor === undefined ||
      entry === undefined ||
      !anchor.roster.standbyOrder.some((id) => String(id) === claimed)
    ) {
      return { status: "refused", kind: "not-a-named-standby" };
    }
    if (input.publicKey === null) return { status: "refused", kind: "unknown-sender" };
    if (publicKeyFingerprint(input.publicKey) !== entry.identityKeyFingerprint) {
      return { status: "refused", kind: "key-mismatch" };
    }
    const verified = this.#verifier.verify({
      header: input.header,
      method: input.method,
      path: input.path,
      body: input.body,
      recipientMemberId: String(link.selfMemberId),
      publicKeyFor: (sender) => (sender === claimed ? (input.publicKey ?? undefined) : undefined),
    });
    if (verified.status === "refused") return { status: "refused", kind: verified.kind };
    return { status: "standby", memberId: entry.memberId };
  }

  /**
   * Resolves a request that claims to come from another member of the hub.
   * Checked in this order, so the first failing reason is the one reported:
   * this host is a member of a hub; the sender is in the verified roster the
   * host holds; the key it presents is the one the roster fingerprints; the
   * request is signed with that key, fresh, and not seen before; the sender is
   * not the hub, a standby, or a guest, which never send delegated work; and
   * this host gave the sender a peer grant. The roster says who the hub
   * vouches for; only the peer grant says what the sender may do here.
   */
  authenticatePeer(input: {
    readonly header: string | null;
    readonly publicKey: string | null;
    readonly method: string;
    readonly path: string;
    readonly body: string;
  }): PeerRequestOutcome {
    const link = this.#options.state.load().link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    if (input.header === null) return { status: "refused", kind: "missing" };
    const claimed = input.header.split(".")[1];
    if (claimed === undefined) return { status: "refused", kind: "malformed" };
    const roster = link.roster.roster;
    const member = roster.members.find((entry) => String(entry.memberId) === claimed);
    if (member === undefined || claimed === String(link.selfMemberId)) {
      return { status: "refused", kind: "not-in-roster" };
    }
    if (input.publicKey === null) return { status: "refused", kind: "unknown-sender" };
    if (publicKeyFingerprint(input.publicKey) !== member.identityKeyFingerprint) {
      return { status: "refused", kind: "key-mismatch" };
    }
    const verified = this.#verifier.verify({
      header: input.header,
      method: input.method,
      path: input.path,
      body: input.body,
      recipientMemberId: String(link.selfMemberId),
      publicKeyFor: (sender) => (sender === claimed ? (input.publicKey ?? undefined) : undefined),
    });
    if (verified.status === "refused") return { status: "refused", kind: verified.kind };
    if (member.role === "hub" || member.role === "standby-hub") {
      return { status: "refused", kind: "hub-cannot-delegate" };
    }
    const authorized = authorizePeer({
      roster,
      grants: link.peerGrants,
      memberId: member.memberId,
    });
    if (authorized.status === "refused") {
      return { status: "refused", kind: "no-peer-grant" };
    }
    return {
      status: "peer",
      principal: { kind: "peer", memberId: member.memberId },
      peer: { member: authorized.member, grant: authorized.grant },
      selfMemberId: link.selfMemberId,
    };
  }

  /**
   * Authenticates a signed request from any full roster member (another spoke,
   * standby-hub, or the hub itself — never a guest or self). Unlike
   * {@link authenticatePeer}, this does not reject hub/standby senders as
   * `hub-cannot-delegate` and returns any active `readThreads` grant the spoke
   * gave that member.
   */
  authenticateMember(input: {
    readonly header: string | null;
    readonly publicKey: string | null;
    readonly method: string;
    readonly path: string;
    readonly body: string;
  }): MemberRequestOutcome {
    const link = this.#options.state.load().link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    if (input.header === null) return { status: "refused", kind: "missing" };
    const claimed = input.header.split(".")[1];
    if (claimed === undefined) return { status: "refused", kind: "malformed" };
    const roster = link.roster.roster;
    const member = roster.members.find((entry) => String(entry.memberId) === claimed);
    if (member === undefined || claimed === String(link.selfMemberId)) {
      return { status: "refused", kind: "not-in-roster" };
    }
    if (member.role === "guest") return { status: "refused", kind: "guest-not-allowed" };
    if (input.publicKey === null) return { status: "refused", kind: "unknown-sender" };
    if (publicKeyFingerprint(input.publicKey) !== member.identityKeyFingerprint) {
      return { status: "refused", kind: "key-mismatch" };
    }
    const verified = this.#verifier.verify({
      header: input.header,
      method: input.method,
      path: input.path,
      body: input.body,
      recipientMemberId: String(link.selfMemberId),
      publicKeyFor: (sender) => (sender === claimed ? (input.publicKey ?? undefined) : undefined),
    });
    if (verified.status === "refused") return { status: "refused", kind: verified.kind };
    const grant = link.peerGrants.find(
      (entry) => String(entry.memberId) === String(member.memberId),
    );
    const readThreads =
      grant === undefined || holdsOnlyStatusGrant(grant)
        ? undefined
        : peerGrantReadThreadsScope({ member, grant });
    const principal: PeerPrincipal | HubPrincipal =
      member.role === "hub"
        ? { kind: "hub", memberId: member.memberId }
        : { kind: "peer", memberId: member.memberId };
    return {
      status: "member",
      principal,
      member,
      grant,
      readThreads,
      selfMemberId: link.selfMemberId,
    };
  }

  /**
   * The member and the grant this host holds for it right now, for a request
   * already authenticated that must still be allowed when its work starts.
   * Undefined once the host left the hub, the roster dropped the member, or
   * its peer grant was removed.
   */
  currentPeer(memberId: HubMemberId): AuthorizedPeer | undefined {
    const link = this.#options.state.load().link;
    if (link === undefined || link.removed === true) return undefined;
    const authorized = authorizePeer({
      roster: link.roster.roster,
      grants: link.peerGrants,
      memberId,
    });
    return authorized.status === "authorized"
      ? { member: authorized.member, grant: authorized.grant }
      : undefined;
  }

  /**
   * The roster entry and the listener pin this host reaches a full member at.
   * Only a spoke, a standby, or the hub with a listener is dialled; a guest has
   * no listener, and a member the held roster does not list is not reachable.
   */
  memberTarget(memberId: string): MemberTarget {
    const link = this.#options.state.load().link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    const member = link.roster.roster.members.find((entry) => String(entry.memberId) === memberId);
    if (member === undefined) return { status: "refused", kind: "not-in-roster" };
    return { status: "member", self: link.selfMemberId, member };
  }

  /** Whether the hub's grant lets it use an item. */
  hubMayUse(item: HubGrantItem): ReturnType<typeof authorizeHubRequest> {
    return authorizeHubRequest({ grant: this.#options.state.load().link?.grant, item });
  }

  /**
   * A roster the hub sent. An older or equal one never replaces a newer one.
   * A newer one ends the grants this spoke gave to any member it no longer
   * lists, and one that no longer lists this spoke revokes the hub principal.
   */
  receiveRoster(
    candidate: SignedHubRoster,
    standby?: { readonly publicKey: string; readonly hubReachable: boolean },
  ): RosterReceipt {
    const state = this.#options.state.load();
    const link = state.link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    // Every way a roster arrives (the hub's push, a standby's push, the hub's
    // heartbeat answer, a hand-back) ends here, so the Roster item is judged
    // once, not per caller.
    const rosterGrant = authorizeHubRequest({ grant: link.grant, item: "roster" });
    if (rosterGrant.status === "refused") return rosterGrant;
    const anchor = hubSignedAnchor(link);
    // A standby acts here only where this spoke's person ticked Standby.
    if (
      candidate.signedBy.kind === "standby" &&
      authorizeHubRequest({ grant: link.grant, item: "standby" }).status === "refused"
    ) {
      return { status: "refused", kind: "standby-not-granted" };
    }
    const signer = candidate.signedBy;
    const standbyEntry =
      signer.kind === "standby"
        ? anchor?.roster.members.find(
            (member) => String(member.memberId) === String(signer.memberId),
          )
        : undefined;
    const signatureVerified =
      candidate.signedBy.kind === "hub"
        ? verifySignature({
            payload: hubRosterSigningPayload(candidate.roster),
            signature: candidate.signature,
            publicKey: link.rosterSigningPublicKey,
          })
        : standby !== undefined &&
          standbyEntry !== undefined &&
          publicKeyFingerprint(standby.publicKey) === standbyEntry.identityKeyFingerprint &&
          verifySignature({
            payload: hubRosterSigningPayload(candidate.roster),
            signature: candidate.signature,
            publicKey: standby.publicKey,
          });
    const decision = decideRosterReplacement({
      held: { latest: link.roster, ...(anchor === undefined ? {} : { latestHubSigned: anchor }) },
      candidate,
      signatureVerified,
      hubReachable: standby?.hubReachable ?? true,
    });
    if (decision.status === "refused") return decision;
    return this.#installRoster(state, link, candidate, anchor);
  }

  /**
   * Takes a roster that was already judged acceptable: the grants this spoke
   * gave a dropped member end, new members are introduced and alerted, and a
   * roster that no longer lists this spoke revokes the hub principal.
   */
  #installRoster(
    state: HubState,
    link: HubLinkState,
    candidate: SignedHubRoster,
    anchor: SignedHubRoster | undefined,
  ): RosterReceipt {
    const { kept } = reconcileHeldGrants({
      grants: link.peerGrants,
      held: link.roster.roster,
      newer: candidate.roster,
    });
    const listsSelf = candidate.roster.members.some(
      (member) => String(member.memberId) === String(link.selfMemberId),
    );
    const listed = (memberId: HubMemberId) =>
      candidate.roster.members.some((member) => String(member.memberId) === String(memberId));
    // A member this spoke's person removed from an alert stays out while the
    // roster lists it; the entry goes once the roster stops listing it.
    const rejected = (link.rejectedMemberIds ?? []).filter(listed);
    // A spoke that ticked Introduce accepts a guest the verified roster adds;
    // one that did not leaves it unaccepted, and the guest's knock is refused.
    // With Confirm new members on the guest is held status-only.
    const introduced = introduceGuests({
      spokeId: link.selfMemberId,
      roster: {
        ...candidate.roster,
        members: candidate.roster.members.filter(
          (member) => !rejected.some((id) => String(id) === String(member.memberId)),
        ),
      },
      grants: kept,
      introduce: link.grant.items.includes("introduce"),
      confirmNewMembers: link.confirmNewMembers === true,
    });
    const guestDevices = link.guestDevices ?? [];
    // Every member a newer roster adds is raised here, from this spoke's own
    // comparison with the roster it held, so the hub cannot hide one.
    const heldIds = new Set(link.roster.roster.members.map((member) => String(member.memberId)));
    const added = listsSelf
      ? candidate.roster.members.filter(
          (member) =>
            !heldIds.has(String(member.memberId)) &&
            String(member.memberId) !== String(link.selfMemberId) &&
            member.role !== "hub",
        )
      : [];
    const raisedAt = decodeTimestamp(new Date(this.#options.now()).toISOString());
    const raised = added.map((member) => {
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
    });
    const alerts = [...(link.alerts ?? []), ...raised].slice(-MAX_ALERTS);
    // A guest the roster no longer lists loses its device here. A spoke the
    // roster no longer lists is out: the hub principal is revoked and every
    // grant it gave ends, with the guest devices. Its threads, Projects, and
    // credentials stay.
    const droppedDevices = guestDevices.filter((entry) => !listsSelf || !listed(entry.memberId));
    // A standby-signed roster is judged against the hub-signed one that named
    // the standby, so that one stays held; a hub-signed roster replaces it.
    const { hubSignedRoster: _previousAnchor, ...base } = link;
    const anchored =
      candidate.signedBy.kind === "standby" && anchor !== undefined
        ? { hubSignedRoster: anchor }
        : {};
    const signerPrincipal: AuditActingPrincipal = {
      kind: "hub",
      memberId: candidate.signedBy.memberId,
    };
    const next: HubLinkState = listsSelf
      ? {
          ...base,
          ...anchored,
          roster: candidate,
          peerGrants: introduced.grants,
          guestDevices: guestDevices.filter((entry) => listed(entry.memberId)),
          alerts,
          rejectedMemberIds: rejected,
          // A dropped member loses any owner entry with its roster entry.
          ...(link.owners === undefined
            ? {}
            : { owners: link.owners.filter((owner) => listed(owner.memberId)) }),
        }
      : {
          ...base,
          ...anchored,
          roster: candidate,
          peerGrants: [],
          guestDevices: [],
          removed: true,
          owners: [],
        };
    this.#options.state.save({ ...state, link: next });
    this.#revokeGuestDevices(droppedDevices, link.hubMemberId);
    for (const alert of raised) {
      this.#options.record({
        change: "new-member-alerted",
        actingPrincipal: signerPrincipal,
        memberId: alert.memberId,
        sequence: candidate.roster.sequence,
      });
    }
    this.#options.record({
      change: "roster-accepted",
      actingPrincipal: signerPrincipal,
      memberId: candidate.signedBy.memberId,
      sequence: candidate.roster.sequence,
    });
    return { status: "accepted", sequence: candidate.roster.sequence, removed: !listsSelf };
  }

  /**
   * A guest asking to be admitted as a paired device here. The hub vouched for
   * its device key in the roster; this spoke checks that the roster it holds
   * lists the guest, that the key presented is that key (by fingerprint), that
   * the request is signed with it, and that this spoke accepted the guest:
   * Introduce was ticked when a verified roster first listed it. Anything else
   * is refused before a device is made. The device it gets is an ordinary
   * paired device; it carries no window authority and no hub grant.
   */
  admitGuest(input: {
    readonly header: string | null;
    readonly method: string;
    readonly path: string;
    readonly body: string;
    readonly request: HubGuestAdmissionRequest;
    /** The phone's private-network address from its connection, for its alert. */
    readonly privateAddress?: string;
    /**
     * The note a desktop window's own computer signed for it, as its request
     * header carried it. Absent for a phone, a browser, and a window whose
     * computer signs none: each is admitted as the guest it is.
     */
    readonly windowNote?: string | null;
  }): GuestAdmission {
    this.settlePendingRevocations();
    const state = this.#options.state.load();
    const link = state.link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true || link.leaving === true) {
      return { status: "refused", kind: "hub-revoked" };
    }
    const { request } = input;
    const listed = link.roster.roster.members.find(
      (member) => String(member.memberId) === String(request.memberId) && member.role === "guest",
    );
    if (listed === undefined) return { status: "refused", kind: "not-in-roster" };
    if (publicKeyFingerprint(request.devicePublicKey) !== listed.identityKeyFingerprint) {
      return { status: "refused", kind: "key-mismatch" };
    }
    const verified = this.#verifier.verify({
      header: input.header,
      method: input.method,
      path: input.path,
      body: input.body,
      recipientMemberId: String(link.selfMemberId),
      publicKeyFor: (sender) =>
        sender === String(request.memberId) ? request.devicePublicKey : undefined,
    });
    if (verified.status === "refused") return { status: "refused", kind: verified.kind };
    const grant = link.peerGrants.find(
      (entry) => String(entry.memberId) === String(request.memberId),
    );
    if (grant === undefined) return { status: "refused", kind: "guest-not-accepted" };
    // A guest held for Confirm new members has no device until it is confirmed.
    if (holdsOnlyStatusGrant(grant)) return { status: "refused", kind: "guest-not-confirmed" };
    // Read only once the admission is proven signed with the key the note must
    // name. A note this spoke does not accept leaves the window a guest.
    const noted = readHubWindowNote({
      header: input.windowNote,
      owners: ownerEntries(link.owners ?? []),
      hubMemberId: link.hubMemberId,
      windowMemberId: request.memberId,
      windowPublicKey: request.devicePublicKey,
      now: this.#options.now(),
    });
    const ownerWindow = noted.status === "accepted" ? noted.acceptance : undefined;
    const existing = link.guestDevices?.find(
      (entry) => String(entry.memberId) === String(request.memberId),
    );
    const devices = this.#options.devices();
    if (existing !== undefined) {
      // Admitted once is not admitted for good: a device unused for its
      // inactivity window expires, and the phone would keep a credential that
      // can never sign in. An expired or lost device is replaced; a revoked one
      // is the person's decision and stays refused.
      if (devices === undefined) return { status: "refused", kind: "devices-unavailable" };
      const lifecycle = devices.deviceLifecycle(existing.deviceId, this.#options.now());
      if (lifecycle === "revoked") return { status: "refused", kind: "device-revoked" };
    }
    const own = readPrivateListener(this.#options.listener());
    if (own.status === "refused") return { status: "refused", kind: own.kind };
    // A device signs in only at the origin it was registered at, so one made
    // before this listener moved is replaced like an expired one: the window
    // saves the new address with the id it is given and would be refused there.
    if (
      existing !== undefined &&
      devices !== undefined &&
      devices.deviceLifecycle(existing.deviceId, this.#options.now()) === "active" &&
      devices.deviceOrigin(existing.deviceId) === own.origin
    ) {
      this.#keepOwnerWindow(existing, ownerWindow);
      return { status: "admitted", spokeMemberId: link.selfMemberId, deviceId: existing.deviceId };
    }
    if (devices === undefined) return { status: "refused", kind: "devices-unavailable" };
    const device = devices.admitIntroducedDevice({
      devicePublicKey: publicKeyPem(request.devicePublicKey),
      deviceLabel: request.deviceLabel,
      origin: own.origin,
      sourceClass: own.sourceClass,
    });
    this.#options.state.save({
      ...state,
      link: {
        ...link,
        guestDevices: [
          ...(link.guestDevices ?? []).filter(
            (entry) => String(entry.memberId) !== String(request.memberId),
          ),
          {
            memberId: request.memberId,
            deviceId: device.deviceId,
            ...(ownerWindow === undefined ? {} : { ownerWindow }),
          },
        ],
        // A guest names no address in the roster, so its alert learns one from
        // the connection it is admitted over, if it has none yet.
        alerts: (link.alerts ?? []).map((alert) =>
          String(alert.memberId) === String(request.memberId) &&
          alert.privateAddress === undefined &&
          input.privateAddress !== undefined
            ? { ...alert, privateAddress: input.privateAddress }
            : alert,
        ),
      },
    });
    if (existing !== undefined) {
      try {
        devices.revokeDevice(existing.deviceId);
      } catch {
        // A device this host no longer holds leaves nothing to revoke.
      }
    }
    this.#options.record({
      change: "guest-admitted",
      actingPrincipal: { kind: "hub", memberId: link.hubMemberId },
      memberId: request.memberId,
      sequence: link.roster.roster.sequence,
    });
    if (ownerWindow !== undefined) this.#recordOwnerWindow(request.memberId, ownerWindow);
    return { status: "admitted", spokeMemberId: link.selfMemberId, deviceId: device.deviceId };
  }

  /**
   * Keeps what a window's latest admission proved beside the device it already
   * holds: a note this spoke accepted, or none. A window that asks again
   * without one, or with one it does not accept, is a guest from then on, and
   * what it had open as the person ends.
   */
  #keepOwnerWindow(
    existing: { readonly memberId: HubMemberId; readonly deviceId: string },
    ownerWindow: OwnerWindowAcceptance | undefined,
  ): void {
    const state = this.#options.state.load();
    const link = state.link;
    if (link === undefined) return;
    const held = (link.guestDevices ?? []).find((entry) => entry.deviceId === existing.deviceId);
    if (held === undefined || sameOwnerWindow(held.ownerWindow, ownerWindow)) return;
    this.#options.state.save({
      ...state,
      link: {
        ...link,
        guestDevices: (link.guestDevices ?? []).map((entry) =>
          entry.deviceId === existing.deviceId
            ? {
                memberId: entry.memberId,
                deviceId: entry.deviceId,
                ...(ownerWindow === undefined ? {} : { ownerWindow }),
              }
            : entry,
        ),
      },
    });
    if (ownerWindow !== undefined) this.#recordOwnerWindow(existing.memberId, ownerWindow);
    this.#endLostOwnerStanding(link);
  }

  /** Journals that this host accepted a computer's note for its window, as that computer's act. */
  #recordOwnerWindow(windowMemberId: HubMemberId, ownerWindow: OwnerWindowAcceptance): void {
    this.#options.record({
      change: "owner-window-accepted",
      actingPrincipal: { kind: "peer", memberId: ownerWindow.computerMemberId },
      memberId: windowMemberId,
    });
  }

  #revokeGuestDevices(
    entries: ReadonlyArray<{ readonly memberId: HubMemberId; readonly deviceId: string }>,
    hubMemberId: HubMemberId,
  ): void {
    this.#revokeOrKeepDevices(entries.map((entry) => entry.deviceId));
    for (const entry of entries) {
      this.#options.record({
        change: "guest-dropped",
        actingPrincipal: { kind: "hub", memberId: hubMemberId },
        memberId: entry.memberId,
      });
    }
  }

  #revokeOrKeepDevices(deviceIds: ReadonlyArray<string>): void {
    const devices = this.#options.devices();
    const unrevoked: string[] = [];
    for (const deviceId of deviceIds) {
      if (devices === undefined) {
        unrevoked.push(deviceId);
        continue;
      }
      try {
        devices.revokeDevice(deviceId);
      } catch {
        // A device already revoked, or one this host no longer holds, leaves nothing to revoke.
      }
    }
    // The device pairing runs with the private listener. A device left active
    // here would be usable once it starts, so its id is kept until it does.
    if (unrevoked.length > 0) {
      const state = this.#options.state.load();
      this.#options.state.save({
        ...state,
        pendingDeviceRevocations: [...(state.pendingDeviceRevocations ?? []), ...unrevoked],
      });
    }
  }

  /** Revokes the guest devices a dropped link could not revoke, as soon as the device pairing exists. */
  settlePendingRevocations(): void {
    const state = this.#options.state.load();
    const pending = state.pendingDeviceRevocations;
    if (pending === undefined || pending.length === 0) return;
    const devices = this.#options.devices();
    if (devices === undefined) return;
    for (const deviceId of pending) {
      try {
        devices.revokeDevice(deviceId);
      } catch {
        // A device already revoked, or one this host no longer holds, leaves nothing to revoke.
      }
    }
    const { pendingDeviceRevocations: _settled, ...rest } = state;
    this.#options.state.save(rest);
  }

  /** The status read the hub's Status item allows. */
  readStatus(): HubSpokeStatus | undefined {
    const link = this.#options.state.load().link;
    if (link === undefined) return undefined;
    return {
      memberId: link.selfMemberId,
      name: this.#options.identity().displayName,
      serverBuildVersion: this.#options.serverBuildVersion,
      rosterSequence: link.roster.roster.sequence,
      ...(this.#options.placement === undefined
        ? {}
        : {
            load: this.#options.placement.load(),
            acceptingDelegatedWork: this.#options.placement.accepting(),
          }),
    };
  }
}
