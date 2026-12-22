// Which computers on a person's tailnet an app may ask whether they run
// Octant. Reads the text `tailscale status --json` prints and decides nothing
// else: a computer listed here is not paired, trusted or recorded.

import { classifyRemoteListenerAddress } from "./remoteAccessPolicy";

/** The most computers one look asks, so a large tailnet is never swept whole. */
export const MAX_TAILNET_COMPUTERS_ASKED = 64;

export type TailnetComputers =
  | {
      readonly status: "connected";
      /** One Tailscale address per computer, the person's own computers first. */
      readonly addresses: ReadonlyArray<string>;
      /** How many more there were past the limit. */
      readonly leftOut: number;
    }
  /** Tailscale answered, and says it is signed out, stopped or still starting. */
  | { readonly status: "not-connected" }
  /** The text is not a status this version of Octant reads. */
  | { readonly status: "unreadable" };

/** Systems that never host Octant, by the name Tailscale gives them. */
const NEVER_HOSTS: ReadonlySet<string> = new Set(["ios", "android", "tvos"]);

/**
 * The computers worth asking: online now, on this tailnet, and either signed
 * in as the same person as this computer or tagged, which is how servers join
 * a tailnet without a person. Someone else's computer, one shared in from
 * another tailnet, phones and this computer itself are left out.
 */
export function readTailnetComputers(statusJson: string): TailnetComputers {
  let status: unknown;
  try {
    status = JSON.parse(statusJson);
  } catch {
    return { status: "unreadable" };
  }
  if (!isRecord(status) || typeof status.BackendState !== "string") {
    return { status: "unreadable" };
  }
  if (status.BackendState !== "Running") return { status: "not-connected" };
  const self = status.Self;
  if (!isRecord(self) || typeof self.UserID !== "number") return { status: "unreadable" };
  const suffix = typeof status.MagicDNSSuffix === "string" ? status.MagicDNSSuffix : "";
  const peers = isRecord(status.Peer) ? Object.values(status.Peer).filter(isRecord) : [];

  const own: string[] = [];
  const tagged: string[] = [];
  for (const peer of peers) {
    if (peer.Online !== true || peer.ShareeNode === true) continue;
    if (typeof peer.OS === "string" && NEVER_HOSTS.has(peer.OS.toLowerCase())) continue;
    const address = tailscaleAddressOf(peer.TailscaleIPs);
    if (address === undefined) continue;
    if (Array.isArray(peer.Tags) && peer.Tags.length > 0) {
      // A tagged computer belongs to no person, so only its name says whether
      // it is on this tailnet or shared in from another.
      if (isOnTailnet(peer.DNSName, suffix)) tagged.push(address);
    } else if (peer.UserID === self.UserID) {
      own.push(address);
    }
  }
  const found = [...new Set([...own, ...tagged])];
  return {
    status: "connected",
    addresses: found.slice(0, MAX_TAILNET_COMPUTERS_ASKED),
    leftOut: Math.max(0, found.length - MAX_TAILNET_COMPUTERS_ASKED),
  };
}

/** The computer's IPv4 Tailscale address, else its IPv6 one; never a name or another kind of address. */
function tailscaleAddressOf(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const addresses = value.filter(
    (entry): entry is string =>
      typeof entry === "string" &&
      /^[0-9a-fA-F.:]+$/.test(entry) &&
      classifyRemoteListenerAddress(entry) === "tailscale",
  );
  return addresses.find((address) => !address.includes(":")) ?? addresses[0];
}

function isOnTailnet(dnsName: unknown, suffix: string): boolean {
  if (typeof dnsName !== "string" || suffix === "") return false;
  return dnsName.replace(/\.$/, "").toLowerCase().endsWith(`.${suffix.toLowerCase()}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
