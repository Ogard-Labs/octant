import { describe, expect, it, vi } from "vitest";
import {
  decodeWorkResearchBriefId,
  decodeWorkResearchFrame,
  type WorkResearchFrame,
} from "@octant/contracts/work-research";
import { hydrateWorkResearch, WORK_RESEARCH_RECORDED } from "./workResearchEventStore";
import { WorkResearchProjection } from "./workResearchProjection";

const now = "2026-07-24T08:00:00.000Z";
const project = "66666666-6666-4666-8666-666666666666";
const request = "55555555-5555-4555-8555-555555555555";
const briefId = decodeWorkResearchBriefId("11111111-1111-4111-8111-111111111111");
const otherBriefId = decodeWorkResearchBriefId("99999999-9999-4999-8999-999999999999");
const sourceId = "22222222-2222-4222-8222-222222222222";

function brief(version: number, status: string, id = briefId) {
  return {
    briefId: id,
    projectId: project,
    questions: ["What are the tradeoffs?"],
    sourcePolicy: { allowedKinds: ["file"], maxSources: 8, excerptByteBudget: 64_000 },
    notes: [],
    deliverables: ["report"],
    status,
    createdBy: { kind: "local-user", actorId: "77777777-7777-4777-8777-777777777777" },
    createdAt: now,
    version,
  };
}

function frame(version: number, transition: Record<string, unknown>): WorkResearchFrame {
  return decodeWorkResearchFrame({
    requestId: request,
    projectId: project,
    sequence: version,
    occurredAt: now,
    transition,
  });
}

const evidence = {
  evidenceId: "88888888-8888-4888-8888-888888888888",
  briefId,
  sourceId,
  citationAnchor: "anchor-1",
  excerpt: "Local-first software owns user data",
  retrievedAt: now,
};

const claim = {
  claimId: "99999999-9999-4999-8999-999999999990",
  briefId,
  text: "Local-first keeps data with the person",
  citationAnchors: ["anchor-1"],
  unsupported: false,
};

/** A brief from its first question to its finished report, as the journal holds it. */
const SAVED: ReadonlyArray<WorkResearchFrame> = [
  frame(1, { kind: "brief-created", brief: brief(1, "draft") }),
  frame(2, {
    kind: "source-added",
    brief: brief(2, "gathering"),
    source: {
      sourceId,
      briefId,
      projectId: project,
      kind: "file",
      sourceRef: "notes.md",
      displayName: "notes.md",
      retrievedAt: now,
      excerpt: "Local-first software owns user data",
      citationAnchor: "anchor-1",
      sourceVersion: { contentSha256: "0".repeat(64), byteSize: 256, observedAt: now },
      availability: "fresh",
    },
  }),
  frame(3, { kind: "evidence-recorded", brief: brief(3, "gathering"), evidence }),
  frame(4, { kind: "claim-recorded", brief: brief(4, "analyzing"), claim }),
  frame(5, {
    kind: "report-finalized",
    brief: brief(5, "finalized"),
    report: {
      reportId: "44444444-4444-4444-8444-444444444444",
      briefId,
      projectId: project,
      evidence: [evidence],
      claims: [claim],
      producedArtifactRef: "report-artifact",
      finalizedAt: now,
    },
  }),
];

function envelope(payload: unknown, globalSequence: number) {
  return {
    globalSequence,
    aggregateType: "work-research",
    eventName: WORK_RESEARCH_RECORDED,
    eventVersion: 1,
    payload,
  };
}

/** A journal that holds only these research payloads, read in pages. */
function journalOf(payloads: ReadonlyArray<unknown>) {
  return {
    replayAggregateType: vi.fn(
      (cursor: {
        readonly aggregateType: string;
        readonly afterSequence: number;
        readonly limit: number;
      }) =>
        payloads
          .slice(cursor.afterSequence, cursor.afterSequence + cursor.limit)
          .map((payload, index) => envelope(payload, cursor.afterSequence + index + 1)),
    ),
  };
}

describe("hydrateWorkResearch", () => {
  it("keeps a saved brief readable with its sources, evidence, claims and report", () => {
    const projection = new WorkResearchProjection();

    expect(hydrateWorkResearch(journalOf(SAVED) as never, projection)).toBe(true);

    const entry = projection.lookup(briefId);
    expect(entry?.brief.status).toBe("finalized");
    expect(entry?.brief.questions).toEqual(["What are the tradeoffs?"]);
    expect([...(entry?.sources.values() ?? [])].map((source) => source.displayName)).toEqual([
      "notes.md",
    ]);
    expect(entry?.evidence).toHaveLength(1);
    expect(entry?.claims.map((saved) => saved.unsupported)).toEqual([false]);
    expect(entry?.report?.claims).toHaveLength(1);
  });

  it("marks a claim unsupported once its only source was revoked", () => {
    const projection = new WorkResearchProjection();
    const revoked = frame(5, {
      kind: "source-revoked",
      brief: brief(5, "analyzing"),
      sourceId,
    });

    hydrateWorkResearch(journalOf([...SAVED.slice(0, 4), revoked]) as never, projection);

    const entry = projection.lookup(briefId);
    expect(entry?.claims.map((saved) => saved.unsupported)).toEqual([true]);
    expect([...(entry?.revokedSourceIds ?? [])]).toEqual([sourceId]);
  });

  it("gives the same briefs when the same history is replayed again", () => {
    const projection = new WorkResearchProjection();
    hydrateWorkResearch(journalOf(SAVED) as never, projection);
    const first = projection.snapshot();

    hydrateWorkResearch(journalOf(SAVED) as never, projection);

    expect(projection.snapshot()).toEqual(first);
  });

  it("reads past a record it cannot decode and keeps the other briefs", () => {
    const projection = new WorkResearchProjection();
    const other = frame(1, { kind: "brief-created", brief: brief(1, "draft", otherBriefId) });

    const read = hydrateWorkResearch(
      journalOf([{ not: "a frame" }, SAVED[0], other]) as never,
      projection,
    );

    expect(read).toBe(true);
    expect([...projection.snapshot().keys()]).toEqual([briefId, otherBriefId]);
  });

  it("asks the journal for research history only, so other events never count against the cap", () => {
    const journal = journalOf(SAVED);

    hydrateWorkResearch(journal as never, new WorkResearchProjection());

    for (const [cursor] of journal.replayAggregateType.mock.calls) {
      expect(cursor.aggregateType).toBe("work-research");
    }
  });

  it("applies nothing when the research history is past the cap", () => {
    const projection = new WorkResearchProjection();

    expect(hydrateWorkResearch(journalOf(Array(100_001).fill({})) as never, projection)).toBe(
      false,
    );
    expect(projection.snapshot().size).toBe(0);
  });
});
