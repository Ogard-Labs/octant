import { decodeRelayAddress } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { createEntranceStore } from "./entranceStore";
import { createInMemoryMobileHostRegistryStorage } from "./HostRegistry";

const addressAt = (hub: string, digit: string) =>
  decodeRelayAddress({
    hubMemberId: `${digit.repeat(8)}-1111-4111-8111-111111111111`,
    relayUrl: `wss://${hub}.example.com/relay/v1`,
  });
const first = addressAt("hub-a", "1");
const second = addressAt("hub-b", "2");
const ORIGIN = "https://100.101.102.103:8443";

describe("where the phone finds a computer's public entrance", () => {
  it("keeps a forgotten computer forgotten while another computer's address is being saved", async () => {
    const entrances = createEntranceStore(createInMemoryMobileHostRegistryStorage());
    const other = "https://100.101.102.104:8443";
    await entrances.rememberAddress(ORIGIN, first);
    await Promise.all([entrances.forget(ORIGIN), entrances.rememberAddress(other, second)]);
    expect(await entrances.read(ORIGIN)).toBeUndefined();
    expect(await entrances.read(other)).toEqual({ address: second });
  });

  it("tries an earlier address after the current one, until the computer lets none through", async () => {
    const entrances = createEntranceStore(createInMemoryMobileHostRegistryStorage());
    await entrances.rememberAddress(ORIGIN, first);
    await entrances.rememberAddress(ORIGIN, second);
    expect(await entrances.read(ORIGIN)).toEqual({ address: second, fallbacks: [first] });
    await entrances.rememberAddress(ORIGIN, first);
    expect(await entrances.read(ORIGIN)).toEqual({ address: first, fallbacks: [second] });
    await entrances.rememberAddress(ORIGIN, undefined);
    expect(await entrances.read(ORIGIN)).toBeUndefined();
  });

  it("reads what an earlier version kept, and drops what does not read", async () => {
    const storage = createInMemoryMobileHostRegistryStorage();
    await storage.setItem(
      "octant.mobile.relay-through-hub.v1",
      JSON.stringify({
        [ORIGIN]: { enabled: false, via: "connect", address: first, fallbacks: ["x", second] },
        "https://100.101.102.104:8443": { enabled: true },
      }),
    );
    const entrances = createEntranceStore(storage);
    expect(await entrances.read(ORIGIN)).toEqual({ address: first, fallbacks: [second] });
    expect(await entrances.read("https://100.101.102.104:8443")).toBeUndefined();
  });
});
