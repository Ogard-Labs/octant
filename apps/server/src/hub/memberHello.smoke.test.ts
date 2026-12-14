// Exercise standalone installations and older roster entries on private listeners.

import { afterEach, describe, expect, it } from "vitest";
import { HubTestNetwork, startHubTestHost, type HubTestHost } from "./hubHost.test-support";
import { REMOTE_ACCESS_PROTOCOL_VERSION } from "@octant/contracts/remote-access";
import { createPinnedHubTransport } from "./pinnedHubTransport";
import {
  identifyInstalledComputer,
  readMemberHello,
  hubMemberAt,
  rosterListsListener,
} from "./memberHello";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const window = { kind: "local-window" } as const;

async function joinSpoke(hub: HubTestHost, spoke: HubTestHost) {
  const minted = hub.hub.mintJoinCode({ owner: false });
  if (minted.status !== "minted") throw new Error(minted.status);
  const started = await spoke.spoke.startJoin({ code: minted.code });
  if (started.status !== "awaiting-approval") throw new Error(JSON.stringify(started));
  const [pending] = hub.administration.listPendingPairings();
  if (pending === undefined) throw new Error("The hub shows no pairing to approve.");
  hub.administration.approvePairing({ ticketId: pending.ticketId });
  const finished = await spoke.spoke.finishJoin(window);
  if (finished.status !== "joined") throw new Error(JSON.stringify(finished));
}

describe("a member found by its listener address", () => {
  it("verifies an installed computer through its private listener without enrolling either host", async () => {
    const network = new HubTestNetwork();
    const target = await startHubTestHost({
      name: "Devbox",
      address: "100.101.102.105",
      network,
      cleanups,
    });
    const endpoint = target.direct.endpoint();
    if (!endpoint) throw Error("Listener unavailable");
    const transport = createPinnedHubTransport(network.networkFor("100.101.102.103"));
    const input = {
      address: target.address,
      port: 8443,
      version: "0.1.0",
      output: "Origin " + target.origin + "\nKey pin " + target.listener.tlsPin,
      transport,
      now: Date.now,
      protocolVersion: REMOTE_ACCESS_PROTOCOL_VERSION,
    };
    expect(
      await identifyInstalledComputer({
        ...input,
        output: input.output + "\nOrigin " + target.origin,
      }),
    ).toBeUndefined();
    expect(
      await identifyInstalledComputer({
        ...input,
        output: "Origin " + target.origin + "\nKey pin sha256-" + "A".repeat(43),
      }),
    ).toBeUndefined();
    expect(await identifyInstalledComputer({ ...input, version: "1.0.0" })).toBeUndefined();
    expect(
      await identifyInstalledComputer({ ...input, output: input.output + "!" }),
    ).toBeUndefined();
    const proof = await identifyInstalledComputer(input);
    expect(proof).toEqual({
      hostId: target.hostId,
      fingerprint: endpoint.fingerprint,
      pin: target.listener.tlsPin,
    });
    if (!proof) throw Error("Missing identity");
    const member = {
      memberId: String(proof.hostId),
      origin: target.origin,
      pin: proof.pin,
      identityKeyFingerprint: proof.fingerprint,
    };
    expect(await readMemberHello({ member, transport, now: Date.now })).toMatchObject({
      status: "read",
      buildVersion: "0.1.0",
    });
    expect(
      await readMemberHello({ member: { ...member, memberId: "other" }, transport, now: Date.now }),
    ).toEqual({ status: "unproven" });
    expect(target.direct.inventory().links).toEqual([]);
    expect(target.hub.status().enabled).toBe(false);
  }, 60000);
  it("stays listed for removal while the hub role is off, though no hello is believed from it then", async () => {
    const network = new HubTestNetwork();
    const hub = await startHubTestHost({
      name: "Mac mini",
      address: "100.101.102.103",
      network,
      cleanups,
    });
    const spoke = await startHubTestHost({
      name: "Studio",
      address: "100.101.102.105",
      network,
      cleanups,
    });
    if (hub.hub.enable(window).status !== "enabled") throw new Error("The hub did not start.");
    await joinSpoke(hub, spoke);
    const listener = { address: "100.101.102.105", port: 8443 };
    expect(rosterListsListener(hub.state, listener)).toBe(true);
    expect(hubMemberAt(hub.state, listener)).toBeDefined();

    // The owner turns the hub off with the address-only member still listed,
    // then retries its removal: the guard and the leave step must still see it.
    expect(hub.hub.disable(window).status).toBe("disabled");

    expect(rosterListsListener(hub.state, listener)).toBe(true);
    expect(hubMemberAt(hub.state, listener)).toBeUndefined();
    expect(rosterListsListener(hub.state, { address: "100.101.102.199", port: 8443 })).toBe(false);
  }, 60_000);
});
