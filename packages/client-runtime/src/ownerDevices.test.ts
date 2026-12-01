import { describe, expect, it } from "vitest";
import type { OwnerDevice, OwnerDevicesResult } from "./hubOwnerClient";
import { readOwnerDevices, type OwnerDevicesHost } from "./ownerDevices";

const pocket: OwnerDevice = {
  memberId: "00000000-0000-4000-8000-000000000003",
  name: "Pocket",
  identityKeyFingerprint: "a".repeat(64),
  unlockKeyFingerprint: "b".repeat(64),
  requiresUnlock: true,
  windowActsAsPerson: false,
};

const host = (name: string, answer: OwnerDevicesResult): OwnerDevicesHost => ({
  memberId: name,
  name,
  client: {
    owners: async () => answer,
    setOwnerRequiresUnlock: async () => ({ status: "refused", kind: "unsupported" }),
  },
});

describe("an owner device's list of each computer's owner devices", () => {
  it("lists each computer that answered, and names the ones that did not or refused", async () => {
    const reading = await readOwnerDevices([
      host("Studio", { status: "read", owners: [pocket] }),
      host("Devbox", { status: "unreachable" }),
      host("Laptop", { status: "refused", kind: "not-an-owner" }),
    ]);

    expect(reading.computers).toEqual([{ memberId: "Studio", name: "Studio", owners: [pocket] }]);
    expect(reading.unanswered).toEqual(["Devbox"]);
    expect(reading.refused).toEqual([
      { name: "Laptop", message: "This computer does not list this device as an owner." },
    ]);
  });
});
