// Webhook receipt on the acting hub (decisions H33 and H35). A spoke whose hub
// grant ticks Public hands the hub its endpoints with each secret sealed to the
// hub's own sealing key. A delivery is checked on its raw bytes before anything
// is queued: a forged, stale or repeated one is answered and dropped. Accepted
// deliveries wait in the hub's state file, at most a day, until the spoke takes
// them; the spoke checks them again and alone decides whether a routine runs.
// The hub journals counts, never a payload.

import { randomBytes } from "node:crypto";
import {
  HubMemberId,
  WEBHOOK_BODY_MAX_BYTES,
  WEBHOOK_FORWARDED_HEADERS,
  WEBHOOK_HEADER_NAME,
  WEBHOOK_HEADER_VALUE_MAX_CHARS,
  WEBHOOK_HEADERS_MAX,
  WEBHOOK_METHODS,
  WEBHOOK_PASTED_SECRET_SCHEMES,
  WEBHOOK_QUERY_MAX_CHARS,
  webhookNameMarksCredential,
  type WebhookMethod,
  WEBHOOK_HOLD_MS,
  WEBHOOK_TIMESTAMP_WINDOW_MS,
  WEBHOOK_QUEUE_MAX_BYTES,
  WEBHOOK_QUEUE_MAX_DELIVERIES,
  WEBHOOK_REQUESTS_PER_MINUTE,
  type HubMembershipChangedPayload,
  type HubSealingKey,
  type HubWebhookEndpoint,
  type HubWebhookEndpointsUpdate,
  type HubWebhookHandback,
  type WebhookDeliveryAnswer,
  type WebhookDeliveryEnvelope,
  type WebhookLeftOutPart,
} from "@octant/contracts";
import { Schema } from "effect";
import {
  decideWebhookDelivery,
  hubHybridSealingKeyPayload,
  hubSealingKeyPayload,
  readWebhookHeaders,
  replacedWebhookSecretVerifies,
} from "@octant/domain";
import type { HubHostIdentity } from "./hubService";
import type { HubStatePort, HubWebhookQueued } from "./hubStateStore";
import type { PublicAnswer, PublicRequest } from "./publicEntrance";
import {
  makeHybridSealingKeyPair,
  makeSealingKeyPair,
  openPreviousWebhookSecret,
  openWebhookSecret,
  readEnvelopeHeaders,
  verifiedWebhookDeliveryByAny,
} from "./publicEntranceCrypto";

const decodeMemberId = Schema.decodeUnknownSync(HubMemberId);
const MINUTE_MS = 60_000;
/** A sleeping spoke gets one Wake-on-LAN packet per this long while deliveries wait for it. */
const WAKE_EVERY_MS = 5 * MINUTE_MS;

export interface HubWebhookServiceOptions {
  readonly state: HubStatePort;
  readonly identity: () => HubHostIdentity;
  /** This hub's member id in its roster: what spokes seal secrets to. */
  readonly hubMemberId: () => string;
  /** Whether this host serves the entrance now: it is the acting hub. */
  readonly serving: () => boolean;
  /** Hands one delivery to its spoke over the pinned transport; undefined when the spoke cannot be reached. */
  readonly send: (
    spokeMemberId: string,
    envelope: WebhookDeliveryEnvelope,
  ) => Promise<WebhookDeliveryAnswer | undefined>;
  /** Sends a Wake-on-LAN packet to a spoke whose address the wake service holds; nothing else. */
  readonly wake?: (spokeMemberId: string) => Promise<void>;
  /** The member ids the roster this host serves lists; absent while it holds none. */
  readonly members?: () => ReadonlyArray<string> | undefined;
  /**
   * Whether this host may take deliveries for endpoints it owns as a spoke:
   * only while its own hub's Public grant stands. A standby promoted to hub is
   * no one's spoke, so its own endpoints could never reach a routine; they
   * answer 404 rather than acknowledge a delivery nothing will run.
   */
  readonly servesOwnEndpoints?: () => boolean;
  readonly record: (change: HubMembershipChangedPayload) => void;
  readonly now: () => number;
}

export interface HubWebhookStatus {
  readonly endpoints: number;
  readonly queued: number;
  readonly forwarded: number;
  readonly refused: number;
  readonly expired: number;
}

const answer = (
  status: number,
  body?: unknown,
  headers?: Record<string, string>,
): PublicAnswer => ({
  status,
  headers: { "content-type": "application/json", ...headers },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const NOT_FOUND = answer(404, { error: "not-found" });

export class HubWebhookService {
  readonly #options: HubWebhookServiceOptions;
  readonly #rate = new Map<string, number[]>();
  readonly #wokenAt = new Map<string, number>();
  #inFlight: Promise<void> | undefined;
  #unsaved = { forwarded: 0, refused: 0 };

  constructor(options: HubWebhookServiceOptions) {
    this.#options = options;
  }

  /**
   * This hub's sealing keys, made on first use and kept in the state file,
   * signed with its identity key. Keeps the legacy P-256 key so existing v1
   * seals still open alongside the v2 hybrid X-Wing key. Callers serving
   * older spokes that enforce a strict four-field schema pass
   * `includeHybrid: false` to omit `hybrid`.
   */
  sealingKey(options?: { readonly includeHybrid?: boolean }): HubSealingKey {
    const state = this.#options.state.load();
    const held = state.webhookHub;
    const key = held?.sealingKey ?? makeSealingKeyPair();
    const hybridKey = held?.hybridSealingKey ?? makeHybridSealingKeyPair();
    if (held === undefined) {
      this.#options.state.save({
        ...state,
        webhookHub: {
          sealingKey: key,
          hybridSealingKey: hybridKey,
          endpoints: [],
          queue: [],
          counts: emptyCounts(),
        },
      });
    } else if (held.hybridSealingKey === undefined) {
      this.#options.state.save({
        ...state,
        webhookHub: {
          ...held,
          hybridSealingKey: hybridKey,
        },
      });
    }
    const memberId = this.#options.hubMemberId();
    const identity = this.#options.identity();
    const base = {
      memberId: decodeMemberId(memberId),
      sealingPublicKey: key.publicKey,
      signerPublicKey: identity.signing.hostPublicKey,
      signature: identity.signing.signHostPayload(hubSealingKeyPayload(memberId, key.publicKey)),
    };
    if (options?.includeHybrid === false) return base;
    return {
      ...base,
      hybrid: {
        algorithm: hybridKey.algorithm,
        publicKey: hybridKey.publicKey,
        signature: identity.signing.signHostPayload(
          hubHybridSealingKeyPayload(memberId, hybridKey.algorithm, hybridKey.publicKey),
        ),
      },
    };
  }

  /** Replaces what this hub holds for one spoke. Queued deliveries for a withdrawn endpoint are dropped. */
  receiveEndpoints(
    spokeMemberId: string,
    update: HubWebhookEndpointsUpdate,
  ): { readonly status: "recorded"; readonly count: number } {
    this.sealingKey();
    const state = this.#options.state.load();
    const hub = state.webhookHub;
    if (hub === undefined) return { status: "recorded", count: 0 };
    const kept = hub.endpoints.filter(
      (endpoint) => String(endpoint.spokeMemberId) !== spokeMemberId,
    );
    // An id another member already holds stays that member's: the public
    // lookup takes the first match, so a second holder could have genuine
    // deliveries checked against its own secret.
    const othersHold = new Set(kept.map((endpoint) => String(endpoint.endpointId)));
    const own = update.endpoints.filter(
      (endpoint) =>
        String(endpoint.spokeMemberId) === spokeMemberId &&
        !othersHold.has(String(endpoint.endpointId)),
    );
    const live = new Set([...kept, ...own].map((endpoint) => String(endpoint.endpointId)));
    this.#options.state.save({
      ...state,
      webhookHub: {
        ...hub,
        endpoints: [...kept, ...own],
        queue: hub.queue.filter((queued) => live.has(String(queued.envelope.endpointId))),
      },
    });
    this.#options.record({
      change: "webhook-endpoints-received",
      actingPrincipal: { kind: "peer", memberId: decodeMemberId(spokeMemberId) },
      memberId: decodeMemberId(spokeMemberId),
      webhookCount: own.length,
    });
    return { status: "recorded", count: own.length };
  }

  /**
   * A delivery a standby queued while it stood in and hands back now. The hub
   * checks it as it checks one from the internet: the signature on the
   * original bytes with its own copy of the secret, the timestamp at the time
   * the standby received it, and dedupe keys it works out itself, so a standby
   * can neither slip in a forged delivery nor name keys that would make a
   * genuine one look like a duplicate. It is queued once, and one for an
   * endpoint this hub does not hold for that spoke is dropped. Whether it runs
   * is still the spoke's claim to decide.
   */
  takeHandback(
    standbyMemberId: string,
    queued: HubWebhookHandback,
  ): {
    readonly status: "queued" | "duplicate" | "unknown-endpoint" | "queue-full" | "refused";
  } {
    this.sealingKey();
    const state = this.#options.state.load();
    const hub = state.webhookHub;
    if (hub === undefined) return { status: "unknown-endpoint" };
    const endpointId = String(queued.envelope.endpointId);
    const endpoint = hub.endpoints.find(
      (entry) =>
        String(entry.endpointId) === endpointId &&
        String(entry.spokeMemberId) === String(queued.spokeMemberId),
    );
    if (endpoint === undefined) return { status: "unknown-endpoint" };
    const receivedAt = queued.envelope.receivedAt;
    const secrets = this.#secretsFor(
      endpoint,
      {
        privateKey: hub.sealingKey.privateKey,
        ...(hub.hybridSealingKey === undefined
          ? {}
          : { hybridPrivateKey: hub.hybridSealingKey.privateKey }),
      },
      receivedAt,
    );
    if (secrets.length === 0) return { status: "unknown-endpoint" };
    const body = Buffer.from(queued.envelope.body, "base64");
    const reading = readEnvelopeHeaders(endpoint, queued.envelope);
    const now = this.#options.now();
    if (
      reading.status === "refused" ||
      receivedAt > now + WEBHOOK_TIMESTAMP_WINDOW_MS ||
      now - receivedAt > WEBHOOK_HOLD_MS
    ) {
      return { status: "refused" };
    }
    const verified = verifiedWebhookDeliveryByAny({
      scheme: endpoint.scheme,
      secrets,
      reading,
      body,
      mintedId: queued.envelope.deliveryId,
    });
    if (verified !== undefined && verified.deliveryId !== queued.envelope.deliveryId) {
      return { status: "refused" };
    }
    const keys = verified?.keys ?? [];
    const forEndpoint = hub.queue.filter(
      (entry) => String(entry.envelope.endpointId) === endpointId,
    );
    const held = new Set(forEndpoint.flatMap((entry) => entry.keys));
    const decision = decideWebhookDelivery({
      endpointEnabled: true,
      signatureMatches: verified !== undefined,
      ...(reading.timestampMs === undefined ? {} : { timestampMs: reading.timestampMs }),
      nowMs: receivedAt,
      dedupeKeys: keys,
      claimed: (key) => held.has(key),
    });
    if (decision.status === "refused") return { status: "refused" };
    if (decision.status === "duplicate") return { status: "duplicate" };
    const heldBytes = forEndpoint.reduce((total, entry) => total + entry.bytes, 0);
    // Counted from the delivery itself, not from what the standby says it weighs.
    const envelope = withoutCredentialQuery(queued.envelope);
    const bytes = queuedBytes(envelope);
    if (
      forEndpoint.length >= WEBHOOK_QUEUE_MAX_DELIVERIES ||
      heldBytes + bytes > WEBHOOK_QUEUE_MAX_BYTES
    ) {
      return { status: "queue-full" };
    }
    this.#options.state.save({
      ...state,
      webhookHub: {
        ...hub,
        queue: [...hub.queue, { ...queued, envelope, bytes, keys: [...keys] }],
      },
    });
    this.#options.record({
      change: "webhook-deliveries-handed-back",
      actingPrincipal: { kind: "peer", memberId: decodeMemberId(standbyMemberId) },
      memberId: decodeMemberId(standbyMemberId),
      webhookCount: 1,
    });
    return { status: "queued" };
  }

  /**
   * Forgets every endpoint copy and queued delivery this host holds; for a host
   * that is no longer a hub or a named standby, so it keeps no sealed secret
   * the spokes meant only for the members that may stand in.
   */
  forgetCopies(): void {
    const state = this.#options.state.load();
    const hub = state.webhookHub;
    if (hub === undefined || (hub.endpoints.length === 0 && hub.queue.length === 0)) return;
    this.#options.state.save({ ...state, webhookHub: { ...hub, endpoints: [], queue: [] } });
    if (hub.queue.length > 0) {
      this.#options.record({
        change: "webhook-deliveries-dropped",
        actingPrincipal: { kind: "hub", memberId: decodeMemberId(this.#options.hubMemberId()) },
        webhookCount: hub.queue.length,
      });
    }
  }

  /** What this host still queues, for a standby to hand back when the hub returns. */
  handbackQueue(): ReadonlyArray<HubWebhookHandback> {
    return (this.#options.state.load().webhookHub?.queue ?? []).map((queued) => ({
      spokeMemberId: queued.spokeMemberId,
      keys: [...queued.keys],
      bytes: queued.bytes,
      envelope: queued.envelope,
    }));
  }

  /** Drops what the hub took back; it is the hub's to deliver now. */
  handedBack(taken: ReadonlyArray<HubWebhookHandback>): void {
    // One write for the whole hand-back: a write per delivery rewrote the
    // queue, up to 32 MiB, once for each of up to 500 deliveries.
    this.#removeAll(taken);
  }

  /** Drops deliveries the returning hub can never take, and journals how many. */
  dropHandback(dropped: ReadonlyArray<HubWebhookHandback>): void {
    if (dropped.length === 0) return;
    this.#removeAll(dropped);
    this.#options.record({
      change: "webhook-deliveries-dropped",
      actingPrincipal: { kind: "hub", memberId: decodeMemberId(this.#options.hubMemberId()) },
      webhookCount: dropped.length,
    });
  }

  status(): HubWebhookStatus {
    const hub = this.#options.state.load().webhookHub;
    const counts = hub?.counts ?? emptyCounts();
    return {
      endpoints: hub?.endpoints.length ?? 0,
      queued: hub?.queue.length ?? 0,
      forwarded: counts.forwarded + this.#unsaved.forwarded,
      refused: counts.refused + this.#unsaved.refused,
      expired: counts.expired,
    };
  }

  /** The entrance's `POST /hooks/<id>` handler. */
  readonly handle = async (request: PublicRequest): Promise<PublicAnswer> => {
    if (!this.#options.serving()) return NOT_FOUND;
    const endpointId = request.params.id ?? "";
    const known = this.#options.state
      .load()
      .webhookHub?.endpoints.some((entry) => String(entry.endpointId) === endpointId);
    if (known !== true) return NOT_FOUND;
    const now = this.#options.now();
    if (!this.#takeRate(endpointId, now)) {
      this.#count("refused");
      return answer(429, { error: "rate-limited" }, { "retry-after": "60" });
    }
    const body = await request.readBody(WEBHOOK_BODY_MAX_BYTES);
    if (body.status === "too-large") return answer(413, { error: "too-large" });
    if (body.status === "aborted") return answer(400, { error: "invalid" });
    // The body read awaited; the endpoint, its queue and this host's role are
    // judged as they are now, and nothing below awaits before the save. A
    // standby that began handing back meanwhile has already taken its queue's
    // snapshot, so it answers 503 and the sender retries at the hub.
    if (!this.#options.serving()) {
      return answer(503, { error: "unavailable" }, { "retry-after": "60" });
    }
    const hub = this.#options.state.load().webhookHub;
    const endpoint = hub?.endpoints.find((entry) => String(entry.endpointId) === endpointId);
    if (hub === undefined || endpoint === undefined) return NOT_FOUND;
    if (
      String(endpoint.spokeMemberId) === this.#options.hubMemberId() &&
      this.#options.servesOwnEndpoints?.() === false
    ) {
      return NOT_FOUND;
    }
    // An `hmac-sha256` endpoint's named header proves the delivery; it is read
    // here, carried apart for the spoke's own check, and never kept.
    const signatureHeader = endpoint.signature?.header;
    const signature =
      signatureHeader === undefined ? undefined : request.headers.get(signatureHeader);
    const headers = forwardedHeaders(request.headers, signatureHeader);
    const reading = readWebhookHeaders(
      endpoint.scheme,
      signatureHeader === undefined
        ? headers.kept
        : { ...headers.kept, [signatureHeader]: signature },
      endpoint.signature,
    );
    if (reading.status === "refused") {
      this.#count("refused");
      return answer(401, { error: reading.kind });
    }
    const secrets = this.#secretsFor(
      endpoint,
      {
        privateKey: hub.sealingKey.privateKey,
        ...(hub.hybridSealingKey === undefined
          ? {}
          : { hybridPrivateKey: hub.hybridSealingKey.privateKey }),
      },
      now,
    );
    if (secrets.length === 0) return NOT_FOUND;
    const verified = verifiedWebhookDeliveryByAny({
      scheme: endpoint.scheme,
      secrets,
      reading,
      body: body.bytes,
      // Its sender names no id, so the hub mints one.
      ...(endpoint.scheme === "hmac-sha256" ? { mintedId: randomBytes(16).toString("hex") } : {}),
    });
    const keys = verified?.keys ?? [];
    const queuedKeys = new Set(
      hub.queue
        .filter((queued) => String(queued.envelope.endpointId) === endpointId)
        .flatMap((queued) => queued.keys),
    );
    const decision = decideWebhookDelivery({
      endpointEnabled: true,
      signatureMatches: verified !== undefined,
      ...(reading.timestampMs === undefined ? {} : { timestampMs: reading.timestampMs }),
      nowMs: now,
      dedupeKeys: keys,
      claimed: (key) => queuedKeys.has(key),
    });
    if (decision.status === "duplicate") return answer(200, { duplicate: true });
    // An accepted decision always has a verified delivery; the second test narrows it.
    if (decision.status === "refused" || verified === undefined) {
      this.#count("refused");
      const kind = decision.status === "refused" ? decision.kind : "bad-signature";
      return answer(kind === "stale-timestamp" ? 400 : 401, { error: kind });
    }
    const forEndpoint = hub.queue.filter(
      (queued) => String(queued.envelope.endpointId) === endpointId,
    );
    const queryLeftOut =
      request.queryLeftOut === true || request.query.length > WEBHOOK_QUERY_MAX_CHARS;
    const query = queryLeftOut ? "" : queryWithoutCredentials(request.query);
    const cut: Array<WebhookLeftOutPart> = [
      ...(headers.leftOut ? (["headers"] as const) : []),
      ...(queryLeftOut ? (["query"] as const) : []),
    ];
    const envelope: WebhookDeliveryEnvelope = {
      endpointId: endpoint.endpointId,
      deliveryId: verified.deliveryId,
      receivedAt: now,
      headers: headers.kept,
      ...(query === "" ? {} : { query }),
      ...(request.method === "POST" ? {} : { method: webhookMethodOf(request.method) }),
      ...(cut.length === 0 ? {} : { cut }),
      ...(signature === undefined || endpoint.scheme !== "hmac-sha256" ? {} : { signature }),
      body: body.bytes.toString("base64"),
    };
    const bytes = queuedBytes(envelope);
    const heldBytes = forEndpoint.reduce((total, queued) => total + queued.bytes, 0);
    if (
      forEndpoint.length >= WEBHOOK_QUEUE_MAX_DELIVERIES ||
      heldBytes + bytes > WEBHOOK_QUEUE_MAX_BYTES
    ) {
      this.#count("refused");
      return answer(503, { error: "queue-full" }, { "retry-after": "60" });
    }
    const queued: HubWebhookQueued = {
      spokeMemberId: endpoint.spokeMemberId,
      keys: [...keys],
      bytes,
      envelope,
    };
    const latest = this.#options.state.load();
    this.#options.state.save({
      ...latest,
      webhookHub: { ...hub, queue: [...hub.queue, queued] },
    });
    void this.tick().catch(() => undefined);
    return answer(202, { queued: true });
  };

  /** One look at the queue: drop what is older than a day, hand the rest to each spoke, wake a spoke that does not answer. */
  tick(): Promise<void> {
    if (!this.#options.serving()) return Promise.resolve();
    // A look already under way is the one a caller waits for.
    this.#inFlight ??= this.#look().finally(() => {
      this.#inFlight = undefined;
    });
    return this.#inFlight;
  }

  async #look(): Promise<void> {
    this.#flushCounts();
    this.#forgetDeparted();
    this.#expire();
    const queue = this.#options.state.load().webhookHub?.queue ?? [];
    const unreachable = new Set<string>();
    const paused = new Set<string>();
    // A spoke counts room per endpoint, so one full endpoint holds back only
    // its own deliveries, not another routine's on the same spoke.
    const busy = new Set<string>();
    for (const queued of queue) {
      const spoke = String(queued.spokeMemberId);
      const endpoint = `${spoke}|${String(queued.envelope.endpointId)}`;
      if (unreachable.has(spoke) || paused.has(spoke) || busy.has(endpoint)) continue;
      const result = await this.#options.send(spoke, queued.envelope).catch(() => undefined);
      if (result === undefined) {
        unreachable.add(spoke);
        continue;
      }
      if (result.status === "refused" && result.kind === "busy") {
        // The spoke is awake but this routine has not caught up; no wake, and
        // the rest of this endpoint's queue waits for the next look.
        busy.add(endpoint);
        continue;
      }
      if (result.status === "refused" && result.kind === "paused") {
        // The spoke's person paused remote access: held for the day, no wake.
        paused.add(spoke);
        continue;
      }
      this.#remove(queued);
      this.#count(result.status === "refused" ? "refused" : "forwarded");
    }
    for (const spoke of unreachable) await this.#wake(spoke).catch(() => undefined);
  }

  /**
   * This host's copy of the endpoint's secret, then, for a Stripe endpoint
   * whose person pasted new ones, each replaced one that was still taken when
   * the delivery was received (now, for one from the internet; the standby's
   * receipt, for one handed back). Empty when nothing here opens.
   */
  #secretsFor(
    endpoint: HubWebhookEndpoint,
    keys: { readonly privateKey: string; readonly hybridPrivateKey?: string },
    receivedAtMs: number,
  ): ReadonlyArray<string> {
    const recipientMemberId = this.#options.hubMemberId();
    const [current, ...replaced] = endpoint.sealedSecrets.filter(
      (entry) => String(entry.recipientMemberId) === recipientMemberId,
    );
    const endpointId = String(endpoint.endpointId);
    const openKeys = {
      endpointId,
      recipientMemberId,
      privateKey: keys.privateKey,
      ...(keys.hybridPrivateKey === undefined ? {} : { hybridPrivateKey: keys.hybridPrivateKey }),
    };
    const secret =
      current === undefined ? undefined : openWebhookSecret({ sealed: current, ...openKeys });
    if (secret === undefined) return [];
    if (!WEBHOOK_PASTED_SECRET_SCHEMES.includes(endpoint.scheme)) return [secret];
    const now = this.#options.now();
    return [
      secret,
      ...replaced.flatMap((sealed) => {
        const previous = openPreviousWebhookSecret({ sealed, ...openKeys });
        return previous !== undefined &&
          replacedWebhookSecretVerifies({ until: previous.until, receivedAtMs, nowMs: now })
          ? [previous.secret]
          : [];
      }),
    ];
  }

  #takeRate(endpointId: string, now: number): boolean {
    const recent = (this.#rate.get(endpointId) ?? []).filter((at) => now - at < MINUTE_MS);
    if (recent.length >= WEBHOOK_REQUESTS_PER_MINUTE) {
      this.#rate.set(endpointId, recent);
      return false;
    }
    recent.push(now);
    this.#rate.set(endpointId, recent);
    return true;
  }

  async #wake(spokeMemberId: string): Promise<void> {
    const now = this.#options.now();
    const last = this.#wokenAt.get(spokeMemberId);
    if (this.#options.wake === undefined || (last !== undefined && now - last < WAKE_EVERY_MS))
      return;
    this.#wokenAt.set(spokeMemberId, now);
    await this.#options.wake(spokeMemberId).catch(() => undefined);
  }

  #expire(): void {
    const state = this.#options.state.load();
    const hub = state.webhookHub;
    if (hub === undefined) return;
    const cutoff = this.#options.now() - WEBHOOK_HOLD_MS;
    const kept = hub.queue.filter((queued) => queued.envelope.receivedAt >= cutoff);
    const dropped = hub.queue.length - kept.length;
    if (dropped === 0) return;
    this.#options.state.save({
      ...state,
      webhookHub: {
        ...hub,
        queue: kept,
        counts: { ...hub.counts, expired: hub.counts.expired + dropped },
      },
    });
    this.#options.record({
      change: "webhook-deliveries-expired",
      actingPrincipal: { kind: "hub", memberId: decodeMemberId(this.#options.hubMemberId()) },
      webhookCount: dropped,
    });
  }

  #removeAll(targets: ReadonlyArray<Pick<HubWebhookQueued, "envelope">>): void {
    if (targets.length === 0) return;
    const state = this.#options.state.load();
    const hub = state.webhookHub;
    if (hub === undefined) return;
    const key = (queued: Pick<HubWebhookQueued, "envelope">) =>
      `${String(queued.envelope.endpointId)}|${queued.envelope.deliveryId}`;
    const gone = new Set(targets.map(key));
    this.#options.state.save({
      ...state,
      webhookHub: { ...hub, queue: hub.queue.filter((queued) => !gone.has(key(queued))) },
    });
  }

  #remove(target: Pick<HubWebhookQueued, "envelope">): void {
    const state = this.#options.state.load();
    const hub = state.webhookHub;
    if (hub === undefined) return;
    const same = (queued: HubWebhookQueued) =>
      String(queued.envelope.endpointId) === String(target.envelope.endpointId) &&
      queued.envelope.deliveryId === target.envelope.deliveryId;
    this.#options.state.save({
      ...state,
      webhookHub: { ...hub, queue: hub.queue.filter((queued) => !same(queued)) },
    });
  }

  /**
   * Counts in memory and lands them in the state file at the next look, so an
   * unauthenticated flood of refused requests never rewrites the file per request.
   */
  #count(kind: "forwarded" | "refused"): void {
    this.#unsaved[kind] += 1;
  }

  #flushCounts(): void {
    if (this.#unsaved.forwarded === 0 && this.#unsaved.refused === 0) return;
    const state = this.#options.state.load();
    const hub = state.webhookHub;
    if (hub === undefined) return;
    this.#options.state.save({
      ...state,
      webhookHub: {
        ...hub,
        counts: {
          ...hub.counts,
          forwarded: hub.counts.forwarded + this.#unsaved.forwarded,
          refused: hub.counts.refused + this.#unsaved.refused,
        },
      },
    });
    this.#unsaved = { forwarded: 0, refused: 0 };
  }

  /** Drops the endpoints and queue of a spoke the roster no longer lists; it cannot withdraw them itself. */
  #forgetDeparted(): void {
    const listed = this.#options.members?.();
    if (listed === undefined) return;
    const members = new Set(listed);
    const state = this.#options.state.load();
    const hub = state.webhookHub;
    if (hub === undefined) return;
    const endpoints = hub.endpoints.filter((endpoint) =>
      members.has(String(endpoint.spokeMemberId)),
    );
    if (endpoints.length === hub.endpoints.length) return;
    this.#options.state.save({
      ...state,
      webhookHub: {
        ...hub,
        endpoints,
        queue: hub.queue.filter((queued) => members.has(String(queued.spokeMemberId))),
      },
    });
  }
}

function emptyCounts() {
  return { forwarded: 0, refused: 0, expired: 0 };
}

/**
 * The headers a delivery carries to the spoke: the scheme's signing headers,
 * for verification, then the sender's others in the order sent, except those
 * whose name marks a credential, up to the bound. A value too long to carry
 * is left out rather than cut, so no header reaches a routine changed, and
 * `leftOut` says a header went for its size, name or the count, so the run
 * is told. A credential-named header is never counted: it is meant to go.
 */
function forwardedHeaders(
  sent: ReadonlyMap<string, string>,
  signatureHeader: string | undefined,
): { readonly kept: Record<string, string>; readonly leftOut: boolean } {
  const signing = WEBHOOK_FORWARDED_HEADERS as ReadonlyArray<string>;
  // A Map, so a header named `__proto__` is kept as its own key rather than
  // vanishing into the object's prototype setter.
  const kept = new Map<string, string>();
  let count = 0;
  let leftOut = false;
  for (const name of signing) {
    const value = sent.get(name);
    if (value === undefined || value.length > WEBHOOK_HEADER_VALUE_MAX_CHARS) continue;
    kept.set(name, value);
    count += 1;
  }
  for (const [name, value] of sent) {
    if (signing.includes(name) || name === signatureHeader || webhookNameMarksCredential(name)) {
      continue;
    }
    if (
      count >= WEBHOOK_HEADERS_MAX ||
      !WEBHOOK_HEADER_NAME.test(name) ||
      value.length > WEBHOOK_HEADER_VALUE_MAX_CHARS
    ) {
      leftOut = true;
      continue;
    }
    kept.set(name, value);
    count += 1;
  }
  return { kept: Object.fromEntries(kept), leftOut };
}

/** The route admits only the webhook methods; anything else reads as `POST`, as before. */
function webhookMethodOf(method: string): WebhookMethod {
  return (WEBHOOK_METHODS as ReadonlyArray<string>).includes(method)
    ? (method as WebhookMethod)
    : "POST";
}

/**
 * The query without the values whose name marks a credential, which the hub
 * never queues or forwards (hard line: Octant never journals a secret value).
 * Kept parts stay as the sender wrote them.
 */
function queryWithoutCredentials(query: string): string {
  return query
    .split("&")
    .filter((part) => {
      const [name] = new URLSearchParams(part).keys();
      return name === undefined || !webhookNameMarksCredential(name);
    })
    .join("&");
}

function withoutCredentialQuery(envelope: WebhookDeliveryEnvelope): WebhookDeliveryEnvelope {
  if (envelope.query === undefined) return envelope;
  const { query: _query, ...rest } = envelope;
  const query = queryWithoutCredentials(envelope.query);
  return query === "" ? rest : { ...rest, query };
}

/**
 * What a queued delivery weighs against the queue's bound: the envelope as the
 * hub's state file holds it, the body as base64 with every header, the query
 * and the signature beside it. Counting raw body bytes let 32 MiB of bodies
 * fill the state file with about 43 MiB.
 */
function queuedBytes(envelope: WebhookDeliveryEnvelope): number {
  return Buffer.byteLength(JSON.stringify(envelope));
}
