import { decodeRelayAddress } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { createInMemoryMobileHostRegistryStorage } from "./HostRegistry";
import { createRelayChoiceStore } from "./relayChoiceStore";

describe("the phone's relay choices", () => {
  it("keeps a forgotten computer forgotten while another computer's address is being saved", async () => {
    const choices = createRelayChoiceStore(createInMemoryMobileHostRegistryStorage());
    const forgotten = "https://100.101.102.103:8443";
    const other = "https://100.101.102.104:8443";
    const address = decodeRelayAddress({
      hubMemberId: "11111111-1111-4111-8111-111111111111",
      relayUrl: "wss://hub.example.com/relay/v1",
    });
    await choices.setAwayRoute(forgotten, "entrance");

    await Promise.all([choices.forget(forgotten), choices.rememberAddress(other, address)]);

    expect(await choices.read(forgotten)).toBeUndefined();
    expect(await choices.read(other)).toEqual({ enabled: false, address });
  });

  it("keeps prior relay addresses as ordered standby fallbacks when the primary relay changes", async () => {
    const choices = createRelayChoiceStore(createInMemoryMobileHostRegistryStorage());
    const origin = "https://100.101.102.105:8443";
    const first = decodeRelayAddress({
      hubMemberId: "11111111-1111-4111-8111-111111111111",
      relayUrl: "wss://hub-a.example.com/relay/v1",
    });
    const second = decodeRelayAddress({
      hubMemberId: "22222222-2222-4222-8222-222222222222",
      relayUrl: "wss://hub-b.example.com/relay/v1",
    });
    await choices.setAwayRoute(origin, "entrance");
    await choices.rememberAddress(origin, first);
    await choices.rememberAddress(origin, second);

    expect(await choices.read(origin)).toEqual({
      enabled: true,
      address: second,
      fallbacks: [first],
    });

    await choices.rememberAddress(origin, undefined);
    expect(await choices.read(origin)).toEqual({ enabled: true });
  });

  it("keeps Octant Connect chosen while the entrance's address comes and goes", async () => {
    const choices = createRelayChoiceStore(createInMemoryMobileHostRegistryStorage());
    const origin = "https://100.101.102.106:8443";
    const address = decodeRelayAddress({
      hubMemberId: "11111111-1111-4111-8111-111111111111",
      relayUrl: "wss://hub.example.com/relay/v1",
    });
    await choices.setAwayRoute(origin, "connect");
    await choices.rememberAddress(origin, address);
    expect(await choices.read(origin)).toEqual({ enabled: true, via: "connect", address });
    await choices.setAwayRoute(origin, "entrance");
    expect(await choices.read(origin)).toEqual({ enabled: true, address });
    await choices.setAwayRoute(origin, "connect");
    await choices.rememberAddress(origin, undefined);
    expect(await choices.read(origin)).toEqual({ enabled: true, via: "connect" });
    await choices.setAwayRoute(origin, "direct");
    expect(await choices.read(origin)).toEqual({ enabled: false });
  });
});
