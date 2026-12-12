import { createHmac, generateKeyPairSync, sign } from "node:crypto";
import type {
  HubMemberId,
  StableHostId,
  WebhookDeliveryEnvelope,
  WebhookEndpointId,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import type { HubStatePort, HubState } from "./hubStateStore";
import { HubWebhookService } from "./hubWebhookService";
import type { PublicRequest } from "./publicEntrance";
import { makeSealingKeyPair, mintWebhookSecret, sealWebhookSecret } from "./publicEntranceCrypto";

const HUB = "22222222-2222-4222-8222-222222222222";
const SPOKE = "11111111-1111-4111-8111-111111111111" as HubMemberId;
const ENDPOINT = "BBBBBBBBBBBBBBBBBBBBBB" as WebhookEndpointId;
const NOW = 1_800_000_000_000;

function memoryState(): HubStatePort {
  let state: HubState = {};
  return { load: () => state, save: (next) => void (state = next) };
}

function hubIdentity() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = publicKey.export({ format: "der", type: "spki" }).toString("base64url");
  return {
    hostId: HUB as StableHostId,
    displayName: "Mac mini",
    signing: {
      hostKeyFingerprint: "",
      hostPublicKey: spki,
      signHostPayload: (payload: string) =>
        sign("sha256", Buffer.from(payload), {
          key: privateKey,
          dsaEncoding: "ieee-p1363",
        }).toString("base64url"),
    },
  };
}

function setup(
  options: {
    readonly forward?: "unreachable" | "accepted" | "busy" | "paused";
    /** The endpoints whose spoke answers busy, when the rest are accepted. */
    readonly busyEndpoints?: ReadonlySet<string>;
    readonly members?: () => ReadonlyArray<string> | undefined;
    readonly servesOwnEndpoints?: boolean;
  } = {},
) {
  const clock = { now: NOW };
  const forwarded: string[] = [];
  const envelopes: WebhookDeliveryEnvelope[] = [];
  const woken: string[] = [];
  const identity = hubIdentity();
  const state = memoryState();
  const service = new HubWebhookService({
    state,
    identity: () => identity,
    hubMemberId: () => HUB,
    serving: () => true,
    send: async (_spoke, envelope) => {
      if (options.forward === "unreachable") return undefined;
      if (options.forward === "busy") return { status: "refused", kind: "busy" };
      if (options.forward === "paused") return { status: "refused", kind: "paused" };
      if (options.busyEndpoints?.has(String(envelope.endpointId)) === true) {
        return { status: "refused", kind: "busy" };
      }
      forwarded.push(envelope.deliveryId);
      envelopes.push(envelope);
      return { status: "accepted" };
    },
    ...(options.members === undefined ? {} : { members: options.members }),
    ...(options.servesOwnEndpoints === undefined
      ? {}
      : { servesOwnEndpoints: () => options.servesOwnEndpoints === true }),
    wake: async (memberId) => void woken.push(memberId),
    record: () => undefined,
    now: () => clock.now,
  });
  const secret = mintWebhookSecret();
  const key = service.sealingKey();
  service.receiveEndpoints(SPOKE, {
    endpoints: [
      {
        endpointId: ENDPOINT,
        spokeMemberId: SPOKE,
        scheme: "standard-webhooks",
        sealedSecrets: [
          sealWebhookSecret({
            secret,
            endpointId: ENDPOINT,
            recipientMemberId: HUB as HubMemberId,
            recipientPublicKey: key.sealingPublicKey,
          }),
        ],
      },
    ],
  });
  /** Hands the hub one member's whole list: these endpoints, each with its secret. */
  const handEndpoints = (
    owner: HubMemberId,
    list: ReadonlyArray<readonly [WebhookEndpointId, string]>,
  ) =>
    service.receiveEndpoints(owner, {
      endpoints: list.map(([endpointId, endpointSecret]) => ({
        endpointId,
        spokeMemberId: owner,
        scheme: "standard-webhooks" as const,
        sealedSecrets: [
          sealWebhookSecret({
            secret: endpointSecret,
            endpointId,
            recipientMemberId: HUB as HubMemberId,
            recipientPublicKey: key.sealingPublicKey,
          }),
        ],
      })),
    });
  return { service, secret, clock, forwarded, envelopes, woken, handEndpoints, state };
}

function delivery(input: {
  readonly secret: string;
  readonly id: string;
  readonly timestampMs: number;
  readonly body?: string;
  readonly endpointId?: string;
  readonly signature?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly query?: string;
}): PublicRequest {
  const body = Buffer.from(input.body ?? '{"ref":"refs/heads/main"}');
  const seconds = Math.floor(input.timestampMs / 1000);
  const signature =
    input.signature ??
    createHmac("sha256", Buffer.from(input.secret.slice("whsec_".length), "base64"))
      .update(`${input.id}.${seconds}.`)
      .update(body)
      .digest("base64");
  return {
    route: "webhook",
    params: { id: input.endpointId ?? ENDPOINT },
    method: "POST",
    path: `/hooks/${input.endpointId ?? ENDPOINT}`,
    query: input.query ?? "",
    headers: new Map([
      ["webhook-id", input.id],
      ["webhook-timestamp", String(seconds)],
      ["webhook-signature", `v1,${signature}`],
      ["content-type", "application/json"],
      ...Object.entries(input.headers ?? {}),
    ]),
    principal: { kind: "webhook", endpointId: input.endpointId ?? ENDPOINT },
    readBody: async (maxBytes) =>
      body.length > maxBytes ? { status: "too-large" } : { status: "read", bytes: body },
    signal: new AbortController().signal,
  };
}

const STRIPE_ENDPOINT = "SSSSSSSSSSSSSSSSSSSSSS" as WebhookEndpointId;
const STRIPE_SECRET = "whsec_stripeTestSecret0123456789";

/** The hub with one Stripe endpoint whose secret Stripe minted. */
function stripeSetup() {
  const context = setup({ forward: "unreachable" });
  const key = context.service.sealingKey();
  context.service.receiveEndpoints(SPOKE, {
    endpoints: [
      {
        endpointId: STRIPE_ENDPOINT,
        spokeMemberId: SPOKE,
        scheme: "stripe",
        sealedSecrets: [
          sealWebhookSecret({
            secret: STRIPE_SECRET,
            endpointId: STRIPE_ENDPOINT,
            recipientMemberId: HUB as HubMemberId,
            recipientPublicKey: key.sealingPublicKey,
          }),
        ],
      },
    ],
  });
  return context;
}

function stripeDelivery(input: {
  readonly eventId: string;
  readonly timestampMs: number;
  readonly secret?: string;
}): PublicRequest {
  const body = Buffer.from(JSON.stringify({ id: input.eventId, type: "invoice.paid" }));
  const seconds = Math.floor(input.timestampMs / 1000);
  const signature = createHmac("sha256", input.secret ?? STRIPE_SECRET)
    .update(`${seconds}.`)
    .update(body)
    .digest("hex");
  return {
    route: "webhook",
    params: { id: STRIPE_ENDPOINT },
    method: "POST",
    path: `/hooks/${STRIPE_ENDPOINT}`,
    query: "",
    headers: new Map([
      ["stripe-signature", `t=${seconds},v1=${signature}`],
      ["content-type", "application/json"],
    ]),
    principal: { kind: "webhook", endpointId: STRIPE_ENDPOINT },
    readBody: async (maxBytes) =>
      body.length > maxBytes ? { status: "too-large" } : { status: "read", bytes: body },
    signal: new AbortController().signal,
  };
}

describe("Stripe deliveries on the hub", () => {
  it("queues a Stripe-signed delivery under its event id", async () => {
    const { service } = stripeSetup();
    const answer = await service.handle(stripeDelivery({ eventId: "evt_1", timestampMs: NOW }));
    expect(answer.status).toBe(202);
    expect(service.status().queued).toBe(1);
  });

  it("refuses a Stripe delivery signed more than five minutes ago", async () => {
    const { service } = stripeSetup();
    const answer = await service.handle(
      stripeDelivery({ eventId: "evt_1", timestampMs: NOW - 5 * 60_000 - 1_000 }),
    );
    expect(answer.status).toBe(400);
    expect(service.status().queued).toBe(0);
  });

  it("refuses a Stripe delivery signed with another secret", async () => {
    const { service } = stripeSetup();
    const answer = await service.handle(
      stripeDelivery({ eventId: "evt_1", timestampMs: NOW, secret: "whsec_someoneElse" }),
    );
    expect(answer.status).toBe(401);
    expect(service.status().queued).toBe(0);
  });

  it("a redelivered Stripe event starts no second run", async () => {
    const { service } = stripeSetup();
    await service.handle(stripeDelivery({ eventId: "evt_1", timestampMs: NOW }));
    const again = await service.handle(
      stripeDelivery({ eventId: "evt_1", timestampMs: NOW + 1_000 }),
    );
    expect(again.status).toBe(200);
    expect(again.body).toBe('{"duplicate":true}');
    expect(service.status().queued).toBe(1);
  });
});

describe("webhook receipt on the hub", () => {
  it("queues a signed delivery and answers 202", async () => {
    const { service, secret } = setup({ forward: "unreachable" });
    const answer = await service.handle(delivery({ secret, id: "msg_1", timestampMs: NOW }));
    expect(answer.status).toBe(202);
    expect(service.status().queued).toBe(1);
  });

  it("refuses a delivery whose timestamp is older than five minutes", async () => {
    const { service, secret } = setup({ forward: "unreachable" });
    const answer = await service.handle(
      delivery({ secret, id: "msg_1", timestampMs: NOW - 5 * 60_000 - 1_000 }),
    );
    expect(answer.status).toBe(400);
    expect(service.status().queued).toBe(0);
  });

  it("a redelivered webhook id starts no second run", async () => {
    const { service, secret } = setup({ forward: "unreachable" });
    await service.handle(delivery({ secret, id: "msg_1", timestampMs: NOW }));
    const again = await service.handle(delivery({ secret, id: "msg_1", timestampMs: NOW }));
    expect(again.status).toBe(200);
    expect(again.body).toBe('{"duplicate":true}');
    expect(service.status().queued).toBe(1);
  });

  it("drops a forged delivery before it queues anything", async () => {
    const { service, secret } = setup({ forward: "unreachable" });
    const answer = await service.handle(
      delivery({ secret, id: "msg_1", timestampMs: NOW, signature: "bm9wZQ==" }),
    );
    expect(answer.status).toBe(401);
    expect(service.status().queued).toBe(0);
  });

  it("answers an unknown endpoint exactly as a disabled one, and a large body with 413", async () => {
    const { service, secret } = setup({ forward: "unreachable" });
    const unknown = await service.handle(
      delivery({ secret, id: "m", timestampMs: NOW, endpointId: "CCCCCCCCCCCCCCCCCCCCCC" }),
    );
    expect(unknown.status).toBe(404);
    const large = await service.handle(
      delivery({ secret, id: "m", timestampMs: NOW, body: "x".repeat(1024 * 1024 + 1) }),
    );
    expect(large.status).toBe(413);
  });

  it("queues a one-mebibyte body and refuses one byte more", async () => {
    const { service, secret } = setup({ forward: "unreachable" });
    const body = (length: number) => JSON.stringify({ text: "x".repeat(length - 11) });
    expect(Buffer.byteLength(body(1024 * 1024))).toBe(1024 * 1024);
    const largest = await service.handle(
      delivery({ secret, id: "largest", timestampMs: NOW, body: body(1024 * 1024) }),
    );
    expect(largest.status).toBe(202);
    const over = await service.handle(
      delivery({ secret, id: "over", timestampMs: NOW, body: body(1024 * 1024 + 1) }),
    );
    expect(over.status).toBe(413);
    expect(service.status().queued).toBe(1);
  });

  it("counts forwarded headers and the query against the queue's bytes, not only the body", async () => {
    const { service, secret, state } = setup({ forward: "unreachable" });
    const headers = Object.fromEntries(
      Array.from({ length: 60 }, (_, index) => [`x-extra-${index}`, "h".repeat(4000)]),
    );
    const answer = await service.handle(
      delivery({ secret, id: "heavy", timestampMs: NOW, body: "{}", headers, query: "q=1" }),
    );
    expect(answer.status).toBe(202);
    expect(state.load().webhookHub?.queue[0]?.bytes).toBeGreaterThan(60 * 4000);
  });

  it("counts a queued delivery by what its state file holds, the body as base64", async () => {
    const { service, secret, state } = setup({ forward: "unreachable" });
    const answer = await service.handle(
      delivery({
        secret,
        id: "big",
        timestampMs: NOW,
        body: JSON.stringify({ t: "x".repeat(300_000) }),
      }),
    );
    expect(answer.status).toBe(202);
    const queued = state.load().webhookHub?.queue[0];
    expect(queued?.bytes).toBeGreaterThanOrEqual(
      Buffer.byteLength(JSON.stringify(queued?.envelope)),
    );
  });

  it("says what it left out when the query or a header passes its bound, never silently", async () => {
    const { service, secret, envelopes } = setup({ forward: "accepted" });
    const headers = {
      "x-long": "h".repeat(4097),
      ...Object.fromEntries(Array.from({ length: 70 }, (_, index) => [`x-extra-${index}`, "1"])),
    };
    const answer = await service.handle(
      delivery({
        secret,
        id: "too-much",
        timestampMs: NOW,
        query: `q=${"x".repeat(4100)}`,
        headers,
      }),
    );
    expect(answer.status).toBe(202);
    await service.tick();
    const sent = envelopes.at(-1);
    expect(sent?.query).toBeUndefined();
    expect(sent?.cut).toEqual(["headers", "query"]);
    const plain = await service.handle(
      delivery({ secret, id: "within", timestampMs: NOW + 1, query: "q=1", body: '{"n":2}' }),
    );
    expect(plain.status).toBe(202);
    await service.tick();
    expect(envelopes.at(-1)?.cut).toBeUndefined();
  });

  it("says the query was left out when a member's entrance left it behind", async () => {
    const { service, secret, envelopes } = setup({ forward: "accepted" });
    const answer = await service.handle({
      ...delivery({ secret, id: "forwarded", timestampMs: NOW }),
      queryLeftOut: true,
    });
    expect(answer.status).toBe(202);
    await service.tick();
    expect(envelopes.at(-1)?.cut).toEqual(["query"]);
  });

  it("forwards the query and ordinary headers, never a cookie or a credential-named header", async () => {
    const { service, secret, envelopes, state } = setup({ forward: "accepted" });
    const answer = await service.handle(
      delivery({
        secret,
        id: "with-extras",
        timestampMs: NOW,
        query: "source=ci&token=never-forwarded",
        headers: {
          "user-agent": "Sender/1",
          "x-request-source": "nightly",
          "set-cookie": "session=never",
          "x-api-key": "never-forwarded",
          "x-auth-token": "never-forwarded",
          "x-client-secret": "never-forwarded",
        },
      }),
    );
    expect(answer.status).toBe(202);
    expect(JSON.stringify(state.load().webhookHub?.queue)).not.toContain("never");
    await service.tick();
    const sent = envelopes.at(-1);
    expect(sent?.query).toBe("source=ci");
    expect(sent?.headers).toMatchObject({
      "user-agent": "Sender/1",
      "x-request-source": "nightly",
      "content-type": "application/json",
      "webhook-signature": expect.stringMatching(/^v1,/),
    });
    expect(Object.keys(sent?.headers ?? {})).not.toEqual(expect.arrayContaining(["set-cookie"]));
    expect(JSON.stringify(sent?.headers)).not.toContain("never");
  });

  it("forwards a header named __proto__ as its own key and leaves nothing out for it", async () => {
    const { service, secret, envelopes, state } = setup({ forward: "accepted" });
    // Parsed, so `__proto__` is an own key here as it is in a request's headers.
    const headers = JSON.parse('{"__proto__":"sent-as-a-header","x-request-source":"nightly"}');
    const answer = await service.handle(
      delivery({ secret, id: "proto", timestampMs: NOW, headers }),
    );
    expect(answer.status).toBe(202);
    expect(JSON.stringify(state.load().webhookHub?.queue)).toContain("sent-as-a-header");
    await service.tick();
    const sent = envelopes.at(-1);
    expect(Object.hasOwn(sent?.headers ?? {}, "__proto__")).toBe(true);
    expect(sent?.headers["__proto__"]).toBe("sent-as-a-header");
    expect(sent?.cut).toBeUndefined();
  });

  it("checks a signed-body delivery on its named header, mints its id, and never forwards that header among the others", async () => {
    const { service, envelopes } = setup({ forward: "accepted" });
    const endpointId = "HHHHHHHHHHHHHHHHHHHHHH" as WebhookEndpointId;
    const secret = "the-senders-own-secret-0123";
    const format = { header: "x-hook-digest", encoding: "base64", prefix: "" } as const;
    service.receiveEndpoints(SPOKE, {
      endpoints: [
        {
          endpointId,
          spokeMemberId: SPOKE,
          scheme: "hmac-sha256",
          signature: format,
          sealedSecrets: [
            sealWebhookSecret({
              secret,
              endpointId,
              recipientMemberId: HUB as HubMemberId,
              recipientPublicKey: service.sealingKey().sealingPublicKey,
            }),
          ],
        },
      ],
    });
    const body = Buffer.from('{"status":"paid"}');
    const send = (signature: string, method = "PATCH") =>
      service.handle({
        route: "webhook",
        params: { id: endpointId },
        method,
        path: `/hooks/${endpointId}`,
        query: "",
        headers: new Map([
          ["x-hook-digest", signature],
          ["content-type", "application/json"],
        ]),
        principal: { kind: "webhook", endpointId },
        readBody: async () => ({ status: "read", bytes: body }),
        signal: new AbortController().signal,
      });
    const good = createHmac("sha256", secret).update(body).digest("base64");
    expect((await send(good)).status).toBe(202);
    expect((await send(createHmac("sha256", "another").update(body).digest("base64"))).status).toBe(
      401,
    );
    // A sender that sends the same body again gets a fresh id: only a replay key judges a repeat.
    expect((await send(good, "PUT")).status).toBe(202);
    await service.tick();
    const sent = envelopes.filter((envelope) => String(envelope.endpointId) === endpointId);
    expect(sent).toHaveLength(2);
    expect(sent.map((envelope) => envelope.method)).toEqual(["PATCH", "PUT"]);
    expect(sent[0]?.deliveryId).toMatch(/^[0-9a-f]{32}$/);
    expect(sent[0]?.deliveryId).not.toBe(sent[1]?.deliveryId);
    expect(sent[0]?.signature).toBe(good);
    expect(sent[0]?.headers).toEqual({ "content-type": "application/json" });
  });

  it("takes sixty deliveries a minute on one endpoint and answers the next with 429", async () => {
    const { service, secret } = setup({ forward: "unreachable" });
    for (let index = 0; index < 60; index += 1) {
      const answer = await service.handle(
        delivery({ secret, id: `msg_${index}`, timestampMs: NOW }),
      );
      expect(answer.status).toBe(202);
    }
    const limited = await service.handle(delivery({ secret, id: "msg_60", timestampMs: NOW }));
    expect(limited.status).toBe(429);
    expect(limited.headers?.["retry-after"]).toBeDefined();
  });

  it("forwards the queue when the spoke answers, and wakes it while it does not", async () => {
    const unreachable = setup({ forward: "unreachable" });
    await unreachable.service.handle(
      delivery({ secret: unreachable.secret, id: "msg_1", timestampMs: NOW }),
    );
    await unreachable.service.tick();
    await unreachable.service.tick();
    expect(unreachable.woken).toEqual([SPOKE]);
    expect(unreachable.service.status().queued).toBe(1);

    const reachable = setup({ forward: "accepted" });
    await reachable.service.handle(
      delivery({ secret: reachable.secret, id: "msg_1", timestampMs: NOW }),
    );
    await reachable.service.tick();
    expect(reachable.forwarded).toEqual(["msg_1"]);
    expect(reachable.service.status().queued).toBe(0);
  });

  it("keeps a delivery a busy spoke has no room for, and sends no wake", async () => {
    const { service, secret, woken } = setup({ forward: "busy" });
    await service.handle(delivery({ secret, id: "msg_1", timestampMs: NOW }));
    await service.tick();
    await service.tick();
    expect(service.status().queued).toBe(1);
    expect(woken).toEqual([]);
  });

  it("forgets the endpoints and queue of a spoke the roster no longer lists", async () => {
    let members: ReadonlyArray<string> = [HUB, SPOKE];
    const { service, secret } = setup({ forward: "unreachable", members: () => members });
    await service.handle(delivery({ secret, id: "msg_1", timestampMs: NOW }));
    await service.tick();
    members = [HUB];
    await service.tick();
    expect(service.status()).toMatchObject({ endpoints: 0, queued: 0 });
    expect((await service.handle(delivery({ secret, id: "msg_2", timestampMs: NOW }))).status).toBe(
      404,
    );
  });

  it("drops a delivery held longer than a day and counts it as expired", async () => {
    const { service, secret, clock } = setup({ forward: "unreachable" });
    await service.handle(delivery({ secret, id: "msg_1", timestampMs: NOW }));
    await service.tick();
    clock.now += 24 * 60 * 60_000 + 1;
    await service.tick();
    expect(service.status()).toMatchObject({ queued: 0, expired: 1 });
  });

  it("a full endpoint holds back only its own deliveries, not another routine's on the same spoke", async () => {
    const OTHER = "CCCCCCCCCCCCCCCCCCCCCC" as WebhookEndpointId;
    const { service, secret, forwarded, handEndpoints } = setup({
      busyEndpoints: new Set([ENDPOINT]),
    });
    const other = { secret: mintWebhookSecret() };
    expect(
      handEndpoints(SPOKE, [
        [ENDPOINT, secret],
        [OTHER, other.secret],
      ]).count,
    ).toBe(2);
    await service.handle(delivery({ secret, id: "msg_full", timestampMs: NOW }));
    expect(
      (
        await service.handle(
          delivery({ secret: other.secret, id: "msg_other", timestampMs: NOW, endpointId: OTHER }),
        )
      ).status,
    ).toBe(202);
    await service.tick();
    expect(forwarded).toEqual(["msg_other"]);
    expect(service.status().queued).toBe(1);
  });

  it("keeps a delivery for a paused spoke through the hold, and sends no wake", async () => {
    const { service, secret, woken } = setup({ forward: "paused" });
    await service.handle(delivery({ secret, id: "msg_1", timestampMs: NOW }));
    await service.tick();
    expect(service.status().queued).toBe(1);
    expect(woken).toEqual([]);
  });

  it("refuses an endpoint id another member already holds", async () => {
    const OTHER_SPOKE = "33333333-3333-4333-8333-333333333333" as HubMemberId;
    const { service, secret, handEndpoints } = setup({ forward: "accepted" });
    expect(handEndpoints(OTHER_SPOKE, [[ENDPOINT, mintWebhookSecret()]]).count).toBe(0);
    expect((await service.handle(delivery({ secret, id: "msg_1", timestampMs: NOW }))).status).toBe(
      202,
    );
  });

  it("a promoted hub answers 404 for an endpoint it owned as a spoke, rather than take a delivery no routine will run", async () => {
    const OWN = "DDDDDDDDDDDDDDDDDDDDDD" as WebhookEndpointId;
    const { service, handEndpoints } = setup({ forward: "accepted", servesOwnEndpoints: false });
    const own = mintWebhookSecret();
    handEndpoints(HUB as HubMemberId, [[OWN, own]]);
    expect(
      (await service.handle(delivery({ secret: own, id: "m", timestampMs: NOW, endpointId: OWN })))
        .status,
    ).toBe(404);
  });

  describe("a standby's hand-back", () => {
    const STANDBY = "44444444-4444-4444-8444-444444444444";
    const handback = (input: {
      readonly secret: string;
      readonly id: string;
      readonly keys: ReadonlyArray<string>;
      readonly signature?: string;
    }) => {
      const body = Buffer.from('{"ref":"refs/heads/main"}');
      const seconds = Math.floor(NOW / 1000);
      const signature =
        input.signature ??
        createHmac("sha256", Buffer.from(input.secret.slice("whsec_".length), "base64"))
          .update(`${input.id}.${seconds}.`)
          .update(body)
          .digest("base64");
      return {
        spokeMemberId: SPOKE,
        keys: [...input.keys],
        bytes: body.length,
        envelope: {
          endpointId: ENDPOINT,
          deliveryId: input.id,
          receivedAt: NOW,
          headers: {
            "webhook-id": input.id,
            "webhook-timestamp": String(seconds),
            "webhook-signature": `v1,${signature}`,
          },
          body: body.toString("base64"),
        },
      };
    };

    it("refuses a delivery its own copy of the secret does not verify", () => {
      const { service } = setup();
      expect(
        service.takeHandback(
          STANDBY,
          handback({ secret: mintWebhookSecret(), id: "forged", keys: ["id:forged"] }),
        ),
      ).toEqual({ status: "refused" });
      expect(service.status().queued).toBe(0);
    });

    it("a standby cannot make a genuine delivery look like a duplicate by naming its keys", async () => {
      const { service, secret } = setup({ forward: "unreachable" });
      // A genuine delivery the standby really queued, handed back with the key
      // of another delivery that has not arrived yet.
      expect(
        service.takeHandback(STANDBY, handback({ secret, id: "msg_1", keys: ["id:msg_2"] })),
      ).toEqual({ status: "queued" });
      expect(
        (await service.handle(delivery({ secret, id: "msg_2", timestampMs: NOW }))).status,
      ).toBe(202);
      expect(service.status().queued).toBe(2);
    });
  });

  it("keeps delivering to other spokes and waking unreachable ones when one spoke transport rejects", async () => {
    const OTHER_SPOKE = "44444444-4444-4444-8444-444444444444" as HubMemberId;
    const OTHER_ENDPOINT = "DDDDDDDDDDDDDDDDDDDDDD" as WebhookEndpointId;
    const forwarded: string[] = [];
    const woken: string[] = [];
    const identity = hubIdentity();
    const service = new HubWebhookService({
      state: memoryState(),
      identity: () => identity,
      hubMemberId: () => HUB,
      serving: () => true,
      send: async (spoke, envelope) => {
        if (spoke === String(SPOKE)) throw new Error("socket reset");
        forwarded.push(envelope.deliveryId);
        return { status: "accepted" };
      },
      wake: async (memberId) => void woken.push(memberId),
      record: () => undefined,
      now: () => NOW,
    });
    const secretA = mintWebhookSecret();
    const secretB = mintWebhookSecret();
    const key = service.sealingKey();
    for (const [owner, endpointId, secret] of [
      [SPOKE, ENDPOINT, secretA],
      [OTHER_SPOKE, OTHER_ENDPOINT, secretB],
    ] as const) {
      service.receiveEndpoints(owner, {
        endpoints: [
          {
            endpointId,
            spokeMemberId: owner,
            scheme: "standard-webhooks",
            sealedSecrets: [
              sealWebhookSecret({
                secret,
                endpointId,
                recipientMemberId: HUB as HubMemberId,
                recipientPublicKey: key.sealingPublicKey,
              }),
            ],
          },
        ],
      });
    }
    await service.handle(delivery({ secret: secretA, id: "msg_a", timestampMs: NOW }));
    await service.tick();
    await service.handle(
      delivery({ secret: secretB, id: "msg_b", timestampMs: NOW, endpointId: OTHER_ENDPOINT }),
    );
    await expect(service.tick()).resolves.toBeUndefined();
    expect(forwarded).toEqual(["msg_b"]);
    expect(woken).toEqual([SPOKE]);
    expect(service.status().queued).toBe(1);
  });

  it("keeps an existing legacy P-256 sealing key when adding its hybrid X-Wing key and opens both v1 and v2 sealed endpoints", async () => {
    const legacyKey = makeSealingKeyPair();
    const legacySecret = mintWebhookSecret();
    const hybridSecret = mintWebhookSecret();
    const LEGACY_ENDPOINT = "EEEEEEEEEEEEEEEEEEEEEE" as WebhookEndpointId;
    const HYBRID_ENDPOINT = "FFFFFFFFFFFFFFFFFFFFFF" as WebhookEndpointId;
    const state = memoryState();
    // Simulate persisted state from a build before hybrid sealing existed.
    state.save({
      webhookHub: {
        sealingKey: legacyKey,
        endpoints: [
          {
            endpointId: LEGACY_ENDPOINT,
            spokeMemberId: SPOKE,
            scheme: "standard-webhooks",
            sealedSecrets: [
              sealWebhookSecret({
                secret: legacySecret,
                endpointId: LEGACY_ENDPOINT,
                recipientMemberId: HUB as HubMemberId,
                recipientPublicKey: legacyKey.publicKey,
              }),
            ],
          },
        ],
        queue: [],
        counts: { forwarded: 0, refused: 0, expired: 0 },
      },
    });
    const identity = hubIdentity();
    const service = new HubWebhookService({
      state,
      identity: () => identity,
      hubMemberId: () => HUB,
      serving: () => true,
      send: async () => ({ status: "accepted" }),
      record: () => undefined,
      now: () => NOW,
    });

    const published = service.sealingKey();
    expect(published.sealingPublicKey).toBe(legacyKey.publicKey);
    expect(published.hybrid?.algorithm).toBe("xwing");
    if (published.hybrid === undefined) throw new Error("expected hybrid sealing key");
    // Repeated reads reuse the persisted hybrid key without rotating it.
    expect(service.sealingKey().hybrid?.publicKey).toBe(published.hybrid.publicKey);

    // Existing legacy v1 endpoint still verifies deliveries.
    expect(
      (
        await service.handle(
          delivery({
            secret: legacySecret,
            id: "msg_legacy",
            timestampMs: NOW,
            endpointId: LEGACY_ENDPOINT,
          }),
        )
      ).status,
    ).toBe(202);

    // Newly sealed v2 hybrid endpoint verifies deliveries alongside v1.
    service.receiveEndpoints(SPOKE, {
      endpoints: [
        {
          endpointId: LEGACY_ENDPOINT,
          spokeMemberId: SPOKE,
          scheme: "standard-webhooks",
          sealedSecrets: [
            sealWebhookSecret({
              secret: legacySecret,
              endpointId: LEGACY_ENDPOINT,
              recipientMemberId: HUB as HubMemberId,
              recipientPublicKey: legacyKey.publicKey,
            }),
          ],
        },
        {
          endpointId: HYBRID_ENDPOINT,
          spokeMemberId: SPOKE,
          scheme: "standard-webhooks",
          sealedSecrets: [
            sealWebhookSecret({
              secret: hybridSecret,
              endpointId: HYBRID_ENDPOINT,
              recipientMemberId: HUB as HubMemberId,
              recipientHybridPublicKey: published.hybrid.publicKey,
            }),
          ],
        },
      ],
    });
    expect(
      (
        await service.handle(
          delivery({
            secret: legacySecret,
            id: "msg_legacy_2",
            timestampMs: NOW,
            endpointId: LEGACY_ENDPOINT,
          }),
        )
      ).status,
    ).toBe(202);
    expect(
      (
        await service.handle(
          delivery({
            secret: hybridSecret,
            id: "msg_hybrid",
            timestampMs: NOW,
            endpointId: HYBRID_ENDPOINT,
          }),
        )
      ).status,
    ).toBe(202);
  });
});
