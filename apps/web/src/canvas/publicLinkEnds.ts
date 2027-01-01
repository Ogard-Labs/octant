import { absoluteTimeFormatter } from "../lib/relativeTime";

/** When a public link ends, as its receipt and the list of links say it. */
export function publicLinkEnds(expiresAt: string | null): string {
  return expiresAt === null
    ? "Never expires"
    : `Expires ${absoluteTimeFormatter.format(expiresAt)}`;
}
