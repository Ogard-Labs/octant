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
) {
  return admitCanvasSuggestionDecision({
    command: {
      kind: "canvas-suggestion-decide",
      canvasId: ids.canvas,
      suggestionId: ids.suggestion,
      scope,
      decision,
      expectedSequence: current.sequence,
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

  it("reads as stale once the head moves on", () => {
    const state = pendingState(proposed);
    expect(canvasSuggestionView(state, head(base))?.stale).toBe(false);
    expect(canvasSuggestionView(state, head(base, 2, ids.later))?.stale).toBe(true);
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
    expect(decide(EMPTY_CANVAS_SUGGESTION_STATE, { kind: "all" }, "accepted")).toMatchObject({
      kind: "rejected",
      code: "no-suggestion",
    });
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
