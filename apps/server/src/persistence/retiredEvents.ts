import { Schema } from "effect";

/**
 * Event names this build no longer produces and no projection reads.
 *
 * The journal is authoritative and append-only, so events written by an
 * earlier build stay in it forever. Replay decodes every row through the
 * registry: an unregistered name raises `ReplayEventInvalid` and quarantines
 * the projection that hit it. Registering the retired names against an
 * unconstrained payload keeps history replayable without pretending the
 * feature still exists — nothing consumes what they decode to.
 *
 * Rootless threads, remote SSH environments (and their provider-runtime egress
 * records), multi-member hub delegation, and cross-member thread moving /
 * handovers were retired. Replay-only compatibility helpers still read
 * historical delegation, limited-arrival, and pending moved-history records so
 * existing threads keep their authority fences and undelivered handoffs across
 * upgrades.
 */
export const RETIRED_EVENT_NAMES = [
  "benchmark-suite-saved@1",
  "benchmark-suite-deleted@1",
  "benchmark-run-started@1",
  "benchmark-cell-started@1",
  "benchmark-cell-requeued@1",
  "benchmark-cell-settled@1",
  "benchmark-cell-judged@1",
  "benchmark-cell-rated@1",
  "benchmark-run-ended@1",
  "benchmark-run-purged@1",
  "rootless.thread-created@1",
  "rootless.turn-accepted@1",
  "rootless.turn-updated@1",
  "rootless.folder-attached@1",
  "rootless.folder-attachment-denied@1",
  "ssh-target.registered@1",
  "ssh-target.repinned@1",
  "ssh-target.attested@1",
  "ssh-target.removed@1",
  "ssh-target.runtime-binary-set@1",
  "ssh-remote-project.bound@1",
  "ssh-remote-worktree.created@1",
  "ssh-remote-worktree.removed@1",
  "ssh-remote-terminal.started@1",
  "ssh-remote-terminal.ended@1",
  "provider-runtime-egress.launch-started@1",
  "provider-runtime-egress.decisions-recorded@1",
  "provider-runtime-egress.launch-summarized@1",
  "hub-and-spokes.delegation-recorded@1",
  "thread.move-started@1",
  "thread.moved-in@1",
  "thread.move-requested@1",
  "thread.move-arrival-adopted@1",
  "thread.move-committed@1",
  "thread.moved-out@1",
  "thread.move-failed@1",
  "thread.handover-started@1",
  "thread.moved-out-worktree-removed@1",
  "thread.move-continued@1",
  "thread.moved-history-imported@1",
  "thread.moved-history-delivered@1",
  "remote.push-move-waiting-delivery-recorded@1",
] as const;

/**
 * Retired events that also wrote rows at event versions above 1.
 * Replay checks both event name and event version, so each historical version
 * stays registered alongside version 1.
 */
export const RETIRED_EXTRA_EVENT_VERSIONS: ReadonlyArray<{
  readonly eventName: (typeof RETIRED_EVENT_NAMES)[number];
  readonly eventVersion: number;
}> = [
  { eventName: "thread.moved-in@1", eventVersion: 2 },
  { eventName: "benchmark-suite-saved@1", eventVersion: 2 },
];

export const RetiredEventPayload = Schema.Unknown;
