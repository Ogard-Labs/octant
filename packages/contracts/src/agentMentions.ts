import { THREAD_ROUTE } from "./threadProtocol";
import { ThreadRoute } from "./threadRoute";
import { Schema } from "effect";
import { decodeHostAnswer } from "./hostAnswer";
import { PeerCapabilityTarget } from "./peerCapabilityTarget";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

/** Shared by the paired listener and the signed link carrying a Project's models. */
export const AGENT_MENTION_MAX_RESPONSE_BYTES = 1_048_576;

/**
 * An open thread, or a draft's Project when there is no thread yet. A linked
 * computer is queried only after the person chooses it. The search, if any,
 * filters the answer on this host and never travels to the linked computer.
 */
export const AgentMentionRequest = Schema.Struct({
  mode: ThreadRoute,
  threadId: Schema.optional(GuidString),
  projectId: Schema.optional(GuidString),
  member: Schema.optional(GuidString),
  destinationProjectId: Schema.optional(GuidString),
  search: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128))),
}).check(
  Schema.makeFilter(
    (request) => request.destinationProjectId === undefined || request.member !== undefined,
  ),
);
export type AgentMentionRequest = typeof AgentMentionRequest.Type;

const label = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(400));

/** Only eligible targets, never credentials or another computer's folder paths. */
export const AgentMentionCatalog = Schema.Struct({
  computers: Schema.Array(Schema.Struct({ memberId: GuidString, name: label })).check(
    Schema.isMaxLength(256),
  ),
  projects: Schema.Array(
    Schema.Struct({
      projectId: GuidString,
      name: label,
      mode: Schema.Literals([THREAD_ROUTE.folder, THREAD_ROUTE.checkout]),
    }),
  ).check(Schema.isMaxLength(256)),
  targets: Schema.Array(PeerCapabilityTarget).check(Schema.isMaxLength(256)),
});
export type AgentMentionCatalog = typeof AgentMentionCatalog.Type;

export const decodeAgentMentionRequest = Schema.decodeUnknownSync(
  AgentMentionRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentMentionCatalog = decodeHostAnswer(AgentMentionCatalog);
