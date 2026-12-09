import type { MobileHostHealthKind } from "../session/MobileHostSessionHub";

export type HostHealthTone = "neutral" | "negative" | "held";

/**
 * A host that cannot be reached is a failure, and one that waits on the person
 * is held: a computer that refused this phone must be paired again, and one
 * too old or too new for it must be updated. A stale one was amber, which read
 * as waiting on the person, though it asks nothing and reconnects by itself;
 * its word, Stale, says it.
 */
export function hostHealthTone(kind: MobileHostHealthKind): HostHealthTone {
  if (kind === "unavailable") return "negative";
  return kind === "unauthorized" || kind === "incompatible" ? "held" : "neutral";
}
