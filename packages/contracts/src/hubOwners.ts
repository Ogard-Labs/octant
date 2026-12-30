import { Schema } from "effect";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { UtcTimestamp } from "./events";
import { HubMemberId, HubMemberRole } from "./hubAndSpokes";

const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

export const NewMemberAlertId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("NewMemberAlertId"),
);
export type NewMemberAlertId = typeof NewMemberAlertId.Type;

/** A member an old group added, as an older state file holds it. */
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

export const NewDeviceAlertView = PairedDeviceAlertView;
export type NewDeviceAlertView = typeof NewDeviceAlertView.Type;

/** Every device connected to a host reads its new-device alerts here. */
export const NEW_DEVICE_ALERTS_PATH = "/api/new-device-alerts";

/**
 * Every new-device alert a host holds, for any device connected to it
 * (maintainer decision, 2026-11-19). `removesHere` says whether this caller may
 * Remove from here: a window on the host may, and so may a Full device its
 * person paired; every other device acts from one of those.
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
