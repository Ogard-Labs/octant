import { Schema } from "effect";
import { GuidString, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ThreadId } from "./threadId";
import { UtcTimestamp } from "./events";
import { HubMemberId, HubMemberRole } from "./hubAndSpokes";
import { ProjectId } from "./projects";
import { PermissionPersistence, ProviderExecutionPolicy } from "./providers";
import { FolderThreadAccess } from "./folderThreads";

const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const base64Url = (maxLength: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(maxLength),
    Schema.isPattern(/^[A-Za-z0-9_-]+$/),
  );

/** Request headers an owner device adds to a signed member request. */
export const OWNER_UNLOCK_HEADER = "x-octant-owner-unlock";
export const OWNER_IDENTITY_KEY_HEADER = "x-octant-owner-identity-key";

/**
 * What an owner device's unlock key signs for one action: a raw ES256
 * signature over the host's unlock text, or a WebAuthn assertion whose
 * challenge is the SHA-256 of that text (base64url). Either way the host
 * issued the challenge for exactly this method, path, and body.
 */
export const OwnerUnlockProof = Schema.Union([
  Schema.Struct({
    shape: Schema.Literal("raw"),
    challengeId: GuidString,
    signature: base64Url(512),
  }),
  Schema.Struct({
    shape: Schema.Literal("webauthn"),
    challengeId: GuidString,
    authenticatorData: base64Url(1_024),
    clientDataJson: base64Url(2_048),
    signature: base64Url(512),
  }),
]);
export type OwnerUnlockProof = typeof OwnerUnlockProof.Type;
export const decodeOwnerUnlockProof = Schema.decodeUnknownSync(
  OwnerUnlockProof,
  STRICT_DECODE_OPTIONS,
);

export const OwnerActionMethod = Schema.Literals(["POST", "PUT"]);

/** An owner device asks the host for a challenge bound to the one action it is about to take. */
export const OwnerChallengeRequest = Schema.Struct({
  method: OwnerActionMethod,
  path: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  bodyHash: digest,
});
export type OwnerChallengeRequest = typeof OwnerChallengeRequest.Type;
export const decodeOwnerChallengeRequest = Schema.decodeUnknownSync(
  OwnerChallengeRequest,
  STRICT_DECODE_OPTIONS,
);

export const OwnerChallenge = Schema.Struct({
  challengeId: GuidString,
  nonce: base64Url(64),
  expiresAt: PositiveInt,
});
export type OwnerChallenge = typeof OwnerChallenge.Type;
export const decodeOwnerChallenge = Schema.decodeUnknownSync(OwnerChallenge, STRICT_DECODE_OPTIONS);

/**
 * One device to add to a host's owner list. The person confirmed its name and
 * both fingerprints; the host copies the unlock key from the roster entry it
 * holds, after checking both fingerprints against it. A key sent by hand is not
 * accepted.
 */
export const OwnerCandidate = Schema.Struct({
  memberId: HubMemberId,
  identityKeyFingerprint: digest,
  unlockKeyFingerprint: digest,
});
export type OwnerCandidate = typeof OwnerCandidate.Type;

export const OwnerAdditionRequest = Schema.Struct({
  owners: Schema.Array(OwnerCandidate).check(Schema.isMinLength(1), Schema.isMaxLength(16)),
});
export type OwnerAdditionRequest = typeof OwnerAdditionRequest.Type;
export const decodeOwnerAdditionRequest = Schema.decodeUnknownSync(
  OwnerAdditionRequest,
  STRICT_DECODE_OPTIONS,
);

export const OwnerRemovalRequest = Schema.Struct({ memberId: HubMemberId });
export type OwnerRemovalRequest = typeof OwnerRemovalRequest.Type;
export const decodeOwnerRemovalRequest = Schema.decodeUnknownSync(
  OwnerRemovalRequest,
  STRICT_DECODE_OPTIONS,
);

/** An owner as a window or another owner device sees it: names and fingerprints, never keys. */
export const OwnerListEntry = Schema.Struct({
  memberId: HubMemberId,
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  identityKeyFingerprint: digest,
  unlockKeyFingerprint: digest,
  /** Present when this host requires an unlock of the device; absent, it acts here as the person. */
  requiresUnlock: Schema.optional(Schema.Literal(true)),
  /**
   * Present when this owner is a computer whose desktop window this host
   * admitted with the computer's signed note, and that window acts here as the
   * person now. Absent for a phone or browser, and for a window that does not.
   */
  windowActsAsPerson: Schema.optional(Schema.Literal(true)),
});
export type OwnerListEntry = typeof OwnerListEntry.Type;

/**
 * Whether one owner device must unlock for each action on this host. A window
 * on the host sets it, or an owner on its list with a fresh unlock.
 */
export const OwnerUnlockRequirementRequest = Schema.Struct({
  memberId: HubMemberId,
  required: Schema.Boolean,
});
export type OwnerUnlockRequirementRequest = typeof OwnerUnlockRequirementRequest.Type;
export const decodeOwnerUnlockRequirementRequest = Schema.decodeUnknownSync(
  OwnerUnlockRequirementRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConfirmNewMembersRequest = Schema.Struct({ enabled: Schema.Boolean });
export type ConfirmNewMembersRequest = typeof ConfirmNewMembersRequest.Type;
export const decodeConfirmNewMembersRequest = Schema.decodeUnknownSync(
  ConfirmNewMembersRequest,
  STRICT_DECODE_OPTIONS,
);

/** A window turns on or off the owner unlock a paired phone or web client's merge needs on this host. */
export const PairedMergeUnlockRequest = Schema.Struct({ enabled: Schema.Boolean });
export type PairedMergeUnlockRequest = typeof PairedMergeUnlockRequest.Type;
export const decodePairedMergeUnlockRequest = Schema.decodeUnknownSync(
  PairedMergeUnlockRequest,
  STRICT_DECODE_OPTIONS,
);

/**
 * A window chooses whether each runtime approval answer from an owner device
 * needs its own fresh unlock on this host, instead of riding the device's open
 * five-minute session.
 */
export const OwnerApprovalAnswerUnlockRequest = Schema.Struct({
  enabled: Schema.Boolean,
});
export type OwnerApprovalAnswerUnlockRequest = typeof OwnerApprovalAnswerUnlockRequest.Type;
export const decodeOwnerApprovalAnswerUnlockRequest = Schema.decodeUnknownSync(
  OwnerApprovalAnswerUnlockRequest,
  STRICT_DECODE_OPTIONS,
);

export const HubRoleRequest = Schema.Struct({ enabled: Schema.Boolean });
export type HubRoleRequest = typeof HubRoleRequest.Type;
export const decodeHubRoleRequest = Schema.decodeUnknownSync(HubRoleRequest, STRICT_DECODE_OPTIONS);

export const OwnerJoinCodeRequest = Schema.Struct({ owner: Schema.Boolean });
export const decodeOwnerJoinCodeRequest = Schema.decodeUnknownSync(
  OwnerJoinCodeRequest,
  STRICT_DECODE_OPTIONS,
);

export const OwnerMemberRequest = Schema.Struct({ memberId: HubMemberId });
export const decodeOwnerMemberRequest = Schema.decodeUnknownSync(
  OwnerMemberRequest,
  STRICT_DECODE_OPTIONS,
);

export const NewMemberAlertId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("NewMemberAlertId"),
);
export type NewMemberAlertId = typeof NewMemberAlertId.Type;

/** A spoke's record that a newer roster added a member; the hub cannot hide or write one. */
export const NewMemberAlert = Schema.Struct({
  alertId: NewMemberAlertId,
  memberId: HubMemberId,
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  role: HubMemberRole,
  identityKeyFingerprint: digest,
  raisedAt: UtcTimestamp,
  /**
   * The member's address on the private network, kept in the alert alone: the
   * journal records that an alert was raised, never an address (maintainer
   * decision, 2026-11-19). Absent when none is known yet, and on alerts raised
   * before addresses were kept.
   */
  privateAddress: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64)),
  ),
});
export type NewMemberAlert = typeof NewMemberAlert.Type;
export const decodeNewMemberAlert = Schema.decodeUnknownSync(NewMemberAlert, STRICT_DECODE_OPTIONS);

/** A host's record that a device paired directly with it, kept until a window clears it. */
export const PairedDeviceAlert = Schema.Struct({
  alertId: NewMemberAlertId,
  deviceId: GuidString,
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  deviceKeyFingerprint: digest,
  raisedAt: UtcTimestamp,
  /** Its address on the private network when it paired; kept here, never in the journal. */
  privateAddress: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64)),
  ),
});
export type PairedDeviceAlert = typeof PairedDeviceAlert.Type;

/** A device that paired directly with this host, as every device connected to it reads it. */
export const PairedDeviceAlertView = Schema.Struct({
  kind: Schema.Literal("paired-device"),
  ...PairedDeviceAlert.fields,
});

/** A spoke's new-member alert as every device connected to that host reads it. */
export const HubMemberAlertView = Schema.Struct({
  kind: Schema.Literal("hub-member"),
  alertId: NewMemberAlertId,
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  role: HubMemberRole,
  identityKeyFingerprint: digest,
  raisedAt: UtcTimestamp,
  privateAddress: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64)),
  ),
});

export const NewDeviceAlertView = Schema.Union([HubMemberAlertView, PairedDeviceAlertView]);
export type NewDeviceAlertView = typeof NewDeviceAlertView.Type;

/** Every device connected to a host reads its new-device alerts here. */
export const NEW_DEVICE_ALERTS_PATH = "/api/new-device-alerts";

/**
 * Every new-device alert a host holds, for any device connected to it
 * (maintainer decision, 2026-11-19). `removesHere` says whether this caller may
 * Remove from here: a window on the host may; every other device acts from such
 * a window or from an owner device with an unlock.
 */
export const NewDeviceAlertList = Schema.Struct({
  alerts: Schema.Array(NewDeviceAlertView),
  removesHere: Schema.Boolean,
});
export type NewDeviceAlertList = typeof NewDeviceAlertList.Type;
export const decodeNewDeviceAlertList = Schema.decodeUnknownSync(
  NewDeviceAlertList,
  STRICT_DECODE_OPTIONS,
);

/** A member a host holds status-only under Confirm new members until an owner or its window confirms it. */
export const HeldMember = Schema.Struct({
  memberId: HubMemberId,
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  role: HubMemberRole,
  identityKeyFingerprint: digest,
});
export type HeldMember = typeof HeldMember.Type;

export const OwnerAlertRequest = Schema.Struct({ alertId: NewMemberAlertId });
export const decodeOwnerAlertRequest = Schema.decodeUnknownSync(
  OwnerAlertRequest,
  STRICT_DECODE_OPTIONS,
);

/** Carries the id of an open administration session beside the signed request (decision H17). */
export const OWNER_SESSION_HEADER = "x-octant-owner-session";

/**
 * What a host answers to a fresh unlock for the administration scope. The id
 * is a secret the owner device keeps in memory; the host keeps it in memory
 * too and forgets it at `expiresAt`, when the owner list changes, or when the
 * device is removed.
 */
export const OwnerAdministrationSession = Schema.Struct({
  sessionId: base64Url(64),
  expiresAt: PositiveInt,
});
export type OwnerAdministrationSession = typeof OwnerAdministrationSession.Type;
export const decodeOwnerAdministrationSession = Schema.decodeUnknownSync(
  OwnerAdministrationSession,
  STRICT_DECODE_OPTIONS,
);

/**
 * What a posture belongs to: a checkout Project's remembered default, or one Code
 * thread's own posture, or a folder thread's access level.
 */
const CodeOwnerPostureSubject = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("project"), projectId: ProjectId }),
  Schema.Struct({ kind: Schema.Literal("thread.checkout"), threadId: ThreadId }),
]);
const WorkOwnerPostureSubject = Schema.Struct({
  kind: Schema.Literal("thread.folder"),
  threadId: ThreadId,
});
export const OwnerPostureSubject = Schema.Union([CodeOwnerPostureSubject, WorkOwnerPostureSubject]);
export type OwnerPostureSubject = typeof OwnerPostureSubject.Type;

export const OwnerPostureReadRequest = Schema.Struct({
  subject: Schema.optional(OwnerPostureSubject),
});
export type OwnerPostureReadRequest = typeof OwnerPostureReadRequest.Type;
export const decodeOwnerPostureReadRequest = Schema.decodeUnknownSync(
  OwnerPostureReadRequest,
  STRICT_DECODE_OPTIONS,
);

/** A posture as a host reports it. `persistence` is absent where the host has none to report. */
export const OwnerPosture = Schema.Union([
  Schema.Struct({
    subject: CodeOwnerPostureSubject,
    posture: ProviderExecutionPolicy,
    version: digest,
    autoApprove: Schema.optional(Schema.Boolean),
    persistence: Schema.optional(PermissionPersistence),
  }),
  Schema.Struct({
    subject: WorkOwnerPostureSubject,
    posture: FolderThreadAccess,
    version: digest,
  }),
]);
export type OwnerPosture = typeof OwnerPosture.Type;

export const decodeOwnerPosture = Schema.decodeUnknownSync(OwnerPosture, STRICT_DECODE_OPTIONS);
export const OwnerPostureTarget = Schema.Struct({
  title: Schema.NonEmptyString,
  posture: OwnerPosture,
});
export type OwnerPostureTarget = typeof OwnerPostureTarget.Type;
export const decodeOwnerPostureTargets = Schema.decodeUnknownSync(
  Schema.Array(OwnerPostureTarget),
  STRICT_DECODE_OPTIONS,
);

export const OwnerPostureChangeRequest = Schema.Union([
  Schema.Struct({
    expectedVersion: digest,
    subject: CodeOwnerPostureSubject,
    posture: ProviderExecutionPolicy,
    persistence: PermissionPersistence,
  }),
  Schema.Struct({
    expectedVersion: digest,
    subject: WorkOwnerPostureSubject,
    posture: FolderThreadAccess,
  }),
]);
export type OwnerPostureChangeRequest = typeof OwnerPostureChangeRequest.Type;
export const decodeOwnerPostureChangeRequest = Schema.decodeUnknownSync(
  OwnerPostureChangeRequest,
  STRICT_DECODE_OPTIONS,
);

/**
 * A checkout thread's wake switches as a host reports them to an owner device.
 * `coordinatorWake` is present only on a worker, which has a coordinator to
 * wake for. `version` binds the thread and its Project, so a change made
 * against an earlier reading is refused.
 */
export const OwnerThreadWake = Schema.Struct({
  threadId: ThreadId,
  messageWake: Schema.Boolean,
  coordinatorWake: Schema.optional(Schema.Boolean),
  version: digest,
});
export type OwnerThreadWake = typeof OwnerThreadWake.Type;
export const decodeOwnerThreadWake = Schema.decodeUnknownSync(
  OwnerThreadWake,
  STRICT_DECODE_OPTIONS,
);

export const OwnerThreadWakeReadRequest = Schema.Struct({
  threadId: ThreadId,
});
export type OwnerThreadWakeReadRequest = typeof OwnerThreadWakeReadRequest.Type;
export const decodeOwnerThreadWakeReadRequest = Schema.decodeUnknownSync(
  OwnerThreadWakeReadRequest,
  STRICT_DECODE_OPTIONS,
);

/**
 * One wake switch an owner device may set: Wake when a message arrives, or a
 * worker's Wake for coordinator. Making or stopping a coordinator is not one
 * of them; that stays a person's choice at a window on the host.
 */
export const OwnerThreadWakeSwitch = Schema.Literals(["message-wake", "coordinator-wake"]);
export type OwnerThreadWakeSwitch = typeof OwnerThreadWakeSwitch.Type;

export const OwnerThreadWakeChangeRequest = Schema.Struct({
  threadId: ThreadId,
  expectedVersion: digest,
  switch: OwnerThreadWakeSwitch,
  wake: Schema.Boolean,
});
export type OwnerThreadWakeChangeRequest = typeof OwnerThreadWakeChangeRequest.Type;
export const decodeOwnerThreadWakeChangeRequest = Schema.decodeUnknownSync(
  OwnerThreadWakeChangeRequest,
  STRICT_DECODE_OPTIONS,
);

const credentialName = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(128),
  Schema.isPattern(/^[A-Za-z0-9._:-]+$/),
);

/**
 * The receiving host's half of a sign-in copy: the owner unlocks on the host
 * that will store the key and names the host that may send it and this host's
 * own provider row that will hold the key. Provider rows get a fresh id on every
 * host, so each half names the row on the host it is sent to.
 */
export const OwnerCredentialReceiveRequest = Schema.Struct({
  sourceMemberId: HubMemberId,
  targetCredentialName: credentialName,
});
export type OwnerCredentialReceiveRequest = typeof OwnerCredentialReceiveRequest.Type;
export const decodeOwnerCredentialReceiveRequest = Schema.decodeUnknownSync(
  OwnerCredentialReceiveRequest,
  STRICT_DECODE_OPTIONS,
);

/** The sending host's half: the owner unlocks on the host that holds the key and names its own provider row and the ticket the receiver issued. */
export const OwnerCredentialCopyRequest = Schema.Struct({
  targetMemberId: HubMemberId,
  sourceCredentialName: credentialName,
  ticketId: GuidString,
});
export type OwnerCredentialCopyRequest = typeof OwnerCredentialCopyRequest.Type;
export const decodeOwnerCredentialCopyRequest = Schema.decodeUnknownSync(
  OwnerCredentialCopyRequest,
  STRICT_DECODE_OPTIONS,
);

/** What travels from the sending host to the receiving one, over the pinned member link. The ticket, not the sender, names the row that stores it. The value is a secret and is never journaled. */
export const CredentialTransfer = Schema.Struct({
  ticketId: GuidString,
  value: Schema.NonEmptyString.check(Schema.isMaxLength(8_192)),
});
export type CredentialTransfer = typeof CredentialTransfer.Type;
export const decodeCredentialTransfer = Schema.decodeUnknownSync(
  CredentialTransfer,
  STRICT_DECODE_OPTIONS,
);
