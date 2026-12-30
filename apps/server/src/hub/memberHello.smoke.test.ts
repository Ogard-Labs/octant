// Proves who an installed computer is over its private listener.

import { afterEach, describe, expect, it } from "vitest";
import { HubTestNetwork, startHubTestHost } from "./hubHost.test-support";
import { REMOTE_ACCESS_PROTOCOL_VERSION } from "@octant/contracts/remote-access";
import { createPinnedHubTransport } from "./pinnedHubTransport";
import { identifyInstalledComputer, readMemberHello } from "./memberHello";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe("an installed computer found by its listener address", () => {
  it("verifies an installed computer through its private listener without linking either computer", async () => {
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
  }, 60000);
});
