import { Schema } from "effect";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { AppReleaseRing, AppUpdateFeed } from "./appUpdates";
import { AutomationThreadRoute, AutomationTrigger } from "./automation";
import { UtcTimestamp } from "./events";
import { ExtensionContentDigest } from "./extensionIdentity";
import { ExtensionCatalogEntryId, ExtensionCatalogId } from "./extensions";
import { HubMemberId } from "./hubAndSpokes";
import { ThreadRoute } from "./threadRoute";
import {
  OpenAiCompatibleProtocol,
  PermissionPersistence,
  ProviderExecutionPolicy,
  ProviderModelId,
  AnthropicCompatibleProtocol,
} from "./providers";

/**
 * Text that looks like a credential: a provider key prefix, a bearer header, or
 * a private-key block. An offer is configuration and carries no secret, so the
 * schema refuses such text in every free-text field. It is a floor under the
 * strict field lists, not the main defence: the main defence is that no offer
 * has a field a secret could occupy.
 */
const SECRET_SHAPE =
  /(?:\bsk-[A-Za-z0-9_-]{16,}|\bsk-ant-[A-Za-z0-9_-]{8,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bxox[abprs]-[A-Za-z0-9-]{10,}|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~+/-]{16,})/;

export function looksLikeSecret(text: string): boolean {
  return SECRET_SHAPE.test(text);
}

// Constructing a text schema has no side effects. A window reading membership
// metadata can skip the offer bodies and their automation dependencies.
const offeredText = /* @__NO_SIDE_EFFECTS__ */ (maxLength: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(maxLength),
    Schema.makeFilter((value) => !looksLikeSecret(value), {
      message: "An offer carries no secret.",
    }),
  );

/**
 * An endpoint address the offer may name: https, a host, and nothing a key
 * could ride in (no user, password, query, or fragment).
 */
export const OfferedEndpointUrl = Schema.String.check(
  Schema.isMaxLength(2_048),
  Schema.makeFilter(
    (value) => {
      try {
        const parsed = new URL(value);
        return (
          parsed.protocol === "https:" &&
          parsed.hostname !== "" &&
          parsed.username === "" &&
          parsed.password === "" &&
          parsed.search === "" &&
          parsed.hash === ""
        );
      } catch {
        return false;
      }
    },
    { message: "An offered endpoint is an https address with no credentials in it." },
  ),
);

/** One offer the hub made; the spoke's proposal and the hub's record share its id. */
export const HubOfferId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("HubOfferId"),
);
export type HubOfferId = typeof HubOfferId.Type;

/** Kinds a host can offer. The wire and journal also know historical plugin offers. */
export const HUB_OFFER_KINDS = [
  "update-channel",
  "agent-profile",
  "model-endpoint",
  "routine",
] as const;
export const HubOfferKind = Schema.Literals([...HUB_OFFER_KINDS, "plugin"]);
export type HubOfferKind = typeof HubOfferKind.Type;

/**
 * The kinds a spoke's person may let apply without asking (decision H5). A
 * routine and an endpoint row always ask.
 */
export const HUB_AUTO_APPLY_KINDS = ["update-channel", "agent-profile"] as const;
// Older links, saved preferences and RPC requests may still name the retired kind.
export const HubAutoApplyKind = Schema.Literals([...HUB_AUTO_APPLY_KINDS, "plugin"]);
export type HubAutoApplyKind = typeof HubAutoApplyKind.Type;

/**
 * Follow a release ring. `mirror` says the hub also serves a copy of the
 * signed feed document; the spoke fetches it and checks the feed's own
 * signature, which is the trust root, never the hub.
 */
export const UpdateChannelOffer = Schema.Struct({
  kind: Schema.Literal("update-channel"),
  channel: AppReleaseRing,
  mirror: Schema.optional(Schema.Literal(true)),
});
export type UpdateChannelOffer = typeof UpdateChannelOffer.Type;

/** Kept for saved proposals and messages from older hosts. No host installs these. */
export const PluginOffer = Schema.Struct({
  kind: Schema.Literal("plugin"),
  catalogId: ExtensionCatalogId,
  entryId: ExtensionCatalogEntryId,
  expectedDigest: ExtensionContentDigest,
});
export type PluginOffer = typeof PluginOffer.Type;

/** A profile without an id, a scope, or a secret: the spoke makes the id and owns the scope. */
export const AgentProfileOffer = Schema.Struct({
  kind: Schema.Literal("agent-profile"),
  displayName: offeredText(255),
  description: Schema.optional(offeredText(2_048)),
  // Smaller than a profile a person writes: an offer travels in one member-link body.
  instructions: Schema.optional(offeredText(16_384)),
  approvedSkillIds: Schema.Array(offeredText(128)).check(Schema.isMaxLength(64)),
  toolConstraints: Schema.Array(offeredText(128)).check(Schema.isMaxLength(64)),
  modelConstraints: Schema.Array(ProviderModelId).check(Schema.isMaxLength(64)),
  defaultExecutionPolicy: ProviderExecutionPolicy,
  defaultPermissionPersistence: PermissionPersistence,
  compatibleModes: Schema.Array(ThreadRoute).check(Schema.isMaxLength(8)),
});
export type AgentProfileOffer = typeof AgentProfileOffer.Type;

const manualModelIds = Schema.Array(ProviderModelId).check(
  Schema.isMaxLength(64),
  Schema.makeFilter((ids) => new Set(ids).size === ids.length, {
    message: "Model ids do not repeat.",
  }),
);

/**
 * A model endpoint row. It has no key field and no way to name a header, so
 * there is nowhere for a secret to ride; `authentication: "key"` says the row
 * will want a key the person adds on the spoke, and `"none"` that it takes none.
 */
export const ModelEndpointOffer = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("model-endpoint"),
    family: Schema.Literal("openai-compatible"),
    displayName: offeredText(255),
    baseUrl: OfferedEndpointUrl,
    protocol: OpenAiCompatibleProtocol,
    authentication: Schema.Literals(["key", "none"]),
    manualModelIds,
  }),
  Schema.Struct({
    kind: Schema.Literal("model-endpoint"),
    family: Schema.Literal("anthropic-compatible"),
    displayName: offeredText(255),
    baseUrl: OfferedEndpointUrl,
    protocol: AnthropicCompatibleProtocol,
    authentication: Schema.Literals(["key", "none"]),
    manualModelIds,
  }),
]);
export type ModelEndpointOffer = typeof ModelEndpointOffer.Type;

/**
 * A routine's name, task, and schedule. It names no Project, host, profile, or
 * authority: the spoke binds it to a Project of its own choosing and gives it
 * its own ceiling when its person applies it.
 */
export const RoutineOffer = Schema.Struct({
  kind: Schema.Literal("routine"),
  displayName: offeredText(160),
  taskPrompt: offeredText(16_384),
  mode: AutomationThreadRoute,
  trigger: AutomationTrigger,
});
export type RoutineOffer = typeof RoutineOffer.Type;

export const HubOfferBody = Schema.Union([
  UpdateChannelOffer,
  PluginOffer,
  AgentProfileOffer,
  ModelEndpointOffer,
  RoutineOffer,
]);
export type HubOfferBody = typeof HubOfferBody.Type;
export const decodeHubOfferBody = Schema.decodeUnknownSync(HubOfferBody, STRICT_DECODE_OPTIONS);

/** What the hub sends a spoke: the offer, with the id both sides keep it under. */
export const HubOfferDelivery = Schema.Struct({
  offerId: HubOfferId,
  offer: HubOfferBody,
});
export type HubOfferDelivery = typeof HubOfferDelivery.Type;
export const decodeHubOfferDelivery = Schema.decodeUnknownSync(
  HubOfferDelivery,
  STRICT_DECODE_OPTIONS,
);

/** What the spoke asks the hub for when an update-channel offer says it has a mirror. */
export const HubMirrorRequest = Schema.Struct({ offerId: HubOfferId });
export type HubMirrorRequest = typeof HubMirrorRequest.Type;
export const decodeHubMirrorRequest = Schema.decodeUnknownSync(
  HubMirrorRequest,
  STRICT_DECODE_OPTIONS,
);

/**
 * Why an offer, a proposal, or an apply came to nothing. The journal keeps this
 * word, never an offer's text.
 */
export const HubProvisionReason = Schema.Literals([
  "provision-service-off",
  "hub-role-off",
  "provision-not-granted",
  "kind-unsupported",
  "channel-not-allowed",
  "widens-authority",
  "proposals-full",
  "duplicate",
  "malformed",
  "expired",
  "unknown-offer",
  "needs-person",
  "mirror-unreachable",
  "mirror-untrusted",
  "mirror-unverifiable",
  "apply-failed",
  "answer-refused",
]);
export type HubProvisionReason = typeof HubProvisionReason.Type;

export const HubProvisionMode = Schema.Literals(["manual", "auto"]);
export type HubProvisionMode = typeof HubProvisionMode.Type;

/** How the hub's last attempt to hand one spoke one offer ended. */
export const HubOfferDeliveryResult = Schema.Literals(["proposed", "refused", "unreachable"]);
export type HubOfferDeliveryResult = typeof HubOfferDeliveryResult.Type;

/** The person on the hub turning the offer switch on or off. */
export const HubProvisionSwitchRequest = Schema.Struct({
  direct: Schema.optional(Schema.Literal(true)),
  enabled: Schema.Boolean,
});
export type HubProvisionSwitchRequest = typeof HubProvisionSwitchRequest.Type;
export const decodeHubProvisionSwitchRequest = Schema.decodeUnknownSync(
  HubProvisionSwitchRequest,
  STRICT_DECODE_OPTIONS,
);

/** The person on the hub making an offer; `memberIds` names the spokes, and absent means every spoke. */
export const HubOfferRequest = Schema.Struct({
  computerId: Schema.optional(HubMemberId),
  offer: HubOfferBody,
  /** The signed update feed document to mirror; only for an update-channel offer that says `mirror`. */
  mirrorFeed: Schema.optional(AppUpdateFeed),
  memberIds: Schema.optional(Schema.Array(HubMemberId).check(Schema.isMaxLength(256))),
});
export type HubOfferRequest = typeof HubOfferRequest.Type;
export const decodeHubOfferRequest = Schema.decodeUnknownSync(
  HubOfferRequest,
  STRICT_DECODE_OPTIONS,
);

export const HubOfferWithdrawRequest = Schema.Struct({ offerId: HubOfferId });
export type HubOfferWithdrawRequest = typeof HubOfferWithdrawRequest.Type;
export const decodeHubOfferWithdrawRequest = Schema.decodeUnknownSync(
  HubOfferWithdrawRequest,
  STRICT_DECODE_OPTIONS,
);

/** The person on a spoke applying or dismissing one proposal. A routine names the Project it binds to. */
export const HubProposalDecisionRequest = Schema.Struct({
  offerId: HubOfferId,
  projectId: Schema.optional(GuidString),
});
export type HubProposalDecisionRequest = typeof HubProposalDecisionRequest.Type;
export const decodeHubProposalDecisionRequest = Schema.decodeUnknownSync(
  HubProposalDecisionRequest,
  STRICT_DECODE_OPTIONS,
);

export const HubAutoApplyRequest = Schema.Struct({
  kind: HubAutoApplyKind,
  enabled: Schema.Boolean,
});
export type HubAutoApplyRequest = typeof HubAutoApplyRequest.Type;
export const decodeHubAutoApplyRequest = Schema.decodeUnknownSync(
  HubAutoApplyRequest,
  STRICT_DECODE_OPTIONS,
);

/** A proposal as Settings shows it. */
export const HubProposalView = Schema.Struct({
  from: Schema.optional(Schema.String),
  offerId: HubOfferId,
  offer: HubOfferBody,
  receivedAt: UtcTimestamp,
  expiresAt: UtcTimestamp,
});
export type HubProposalView = typeof HubProposalView.Type;
