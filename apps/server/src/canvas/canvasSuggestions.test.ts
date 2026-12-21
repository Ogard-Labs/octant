import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Schema } from "effect";
import {
  CANVAS_SCHEMA_VERSION,
  CanvasCreated,
  CanvasVersionAppended,
  decodeCanvasId,
  decodeCanvasVersion,
  type CanvasVersion,
} from "@octant/contracts";
import { EventActor } from "@octant/contracts/events";
import { buildCanvasPublicShareDocument } from "@octant/domain";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { buildArtifactBundle } from "./artifactBundle";
import { CANVAS_CREATED, CANVAS_VERSION_APPENDED, CanvasEventStore } from "./canvasEventStore";
import { registerCanvasOutsideContentEvents } from "./canvasOutsideContentMark";
import { CanvasProjection } from "./canvasProjection";
import { CANVAS_TOOL_NAME, createCanvasAgentTools } from "./canvasAgentTools";
import { CanvasService } from "./canvasService";
import {
  CANVAS_SUGGESTION_AGGREGATE_TYPE,
  CanvasSuggestionStore,
  registerCanvasSuggestionEvents,
} from "./canvasSuggestionStore";

const directories: Array<string> = [];
const now = "2026-12-21T18:00:00.000Z";
const later = "2026-12-21T18:01:00.000Z";

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

const ids = {
  canvas: "11111111-1111-4111-8111-111111111111",
  version: "22222222-2222-4222-8222-222222222222",
  project: "66666666-6666-4666-8666-666666666666",
  thread: "77777777-7777-4777-8777-777777777777",
  provider: "88888888-8888-4888-8888-888888888888",
  person: "99999999-9999-4999-8999-999999999999",
  agent: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
} as const;
const canvasId = decodeCanvasId(ids.canvas);
const person = { kind: "local-user", actorId: ids.person } as const;
const agent = { kind: "agent", actorId: ids.agent } as const;
const eventActor = Schema.decodeUnknownSync(EventActor)(person);
const context = { mode: "chat" as const, projectId: ids.project };

const heading = {
  blockId: "intro",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "heading",
  level: 1,
  text: "A plan",
} as const;
const body = (text: string) =>
  ({ blockId: "body", schemaVersion: CANVAS_SCHEMA_VERSION, kind: "rich-text", text }) as const;

function firstVersion(suggest: boolean): CanvasVersion {
  return decodeCanvasVersion({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId: ids.canvas,
    versionId: ids.version,
    sequence: 1,
    definition: {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title: "Plan",
      provenance: {
        mode: "chat",
        hostId: "local",
        projectId: ids.project,
        threadId: ids.thread,
        actor: person,
        providerInstanceId: ids.provider,
        modelId: "octant-test-model",
        createdAt: now,
      },
      sourceManifest: [],
      ...(suggest ? { agentEdits: "suggest" } : {}),
      blocks: [heading, body("First draft.")],
    },
    createdBy: person,
    createdAt: now,
  });
}

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-canvas-suggestions-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

type SuggestionJournal = ConstructorParameters<typeof CanvasSuggestionStore>[0]["journal"];

/** The journal as a host reads it that cannot make sense of one frame's payload. */
function withUnreadableFrame(journal: Journal, eventId: string): SuggestionJournal {
  return {
    append: journal.append.bind(journal),
    transaction: journal.transaction.bind(journal),
    replayAggregateType: (cursor) =>
      journal
        .replayAggregateType(cursor)
        .map((envelope) =>
          String(envelope.eventId) === eventId
            ? { ...envelope, payload: { written: "by a later Octant" } }
            : envelope,
        ),
  };
}

function harness(options: { readonly suggest?: boolean; readonly holds?: boolean } = {}) {
  const connection = openConnection();
  const projection = new CanvasProjection();
  const registry = registerCanvasSuggestionEvents(
    registerCanvasOutsideContentEvents(
      new EventRegistry()
        .register(CANVAS_CREATED, 1, CanvasCreated)
        .register(CANVAS_VERSION_APPENDED, 1, CanvasVersionAppended),
    ),
  );
  const journal = new Journal({
    connection,
    registry,
    projections: new ProjectionRegistry()
      .register(new AggregateHeadsProjection())
      .register(projection),
    clock: () => now,
  });
  let counter = 0;
  const uuid = () => {
    counter += 1;
    return `bbbbbbbb-bbbb-4bbb-8bbb-${counter.toString(16).padStart(12, "0")}`;
  };
  const eventStore = new CanvasEventStore({ journal, uuid, actor: eventActor });
  let authorized = true;
  const start = (suggestionJournal: SuggestionJournal = journal) =>
    new CanvasService(
      {
        projection,
        eventStore,
        uuid,
        clock: () => later as never,
        ...(options.holds === false
          ? {}
          : {
              suggestions: new CanvasSuggestionStore({
                journal: suggestionJournal,
                uuid,
                actor: eventActor,
              }),
            }),
      },
      { authorize: () => authorized },
    );
  const version = firstVersion(options.suggest ?? true);
  eventStore.appendCreate({ canvasId, version, occurredAt: now as never });
  projection.applyCreated({ canvasId, version });
  return {
    service: start(),
    /** A fresh service on the same journal, as after a restart. */
    restart: start,
    journal,
    projection,
    deny: () => {
      authorized = false;
    },
    head: () => projection.getById(canvasId)?.currentVersion,
    versionsAppended: () =>
      journal
        .replayAggregate({
          aggregateType: "canvas",
          aggregateId: ids.canvas as never,
          afterVersion: 0,
          limit: 100,
        })
        .filter((event) => event.eventName === CANVAS_VERSION_APPENDED).length,
    suggestionFrames: () =>
      journal.replayAggregate({
        aggregateType: CANVAS_SUGGESTION_AGGREGATE_TYPE,
        aggregateId: ids.canvas as never,
        afterVersion: 0,
        limit: 100,
      }),
  };
}

function revise(
  service: CanvasService,
  options: {
    readonly expectedSequence?: number;
    readonly actor?: typeof person | typeof agent;
    readonly text?: string;
  } = {},
) {
  return service.revise(
    {
      schemaVersion: 1,
      kind: "canvas-revise",
      requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      canvasId: ids.canvas,
      expectedSequence: options.expectedSequence ?? 1,
      prompt: "Tighten the plan",
      hostId: "local",
      mode: "chat",
      workspace: { kind: "chat-virtual", projectId: null },
      originThreadId: ids.thread,
      actor: options.actor ?? agent,
      providerInstanceId: ids.provider,
      modelId: "octant-revise-model",
      requestedAuthority: {
        filesystem: false,
        shell: false,
        git: false,
        network: false,
        tools: true,
        subagents: false,
        executionPolicy: "plan",
        permissionPersistence: "current-session",
      },
      turnId: "turn-7",
    },
    context,
    undefined,
    [heading, body(options.text ?? "A tighter draft.")] as never,
  );
}

/** The version of the Canvas's suggestions a review reads now. */
function suggestionSequenceOf(service: CanvasService): number {
  const read = service.suggestions(canvasId, context, undefined);
  return read.kind === "ready" ? read.sequence : 1;
}

function decide(
  service: CanvasService,
  suggestionId: string,
  scope: { readonly kind: "all" } | { readonly kind: "change"; readonly changeId: string },
  decision: "accepted" | "rejected",
  suggestionSequence = suggestionSequenceOf(service),
) {
  return service.decideSuggestion(
    {
      kind: "canvas-suggestion-decide",
      canvasId: ids.canvas,
      suggestionId,
      scope,
      decision,
      suggestionSequence,
    },
    context,
    undefined,
  );
}

function suggestionIdOf(result: ReturnType<CanvasService["revise"]>): string {
  if (result.kind !== "suggested") throw new Error(`expected a suggestion, got ${result.kind}`);
  return String(result.suggestion.suggestionId);
}

describe("an agent's revision of a Canvas set to have it suggest", () => {
  it("is held as a suggestion, and the Canvas is unchanged", () => {
    const { service, head, versionsAppended } = harness();
    const result = revise(service);
    expect(result).toMatchObject({
      kind: "suggested",
      suggestion: { baseSequence: 1, changes: 1, replaced: false },
    });
    expect(head()?.sequence).toBe(1);
    expect(versionsAppended()).toBe(0);
    const read = service.suggestions(canvasId, context, undefined);
    expect(read).toMatchObject({
      kind: "ready",
      suggestion: {
        stale: false,
        author: agent,
        changes: [{ changeId: "block:body", kind: "changed" }],
      },
    });
  });

  it("is written directly when the Canvas has no such setting, and a person's own revision is never held", () => {
    const direct = harness({ suggest: false });
    expect(revise(direct.service).kind).toBe("accepted");
    expect(direct.head()?.sequence).toBe(2);
    const held = harness();
    expect(revise(held.service, { actor: person }).kind).toBe("accepted");
    expect(held.head()?.sequence).toBe(2);
    expect(held.head()?.definition.agentEdits).toBe("suggest");
  });

  it("is refused, not written, on a host that cannot hold suggestions", () => {
    const { service, head } = harness({ holds: false });
    expect(revise(service)).toMatchObject({ kind: "denied", denialCode: "unavailable" });
    expect(head()?.sequence).toBe(1);
  });

  it("builds on the agent's waiting suggestion and replaces it", () => {
    const { service } = harness();
    const first = suggestionIdOf(revise(service));
    expect(service.pendingSuggestion(canvasId)?.suggestionId).toBe(first);
    const second = revise(service, { text: "A tighter, shorter draft." });
    expect(second).toMatchObject({ kind: "suggested", suggestion: { replaced: true, changes: 1 } });
    const read = service.suggestions(canvasId, context, undefined);
    expect(read.kind === "ready" ? String(read.suggestion?.suggestionId) : "none").toBe(
      suggestionIdOf(second),
    );
  });
});

describe("the person's decision on a suggestion", () => {
  it("writes the accepted set as one agent-turn version, with its decision in the same transaction", () => {
    const { service, head, versionsAppended, suggestionFrames } = harness();
    const suggestionId = suggestionIdOf(revise(service));
    expect(decide(service, suggestionId, { kind: "all" }, "accepted")).toMatchObject({
      kind: "accepted",
      closed: true,
      applied: { sequence: 2 },
    });
    expect(versionsAppended()).toBe(1);
    expect(head()).toMatchObject({
      sequence: 2,
      createdBy: agent,
      checkpoint: { kind: "agent-turn", turnId: "turn-7", touchedBlockIds: ["body"] },
    });
    expect(head()?.definition.blocks[1]).toMatchObject({ text: "A tighter draft." });
    // The setting is the person's and stays.
    expect(head()?.definition.agentEdits).toBe("suggest");
    expect(suggestionFrames().map((frame) => frame.eventName)).toEqual([
      "canvas.suggestion-proposed@1",
      "canvas.suggestion-decided@1",
    ]);
    expect(service.suggestions(canvasId, context, undefined)).not.toHaveProperty("suggestion");
  });

  it("writes nothing when the person rejects it", () => {
    const { service, head, versionsAppended } = harness();
    const suggestionId = suggestionIdOf(revise(service));
    expect(
      decide(service, suggestionId, { kind: "change", changeId: "block:body" }, "rejected"),
    ).toMatchObject({ kind: "accepted", closed: true });
    expect(versionsAppended()).toBe(0);
    expect(head()?.sequence).toBe(1);
  });

  it("refuses to accept once the head moved on, and lets Reject all clear it", () => {
    const { service, head } = harness();
    const suggestionId = suggestionIdOf(revise(service));
    expect(revise(service, { actor: person, text: "The person's own draft." }).kind).toBe(
      "accepted",
    );
    expect(service.suggestions(canvasId, context, undefined)).toMatchObject({
      suggestion: { stale: true },
    });
    // The agent no longer builds on a suggestion made against an older head.
    expect(service.pendingSuggestion(canvasId)).toBeUndefined();
    expect(decide(service, suggestionId, { kind: "all" }, "accepted")).toMatchObject({
      kind: "denied",
      denialCode: "stale-head",
    });
    expect(decide(service, suggestionId, { kind: "all" }, "rejected")).toMatchObject({
      kind: "accepted",
      closed: true,
    });
    expect(head()?.definition.blocks[1]).toMatchObject({ text: "The person's own draft." });
  });

  it("refuses a decision on a suggestion the agent replaced since, as a conflict", () => {
    const { service, head, suggestionFrames } = harness();
    const first = suggestionIdOf(revise(service));
    const seen = suggestionSequenceOf(service);
    const second = suggestionIdOf(revise(service, { text: "A shorter draft." }));
    for (const suggestionId of [first, second]) {
      expect(decide(service, suggestionId, { kind: "all" }, "accepted", seen)).toMatchObject({
        kind: "denied",
        denialCode: "stale-version",
      });
    }
    expect(head()?.sequence).toBe(1);
    expect(suggestionFrames()).toHaveLength(2);
    // Read again, the person decides the suggestion that waits.
    expect(decide(service, second, { kind: "all" }, "accepted")).toMatchObject({
      kind: "accepted",
      applied: { sequence: 2 },
    });
  });

  it("is refused where the workspace may not reach the Canvas, before anything is written", () => {
    const { service, deny, suggestionFrames } = harness();
    const suggestionId = suggestionIdOf(revise(service));
    deny();
    expect(service.suggestions(canvasId, context, undefined)).toEqual({
      kind: "unauthorized",
      canvasId,
    });
    expect(decide(service, suggestionId, { kind: "all" }, "accepted")).toMatchObject({
      kind: "denied",
      denialCode: "unauthorized",
    });
    expect(suggestionFrames()).toHaveLength(1);
  });
});

describe("suggestions after a restart", () => {
  it("rebuild from the journal to the same waiting suggestion and decisions", () => {
    const { service, restart } = harness();
    const suggestionId = suggestionIdOf(revise(service));
    const before = service.suggestions(canvasId, context, undefined);
    const again = restart();
    expect(again.suggestions(canvasId, context, undefined)).toEqual(before);
    // A decision made after the restart lands on the rebuilt state.
    expect(decide(again, suggestionId, { kind: "all" }, "accepted")).toMatchObject({
      kind: "accepted",
      applied: { sequence: 2 },
    });
    expect(restart().suggestions(canvasId, context, undefined)).toEqual({
      kind: "ready",
      canvasId,
      sequence: 2,
    });
  });
});

describe("suggestions the journal holds a frame of that this host cannot read", () => {
  it("keep step with the journal, so the agent's next suggestion still lands", () => {
    const { service, restart, journal, suggestionFrames } = harness();
    suggestionIdOf(revise(service));
    suggestionIdOf(revise(service, { text: "A shorter draft." }));
    const unreadable = suggestionFrames()[1];
    if (unreadable === undefined) throw new Error("expected a second frame");
    const again = restart(withUnreadableFrame(journal, String(unreadable.eventId)));
    // What the frame did cannot be known, so nothing waits to be accepted.
    expect(again.suggestions(canvasId, context, undefined)).toEqual({
      kind: "ready",
      canvasId,
      sequence: 2,
    });
    const next = suggestionIdOf(revise(again));
    expect(suggestionFrames()).toHaveLength(3);
    expect(decide(again, next, { kind: "all" }, "accepted")).toMatchObject({
      kind: "accepted",
      applied: { sequence: 2 },
    });
  });
});

describe("a decision the journal cannot finish", () => {
  it("writes neither the version nor the decision, and the suggestion still waits", () => {
    const { service, restart, journal, head, versionsAppended, suggestionFrames } = harness();
    const suggestionId = suggestionIdOf(revise(service));
    // The decision's frame fails after the version was appended in the same
    // transaction, as a full disk would make it.
    const failing: SuggestionJournal = {
      append: () => {
        throw new Error("The disk is full.");
      },
      transaction: journal.transaction.bind(journal),
      replayAggregateType: journal.replayAggregateType.bind(journal),
    };
    const broken = restart(failing);
    expect(() => decide(broken, suggestionId, { kind: "all" }, "accepted")).toThrow(
      "The disk is full.",
    );
    expect(versionsAppended()).toBe(0);
    expect(head()?.sequence).toBe(1);
    expect(suggestionFrames()).toHaveLength(1);
    const again = restart();
    expect(again.pendingSuggestion(canvasId)?.suggestionId).toBe(suggestionId);
    expect(decide(again, suggestionId, { kind: "all" }, "accepted")).toMatchObject({
      kind: "accepted",
      applied: { sequence: 2 },
    });
  });
});

describe("what leaves this computer while a suggestion waits", () => {
  it("is the head alone: a share, the mirror's and sync's bundle, and the Canvas's own frames carry none of it", () => {
    const { service, head, journal, suggestionFrames } = harness();
    const suggested = "Words only the agent's suggestion holds.";
    suggestionIdOf(revise(service, { text: suggested }));
    const current = head();
    if (current === undefined) throw new Error("expected the head");
    // Exports and shares read the head; the mirror and artifact sync carry its
    // bundle; every reader of the Canvas replays its own aggregate.
    const carried = [
      buildCanvasPublicShareDocument({
        definition: current.definition,
        publishedAt: later,
        markupAcknowledged: false,
      }),
      buildArtifactBundle(current),
      journal
        .replayAggregate({
          aggregateType: "canvas",
          aggregateId: ids.canvas as never,
          afterVersion: 0,
          limit: 100,
        })
        .map((frame) => frame.payload),
    ];
    for (const what of carried) expect(JSON.stringify(what)).not.toContain(suggested);
    // The words wait in the suggestions' own aggregate, for the person alone.
    expect(JSON.stringify(suggestionFrames().map((frame) => frame.payload))).toContain(suggested);
  });
});

describe("an erased Canvas's suggestions", () => {
  it("are no longer held once the erase forgets the Canvas", () => {
    const { service } = harness();
    suggestionIdOf(revise(service));
    expect(service.pendingSuggestion(canvasId)).toBeDefined();
    service.forgetSuggestions([ids.canvas]);
    expect(service.pendingSuggestion(canvasId)).toBeUndefined();
  });
});

describe("the person's setting", () => {
  it("turns suggestions on as a version of the person's own", () => {
    const { service, head } = harness({ suggest: false });
    expect(
      service.setAgentEdits(
        {
          kind: "canvas-agent-edits",
          canvasId: ids.canvas,
          versionId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          // Whatever actor the request names, the host records its person.
          actor: agent,
          expectedSequence: 1,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          issuedAt: later,
          agentEdits: "suggest",
        },
        context,
        undefined,
      ),
    ).toMatchObject({ kind: "accepted", sequence: 2 });
    expect(head()).toMatchObject({
      createdBy: { kind: "local-user" },
      checkpoint: { kind: "manual-edit" },
      definition: { agentEdits: "suggest" },
    });
    expect(revise(service, { expectedSequence: 2 }).kind).toBe("suggested");
  });

  it("keeps a waiting suggestion open to accept when the person changes it, either way", () => {
    const { service, head, suggestionFrames } = harness();
    const suggestionId = suggestionIdOf(revise(service));
    const set = (agentEdits: "direct" | "suggest", expectedSequence: number, versionId: string) =>
      service.setAgentEdits(
        {
          kind: "canvas-agent-edits",
          canvasId: ids.canvas,
          versionId,
          actor: person,
          expectedSequence,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          issuedAt: later,
          agentEdits,
        },
        context,
        undefined,
      );
    expect(set("direct", 1, "dddddddd-dddd-4ddd-8ddd-dddddddddddd")).toMatchObject({
      kind: "accepted",
      sequence: 2,
    });
    expect(set("suggest", 2, "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee")).toMatchObject({
      kind: "accepted",
      sequence: 3,
    });
    expect(service.suggestions(canvasId, context, undefined)).toMatchObject({
      suggestion: { stale: false, baseSequence: 3 },
    });
    expect(suggestionFrames().map((frame) => frame.eventName)).toEqual([
      "canvas.suggestion-proposed@1",
      "canvas.suggestion-rebased@1",
      "canvas.suggestion-rebased@1",
    ]);
    expect(decide(service, suggestionId, { kind: "all" }, "accepted")).toMatchObject({
      kind: "accepted",
      applied: { sequence: 4 },
    });
    expect(head()?.definition).toMatchObject({ agentEdits: "suggest" });
    expect(head()?.definition.blocks[1]).toMatchObject({ text: "A tighter draft." });
  });

  const setting = (
    service: CanvasService,
    agentEdits: "direct" | "suggest",
    expectedSequence: number,
    versionId: string,
  ) =>
    service.setAgentEdits(
      {
        kind: "canvas-agent-edits",
        canvasId: ids.canvas,
        versionId,
        actor: person,
        expectedSequence,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: later,
        agentEdits,
      },
      context,
      undefined,
    );

  it("rebuilds a moved suggestion from the journal after a restart, still open to accept", () => {
    const { service, restart, head } = harness();
    const suggestionId = suggestionIdOf(revise(service));
    expect(setting(service, "direct", 1, "dddddddd-dddd-4ddd-8ddd-dddddddddddd")).toMatchObject({
      kind: "accepted",
      sequence: 2,
    });
    const before = service.suggestions(canvasId, context, undefined);
    expect(before).toMatchObject({ suggestion: { stale: false, baseSequence: 2 } });
    const again = restart();
    expect(again.suggestions(canvasId, context, undefined)).toEqual(before);
    expect(decide(again, suggestionId, { kind: "all" }, "accepted")).toMatchObject({
      kind: "accepted",
      applied: { sequence: 3 },
    });
    expect(head()?.definition.blocks[1]).toMatchObject({ text: "A tighter draft." });
  });

  it("leaves a suggestion the person's own edit made stale where it was", () => {
    const { service, suggestionFrames } = harness();
    const suggestionId = suggestionIdOf(revise(service));
    expect(revise(service, { actor: person, text: "The person's own draft." }).kind).toBe(
      "accepted",
    );
    expect(setting(service, "direct", 2, "dddddddd-dddd-4ddd-8ddd-dddddddddddd")).toMatchObject({
      kind: "accepted",
      sequence: 3,
    });
    expect(suggestionFrames().map((frame) => frame.eventName)).toEqual([
      "canvas.suggestion-proposed@1",
    ]);
    expect(service.suggestions(canvasId, context, undefined)).toMatchObject({
      suggestion: { stale: true, baseSequence: 1 },
    });
    expect(decide(service, suggestionId, { kind: "all" }, "accepted")).toMatchObject({
      kind: "denied",
      denialCode: "stale-head",
    });
  });

  it("goes stale when the person edits after the setting moved it", () => {
    const { service, head } = harness();
    const suggestionId = suggestionIdOf(revise(service));
    expect(setting(service, "direct", 1, "dddddddd-dddd-4ddd-8ddd-dddddddddddd")).toMatchObject({
      kind: "accepted",
      sequence: 2,
    });
    expect(
      revise(service, { actor: person, expectedSequence: 2, text: "The person's own draft." }).kind,
    ).toBe("accepted");
    expect(service.suggestions(canvasId, context, undefined)).toMatchObject({
      suggestion: { stale: true, baseSequence: 2 },
    });
    expect(
      decide(service, suggestionId, { kind: "change", changeId: "block:body" }, "accepted"),
    ).toMatchObject({ kind: "denied", denialCode: "stale-head" });
    expect(decide(service, suggestionId, { kind: "all" }, "rejected")).toMatchObject({
      kind: "accepted",
      closed: true,
    });
    expect(head()?.definition.blocks[1]).toMatchObject({ text: "The person's own draft." });
  });
});

/** The Canvas tool as the Canvas's own thread runs it. */
function canvasTool(service: CanvasService) {
  const tools = createCanvasAgentTools({
    windowId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
    thread: {
      id: ids.thread,
      projectId: ids.project,
      providerInstanceId: ids.provider,
      modelId: "octant-test-model",
    } as never,
    port: {
      activeContext: () => ({ mode: "chat", projectId: ids.project }),
      project: async () => ({ id: ids.project, type: "chat", lifecycle: "active" }),
      canvas: service,
      pendingSuggestion: (id) => service.pendingSuggestion(id),
      markReader: () => ({ status: "nothing-to-mark" }),
      uuid: () => crypto.randomUUID(),
      hostId: "local" as never,
    },
  });
  return (input: Record<string, unknown>) =>
    tools.execute({ name: CANVAS_TOOL_NAME, inputJson: JSON.stringify(input) });
}

describe("the Canvas tool on a Canvas set to have its agent suggest", () => {
  it("says the revision waits for the person, and reads and edits the Canvas as the agent left it", async () => {
    const { service, head } = harness();
    const run = canvasTool(service);

    const revised = await run({
      operation: "revise",
      canvasId: ids.canvas,
      expectedSequence: 1,
      blocks: [heading, body("A tighter draft.")],
    });
    expect(revised.isError).toBeUndefined();
    expect(revised.result).toMatchObject({
      sequence: 1,
      suggested: { changes: 1 },
      note: expect.stringContaining("Nothing changed yet"),
    });
    expect(head()?.sequence).toBe(1);

    const read = await run({ operation: "read", canvasId: ids.canvas });
    expect(read.result).toMatchObject({
      sequence: 1,
      suggestsChanges: true,
      pendingSuggestion: { changes: 1 },
      blocks: [{ blockId: "intro" }, { blockId: "body", text: "A tighter draft." }],
    });

    // An edit lands on the agent's own suggestion, so both steps are kept.
    const edited = await run({
      operation: "revise",
      canvasId: ids.canvas,
      expectedSequence: 1,
      blockEdits: [
        {
          op: "insert-after",
          afterBlockId: "body",
          block: {
            blockId: "next",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "rich-text",
            text: "Next steps.",
          },
        },
      ],
    });
    expect(edited.result).toMatchObject({ suggested: { changes: 2, replacedEarlier: true } });
    const waiting = service.suggestions(canvasId, context, undefined);
    expect(
      waiting.kind === "ready" ? waiting.suggestion?.changes.map((change) => change.changeId) : [],
    ).toEqual(["block:body", "block:next"]);
    expect(head()?.definition.blocks).toHaveLength(2);
  });

  it("says nothing waits when a revision changes nothing, and that an earlier suggestion is withdrawn", async () => {
    const { service } = harness();
    const run = canvasTool(service);
    const revise = (text: string) =>
      run({
        operation: "revise",
        canvasId: ids.canvas,
        expectedSequence: 1,
        blocks: [heading, body(text)],
      });
    expect((await revise("A tighter draft.")).result).toMatchObject({ suggested: { changes: 1 } });
    // Back to the Canvas as it stands: the waiting suggestion is taken back.
    const back = await revise("First draft.");
    expect(back.isError).toBeUndefined();
    expect(back.result).toMatchObject({
      suggested: { changes: 0, replacedEarlier: true },
      note: expect.stringContaining("your earlier suggestion is withdrawn"),
    });
    expect(String((back.result as { note: string }).note)).not.toContain("waits for them");
    expect(service.suggestions(canvasId, context, undefined)).not.toHaveProperty("suggestion");
    // With nothing waiting, a revision that changes nothing makes no suggestion.
    expect((await revise("First draft.")).result).toMatchObject({
      suggested: { changes: 0 },
      note: expect.stringContaining("no suggestion was made"),
    });
  });
});
