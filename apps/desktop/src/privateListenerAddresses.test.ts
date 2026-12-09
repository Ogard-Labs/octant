import { describe, expect, it } from "vitest";
import { decodePrivateListenerAddresses } from "./privateListenerAddresses";

describe("the private addresses a listener status lists", () => {
  it("reads a long tailnet name as the primary and any number of served addresses", () => {
    const name = `${"build-machine-in-the-office".repeat(2)}.tail1234abcd.ts.net`;
    const others = Array.from({ length: 80 }, (_, index) => ({
      address: `10.0.${Math.floor(index / 250)}.${(index % 250) + 1}`,
      origin: `https://10.0.${Math.floor(index / 250)}.${(index % 250) + 1}:8443`,
      addressClass: "lan-private",
      primary: false,
      serving: "served",
    }));
    const listed = decodePrivateListenerAddresses([
      {
        address: name,
        origin: `https://${name}:8443`,
        addressClass: "tailscale",
        primary: true,
        serving: "served",
      },
      ...others,
    ]);
    expect(listed?.[0]).toMatchObject({ address: name, primary: true });
    expect(listed).toHaveLength(81);
  });

  it("refuses an entry that is not an address the status could name", () => {
    for (const address of ["", "a".repeat(254)]) {
      expect(
        decodePrivateListenerAddresses([
          {
            address,
            origin: null,
            addressClass: "lan-private",
            primary: true,
            serving: "not-served",
          },
        ]),
      ).toBeUndefined();
    }
  });
});
