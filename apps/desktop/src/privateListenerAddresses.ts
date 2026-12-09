import type { PrivateListenerAddressStatus } from "@octant/contracts/desktop-bridge";

const SERVING: ReadonlySet<unknown> = new Set(["served", "not-named", "not-served"]);
const ADDRESS_CLASSES: ReadonlySet<unknown> = new Set(["lan-private", "tailscale"]);

/**
 * The private addresses a listener status lists, or undefined when the list
 * does not read. Shared by the main process and the preload, so it imports
 * nothing that either one could not load. The host serves every private
 * address it has, so the list has no length cap, and the primary may be a
 * DNS name up to 253 characters.
 */
export function decodePrivateListenerAddresses(
  value: unknown,
): ReadonlyArray<PrivateListenerAddressStatus> | undefined {
  if (!Array.isArray(value)) return undefined;
  const addresses: Array<PrivateListenerAddressStatus> = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) return undefined;
    const { address, origin, addressClass, primary, serving } = entry as Record<string, unknown>;
    if (
      typeof address !== "string" ||
      address.length === 0 ||
      address.length > 253 ||
      !(origin === null || (typeof origin === "string" && origin.startsWith("https://"))) ||
      !ADDRESS_CLASSES.has(addressClass) ||
      typeof primary !== "boolean" ||
      !SERVING.has(serving)
    ) {
      return undefined;
    }
    addresses.push(
      Object.freeze({
        address,
        origin,
        addressClass: addressClass as PrivateListenerAddressStatus["addressClass"],
        primary,
        serving: serving as PrivateListenerAddressStatus["serving"],
      }),
    );
  }
  return Object.freeze(addresses);
}
