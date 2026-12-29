import { localPublicHost } from "./publicStandIn";
// Webhook endpoints on the spoke that owns them (decisions H33 and H34). The
// spoke mints each endpoint and its secret, shows the secret once, and hands
// the hub only the secret sealed to the hub's own sealing key. Stripe mints
// its own secret after it is given the URL, so a Stripe endpoint waits for its
// person to paste that secret and reaches the hub only then. A delivery the
// hub forwards is checked again here on its original bytes and claimed by its
// dedupe keys, which this spoke keeps seven days; only then does it become an
// event of the webhook source, which a routine reads through the ordinary
// integration-event path: framed outside content, run-first claims, and the
// routine's own allowance. Nothing in a payload reaches a routine's authority.

import { createHash } from "node:crypto";
import {
  AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX,
  AUTOMATION_WEBHOOK_CONDITIONS_MAX,
  AUTOMATION_WEBHOOK_ENDPOINT_FILTER,
  AUTOMATION_WEBHOOK_FOLD_BY_FILTER,
  AUTOMATION_WEBHOOK_FOLD_SECONDS_FILTER,
  AUTOMATION_WEBHOOK_INTEGRATION_ID,
  AUTOMATION_WEBHOOK_MAX_AGE_FILTER,
  AUTOMATION_WEBHOOK_REPLAY_KEY_FILTER,
  AUTOMATION_WEBHOOK_SOURCE_ID,
  HUB_WEBHOOK_MAX_ENDPOINTS_PER_SPOKE,
  HubMemberId,
  UtcTimestamp,
  WEBHOOK_DEDUPE_RETENTION_MS,
  WEBHOOK_HOLD_MS,
  WEBHOOK_TIMESTAMP_WINDOW_MS,
  WEBHOOK_PASTED_SECRET_SCHEMES,
  WEBHOOK_VERIFICATION_HEADERS,
  WebhookEndpointId,
  publicEntranceDropsHeader,
  webhookNameMarksCredential,
  type WebhookSignatureFormat,
  type AutomationIntegrationEvent,
  type HubMembershipChangedPayload,
  type HubSealingKey,
  type HubWebhookEndpointsUpdate,
  type WebhookDeliveryAnswer,
  type WebhookDeliveryEnvelope,
  type WebhookSignatureScheme,
} from "@octant/contracts";
import {
  decideWebhookDelivery,
  hubHybridSealingKeyPayload,
  hubSealingKeyPayload,
  readWebhookRoutineRules,
  replacedWebhookSecretKept,
  replacedWebhookSecretVerifies,
  foldWebhookDeliveries,
  webhookDeliveryMatches,
  webhookDeliveryTooOld,
  webhookEventData,
  webhookReplayKey,
  webhookReplayKeyReadsBody,
  webhookLeftOutReason,
  webhookFoldKey,
  type WebhookFold,
  type WebhookLeftOutReason,
  type WebhookRequest,
  type WebhookRoutineRules,
} from "@octant/domain";
import type { IntegrationEventSourceProvider } from "@octant/plugin-host/ports/integration";
import { Schema } from "effect";
import { WEBHOOK_KEY_LABELS } from "../automation/webhookRoutineInputs";
import { publicKeyFingerprint, verifySignature } from "./hubCrypto";
import {
  SPOKE_REPLACED_SECRETS_MAX,
  type HubStatePort,
  type SpokeWebhookDelivery,
  type SpokeWebhookEndpoint,
  type SpokeWebhookLogEntry,
  type SpokeWebhookState,
} from "./hubStateStore";
import {
  mintPublicId,
  mintWebhookSecret,
  sealPreviousWebhookSecret,
  sealWebhookSecret,
  readEnvelopeHeaders,
  verifiedWebhookDeliveryByAny,
} from "./publicEntranceCrypto";
import type { WebhookBodyFiles, WebhookDeliveryCopy } from "./webhookBodyFiles";

const decodeEndpointId = Schema.decodeUnknownSync(WebhookEndpointId);
const decodeMemberId = Schema.decodeUnknownSync(HubMemberId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const EVENT_DATA_MAX = 2_048;
const EVENTS_PER_READ = 128;
const LOG_MAX = 50;
const DELIVERIES_MAX = 1_024;
const CLAIMED_MAX = 50_000;
// A routine takes at most 32 waiting events at one look, so a spoke takes no
// more than this many unread deliveries per endpoint; the rest stay on the hub.
// A folded burst holds one of them however long it runs.
const UNREAD_PER_ENDPOINT_MAX = 20;
/** Headers that only prove a delivery; they are checked and never kept past that. */
const VERIFICATION_HEADERS: ReadonlySet<string> = new Set(WEBHOOK_VERIFICATION_HEADERS);
/** The longest part after `whsec_` a pasted Stripe secret may have; it bounds the published list. */
export const STRIPE_SECRET_BODY_MAX = 240;
/** Stripe's signing secret as its dashboard shows it; Stripe keys the HMAC with the whole string. */
const STRIPE_SECRET = new RegExp(`^whsec_[A-Za-z0-9+/=_-]{16,${STRIPE_SECRET_BODY_MAX}}$`);
/** A signed-body sender's secret: printable text, as long as a pasted Stripe one may be. */
const HMAC_SECRET = new RegExp(`^[\\x21-\\x7e]{16,${STRIPE_SECRET_BODY_MAX + "whsec_".length}}$`);

/**
 * The hub this spoke hands its endpoints to, and each named standby when the
 * spoke's person ticked Standby, over the pinned private transport. The hub is
 * always first.
 */
export interface SpokeWebhookHubPort {
  /** Each recipient's member id and the identity-key fingerprint the hub-signed roster lists for it. */
  readonly targets: () => ReadonlyArray<{
    readonly memberId: string;
    readonly fingerprint: string;
  }>;
  /** Every member that could hold copies (the hub and each named standby), ticked or not. */
  readonly named?: () => ReadonlyArray<string>;
  /**
   * The sequence of the hub-signed roster the targets came from. A standby
   * taken out of the order forgets its copies, and one put back gets the same
   * member id, so a new roster sends the list again.
   */
  readonly copyEpoch?: () => string;
  readonly sealingKey: (memberId: string) => Promise<HubSealingKey | undefined>;
  readonly sendEndpoints: (memberId: string, update: HubWebhookEndpointsUpdate) => Promise<boolean>;
}

export interface SpokeWebhookServiceOptions {
  readonly state: HubStatePort;
  /** Whether this spoke's person ticked Public in the hub grant. Read on every request. */
  readonly publicGranted: () => boolean;
  /** Whether this host's person paused remote access; a paused spoke takes no delivery. */
  readonly remoteAccessPaused: () => boolean;
  /** Absent in a test that has no hub; then nothing is published. */
  readonly hub: SpokeWebhookHubPort | undefined;
  readonly record: (change: HubMembershipChangedPayload) => void;
  readonly now: () => number;
  /** Where each accepted delivery's body waits until a routine reads it. */
  readonly bodies: WebhookBodyFiles;
}

export type SpokeWebhookCreated =
  | {
      readonly status: "created";
      readonly endpointId: string;
      /** Shown to the person once; it is never read back. */
      readonly secret: string;
      readonly path: string;
      readonly published: boolean;
    }
  /** A Stripe endpoint: give Stripe the URL, then paste the secret Stripe shows. */
  | {
      readonly status: "awaiting-secret";
      readonly endpointId: string;
      readonly path: string;
    }
  | {
      readonly status: "refused";
      /**
       * `missing-signature-format`: an `hmac-sha256` endpoint names no signature
       * header. `signature-header-dropped`: it names one the public entrance
       * never passes on, so no delivery could carry its signature.
       */
      readonly kind:
        | "public-not-granted"
        | "unknown-endpoint"
        | "full"
        | "missing-signature-format"
        | "signature-header-dropped";
    };

export type SpokeWebhookSecretSet =
  | { readonly status: "set"; readonly published: boolean }
  | {
      readonly status: "refused";
      /**
       * `scheme-mints-its-own`: the endpoint's scheme uses the secret this spoke
       * minted, not a pasted one. `too-many-replaced-secrets`: the paste would
       * drop a replaced secret whose day is not over.
       */
      readonly kind:
        | "public-not-granted"
        | "unknown-endpoint"
        | "scheme-mints-its-own"
        | "invalid-secret"
        | "too-many-replaced-secrets";
    };

export interface SpokeWebhookView {
  readonly endpoints: ReadonlyArray<{
    readonly endpointId: string;
    readonly scheme: WebhookSignatureScheme;
    readonly label: string;
    readonly createdAt: number;
    readonly path: string;
    readonly deliveries: number;
    /** A Stripe endpoint whose secret has not been pasted; it takes no delivery yet. */
    readonly awaitingSecret: boolean;
  }>;
  readonly log: SpokeWebhookState["log"];
  readonly published: boolean;
}

const LOCAL_WINDOW = { kind: "local-window" } as const;

function empty(): SpokeWebhookState {
  return { endpoints: [], deliveries: [], claimed: [], log: [] };
}

function eventData(body: Buffer): string {
  const text = body.toString("utf8");
  // Bytes that are not text say so instead of arriving as noise.
  if (Buffer.from(text, "utf8").equals(body) === false) {
    return `A binary payload of ${body.length} bytes.`;
  }
  return text.length <= EVENT_DATA_MAX
    ? text
    : `${text.slice(0, EVENT_DATA_MAX - 40)}\n[payload cut at ${EVENT_DATA_MAX} characters]`;
}

export class SpokeWebhookService {
  readonly #options: SpokeWebhookServiceOptions;
  /** Whether Public was ticked at the last list the hub took; unticking it withdraws every endpoint. */
  #publishedGranted: boolean | undefined;
  /** One publication at a time, so an older list can never reach the hub after a newer one. */
  #publishing: Promise<boolean> = Promise.resolve(true);
  /** Counts endpoint changes; a send clears `unpublished` only if none came while it was out. */
  #revision = 0;
  #publishedRecipients: string | undefined;
  /** Which verified sealing key each recipient last received endpoints under (`v1:...` or `v2:xwing:...`). */
  #publishedSealingKeys = new Map<string, string>();

  constructor(options: SpokeWebhookServiceOptions) {
    this.#options = options;
    this.#sweepBodies();
  }

  /** At start: a body file no unread delivery names is left from a crash or an older read. */
  #sweepBodies(): void {
    try {
      const held = this.#load();
      const kept = new Map<string, Set<string>>(
        held.endpoints.map((endpoint) => [String(endpoint.endpointId), new Set<string>()]),
      );
      for (const delivery of held.deliveries) {
        if (delivery.readAt === undefined)
          kept.get(String(delivery.endpointId))?.add(delivery.deliveryId);
      }
      const logged = new Map<string, Set<string>>();
      for (const entry of held.log) {
        if (entry.deliveryId === undefined) continue;
        const names = logged.get(entry.endpointId) ?? new Set<string>();
        names.add(entry.deliveryId);
        logged.set(entry.endpointId, names);
      }
      this.#options.bodies.sweep(kept, logged);
    } catch {
      /* An unreadable state or folder is swept at the next start. */
    }
  }

  view(): SpokeWebhookView {
    const held = this.#load();
    return {
      endpoints: held.endpoints.map((endpoint) => ({
        endpointId: String(endpoint.endpointId),
        scheme: endpoint.scheme,
        label: endpoint.label,
        createdAt: endpoint.createdAt,
        path: `/hooks/${String(endpoint.endpointId)}`,
        deliveries: held.deliveries.filter(
          (delivery) => String(delivery.endpointId) === String(endpoint.endpointId),
        ).length,
        awaitingSecret: endpoint.secret === undefined,
      })),
      log: held.log,
      published: held.unpublished !== true,
    };
  }

  /**
   * Mints a new endpoint and its secret, then hands the hub its sealed copy.
   * A Stripe endpoint gets no secret here; it waits for {@link setSecret}. An
   * `hmac-sha256` endpoint gets one the person may give its sender, or replace
   * with the sender's own through {@link setSecret}.
   */
  async create(input: {
    readonly scheme: WebhookSignatureScheme;
    readonly label: string;
    readonly signature?: WebhookSignatureFormat;
    readonly formerIds?: ReadonlyArray<WebhookEndpointId>;
  }): Promise<SpokeWebhookCreated> {
    if (!this.#options.publicGranted()) return { status: "refused", kind: "public-not-granted" };
    if (input.scheme === "hmac-sha256" && input.signature === undefined) {
      return { status: "refused", kind: "missing-signature-format" };
    }
    if (input.signature !== undefined && publicEntranceDropsHeader(input.signature.header)) {
      return { status: "refused", kind: "signature-header-dropped" };
    }
    const held = this.#load();
    if (held.endpoints.length >= HUB_WEBHOOK_MAX_ENDPOINTS_PER_SPOKE) {
      return { status: "refused", kind: "full" };
    }
    const endpoint: SpokeWebhookEndpoint = {
      endpointId: decodeEndpointId(mintPublicId()),
      scheme: input.scheme,
      ...(input.scheme === "stripe" ? {} : { secret: mintWebhookSecret() }),
      ...(input.scheme === "hmac-sha256" && input.signature !== undefined
        ? { signature: input.signature }
        : {}),
      label: input.label.trim().slice(0, 128) || "Webhook",
      createdAt: this.#options.now(),
      ...(input.formerIds === undefined || input.formerIds.length === 0
        ? {}
        : { formerIds: input.formerIds.slice(-8) }),
    };
    this.#revision += 1;
    this.#save({ ...held, endpoints: [...held.endpoints, endpoint], unpublished: true });
    this.#options.record({ change: "webhook-endpoint-created", actingPrincipal: LOCAL_WINDOW });
    const published = await this.publish();
    const path = `/hooks/${String(endpoint.endpointId)}`;
    return endpoint.secret === undefined
      ? { status: "awaiting-secret", endpointId: String(endpoint.endpointId), path }
      : {
          status: "created",
          endpointId: String(endpoint.endpointId),
          secret: endpoint.secret,
          path,
          published,
        };
  }

  /**
   * Takes the secret a sender minted for one of this spoke's Stripe or
   * `hmac-sha256` endpoints, first or after the person rolled it, and hands
   * the hub its sealed copy. The other schemes keep the secret this spoke
   * minted. New deliveries signed
   * with a replaced secret are still taken for a day, as Stripe itself does,
   * and the secret is kept a further hold after that, because the hub answered
   * Stripe for what it holds and Stripe will not send those deliveries again.
   * So a paste that would have to drop one still kept is refused.
   */
  async setSecret(
    endpointId: string,
    secret: string,
    asked?: { readonly threadId: string; readonly confirmedOnCard: boolean },
  ): Promise<SpokeWebhookSecretSet> {
    if (!this.#options.publicGranted()) return { status: "refused", kind: "public-not-granted" };
    const held = this.#load();
    const endpoint = held.endpoints.find((entry) => String(entry.endpointId) === endpointId);
    if (endpoint === undefined) return { status: "refused", kind: "unknown-endpoint" };
    if (!WEBHOOK_PASTED_SECRET_SCHEMES.includes(endpoint.scheme)) {
      return { status: "refused", kind: "scheme-mints-its-own" };
    }
    const trimmed = secret.trim();
    if (!(endpoint.scheme === "stripe" ? STRIPE_SECRET : HMAC_SECRET).test(trimmed)) {
      return { status: "refused", kind: "invalid-secret" };
    }
    const now = this.#options.now();
    // A secret pasted back becomes the current one again, so it leaves the list.
    const previousSecrets = [
      ...keptPrevious(endpoint, now).filter((previous) => previous.secret !== trimmed),
      ...(endpoint.secret === undefined || endpoint.secret === trimmed
        ? []
        : [{ secret: endpoint.secret, until: now + WEBHOOK_HOLD_MS }]),
    ];
    if (previousSecrets.length > SPOKE_REPLACED_SECRETS_MAX) {
      return { status: "refused", kind: "too-many-replaced-secrets" };
    }
    const { previousSecrets: _replaced, ...rest } = endpoint;
    this.#revision += 1;
    this.#save({
      ...held,
      endpoints: held.endpoints.map((entry) =>
        entry === endpoint
          ? {
              ...rest,
              secret: trimmed,
              ...(previousSecrets.length === 0 ? {} : { previousSecrets }),
            }
          : entry,
      ),
      unpublished: true,
    });
    this.#options.record({
      change: "webhook-endpoint-secret-set",
      actingPrincipal: LOCAL_WINDOW,
      ...(asked === undefined ? {} : { webhookSecretAskedIn: asked }),
    });
    return { status: "set", published: await this.publish() };
  }

  /**
   * A new URL and secret with the same scheme and label; the old pair stops at
   * once. The new endpoint remembers the ids it replaced, so a routine that
   * named the old one reads the new one without being edited or re-armed.
   */
  async rotate(endpointId: string): Promise<SpokeWebhookCreated> {
    const held = this.#load();
    const old = held.endpoints.find((endpoint) => String(endpoint.endpointId) === endpointId);
    if (old === undefined) return { status: "refused", kind: "unknown-endpoint" };
    // Checked before the old one goes, so a refused rotate leaves it working.
    if (!this.#options.publicGranted()) return { status: "refused", kind: "public-not-granted" };
    this.#drop(endpointId);
    return this.create({
      scheme: old.scheme,
      label: old.label,
      ...(old.signature === undefined ? {} : { signature: old.signature }),
      formerIds: [...(old.formerIds ?? []), old.endpointId],
    });
  }

  async remove(
    endpointId: string,
  ): Promise<
    | { readonly status: "removed" }
    | { readonly status: "refused"; readonly kind: "unknown-endpoint" }
  > {
    if (!this.#drop(endpointId)) return { status: "refused", kind: "unknown-endpoint" };
    await this.publish();
    return { status: "removed" };
  }

  /**
   * Hands the hub, and each standby the spoke lets stand in, every endpoint
   * with its secret sealed to each recipient's own sealing key. A key is taken
   * only when its signer is the member the hub-signed roster lists. An empty
   * list withdraws everything; without Public, that is what is sent. It counts
   * as published only once every recipient took it.
   */
  publish(): Promise<boolean> {
    const next = this.#publishing.then(
      () => this.#publishNow(),
      () => this.#publishNow(),
    );
    this.#publishing = next.catch(() => false);
    return next;
  }

  async #publishNow(): Promise<boolean> {
    const hub = this.#options.hub;
    const targets = hub?.targets() ?? [];
    if (hub === undefined || targets.length === 0) return false;
    // The roster these targets came from, read before any send awaits: one
    // that changes while the list is out must not count as published.
    const epoch = hub.copyEpoch?.() ?? "";
    const revision = this.#revision;
    const held = this.#load();
    const now = this.#options.now();
    // A Stripe endpoint still waiting for its secret has nothing the hub could check.
    const endpoints = this.#options.publicGranted()
      ? held.endpoints.flatMap((endpoint) =>
          endpoint.secret === undefined ? [] : [{ ...endpoint, secret: endpoint.secret }],
        )
      : [];
    const keys = new Map<string, VerifiedSealingTarget>();
    if (endpoints.length > 0) {
      for (const target of targets) {
        const verified = verifyTargetSealingKey(target, await hub.sealingKey(target.memberId));
        if (verified !== undefined) keys.set(target.memberId, verified);
      }
      // Without the hub's own key there is nothing the hub could open.
      if (!keys.has(targets[0]?.memberId ?? "")) return false;
    }
    const state = this.#options.state.load();
    const local = localPublicHost(state);
    const spokeMemberId = local ? decodeMemberId(local) : state.link?.selfMemberId;
    if (endpoints.length > 0 && spokeMemberId === undefined) return false;
    // Each recipient gets only the copy sealed to its own key, preferring its
    // verified v2 hybrid X-Wing key and falling back to v1 P-256 otherwise.
    const updateFor = (target: VerifiedSealingTarget | undefined): HubWebhookEndpointsUpdate => ({
      endpoints:
        spokeMemberId === undefined || target === undefined
          ? []
          : endpoints.map((endpoint) => ({
              endpointId: endpoint.endpointId,
              spokeMemberId,
              scheme: endpoint.scheme,
              ...(endpoint.signature === undefined ? {} : { signature: endpoint.signature }),
              sealedSecrets: (() => {
                const base = {
                  endpointId: String(endpoint.endpointId),
                  recipientMemberId: decodeMemberId(String(target.key.memberId)),
                };
                const recipient =
                  target.hybridPublicKey === undefined
                    ? { ...base, recipientPublicKey: target.key.sealingPublicKey }
                    : { ...base, recipientHybridPublicKey: target.hybridPublicKey };
                // The current copy comes first: a holder that opens only the
                // first one for its member id checks with the current secret.
                return [
                  sealWebhookSecret({ ...recipient, secret: endpoint.secret }),
                  ...keptPrevious(endpoint, now).map((previous) =>
                    sealPreviousWebhookSecret({ ...recipient, ...previous }),
                  ),
                ];
              })(),
            })),
    });
    const granted = this.#options.publicGranted();
    const recipients = targets.map((target) => target.memberId);
    let complete = endpoints.length === 0 || keys.size === targets.length;
    for (const target of targets) {
      if (endpoints.length > 0 && !keys.has(target.memberId)) continue;
      if (!(await hub.sendEndpoints(target.memberId, updateFor(keys.get(target.memberId))))) {
        complete = false;
      }
    }
    // A standby the person withdrew (Standby unticked, or out of the order)
    // is sent an empty list, so it keeps no sealed secret it was not meant to.
    for (const memberId of hub.named?.() ?? []) {
      if (recipients.includes(memberId)) continue;
      if (!(await hub.sendEndpoints(memberId, { endpoints: [] }))) complete = false;
    }
    // An endpoint made or removed while this list was out is not in it; the
    // flag stays, and the next look sends the newer list.
    if (complete && revision === this.#revision) {
      this.#publishedGranted = granted;
      this.#publishedRecipients = `${recipients.join(",")}@${epoch}`;
      this.#publishedSealingKeys = new Map(
        Array.from(keys.entries(), ([memberId, verified]) => [memberId, verified.marker]),
      );
      const { unpublished: _unpublished, ...rest } = this.#load();
      this.#save(rest);
    } else if (!complete) {
      this.#save({ ...this.#load(), unpublished: true });
    }
    return complete;
  }

  /**
   * Sends the list again when the hub has not taken it, when Public or the
   * recipient roster changed, or when a recipient that previously published
   * only a v1 P-256 key now publishes a verified hybrid key.
   */
  async look(): Promise<void> {
    this.#dropEndedPrevious();
    const granted = this.#options.publicGranted();
    const targets = this.#options.hub?.targets() ?? [];
    const recipients = targets.map((target) => target.memberId);
    const sameShape =
      this.#load().unpublished !== true &&
      granted === this.#publishedGranted &&
      `${recipients.join(",")}@${this.#options.hub?.copyEpoch?.() ?? ""}` ===
        this.#publishedRecipients;
    if (sameShape) {
      const hasSecrets =
        granted && this.#load().endpoints.some((endpoint) => endpoint.secret !== undefined);
      const legacyTargets = hasSecrets
        ? targets.filter(
            (target) => !this.#publishedSealingKeys.get(target.memberId)?.startsWith("v2:"),
          )
        : [];
      if (legacyTargets.length === 0) return;
      let upgraded = false;
      for (const target of legacyTargets) {
        const verified = verifyTargetSealingKey(
          target,
          await this.#options.hub?.sealingKey(target.memberId),
        );
        if (
          verified !== undefined &&
          verified.marker !== this.#publishedSealingKeys.get(target.memberId)
        ) {
          upgraded = true;
          break;
        }
      }
      if (!upgraded) return;
    }
    await this.publish();
  }

  /** A delivery the hub, or a standing-in standby, forwarded. */
  receive(envelope: WebhookDeliveryEnvelope): WebhookDeliveryAnswer {
    if (!this.#options.publicGranted()) return { status: "refused", kind: "public-not-granted" };
    // Pause refuses this spoke's deliveries; the hub keeps them for the hold,
    // so a resume within a day still runs what arrived.
    if (this.#options.remoteAccessPaused()) return { status: "refused", kind: "paused" };
    const now = this.#options.now();
    const loaded = this.#load();
    const held = this.#prune(loaded, now);
    const endpointId = String(envelope.endpointId);
    const endpoint = held.endpoints.find((entry) => String(entry.endpointId) === endpointId);
    const secret = endpoint?.secret;
    if (endpoint === undefined || secret === undefined) {
      return { status: "refused", kind: "unknown-endpoint" };
    }
    const body = Buffer.from(envelope.body, "base64");
    const outcome = (result: WebhookDeliveryAnswer, deliveryId?: string): WebhookDeliveryAnswer => {
      const latest = this.#load();
      const log = [
        ...latest.log,
        {
          at: now,
          endpointId,
          outcome: result.status === "refused" ? result.kind : result.status,
          ...(deliveryId === undefined ? {} : { deliveryId }),
        },
      ];
      const kept = log.slice(-LOG_MAX);
      this.#save({ ...latest, log: kept });
      this.#dropLogCopies(log.slice(0, log.length - kept.length), kept);
      return result;
    };
    const reading = readEnvelopeHeaders(endpoint, envelope);
    if (reading.status === "refused") return outcome({ status: "refused", kind: reading.kind });
    const verified = verifiedWebhookDeliveryByAny({
      scheme: endpoint.scheme,
      secrets: [
        secret,
        ...keptPrevious(endpoint, now)
          .filter((previous) =>
            replacedWebhookSecretVerifies({
              until: previous.until,
              receivedAtMs: envelope.receivedAt,
              nowMs: now,
            }),
          )
          .map((previous) => previous.secret),
      ],
      reading,
      body,
      // The hub minted an `hmac-sha256` delivery's id; the other schemes name their own.
      mintedId: envelope.deliveryId,
    });
    const claimed = new Set(
      held.claimed
        .filter((entry) => entry.key.startsWith(`${endpointId}|`))
        .map((entry) => entry.key),
    );
    // The hub may hold a delivery up to a day, so its timestamp is judged at the
    // time the hub received it, and that time must itself be inside the hold.
    // The hub's clock may lead this one by as much as a signature may.
    const decision =
      envelope.receivedAt > now + WEBHOOK_TIMESTAMP_WINDOW_MS ||
      now - envelope.receivedAt > WEBHOOK_HOLD_MS
        ? ({ status: "refused", kind: "stale-timestamp" } as const)
        : decideWebhookDelivery({
            endpointEnabled: true,
            signatureMatches: verified !== undefined,
            ...(reading.timestampMs === undefined ? {} : { timestampMs: reading.timestampMs }),
            nowMs: envelope.receivedAt,
            dedupeKeys: verified?.keys ?? [],
            claimed: (key) => claimed.has(`${endpointId}|${key}`),
          });
    if (decision.status === "duplicate") return outcome({ status: "duplicate" });
    if (decision.status === "refused") return outcome({ status: "refused", kind: decision.kind });
    // An accepted decision always has a verified delivery; this narrows it.
    if (verified === undefined) return outcome({ status: "refused", kind: "bad-signature" });
    // Dedupe keys are the only replay guard for GitHub, so they are never
    // evicted to make room; a spoke that is full, or whose routine has not read
    // what it holds, answers busy and the hub keeps the delivery for a later look.
    const unread = held.deliveries.filter(
      (entry) => String(entry.endpointId) === endpointId && entry.readAt === undefined,
    ).length;
    const room = claimsWithRoom(held.claimed, decision.claimKeys.length);
    if (unread >= UNREAD_PER_ENDPOINT_MAX || room === undefined) {
      return outcome({ status: "refused", kind: "busy" });
    }
    const delivery: SpokeWebhookDelivery = {
      endpointId: endpoint.endpointId,
      deliveryId: verified.deliveryId,
      receivedAt: envelope.receivedAt,
      ...(reading.event === undefined
        ? {}
        : { event: reading.event.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 64) }),
      ...(envelope.method === undefined ? {} : { method: envelope.method }),
      data: eventData(body),
    };
    // The body is on disk before its row, so a crash leaves only an orphan
    // file, which the next start removes. A spoke that cannot keep the body
    // answers busy, and the hub keeps the delivery for a later look.
    const request = keptRequest(envelope, body, endpoint.signature?.header);
    try {
      this.#options.bodies.write(endpointId, delivery.deliveryId, request);
    } catch {
      return outcome({ status: "refused", kind: "busy" });
    }
    try {
      this.#options.bodies.writeLog(endpointId, delivery.deliveryId, request);
    } catch {
      /* The delivery still runs; only opening it later shows nothing. */
    }
    this.#save({
      ...held,
      deliveries: keepUnread([...held.deliveries, delivery]),
      claimed: [
        ...room,
        ...decision.claimKeys.map((key) => ({ key: `${endpointId}|${key}`, at: now })),
      ],
    });
    // A delivery left unread past the retention leaves with its body, once its
    // row is gone; a file a failed delete leaves is swept at the next start.
    for (const pruned of loaded.deliveries) {
      if (held.deliveries.includes(pruned)) continue;
      try {
        this.#options.bodies.remove(String(pruned.endpointId), [pruned.deliveryId]);
      } catch {
        /* Swept at the next start. */
      }
    }
    return outcome({ status: "accepted" }, delivery.deliveryId);
  }

  /**
   * The endpoint a routine that names this id reads: the endpoint itself, or
   * the one that replaced it when it was rotated.
   */
  #liveEndpoint(endpointId: string, held = this.#load()): SpokeWebhookEndpoint | undefined {
    return held.endpoints.find(
      (entry) =>
        String(entry.endpointId) === endpointId ||
        (entry.formerIds ?? []).some((former) => String(former) === endpointId),
    );
  }

  /** The ids a routine may name for this endpoint: its own and the ones it replaced. */
  endpointIds(endpointId: string): ReadonlyArray<string> {
    const live = this.#liveEndpoint(endpointId);
    return live === undefined
      ? []
      : [String(live.endpointId), ...(live.formerIds ?? []).map(String)];
  }

  /**
   * The log entries, newest first, of the endpoint a routine that names this
   * id reads, and of the ids that endpoint replaced, so a rotate keeps its
   * history in the routine's detail.
   */
  deliveryLog(
    endpointId: string,
  ): ReadonlyArray<SpokeWebhookLogEntry & { readonly eventId?: string }> {
    const held = this.#load();
    const live = this.#liveEndpoint(endpointId, held);
    const liveId = live === undefined ? undefined : String(live.endpointId);
    const ids = new Set(
      live === undefined
        ? [endpointId]
        : [String(live.endpointId), ...(live.formerIds ?? []).map(String)],
    );
    // Only the live endpoint's kept copies can still be opened: a rotate or a
    // remove deleted the rest, so those entries list without a delivery id.
    return held.log
      .filter((entry) => ids.has(entry.endpointId))
      .map((entry) => {
        const { deliveryId, ...rest } = entry;
        return deliveryId === undefined || entry.endpointId !== liveId
          ? rest
          : { ...entry, eventId: eventIdOf({ endpointId: entry.endpointId, deliveryId }) };
      })
      .toReversed();
  }

  /**
   * One logged delivery's request as the spoke kept it, and the event id a
   * routine's run names it by. Nothing once it has left the log, or once the
   * endpoint it reached was rotated away and its copies went with it.
   */
  deliveryDetail(
    endpointId: string,
    deliveryId: string,
  ): (WebhookDeliveryCopy & { readonly eventId: string }) | undefined {
    const live = this.#liveEndpoint(endpointId);
    if (live === undefined) return undefined;
    const liveId = String(live.endpointId);
    const logged = this.#load().log.some(
      (entry) => entry.endpointId === liveId && entry.deliveryId === deliveryId,
    );
    if (!logged) return undefined;
    const copy = this.#options.bodies.readLog(liveId, deliveryId);
    if (copy === undefined) return undefined;
    return { ...copy, eventId: eventIdOf({ endpointId: liveId, deliveryId }) };
  }

  /**
   * Why a routine with these filters left out these events of its endpoint,
   * judged again from the copies the log keeps. An event is absent when the
   * copy, or the record of its replay key, no longer says for certain. It
   * records nothing. It gives way before it reads the spoke's state and
   * between copies, since that state may hold 50,000 claims, a full log holds
   * fifty copies of 64 KiB, and this thread serves every window.
   */
  async leftOutReasons(input: {
    readonly endpointId: string;
    readonly filters: Readonly<Record<string, string>>;
    /** Each event with the time of the look that left it out. */
    readonly events: ReadonlyArray<{ readonly id: string; readonly at: number }>;
  }): Promise<ReadonlyMap<string, WebhookLeftOutReason>> {
    const reasons = new Map<string, WebhookLeftOutReason>();
    const reading = readWebhookRoutineRules(input.filters);
    if (reading.status === "refused") return reasons;
    const { rules } = reading;
    await giveWay();
    const held = this.#load();
    const live = this.#liveEndpoint(input.endpointId, held);
    if (live === undefined) return reasons;
    const endpointId = String(live.endpointId);
    const firstOf =
      rules.replayKey === undefined ? undefined : replayRecords(held, live, rules.replayKey);
    const logged = new Map(
      held.log.flatMap(({ deliveryId, ...entry }) =>
        deliveryId === undefined || entry.endpointId !== endpointId
          ? []
          : [[eventIdOf({ endpointId, deliveryId }), deliveryId] as const],
      ),
    );
    // A delivery's row goes after seven days, and with it when it arrived.
    const receivedAt = new Map(
      held.deliveries
        .filter((delivery) => String(delivery.endpointId) === endpointId)
        .map((delivery) => [delivery.deliveryId, delivery.receivedAt]),
    );
    const readsCopy = rules.replayKey !== undefined || rules.conditions.length > 0;
    for (const event of input.events) {
      const deliveryId = logged.get(event.id);
      if (deliveryId === undefined) continue;
      const arrived = receivedAt.get(deliveryId);
      const request = readsCopy
        ? this.#options.bodies.readLog(endpointId, deliveryId)?.request
        : undefined;
      const repeated =
        request === undefined || rules.replayKey === undefined || firstOf === undefined
          ? undefined
          : repeatedIn(firstOf, rules.replayKey, { deliveryId, receivedAt: arrived }, request);
      const reason = webhookLeftOutReason(rules, {
        ...(request === undefined ? {} : { request }),
        bodyCut: request?.bodyCut ?? false,
        ...(arrived === undefined ? {} : { receivedAt: arrived }),
        lookedAt: event.at,
        ...(repeated === undefined ? {} : { repeated }),
      });
      // A folded delivery made way for a later one, so there has to be one.
      const windowMs = (rules.fold?.seconds ?? 0) * 1_000;
      const certain =
        reason !== "folded" ||
        (arrived !== undefined &&
          [...receivedAt].some(
            ([other, at]) => other !== deliveryId && at >= arrived && at - arrived < windowMs,
          ));
      if (reason !== undefined && certain) reasons.set(event.id, reason);
      if (readsCopy) await giveWay();
    }
    return reasons;
  }

  /** Deletes the copies of entries that left the log, unless a kept entry names them too. */
  #dropLogCopies(
    left: ReadonlyArray<SpokeWebhookLogEntry>,
    kept: ReadonlyArray<SpokeWebhookLogEntry>,
  ): void {
    for (const entry of left) {
      if (entry.deliveryId === undefined) continue;
      if (
        kept.some(
          (other) => other.endpointId === entry.endpointId && other.deliveryId === entry.deliveryId,
        )
      )
        continue;
      try {
        this.#options.bodies.removeLog(entry.endpointId, [entry.deliveryId]);
      } catch {
        /* The next start sweeps a copy no log entry names. */
      }
    }
  }

  /** The webhook source a routine names in its integration-event trigger. */
  eventSources(): IntegrationEventSourceProvider {
    return {
      choices: async () => {
        const endpoints = this.#load().endpoints;
        if (endpoints.length === 0 || !this.#options.publicGranted()) return [];
        return [
          {
            integrationId: AUTOMATION_WEBHOOK_INTEGRATION_ID,
            sourceId: AUTOMATION_WEBHOOK_SOURCE_ID,
            label: "Webhook",
            fields: [
              {
                id: AUTOMATION_WEBHOOK_ENDPOINT_FILTER,
                label: "Endpoint",
                required: true,
                options: endpoints.map((endpoint) => ({
                  value: String(endpoint.endpointId),
                  label: endpoint.label,
                  // Its sender signs the body alone, so a captured delivery can be
                  // sent again with any query or headers.
                  ...(endpoint.scheme === "hmac-sha256"
                    ? {
                        note: {
                          text: "The sender signs only the body, not its headers or query. Set a key below, so a captured delivery sent again starts nothing.",
                          untilFilled: AUTOMATION_WEBHOOK_REPLAY_KEY_FILTER,
                        },
                      }
                    : {}),
                })),
              },
              ...Array.from({ length: AUTOMATION_WEBHOOK_CONDITIONS_MAX }, (_, index) => ({
                id: `${AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX}${index + 1}`,
                label: `Condition ${index + 1}`,
                required: false,
                // One condition per field: text after the test is its value, so
                // two conditions typed in one field save as one that never matches.
                placeholder:
                  index === 0
                    ? "body.action is opened, reopened"
                    : "body.ref starts-with refs/heads/",
              })),
              {
                id: AUTOMATION_WEBHOOK_FOLD_SECONDS_FILTER,
                label: `${WEBHOOK_KEY_LABELS[AUTOMATION_WEBHOOK_FOLD_SECONDS_FILTER]} (seconds, up to seven days)`,
                required: false,
                placeholder: "60",
              },
              {
                id: AUTOMATION_WEBHOOK_FOLD_BY_FILTER,
                label: WEBHOOK_KEY_LABELS[AUTOMATION_WEBHOOK_FOLD_BY_FILTER],
                required: false,
                placeholder: "body.pull_request.number",
              },
              {
                id: AUTOMATION_WEBHOOK_MAX_AGE_FILTER,
                label: `${WEBHOOK_KEY_LABELS[AUTOMATION_WEBHOOK_MAX_AGE_FILTER]} (minutes, up to seven days)`,
                required: false,
                placeholder: "60",
              },
              {
                id: AUTOMATION_WEBHOOK_REPLAY_KEY_FILTER,
                label: WEBHOOK_KEY_LABELS[AUTOMATION_WEBHOOK_REPLAY_KEY_FILTER],
                required: false,
                placeholder: "{{body.id}}",
              },
            ],
          },
        ];
      },
      bind: async (selection) => {
        if (
          selection.integrationId !== AUTOMATION_WEBHOOK_INTEGRATION_ID ||
          selection.sourceId !== AUTOMATION_WEBHOOK_SOURCE_ID
        )
          return undefined;
        const endpointId = selection.filters[AUTOMATION_WEBHOOK_ENDPOINT_FILTER];
        if (endpointId === undefined) return undefined;
        // A key the spoke does not know, or cannot read, binds nothing, so a
        // Save refuses it and a stored routine stops rather than run on less.
        const reading = readWebhookRoutineRules(selection.filters);
        if (reading.status === "refused") return undefined;
        const rules = reading.rules;
        // A rotated endpoint answers for the ids it replaced.
        const current = () => this.#liveEndpoint(endpointId);
        const endpoint = current();
        if (endpoint === undefined) return undefined;
        const exists = () => this.#options.publicGranted() && current() !== undefined;
        return {
          identity: createHash("sha256").update(`octant-webhook|${endpointId}`).digest("hex"),
          capacityKey: () => {
            const live = current();
            return live === undefined
              ? undefined
              : createHash("sha256")
                  .update(`octant-webhook-capacity|${String(live.endpointId)}`)
                  .digest("hex");
          },
          label: `Webhook: ${endpoint.label}`,
          semantics: "assignment-set",
          heldWhileAway: true,
          // An edit of the conditions keeps the identity, so a waiting delivery is judged again.
          judgesWaitingAgain: true,
          current: exists,
          read: async () => {
            const live = current();
            if (live === undefined || !this.#options.publicGranted()) {
              return { kind: "unavailable", reason: "source-unavailable" };
            }
            return { kind: "complete", ...this.#read(live, rules, selection.filters) };
          },
          acknowledge: (eventIds) => {
            const live = current();
            if (live === undefined || eventIds.length === 0) return;
            const ids = new Set(eventIds);
            const held = this.#load();
            let changed = false;
            const readAt = this.#options.now();
            const read: string[] = [];
            const deliveries = held.deliveries.map((delivery) => {
              if (
                String(delivery.endpointId) === String(live.endpointId) &&
                delivery.readAt === undefined &&
                ids.has(eventIdOf(delivery))
              ) {
                changed = true;
                read.push(delivery.deliveryId);
                return { ...delivery, readAt };
              }
              return delivery;
            });
            if (!changed) return;
            this.#save({ ...held, deliveries });
            // Read is saved first: a file left by a failed delete is swept at
            // the next start, while a delivery whose file went first could
            // still be shown without its body.
            try {
              this.#options.bodies.remove(String(live.endpointId), read);
            } catch {
              /* The next start sweeps a body no unread delivery names. */
            }
          },
        };
      },
    };
  }

  /**
   * What one routine's look shows: every unread delivery in the window, and
   * as events only those that meet the routine's conditions. A delivery a
   * routine leaves out is freed once every routine on the endpoint is done
   * with it.
   */
  #read(
    endpoint: SpokeWebhookEndpoint,
    rules: WebhookRoutineRules,
    filters: Readonly<Record<string, string>>,
  ): {
    readonly events: ReadonlyArray<AutomationIntegrationEvent>;
    readonly window: { readonly ids: ReadonlyArray<string>; readonly atLimit: boolean };
    readonly held?: ReadonlyArray<string>;
  } {
    const endpointId = String(endpoint.endpointId);
    const held = this.#load();
    const unread = held.deliveries
      .filter(
        (delivery) => String(delivery.endpointId) === endpointId && delivery.readAt === undefined,
      )
      .slice(-EVENTS_PER_READ);
    const now = this.#options.now();
    // Age first: a delivery past the routine's maximum age is let go unread.
    const fresh = unread.flatMap((delivery) =>
      webhookDeliveryTooOld(rules, delivery.receivedAt, now)
        ? []
        : [{ delivery, request: this.#requestOf(delivery) }],
    );
    // Then the replay key, then the conditions.
    const firstSeen =
      rules.replayKey === undefined ? fresh : this.#firstSeen(endpoint, rules.replayKey, fresh);
    const matching = firstSeen.filter(({ request }) => webhookDeliveryMatches(rules, request));
    const fold = rules.fold;
    if (fold === undefined) {
      return {
        events: matching.map(({ delivery, request }) => eventOf(delivery, request)),
        window: { ids: unread.map(eventIdOf), atLimit: false },
      };
    }
    const folding = this.#fold(endpointId, fold, matching, filters);
    const withheld = new Set(folding.withheld.map(eventIdOf));
    return {
      events: folding.shown.map(({ delivery, count }) =>
        eventOf(delivery, this.#requestOf(delivery), count),
      ),
      window: {
        ids: unread.map(eventIdOf).filter((id) => !withheld.has(id)),
        atLimit: false,
      },
      held: [...withheld],
    };
  }

  /**
   * Keeps the deliveries that are not replays. The first delivery, in the
   * order received, to fill a replay key records it among the endpoint's
   * claims, by digest and for seven days as dedupe keys are; a later one with
   * the same key is a replay. Routines with the same template share the
   * record, so they give the same answer; the record names the template, so
   * two templates that fill to the same text never answer for each other. A
   * delivery with no value for a placeholder is never a replay. Records made
   * under the ids a rotate replaced still count, so a sender that resends to
   * the new address within the seven days is caught.
   */
  #firstSeen<
    T extends { readonly delivery: SpokeWebhookDelivery; readonly request: WebhookRequest },
  >(
    endpoint: SpokeWebhookEndpoint,
    template: string,
    deliveries: ReadonlyArray<T>,
  ): ReadonlyArray<T> {
    const [prefix = ""] = replayPrefixes(endpoint, template);
    const held = this.#load();
    const firstOf = new Map(
      [...replayRecords(held, endpoint, template)].map(([digest, first]) => [
        digest,
        first.deliveryId,
      ]),
    );
    const added: { readonly key: string; readonly at: number; readonly deliveryId: string }[] = [];
    const kept = deliveries.filter(({ delivery, request }) => {
      const filled = webhookReplayKey(template, request);
      if (filled === undefined) return true;
      const digest = replayDigest(filled);
      const first = firstOf.get(digest);
      if (first !== undefined) return first === delivery.deliveryId;
      firstOf.set(digest, delivery.deliveryId);
      added.push({
        key: `${prefix}${digest}`,
        at: delivery.receivedAt,
        deliveryId: delivery.deliveryId,
      });
      return true;
    });
    // A spoke whose claims hold nothing but dedupe keys and open groups keeps
    // the answer for this look only.
    const room = added.length > 0 ? claimsWithRoom(held.claimed, added.length) : undefined;
    if (room !== undefined) this.#save({ ...held, claimed: [...room, ...added] });
    return kept;
  }

  /**
   * Folds one routine's matching unread deliveries. Each member is recorded
   * among the endpoint's claims under the routine's fold rules, so a group's
   * first and its count survive the earlier members being read and their
   * bodies deleted; a group's records go once it has closed with nothing
   * unread.
   */
  #fold(
    endpointId: string,
    fold: WebhookFold,
    matching: ReadonlyArray<{
      readonly delivery: SpokeWebhookDelivery;
      readonly request: WebhookRequest;
    }>,
    filters: Readonly<Record<string, string>>,
  ): {
    readonly shown: ReadonlyArray<{
      readonly delivery: SpokeWebhookDelivery;
      readonly count: number;
    }>;
    readonly withheld: ReadonlyArray<SpokeWebhookDelivery>;
  } {
    const prefix = `${endpointId}|fold|${digestOf(foldRulesText(filters))}|`;
    const held = this.#load();
    const recorded = held.claimed.flatMap((entry) => {
      if (!entry.key.startsWith(prefix)) return [];
      const [key = "", id = ""] = entry.key.slice(prefix.length).split("|");
      return [{ key, id, receivedAt: entry.at }];
    });
    const known = new Set(recorded.map((member) => member.id));
    const unreadById = new Map<string, SpokeWebhookDelivery>();
    const added: { readonly key: string; readonly at: number }[] = [];
    for (const { delivery, request } of matching) {
      const id = digestOf(delivery.deliveryId);
      unreadById.set(id, delivery);
      if (known.has(id)) continue;
      const text = webhookFoldKey(fold, request);
      // A delivery with no value to fold by is a group of its own.
      const key = text === undefined ? `own-${id}` : digestOf(text);
      recorded.push({ key, id, receivedAt: delivery.receivedAt });
      added.push({ key: `${prefix}${key}|${id}`, at: delivery.receivedAt });
    }
    const folding = foldWebhookDeliveries({
      seconds: fold.seconds,
      members: recorded.map((member) => ({ ...member, unread: unreadById.has(member.id) })),
      nowMs: this.#options.now(),
    });
    const shownIds = new Set(folding.shown.map((entry) => entry.id));
    const leftIds = new Set(folding.left);
    // A group whose window has passed and that holds nothing unread is done.
    const windowMs = fold.seconds * 1_000;
    const now = this.#options.now();
    const openKeys = new Set(
      recorded
        .filter((member) => unreadById.has(member.id) || member.receivedAt + windowMs > now)
        .map((member) => member.key),
    );
    const finished = (entryKey: string) => {
      if (!entryKey.startsWith(prefix)) return false;
      const [key = ""] = entryKey.slice(prefix.length).split("|");
      return !openKeys.has(key);
    };
    if (added.length > 0 || held.claimed.some((entry) => finished(entry.key))) {
      const claimed = held.claimed.filter((entry) => !finished(entry.key));
      // A spoke whose claims are full folds this look from what it read.
      this.#save({
        ...held,
        claimed: claimed.length + added.length <= CLAIMED_MAX ? [...claimed, ...added] : claimed,
      });
    }
    return {
      shown: folding.shown.flatMap(({ id, count }) => {
        const delivery = unreadById.get(id);
        return delivery === undefined ? [] : [{ delivery, count }];
      }),
      withheld: [...unreadById]
        .filter(([id]) => !shownIds.has(id) && !leftIds.has(id))
        .map(([, delivery]) => delivery),
    };
  }

  /** A delivery's kept request; an unread row from before body files is read from its data. */
  #requestOf(delivery: SpokeWebhookDelivery): WebhookRequest {
    return (
      this.#options.bodies.read(String(delivery.endpointId), delivery.deliveryId) ?? {
        // A row from before methods were kept came by POST, the only method then.
        method: delivery.method ?? "POST",
        headers: delivery.event === undefined ? {} : { "x-github-event": delivery.event },
        query: {},
        body: delivery.data,
        lost: true,
      }
    );
  }

  #drop(endpointId: string): boolean {
    const held = this.#load();
    const kept = held.endpoints.filter((endpoint) => String(endpoint.endpointId) !== endpointId);
    if (kept.length === held.endpoints.length) return false;
    this.#revision += 1;
    this.#save({
      ...held,
      endpoints: kept,
      deliveries: held.deliveries.filter((delivery) => String(delivery.endpointId) !== endpointId),
      unpublished: true,
    });
    try {
      this.#options.bodies.removeEndpoint(endpointId);
    } catch {
      /* The next start sweeps a folder whose endpoint is gone. */
    }
    this.#options.record({ change: "webhook-endpoint-removed", actingPrincipal: LOCAL_WINDOW });
    return true;
  }

  /** Forgets each replaced Stripe secret nothing held can still need, and withdraws its sealed copies. */
  #dropEndedPrevious(): void {
    const held = this.#load();
    const now = this.#options.now();
    const ended = (entry: SpokeWebhookEndpoint) =>
      (entry.previousSecrets?.length ?? 0) > keptPrevious(entry, now).length;
    if (!held.endpoints.some(ended)) return;
    this.#revision += 1;
    this.#save({
      ...held,
      endpoints: held.endpoints.map((entry) => {
        if (!ended(entry)) return entry;
        const { previousSecrets: _ended, ...rest } = entry;
        const kept = keptPrevious(entry, now);
        return kept.length === 0 ? rest : { ...rest, previousSecrets: kept };
      }),
      unpublished: true,
    });
  }

  #prune(held: SpokeWebhookState, now: number): SpokeWebhookState {
    const cutoff = now - WEBHOOK_DEDUPE_RETENTION_MS;
    return {
      ...held,
      claimed: held.claimed.filter((entry) => entry.at >= cutoff),
      deliveries: held.deliveries.filter((delivery) => delivery.receivedAt >= cutoff),
    };
  }

  #load(): SpokeWebhookState {
    return this.#options.state.load().webhooks ?? empty();
  }

  #save(webhooks: SpokeWebhookState): void {
    this.#options.state.save({ ...this.#options.state.load(), webhooks });
  }
}

/** The secrets Stripe pastes replaced that this spoke still holds, oldest first. */
function keptPrevious(
  endpoint: SpokeWebhookEndpoint,
  now: number,
): NonNullable<SpokeWebhookEndpoint["previousSecrets"]> {
  if (!WEBHOOK_PASTED_SECRET_SCHEMES.includes(endpoint.scheme)) return [];
  return (endpoint.previousSecrets ?? []).filter((previous) =>
    replacedWebhookSecretKept(previous.until, now),
  );
}

/**
 * The claims with room for `needed` more, made by dropping the oldest replay
 * records (the only claims that name a delivery). A busy spoke can reach the
 * bound inside the seven days, at about five deliveries a minute, and a recent
 * replay is worth more than an old one. A dedupe key is a sender's only replay
 * guard and a fold record holds an open group, so neither is dropped; with
 * only those left there is no room.
 */
function claimsWithRoom<T extends { readonly at: number; readonly deliveryId?: string }>(
  claimed: ReadonlyArray<T>,
  needed: number,
): ReadonlyArray<T> | undefined {
  const over = claimed.length + needed - CLAIMED_MAX;
  if (over <= 0) return claimed;
  const oldest = claimed
    .filter((entry) => entry.deliveryId !== undefined)
    .toSorted((a, b) => a.at - b.at)
    .slice(0, over);
  if (oldest.length < over) return undefined;
  const dropped = new Set(oldest);
  return claimed.filter((entry) => !dropped.has(entry));
}

function digestOf(text: string): string {
  return createHash("sha256").update(text).digest("base64url");
}

/** Lets what else waits on this thread run first. */
function giveWay(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function replayDigest(filled: string): string {
  return createHash("sha256").update(filled).digest("hex");
}

/** Where an endpoint's records of one replay-key template stand among its claims, its own id's first. */
function replayPrefixes(endpoint: SpokeWebhookEndpoint, template: string): ReadonlyArray<string> {
  return [endpoint.endpointId, ...(endpoint.formerIds ?? [])].map(
    (id) => `${String(id)}|replay|${digestOf(template)}|`,
  );
}

/** By a filled key's digest: the delivery that first filled it, and when the hub received that one. */
function replayRecords(
  held: SpokeWebhookState,
  endpoint: SpokeWebhookEndpoint,
  template: string,
): ReadonlyMap<string, { readonly deliveryId: string; readonly at: number }> {
  const prefixes = replayPrefixes(endpoint, template);
  return new Map(
    held.claimed.flatMap((entry) => {
      const under = prefixes.find((candidate) => entry.key.startsWith(candidate));
      return under === undefined || entry.deliveryId === undefined
        ? []
        : [
            [
              entry.key.slice(under.length),
              { deliveryId: entry.deliveryId, at: entry.at },
            ] as const,
          ];
    }),
  );
}

/**
 * Whether an earlier delivery had filled this one's replay key when a routine
 * looked, or nothing when the records no longer say: the key reads a body the
 * copy holds only the start of, the record is gone, or it is a later one's.
 */
function repeatedIn(
  firstOf: ReturnType<typeof replayRecords>,
  template: string,
  delivery: { readonly deliveryId: string; readonly receivedAt: number | undefined },
  request: WebhookRequest & { readonly bodyCut: boolean },
): boolean | undefined {
  if (request.bodyCut && webhookReplayKeyReadsBody(template)) return undefined;
  const filled = webhookReplayKey(template, request);
  if (filled === undefined) return false;
  const first = firstOf.get(replayDigest(filled));
  if (first === undefined) return undefined;
  if (first.deliveryId === delivery.deliveryId) return false;
  return delivery.receivedAt !== undefined && first.at <= delivery.receivedAt ? true : undefined;
}

/**
 * The keys that decide a routine's groups, in a fixed order: its conditions,
 * maximum age and replay key, which choose the members, and its folding. Two
 * routines with the same ones share one record of their groups, and so give
 * the same answer. Leaving one out let a routine whose replay key dropped a
 * later delivery read a group whose latest member it never had, so it ran
 * nothing; an edit of any of them starts new groups.
 */
function foldRulesText(filters: Readonly<Record<string, string>>): string {
  return JSON.stringify(
    Object.entries(filters)
      .filter(
        ([key, value]) =>
          (key.startsWith(AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX) ||
            key === AUTOMATION_WEBHOOK_FOLD_SECONDS_FILTER ||
            key === AUTOMATION_WEBHOOK_FOLD_BY_FILTER ||
            key === AUTOMATION_WEBHOOK_MAX_AGE_FILTER ||
            key === AUTOMATION_WEBHOOK_REPLAY_KEY_FILTER) &&
          value.trim() !== "",
      )
      .map(([key, value]) => [key, value.trim()])
      .sort(([a = ""], [b = ""]) => a.localeCompare(b)),
  );
}

/**
 * What the spoke keeps of a verified request for its routines: the content
 * type, every forwarded header except those that only prove the delivery, the
 * query (the first value of a repeated name), and the body when it is text.
 * A header or query value whose name marks a credential is dropped here too,
 * whatever the hub sent (hard line: Octant never journals a secret value).
 */
function keptRequest(
  envelope: WebhookDeliveryEnvelope,
  body: Buffer,
  signatureHeader: string | undefined,
): WebhookRequest {
  // Maps, so a name such as `__proto__` or `constructor` is an ordinary key.
  const headers = new Map<string, string>();
  for (const [name, value] of Object.entries(envelope.headers)) {
    if (VERIFICATION_HEADERS.has(name) || name === signatureHeader) continue;
    if (webhookNameMarksCredential(name)) continue;
    headers.set(name, value);
  }
  const query = new Map<string, string>();
  for (const [name, value] of new URLSearchParams(envelope.query ?? "")) {
    if (name === "" || query.has(name) || webhookNameMarksCredential(name)) continue;
    query.set(name, value);
  }
  const contentType = envelope.headers["content-type"];
  const text = body.toString("utf8");
  return {
    method: envelope.method ?? "POST",
    ...(contentType === undefined ? {} : { contentType }),
    headers: Object.fromEntries(headers),
    query: Object.fromEntries(query),
    ...(Buffer.from(text, "utf8").equals(body) ? { body: text } : {}),
    ...(envelope.cut === undefined ? {} : { cut: envelope.cut }),
  };
}

/** Trims the oldest deliveries a routine already read, never one it has not. */
function keepUnread(
  deliveries: ReadonlyArray<SpokeWebhookDelivery>,
): ReadonlyArray<SpokeWebhookDelivery> {
  let excess = deliveries.length - DELIVERIES_MAX;
  if (excess <= 0) return deliveries;
  return deliveries.filter((delivery) => {
    if (excess > 0 && delivery.readAt !== undefined) {
      excess -= 1;
      return false;
    }
    return true;
  });
}

/**
 * A routine's event id for a delivery. A delivery id is up to 256 characters,
 * so a long one is hashed whole rather than cut, which would make two deliveries
 * that share a prefix one event.
 */
function eventIdOf(delivery: { readonly endpointId: string; readonly deliveryId: string }): string {
  const plain = `${String(delivery.endpointId)}:${delivery.deliveryId}`;
  if (plain.length <= 256) return plain;
  const digest = createHash("sha256").update(delivery.deliveryId).digest("base64url");
  return `${String(delivery.endpointId)}:sha256:${digest}`;
}

/**
 * A delivery as its routine's event: the kept request, whole up to the event
 * data's bound and shrunk past it, so the routine's placeholders fill from what
 * the sender sent.
 */
function eventOf(
  delivery: SpokeWebhookDelivery,
  request: WebhookRequest,
  folded = 1,
): AutomationIntegrationEvent {
  const label =
    delivery.event === undefined ? "Webhook delivery" : `GitHub ${delivery.event} delivery`;
  return {
    id: eventIdOf(delivery),
    label: folded > 1 ? `${label} (latest of ${folded})` : label,
    occurredAt: decodeTimestamp(new Date(delivery.receivedAt).toISOString()),
    data: webhookEventData(
      { ...request, path: `/hooks/${String(delivery.endpointId)}` },
      delivery.event,
    ),
    routineOutput: false,
  };
}

interface VerifiedSealingTarget {
  readonly key: HubSealingKey;
  readonly marker: string;
  readonly hybridPublicKey?: string;
}

/**
 * Verifies a hub's or standby's sealing key against the roster identity-key
 * fingerprint for that member. If a hybrid X-Wing key is published, its v2
 * signature must also verify under the same roster-listed key; a tampered or
 * wrongly signed hybrid key fails closed rather than silently downgrading to v1.
 */
function verifyTargetSealingKey(
  target: { readonly memberId: string; readonly fingerprint: string },
  key: HubSealingKey | undefined,
): VerifiedSealingTarget | undefined {
  if (
    key === undefined ||
    String(key.memberId) !== target.memberId ||
    publicKeyFingerprint(key.signerPublicKey) !== target.fingerprint ||
    !verifySignature({
      payload: hubSealingKeyPayload(String(key.memberId), key.sealingPublicKey),
      signature: key.signature,
      publicKey: key.signerPublicKey,
    })
  ) {
    return undefined;
  }
  if (key.hybrid === undefined) {
    return { key, marker: `v1:${key.sealingPublicKey}` };
  }
  const hybridValid = verifySignature({
    payload: hubHybridSealingKeyPayload(
      String(key.memberId),
      key.hybrid.algorithm,
      key.hybrid.publicKey,
    ),
    signature: key.hybrid.signature,
    publicKey: key.signerPublicKey,
  });
  if (!hybridValid) return undefined;
  return {
    key,
    marker: `v2:${key.hybrid.algorithm}:${key.hybrid.publicKey}`,
    hybridPublicKey: key.hybrid.publicKey,
  };
}
