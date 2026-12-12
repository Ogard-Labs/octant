import { privateListenerAddresses, type NetworkInterfaceMap } from "@octant/domain";

export type { NetworkInterfaceMap };

export type PairAddressChoice =
  | { readonly status: "chosen"; readonly address: string }
  | { readonly status: "refused"; readonly message: string };

/**
 * Picks the primary address other devices pair on: the first Tailscale
 * address, else the first private LAN address, IPv4 before IPv6. The host
 * also serves every other private address it has, so a machine with several
 * needs no choice; `--hostname` still names another.
 */
export function choosePairAddress(interfaces: NetworkInterfaceMap): PairAddressChoice {
  const found = privateListenerAddresses(interfaces);
  const tailscale = found.filter((each) => each.addressClass === "tailscale");
  const candidates = tailscale.length > 0 ? tailscale : found;
  const primary =
    candidates.find((each) => !each.address.includes(":")) ?? candidates[0] ?? undefined;
  if (primary === undefined) {
    return {
      status: "refused",
      message:
        "No Tailscale or private network address found on this computer. Connect it to Tailscale or your local network, or pass --hostname.",
    };
  }
  return { status: "chosen", address: primary.address };
}
