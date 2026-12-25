import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Schema } from "effect";
import {
  CANVAS_SCHEMA_VERSION,
  CANVAS_VISUAL_TEXT_MAX_CHARS,
  CanvasActionReceiptRecorded,
  CanvasCreated,
  CanvasRefreshReceiptRecorded,
  CanvasVersionAppended,
  decodeCanvasId,
  decodeCanvasActor,
  decodeCanvasVersion,
  decodeCanvasWorkspaceScope,
  type CanvasVersion,
  type CanvasWorkspaceScope,
} from "@octant/contracts";
import { EventActor } from "@octant/contracts/events";
import { importCanvasHtmlPage } from "@octant/domain";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { catchUpProjection, ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import {
  CANVAS_ACTION_RECEIPT_RECORDED,
  CANVAS_CREATED,
  CANVAS_REFRESH_RECEIPT_RECORDED,
  CANVAS_VERSION_APPENDED,
  CanvasEventStore,
  CanvasEventStoreError,
} from "./canvasEventStore";
import { CanvasProjection } from "./canvasProjection";
import { CANVAS_TOOL_NAME, createCanvasAgentTools } from "./canvasAgentTools";
import { CanvasService } from "./canvasService";
import {
  canvasOutsideContentWriters,
  registerCanvasOutsideContentEvents,
} from "./canvasOutsideContentMark";
import { canvasLookDesignSystem } from "@octant/domain";
import { createCanvasRefreshSourceResolver } from "./canvasRefreshSourceResolver";

const directories: Array<string> = [];
const now = "2026-08-01T21:00:00.000Z";
const later = "2026-08-01T21:01:00.000Z";

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-canvas-service-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

const ids = {
  canvas: "11111111-1111-4111-8111-111111111111",
  version: "22222222-2222-4222-8222-222222222222",
  version2: "33333333-3333-4333-8333-333333333333",
  request: "44444444-4444-4444-8444-444444444444",
  source: "55555555-5555-4555-8555-555555555555",
  project: "66666666-6666-4666-8666-666666666666",
  thread: "77777777-7777-4777-8777-777777777777",
  provider: "88888888-8888-4888-8888-888888888888",
  actor: "99999999-9999-4999-8999-999999999999",
} as const;

const canvasId = decodeCanvasId(ids.canvas);
const actor = Schema.decodeUnknownSync(EventActor)({ kind: "local-user", actorId: ids.actor });

const provenance = {
  mode: "chat",
  hostId: "local",
  projectId: ids.project,
  threadId: ids.thread,
  actor: { kind: "local-user", actorId: ids.actor },
  providerInstanceId: ids.provider,
  modelId: "octant-test-model",
  createdAt: now,
} as const;

const definition = {
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Canvas service fixture",
  provenance,
  sourceManifest: [],
  blocks: [
    {
      blockId: "block-1",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "heading",
      level: 1,
      text: "A bounded Canvas",
    },
  ],
} as const;

function version(overrides: Record<string, unknown> = {}): CanvasVersion {
  return decodeCanvasVersion({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId: ids.canvas,
    versionId: ids.version,
    sequence: 1,
    definition,
    createdBy: provenance.actor,
    createdAt: now,
    ...overrides,
  });
}

function reviseRequest(expectedSequence = 1) {
  return {
    schemaVersion: 1,
    kind: "canvas-revise",
    requestId: ids.request,
    canvasId: ids.canvas,
    expectedSequence,
    prompt: "Add a summary section",
    hostId: "local",
    mode: "chat",
    workspace: { kind: "chat-virtual", projectId: null },
    originThreadId: ids.thread,
    actor: provenance.actor,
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
  } as const;
}

function createRequest() {
  return {
    schemaVersion: 1,
    kind: "canvas-create",
    requestId: ids.request,
    intent: "prompt",
    hostId: "local",
    mode: "chat",
    workspace: { kind: "chat-virtual", projectId: ids.project },
    originThreadId: ids.thread,
    title: "Created from thread",
    prompt: "Summarize this thread.",
    sourceManifest: [],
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
  } as const;
}

function refreshRequest() {
  return {
    schemaVersion: 1,
    kind: "canvas-refresh",
    requestId: "44444444-4444-4444-8444-444444444444",
    canvasId: ids.canvas,
    recipe: {
      schemaVersion: 1,
      kind: "canvas-refresh-recipe",
      recipeId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      canvasId: ids.canvas,
      hostId: "local",
      mode: "chat",
      workspace: { kind: "chat-virtual", projectId: null },
      originThreadId: ids.thread,
      providerInstanceId: ids.provider,
      modelId: "octant-test-model",
      parameters: [],
      sourceManifest: [],
    },
    expectedSequence: 1,
    hostId: "local",
    mode: "chat",
    workspace: { kind: "chat-virtual", projectId: null },
    originThreadId: ids.thread,
    actor: provenance.actor,
    providerInstanceId: ids.provider,
    modelId: "octant-test-model",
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
  } as const;
}

function createService(
  connection = openConnection(),
  refreshSource?: import("./canvasService").CanvasServiceDependencies["refreshSource"],
  initialVersion = version(),
  resolveWorkspace?: import("./canvasService").CanvasServiceDependencies["resolveWorkspace"],
  skillAuthorized?: import("./canvasService").CanvasServiceDependencies["skillAuthorized"],
  parameterAuthorized?: import("./canvasService").CanvasServiceDependencies["parameterAuthorized"],
  resolveSkillContribution?: import("./canvasService").CanvasServiceDependencies["resolveSkillContribution"],
  threadMayOwnCanvas?: import("./canvasService").CanvasServiceDependencies["threadMayOwnCanvas"],
  libraryTemplate?: import("./canvasService").CanvasServiceDependencies["libraryTemplate"],
) {
  const projection = new CanvasProjection();
  const registry = registerCanvasOutsideContentEvents(
    new EventRegistry()
      .register(CANVAS_CREATED, 1, CanvasCreated)
      .register(CANVAS_VERSION_APPENDED, 1, CanvasVersionAppended)
      .register(CANVAS_REFRESH_RECEIPT_RECORDED, 1, CanvasRefreshReceiptRecorded),
  );
  const projections = new ProjectionRegistry()
    .register(new AggregateHeadsProjection())
    .register(projection);
  const journal = new Journal({
    connection,
    registry,
    projections,
    clock: () => now,
  });
  let counter = 0;
  const uuid = () => {
    counter += 1;
    const suffix = counter.toString(16).padStart(12, "0");
    return `bbbbbbbb-bbbb-4bbb-8bbb-${suffix}`;
  };
  const eventStore = new CanvasEventStore({ journal, uuid, actor });
  const service = new CanvasService(
    {
      projection,
      eventStore,
      uuid,
      clock: () => later as never,
    },
    {
      authorize: () => true,
      ...(refreshSource === undefined ? {} : { refreshSource }),
      ...(resolveWorkspace === undefined ? {} : { resolveWorkspace }),
      ...(skillAuthorized === undefined ? {} : { skillAuthorized }),
      ...(parameterAuthorized === undefined ? {} : { parameterAuthorized }),
      ...(resolveSkillContribution === undefined ? {} : { resolveSkillContribution }),
      ...(threadMayOwnCanvas === undefined ? {} : { threadMayOwnCanvas }),
      ...(libraryTemplate === undefined ? {} : { libraryTemplate }),
    },
  );
  eventStore.appendCreate({ canvasId, version: initialVersion, occurredAt: now as never });
  projection.applyCreated({ canvasId, version: initialVersion });
  return { service, projection, journal, connection, eventStore };
}

const diagramDefinition = {
  ...definition,
  blocks: [
    ...definition.blocks,
    {
      blockId: "board-1",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "diagram",
      nodes: [
        { nodeId: "api", label: "API" },
        { nodeId: "db", label: "Database" },
      ],
      edges: [{ edgeId: "api-db", source: "api", target: "db" }],
    },
  ],
} as const;

function layoutReviseCommand(overrides: Record<string, unknown> = {}) {
  return {
    kind: "canvas-diagram-layout-revise",
    canvasId: ids.canvas,
    versionId: ids.version2,
    blockId: "board-1",
    positions: [{ nodeId: "db", x: 320, y: 40 }],
    actor: provenance.actor,
    expectedSequence: 1,
    schemaVersion: CANVAS_SCHEMA_VERSION,
    issuedAt: later,
    ...overrides,
  };
}

const boardContext = { mode: "chat", projectId: ids.project } as const;
const boardProject = { id: ids.project, type: "chat", lifecycle: "active" } as const;

const planDefinition = {
  ...definition,
  blocks: [
    ...definition.blocks,
    {
      blockId: "plan-1",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "plan",
      title: "Launch plan",
      phases: [{ phaseId: "build", title: "Build" }],
      tasks: [
        { taskId: "api", phaseId: "build", title: "Ship the API", status: "doing" },
        { taskId: "docs", phaseId: "build", title: "Write the docs", status: "todo" },
      ],
    },
  ],
} as const;

describe("CanvasService plan tasks", () => {
  it("records a person's check-off as a new version the agent reads back, authored by the person", () => {
    const { service } = createService(
      undefined,
      undefined,
      version({ definition: planDefinition }),
    );
    const result = service.revisePlanTask(
      {
        kind: "canvas-plan-task-revise",
        canvasId: ids.canvas,
        versionId: ids.version2,
        blockId: "plan-1",
        taskId: "api",
        status: "done",
        actor: { kind: "agent", actorId: provenance.actor.actorId },
        expectedSequence: 1,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: later,
      },
      boardContext,
      boardProject,
    );
    expect(result).toMatchObject({ kind: "accepted", sequence: 2, versionId: ids.version2 });

    // The agent's next read sees the checked task.
    const read = service.get(canvasId, boardContext, boardProject);
    expect(read.kind).toBe("ready");
    if (read.kind !== "ready") return;
    expect(read.version.createdBy.kind).toBe("local-user");
    const plan = read.version.definition.blocks.find((block) => block.kind === "plan");
    if (plan?.kind !== "plan") throw new Error("expected a plan");
    expect(plan.tasks.find((task) => task.taskId === "api")?.status).toBe("done");
  });
});

describe("CanvasService board layout", () => {
  it("records a node drag as the host's person even when the request names the Canvas's agent", () => {
    const { service, projection } = createService(
      undefined,
      undefined,
      version({ definition: diagramDefinition }),
    );
    const agent = { kind: "agent", actorId: provenance.actor.actorId } as const;
    expect(
      service.reviseDiagramLayout(
        layoutReviseCommand({ actor: agent }),
        boardContext,
        boardProject,
      ),
    ).toMatchObject({ kind: "accepted" });
    expect(projection.getById(canvasId)?.currentVersion.createdBy.kind).toBe("local-user");
  });

  it("journals a user's node drag as a new immutable version that survives reload", () => {
    const { service, projection, journal, connection } = createService(
      undefined,
      undefined,
      version({ definition: diagramDefinition }),
    );
    const result = service.reviseDiagramLayout(layoutReviseCommand(), boardContext, boardProject);
    expect(result).toMatchObject({ kind: "accepted", sequence: 2, versionId: ids.version2 });

    const head = projection.getById(canvasId)?.currentVersion;
    expect(head?.sequence).toBe(2);
    expect(head?.createdBy).toEqual({
      kind: "local-user",
      actorId: "00000000-0000-4000-8000-000000000002",
    });
    const board = head?.definition.blocks.find((block) => block.blockId === "board-1");
    expect(board?.kind === "diagram" ? board.layout : undefined).toBe("manual");
    expect(
      board?.kind === "diagram" ? board.nodes.find((node) => node.nodeId === "db") : undefined,
    ).toMatchObject({ x: 320, y: 40, positioned: true });

    const prior = service.get(canvasId, boardContext, boardProject, ids.version as never);
    expect(prior.kind === "ready" ? prior.version.sequence : undefined).toBe(1);

    const replayed = new CanvasProjection();
    for (const event of journal.replay({ afterSequence: 0, limit: 100 } as never)) {
      replayed.apply(connection, event);
    }
    expect(replayed.getById(canvasId)?.currentVersion.sequence).toBe(2);
  });

  it("refuses a drag that targets a version the host has already moved past", () => {
    const { service, projection } = createService(
      undefined,
      undefined,
      version({ definition: diagramDefinition }),
    );
    expect(
      service.reviseDiagramLayout(layoutReviseCommand(), boardContext, boardProject).kind,
    ).toBe("accepted");
    const stale = service.reviseDiagramLayout(
      layoutReviseCommand({ versionId: "44444444-4444-4444-8444-444444444444" }),
      boardContext,
      boardProject,
    );
    expect(stale).toMatchObject({ kind: "denied", denialCode: "stale-version" });
    expect(projection.getById(canvasId)?.currentVersion.sequence).toBe(2);
  });

  it("answers a retried drag with the version it already journaled", () => {
    const { service, projection } = createService(
      undefined,
      undefined,
      version({ definition: diagramDefinition }),
    );
    const first = service.reviseDiagramLayout(layoutReviseCommand(), boardContext, boardProject);
    const again = service.reviseDiagramLayout(layoutReviseCommand(), boardContext, boardProject);
    expect(again).toEqual(first);
    expect(projection.getById(canvasId)?.versions).toHaveLength(2);
  });

  it("refuses a drag of a node the diagram does not have, and a drag by an unauthorized workspace", () => {
    const { service } = createService(
      undefined,
      undefined,
      version({ definition: diagramDefinition }),
    );
    expect(
      service.reviseDiagramLayout(
        layoutReviseCommand({ positions: [{ nodeId: "ghost", x: 1, y: 1 }] }),
        boardContext,
        boardProject,
      ),
    ).toMatchObject({ kind: "denied", denialCode: "unknown-node" });
    expect(
      service.reviseDiagramLayout(
        layoutReviseCommand({ blockId: "block-1" }),
        boardContext,
        boardProject,
      ),
    ).toMatchObject({ kind: "denied", denialCode: "not-a-diagram" });
  });
});

describe("CanvasService", () => {
  it("journals a new immutable version on revise and exposes opaque history", () => {
    const { service } = createService();
    const result = service.revise(
      reviseRequest(),
      { mode: "chat", projectId: ids.project },
      {
        id: ids.project,
        type: "chat",
        lifecycle: "active",
      },
    );
    expect(result.kind).toBe("accepted");
    if (result.kind !== "accepted") return;
    expect(result.receipt.sequence).toBe(2);
    const history = service.history(
      canvasId,
      { mode: "chat", projectId: ids.project },
      {
        id: ids.project,
        type: "chat",
        lifecycle: "active",
      },
    );
    expect(history.kind).toBe("ready");
    if (history.kind !== "ready") return;
    expect(history.history.entries).toHaveLength(2);
    expect(history.history.entries[1]?.promptSummary).toBe("Add a summary section");
  });

  it("returns prior versions through get with an explicit version id", () => {
    const { service } = createService();
    const accepted = service.revise(
      reviseRequest(),
      { mode: "chat", projectId: ids.project },
      {
        id: ids.project,
        type: "chat",
        lifecycle: "active",
      },
    );
    if (accepted.kind !== "accepted") return;
    const prior = service.get(
      canvasId,
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
      ids.version as never,
    );
    expect(prior.kind).toBe("ready");
    if (prior.kind !== "ready") return;
    expect(prior.version.sequence).toBe(1);
  });

  it("denies stale revise requests without mutating the projection head", () => {
    const { service, projection } = createService();
    const denied = service.revise(
      reviseRequest(2),
      { mode: "chat", projectId: ids.project },
      {
        id: ids.project,
        type: "chat",
        lifecycle: "active",
      },
    );
    expect(denied).toMatchObject({ kind: "denied", denialCode: "stale-version" });
    expect(projection.getById(canvasId)?.currentVersion.sequence).toBe(1);
  });

  it("does not persist secret-shaped fields in journaled canvas payloads", () => {
    const { service, journal } = createService();
    service.revise(
      reviseRequest(),
      { mode: "chat", projectId: ids.project },
      {
        id: ids.project,
        type: "chat",
        lifecycle: "active",
      },
    );
    const batch = journal.replay({ afterSequence: 0 as never, limit: 100 });
    for (const envelope of batch) {
      const serialized = JSON.stringify(envelope.payload);
      expect(serialized).not.toMatch(/"credential"|"password"|"secret"/i);
    }
    const appended = batch.find((event) => event.eventName === CANVAS_VERSION_APPENDED);
    expect(appended).toBeDefined();
    expect(JSON.stringify(appended?.payload ?? {})).toContain("Add a summary section");
  });

  it("journals bounded Find text only with the original visual, outside the card and editable version", () => {
    const { service, journal } = createService();
    const imported = importCanvasHtmlPage("<p>Sales</p>", {
      blockId: "inline-visual",
      title: "Forecast",
      theme: "workspace",
    });
    if (imported.status !== "imported") throw new Error("Expected an imported page.");
    const result = service.createInlineVisual(
      {
        mode: "chat",
        projectId: ids.project,
        workspace: decodeCanvasWorkspaceScope(createRequest().workspace),
        originThreadId: ids.thread,
      },
      { id: ids.project, type: "chat", lifecycle: "active" },
      {
        title: "Forecast",
        block: imported.block,
        visualTurnId: ids.source,
        renderedText: "   Weekly\0  increase\n " + "x".repeat(CANVAS_VISUAL_TEXT_MAX_CHARS),
      },
    );
    expect(result.kind).toBe("accepted");
    if (result.kind !== "accepted") return;
    expect(result.card).toMatchObject({
      presentation: "inline",
      title: "Forecast",
      authority: {
        filesystem: false,
        shell: false,
        git: false,
        network: false,
        tools: false,
        subagents: false,
      },
    });
    expect(result.card).not.toHaveProperty("renderedText");
    expect(result.card.visualTurnId).toBe(ids.source);
    expect(
      service
        .threadReferenceCards({ mode: "chat", threadId: ids.thread, projectId: ids.project })
        .find((card) => card.canvasId === result.card.canvasId)?.visualTurnId,
    ).toBe(ids.source);
    const event = journal
      .replay({ afterSequence: 0 as never, limit: 100 })
      .find(
        (entry) =>
          entry.eventName === CANVAS_CREATED &&
          String(entry.aggregateId) === String(result.card.canvasId),
      );
    const payload = Schema.decodeUnknownSync(CanvasCreated)(event?.payload);
    expect(payload.visualTurnId).toBe(ids.source);
    expect(payload.version).not.toHaveProperty("visualTurnId");
    expect(payload.renderedText).toHaveLength(CANVAS_VISUAL_TEXT_MAX_CHARS);
    expect(payload.renderedText).toMatch(/^Weekly increase x/);
    expect(JSON.stringify(payload.version)).not.toContain("Weekly increase");
  });

  it("creates a first version and returns a durable thread card", () => {
    const { service, projection } = createService();
    const result = service.create(
      createRequest(),
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(result.kind).toBe("accepted");
    if (result.kind !== "accepted") return;
    expect(result.receipt.intent).toBe("prompt");
    expect(result.card.actionCount).toBe(0);
    expect(
      projection
        .byThread({ mode: "chat", projectId: ids.project as never, threadId: ids.thread })
        .some((entry) => String(entry.canvasId) === String(result.card.canvasId)),
    ).toBe(true);
  });

  it("opens a Canvas owned by a Chat thread outside every Project, lists it with the thread wherever it goes, revises it, and replays it", () => {
    const threadOwnedService = () =>
      createService(
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        (threadId) => threadId === ids.thread,
      );
    const { service, projection, journal } = threadOwnedService();
    const context = { mode: "chat", projectId: null, originThreadId: ids.thread } as const;
    const result = service.create(
      { ...createRequest(), workspace: { kind: "chat-virtual", projectId: null } },
      context,
      undefined,
    );
    expect(result.kind).toBe("accepted");
    if (result.kind !== "accepted") return;
    const created = String(result.receipt.canvasId);
    expect(result.card.scope.workspace).toEqual({ kind: "chat-virtual", projectId: null });
    expect(projection.getById(result.receipt.canvasId)?.currentVersion.definition).toMatchObject({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      provenance: { mode: "chat", projectId: null, threadId: ids.thread },
    });

    // The thread lists it with no Project, and keeps listing it after a move
    // into a Chat Project; the Project's own inventory never gains it.
    const cardIds = (projectId: string | null) =>
      service
        .threadReferenceCards({ mode: "chat", threadId: ids.thread, projectId })
        .map((card) => String(card.canvasId));
    expect(cardIds(null)).toEqual([created]);
    expect(cardIds(ids.project)).toContain(created);
    expect(
      projection.byProject(ids.project as never).map((entry) => String(entry.canvasId)),
    ).not.toContain(created);

    const revised = service.revise(
      {
        ...reviseRequest(),
        requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        canvasId: created,
      },
      context,
      undefined,
      [
        {
          blockId: "memo",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "rich-text",
          text: "The memo.",
        } as never,
      ],
    );
    expect(revised).toMatchObject({ kind: "accepted", receipt: { sequence: 2 } });

    // The journal is authoritative: a fresh projection reads the same thread
    // index back, so a restart neither loses nor re-homes the Canvas.
    const rebuilt = new CanvasProjection();
    for (const event of journal.replay({ afterSequence: 0 as never, limit: 100 })) {
      rebuilt.apply({} as never, event);
    }
    expect(
      rebuilt
        .byThread({ mode: "chat", projectId: null, threadId: ids.thread })
        .map((entry) => [String(entry.canvasId), entry.currentVersion.sequence]),
    ).toEqual([[created, 2]]);
  });

  it("gives a Chat thread's own Canvas no file, shell, or Git authority and no Canvas at all when the thread is in a Project", () => {
    const owning = createService(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      (threadId) => threadId === ids.thread,
    );
    const request = { ...createRequest(), workspace: { kind: "chat-virtual", projectId: null } };
    const context = { mode: "chat", projectId: null, originThreadId: ids.thread } as const;
    expect(
      owning.service.create(
        { ...request, requestedAuthority: { ...request.requestedAuthority, filesystem: true } },
        context,
        undefined,
      ),
    ).toMatchObject({ kind: "denied", denialCode: "chat-implicit-authority" });
    // A window with a Chat Project open writes into that Project, never into
    // a Canvas that belongs to no Project.
    expect(
      owning.service.create(
        request,
        { mode: "chat", projectId: ids.project },
        { id: ids.project, type: "chat", lifecycle: "active" },
      ),
    ).toMatchObject({ kind: "denied", denialCode: "scope-mismatch" });
    // A host that places the thread in a Project, or cannot find it, refuses.
    const inProject = createService(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => false,
    );
    expect(inProject.service.create(request, context, undefined)).toMatchObject({
      kind: "denied",
      denialCode: "unavailable",
    });
    expect(createService().service.create(request, context, undefined)).toMatchObject({
      kind: "denied",
      denialCode: "unavailable",
    });
  });

  it("opens a Canvas started from an offered recipe with that recipe's starter document", () => {
    const { service, projection } = createService();
    const { prompt: _prompt, ...base } = createRequest();
    const result = service.create(
      { ...base, intent: "template", templateId: "architecture-review", title: "Queue choice" },
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(result.kind).toBe("accepted");
    if (result.kind !== "accepted") return;
    expect(result.receipt.intent).toBe("template");
    const blocks = projection.getById(result.receipt.canvasId)?.currentVersion.definition.blocks;
    expect(blocks?.[0]).toMatchObject({ kind: "heading", text: "Context" });
    expect(
      blocks?.some((block) => block.kind === "callout" && block.title?.includes("matrix")),
    ).toBe(true);
    expect(service.documentRecipes().map((recipe) => String(recipe.id))).toContain(
      "architecture-review",
    );
  });

  it("opens a Canvas made from a saved template with its blocks and look, carrying its outside-content mark", () => {
    const look = canvasLookDesignSystem("quiet", "dark");
    const template = {
      templateId: "12121212-1212-4212-8212-121212121212" as never,
      title: "Launch starter",
      savedAt: now as never,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blocks: [
        {
          blockId: "title" as never,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "heading" as const,
          level: 1 as const,
          text: "Launch",
        },
      ],
      designSystem: look,
      outsideContent: true as const,
      omitted: [],
    };
    const { service, projection, journal } = createService(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      (templateId) => (templateId === String(template.templateId) ? template : undefined),
    );
    const { prompt: _prompt, ...base } = createRequest();
    const result = service.create(
      { ...base, intent: "blank", libraryTemplateId: template.templateId, title: "Q3 launch" },
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    if (result.kind !== "accepted") throw new Error(result.message);
    const made = projection.getById(result.receipt.canvasId)?.currentVersion;
    expect(made?.definition.title).toBe("Q3 launch");
    expect(made?.definition.blocks).toEqual(template.blocks);
    expect(made?.definition.designSystem).toEqual(look);
    // The template came from a Canvas that carried outside content, so every
    // reader of this one is marked too.
    expect(canvasOutsideContentWriters(journal, String(result.receipt.canvasId))).toEqual([
      `marked-template:${String(made?.versionId)}`,
    ]);
    expect(
      service.create(
        {
          ...base,
          intent: "blank",
          libraryTemplateId: "34343434-3434-4434-8434-343434343434",
        },
        { mode: "chat", projectId: ids.project },
        { id: ids.project, type: "chat", lifecycle: "active" },
      ),
    ).toMatchObject({ kind: "denied", denialCode: "invalid-template" });
  });

  it("opens a quick start with blocks the host builds, under the title the person gave", () => {
    const { service, projection } = createService();
    const { prompt: _prompt, ...base } = createRequest();
    const result = service.create(
      { ...base, intent: "template", templateId: "quick-start-sheet", title: "Q3 budget" },
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    if (result.kind !== "accepted") throw new Error(result.message);
    const blocks = projection.getById(result.receipt.canvasId)?.currentVersion.definition.blocks;
    expect(blocks).toHaveLength(1);
    expect(blocks?.[0]).toMatchObject({ kind: "spreadsheet", title: "Q3 budget" });
  });

  it("refuses to start a Canvas from a recipe this host does not offer", () => {
    const { service } = createService();
    const { prompt: _prompt, ...base } = createRequest();
    const result = service.create(
      { ...base, intent: "template", templateId: "field-notes" },
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(result).toMatchObject({ kind: "denied", denialCode: "invalid-template" });
  });

  it("draws an agent-written reading document or board inside its thread and shows a preview card once it gains a plan", async () => {
    const { service } = createService();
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
        markReader: () => ({ status: "nothing-to-mark" }),
        uuid: () => crypto.randomUUID(),
        hostId: "local" as never,
      },
    });
    const heading = {
      blockId: "signups",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "heading",
      level: 2,
      text: "Weekly signups",
    };
    const board = {
      blockId: "board",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "diagram",
      nodes: [{ nodeId: "a", label: "A" }],
      edges: [],
    };
    const plan = {
      blockId: "plan",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "plan",
      title: "Launch plan",
      phases: [{ phaseId: "build", title: "Build" }],
      tasks: [{ taskId: "design", phaseId: "build", title: "Design the loop", status: "todo" }],
    };
    const card = (canvasId: unknown) =>
      service
        .threadReferenceCards({ mode: "chat", threadId: ids.thread, projectId: ids.project })
        .find((entry) => String(entry.canvasId) === String(canvasId));

    const created = await tools.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Signups",
        presentation: "inline",
        blocks: [heading],
      }),
    });
    expect(created.isError).toBeUndefined();
    const inline = created.result as { canvasId: string; presentation: string };
    expect(inline.presentation).toBe("inline");
    expect(card(inline.canvasId)).toMatchObject({ presentation: "inline", canvasCreatedAt: later });

    // A revision that says nothing keeps inline, and a board is drawn there read-only.
    const withBoard = await tools.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId: inline.canvasId,
        expectedSequence: 1,
        blocks: [heading, board],
      }),
    });
    expect(withBoard.result).toMatchObject({ presentation: "inline" });
    expect(withBoard.result).not.toHaveProperty("presentationNote");

    // A read-only plan summary is admitted inline now, keeping inline presentation.
    const withPlan = await tools.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId: inline.canvasId,
        expectedSequence: 2,
        blocks: [heading, plan],
      }),
    });
    expect(withPlan.result).toMatchObject({ presentation: "inline" });
    expect(withPlan.result).not.toHaveProperty("presentationNote");

    // Until its blocks no longer fit the thread: a mockup turns it into a sidebar Canvas.
    const mockup = {
      blockId: "screen-1",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "mockup",
      title: "Home wireframe",
      device: "phone",
      fidelity: "wireframe",
      nodes: [{ nodeId: "root", component: "heading", label: "Home" }],
    };
    const revised = await tools.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId: inline.canvasId,
        expectedSequence: 3,
        blocks: [heading, mockup],
      }),
    });
    expect(revised.result).toMatchObject({
      presentation: "sidebar",
      presentationNote: expect.stringContaining("preview card"),
    });
    expect(card(inline.canvasId)).toMatchObject({
      presentation: "sidebar",
      canvasCreatedAt: later,
    });

    // Asking for inline with a mockup says why it is a sidebar Canvas, and keeps
    // the request so the thread can show it as a preview card.
    const refused = await tools.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Home wireframe",
        presentation: "inline",
        blocks: [mockup],
      }),
    });
    const sidebar = refused.result as { canvasId: string };
    expect(refused.result).toMatchObject({
      presentation: "sidebar",
      presentationNote: expect.stringContaining("mockup block"),
    });
    expect(card(sidebar.canvasId)).toMatchObject({ presentation: "sidebar" });
    expect(service.get(sidebar.canvasId as never, boardContext, boardProject)).toMatchObject({
      kind: "ready",
      version: { definition: { presentation: "inline" } },
    });

    // A long reading document is drawn in the thread rather than cut to a teaser's block count.
    const article = await tools.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Research brief",
        presentation: "inline",
        blocks: Array.from({ length: 40 }, (_unused, index) => ({
          ...heading,
          blockId: `section-${String(index)}`,
        })),
      }),
    });
    expect(article.isError).toBeUndefined();
    expect(article.result).toMatchObject({ presentation: "inline" });
    expect(article.result).not.toHaveProperty("presentationNote");
  });

  it("keeps an agent-written design that follows the frame rules and tells the agent why one does not", async () => {
    const { service } = createService();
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
        markReader: () => ({ status: "nothing-to-mark" }),
        uuid: () => crypto.randomUUID(),
        hostId: "local" as never,
      },
    });
    const design = (html: string) => ({
      blockId: "checkout",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design",
      title: "Checkout",
      size: "phone",
      frames: [
        { frameId: "cart", title: "Cart", html },
        { frameId: "paid", title: "Paid", html: '<a href="#cart">Back</a>' },
      ],
    });

    const kept = await tools.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Checkout",
        presentation: "inline",
        blocks: [design('<h1>Cart</h1><a href="#paid">Pay</a>')],
      }),
    });
    expect(kept.isError).toBeUndefined();
    expect(kept.result).toMatchObject({
      presentation: "sidebar",
      presentationNote: expect.stringContaining("phone design"),
    });

    // An article or spec written as a document-size design reads in the thread.
    const article = await tools.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Search ranking spec",
        presentation: "inline",
        blocks: [
          {
            blockId: "spec",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "design",
            title: "Search ranking spec",
            size: "document",
            frames: [
              { frameId: "spec", title: "Spec", html: "<article><h1>Ranking</h1></article>" },
            ],
          },
        ],
      }),
    });
    expect(article.isError).toBeUndefined();
    expect(article.result).toMatchObject({ presentation: "inline" });
    expect(article.result).not.toHaveProperty("presentationNote");

    const refused = await tools.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Checkout",
        blocks: [design('<button onclick="pay()">Pay</button>')],
      }),
    });
    expect(refused).toMatchObject({
      isError: true,
      result: { error: expect.stringContaining("frame cart has an onclick handler") },
    });

    const revised = await tools.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId: (kept.result as { canvasId: string }).canvasId,
        expectedSequence: 1,
        blocks: [design('<a href="https://shop.example">Pay</a>')],
      }),
    });
    expect(revised).toMatchObject({
      isError: true,
      result: { error: expect.stringContaining('frame cart links to "https://shop.example"') },
    });
  });

  it("records a managed child as the author when the host stamps that run", () => {
    const { service, projection } = createService();
    const child = decodeCanvasActor({ kind: "agent", actorId: ids.actor });
    const result = service.create(
      createRequest(),
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
      undefined,
      child,
    );
    expect(result.kind).toBe("accepted");
    if (result.kind !== "accepted") return;
    const version = projection.getById(result.card.canvasId)?.currentVersion;
    expect(version?.createdBy).toEqual(child);
    expect(version?.definition.provenance.actor).toEqual(child);
  });

  it("reauthorizes and journals a complete refresh, then replays duplicates idempotently", async () => {
    const source = {
      sourceId: ids.source,
      kind: "artifact" as const,
      hostId: "local",
      projectId: ids.project,
      opaqueRef: "artifact:idempotent",
      displayName: "Idempotent source",
    };
    const current = version({ definition: { ...definition, sourceManifest: [source] } });
    const request = {
      ...refreshRequest(),
      recipe: { ...refreshRequest().recipe, sourceManifest: [source] },
    };
    const { service, projection, journal } = createService(
      openConnection(),
      (resolved) => ({
        sourceId: resolved.sourceId,
        status: "ready",
        refreshedDefinition: current.definition,
      }),
      current,
    );
    const first = await service.refresh(
      request,
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(first.kind).toBe("accepted");
    if (first.kind !== "accepted") return;
    expect(first.receipt.outcome).toBe("ready");
    expect(first.receipt.recipe?.sourceManifest).toEqual([source]);
    expect(first.receipt.sequence).toBe(2);
    expect(projection.getById(canvasId)?.currentVersion.sequence).toBe(2);
    const duplicate = await service.refresh(
      request,
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(duplicate).toEqual(first);
    expect(journal.replay({ afterSequence: 0 as never, limit: 100 })).toHaveLength(2);
  });

  it("denies a refresh when its skill is no longer installed at the requested version", async () => {
    let resolved = false;
    const { service } = createService(
      openConnection(),
      () => {
        resolved = true;
        return {
          sourceId: ids.source as never,
          status: "ready",
          refreshedDefinition: definition as never,
        };
      },
      version(),
      undefined,
      () => false,
    );
    const request = {
      ...refreshRequest(),
      recipe: {
        ...refreshRequest().recipe,
        skill: {
          qualifiedId:
            "agents-skills-directory:project:review:sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          version: "1.0.0",
        },
      },
    };
    const result = await service.refresh(
      request,
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(result).toMatchObject({ kind: "denied", denialCode: "malformed-request" });
    expect(resolved).toBe(false);
  });

  describe("trusted skill contributions", () => {
    const skillDigest = `sha256:${"a".repeat(64)}`;
    const skillQualifiedId = `agents-skills-directory:project:review:${skillDigest}`;
    const skillSource = {
      sourceId: ids.source,
      kind: "artifact" as const,
      hostId: "local",
      projectId: ids.project,
      opaqueRef: "artifact:skill",
      displayName: "Skill source",
    };
    const skillContribution = {
      schemaVersion: 1 as const,
      kind: "canvas-skill-contribution" as const,
      qualifiedId: skillQualifiedId as never,
      version: "1.0.0" as never,
      digest: skillDigest as never,
      sourceKind: "agents-skills-directory" as const,
      supportedSources: ["artifact"] as const,
      layouts: [],
      presentationRules: [],
    };
    const skillRefreshRequest = () => ({
      ...refreshRequest(),
      recipe: {
        ...refreshRequest().recipe,
        sourceManifest: [skillSource],
        skill: { qualifiedId: skillQualifiedId, version: "1.0.0" },
      },
    });

    it("completes a refresh when the selected skill contributes a trusted presentation", async () => {
      const current = version({ definition: { ...definition, sourceManifest: [skillSource] } });
      const { service } = createService(
        openConnection(),
        (resolvedSource) => ({
          sourceId: resolvedSource.sourceId,
          status: "ready",
          refreshedDefinition: current.definition,
        }),
        current,
        undefined,
        () => true,
        undefined,
        () => ({ kind: "admitted", contribution: skillContribution as never }),
      );
      const result = await service.refresh(
        skillRefreshRequest(),
        { mode: "chat", projectId: ids.project },
        { id: ids.project, type: "chat", lifecycle: "active" },
      );
      expect(result).toMatchObject({ kind: "accepted" });
    });

    it("denies the refresh when the skill contribution is untrusted", async () => {
      const current = version({ definition: { ...definition, sourceManifest: [skillSource] } });
      let resolved = false;
      const { service } = createService(
        openConnection(),
        () => {
          resolved = true;
          return {
            sourceId: ids.source as never,
            status: "ready",
            refreshedDefinition: current.definition as never,
          };
        },
        current,
        undefined,
        () => true,
        undefined,
        () => ({ kind: "denied", denialCode: "untrusted", message: "Skill is not trusted." }),
      );
      const result = await service.refresh(
        skillRefreshRequest(),
        { mode: "chat", projectId: ids.project },
        { id: ids.project, type: "chat", lifecycle: "active" },
      );
      expect(result).toMatchObject({ kind: "denied", denialCode: "unauthorized" });
      // The prior complete version is preserved: no source was reauthorized.
      expect(resolved).toBe(false);
    });

    it("denies the refresh as incompatible when the skill does not support the source", async () => {
      const current = version({ definition: { ...definition, sourceManifest: [skillSource] } });
      const { service } = createService(
        openConnection(),
        (resolvedSource) => ({
          sourceId: resolvedSource.sourceId,
          status: "ready",
          refreshedDefinition: current.definition,
        }),
        current,
        undefined,
        () => true,
        undefined,
        () => ({
          kind: "denied",
          denialCode: "unsupported-source",
          message: "Skill does not support the 'artifact' source kind used by this Canvas.",
        }),
      );
      const result = await service.refresh(
        skillRefreshRequest(),
        { mode: "chat", projectId: ids.project },
        { id: ids.project, type: "chat", lifecycle: "active" },
      );
      expect(result).toMatchObject({ kind: "denied", denialCode: "incompatible" });
    });
  });

  it("denies renderer-forged parameter references without a server registry match", async () => {
    const source = {
      sourceId: ids.source,
      kind: "artifact" as const,
      hostId: "local",
      projectId: ids.project,
      opaqueRef: "artifact:parameter",
      displayName: "Parameter source",
    };
    const current = version({ definition: { ...definition, sourceManifest: [source] } });
    let resolved = false;
    const { service } = createService(
      openConnection(),
      () => {
        resolved = true;
        return {
          sourceId: ids.source as never,
          status: "ready",
          refreshedDefinition: current.definition as never,
        };
      },
      current,
      undefined,
      undefined,
      () => false,
    );
    const request = {
      ...refreshRequest(),
      recipe: {
        ...refreshRequest().recipe,
        parameters: [{ key: "range", value: "opaque:renderer-forged" }],
        sourceManifest: [source],
      },
    };
    const result = await service.refresh(
      request,
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(result).toMatchObject({ kind: "denied", denialCode: "unauthorized" });
    expect(resolved).toBe(false);
  });

  it("reconstructs a Canvas and its idempotency receipts from the journal after a host restart", async () => {
    const source = {
      sourceId: ids.source,
      kind: "artifact" as const,
      hostId: "local",
      projectId: ids.project,
      opaqueRef: "artifact:restart",
      displayName: "Restart source",
    };
    const current = version({ definition: { ...definition, sourceManifest: [source] } });
    const request = {
      ...refreshRequest(),
      requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaad",
      recipe: { ...refreshRequest().recipe, sourceManifest: [source] },
    };
    const first = createService(
      openConnection(),
      (resolved) => ({
        sourceId: resolved.sourceId,
        status: "ready",
        refreshedDefinition: current.definition,
      }),
      current,
    );
    const accepted = await first.service.refresh(
      request,
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    // A new process: a fresh projection caught up from the stored checkpoint,
    // as host startup does it.
    const restartedProjection = new CanvasProjection();
    catchUpProjection({
      connection: first.connection,
      journal: first.journal,
      projection: restartedProjection,
      clock: () => later,
    });
    const restarted = new CanvasService(
      {
        projection: restartedProjection,
        eventStore: first.eventStore,
        uuid: () => "cccccccc-cccc-4ccc-8ccc-000000000001",
        clock: () => later as never,
      },
      { authorize: () => true },
    );
    const replayed = await restarted.refresh(
      request,
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(replayed).toEqual(accepted);
    // The receipt replays from the journal either way; the Canvas itself lives
    // only in the projection.
    const scope = { mode: "chat", projectId: ids.project } as const;
    const project = { id: ids.project, type: "chat", lifecycle: "active" } as const;
    expect(restarted.get(canvasId, scope, project)).toEqual(
      first.service.get(canvasId, scope, project),
    );
  });

  it("returns stale-version when distinct refreshes race the same Canvas head", async () => {
    const source = {
      sourceId: ids.source,
      kind: "artifact" as const,
      hostId: "local",
      projectId: ids.project,
      opaqueRef: "artifact:race",
      displayName: "Race source",
    };
    const current = version({ definition: { ...definition, sourceManifest: [source] } });
    const request = (requestId: string) => ({
      ...refreshRequest(),
      requestId,
      recipe: { ...refreshRequest().recipe, sourceManifest: [source] },
    });
    const { service } = createService(
      openConnection(),
      (resolved) => ({
        sourceId: resolved.sourceId,
        status: "ready",
        refreshedDefinition: current.definition,
      }),
      current,
    );
    const [first, second] = await Promise.all([
      service.refresh(
        request("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaae"),
        { mode: "chat", projectId: ids.project },
        { id: ids.project, type: "chat", lifecycle: "active" },
      ),
      service.refresh(
        request("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaf"),
        { mode: "chat", projectId: ids.project },
        { id: ids.project, type: "chat", lifecycle: "active" },
      ),
    ]);
    expect([first, second].filter((result) => result.kind === "accepted")).toHaveLength(1);
    expect([first, second].filter((result) => result.kind === "denied")).toHaveLength(1);
    expect([first, second]).toContainEqual(
      expect.objectContaining({ kind: "denied", denialCode: "stale-version" }),
    );
    const loserRequestId =
      first.kind === "denied"
        ? "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaae"
        : "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaf";
    const loserCancel = await service.cancelRefresh({
      schemaVersion: 1,
      kind: "canvas-refresh-cancel",
      requestId: loserRequestId,
      recipeId: refreshRequest().recipe.recipeId,
      canvasId: ids.canvas,
    });
    expect(loserCancel).toMatchObject({ kind: "denied", denialCode: "unavailable" });
  });

  it("uses the canonical source and persists a regenerated definition", async () => {
    const source = {
      sourceId: ids.source,
      kind: "artifact" as const,
      hostId: "local",
      projectId: ids.project,
      opaqueRef: "artifact:canonical",
      displayName: "Canonical source",
    };
    const current = version({
      definition: { ...definition, sourceManifest: [source] },
    });
    let resolvedOpaqueRef: string | undefined;
    const refreshedDefinition = {
      ...current.definition,
      sourceManifest: [
        {
          ...source,
          sourceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
          opaqueRef: "artifact:resolver-invented" as never,
        },
      ],
      provenance: {
        ...current.definition.provenance,
        projectId: "77777777-7777-4777-8777-777777777777" as never,
      },
      blocks: [
        ...current.definition.blocks,
        {
          blockId: "refreshed",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "rich-text" as const,
          text: "Fresh source content",
        },
      ],
    } as unknown as import("@octant/contracts").CanvasDefinition;
    const { service, projection } = createService(
      openConnection(),
      (resolved) => {
        resolvedOpaqueRef = resolved.opaqueRef;
        return {
          sourceId: resolved.sourceId,
          status: "ready",
          refreshedDefinition,
          observedVersion: {
            contentSha256: "1111111111111111111111111111111111111111111111111111111111111111",
            observedAt: later as never,
          },
        };
      },
      current,
    );
    const request = {
      ...refreshRequest(),
      recipe: {
        ...refreshRequest().recipe,
        sourceManifest: [{ ...source, opaqueRef: "artifact:renderer-copy" }],
      },
    };
    const rejected = await service.refresh(
      request,
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(rejected).toMatchObject({ kind: "accepted", receipt: { outcome: "partial" } });
    expect(resolvedOpaqueRef).toBeUndefined();

    const canonicalRequest = {
      ...refreshRequest(),
      requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab",
      recipe: { ...refreshRequest().recipe, sourceManifest: [source] },
    };
    const accepted = await service.refresh(
      canonicalRequest,
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(accepted).toMatchObject({ kind: "accepted", receipt: { outcome: "ready" } });
    expect(resolvedOpaqueRef).toBe("artifact:canonical");
    expect(
      projection.getById(canvasId)?.currentVersion.definition.sourceManifest[0]?.opaqueRef,
    ).toBe("artifact:canonical");
    expect(projection.getById(canvasId)?.currentVersion.definition.blocks).toHaveLength(2);
    expect(projection.getById(canvasId)?.currentVersion.definition.blocks[1]).toMatchObject({
      text: "Fresh source content",
    });
    expect(
      String(projection.getById(canvasId)?.currentVersion.definition.provenance.projectId),
    ).toBe(ids.project);
    expect(String(projection.getById(canvasId)?.currentVersion.createdBy.actorId)).toBe(
      "00000000-0000-4000-8000-000000000002",
    );
    const retry = await service.refresh(
      {
        ...canonicalRequest,
        requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa0",
        expectedSequence: 2,
      },
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(retry).toMatchObject({ kind: "accepted", receipt: { outcome: "ready" } });
  });

  it("fails closed for real sources when no authoritative resolver is installed", async () => {
    const source = {
      sourceId: ids.source,
      kind: "artifact" as const,
      hostId: "local",
      projectId: ids.project,
      opaqueRef: "artifact:unresolved",
      displayName: "Unresolved source",
    };
    const { service, projection } = createService(
      openConnection(),
      undefined,
      version({ definition: { ...definition, sourceManifest: [source] } }),
    );
    const result = await service.refresh(
      { ...refreshRequest(), recipe: { ...refreshRequest().recipe, sourceManifest: [source] } },
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(result).toMatchObject({ kind: "accepted", receipt: { outcome: "failed" } });
    expect(projection.getById(canvasId)?.currentVersion.sequence).toBe(1);
  });

  it("keeps the prior complete version for stale sources", async () => {
    const source = {
      sourceId: "55555555-5555-4555-8555-555555555555",
      kind: "artifact" as const,
      hostId: "local",
      projectId: ids.project,
      opaqueRef: "artifact:source",
      displayName: "Source",
      sourceVersion: {
        contentSha256: "0000000000000000000000000000000000000000000000000000000000000000",
        observedAt: now,
      },
    };
    const { service, projection } = createService(openConnection(), () => ({
      sourceId: source.sourceId as never,
      status: "stale",
      message: "Source changed.",
    }));
    const request = {
      ...refreshRequest(),
      recipe: { ...refreshRequest().recipe, sourceManifest: [source] },
    };
    const result = await service.refresh(
      request,
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(result).toMatchObject({ kind: "accepted", receipt: { outcome: "partial" } });
    expect(projection.getById(canvasId)?.currentVersion.sequence).toBe(1);
  });

  it("rejects cancellation without a server-owned refresh operation", async () => {
    const { service } = createService();
    const cancel = await service.cancelRefresh({
      schemaVersion: 1,
      kind: "canvas-refresh-cancel",
      requestId: refreshRequest().requestId,
      recipeId: refreshRequest().recipe.recipeId,
      canvasId: ids.canvas,
    });
    expect(cancel).toMatchObject({ kind: "denied", denialCode: "unavailable" });
  });

  it("interrupts an active multi-source refresh when cancellation is recorded", async () => {
    const source = {
      sourceId: ids.source,
      kind: "artifact" as const,
      hostId: "local",
      projectId: ids.project,
      opaqueRef: "artifact:slow",
      displayName: "Slow source",
    };
    const current = version({ definition: { ...definition, sourceManifest: [source] } });
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const request = {
      ...refreshRequest(),
      requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac",
      recipe: {
        ...refreshRequest().recipe,
        sourceManifest: [source],
      },
    };
    const { service } = createService(
      openConnection(),
      async () => {
        entered();
        await blocked;
        return { sourceId: source.sourceId as never, status: "stale", message: "changed" };
      },
      current,
    );
    const running = service.refresh(
      request,
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    const duplicate = service.refresh(
      request,
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    await started;
    const forgedCancel = await service.cancelRefresh({
      schemaVersion: 1,
      kind: "canvas-refresh-cancel",
      requestId: request.requestId,
      recipeId: request.recipe.recipeId,
      canvasId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    });
    expect(forgedCancel).toMatchObject({ kind: "denied", denialCode: "unavailable" });
    const forgedRefresh = await service.refresh(
      {
        ...request,
        canvasId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        recipe: {
          ...request.recipe,
          canvasId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        },
      },
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(forgedRefresh).toMatchObject({ kind: "denied", denialCode: "unauthorized" });
    const cancel = await service.cancelRefresh({
      schemaVersion: 1,
      kind: "canvas-refresh-cancel",
      requestId: request.requestId,
      recipeId: request.recipe.recipeId,
      canvasId: ids.canvas,
    });
    expect(cancel).toMatchObject({ kind: "accepted", receipt: { outcome: "cancelled" } });
    release();
    await expect(running).resolves.toMatchObject({
      kind: "accepted",
      receipt: { outcome: "cancelled" },
    });
    await expect(duplicate).resolves.toMatchObject({
      kind: "accepted",
      receipt: { outcome: "cancelled" },
    });
  });

  it("refreshes a real source through the production resolver and journals the regenerated definition", async () => {
    const source = {
      sourceId: ids.source,
      kind: "artifact" as const,
      hostId: "local",
      projectId: ids.project,
      opaqueRef: "artifact:production",
      displayName: "Production artifact",
    };
    const current = version({ definition: { ...definition, sourceManifest: [source] } });
    const productionResolver = createCanvasRefreshSourceResolver({
      clock: () => later as never,
      artifactState: (projectId, opaqueRef) => {
        expect(projectId).toBe(ids.project);
        expect(opaqueRef).toBe("artifact:production");
        return {
          displayName: "Production artifact",
          relativePath: "notes/production.md",
          contentSha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          deleted: false,
        };
      },
    });
    const { service, projection } = createService(openConnection(), productionResolver, current);
    const result = await service.refresh(
      { ...refreshRequest(), recipe: { ...refreshRequest().recipe, sourceManifest: [source] } },
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(result).toMatchObject({
      kind: "accepted",
      receipt: {
        outcome: "ready",
        sequence: 2,
        sources: [
          {
            sourceId: ids.source,
            status: "ready",
            observedVersion: {
              contentSha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            },
          },
        ],
      },
    });
    const head = projection.getById(canvasId)?.currentVersion;
    expect(head?.sequence).toBe(2);
    expect(head?.definition.blocks).toHaveLength(2);
    expect(head?.definition.blocks[1]).toMatchObject({
      kind: "artifact-reference",
      sourceId: ids.source,
      label: "Production artifact",
      detail: "notes/production.md",
    });
    expect(head?.definition.sourceManifest[0]?.sourceVersion?.contentSha256).toBe(
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    );
  });

  it("fails closed through the production resolver when a source is missing", async () => {
    const source = {
      sourceId: ids.source,
      kind: "artifact" as const,
      hostId: "local",
      projectId: ids.project,
      opaqueRef: "artifact:gone",
      displayName: "Gone artifact",
    };
    const current = version({ definition: { ...definition, sourceManifest: [source] } });
    const productionResolver = createCanvasRefreshSourceResolver({
      clock: () => later as never,
      artifactState: () => undefined,
    });
    const { service, projection } = createService(openConnection(), productionResolver, current);
    const result = await service.refresh(
      { ...refreshRequest(), recipe: { ...refreshRequest().recipe, sourceManifest: [source] } },
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(result).toMatchObject({
      kind: "accepted",
      receipt: { outcome: "partial", sources: [{ sourceId: ids.source, status: "missing" }] },
    });
    expect(projection.getById(canvasId)?.currentVersion.sequence).toBe(1);
  });
});

const actionAuthority = {
  filesystem: false,
  shell: false,
  git: false,
  network: false,
  tools: true,
  subagents: false,
  executionPolicy: "plan",
  permissionPersistence: "current-session",
} as const;

function actionRequest(
  command: unknown,
  approval: unknown = { kind: "not-required" },
  overrides: Record<string, unknown> = {},
) {
  return {
    schemaVersion: 1,
    kind: "canvas-action",
    requestId: ids.request,
    canvasId: ids.canvas,
    block: {
      blockId: "action-1",
      schemaVersion: 1,
      kind: "action",
      label: "Do a thing",
      command,
    },
    expectedSequence: 1,
    hostId: "local",
    mode: "chat",
    workspace: { kind: "chat-virtual", projectId: null },
    originThreadId: ids.thread,
    actor: provenance.actor,
    providerInstanceId: ids.provider,
    modelId: "octant-test-model",
    requestedAuthority: actionAuthority,
    approval,
    ...overrides,
  } as const;
}

function createActionService(
  extraDependencies: Partial<import("./canvasService").CanvasServiceDependencies> = {},
  initialVersion = version(),
  connection = openConnection(),
) {
  const projection = new CanvasProjection();
  const registry = new EventRegistry()
    .register(CANVAS_CREATED, 1, CanvasCreated)
    .register(CANVAS_VERSION_APPENDED, 1, CanvasVersionAppended)
    .register(CANVAS_REFRESH_RECEIPT_RECORDED, 1, CanvasRefreshReceiptRecorded)
    .register(CANVAS_ACTION_RECEIPT_RECORDED, 1, CanvasActionReceiptRecorded);
  const projections = new ProjectionRegistry()
    .register(new AggregateHeadsProjection())
    .register(projection);
  const journal = new Journal({ connection, registry, projections, clock: () => now });
  let counter = 0;
  const uuid = () => {
    counter += 1;
    return `bbbbbbbb-bbbb-4bbb-8bbb-${counter.toString(16).padStart(12, "0")}`;
  };
  const eventStore = new CanvasEventStore({ journal, uuid, actor });
  const service = new CanvasService(
    { projection, eventStore, uuid, clock: () => later as never },
    { authorize: () => true, ...extraDependencies },
  );
  eventStore.appendCreate({ canvasId, version: initialVersion, occurredAt: now as never });
  projection.applyCreated({ canvasId, version: initialVersion });
  return { service, projection, journal, connection, eventStore };
}

const activeProject = { id: ids.project, type: "chat", lifecycle: "active" } as const;
const chatContext = { mode: "chat", projectId: ids.project } as const;

function actionReceiptCount(journal: ReturnType<typeof createActionService>["journal"]): number {
  return journal
    .replay({ afterSequence: 0 as never, limit: 100 })
    .filter((event) => event.eventName === CANVAS_ACTION_RECEIPT_RECORDED).length;
}

describe("CanvasService actions", () => {
  it("executes an authorized read action and journals an auditable receipt", async () => {
    const { service, journal } = createActionService();
    const result = await service.executeAction(
      actionRequest({ command: "canvas.open-source", sourceId: ids.source }),
      chatContext,
      activeProject,
    );
    expect(result).toMatchObject({
      kind: "accepted",
      receipt: {
        outcome: "completed",
        capability: { command: "canvas.open-source", effect: "read", requiresApproval: false },
        report: { kind: "source-opened", sourceId: ids.source },
      },
    });
    expect(actionReceiptCount(journal)).toBe(1);
  });

  it("hands off request-refresh honestly without faking a completed refresh", async () => {
    const { service, projection } = createActionService();
    const result = await service.executeAction(
      actionRequest({ command: "canvas.request-refresh" }),
      chatContext,
      activeProject,
    );
    expect(result).toMatchObject({
      kind: "accepted",
      receipt: {
        outcome: "requested",
        report: { kind: "refresh-requested", canvasId: ids.canvas },
      },
    });
    // A hand-off never appends a new Canvas version.
    expect(projection.getById(canvasId)?.currentVersion.sequence).toBe(1);
  });

  it("replays a duplicate action request idempotently", async () => {
    const { service, journal } = createActionService();
    const request = actionRequest({ command: "canvas.open-thread", threadRef: "opaque:t" });
    const first = await service.executeAction(request, chatContext, activeProject);
    const duplicate = await service.executeAction(request, chatContext, activeProject);
    expect(duplicate).toEqual(first);
    expect(actionReceiptCount(journal)).toBe(1);
  });

  it("denies a stale action without recording a receipt", async () => {
    const { service, journal } = createActionService();
    const result = await service.executeAction(
      actionRequest({ command: "canvas.request-refresh" }, undefined, { expectedSequence: 2 }),
      chatContext,
      activeProject,
    );
    expect(result).toMatchObject({ kind: "denied", denialCode: "stale-version" });
    expect(actionReceiptCount(journal)).toBe(0);
  });

  it("gates a thread-proposing action behind explicit approval", async () => {
    const { service } = createActionService();
    const denied = await service.executeAction(
      actionRequest({ command: "canvas.propose-thread" }),
      chatContext,
      activeProject,
    );
    expect(denied).toMatchObject({ kind: "denied", denialCode: "approval-required" });
    const approved = await service.executeAction(
      actionRequest(
        { command: "canvas.propose-thread" },
        {
          kind: "approved",
          approvalId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        },
      ),
      chatContext,
      activeProject,
    );
    expect(approved).toMatchObject({
      kind: "accepted",
      receipt: {
        outcome: "requested",
        report: { kind: "thread-proposed", approvalId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" },
      },
    });
  });

  it("fails closed when the user explicitly denied the action", async () => {
    const { service } = createActionService();
    const result = await service.executeAction(
      actionRequest({ command: "canvas.propose-thread" }, { kind: "denied" }),
      chatContext,
      activeProject,
    );
    expect(result).toMatchObject({ kind: "denied", denialCode: "approval-denied" });
  });

  it("rejects a reused requestId that names a different action block", async () => {
    const { service } = createActionService();
    await service.executeAction(
      actionRequest({ command: "canvas.request-refresh" }),
      chatContext,
      activeProject,
    );
    const forged = await service.executeAction(
      actionRequest({ command: "canvas.request-refresh" }, undefined, {
        block: {
          blockId: "action-2",
          schemaVersion: 1,
          kind: "action",
          label: "Forged",
          command: { command: "canvas.request-refresh" },
        },
      }),
      chatContext,
      activeProject,
    );
    expect(forged).toMatchObject({ kind: "denied", denialCode: "unauthorized" });
  });

  it("denies a command whose capability was revoked before dispatch", async () => {
    let dispatched = false;
    const { service, journal } = createActionService({
      reauthorizeCommand: () => ({
        ok: false,
        code: "revoked",
        message: "The command capability was revoked.",
      }),
      executeCommand: () => {
        dispatched = true;
        return { outcome: "completed", report: { kind: "refresh-requested", canvasId } };
      },
    });
    const result = await service.executeAction(
      actionRequest({ command: "canvas.request-refresh" }),
      chatContext,
      activeProject,
    );
    expect(result).toMatchObject({ kind: "denied", denialCode: "revoked" });
    expect(dispatched).toBe(false);
    expect(actionReceiptCount(journal)).toBe(0);
  });

  it("rejects cancellation without a server-owned action operation", async () => {
    const { service } = createActionService();
    const cancel = await service.cancelAction({
      schemaVersion: 1,
      kind: "canvas-action-cancel",
      requestId: ids.request,
      canvasId: ids.canvas,
      blockId: "action-1",
    });
    expect(cancel).toMatchObject({ kind: "denied", denialCode: "unavailable" });
  });

  it("interrupts an in-flight action when cancellation is recorded", async () => {
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { service, journal } = createActionService({
      executeCommand: async () => {
        entered();
        await blocked;
        return { outcome: "requested", report: { kind: "refresh-requested", canvasId } };
      },
    });
    const request = actionRequest({ command: "canvas.request-refresh" });
    const running = service.executeAction(request, chatContext, activeProject);
    const duplicate = service.executeAction(request, chatContext, activeProject);
    await started;
    const forgedCancel = await service.cancelAction({
      schemaVersion: 1,
      kind: "canvas-action-cancel",
      requestId: ids.request,
      canvasId: ids.canvas,
      blockId: "action-2",
    });
    expect(forgedCancel).toMatchObject({ kind: "denied", denialCode: "unavailable" });
    const cancel = await service.cancelAction({
      schemaVersion: 1,
      kind: "canvas-action-cancel",
      requestId: ids.request,
      canvasId: ids.canvas,
      blockId: "action-1",
    });
    expect(cancel).toMatchObject({ kind: "accepted", receipt: { outcome: "cancelled" } });
    release();
    await expect(running).resolves.toMatchObject({
      kind: "accepted",
      receipt: { outcome: "cancelled" },
    });
    await expect(duplicate).resolves.toMatchObject({
      kind: "accepted",
      receipt: { outcome: "cancelled" },
    });
    // Only the single cancelled receipt is journaled, not a second completion.
    expect(actionReceiptCount(journal)).toBe(1);
  });

  it("reconstructs action idempotency receipts after a service restart", async () => {
    const first = createActionService();
    const request = actionRequest({ command: "canvas.open-thread", threadRef: "opaque:reconnect" });
    const accepted = await first.service.executeAction(request, chatContext, activeProject);
    expect(accepted.kind).toBe("accepted");
    const restarted = new CanvasService(
      {
        projection: first.projection,
        eventStore: first.eventStore,
        uuid: () => "cccccccc-cccc-4ccc-8ccc-000000000001",
        clock: () => later as never,
      },
      { authorize: () => true },
    );
    const replayed = await restarted.executeAction(request, chatContext, activeProject);
    expect(replayed).toEqual(accepted);
    // The rebuilt receipt is served from the journal without a second append.
    expect(actionReceiptCount(first.journal)).toBe(1);
  });

  it("denies an action whose claimed workspace differs from the host-resolved scope", async () => {
    const { service, journal } = createActionService({
      resolveWorkspace: () => ({
        kind: "work-root",
        projectId: ids.project as never,
        rootId: ids.thread as never,
      }),
    });

    const result = await service.executeAction(
      actionRequest({ command: "canvas.open-source", sourceId: ids.source }),
      chatContext,
      activeProject,
    );

    expect(result).toMatchObject({ kind: "denied", denialCode: "scope-mismatch" });
    expect(actionReceiptCount(journal)).toBe(0);
  });

  it("denies an action when the host cannot resolve the Canvas workspace", async () => {
    const { service, journal } = createActionService({ resolveWorkspace: () => undefined });

    const result = await service.executeAction(
      actionRequest({ command: "canvas.open-source", sourceId: ids.source }),
      chatContext,
      activeProject,
    );

    expect(result).toMatchObject({ kind: "denied", denialCode: "scope-mismatch" });
    expect(actionReceiptCount(journal)).toBe(0);
  });
});

describe("CanvasService published workspace scope", () => {
  it("keeps a Code card readable without borrowing a different Project's checkout", () => {
    const original = version({
      definition: { ...definition, provenance: { ...provenance, mode: "code" } },
    });
    let workspace: CanvasWorkspaceScope | undefined;
    const { service } = createService(undefined, undefined, original, () => workspace);
    const cards = () =>
      service.threadReferenceCards({ mode: "code", projectId: ids.project, threadId: ids.thread });
    const history = cards();
    expect(history).toMatchObject([
      { canvasId, originThreadId: ids.thread, scope: { workspace: { projectId: ids.project } } },
    ]);
    workspace = decodeCanvasWorkspaceScope({
      kind: "code-worktree",
      projectId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      repositoryId: `repo_${"b".repeat(64)}`,
      bindingRevisionId: ids.request,
      checkoutId: ids.source,
      verified: true,
    });
    expect(cards()).toEqual(history);
  });

  it("publishes the host-resolved workspace on a ready read", () => {
    const workspace = {
      kind: "work-root",
      projectId: ids.project as never,
      rootId: ids.thread as never,
    } as const;
    const { service } = createActionService({ resolveWorkspace: () => workspace });

    const outcome = service.get(canvasId, chatContext, activeProject);

    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    // The client echoes this scope back; it never derives one of its own.
    expect(outcome.workspace).toEqual(workspace);
  });

  it("publishes no workspace when the host cannot resolve one", () => {
    const { service } = createActionService({ resolveWorkspace: () => undefined });

    const outcome = service.get(canvasId, chatContext, activeProject);

    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.workspace).toBeUndefined();
  });

  it("publishes the skills the host says may present this Canvas", () => {
    const options = [
      {
        skill: { qualifiedId: `agents-skills-directory:project:review:sha256:${"0".repeat(64)}` },
        displayName: "Review",
      },
    ] as never;
    const { service } = createActionService({
      resolveWorkspace: () => ({ kind: "chat-virtual", projectId: null }),
      listRefreshSkills: () => options,
    });

    const outcome = service.get(canvasId, chatContext, activeProject);

    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.refreshSkills).toEqual(options);
  });

  it("publishes no skills when the workspace scope is unresolved", () => {
    const listRefreshSkills = vi.fn(() => [] as never);
    const { service } = createActionService({
      resolveWorkspace: () => undefined,
      listRefreshSkills,
    });

    const outcome = service.get(canvasId, chatContext, activeProject);

    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.refreshSkills).toBeUndefined();
    // Skill eligibility is scoped by the workspace, so an unresolved scope must
    // not be answered with an unscoped list.
    expect(listRefreshSkills).not.toHaveBeenCalled();
  });
});

describe("CanvasService adopting a version another computer wrote", () => {
  const synced = "aaaaaaaa-0000-4000-8000-000000000001";
  const syncedVersion = "aaaaaaaa-0000-4000-8000-000000000002";
  const theirs = {
    ...definition,
    title: "Written elsewhere",
    provenance: {
      ...provenance,
      hostId: "cccccccc-0000-4000-8000-000000000001",
      projectId: "cccccccc-0000-4000-8000-000000000002",
      threadId: "cccccccc-0000-4000-8000-000000000003",
    },
  } as never;

  it("binds a first version to the thread and Project here, never the other computer's", () => {
    const { service, projection } = createService();
    const adopted = service.adoptVersion(
      {
        canvasId: decodeCanvasId(synced),
        versionId: syncedVersion as never,
        content: theirs,
        createdAt: now as never,
      },
      { mode: "chat", projectId: ids.project, originThreadId: ids.thread },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(adopted.kind).toBe("adopted");
    const held = projection.getById(decodeCanvasId(synced))?.currentVersion;
    expect(String(held?.versionId)).toBe(syncedVersion);
    expect(held?.definition.title).toBe("Written elsewhere");
    expect(held?.definition.provenance).toMatchObject({
      hostId: "local",
      projectId: ids.project,
      threadId: ids.thread,
    });
  });

  it("refuses a first version for a Project of another mode, an archived one, or no thread", () => {
    const { service, projection } = createService();
    const adopt = (
      context: Parameters<CanvasService["adoptVersion"]>[1],
      project: Parameters<CanvasService["adoptVersion"]>[2],
    ) =>
      service.adoptVersion(
        {
          canvasId: decodeCanvasId(synced),
          versionId: syncedVersion as never,
          content: theirs,
          createdAt: now as never,
        },
        context,
        project,
      ).kind;
    const thread = { mode: "chat", projectId: ids.project, originThreadId: ids.thread } as const;
    expect(adopt(thread, { id: ids.project, type: "work", lifecycle: "active" })).toBe("denied");
    expect(adopt(thread, { id: ids.project, type: "chat", lifecycle: "archived" })).toBe("denied");
    expect(
      adopt(
        { mode: "chat", projectId: ids.project },
        { id: ids.project, type: "chat", lifecycle: "active" },
      ),
    ).toBe("denied");
    expect(projection.getById(decodeCanvasId(synced))).toBeUndefined();
  });

  it("appends a later version on the thread the Canvas is already bound to", () => {
    const { service, projection } = createService();
    const adopted = service.adoptVersion(
      {
        canvasId,
        versionId: ids.version2 as never,
        content: theirs,
        createdAt: later as never,
      },
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(adopted.kind).toBe("adopted");
    const head = projection.getById(canvasId)?.currentVersion;
    expect(head?.sequence).toBe(2);
    expect(String(head?.definition.provenance.threadId)).toBe(ids.thread);
    expect(String(head?.definition.provenance.projectId)).toBe(ids.project);
  });

  const earlier = CANVAS_SCHEMA_VERSION - 1;
  /** The same document as a computer wrote it under another schema version. */
  const writtenUnder = (schemaVersion: number) => ({
    ...definition,
    schemaVersion,
    title: "Written elsewhere",
    blocks: definition.blocks.map((block) => ({ ...block, schemaVersion })),
  });

  it("opens a first version at the schema version it was written under", () => {
    const { service, projection } = createService();
    const adopted = service.adoptVersion(
      {
        canvasId: decodeCanvasId(synced),
        versionId: syncedVersion as never,
        content: writtenUnder(earlier) as never,
        createdAt: now as never,
      },
      { mode: "chat", projectId: ids.project, originThreadId: ids.thread },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );
    expect(adopted.kind).toBe("adopted");
    const held = projection.getById(decodeCanvasId(synced))?.currentVersion;
    expect(held?.schemaVersion).toBe(earlier);
    expect(held?.definition.schemaVersion).toBe(earlier);
  });

  it("follows a head with a version written under its schema version or a later one, never an earlier one", () => {
    const { service, projection } = createService(
      undefined,
      undefined,
      version({ schemaVersion: earlier, definition: writtenUnder(earlier) }),
    );
    const adopt = (versionId: string, schemaVersion: number) =>
      service.adoptVersion(
        {
          canvasId,
          versionId: versionId as never,
          content: writtenUnder(schemaVersion) as never,
          createdAt: later as never,
        },
        { mode: "chat", projectId: ids.project },
        { id: ids.project, type: "chat", lifecycle: "active" },
      ).kind;

    expect(adopt(ids.version2, earlier)).toBe("adopted");
    expect(adopt("33333333-3333-4333-8333-333333333334", CANVAS_SCHEMA_VERSION)).toBe("adopted");
    expect(adopt("33333333-3333-4333-8333-333333333335", earlier)).toBe("denied");
    const head = projection.getById(canvasId)?.currentVersion;
    expect(head?.sequence).toBe(3);
    expect(head?.schemaVersion).toBe(CANVAS_SCHEMA_VERSION);
    expect(head?.definition.schemaVersion).toBe(CANVAS_SCHEMA_VERSION);
  });
});

describe("CanvasService carrying a Canvas in with a moved thread", () => {
  const carried = decodeCanvasId("aaaaaaaa-0000-4000-8000-000000000010");
  const movedThread = "aaaaaaaa-0000-4000-8000-000000000011";
  const newVersions = [
    "aaaaaaaa-0000-4000-8000-000000000012",
    "aaaaaaaa-0000-4000-8000-000000000013",
  ];
  const elsewhere = {
    ...provenance,
    hostId: "cccccccc-0000-4000-8000-000000000001",
    projectId: null,
    threadId: "cccccccc-0000-4000-8000-000000000003",
  };
  const sourceVersions = [
    version({ definition: { ...definition, title: "First", provenance: elsewhere } }),
    version({
      versionId: ids.version2,
      sequence: 2,
      createdAt: later,
      definition: { ...definition, title: "Second", provenance: elsewhere },
    }),
  ];

  it("records every version in order under new ids, bound to the moved thread here, once", () => {
    const { service, projection } = createService();
    const carry = () =>
      service.carryMovedCanvas({
        canvasId: carried,
        versions: sourceVersions.map((source, index) => ({
          versionId: newVersions[index] as never,
          source,
        })),
        provenance: { hostId: "local" as never, projectId: null, threadId: movedThread },
        carriesOutsideContent: false,
      });
    carry();
    // A finish asked again after a lost answer carries the same Canvas again.
    carry();

    const entry = projection.getById(carried);
    expect(entry?.versions.map((held) => [String(held.versionId), held.definition.title])).toEqual([
      [newVersions[0], "First"],
      [newVersions[1], "Second"],
    ]);
    expect(entry?.currentVersion.definition.provenance).toMatchObject({
      hostId: "local",
      projectId: null,
      threadId: movedThread,
    });
    expect(
      projection.byThread({ projectId: null, threadId: movedThread, mode: "chat" }),
    ).toHaveLength(1);
  });
});

describe("CanvasService when the Canvas cannot be checked for outside content", () => {
  const tryAgain = expect.stringContaining("Try again");
  const unreadable = () => new CanvasEventStoreError("unreadable-mark", "Try again.");

  it("refuses a revise instead of throwing", () => {
    const { service, eventStore, projection } = createService();
    vi.spyOn(eventStore, "appendVersion").mockImplementation(() => {
      throw unreadable();
    });

    const result = service.revise(
      reviseRequest(),
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );

    expect(result).toMatchObject({ kind: "denied", denialCode: "unavailable", message: tryAgain });
    expect(projection.getById(canvasId)?.currentVersion.sequence).toBe(1);
  });

  it("refuses a board drag instead of throwing", () => {
    const { service, eventStore } = createService(
      undefined,
      undefined,
      version({ definition: diagramDefinition }),
    );
    vi.spyOn(eventStore, "appendVersion").mockImplementation(() => {
      throw unreadable();
    });

    expect(
      service.reviseDiagramLayout(layoutReviseCommand(), boardContext, boardProject),
    ).toMatchObject({ kind: "denied", denialCode: "unavailable", message: tryAgain });
  });

  it("refuses a refresh without calling it a race", async () => {
    const source = {
      sourceId: "99999999-9999-4999-8999-999999999999",
      kind: "artifact",
      hostId: "local",
      projectId: ids.project,
      opaqueRef: "artifact:unreadable",
      displayName: "Unreadable source",
    };
    const current = version({ definition: { ...definition, sourceManifest: [source] } });
    const { service, eventStore } = createService(
      openConnection(),
      (resolved) => ({
        sourceId: resolved.sourceId,
        status: "ready",
        refreshedDefinition: current.definition,
      }),
      current,
    );
    vi.spyOn(eventStore, "appendVersion").mockImplementation(() => {
      throw unreadable();
    });

    const result = await service.refresh(
      {
        ...refreshRequest(),
        recipe: { ...refreshRequest().recipe, sourceManifest: [source] },
      },
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );

    expect(result).toMatchObject({ kind: "denied", denialCode: "unavailable", message: tryAgain });
  });

  it("refuses an adopted version and says to try again", () => {
    const { service, eventStore } = createService();
    vi.spyOn(eventStore, "appendVersion").mockImplementation(() => {
      throw unreadable();
    });

    const adopted = service.adoptVersion(
      {
        canvasId,
        versionId: ids.version2 as never,
        content: definition as never,
        createdAt: later as never,
      },
      { mode: "chat", projectId: ids.project },
      { id: ids.project, type: "chat", lifecycle: "active" },
    );

    expect(adopted).toMatchObject({ kind: "denied", message: tryAgain });
  });
});
