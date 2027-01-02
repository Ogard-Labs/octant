import { decodeWorkResearchFrame, type WorkResearchFrame } from "@octant/contracts/work-research";
import type { Journal } from "../persistence/journal";
import type { WorkResearchProjection } from "./workResearchProjection";

export const WORK_RESEARCH_RECORDED = "folder.research-recorded@1";
const JOURNAL_REPLAY_BATCH_SIZE = 1_000;
const MAX_JOURNAL_SCAN_EVENTS = 100_000;

type JournalPort = Pick<Journal, "replayAggregateType">;

/**
 * Rebuild the saved research briefs from the journal. Nothing records research
 * any more; briefs made before that stay readable on their Project.
 *
 * Frames are applied in version order per brief. The aggregate-type query reads
 * only `work-research` history, so unrelated journal growth on a long-lived
 * host can never abort it. Returns `false`, with nothing applied, when the
 * research history itself exceeds `MAX_JOURNAL_SCAN_EVENTS`: callers must then
 * report research unavailable rather than serve a partly rebuilt projection.
 */
export function hydrateWorkResearch(
  journal: JournalPort,
  projection: Pick<WorkResearchProjection, "apply">,
): boolean {
  const byBrief = new Map<string, Array<WorkResearchFrame>>();
  let afterSequence = 0;
  let scannedEvents = 0;

  for (;;) {
    const batch = journal.replayAggregateType({
      aggregateType: "work-research",
      afterSequence,
      limit: JOURNAL_REPLAY_BATCH_SIZE,
    });
    for (const envelope of batch) {
      afterSequence = envelope.globalSequence;
      scannedEvents += 1;
      if (scannedEvents > MAX_JOURNAL_SCAN_EVENTS) return false;
      if (envelope.eventName !== WORK_RESEARCH_RECORDED || envelope.eventVersion !== 1) continue;
      let frame: WorkResearchFrame;
      try {
        frame = decodeWorkResearchFrame(envelope.payload);
      } catch {
        continue;
      }
      const briefId = String(frame.transition.brief.briefId);
      const frames = byBrief.get(briefId);
      if (frames === undefined) byBrief.set(briefId, [frame]);
      else frames.push(frame);
    }
    if (batch.length < JOURNAL_REPLAY_BATCH_SIZE) break;
  }

  for (const frames of byBrief.values()) {
    frames.sort((a, b) => a.transition.brief.version - b.transition.brief.version);
    for (const frame of frames) projection.apply(frame);
  }
  return true;
}
