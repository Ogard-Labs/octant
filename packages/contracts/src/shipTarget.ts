/**
 * Publishing to a target the person owns.
 *
 * Octant operates no deployment infrastructure and offers no target of its own.
 * Everything here describes a place the user already has and a single act of
 * putting bytes there: which target, which revision, which build, and whose
 * decision. Nothing here carries a secret — a target names a credential, and
 * the host resolves it at the moment of use.
 */

import { Schema } from "effect";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { AggregateVersion, UtcTimestamp } from "./events";

const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.String.pipe(Schema.check(Schema.isGUID()), Schema.brand<B>(brand));

export const ShipTargetId = brandedUuid("ShipTargetId");
export type ShipTargetId = typeof ShipTargetId.Type;

export const ShipReceiptId = brandedUuid("ShipReceiptId");
export type ShipReceiptId = typeof ShipReceiptId.Type;

/** A digest the host measured itself, never one a caller asserted. */
export const ArtifactDigest = Schema.String.check(
  Schema.isMaxLength(128),
  Schema.makeFilter((value) => /^sha256:[0-9a-f]{64}$/.test(value)),
);

const GitRevision = Schema.String.check(Schema.makeFilter((value) => /^[0-9a-f]{40}$/.test(value)));

/**
 * A name for a credential, never the credential.
 *
 * An integration holds one of these and can do nothing with it: the host
 * resolves it through the broker at the moment of use and keeps the value.
 */
export const CredentialReference = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(256),
);
export type CredentialReference = typeof CredentialReference.Type;

/**
 * Well-known credential reference that instructs the host to use the person's
 * existing Git credential helper / SSH agent configured on this computer,
 * without storing or copying any secret into Octant.
 */
export const GIT_HOST_CREDENTIAL_REFERENCE = "git:host-helper" as const;

export function isValidShipRemoteName(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 128 &&
    !value.startsWith("-") &&
    /^[A-Za-z0-9._-]+$/.test(value)
  );
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

export function isValidShipBranchName(value: string): boolean {
  if (value.length === 0 || value.length > 255) return false;
  if (
    value.startsWith("-") ||
    value.startsWith("/") ||
    value.endsWith("/") ||
    value.startsWith(".") ||
    value.endsWith(".") ||
    value.endsWith(".lock")
  ) {
    return false;
  }
  if (
    value.includes("..") ||
    value.includes("//") ||
    value.includes("@{") ||
    value.includes("\\") ||
    hasControlCharacter(value) ||
    /[\s~^:?*[\]]/.test(value)
  ) {
    return false;
  }
  return value.split("/").every((segment) => segment.length > 0 && !segment.startsWith("."));
}

export function isValidShipArtifactDirectory(value: string): boolean {
  if (value.length === 0 || value.length > 512) return false;
  if (
    value.startsWith("/") ||
    value.includes("..") ||
    value.includes("\\") ||
    hasControlCharacter(value)
  ) {
    return false;
  }
  const segments = value.split("/");
  if (segments.includes(".git")) return false;
  return segments.every((segment) => segment.length > 0 && segment !== ".");
}

/**
 * Where a ship puts things.
 *
 * One kind today: a branch on a Git remote the person already has. Bytes go
 * from this machine to that remote with nothing in between — there is no relay
 * to add and no Octant-hosted alternative to fall back to.
 */
export const ShipDestination = Schema.Struct({
  kind: Schema.Literal("git-branch"),
  /** A remote already configured on the checkout, by name. */
  remoteName: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(128),
    Schema.makeFilter(isValidShipRemoteName),
  ),
  branch: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(255),
    Schema.makeFilter(isValidShipBranchName),
  ),
  /**
   * The directory the build writes, relative to the checkout root.
   *
   * It is the evidence, not the payload: the host measures it to prove a build
   * happened at this revision, and what actually travels to the remote is the
   * reviewed revision itself.
   */
  artifactDirectory: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(512),
    Schema.makeFilter(isValidShipArtifactDirectory),
  ),
});
export type ShipDestination = typeof ShipDestination.Type;

export const ShipTarget = Schema.Struct({
  id: ShipTargetId,
  /** The extension that contributed this target; core contributes none. */
  extensionId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  /** The checkout Project this target was configured for, when scoped to one. */
  projectId: Schema.optional(GuidString),
  displayName: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(120)),
  destination: ShipDestination,
  /**
   * Installed, trusted, and enabled are separate decisions; this is the last of
   * them. An installed target reaches nothing on its own.
   */
  enabled: Schema.Boolean,
  credentialReference: Schema.optional(CredentialReference),
  version: AggregateVersion,
  updatedAt: UtcTimestamp,
});
export type ShipTarget = typeof ShipTarget.Type;

/** What the host is about to publish, stated before it asks. */
export const ShipPlan = Schema.Struct({
  targetId: ShipTargetId,
  targetName: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(120)),
  destination: ShipDestination,
  revision: GitRevision,
  artifactDigest: ArtifactDigest,
  /** The run this host watched produce the build. */
  producedByRunId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
});
export type ShipPlan = typeof ShipPlan.Type;

export const ShipRefusalReason = Schema.Literals([
  "target-not-found",
  "target-not-enabled",
  "credential-unbound",
  "plan-mode",
  "checkout-dirty",
  "revision-not-reviewed",
  "artifact-unobserved",
  "artifact-digest-mismatch",
  "approval-required",
  "approval-not-per-act",
  "remote-unavailable",
  "publish-failed",
]);
export type ShipRefusalReason = typeof ShipRefusalReason.Type;

/** What one publication did, kept so what left the machine is answerable. */
export const ShipReceipt = Schema.Struct({
  receiptId: ShipReceiptId,
  targetId: ShipTargetId,
  destination: ShipDestination,
  revision: GitRevision,
  artifactDigest: ArtifactDigest,
  outcome: Schema.Literals(["published", "refused", "failed"]),
  reason: Schema.optional(ShipRefusalReason),
  detail: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512))),
  /** The approval this act rested on. Absent only when it never got that far. */
  approvalId: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128))),
  observedAt: UtcTimestamp,
})
  // A publication that happened rested on an approval, and one that did not
  // says why. Neither is optional in practice, so neither is optional here.
  .check(
    Schema.makeFilter(
      (receipt) =>
        (receipt.outcome === "published") === (receipt.approvalId !== undefined) &&
        (receipt.outcome === "published") === (receipt.reason === undefined),
    ),
  );
export type ShipReceipt = typeof ShipReceipt.Type;

export const ShipCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("register-ship-target"),
    threadId: GuidString,
    displayName: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(120)),
    destination: ShipDestination,
    extensionId: Schema.optional(
      Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
    ),
    credentialReference: Schema.optional(CredentialReference),
  }),
  Schema.Struct({
    kind: Schema.Literal("bind-ship-credential"),
    targetId: ShipTargetId,
    expectedVersion: AggregateVersion,
    credentialReference: CredentialReference,
  }),
  Schema.Struct({
    kind: Schema.Literal("enable-ship-target"),
    targetId: ShipTargetId,
    expectedVersion: AggregateVersion,
    enabled: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("plan-ship"),
    targetId: ShipTargetId,
    threadId: GuidString,
  }),
  Schema.Struct({
    kind: Schema.Literal("ship"),
    targetId: ShipTargetId,
    threadId: GuidString,
    /** The approval a person just gave for this exact plan. */
    approvalId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
    revision: GitRevision,
    artifactDigest: ArtifactDigest,
  }),
]);
export type ShipCommand = typeof ShipCommand.Type;

export const ShipResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ship-targets"),
    targets: Schema.Array(ShipTarget),
  }),
  Schema.Struct({ kind: Schema.Literal("ship-plan"), plan: ShipPlan }),
  Schema.Struct({ kind: Schema.Literal("ship-receipt"), receipt: ShipReceipt }),
  Schema.Struct({
    kind: Schema.Literal("ship-refused"),
    reason: ShipRefusalReason,
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type ShipResult = typeof ShipResult.Type;

export const ShipBuildRequest = Schema.Struct({
  targetId: ShipTargetId,
  threadId: GuidString,
});
export type ShipBuildRequest = typeof ShipBuildRequest.Type;

export const ShipBuildObservation = Schema.Struct({
  targetId: ShipTargetId,
  revision: GitRevision,
  artifactDirectory: ShipDestination.fields.artifactDirectory,
  artifactDigest: ArtifactDigest,
  producedByRunId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  observedAt: UtcTimestamp,
});
export type ShipBuildObservation = typeof ShipBuildObservation.Type;

export const ShipBuildResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ship-build-observed"),
    observation: ShipBuildObservation,
  }),
  Schema.Struct({
    kind: Schema.Literal("ship-refused"),
    reason: ShipRefusalReason,
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type ShipBuildResult = typeof ShipBuildResult.Type;

export const ShipApprovalRequest = Schema.Struct({
  targetId: ShipTargetId,
  threadId: GuidString,
  revision: GitRevision,
  artifactDigest: ArtifactDigest,
});
export type ShipApprovalRequest = typeof ShipApprovalRequest.Type;

export const ShipApprovalGrant = Schema.Struct({
  approvalId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  targetId: ShipTargetId,
  revision: GitRevision,
  artifactDigest: ArtifactDigest,
  expiresAt: UtcTimestamp,
});
export type ShipApprovalGrant = typeof ShipApprovalGrant.Type;

export const ShipApprovalResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ship-approved"),
    approval: ShipApprovalGrant,
  }),
  Schema.Struct({
    kind: Schema.Literal("ship-refused"),
    reason: ShipRefusalReason,
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type ShipApprovalResult = typeof ShipApprovalResult.Type;

export const ShipReceiptList = Schema.Struct({
  receipts: Schema.Array(ShipReceipt),
});
export type ShipReceiptList = typeof ShipReceiptList.Type;

export const SHIP_AGGREGATE_TYPE = "ship-target";
export const SHIP_EVENT_NAMES = {
  targetChanged: "ship-target-changed@1",
  shipped: "ship-recorded@1",
} as const;

export const decodeShipTarget = Schema.decodeUnknownSync(ShipTarget, STRICT_DECODE_OPTIONS);
export const decodeShipPlan = Schema.decodeUnknownSync(ShipPlan, STRICT_DECODE_OPTIONS);
export const decodeShipReceipt = Schema.decodeUnknownSync(ShipReceipt, STRICT_DECODE_OPTIONS);
export const decodeShipCommand = Schema.decodeUnknownSync(ShipCommand, STRICT_DECODE_OPTIONS);
export const decodeShipResult = Schema.decodeUnknownSync(ShipResult, STRICT_DECODE_OPTIONS);
export const decodeShipBuildRequest = Schema.decodeUnknownSync(
  ShipBuildRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeShipBuildObservation = Schema.decodeUnknownSync(
  ShipBuildObservation,
  STRICT_DECODE_OPTIONS,
);
export const decodeShipBuildResult = Schema.decodeUnknownSync(
  ShipBuildResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeShipApprovalRequest = Schema.decodeUnknownSync(
  ShipApprovalRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeShipApprovalGrant = Schema.decodeUnknownSync(
  ShipApprovalGrant,
  STRICT_DECODE_OPTIONS,
);
export const decodeShipApprovalResult = Schema.decodeUnknownSync(
  ShipApprovalResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeShipReceiptList = Schema.decodeUnknownSync(
  ShipReceiptList,
  STRICT_DECODE_OPTIONS,
);
