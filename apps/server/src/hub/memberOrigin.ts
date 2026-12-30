import { NO_LISTENER_PIN, type RosterMember } from "@octant/contracts";

/** The address a linked computer listens at, from the entry that names it. */
export function memberOrigin(member: RosterMember): string | undefined {
  if (member.listenerPin === NO_LISTENER_PIN) return undefined;
  const host = member.addresses[0] ?? member.privateNames[0];
  if (host === undefined) return undefined;
  const bracketed = host.includes(":") ? `[${host}]` : host;
  // HTTPS's default port is left out, as the canonical origin does: an entry
  // carrying 443 would build `https://host:443`, which no listener origin equals.
  const port =
    member.listenerPort === undefined || member.listenerPort === 443
      ? ""
      : `:${member.listenerPort}`;
  return `https://${bracketed}${port}`;
}
