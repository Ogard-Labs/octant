// One computer in this process, the real remote gateway behind a real TLS
// listener, and its own public entrance. It serves its own signed webhook
// deliveries and its own read-only links, and stops as soon as the switch no
// longer names it.

import { createHmac, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { HubMemberId } from "@octant/contracts";
import { visitorProofPayload } from "@octant/domain";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HubTestNetwork, startHubTestHost, type HubTestHost } from "./hubHost.test-support";
import { startPublicEntrance, type PublicEntrance } from "./publicEntrance";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const window = { kind: "local-window" } as const;
const decodeMemberId = Schema.decodeUnknownSync(HubMemberId);
function start(network: HubTestNetwork, name: string, last: number) {
  return startHubTestHost({
    name,
    address: `100.101.103.${last}`,
    network,
    cleanups,
  });
}

async function startEntrance(host: HubTestHost): Promise<PublicEntrance> {
  const entrance = await startPublicEntrance({
    port: 0,
    role: () => "serve",
    handlers: () => ({
      webhook: (request) => host.webhooks.handle(request),
      ...host.visitors.handlers(),
    }),
  });
  cleanups.push(() => entrance.close());
  return entrance;
}

async function postDelivery(
  entrance: PublicEntrance,
  endpointId: string,
  secret: string,
  id: string,
): Promise<Response> {
  const body = `{"workflow":"nightly","run":"${id}"}`;
  const seconds = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", Buffer.from(secret.slice("whsec_".length), "base64"))
    .update(`${id}.${seconds}.${body}`)
    .digest("base64");
  return fetch(`http://127.0.0.1:${entrance.port}/hooks/${endpointId}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "webhook-id": id,
      "webhook-timestamp": String(seconds),
      "webhook-signature": `v1,${signature}`,
    },
    body,
  });
}

/** One browser: its own P-256 key, which signs every request it makes. */
function browser() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = publicKey.export({ format: "der", type: "spki" }).toString("base64url");
  return (method: string, path: string): Record<string, string> => {
    const timestamp = String(Date.now());
    const nonce = randomBytes(12).toString("base64url");
    const signature = sign(
      "sha256",
      Buffer.from(visitorProofPayload({ method, path, timestamp, nonce })),
      { key: privateKey, dsaEncoding: "ieee-p1363" },
    ).toString("base64url");
    return {
      "octant-visitor-key": spki,
      "octant-visitor-proof": `${timestamp}.${nonce}.${signature}`,
    };
  };
}

async function openLink(
  entrance: PublicEntrance,
  linkId: string,
  secret: string,
  visitor: ReturnType<typeof browser>,
): Promise<Response> {
  const path = `/v/${linkId}/open`;
  return fetch(`http://127.0.0.1:${entrance.port}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...visitor("POST", path),
    },
    body: JSON.stringify({ secret }),
  });
}

describe("a computer's own public entrance", () => {
  it("serves only its own signed deliveries and read-only links", async () => {
    const network = new HubTestNetwork();
    const host = await start(network, "Laptop", 82);
    expect(
      await host.spokeWebhooks.create({ scheme: "standard-webhooks", label: "CI" }),
    ).toMatchObject({ status: "refused" });
    host.state.save({
      ...host.state.load(),
      publicEntrance: {
        enabled: true,
        localHostId: decodeMemberId(host.hostId),
        ownFrontOrigin: "https://work.example.test",
      },
    });
    const entrance = await startEntrance(host);
    const created = await host.spokeWebhooks.create({ scheme: "standard-webhooks", label: "CI" });
    if (created.status !== "created") throw Error(JSON.stringify(created.status));
    expect(created.published).toBe(true);
    vi.spyOn(host.spokeWebhooks, "receive").mockReturnValueOnce({
      status: "refused",
      kind: "busy",
    });
    expect(
      (await postDelivery(entrance, created.endpointId, created.secret, "local-1")).status,
    ).toBe(202);
    const entranceSettings = host.state.load().publicEntrance;
    if (!entranceSettings) throw Error("Missing entrance");
    host.state.save({
      ...host.state.load(),
      publicEntrance: { ...entranceSettings, localHostId: "74000000-0000-4000-8000-000000000002" },
    });
    expect(await host.spokeWebhooks.publish()).toBe(false);
    await host.webhooks.tick();
    expect(host.webhooks.status()).toMatchObject({ queued: 1, forwarded: 0, endpoints: 1 });
    host.state.save({ ...host.state.load(), publicEntrance: entranceSettings });
    await host.webhooks.tick();
    expect(host.webhooks.status()).toMatchObject({ queued: 0, forwarded: 1 });
    expect(
      await host.spokeVisitors.share({ mode: "code", threadId: "t-1", scope: "read" }),
    ).toMatchObject({ status: "refused" });
    await host.visitors.setEnabled(true, window);
    const link = await host.spokeVisitors.share({ mode: "code", threadId: "t-1", scope: "read" });
    if (link.status !== "shared") throw Error(link.kind);
    expect(link.url.startsWith("https://work.example.test/v/")).toBe(true);
    const key = link.url.split("#k=")[1] ?? "";
    expect((await openLink(entrance, link.linkId, key, browser())).status).toBe(200);
    await host.spokeVisitors.stop(link.linkId);
    expect((await openLink(entrance, link.linkId, key, browser())).status).not.toBe(200);
  }, 60000);
});
