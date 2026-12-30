import { THREAD_ROUTE } from "./threadProtocol";
import { Schema } from "effect";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { HubMemberId, OwnerUnlockPrincipal } from "./hubAndSpokes";
import { ProjectId } from "./projects";
import { ThreadRetentionThreadId } from "./threadRetention";

// Owner devices ended with groups of computers. A journal written before then
// still holds these rows, so their shapes stay readable.

const digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
export const OwnerApprovalId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("OwnerApprovalId"),
);
export type OwnerApprovalId = typeof OwnerApprovalId.Type;
const TargetIdentity = {
  ownerMemberId: HubMemberId,
  hostMemberId: HubMemberId,
  mode: Schema.Literals([THREAD_ROUTE.checkout, THREAD_ROUTE.folder]),
  threadId: ThreadRetentionThreadId,
  projectId: ProjectId,
  requestId: OwnerApprovalId,
  targetVersion: digest,
  actionDigest: digest,
};
export const OWNER_APPROVAL_AUDIT_EVENT = "owner.runtime-approval-recorded@1";
export const OWNER_APPROVAL_AUDIT_AGGREGATE = "owner-runtime-approval";
export const OwnerApprovalAuditRecord = Schema.Struct({
  ...TargetIdentity,
  approved: Schema.Boolean,
  actingPrincipal: OwnerUnlockPrincipal,
  phase: Schema.Literals(["admitted", "delivered", "uncertain"]),
});
export const decodeOwnerApprovalAuditRecord = Schema.decodeUnknownSync(
  OwnerApprovalAuditRecord,
  STRICT_DECODE_OPTIONS,
);
export type OwnerApprovalAuditRecord = typeof OwnerApprovalAuditRecord.Type;
