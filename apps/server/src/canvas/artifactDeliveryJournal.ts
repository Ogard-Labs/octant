import { createHash, randomUUID } from "node:crypto";
import { Schema } from "effect";
import {
  ArtifactDeliveryStatus,
  ArtifactRoute,
  type ArtifactRoutingView,
} from "@octant/contracts/artifact-rules";
import type { Journal } from "../persistence/journal";
import type { EventRegistry } from "../persistence/eventRegistry";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

const rulesName = "storage.rule-changed";
const intentName = "storage.delivery-intent";
const outcomeName = "storage.delivery-outcome";
const stream = "storage-artifact-rules";
const aggregateId = "5fb6f86f-a7ee-4c0a-9ebf-a19ca46e3bf5";
const Digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const Key = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,128}$/));
const NumberField = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const ApprovedRule = Schema.Struct({
  rule: ArtifactRoute,
  // Each fingerprint covers the specific account and reviewed audience or physical folder.
  bindings: Schema.Array(Digest).check(Schema.isMaxLength(8)),
});
export type ApprovedRule = typeof ApprovedRule.Type;
const RuleChange = Schema.Struct({
  rules: Schema.Array(ApprovedRule).check(Schema.isMaxLength(64)),
});
const DeliveryIntent = Schema.Struct({
  operation: Schema.String.check(Schema.isGUID()),
  source: Key,
  version: Key,
  sequence: NumberField,
  ruleVersion: NumberField,
  destination: Key,
  date: Schema.String.check(Schema.isPattern(/^\d{4}-\d\d-\d\d$/)),
  target: Digest,
  part: Key,
  payload: Digest,
  location: Digest,
  numbered: Schema.optional(Schema.Boolean),
  expected: Schema.optional(Digest),
});
type DeliveryIntent = typeof DeliveryIntent.Type;
const DeliveryOutcome = Schema.Struct({
  operation: Schema.String.check(Schema.isGUID()),
  status: ArtifactDeliveryStatus,
  revision: Schema.optional(Digest),
});
export type DeliveryOutcome = typeof DeliveryOutcome.Type;

export function registerArtifactDeliveryEvents(registry: EventRegistry): void {
  registry
    .register(rulesName, 1, RuleChange)
    .register(intentName, 1, DeliveryIntent)
    .register(outcomeName, 1, DeliveryOutcome);
}

export function artifactDigest(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

interface Delivery {
  readonly intent: DeliveryIntent;
  readonly at: string;
  readonly outcome?: DeliveryOutcome;
}

/** One writer per host. The stream version rejects racing claims before any side effect. */
export class ArtifactDeliveryJournal {
  readonly #journal: Pick<Journal, "replayAggregate" | "append">;
  #version = 0;
  #rulesVersion = 0;
  #rules: ReadonlyArray<ApprovedRule> = [];
  readonly #operations = new Map<string, Delivery>();
  readonly #latest = new Map<string, Delivery>();
  readonly #verified = new Map<string, Delivery>();
  readonly #dates = new Map<string, string>();
  constructor(journal: Pick<Journal, "replayAggregate" | "append">) {
    this.#journal = journal;
    for (;;) {
      const page = journal.replayAggregate({
        aggregateId,
        aggregateType: stream,
        afterVersion: this.#version,
        limit: 256,
      });
      for (const event of page) this.#apply(event.eventName, event.payload, event.occurredAt);
      if (page.length < 256) break;
    }
  }
  get version(): number {
    return this.#rulesVersion;
  }
  get rules(): ReadonlyArray<ApprovedRule> {
    return this.#rules;
  }
  receipts(): ArtifactRoutingView["receipts"] {
    return [...this.#operations.values()]
      .slice(-32)
      .reverse()
      .map(({ intent, outcome, at }) => ({
        id: intent.operation,
        destination: intent.destination,
        source: intent.source,
        sequence: intent.sequence,
        at,
        status: outcome?.status ?? "unconfirmed",
      }));
  }
  date(source: string): string | undefined {
    return this.#dates.get(source);
  }
  latest(target: string): Delivery | undefined {
    return this.#latest.get(target);
  }
  verified(target: string): Delivery | undefined {
    return this.#verified.get(target);
  }
  canDeliver(
    target: string,
    source: Pick<DeliveryIntent, "sequence" | "version">,
    manual: boolean,
  ): boolean {
    const previous = this.latest(target);
    if (!previous) return true;
    const { intent, outcome } = previous;
    if (!outcome || outcome.status === "unconfirmed") return false;
    if (intent.sequence < source.sequence) return intent.version !== source.version;
    // Only a fresh manual review may retry the same version after a known failure.
    return (
      manual &&
      intent.sequence === source.sequence &&
      intent.version === source.version &&
      outcome.status !== "saved-local" &&
      outcome.status !== "saved-online"
    );
  }
  save(version: number, rules: ReadonlyArray<ApprovedRule>): void {
    if (version !== this.#rulesVersion) throw new Error("Review the updated storage rules first.");
    this.#append(rulesName, { rules });
  }
  claim(intent: DeliveryIntent, manual: boolean): boolean {
    if (!this.canDeliver(intent.target, intent, manual)) return false;
    if (intent.ruleVersion !== this.#rulesVersion) return false;
    this.#append(intentName, intent);
    return true;
  }
  finish(outcome: DeliveryOutcome): void {
    const entry = this.#operations.get(outcome.operation);
    if (!entry || entry.outcome !== undefined) throw new Error("No open delivery.");
    this.#append(outcomeName, outcome);
  }
  #append(eventName: string, payload: unknown): void {
    const occurredAt = new Date().toISOString();
    this.#journal.append({
      aggregate: { aggregateType: stream, aggregateId },
      expectedVersion: this.#version,
      events: [
        {
          eventName,
          eventId: randomUUID(),
          eventVersion: 1,
          correlationId: randomUUID(),
          occurredAt,
          actor: {
            kind: eventName === rulesName ? "local-user" : "system",
            actorId: OCTANT_LOCAL_ACTOR_ID,
          },
          payload,
        },
      ],
    });
    this.#apply(eventName, payload, occurredAt);
  }
  #apply(eventName: string, payload: unknown, at: string): void {
    this.#version++;
    if (eventName === rulesName) {
      this.#rules = Schema.decodeUnknownSync(RuleChange)(payload).rules;
      this.#rulesVersion = this.#version;
    } else if (eventName === intentName) {
      const intent = Schema.decodeUnknownSync(DeliveryIntent)(payload);
      const entry = { intent, at };
      this.#operations.set(intent.operation, entry);
      this.#latest.set(intent.target, entry);
      this.#dates.set(intent.source, intent.date);
    } else if (eventName === outcomeName) {
      const outcome = Schema.decodeUnknownSync(DeliveryOutcome)(payload);
      const previous = this.#operations.get(outcome.operation);
      if (!previous) throw new Error("Missing delivery claim.");
      const entry = { ...previous, outcome, at };
      this.#operations.set(outcome.operation, entry);
      this.#latest.set(entry.intent.target, entry);
      // Ordering and uncertain writes cover all cadences. Only a verified
      // unnumbered copy can become the baseline for Keep latest.
      if (outcome.status === "saved-local" && !entry.intent.numbered)
        this.#verified.set(entry.intent.target, entry);
    }
  }
}
