// Hosts in one process, each the real remote gateway behind a real TLS listener
// serving a certificate it made itself. A window on one computer makes an offer to
// one it is linked to. A computer whose person allowed it holds the offer as a
// proposal and applies it only when that person says so, or, for two kinds, when
// they turned on applying it on arrival. Test services record what the computer
// asked them to do, including which principal authored a routine. The mirrored
// update feed is signed with a key the receiving computer trusts, so the
// signature check is the real one.

import { generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";
import { createReleaseFeedVerifier } from "@octant/host-runtime";
import { afterEach, describe, expect, it } from "vitest";
import {
  decodeEventActor,
  HubMemberId,
  decodeHubOfferBody,
  decodeHubOfferDelivery,
  decodeHubOfferRequest,
  decodeHubProposalDecisionRequest,
  AppUpdateFeed,
  type HubOfferBody,
} from "@octant/contracts";
import { canonicalReleaseBytes } from "@octant/domain";
import { Schema } from "effect";
import {
  allowComputer,
  HubTestNetwork,
  startHubTestHost,
  type HubTestHost,
} from "./hubHost.test-support";
import { directSetupPath } from "./directSetup";
import type { RemoteRouteFacts } from "../remoteRoutePolicy";
import { HUB_LINK_HEADER, HUB_PEER_KEY_HEADER, signHubLinkRequest } from "./hubLink";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const window = { kind: "local-window" } as const;
const decodeMemberId = Schema.decodeUnknownSync(HubMemberId);
const decodeFeed = Schema.decodeUnknownSync(AppUpdateFeed);
const PROJECT_ID = "44444444-4444-4444-8444-444444444444";

function makeClock() {
  const state = { offset: 0 };
  return { state, now: () => Date.now() + state.offset };
}
type Clock = ReturnType<typeof makeClock>;

function start(
  network: HubTestNetwork,
  clock: Clock,
  name: string,
  last: number,
  extra: Partial<Parameters<typeof startHubTestHost>[0]> = {},
) {
  return startHubTestHost({
    name,
    address: `100.101.102.${last}`,
    network,
    cleanups,
    wakeClock: clock.now,
    now: clock.now,
    ...extra,
  });
}

/** Two linked computers; the laptop's person lets the other offer it setup, unless a test says not. */
async function startPair(
  options: {
    readonly laptopExtra?: Partial<Parameters<typeof startHubTestHost>[0]>;
    readonly offering?: boolean;
    readonly receiveSetup?: boolean;
    readonly autoApplySetup?: ReadonlyArray<"update-channel" | "agent-profile">;
  } = {},
) {
  const network = new HubTestNetwork();
  const clock = makeClock();
  const mini = await start(network, clock, "Mac mini", 103);
  const laptop = await start(network, clock, "Laptop", 104, options.laptopExtra);
  await allowComputer(mini, laptop, { offerSetup: true });
  await allowComputer(
    laptop,
    mini,
    options.receiveSetup === false
      ? { incoming: "view" }
      : {
          receiveSetup: true,
          ...(options.autoApplySetup ? { autoApplySetup: options.autoApplySetup } : {}),
        },
  );
  if (options.offering !== false) {
    expect(mini.provision.setEnabled(true, window)).toEqual({ status: "changed", enabled: true });
  }
  return { network, clock, mini, laptop };
}

// --- offers, as the sending window would make them ---

const DIGEST = `sha256:${"a".repeat(64)}`;
const pluginOffer = decodeHubOfferBody({
  kind: "plugin",
  catalogId: "octant",
  entryId: "review-helper",
  expectedDigest: DIGEST,
});
const channelOffer = (channel: "stable" | "preview" | "candidate", mirror = false) =>
  decodeHubOfferBody({ kind: "update-channel", channel, ...(mirror ? { mirror: true } : {}) });
const profileOffer = decodeHubOfferBody({
  kind: "agent-profile",
  displayName: "Reviewer",
  instructions: "Review the change and list the risks.",
  approvedSkillIds: [],
  toolConstraints: [],
  modelConstraints: [],
  defaultExecutionPolicy: "approval-gated",
  defaultPermissionPersistence: "current-session",
  compatibleModes: ["work"],
});
const endpointOffer = decodeHubOfferBody({
  kind: "model-endpoint",
  family: "openai-compatible",
  displayName: "Home gateway",
  baseUrl: "https://gateway.example.test/v1",
  protocol: "auto",
  authentication: "key",
  manualModelIds: ["model-a"],
});
const routineOffer = decodeHubOfferBody({
  kind: "routine",
  displayName: "Morning review",
  taskPrompt: "Summarise yesterday's changes.",
  mode: "work",
  trigger: { kind: "interval", anchorAt: "2026-10-30T07:00:00.000Z", intervalMinutes: 1440 },
});

function make(
  from: HubTestHost,
  to: HubTestHost,
  offer: HubOfferBody,
  extra: Record<string, unknown> = {},
) {
  return from.provision.offer(
    decodeHubOfferRequest({ offer, computerId: to.hostId, ...extra }),
    window,
  );
}

async function offerAndGetId(from: HubTestHost, to: HubTestHost, offer: HubOfferBody, extra = {}) {
  const made = await make(from, to, offer, extra);
  if (made.status !== "offered") throw new Error(JSON.stringify(made));
  return made;
}

const proposals = (host: HubTestHost) => host.spokeProvision.view().proposals;
const changes = (host: HubTestHost, change: string) =>
  host.records.filter((record) => record.change === change);

// --- a signed update feed and the key the receiving computer trusts for it ---

function feedSigner() {
  const keys = generateKeyPairSync("ed25519");
  const release = {
    product: "octant-nightly",
    version: "1.4.0",
    platform: "darwin",
    arch: "arm64",
    ring: "preview",
    url: "https://updates.example.test/octant-1.4.0.zip",
    sha256: "b".repeat(64),
    releasedAt: "2026-10-29T12:00:00.000Z",
  } as const;
  const signFeed = (body: typeof release, key: KeyObject): AppUpdateFeed => {
    const signed = decodeFeed({
      schemaVersion: 1,
      release: body,
      signature: "A".repeat(86) + "==",
    });
    return {
      ...signed,
      signature: sign(null, canonicalReleaseBytes(signed.release), key).toString("base64"),
    };
  };
  // The same check a headless host runs, with this key as the one every ring trusts.
  const trusts = (publicKey: KeyObject) => {
    const der = publicKey.export({ format: "der", type: "spki" }).toString("base64");
    return createReleaseFeedVerifier({ stable: [der], preview: [der], candidate: [der] }).verify;
  };
  return { keys, release, signFeed, trusts };
}

/** A request to `recipient`'s listener signed with `signer`'s identity key, as the signer's own server would. */
function signedRequest(input: {
  readonly signer: HubTestHost;
  readonly recipient: HubTestHost;
  readonly clock: Clock;
  readonly path: string;
  readonly body: unknown;
  readonly senderId?: string;
}) {
  const body = JSON.stringify(input.body);
  return input.recipient.hubLink(
    new Request(`${input.recipient.origin}${input.path}`, {
      method: "POST",
      headers: {
        host: `${input.recipient.address}:8443`,
        "content-type": "application/json",
        [HUB_PEER_KEY_HEADER]: input.signer.hostPublicKey,
        [HUB_LINK_HEADER]: signHubLinkRequest({
          signHostPayload: input.signer.signHostPayload,
          senderMemberId: input.senderId ?? input.signer.hostId,
          recipientMemberId: input.recipient.hostId,
          method: "POST",
          path: input.path,
          body,
          now: input.clock.now(),
        }),
      },
      body,
    }),
    { sourceClass: "tailscale" } as RemoteRouteFacts,
  );
}

describe("an offer from another computer's window", () => {
  it("refuses a catalog offer signed by an older computer without holding it", async () => {
    const { clock, mini, laptop } = await startPair();
    const response = await signedRequest({
      signer: mini,
      recipient: laptop,
      clock,
      path: directSetupPath,
      body: { offerId: randomUUID(), offer: pluginOffer },
    });

    expect(response?.status).toBe(403);
    expect(await response?.json()).toMatchObject({ kind: "kind-unsupported" });
    expect(proposals(laptop)).toEqual([]);
    expect(changes(laptop, "provision-refused")).toMatchObject([
      { provisionKind: "plugin", provisionReason: "kind-unsupported" },
    ]);
  });

  it("lands as a proposal on a computer whose person allowed it, and applies nothing yet", async () => {
    const { mini, laptop } = await startPair();

    const made = await offerAndGetId(mini, laptop, profileOffer);

    expect(made.delivered).toBe(1);
    expect(proposals(laptop).map((proposal) => proposal.offer.kind)).toEqual(["agent-profile"]);
    expect(laptop.provisioned.profiles).toEqual([]);
    expect(mini.provision.status().offers[0]?.deliveries.map((entry) => entry.result)).toEqual([
      "proposed",
    ]);
    expect(
      changes(mini, "provision-offered").map((record) => [
        record.actingPrincipal.kind,
        record.provisionKind,
      ]),
    ).toEqual([["local-window", "agent-profile"]]);
    expect(
      changes(laptop, "provision-proposed").map((record) => [
        record.actingPrincipal.kind,
        record.provisionKind,
      ]),
    ).toEqual([["hub", "agent-profile"]]);
  });

  it("is refused while the switch to offer is off, and by a computer that may not offer", async () => {
    const { mini, laptop } = await startPair({ offering: false });

    expect(await make(mini, laptop, profileOffer)).toEqual({
      status: "refused",
      kind: "provision-service-off",
    });
    expect(await make(laptop, mini, profileOffer)).toEqual({
      status: "refused",
      kind: "unknown-member",
    });
    expect(proposals(laptop)).toEqual([]);
  });

  it("is refused by a computer whose person did not allow it, and the sender learns only that", async () => {
    const { mini, laptop } = await startPair({ receiveSetup: false });

    const made = await offerAndGetId(mini, laptop, profileOffer);

    expect(made.delivered).toBe(0);
    expect(proposals(laptop)).toEqual([]);
    expect(mini.provision.status().offers[0]?.deliveries).toMatchObject([
      { result: "refused", reason: "answer-refused" },
    ]);
    expect(laptop.records).toEqual([]);
    expect(changes(mini, "provision-offer-refused")).toHaveLength(1);
  });

  it("is refused when it comes from a computer that may not offer, a stranger, or one claiming to be the sender", async () => {
    const { network, clock, mini, laptop } = await startPair();
    const peer = await start(network, clock, "Desktop", 105);
    await allowComputer(laptop, peer, { incoming: "view", offerSetup: true });
    const stranger = await start(network, clock, "Stranger", 106);
    const delivery = { offerId: "55555555-5555-4555-8555-555555555555", offer: profileOffer };

    const fromPeer = await signedRequest({
      signer: peer,
      recipient: laptop,
      clock,
      path: directSetupPath,
      body: delivery,
    });
    const fromStranger = await signedRequest({
      signer: stranger,
      recipient: laptop,
      clock,
      path: directSetupPath,
      body: delivery,
    });
    const claimingSender = await signedRequest({
      signer: peer,
      recipient: laptop,
      clock,
      path: directSetupPath,
      body: delivery,
      senderId: mini.hostId,
    });

    expect(fromPeer?.status).toBe(403);
    expect(fromStranger?.status).toBe(403);
    expect(claimingSender?.status).toBe(403);
    expect(proposals(laptop)).toEqual([]);
  });

  it("is refused its feed when a stranger asks for it", async () => {
    const { network, clock, mini } = await startPair();
    const stranger = await start(network, clock, "Stranger", 106);

    const asked = await signedRequest({
      signer: stranger,
      recipient: mini,
      clock,
      path: directSetupPath,
      body: { offerId: "55555555-5555-4555-8555-555555555555" },
    });

    expect(asked?.status).toBe(403);
  });

  it("is refused on arrival when it carries a field a secret could ride in", async () => {
    const { clock, mini, laptop } = await startPair();
    const bodies = [
      { ...endpointOffer, apiKey: "not-a-real-key" },
      { ...endpointOffer, baseUrl: "https://user:pass@gateway.example.test/v1" },
      { ...endpointOffer, baseUrl: "https://gateway.example.test/v1?key=abc" },
      { ...profileOffer, instructions: "Use sk-abcdefghijklmnopqrstuvwxyz0123 to call it." },
      { ...profileOffer, headers: { authorization: "Bearer abcdefghijklmnopqrstuv" } },
    ];

    for (const offer of bodies) {
      const response = await signedRequest({
        signer: mini,
        recipient: laptop,
        clock,
        path: directSetupPath,
        body: { offerId: "55555555-5555-4555-8555-555555555555", offer },
      });
      expect(response?.status).toBe(400);
    }
    expect(proposals(laptop)).toEqual([]);
    expect(() => decodeHubOfferRequest({ offer: bodies[0], computerId: laptop.hostId })).toThrow();
  });

  it("is refused when the kind is one this computer cannot apply, and when it asks for more than a person could", async () => {
    const { mini, laptop } = await startPair();
    const full = decodeHubOfferBody({
      ...profileOffer,
      defaultExecutionPolicy: "full-access",
    });
    const remembered = decodeHubOfferBody({
      ...profileOffer,
      defaultPermissionPersistence: "project-default",
    });

    await make(mini, laptop, full);
    await make(mini, laptop, remembered);
    // The candidate ring is a test stream no offer moves a computer onto.
    await make(mini, laptop, channelOffer("candidate"));

    expect(proposals(laptop)).toEqual([]);
    expect(
      mini.provision
        .status()
        .offers.flatMap((offer) => offer.deliveries.map((delivery) => delivery.reason)),
    ).toEqual(["widens-authority", "widens-authority", "channel-not-allowed"]);
  });

  it("can be withdrawn by the window that made it, which also stops serving its mirror", async () => {
    const signer = feedSigner();
    const { mini, laptop } = await startPair({
      laptopExtra: { updateFeedVerifier: signer.trusts(signer.keys.publicKey) },
    });
    const feed = signer.signFeed(signer.release, signer.keys.privateKey);
    const made = await offerAndGetId(mini, laptop, channelOffer("preview", true), {
      mirrorFeed: feed,
    });

    expect(mini.provision.withdraw(made.offerId, window)).toEqual({ status: "withdrawn" });
    const applied = await laptop.spokeProvision.apply(made.offerId, window);

    expect(applied).toEqual({ status: "refused", kind: "mirror-unreachable" });
    expect(laptop.provisioned.channel).toBeUndefined();
  });
});

describe("applying a proposal in this computer's own window", () => {
  it("keeps a saved plugin proposal readable and dismissible without allowing installation", async () => {
    const { mini, laptop, clock } = await startPair({ autoApplySetup: ["agent-profile"] });
    const delivery = decodeHubOfferDelivery({ offerId: randomUUID(), offer: pluginOffer });
    const version = laptop.direct.setupPeer(mini.hostId)?.version;
    if (version === undefined) throw new Error("Missing link.");
    laptop.state.save({
      ...laptop.state.load(),
      directProvisionReceived: {
        autoApply: [],
        proposals: [
          {
            ...delivery,
            direct: { id: decodeMemberId(mini.hostId), version },
            receivedAtMs: clock.now(),
            expiresAtMs: clock.now() + 60_000,
          },
        ],
      },
    });

    const view = laptop.spokeProvision.view();
    expect(view.proposals).toMatchObject([delivery]);
    expect(await laptop.spokeProvision.apply(delivery.offerId, window)).toEqual({
      status: "refused",
      kind: "kind-unsupported",
    });
    expect(changes(laptop, "provision-applied")).toEqual([]);
    expect(proposals(laptop)).toMatchObject([delivery]);
    expect(laptop.spokeProvision.dismiss(delivery.offerId, window)).toEqual({
      status: "dismissed",
    });
    expect(proposals(laptop)).toEqual([]);
    expect(changes(laptop, "provision-dismissed")).toMatchObject([{ provisionKind: "plugin" }]);
  });

  it("adds a profile and an endpoint row with no secret, the row switched off", async () => {
    const { mini, laptop } = await startPair();
    const profile = await offerAndGetId(mini, laptop, profileOffer);
    const endpoint = await offerAndGetId(mini, laptop, endpointOffer);

    await laptop.spokeProvision.apply(profile.offerId, window);
    await laptop.spokeProvision.apply(endpoint.offerId, window);

    expect(laptop.provisioned.profiles).toEqual([{ displayName: "Reviewer" }]);
    expect(changes(laptop, "provision-applied")[0]).toMatchObject({
      actingPrincipal: { kind: "local-window" },
      provisionMode: "manual",
      provisionKind: "agent-profile",
    });
    expect(laptop.provisioned.endpoints).toEqual([{ displayName: "Home gateway", enabled: false }]);
    expect(JSON.stringify(laptop.state.load())).not.toMatch(/api-?key|secret|authorization/i);
  });

  it("keeps the proposal and journals the refusal when the service it asked fails", async () => {
    const { mini, laptop } = await startPair();
    const { offerId } = await offerAndGetId(mini, laptop, profileOffer);
    laptop.provisioned.fail = true;

    expect(await laptop.spokeProvision.apply(offerId, window)).toEqual({
      status: "refused",
      kind: "apply-failed",
    });

    expect(proposals(laptop)).toHaveLength(1);
    expect(changes(laptop, "provision-refused").at(-1)).toMatchObject({
      provisionReason: "apply-failed",
      provisionMode: "manual",
    });
  });

  it("dismisses a proposal without applying it, and journals who dismissed it", async () => {
    const { mini, laptop } = await startPair();
    const { offerId } = await offerAndGetId(mini, laptop, profileOffer);

    expect(laptop.spokeProvision.dismiss(offerId, window)).toEqual({ status: "dismissed" });

    expect(proposals(laptop)).toEqual([]);
    expect(laptop.provisioned.profiles).toEqual([]);
    expect(changes(laptop, "provision-dismissed")).toMatchObject([
      { actingPrincipal: { kind: "local-window" }, provisionKind: "agent-profile" },
    ]);
    expect(laptop.spokeProvision.dismiss(offerId, window)).toEqual({
      status: "refused",
      kind: "unknown-offer",
    });
  });

  it("moves to a channel this computer already allows and refuses one it does not", async () => {
    const { mini, laptop } = await startPair();
    const preview = await offerAndGetId(mini, laptop, channelOffer("preview"));

    await laptop.spokeProvision.apply(preview.offerId, window);

    expect(laptop.provisioned.channel).toBe("preview");
    const candidate = await make(mini, laptop, channelOffer("candidate"));
    expect(candidate).toMatchObject({ status: "offered", delivered: 0 });
    expect(laptop.provisioned.channel).toBe("preview");
  });
});

describe("a routine offer", () => {
  it("always waits for the person even with applying on arrival on for everything else, and is authored by this computer's own principal", async () => {
    const { mini, laptop } = await startPair({
      autoApplySetup: ["update-channel", "agent-profile"],
    });
    const { offerId } = await offerAndGetId(mini, laptop, routineOffer);

    expect(laptop.provisioned.routines).toEqual([]);
    expect(proposals(laptop)).toHaveLength(1);
    // The person binds it to a Project of their own; without one it stays a proposal.
    expect(await laptop.spokeProvision.apply(offerId, window)).toEqual({
      status: "refused",
      kind: "needs-person",
    });
    expect(
      await laptop.spokeProvision.apply(
        offerId,
        window,
        decodeHubProposalDecisionRequest({ offerId, projectId: PROJECT_ID }).projectId,
      ),
    ).toEqual({ status: "applied" });

    expect(laptop.provisioned.routines).toEqual([
      { displayName: "Morning review", projectId: PROJECT_ID, authoredBy: "local-window" },
    ]);
    expect(changes(laptop, "provision-applied")).toMatchObject([
      { actingPrincipal: { kind: "local-window" }, provisionMode: "manual" },
    ]);
  });

  it("and an endpoint row wait for the person too", async () => {
    const { mini, laptop } = await startPair({
      autoApplySetup: ["update-channel", "agent-profile"],
    });

    await offerAndGetId(mini, laptop, endpointOffer);

    expect(laptop.provisioned.endpoints).toEqual([]);
    expect(proposals(laptop)).toHaveLength(1);
  });
});

describe("applying a kind on arrival", () => {
  const cases: ReadonlyArray<readonly [string, "update-channel" | "agent-profile", HubOfferBody]> =
    [
      ["an update channel", "update-channel", channelOffer("preview")],
      ["a profile without secrets", "agent-profile", profileOffer],
    ];

  it.each(cases)(
    "does exactly what Apply does for %s, and nothing more",
    async (_label, kind, offer) => {
      const {
        network,
        clock,
        mini,
        laptop: automatic,
      } = await startPair({ autoApplySetup: [kind] });
      const second = await start(network, clock, "Desktop", 105);
      await allowComputer(mini, second, { offerSetup: true });
      await allowComputer(second, mini, { receiveSetup: true });

      // One offer to each: one applies it on arrival, the other when its person does.
      await offerAndGetId(mini, automatic, offer);
      await offerAndGetId(mini, second, offer);
      const held = second.spokeProvision.view().proposals[0];
      if (held === undefined) throw new Error("The second computer holds no proposal.");
      await second.spokeProvision.apply(held.offerId, window);

      expect(automatic.provisioned).toEqual(second.provisioned);
      expect(proposals(automatic)).toEqual([]);
      expect(
        changes(automatic, "provision-applied").map((record) => [
          record.actingPrincipal.kind,
          record.provisionMode,
        ]),
      ).toEqual([["local-window", "auto"]]);
      expect(
        changes(second, "provision-applied").map((record) => [
          record.actingPrincipal.kind,
          record.provisionMode,
        ]),
      ).toEqual([["local-window", "manual"]]);
    },
  );

  it("stays a proposal when the service it asked fails", async () => {
    const { mini, laptop } = await startPair({ autoApplySetup: ["agent-profile"] });
    laptop.provisioned.fail = true;

    await offerAndGetId(mini, laptop, profileOffer);

    expect(proposals(laptop)).toHaveLength(1);
    expect(changes(laptop, "provision-refused").at(-1)).toMatchObject({
      provisionReason: "apply-failed",
      provisionMode: "auto",
    });
  });

  it("is off for every kind until the person turns it on", async () => {
    const { mini, laptop } = await startPair();

    await offerAndGetId(mini, laptop, profileOffer);

    expect(laptop.provisioned.profiles).toEqual([]);
    expect(proposals(laptop)).toHaveLength(1);
  });
});

describe("the mirrored update feed", () => {
  it("is served as plain bytes whose own signature the receiving computer still verifies", async () => {
    const signer = feedSigner();
    const { mini, laptop } = await startPair({
      laptopExtra: { updateFeedVerifier: signer.trusts(signer.keys.publicKey) },
    });
    const feed = signer.signFeed(signer.release, signer.keys.privateKey);
    const { offerId } = await offerAndGetId(mini, laptop, channelOffer("preview", true), {
      mirrorFeed: feed,
    });

    expect(await laptop.spokeProvision.apply(offerId, window)).toEqual({ status: "applied" });

    expect(laptop.provisioned.channel).toBe("preview");
    expect(laptop.state.load().directProvisionReceived?.verifiedFeed).toEqual(feed);
    expect(laptop.requests.length).toBeGreaterThan(0);
    expect(mini.requests).toContain(`POST ${directSetupPath}`);
  });

  it("is refused when the sender altered the bytes it serves", async () => {
    const signer = feedSigner();
    const { mini, laptop } = await startPair({
      laptopExtra: { updateFeedVerifier: signer.trusts(signer.keys.publicKey) },
    });
    const feed = signer.signFeed(signer.release, signer.keys.privateKey);
    const { offerId } = await offerAndGetId(mini, laptop, channelOffer("preview", true), {
      mirrorFeed: feed,
    });
    // The sender holds a feed whose release no longer matches its signature.
    const state = mini.state.load();
    const record = state.directProvisionSent?.offers[0];
    if (state.directProvisionSent === undefined || record?.mirrorFeed === undefined) {
      throw new Error("The sender holds no mirror.");
    }
    mini.state.save({
      ...state,
      directProvisionSent: {
        ...state.directProvisionSent,
        offers: [
          {
            ...record,
            mirrorFeed: {
              ...record.mirrorFeed,
              release: { ...record.mirrorFeed.release, sha256: "c".repeat(64) },
            },
          },
        ],
      },
    });

    expect(await laptop.spokeProvision.apply(offerId, window)).toEqual({
      status: "refused",
      kind: "mirror-untrusted",
    });

    expect(laptop.provisioned.channel).toBeUndefined();
    expect(proposals(laptop)).toHaveLength(1);
  });

  it("is refused when the sender signed it itself with a key the receiving computer does not trust", async () => {
    const trusted = feedSigner();
    const sendersOwn = feedSigner();
    const { mini, laptop } = await startPair({
      laptopExtra: { updateFeedVerifier: trusted.trusts(trusted.keys.publicKey) },
    });
    const feed = sendersOwn.signFeed(sendersOwn.release, sendersOwn.keys.privateKey);
    const { offerId } = await offerAndGetId(mini, laptop, channelOffer("preview", true), {
      mirrorFeed: feed,
    });

    expect(await laptop.spokeProvision.apply(offerId, window)).toEqual({
      status: "refused",
      kind: "mirror-untrusted",
    });
    expect(laptop.provisioned.channel).toBeUndefined();
  });

  it("is refused on arrival by a computer that holds no release key to check it with", async () => {
    const signer = feedSigner();
    const { mini, laptop } = await startPair();
    const feed = signer.signFeed(signer.release, signer.keys.privateKey);

    const made = await offerAndGetId(mini, laptop, channelOffer("preview", true), {
      mirrorFeed: feed,
    });

    expect(made.delivered).toBe(0);
    expect(mini.provision.status().offers[0]?.deliveries).toMatchObject([
      { result: "refused", reason: "mirror-unverifiable" },
    ]);
    expect(proposals(laptop)).toEqual([]);
  });

  it("is not accepted for an offer that does not say it has a mirror, or for another channel", async () => {
    const signer = feedSigner();
    const { mini, laptop } = await startPair();
    const feed = signer.signFeed(signer.release, signer.keys.privateKey);

    expect(await make(mini, laptop, channelOffer("preview"), { mirrorFeed: feed })).toEqual({
      status: "refused",
      kind: "malformed",
    });
    expect(await make(mini, laptop, channelOffer("stable", true), { mirrorFeed: feed })).toEqual({
      status: "refused",
      kind: "malformed",
    });
  });
});

describe("how long and how many proposals a computer holds", () => {
  it("lets a proposal lapse after its lifetime and journals that it did", async () => {
    const { clock, mini, laptop } = await startPair({
      laptopExtra: { proposalLifetimeMs: 60_000 },
    });
    const { offerId } = await offerAndGetId(mini, laptop, profileOffer);
    expect(proposals(laptop)).toHaveLength(1);

    clock.state.offset += 120_000;

    expect(proposals(laptop)).toEqual([]);
    expect(await laptop.spokeProvision.apply(offerId, window)).toEqual({
      status: "refused",
      kind: "unknown-offer",
    });
    expect(changes(laptop, "provision-dismissed")).toMatchObject([
      { provisionReason: "expired", provisionKind: "agent-profile" },
    ]);
  });

  it("refuses an offer past the most it holds", async () => {
    const { mini, laptop } = await startPair({ laptopExtra: { maxProposals: 2 } });

    await make(mini, laptop, channelOffer("preview"));
    await make(mini, laptop, profileOffer);
    await make(mini, laptop, endpointOffer);

    expect(proposals(laptop)).toHaveLength(2);
    expect(mini.provision.status().offers.at(-1)?.deliveries).toMatchObject([
      { result: "refused", reason: "proposals-full" },
    ]);
  });

  it("drops what it holds once the person takes the permission back", async () => {
    const { mini, laptop } = await startPair();
    await make(mini, laptop, profileOffer);
    expect(proposals(laptop)).toHaveLength(1);

    await allowComputer(laptop, mini, { incoming: "view" });

    expect(proposals(laptop)).toEqual([]);
    const gone = await make(mini, laptop, profileOffer);
    expect(gone).toMatchObject({ status: "offered", delivered: 0 });
  });
});

it("offers setup only to the chosen independent computer and forgets pending proposals on revocation", async () => {
  const network = new HubTestNetwork();
  const clock = makeClock();
  const signer = feedSigner();
  const laptop = await start(network, clock, "Laptop", 110);
  const box = await start(network, clock, "Devbox", 111, {
    updateFeedVerifier: signer.trusts(signer.keys.publicKey),
  });
  const actor = decodeEventActor({ kind: "local-user", actorId: randomUUID() });
  const link = async (
    host: HubTestHost,
    other: HubTestHost,
    grant: "offerSetup" | "receiveSetup",
    auto = false,
  ) => {
    const peer = other.direct.endpoint();
    if (!peer) throw Error("Missing listener");
    expect(
      await host.direct.change(
        {
          kind: "approve",
          peer,
          expectedVersion: auto ? 1 : 0,
          access: {
            incoming: "off",
            outgoing: false,
            sendMoves: false,
            receiveMoves: false,
            projects: [],
            [grant]: true,
            ...(auto ? { autoApplySetup: ["plugin", "agent-profile"] as const } : {}),
          },
        },
        actor,
        () => true,
      ),
    ).toMatchObject({ status: "saved" });
  };

  await link(laptop, box, "offerSetup");
  expect(await make(laptop, box, profileOffer)).toMatchObject({ status: "refused" });
  expect(laptop.provision.setEnabled(true, window)).toMatchObject({ status: "changed" });
  expect(await make(laptop, box, profileOffer)).toMatchObject({ delivered: 0 });
  expect(box.spokeProvision.view().proposals).toEqual([]);
  await link(box, laptop, "receiveSetup");
  expect(await make(laptop, box, pluginOffer)).toEqual({
    status: "refused",
    kind: "kind-unsupported",
  });
  expect(proposals(box)).toEqual([]);
  const offered = await offerAndGetId(laptop, box, profileOffer);
  expect(offered.delivered).toBe(1);
  expect(proposals(box)).toMatchObject([{ from: "Laptop", offerId: offered.offerId }]);
  expect(box.provisioned.profiles).toHaveLength(0);
  expect(await box.spokeProvision.apply(offered.offerId, window)).toEqual({ status: "applied" });
  expect(box.provisioned.profiles).toHaveLength(1);
  const mirrorFeed = signer.signFeed(signer.release, signer.keys.privateKey);
  const mirrored = await offerAndGetId(laptop, box, channelOffer("preview", true), {
    mirrorFeed,
  });
  expect(await box.spokeProvision.apply(mirrored.offerId, window)).toEqual({ status: "applied" });
  expect(box.state.load().directProvisionReceived?.verifiedFeed).toEqual(mirrorFeed);
  expect(box.provisioned.channel).toBe("preview");
  const withdrawn = await offerAndGetId(laptop, box, channelOffer("preview", true), {
    mirrorFeed,
  });
  expect(laptop.provision.withdraw(withdrawn.offerId, window)).toEqual({ status: "withdrawn" });
  expect(await box.spokeProvision.apply(withdrawn.offerId, window)).toMatchObject({
    status: "refused",
  });
  await link(box, laptop, "receiveSetup", true);
  expect(box.direct.setupPeer(laptop.hostId)?.access.autoApplySetup).toEqual(["agent-profile"]);
  expect(proposals(box)).toEqual([]);
  await offerAndGetId(laptop, box, profileOffer);
  expect(box.provisioned.profiles).toHaveLength(2);
  const manual = await offerAndGetId(laptop, box, endpointOffer);
  expect(proposals(box)).toHaveLength(1);
  expect(
    await box.direct.change(
      {
        kind: "revoke",
        id: decodeMemberId(laptop.hostId),
        expectedVersion: 2,
      },
      actor,
      () => true,
    ),
  ).toMatchObject({ status: "saved" });
  expect(await box.spokeProvision.apply(manual.offerId, window)).toMatchObject({
    status: "refused",
  });
  expect(proposals(box)).toEqual([]);
  expect(box.provisioned.endpoints).toEqual([]);
  expect(laptop.provision.setEnabled(false, window)).toMatchObject({ status: "changed" });
  expect(laptop.provision.status().offers).toEqual([]);
});
