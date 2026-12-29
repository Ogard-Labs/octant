import { Schema } from "effect";
import { AutomationId } from "./automation";
import { NonNegativeInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

// A routine's webhook delivery log lives apart from `automation.ts` because
// only the Automations view reads it, and that module loads with the app.

/** How much of a webhook delivery's body, and of the prompt its run received, a detail shows. */
export const AUTOMATION_WEBHOOK_DELIVERY_SHOWN_BYTES = 64 * 1024;
const WebhookDeliveryText = Schema.String.check(
  Schema.isMaxLength(AUTOMATION_WEBHOOK_DELIVERY_SHOWN_BYTES),
);

/**
 * What came of an accepted delivery for one routine. The answer carries the
 * word as plain text, so a word a later host adds never refuses the whole
 * list in a window from before it.
 */
export const AUTOMATION_WEBHOOK_DELIVERY_RESULTS = [
  /** It started a run of the routine. */
  "started",
  /** The routine saw it and will run it when it can. */
  "waiting",
  /** The routine stopped with it, until the person reviews it. */
  "held",
  "conditions",
  "repeated",
  "folded",
  "too-old",
  "before-first-check",
  /** It started no run, and the host cannot tell for certain why. */
  "left-out",
] as const;
export type AutomationWebhookDeliveryResult = (typeof AUTOMATION_WEBHOOK_DELIVERY_RESULTS)[number];

/** One entry of a webhook routine's endpoint log: when, what became of it, and the delivery. */
export const AutomationWebhookDeliveryLogEntry = Schema.Struct({
  at: NonNegativeInt,
  outcome: Schema.String.check(Schema.isMaxLength(64)),
  /** One of AUTOMATION_WEBHOOK_DELIVERY_RESULTS; absent when the host knows none. */
  result: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
  deliveryId: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256))),
});
export type AutomationWebhookDeliveryLogEntry = typeof AutomationWebhookDeliveryLogEntry.Type;

export const AutomationWebhookDeliveriesResponse = Schema.Struct({
  kind: Schema.Literal("automation-webhook-deliveries"),
  automationId: AutomationId,
  deliveries: Schema.Array(AutomationWebhookDeliveryLogEntry).check(Schema.isMaxLength(50)),
});
export type AutomationWebhookDeliveriesResponse = typeof AutomationWebhookDeliveriesResponse.Type;

/**
 * One delivery as the spoke kept it, credentials and signatures already
 * gone, and the prompt the routine's run received when it started one.
 */
export const AutomationWebhookDeliveryResponse = Schema.Struct({
  kind: Schema.Literal("automation-webhook-delivery"),
  automationId: AutomationId,
  deliveryId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  request: Schema.Struct({
    method: Schema.optional(Schema.String.check(Schema.isMaxLength(16))),
    contentType: Schema.optional(Schema.String.check(Schema.isMaxLength(4096))),
    headers: Schema.Record(Schema.String, Schema.String),
    query: Schema.Record(Schema.String, Schema.String),
    body: Schema.optional(WebhookDeliveryText),
    bodyCut: Schema.Boolean,
  }),
  prompt: Schema.optional(WebhookDeliveryText),
  promptCut: Schema.optional(Schema.Boolean),
});
export type AutomationWebhookDeliveryResponse = typeof AutomationWebhookDeliveryResponse.Type;

export const AutomationWebhookDeliveryQueryResponse = Schema.Union([
  AutomationWebhookDeliveriesResponse,
  AutomationWebhookDeliveryResponse,
]);
export type AutomationWebhookDeliveryQueryResponse =
  typeof AutomationWebhookDeliveryQueryResponse.Type;
export const decodeAutomationWebhookDeliveryQueryResponse = Schema.decodeUnknownSync(
  AutomationWebhookDeliveryQueryResponse,
  STRICT_DECODE_OPTIONS,
);
