import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasDefinition,
  decodeCanvasVersion,
  type CanvasDefinition,
  type CanvasVersion,
} from "@octant/contracts/canvas";
import {
  decodeCanvasSuggestionEvent,
  type CanvasSuggestionEvent,
} from "@octant/contracts/canvas-suggestion";
import {
  EMPTY_CANVAS_SUGGESTION_STATE,
  admitCanvasAgentEditsSetting,
  admitCanvasSuggestionDecision,
  applyCanvasSuggestionEvent,
  canvasSuggestionChanges,
  canvasSuggestionView,
  composeCanvasSuggestion,
  type CanvasSuggestionState,
} from "./canvasSuggestionPolicy";
import { applyCanvasDesignSystem } from "./canvasDesignSystemPolicy";
import { validateCanvasDefinition } from "./canvasPolicy";

const ids = {
  canvas: "11111111-1111-4111-8111-111111111111",
  version: "22222222-2222-4222-8222-222222222222",
  nextVersion: "33333333-3333-4333-8333-333333333333",
  project: "44444444-4444-4444-8444-444444444444",
  thread: "55555555-5555-4555-8555-555555555555",
  provider: "66666666-6666-4666-8666-666666666666",
  person: "77777777-7777-4777-8777-777777777777",
  agent: "88888888-8888-4888-8888-888888888888",
  suggestion: "99999999-9999-4999-8999-999999999999",
  later: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
} as const;
const now = "2026-12-21T18:00:00.000Z" as never;
const person = { kind: "local-user" as const, actorId: ids.person };
const agent = { kind: "agent" as const, actorId: ids.agent };

const provenance = (actor: typeof person | typeof agent) => ({
  mode: "chat" as const,
  hostId: "local",
  projectId: ids.project,
  threadId: ids.thread,
  actor,
  providerInstanceId: ids.provider,
  modelId: "octant-test-model",
  createdAt: now,
});

const text = (blockId: string, value: string) => ({
  blockId,
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "rich-text" as const,
  text: value,
});

function definition(
  blocks: ReadonlyArray<Record<string, unknown>>,
  extra: Record<string, unknown> = {},
  actor: typeof person | typeof agent = person,
): CanvasDefinition {
  return decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Plan",
    provenance: provenance(actor),
    sourceManifest: [],
    agentEdits: "suggest",
    blocks,
    ...extra,
  });
}

function head(def: CanvasDefinition, sequence = 1, versionId: string = ids.version): CanvasVersion {
  return decodeCanvasVersion({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId: ids.canvas,
    versionId,
    sequence,
    definition: def,
    createdBy: person,
    createdAt: now,
  });
}

const base = definition([text("a", "Alpha"), text("b", "Beta"), text("c", "Gamma")]);

function proposedEvent(
  proposed: CanvasDefinition,
  sequence = 1,
  from: CanvasDefinition = base,
): CanvasSuggestionEvent {
  return decodeCanvasSuggestionEvent({
    kind: "proposed",
    event: {
      canvasId: ids.canvas,
      sequence,
      suggestion: {
        suggestionId: ids.suggestion,
        baseVersionId: ids.version,
        baseSequence: 1,
        author: agent,
        turnId: "turn-1",
        prompt: "Tighten the plan",
        proposedAt: now,
        definition: proposed,
        changes: canvasSuggestionChanges(from, proposed),
      },
    },
  });
}

function pendingState(proposed: CanvasDefinition, from: CanvasDefinition = base) {
  return applyCanvasSuggestionEvent(
    EMPTY_CANVAS_SUGGESTION_STATE,
    proposedEvent(proposed, 1, from),
  );
}

function decide(
  state: CanvasSuggestionState,
  scope: { kind: "all" } | { kind: "change"; changeId: string },
  decision: "accepted" | "rejected",
  current: CanvasVersion = head(base),
  seen: number = state.sequence,
) {
  return admitCanvasSuggestionDecision({
    command: {
      kind: "canvas-suggestion-decide",
      canvasId: ids.canvas,
      suggestionId: ids.suggestion,
      scope,
      decision,
      suggestionSequence: seen,
    },
    state,
    head: current,
    nextVersionId: ids.nextVersion as never,
    now,
  });
}

/** Apply an admitted decision as the journal would, to carry on deciding. */
function applied(
  state: CanvasSuggestionState,
  result: ReturnType<typeof decide>,
): CanvasSuggestionState {
  if (result.kind !== "accepted") throw new Error(result.message);
  return applyCanvasSuggestionEvent(
    state,
    decodeCanvasSuggestionEvent({
      kind: "decided",
      event: { ...result.decided, sequence: state.sequence + 1 },
    }),
  );
}

describe("the changes a suggestion makes", () => {
  it("names each block added, removed or changed where a reader meets it, then the order and the Canvas", () => {
    const proposed = definition(
      [text("c", "Gamma"), text("a", "Alpha, sharper"), text("d", "Delta")],
      { title: "Plan, revised" },
      agent,
    );
    expect(canvasSuggestionChanges(base, proposed)).toEqual([
      { changeId: "canvas", kind: "canvas" },
      { changeId: "order", kind: "order" },
      { changeId: "block:a", kind: "changed", blockId: "a" },
      { changeId: "block:d", kind: "added", blockId: "d" },
      { changeId: "block:b", kind: "removed", blockId: "b" },
    ]);
  });

  it("finds nothing to decide when only the revision's provenance differs", () => {
    const same = definition(base.blocks, {}, agent);
    expect(canvasSuggestionChanges(base, same)).toEqual([]);
  });
});

describe("composing the accepted changes", () => {
  const proposed = definition(
    [text("c", "Gamma"), text("a", "Alpha, sharper"), text("d", "Delta")],
    { title: "Plan, revised" },
    agent,
  );
  const blockIds = (accepted: ReadonlyArray<string>) =>
    (
      composeCanvasSuggestion(base, proposed, new Set(accepted)).blocks as ReadonlyArray<{
        blockId: string;
        text: string;
      }>
    ).map((block) => `${block.blockId}:${block.text}`);

  it("keeps the head where nothing is accepted", () => {
    expect(blockIds([])).toEqual(["a:Alpha", "b:Beta", "c:Gamma"]);
  });

  it("takes every change when all are accepted", () => {
    expect(blockIds(["canvas", "order", "block:a", "block:b", "block:d"])).toEqual([
      "c:Gamma",
      "a:Alpha, sharper",
      "d:Delta",
    ]);
  });

  it("keeps a rejected removal where it stood and an accepted addition where the agent put it", () => {
    // Both follow the same block, and the addition comes first.
    expect(blockIds(["block:d"])).toEqual(["a:Alpha", "d:Delta", "b:Beta", "c:Gamma"]);
    expect(blockIds(["order", "block:d"])).toEqual(["c:Gamma", "a:Alpha", "d:Delta", "b:Beta"]);
  });

  it("keeps the head's title and the person's setting unless the Canvas change is accepted", () => {
    const kept = composeCanvasSuggestion(base, proposed, new Set(["block:a"]));
    expect(kept.title).toBe("Plan");
    expect(kept.agentEdits).toBe("suggest");
    expect(composeCanvasSuggestion(base, proposed, new Set(["canvas"])).title).toBe(
      "Plan, revised",
    );
  });
});

describe("what a block reads from a sheet, and a design's redraw in a new look", () => {
  const book = (cost: number) => ({
    blockId: "book",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "spreadsheet",
    title: "Budget",
    sheets: [
      {
        sheetId: "spend",
        name: "Spend",
        columns: [
          { id: "team", label: "Team", type: "text" },
          { id: "cost", label: "Cost", type: "number" },
        ],
        rows: [{ id: "design", cells: ["Design", cost] }],
      },
    ],
  });
  const total = (label: string) => ({
    blockId: "total",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "metric",
    label,
    value: 0,
    sourceSheet: { blockId: "book", sheetId: "spend", range: "B1" },
  });
  // Checked as the host checks every revision, which reads the metric's value.
  const reading = (cost: number, label: string, actor: typeof person | typeof agent = person) =>
    validateCanvasDefinition(definition([book(cost), total(label)], {}, actor));
  const metricOf = (result: ReturnType<typeof decide>) => {
    if (result.kind !== "accepted") throw new Error(result.message);
    return result.version?.definition.blocks.find((block) => String(block.blockId) === "total");
  };

  it("leaves a metric out of the changes when only the sheet it reads changed", () => {
    const from = reading(100, "Design cost");
    const to = reading(200, "Design cost", agent);
    expect(to.blocks[1]).toMatchObject({ value: 200 });
    expect(canvasSuggestionChanges(from, to)).toEqual([
      { changeId: "block:book", kind: "changed", blockId: "book" },
    ]);
    const accepted = decide(
      pendingState(to, from),
      { kind: "change", changeId: "block:book" },
      "accepted",
      head(from),
    );
    expect(metricOf(accepted)).toMatchObject({ label: "Design cost", value: 200 });
  });

  it("reads the value from the sheet the person kept, whichever way they decide the metric", () => {
    const from = reading(100, "Design cost");
    const to = reading(200, "Cost of design", agent);
    expect(canvasSuggestionChanges(from, to).map((change) => change.changeId)).toEqual([
      "block:book",
      "block:total",
    ]);
    const decideBoth = (sheet: "accepted" | "rejected", metric: "accepted" | "rejected") => {
      let state = pendingState(to, from);
      state = applied(
        state,
        decide(state, { kind: "change", changeId: "block:book" }, sheet, head(from)),
      );
      return decide(state, { kind: "change", changeId: "block:total" }, metric, head(from));
    };
    // The sheet is kept and the metric's own change rejected: the old label
    // reads the new sheet.
    expect(metricOf(decideBoth("accepted", "rejected"))).toMatchObject({
      label: "Design cost",
      value: 200,
    });
    // The other way round: the new label reads the sheet as it was.
    expect(metricOf(decideBoth("rejected", "accepted"))).toMatchObject({
      label: "Cost of design",
      value: 100,
    });
  });

  const trend = {
    blockId: "trend",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "chart",
    chartType: "bar",
    title: "Spend by team",
    series: [],
    sourceSheet: {
      blockId: "book",
      sheetId: "spend",
      categoryRange: "A1",
      series: [{ label: "Cost", valueRange: "B1" }],
    },
  };
  /** Decide each change in turn, answering with the last decision's result. */
  const decideEach = (
    state: CanvasSuggestionState,
    from: CanvasDefinition,
    decisions: ReadonlyArray<readonly [string, "accepted" | "rejected"]>,
  ) => {
    let current = state;
    for (const [changeId, decision] of decisions.slice(0, -1)) {
      current = applied(
        current,
        decide(current, { kind: "change", changeId }, decision, head(from)),
      );
    }
    const [changeId, decision] = decisions.at(-1) ?? ["", "accepted"];
    return decide(current, { kind: "change", changeId }, decision, head(from));
  };
  const ledger = (caption: string) => ({
    blockId: "ledger",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "table",
    figure: { caption },
    columns: [{ id: "stale", label: "Stale", type: "text" }],
    rows: [],
    sourceSheet: { blockId: "book", sheetId: "spend", range: "A1:B1" },
  });

  it("decides a chart and a table apart from the sheet they read, each reading the sheet kept", () => {
    const readers = (
      cost: number,
      title: string,
      caption: string,
      actor: typeof person | typeof agent = person,
    ) =>
      validateCanvasDefinition(
        definition([book(cost), { ...trend, title }, ledger(caption)], {}, actor),
      );
    const from = readers(100, "Spend by team", "Spend");
    const sheetOnly = readers(200, "Spend by team", "Spend", agent);
    const readings = (blocks: ReadonlyArray<CanvasDefinition["blocks"][number]>) =>
      blocks.flatMap(
        (block): ReadonlyArray<Readonly<Record<string, unknown>>> =>
          block.kind === "chart"
            ? [{ title: block.title, series: block.series }]
            : block.kind === "table"
              ? [{ caption: block.figure?.caption, rows: block.rows }]
              : [],
      );
    const [chartAt100, tableAt100] = readings(from.blocks);
    const [chartAt200, tableAt200] = readings(sheetOnly.blocks);
    expect(chartAt200).not.toEqual(chartAt100);
    expect(tableAt200).not.toEqual(tableAt100);
    // Only the sheet changed: the chart and the table follow it.
    expect(canvasSuggestionChanges(from, sheetOnly)).toEqual([
      { changeId: "block:book", kind: "changed", blockId: "book" },
    ]);

    const to = readers(200, "Design leads on spend", "Spend by team", agent);
    expect(canvasSuggestionChanges(from, to).map((change) => change.changeId)).toEqual([
      "block:book",
      "block:trend",
      "block:ledger",
    ]);
    const blocksOf = (result: ReturnType<typeof decide>) => {
      if (result.kind !== "accepted") throw new Error(result.message);
      return readings(result.version?.definition.blocks ?? []);
    };
    // Their own changes accepted and the sheet's rejected: the new names read
    // the sheet as it was.
    expect(
      blocksOf(
        decideEach(pendingState(to, from), from, [
          ["block:book", "rejected"],
          ["block:trend", "accepted"],
          ["block:ledger", "accepted"],
        ]),
      ),
    ).toEqual([
      { ...(chartAt100 ?? {}), title: "Design leads on spend" },
      { ...(tableAt100 ?? {}), caption: "Spend by team" },
    ]);
    // The other way round: the old names read the new sheet.
    expect(
      blocksOf(
        decideEach(pendingState(to, from), from, [
          ["block:book", "accepted"],
          ["block:trend", "rejected"],
          ["block:ledger", "rejected"],
        ]),
      ),
    ).toEqual([chartAt200, tableAt200]);
  });

  // DESIGN.md, Voice: the words the interface never uses, as the web's plain
  // words contract reads them; the review shows a refusal's message as it stands.
  const notPlain =
    /\b(hosts?|machines?|servers?|(re)?target(s|ed|ing)?|helpers?|subagents?|tasks?|authoritative)\b/i;

  it("refuses a metric or a chart accepted without the sheet it reads, naming both", () => {
    const from = definition([text("a", "Alpha")]);
    const to = validateCanvasDefinition(
      definition([text("a", "Alpha"), book(100), total("Design cost"), trend], {}, agent),
    );
    expect(canvasSuggestionChanges(from, to).map((change) => change.changeId)).toEqual([
      "block:book",
      "block:total",
      "block:trend",
    ]);
    const pending = pendingState(to, from);
    const metricAlone = decideEach(pending, from, [
      ["block:book", "rejected"],
      ["block:trend", "rejected"],
      ["block:total", "accepted"],
    ]);
    expect(metricAlone).toEqual({
      kind: "rejected",
      code: "sheet-left-out",
      message: "Design cost reads Budget, which you rejected. Accept both or reject both.",
    });
    const chartAlone = decideEach(pending, from, [
      ["block:book", "rejected"],
      ["block:total", "rejected"],
      ["block:trend", "accepted"],
    ]);
    expect(chartAlone).toEqual({
      kind: "rejected",
      code: "sheet-left-out",
      message: "Spend by team reads Budget, which you rejected. Accept both or reject both.",
    });
    for (const refused of [metricAlone, chartAlone]) {
      expect(refused.kind === "rejected" ? refused.message : "").not.toMatch(notPlain);
    }
    // Both accepted, or both rejected, closes it; so does Accept all.
    expect(
      decideEach(pending, from, [
        ["block:book", "accepted"],
        ["block:trend", "rejected"],
        ["block:total", "accepted"],
      ]),
    ).toMatchObject({ kind: "accepted", closed: true });
    expect(
      decideEach(pending, from, [
        ["block:book", "rejected"],
        ["block:trend", "rejected"],
        ["block:total", "rejected"],
      ]),
    ).toMatchObject({ kind: "accepted", closed: true });
    expect(decide(pending, { kind: "all" }, "accepted", head(from))).toMatchObject({
      kind: "accepted",
      closed: true,
    });
  });

  it("refuses a reader kept from the head whose sheet's removal was accepted, but not the agent's own", () => {
    const from = validateCanvasDefinition(
      definition([text("a", "Alpha"), book(100), total("Design cost")]),
    );
    // The agent removes the sheet and the metric that reads it.
    const both = definition([text("a", "Alpha")], {}, agent);
    const refused = decideEach(pendingState(both, from), from, [
      ["block:book", "accepted"],
      ["block:total", "rejected"],
    ]);
    expect(refused).toEqual({
      kind: "rejected",
      code: "sheet-left-out",
      message: "Design cost reads Budget, which you accepted removing. Accept both or reject both.",
    });
    expect(refused.kind === "rejected" ? refused.message : "").not.toMatch(notPlain);
    // The agent removes the sheet and leaves the metric reading it: that
    // reference is the agent's own, so Accept all keeps it as written.
    const sheetOnly = definition([text("a", "Alpha"), total("Design cost")], {}, agent);
    expect(canvasSuggestionChanges(from, sheetOnly)).toEqual([
      { changeId: "block:book", kind: "removed", blockId: "book" },
    ]);
    expect(
      decide(pendingState(sheetOnly, from), { kind: "all" }, "accepted", head(from)),
    ).toMatchObject({ kind: "accepted", closed: true });
  });

  it("names the sheet inside a spreadsheet that holds more than one", () => {
    const from = validateCanvasDefinition(definition([text("a", "Alpha"), book(100)]));
    // The agent adds a second sheet to the spreadsheet and a metric that reads it.
    const withTrips = {
      ...book(100),
      sheets: [
        ...book(100).sheets,
        {
          sheetId: "trips",
          name: "Travel",
          columns: [{ id: "cost", label: "Cost", type: "number" }],
          rows: [{ id: "berlin", cells: [1_200] }],
        },
      ],
    };
    const tripTotal = {
      ...total("Travel total"),
      blockId: "trips-total",
      sourceSheet: { blockId: "book", sheetId: "trips", range: "A1" },
    };
    const to = validateCanvasDefinition(
      definition([text("a", "Alpha"), withTrips, tripTotal], {}, agent),
    );
    const refused = decideEach(pendingState(to, from), from, [
      ["block:book", "rejected"],
      ["block:trips-total", "accepted"],
    ]);
    expect(refused).toEqual({
      kind: "rejected",
      code: "sheet-left-out",
      message:
        "Travel total reads the sheet Travel in Budget, which you rejected. Accept both or reject both.",
    });
    expect(refused.kind === "rejected" ? refused.message : "").not.toMatch(notPlain);
  });

  const acme = { name: "Acme", source: "DESIGN.md", brand: { "color-primary": "#1a73e8" } };
  const site = {
    name: "Site",
    source: "apps/site/DESIGN.md",
    brand: { "color-primary": "#7c3aed" },
  };
  const cover = (html: string) => ({
    blockId: "cover",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "design",
    title: "Cover",
    size: "slide",
    theme: "brand",
    brand: acme.brand,
    frames: [{ frameId: "one", title: "One", html }],
  });
  const inAcme = definition([cover("<h1>Launch</h1>")], { designSystem: acme });
  // The agent's revision names a new look, which redraws the brand designs.
  const inSite = (html: string) =>
    applyCanvasDesignSystem(definition([cover(html)], { designSystem: acme }, agent), site);
  const coverOf = (accepted: ReadonlyArray<string>, to: CanvasDefinition) =>
    (composeCanvasSuggestion(inAcme, to, new Set(accepted)).blocks as ReadonlyArray<unknown>)[0];

  it("decides a design's redraw with the look that caused it", () => {
    const to = inSite("<h1>Launch</h1>");
    expect(to.blocks[0]).toMatchObject({ brand: site.brand });
    expect(canvasSuggestionChanges(inAcme, to)).toEqual([{ changeId: "canvas", kind: "canvas" }]);
    expect(coverOf(["canvas"], to)).toMatchObject({ brand: site.brand });
    expect(coverOf([], to)).toMatchObject({ brand: acme.brand });
  });

  it("keeps a design in the look the Canvas keeps when its own change is decided apart", () => {
    const to = inSite("<h1>Launch day</h1>");
    expect(canvasSuggestionChanges(inAcme, to).map((change) => change.changeId)).toEqual([
      "canvas",
      "block:cover",
    ]);
    // The design's change accepted and the look rejected: the new frame in the old look.
    expect(coverOf(["block:cover"], to)).toMatchObject({
      brand: acme.brand,
      frames: [{ html: "<h1>Launch day</h1>" }],
    });
    // The look accepted and the design's change rejected: the old frame in the new look.
    expect(coverOf(["canvas"], to)).toMatchObject({
      brand: site.brand,
      frames: [{ html: "<h1>Launch</h1>" }],
    });
  });

  // A head with no look, and a revision that brings one with a face of its own.
  const lora = { family: "Lora", source: { kind: "google-font" as const } };
  const inter = { family: "Inter", source: { kind: "google-font" as const } };
  const siteWithFace = { ...site, fonts: [inter] };
  const plain = definition([{ ...cover("<h1>Launch</h1>"), fonts: [lora] }]);
  const poster = { ...cover("<h1>Poster</h1>"), blockId: "poster", title: "Poster" };
  const plainToSite = applyCanvasDesignSystem(
    definition([{ ...cover("<h1>Launch day</h1>"), fonts: [lora] }, poster], {}, agent),
    siteWithFace,
  );
  const fromPlain = (accepted: ReadonlyArray<string>, blockId: string) =>
    (
      composeCanvasSuggestion(plain, plainToSite, new Set(accepted)).blocks as ReadonlyArray<
        Record<string, unknown>
      >
    ).find((block) => block.blockId === blockId);

  it("takes a rejected look's redraw back from a design the head held, keeping its own change", () => {
    expect(plainToSite.blocks[0]).toMatchObject({ brand: site.brand, fonts: [lora, inter] });
    expect(canvasSuggestionChanges(plain, plainToSite).map((change) => change.changeId)).toEqual([
      "canvas",
      "block:cover",
      "block:poster",
    ]);
    const kept = fromPlain(["block:cover"], "cover");
    expect(kept).toMatchObject({
      brand: acme.brand,
      fonts: [lora],
      frames: [{ html: "<h1>Launch day</h1>" }],
    });
    // The look accepted, the same change wears it.
    expect(fromPlain(["canvas", "block:cover"], "cover")).toMatchObject({
      brand: site.brand,
      fonts: [lora, inter],
    });
    // And the composed Canvas is one the person could have written.
    let state = pendingState(plainToSite, plain);
    for (const changeId of ["canvas", "block:poster"]) {
      state = applied(state, decide(state, { kind: "change", changeId }, "rejected", head(plain)));
    }
    const closed = decide(
      state,
      { kind: "change", changeId: "block:cover" },
      "accepted",
      head(plain),
    );
    if (closed.kind !== "accepted") throw new Error(closed.message);
    expect(closed.closed).toBe(true);
    expect(closed.version?.definition.designSystem).toBeUndefined();
    expect(closed.version?.definition.blocks).toEqual([
      expect.objectContaining({ blockId: "cover", brand: acme.brand, fonts: [lora] }),
    ]);
  });

  it("keeps what the agent wrote on a design it added under the rejected look", () => {
    expect(fromPlain(["block:poster"], "poster")).toMatchObject({
      brand: site.brand,
      fonts: [inter],
      frames: [{ html: "<h1>Poster</h1>" }],
    });
  });
});

describe("the pending suggestion, rebuilt from the journal", () => {
  const proposed = definition([text("a", "Alpha, sharper"), text("b", "Beta"), text("c", "Gamma")]);

  it("applies each frame once, so a second replay leaves the same state", () => {
    const events = [
      proposedEvent(proposed, 1),
      decodeCanvasSuggestionEvent({
        kind: "decided",
        event: {
          canvasId: ids.canvas,
          sequence: 2,
          suggestionId: ids.suggestion,
          scope: { kind: "change", changeId: "block:a" },
          decision: "rejected",
          decidedAt: now,
        },
      }),
    ];
    const once = events.reduce(applyCanvasSuggestionEvent, EMPTY_CANVAS_SUGGESTION_STATE);
    const twice = [...events, ...events].reduce(
      applyCanvasSuggestionEvent,
      EMPTY_CANVAS_SUGGESTION_STATE,
    );
    expect(twice).toEqual(once);
    // Its one change is decided, so the suggestion is closed.
    expect(once).toEqual({ sequence: 2 });
  });

  it("takes back a suggestion when the next one has no changes", () => {
    const state = pendingState(proposed);
    expect(state.pending?.changes).toHaveLength(1);
    const cleared = applyCanvasSuggestionEvent(state, proposedEvent(base, 2));
    expect(cleared).toEqual({ sequence: 2 });
  });

  it("says the person's earlier decisions were cleared when the agent replaces a suggestion they began deciding", () => {
    const twoChanges = definition([text("a", "Alpha, sharper"), text("b", "Beta, sharper")]);
    const decideA = (sequence: number) =>
      decodeCanvasSuggestionEvent({
        kind: "decided",
        event: {
          canvasId: ids.canvas,
          sequence,
          suggestionId: ids.suggestion,
          scope: { kind: "change", changeId: "block:a" },
          decision: "accepted",
          decidedAt: now,
        },
      });
    // Replacing an undecided suggestion clears nothing.
    const untouched = applyCanvasSuggestionEvent(
      pendingState(twoChanges),
      proposedEvent(twoChanges, 2),
    );
    expect(canvasSuggestionView(untouched, head(base))).not.toHaveProperty(
      "earlierDecisionsCleared",
    );
    const begun = applyCanvasSuggestionEvent(pendingState(twoChanges), decideA(2));
    const replaced = applyCanvasSuggestionEvent(begun, proposedEvent(twoChanges, 3));
    expect(replaced.pending?.decisions).toEqual([]);
    expect(canvasSuggestionView(replaced, head(base))?.earlierDecisionsCleared).toBe(true);
    // The person's first decision on the replacement retires the note.
    const decidedAgain = applyCanvasSuggestionEvent(replaced, decideA(4));
    expect(decidedAgain.pending).toBeDefined();
    expect(decidedAgain.pending).not.toHaveProperty("earlierDecisionsCleared");
    // Replaced twice before the person decides again: the notice stays.
    const twice = applyCanvasSuggestionEvent(replaced, proposedEvent(twoChanges, 4));
    expect(twice.pending?.decisions).toEqual([]);
    expect(canvasSuggestionView(twice, head(base))?.earlierDecisionsCleared).toBe(true);
    const decidedAfterTwice = applyCanvasSuggestionEvent(twice, decideA(5));
    expect(decidedAfterTwice.pending).not.toHaveProperty("earlierDecisionsCleared");
  });

  it("reads as stale once the head moves on", () => {
    const state = pendingState(proposed);
    expect(canvasSuggestionView(state, head(base))?.stale).toBe(false);
    expect(canvasSuggestionView(state, head(base, 2, ids.later))?.stale).toBe(true);
  });

  it("moves onto the version the person's setting makes, keeping its decisions", () => {
    const twoChanges = definition([
      text("a", "Alpha, sharper"),
      text("b", "Beta, sharper"),
      text("c", "Gamma"),
    ]);
    let state = pendingState(twoChanges);
    state = applied(state, decide(state, { kind: "change", changeId: "block:a" }, "accepted"));
    const setting = head(base, 2, ids.later);
    expect(canvasSuggestionView(state, setting)?.stale).toBe(true);
    const rebased = applyCanvasSuggestionEvent(
      state,
      decodeCanvasSuggestionEvent({
        kind: "rebased",
        event: {
          canvasId: ids.canvas,
          sequence: state.sequence + 1,
          suggestionId: ids.suggestion,
          baseVersionId: ids.later,
          baseSequence: 2,
          rebasedAt: now,
        },
      }),
    );
    expect(canvasSuggestionView(rebased, setting)).toMatchObject({
      stale: false,
      baseSequence: 2,
      decisions: [{ changeId: "block:a", decision: "accepted" }],
    });
    // A rebase that names another suggestion moves nothing.
    const other = applyCanvasSuggestionEvent(
      state,
      decodeCanvasSuggestionEvent({
        kind: "rebased",
        event: {
          canvasId: ids.canvas,
          sequence: state.sequence + 1,
          suggestionId: ids.nextVersion,
          baseVersionId: ids.later,
          baseSequence: 2,
          rebasedAt: now,
        },
      }),
    );
    expect(other.pending?.baseSequence).toBe(1);
  });
});

describe("the person's decisions", () => {
  const proposed = definition(
    [text("a", "Alpha, sharper"), text("b", "Beta"), text("c", "Gamma"), text("d", "Delta")],
    {},
    agent,
  );

  it("writes one agent-turn version, the agent's own, when every change is decided", () => {
    let state = pendingState(proposed);
    const first = decide(state, { kind: "change", changeId: "block:a" }, "accepted");
    expect(first).toMatchObject({ kind: "accepted", closed: false });
    expect(first.kind === "accepted" ? first.version : "refused").toBeUndefined();
    state = applied(state, first);
    const last = decide(state, { kind: "change", changeId: "block:d" }, "rejected");
    if (last.kind !== "accepted") throw new Error(last.message);
    expect(last.closed).toBe(true);
    expect(last.version).toMatchObject({
      sequence: 2,
      createdBy: agent,
      checkpoint: { kind: "agent-turn", turnId: "turn-1", touchedBlockIds: ["a"] },
    });
    expect(last.version?.definition.blocks.map((block) => String(block.blockId))).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(last.decided.applied).toEqual({ versionId: ids.nextVersion, sequence: 2 });
    expect(applied(state, last)).toEqual({ sequence: 3 });
  });

  it("writes nothing when every change is rejected", () => {
    const result = decide(pendingState(proposed), { kind: "all" }, "rejected");
    expect(result).toMatchObject({ kind: "accepted", closed: true });
    expect(result.kind === "accepted" ? result.version : "refused").toBeUndefined();
  });

  it("refuses to accept on a head the suggestion was not made against, but lets it be rejected", () => {
    const moved = head(base, 2, ids.later);
    expect(decide(pendingState(proposed), { kind: "all" }, "accepted", moved)).toMatchObject({
      kind: "rejected",
      code: "stale-head",
    });
    expect(
      decide(pendingState(proposed), { kind: "change", changeId: "block:d" }, "rejected", moved),
    ).toMatchObject({ kind: "rejected", code: "stale-head" });
    expect(decide(pendingState(proposed), { kind: "all" }, "rejected", moved)).toMatchObject({
      kind: "accepted",
      closed: true,
    });
  });

  it("refuses a change the suggestion does not make, and a suggestion no longer waiting", () => {
    expect(
      decide(pendingState(proposed), { kind: "change", changeId: "block:z" }, "accepted"),
    ).toMatchObject({ kind: "rejected", code: "unknown-change" });
    const waiting = pendingState(proposed);
    const settled = applied(waiting, decide(waiting, { kind: "all" }, "rejected"));
    expect(decide(settled, { kind: "all" }, "accepted")).toMatchObject({
      kind: "rejected",
      code: "no-suggestion",
    });
  });

  it("refuses a decision made on the suggestion as it stood before a later frame", () => {
    const first = pendingState(proposed);
    const decided = applied(
      first,
      decide(first, { kind: "change", changeId: "block:a" }, "accepted"),
    );
    const replaced = applyCanvasSuggestionEvent(first, proposedEvent(proposed, 2));
    for (const later of [decided, replaced]) {
      expect(
        decide(later, { kind: "change", changeId: "block:d" }, "rejected", head(base), 1),
      ).toMatchObject({ kind: "rejected", code: "stale-version" });
    }
  });

  it("refuses an accepted set that does not make a Canvas on its own", () => {
    const tabs = (two: ReadonlyArray<string>) => ({
      blockId: "t",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "tabs",
      panes: [
        { label: "One", blockIds: ["a"] },
        { label: "Two", blockIds: two },
      ],
    });
    const tabsBase = definition([text("a", "Alpha"), text("c", "Gamma"), tabs(["c"])]);
    // The agent adds a block and places it in the second tab.
    const tabsProposed = definition(
      [text("a", "Alpha"), text("c", "Gamma"), text("b", "Beta"), tabs(["c", "b"])],
      {},
      agent,
    );
    let state = pendingState(tabsProposed, tabsBase);
    state = applied(
      state,
      decide(state, { kind: "change", changeId: "block:t" }, "accepted", head(tabsBase)),
    );
    expect(
      decide(state, { kind: "change", changeId: "block:b" }, "rejected", head(tabsBase)),
    ).toMatchObject({ kind: "rejected", code: "invalid-result" });
    // Deciding again is open while the suggestion waits.
    expect(
      decide(state, { kind: "change", changeId: "block:b" }, "accepted", head(tabsBase)),
    ).toMatchObject({ kind: "accepted", closed: true });
  });
});

describe("the person's setting", () => {
  const command = (
    agentEdits: "direct" | "suggest",
    actor: typeof person | typeof agent = person,
  ) => ({
    kind: "canvas-agent-edits",
    canvasId: ids.canvas,
    versionId: ids.nextVersion,
    actor,
    expectedSequence: 1,
    schemaVersion: CANVAS_SCHEMA_VERSION,
    issuedAt: now,
    agentEdits,
  });

  it("turns suggestions on and off as a version of the head", () => {
    const { agentEdits: _setting, ...withoutSetting } = base;
    const direct = head(decodeCanvasDefinition(withoutSetting));
    const on = admitCanvasAgentEditsSetting(command("suggest"), direct, now);
    expect(on.kind === "accepted" ? on.next.definition.agentEdits : on.message).toBe("suggest");
    const off = admitCanvasAgentEditsSetting(command("direct"), head(base), now);
    expect(off.kind === "accepted" ? "agentEdits" in off.next.definition : off.message).toBe(false);
  });

  it("is the person's alone, and refuses a stale head", () => {
    expect(admitCanvasAgentEditsSetting(command("direct", agent), head(base), now)).toMatchObject({
      kind: "rejected",
      code: "unauthorized",
    });
    expect(
      admitCanvasAgentEditsSetting(command("direct"), head(base, 2, ids.later), now),
    ).toMatchObject({ kind: "rejected", code: "stale-version" });
  });
});
