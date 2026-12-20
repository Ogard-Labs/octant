import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Schema } from "effect";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasId,
  decodeCanvasVersion,
  type UtcTimestamp,
} from "@octant/contracts";
import { EventActor } from "@octant/contracts/events";
import { decodeReplicaChoiceAnswerChange } from "@octant/contracts/replica-entry";
import { canvasChoiceQuestionFingerprint } from "@octant/domain";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import {
  CanvasChoiceAnswerService,
  registerCanvasChoiceAnswerEvents,
} from "./canvasChoiceAnswerService";
import { CanvasProjection } from "./canvasProjection";

const directories: Array<string> = [];
const now = "2026-11-12T10:00:00.000Z" as UtcTimestamp;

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
  actor: "99999999-9999-4999-8999-999999999999",
} as const;
const canvasId = decodeCanvasId(ids.canvas);
const actor = { kind: "local-user", actorId: ids.actor } as const;
const agent = { kind: "agent", actorId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } as const;
const eventActor = Schema.decodeUnknownSync(EventActor)(actor);
const context = { mode: "chat", projectId: ids.project } as const;
const project = { id: ids.project, type: "chat", lifecycle: "active" } as const;

const questions = Array.from({ length: 24 }, (_, n) => ({
  id: `q${String(n)}`,
  prompt: `Decision ${String(n)}`,
  selection: "single" as const,
  options: [
    { id: "yes", label: "Yes", recommended: true },
    { id: "no", label: "No" },
  ],
}));
const questionFingerprint = (id: string) => {
  const question = questions.find((candidate) => candidate.id === id);
  if (question === undefined) throw new Error("fixture");
  return canvasChoiceQuestionFingerprint(question, {});
};
const set = (id: string, option = "yes") => ({
  kind: "set",
  blockId: "decisions",
  questionId: id,
  questionFingerprint: questionFingerprint(id),
  selectedOptionIds: [option],
});
const revise = (expectedSequence: number, changes: ReadonlyArray<unknown>) => ({
  kind: "canvas-choice-answers-revise",
  canvasId: ids.canvas,
  expectedSequence,
  changes,
});

function fixture(authorize: () => boolean = () => true) {
  const projection = new CanvasProjection();
  projection.applyCreated({
    canvasId,
    version: decodeCanvasVersion({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      canvasId: ids.canvas,
      versionId: ids.version,
      sequence: 1,
      definition: {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        title: "Decisions",
        provenance: {
          mode: "chat",
          hostId: "local",
          projectId: ids.project,
          threadId: ids.thread,
          actor: agent,
          providerInstanceId: ids.provider,
          modelId: "octant-test-model",
          createdAt: now,
        },
        sourceManifest: [],
        blocks: [
          {
            blockId: "decisions",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "choice",
            prompt: "Twenty-four decisions",
            questions,
          },
        ],
      },
      createdBy: agent,
      createdAt: now,
    }),
  });
  const directory = mkdtempSync(join(tmpdir(), "octant-canvas-answers-"));
  directories.push(directory);
  const connection: SqliteConnection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const journal = new Journal({
    connection,
    registry: registerCanvasChoiceAnswerEvents(new EventRegistry()),
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock: () => now,
  });
  let counter = 0;
  const uuid = () => `bbbbbbbb-bbbb-4bbb-8bbb-${(++counter).toString(16).padStart(12, "0")}`;
  const service = () =>
    new CanvasChoiceAnswerService(
      { journal, projection, uuid, actor: eventActor, now: () => now },
      { authorize },
    );
  return { service };
}

describe("CanvasChoiceAnswerService", () => {
  it("saves a long form's answers as the host's own and rebuilds them after a restart", () => {
    const { service } = fixture();
    const first = service();
    expect(first.revise(revise(0, [set("q0")]), context, project)).toEqual({
      kind: "accepted",
      canvasId,
      sequence: 1,
    });
    // Accepting recommendations is one batch over the rest.
    expect(
      first.revise(
        revise(
          1,
          questions.slice(1).map((question) => set(question.id)),
        ),
        context,
        project,
      ),
    ).toMatchObject({ kind: "accepted", sequence: 24 });

    const outcome = service().answers(canvasId, context, project);
    expect(outcome).toMatchObject({ kind: "ready", sequence: 24 });
    if (outcome.kind !== "ready") return;
    expect(outcome.answers).toHaveLength(24);
    expect(outcome.answers.every((answer) => answer.author.kind === "local-user")).toBe(true);
  });

  it("refuses a change against an old sequence and one for a question that changed", () => {
    const { service } = fixture();
    const current = service();
    current.revise(revise(0, [set("q0")]), context, project);
    expect(current.revise(revise(0, [set("q1")]), context, project)).toMatchObject({
      kind: "denied",
      denialCode: "stale-version",
    });
    expect(
      current.revise(revise(1, [{ ...set("q1"), questionFingerprint: "old" }]), context, project),
    ).toMatchObject({ kind: "denied", denialCode: "question-changed" });
    expect(current.answers(canvasId, context, project)).toMatchObject({ sequence: 1 });
  });

  it("names the host's person as the author whatever the request says, and keeps a refused batch out", () => {
    const { service } = fixture();
    const current = service();
    const forged = { ...set("q0"), author: agent };
    expect(current.revise(revise(0, [forged]), context, project)).toMatchObject({
      kind: "denied",
      denialCode: "malformed-request",
    });
    expect(
      current.revise(revise(0, [set("q0"), set("q1", "maybe")]), context, project),
    ).toMatchObject({ kind: "denied", denialCode: "invalid-answer" });
    expect(current.answers(canvasId, context, project)).toMatchObject({
      sequence: 0,
      answers: [],
    });
  });

  it("returns no answers, and takes none, for a workspace that may not use the Canvas", () => {
    const { service } = fixture(() => false);
    const current = service();
    expect(current.answers(canvasId, context, project)).toEqual({
      kind: "unauthorized",
      canvasId,
    });
    expect(current.revise(revise(0, [set("q0")]), context, project)).toMatchObject({
      kind: "denied",
      denialCode: "unauthorized",
    });
  });
});

describe("what a person's answer pins", () => {
  const formId = decodeCanvasId(ids.canvas);
  const calmId = "c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0";
  const strangerId = "d0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0";
  const look = {
    id: "look",
    prompt: "Which look?",
    selection: "single" as const,
    options: [
      { id: "calm", label: "Calm" },
      { id: "stranger", label: "Stranger" },
    ],
  };
  const version = (
    canvas: string,
    versionId: string,
    sequence: number,
    thread: string,
    blocks: ReadonlyArray<unknown>,
  ) =>
    decodeCanvasVersion({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      canvasId: canvas,
      versionId,
      sequence,
      definition: {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        title: "Specimen",
        provenance: {
          mode: "chat",
          hostId: "local",
          projectId: ids.project,
          threadId: thread,
          actor: agent,
          providerInstanceId: ids.provider,
          modelId: "octant-test-model",
          createdAt: now,
        },
        sourceManifest: [],
        blocks,
      },
      createdBy: agent,
      createdAt: now,
    });
  const heading = [
    {
      blockId: "title",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "heading",
      level: 1,
      text: "A specimen",
    },
  ];
  const choice = {
    blockId: "pick-look",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "choice",
    prompt: "Which look?",
    questions: [look],
    candidates: [
      {
        questionId: "look",
        optionId: "calm",
        canvasId: decodeCanvasId(calmId),
        keep: "look" as const,
      },
      {
        questionId: "look",
        optionId: "stranger",
        canvasId: decodeCanvasId(strangerId),
        keep: "look" as const,
      },
    ],
  };
  const choose = (optionId: string, expectedSequence: number) =>
    revise(expectedSequence, [
      {
        kind: "set",
        blockId: "pick-look",
        questionId: "look",
        questionFingerprint: canvasChoiceQuestionFingerprint(look, choice),
        selectedOptionIds: [optionId],
      },
    ]);

  function pinFixture() {
    const projection = new CanvasProjection();
    projection.applyCreated({
      canvasId: formId,
      version: version(ids.canvas, ids.version, 1, ids.thread, [choice]),
    });
    projection.applyCreated({
      canvasId: decodeCanvasId(calmId),
      version: version(calmId, "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1", 1, ids.thread, heading),
    });
    projection.applyCreated({
      canvasId: decodeCanvasId(strangerId),
      version: version(
        strangerId,
        "d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1",
        1,
        "e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0",
        heading,
      ),
    });
    const directory = mkdtempSync(join(tmpdir(), "octant-canvas-answer-pins-"));
    directories.push(directory);
    const connection: SqliteConnection = openSqlite(join(directory, "events.sqlite3"));
    applyMigrations(connection, MIGRATIONS, () => now);
    const journal = new Journal({
      connection,
      registry: registerCanvasChoiceAnswerEvents(new EventRegistry()),
      projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
      clock: () => now,
    });
    let counter = 0;
    const uuid = () => `bbbbbbbb-bbbb-4bbb-8bbb-${(++counter).toString(16).padStart(12, "0")}`;
    const service = () =>
      new CanvasChoiceAnswerService(
        { journal, projection, uuid, actor: eventActor, now: () => now },
        { authorize: () => true },
      );
    return { projection, service };
  }
  const calm = {
    blockId: "pick-look",
    questionId: "look",
    optionId: "calm",
    keep: "look",
  } as const;

  it("pins the Canvas a chosen option names at its version then, and keeps that pin through a rework, the same answer again, and a restart", () => {
    const { projection, service } = pinFixture();
    const current = service();
    expect(current.revise(choose("calm", 0), context, project)).toMatchObject({
      kind: "accepted",
    });
    const pinned = {
      optionId: "calm",
      label: "Calm",
      canvasId: calmId,
      versionId: "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1",
      keep: "look",
    };
    expect(current.pinnedKeep(formId, calm)).toEqual(pinned);
    // The agent reworks the specimen after the answer: the pin stays.
    projection.applyVersion(
      decodeCanvasId(calmId),
      version(calmId, "c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2", 2, ids.thread, heading),
    );
    expect(current.pinnedKeep(formId, calm)).toEqual(pinned);
    // The journal is what holds it.
    expect(service().pinnedKeep(formId, calm)).toEqual(pinned);
    // The same answer again, as a retried send records it, moves nothing.
    expect(current.revise(choose("calm", 1), context, project)).toMatchObject({
      kind: "accepted",
      sequence: 2,
    });
    expect(current.pinnedKeep(formId, calm)).toEqual(pinned);
    expect(service().pinnedKeep(formId, calm)).toEqual(pinned);
    // Another option, then Calm again: chosen anew, so pinned anew at the
    // version the specimen stands at now.
    expect(current.revise(choose("stranger", 2), context, project)).toMatchObject({
      kind: "accepted",
    });
    expect(current.revise(choose("calm", 3), context, project)).toMatchObject({
      kind: "accepted",
    });
    expect(current.pinnedKeep(formId, calm)?.versionId).toBe(
      "c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2",
    );
  });

  it("pins only a Canvas of the form's own thread, and offers nothing for an option not chosen now", () => {
    const { service } = pinFixture();
    const current = service();
    expect(current.revise(choose("stranger", 0), context, project)).toMatchObject({
      kind: "accepted",
    });
    expect(current.pinnedKeep(formId, { ...calm, optionId: "stranger" })).toBeUndefined();
    expect(current.pinnedKeep(formId, calm)).toBeUndefined();
    expect(current.pinnedKeep(formId, { ...calm, keep: "template" })).toBeUndefined();
  });

  it("takes in an answer from another computer without a pin, whatever it carried", () => {
    const { service } = pinFixture();
    const current = service();
    expect(
      current.adoptReplicaChange({
        canvasId: formId,
        change: decodeReplicaChoiceAnswerChange({
          kind: "set",
          answer: {
            blockId: "pick-look",
            questionId: "look",
            questionFingerprint: canvasChoiceQuestionFingerprint(look, choice),
            selectedOptionIds: ["calm"],
            keeps: [
              {
                optionId: "calm",
                label: "Calm",
                canvasId: calmId,
                versionId: "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1",
                keep: "look",
              },
            ],
            author: actor,
            answeredAt: now,
          },
        }),
      }),
    ).toBe("applied");
    expect(current.pinnedKeep(formId, calm)).toBeUndefined();
    expect(current.answersForAgent(formId)[0]).not.toHaveProperty("keeps");
  });

  it("keeps the pin made here when another computer sends the same choice", () => {
    const { service } = pinFixture();
    const current = service();
    expect(current.revise(choose("calm", 0), context, project)).toMatchObject({
      kind: "accepted",
    });
    const pinned = current.pinnedKeep(formId, calm);
    expect(pinned?.versionId).toBe("c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1");
    const synced = (selectedOptionIds: ReadonlyArray<string>, note: string) =>
      decodeReplicaChoiceAnswerChange({
        kind: "set",
        answer: {
          blockId: "pick-look",
          questionId: "look",
          questionFingerprint: canvasChoiceQuestionFingerprint(look, choice),
          selectedOptionIds,
          note,
          author: actor,
          answeredAt: now,
        },
      });
    // Only the note was edited elsewhere: the choice is unchanged, so the pin
    // stays, here and after replay.
    expect(
      current.adoptReplicaChange({ canvasId: formId, change: synced(["calm"], "Edited there") }),
    ).toBe("applied");
    expect(current.answersForAgent(formId)[0]?.note).toBe("Edited there");
    expect(current.pinnedKeep(formId, calm)).toEqual(pinned);
    expect(service().pinnedKeep(formId, calm)).toEqual(pinned);
    // Another option chosen elsewhere drops it.
    expect(
      current.adoptReplicaChange({ canvasId: formId, change: synced(["stranger"], "Changed") }),
    ).toBe("applied");
    expect(current.pinnedKeep(formId, calm)).toBeUndefined();
    expect(service().pinnedKeep(formId, calm)).toBeUndefined();
  });
});
