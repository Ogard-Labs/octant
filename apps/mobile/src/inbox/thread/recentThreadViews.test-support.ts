import { RecentThreadViews } from "./recentThreadViews";

/** One unlocked test session after a successful Leave no trace read. */
export function recentThreadTestSession(hostId = "host") {
  const pairing = { hostId, hostKeyFingerprint: "fingerprint", keyId: "device" };
  const views = new RecentThreadViews();
  views.setPairings([pairing]);
  views.noteUntraced(hostId, { status: "read", threads: new Set() });
  return { views, pairing };
}
