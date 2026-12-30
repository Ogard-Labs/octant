// Pure rules of waking a linked computer: how a hardware address becomes a
// Wake-on-LAN magic packet, and when an occurrence is due a wake.

/** The UDP port a Wake-on-LAN magic packet is sent to by convention. */
export const WAKE_ON_LAN_PORT = 9;

const HARDWARE_ADDRESS = /^[0-9a-f]{2}([:-][0-9a-f]{2}){5}$/i;

/**
 * A hardware (MAC) address as six lowercase hex pairs joined by colons, or
 * undefined when the text is not one. Dashes are accepted on input because
 * Windows and some routers print them.
 */
export function normalizeHardwareAddress(text: string): string | undefined {
  const trimmed = text.trim();
  if (!HARDWARE_ADDRESS.test(trimmed)) return undefined;
  return trimmed.toLowerCase().replaceAll("-", ":");
}

/**
 * The magic packet for a hardware address: six 0xFF bytes, then the address
 * sixteen times (102 bytes). Undefined for text that is not an address.
 */
export function buildWakeOnLanPacket(address: string): Uint8Array | undefined {
  const normalized = normalizeHardwareAddress(address);
  if (normalized === undefined) return undefined;
  const octets = normalized.split(":").map((pair) => Number.parseInt(pair, 16));
  const packet = new Uint8Array(6 + 16 * 6);
  packet.fill(0xff, 0, 6);
  for (let repeat = 0; repeat < 16; repeat += 1) packet.set(octets, 6 + repeat * 6);
  return packet;
}

/**
 * Whether to wake a computer for an occurrence now: from the lead time before
 * it until it has passed. After that, the sleeping computer's own missed-run
 * policy settles it.
 */
export function wakeIsDue(input: {
  readonly occurrenceAtMs: number;
  readonly nowMs: number;
  readonly leadMs: number;
  readonly staleAfterMs: number;
}): boolean {
  return (
    input.nowMs >= input.occurrenceAtMs - input.leadMs &&
    input.nowMs <= input.occurrenceAtMs + input.staleAfterMs
  );
}
