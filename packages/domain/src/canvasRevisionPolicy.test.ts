import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  decodeCanvasDefinition,
  decodeCanvasId,
  decodeCanvasVersion,
} from "@octant/contracts/canvas";
import {
  admitCanvasRevise,
  admitCanvasVersionRestore,
  applyAuthoredRevision,
  applyPromptRefinement,
  buildRevisionVersion,
  clampRevisionProvenance,
  CanvasRevisionPolicyRejected,
  computeCanvasCheckpointDiff,
  listCanvasVersionHistory,
  previewCanvasRestoreConflicts,
  projectVersionHistoryEntry,
} from "./canvasRevisionPolicy";
import { canvasLookDesignSystem } from "./canvasLooks";

const ids = {
  canvas: "11111111-1111-4111-8111-111111111111",
  version: "22222222-2222-4222-8222-222222222222",
  version2: "33333333-3333-4333-8333-333333333333",
  request: "44444444-4444-4444-8444-444444444444",
  receipt: "55555555-5555-4555-8555-555555555555",
  thread: "66666666-6666-4666-8666-666666666666",
  provider: "77777777-7777-4777-8777-777777777777",
  actor: "88888888-8888-4888-8888-888888888888",
  source: "99999999-9999-4999-8999-999999999999",
  project: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
} as const;

const now = "2026-08-01T21:00:00.000Z";
const later = "2026-08-01T21:01:00.000Z";
const canvasId = decodeCanvasId(ids.canvas);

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
  title: "Quarterly summary",
  provenance,
  sourceManifest: [],
  blocks: [
    {
      blockId: "block-1",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "heading",
      level: 1,
      text: "A bounded artifact",
    },
  ],
} as const;

function version(overrides: Record<string, unknown> = {}) {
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

describe("canvasRevisionPolicy", () => {
  it("admits a revise request and builds the next immutable version", () => {
    const current = version();
    const result = admitCanvasRevise({
      request: reviseRequest(),
      current,
      receiptId: ids.receipt,
      nextVersionId: ids.version2,
      now: later as never,
    });
    expect(result.next.sequence).toBe(2);
    expect(result.next.versionId).toBe(ids.version2);
    expect(result.receipt.outcome).toBe("ready");
    expect(result.next.definition.blocks.some((block) => block.kind === "callout")).toBe(true);
  });

  it("lets an author turn a document from an older version into a design, and says why a bad frame is refused", () => {
    // A head written by an earlier runtime declares that version on its
    // envelope as well as its definition.
    const older = version({
      schemaVersion: 4,
      definition: {
        ...definition,
        schemaVersion: 4,
        blocks: [{ ...definition.blocks[0], schemaVersion: 4 }],
      },
    });
    const design = (html: string) => ({
      blockId: "screens",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design" as const,
      title: "Screens",
      size: "phone" as const,
      frames: [{ frameId: "home", title: "Home", html }],
    });
    const admit = (html: string) =>
      admitCanvasRevise({
        request: reviseRequest(),
        current: older,
        receiptId: ids.receipt,
        nextVersionId: ids.version2,
        now: later as never,
        blocks: [design(html)] as never,
      });

    expect(admit("<h1>Home</h1>").next).toMatchObject({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      definition: { schemaVersion: CANVAS_SCHEMA_VERSION, blocks: [{ kind: "design" }] },
    });
    expect(() => admit("<script>go()</script>")).toThrow(
      expect.objectContaining({
        denialCode: "malformed-request",
        message: expect.stringContaining("frame home uses a <script> element"),
      }),
    );
  });

  it("dresses a revision in the look its author chose, brand designs too, as one version", () => {
    const look = canvasLookDesignSystem("stage", "dark")!;
    const slide = {
      blockId: "slide",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design" as const,
      title: "Slide",
      size: "slide" as const,
      theme: "brand" as const,
      brand: { "color-primary": "#000000" },
      frames: [{ frameId: "one", title: "One", html: "<h1>One</h1>" }],
    };
    const result = admitCanvasRevise({
      request: reviseRequest(),
      current: version(),
      receiptId: ids.receipt,
      nextVersionId: ids.version2,
      now: later as never,
      blocks: [slide] as never,
      designSystem: look,
    });
    expect(result.next.sequence).toBe(2);
    expect(result.next.definition.designSystem).toEqual(look);
    expect(result.next.definition.blocks[0]).toMatchObject({ brand: look.brand });
  });

  it("sets a document's header and page setup, carries it through later revisions, and clears it", () => {
    const setup = {
      subtitle: "What changed",
      date: "2026-10-04",
      page: { size: "a4" as const, pageNumbers: true as const },
    };
    const set = admitCanvasRevise({
      request: reviseRequest(),
      current: version(),
      receiptId: ids.receipt,
      nextVersionId: ids.version2,
      now: later as never,
      document: setup,
    });
    expect(set.next.definition.document).toEqual(setup);
    expect(set.next.definition.schemaVersion).toBe(CANVAS_SCHEMA_VERSION);

    const revision = {
      canvasId,
      prompt: "Tighten the summary.",
      actor: set.next.createdBy,
      providerInstanceId: set.next.definition.provenance.providerInstanceId,
      modelId: "octant-revise-model" as never,
      createdAt: later as never,
      blocks: set.next.definition.blocks,
    };
    // A later revision that rewrites the blocks keeps the setup.
    const rewritten = buildRevisionVersion({
      ...revision,
      current: set.next,
      nextVersionId: "33333333-3333-4333-8333-333333333334" as never,
    });
    expect(rewritten.definition.document).toEqual(setup);

    // An empty setup takes it away.
    const cleared = buildRevisionVersion({
      ...revision,
      current: rewritten,
      nextVersionId: "33333333-3333-4333-8333-333333333335" as never,
      document: {},
    });
    expect(cleared.definition).not.toHaveProperty("document");
  });

  it("rejects stale expected sequence during admission", () => {
    const current = version();
    try {
      admitCanvasRevise({
        request: reviseRequest(2),
        current,
        receiptId: ids.receipt,
        nextVersionId: ids.version2,
        now: later as never,
      });
      expect.fail("expected stale-version rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(CanvasRevisionPolicyRejected);
      if (error instanceof CanvasRevisionPolicyRejected) {
        expect(error.denialCode).toBe("stale-version");
      }
    }
  });

  it("clamps provenance to the owning thread while recording revision metadata", () => {
    const current = version();
    const clamped = clampRevisionProvenance({
      current: current.definition,
      actor: current.createdBy,
      providerInstanceId: current.definition.provenance.providerInstanceId,
      modelId: "octant-revise-model" as never,
      createdAt: later as never,
    });
    expect(clamped.provenance.threadId).toBe(ids.thread);
    expect(clamped.provenance.modelId).toBe("octant-revise-model");
    expect(clamped.provenance.createdAt).toBe(later);
  });

  it("applies deterministic prompt refinement as a bounded callout block", () => {
    const refined = applyPromptRefinement(version().definition, "Add a summary section");
    const callout = refined.blocks.find((block) => block.kind === "callout");
    expect(callout).toMatchObject({
      kind: "callout",
      title: "Revision",
      text: "Add a summary section",
    });
  });

  it("lists opaque version history without definition bodies", () => {
    const v1 = version();
    const v2 = buildRevisionVersion({
      canvasId,
      current: v1,
      nextVersionId: ids.version2 as never,
      prompt: "Add a summary section",
      actor: v1.createdBy,
      providerInstanceId: v1.definition.provenance.providerInstanceId,
      modelId: "octant-revise-model" as never,
      createdAt: later as never,
    });
    const history = listCanvasVersionHistory(
      canvasId,
      [v1, v2],
      new Map([[ids.version2, "Add a summary section"]]),
    );
    expect(history.entries).toHaveLength(2);
    expect(history.currentVersionId).toBe(ids.version2);
    expect(history.entries[1]?.promptSummary).toBe("Add a summary section");
    expect(projectVersionHistoryEntry(v2, "prompt")).toMatchObject({
      sequence: 2,
      title: "Quarterly summary",
    });
  });

  it("takes an author's document as the revision rather than noting the prompt", () => {
    const v1 = version();
    const authored = buildRevisionVersion({
      canvasId,
      current: v1,
      nextVersionId: ids.version2 as never,
      prompt: "Add the journal to the picture.",
      actor: v1.createdBy,
      providerInstanceId: v1.definition.provenance.providerInstanceId,
      modelId: "octant-revise-model" as never,
      createdAt: later as never,
      blocks: [
        {
          blockId: "authored-diagram" as never,
          schemaVersion: 1 as never,
          kind: "diagram",
          nodes: [
            { nodeId: "server" as never, label: "Server" },
            { nodeId: "journal" as never, label: "Event journal" },
          ],
          edges: [
            { edgeId: "appends" as never, source: "server" as never, target: "journal" as never },
          ],
        },
      ] as never,
    });

    expect(authored.definition.blocks.map((block) => block.kind)).toEqual(["diagram"]);
    // The prompt asked for the drawing; it does not become part of it.
    expect(JSON.stringify(authored.definition.blocks)).not.toContain(
      "Add the journal to the picture.",
    );
  });

  it("refuses an unacknowledged restore when later edits conflict, and appends a restore-point version once acknowledged", () => {
    const v1 = version();
    const v2 = buildRevisionVersion({
      canvasId,
      current: v1,
      nextVersionId: ids.version2 as never,
      prompt: "Agent updates summary",
      actor: { kind: "agent", actorId: ids.actor as never },
      providerInstanceId: v1.definition.provenance.providerInstanceId,
      modelId: "octant-revise-model" as never,
      createdAt: later as never,
      blocks: [
        {
          ...v1.definition.blocks[0]!,
          text: "Agent heading",
        } as never,
        {
          blockId: "agent-note" as never,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "rich-text",
          text: "Added by agent turn",
        } as never,
      ],
      checkpoint: {
        kind: "agent-turn",
        turnId: "turn-1",
        touchedBlockIds: [v1.definition.blocks[0]!.blockId, "agent-note" as never],
      },
    });
    const v3Id = "33333333-3333-4333-8333-333333333334";
    const v3 = buildRevisionVersion({
      canvasId,
      current: v2,
      nextVersionId: v3Id as never,
      prompt: "Manual polish",
      actor: v1.createdBy,
      providerInstanceId: v1.definition.provenance.providerInstanceId,
      modelId: "octant-revise-model" as never,
      createdAt: "2026-08-01T21:10:00.000Z" as never,
      blocks: [
        {
          ...v2.definition.blocks[0]!,
          text: "Manual heading edit",
        } as never,
        v2.definition.blocks[1]!,
      ],
      checkpoint: {
        kind: "manual-edit",
        touchedBlockIds: [v1.definition.blocks[0]!.blockId],
      },
    });

    expect(computeCanvasCheckpointDiff(v1.definition, v2.definition).touchedBlockIds).toContain(
      "agent-note",
    );

    const conflicts = previewCanvasRestoreConflicts({
      versions: [v1, v2, v3],
      targetVersionId: v2.versionId,
      scope: { kind: "agent-turn", turnId: "turn-1" },
    });
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.modifiedAtSequence).toBe(3);
    // Said by the name a reader knows, never by the block's id.
    expect(conflicts[0]?.reason).toMatch(/, changed in version 3$/);
    expect(conflicts[0]?.reason).not.toContain(String(conflicts[0]?.blockId));

    const refused = admitCanvasVersionRestore({
      command: {
        kind: "canvas-version-restore",
        canvasId: ids.canvas,
        versionId: "33333333-3333-4333-8333-333333333335",
        targetVersionId: ids.version2,
        scope: { kind: "agent-turn", turnId: "turn-1" },
        expectedSequence: 3,
        acknowledgeConflicts: false,
        actor: v1.createdBy,
        issuedAt: "2026-08-01T21:15:00.000Z",
      },
      versions: [v1, v2, v3],
      now: "2026-08-01T21:15:00.000Z" as never,
    });
    expect(refused.kind).toBe("rejected");
    if (refused.kind === "rejected") {
      expect(refused.code).toBe("restore-conflicts");
      expect(refused.conflicts).toHaveLength(1);
    }

    const accepted = admitCanvasVersionRestore({
      command: {
        kind: "canvas-version-restore",
        canvasId: ids.canvas,
        versionId: "33333333-3333-4333-8333-333333333335",
        targetVersionId: ids.version2,
        scope: { kind: "agent-turn", turnId: "turn-1" },
        expectedSequence: 3,
        acknowledgeConflicts: true,
        actor: v1.createdBy,
        issuedAt: "2026-08-01T21:15:00.000Z",
      },
      versions: [v1, v2, v3],
      now: "2026-08-01T21:15:00.000Z" as never,
    });
    expect(accepted.kind).toBe("accepted");
    if (accepted.kind === "accepted") {
      expect(accepted.next.sequence).toBe(4);
      expect(accepted.next.checkpoint?.kind).toBe("restore-point");
      expect(accepted.next.checkpoint?.restoredFromSequence).toBe(1);
      expect(accepted.next.definition.blocks.map((b) => String(b.blockId))).toEqual([
        String(v1.definition.blocks[0]!.blockId),
      ]);
    }
  });

  it("clears optional designSystem and directions absent from a restored whole version", () => {
    const v1 = version();
    const v2 = decodeCanvasVersion({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      canvasId: ids.canvas,
      versionId: ids.version2,
      sequence: 2,
      definition: {
        ...definition,
        title: "Updated with design system",
        document: { subtitle: "Later" },
        designSystem: {
          name: "Acme",
          brand: { "color-accent": "#2563eb" },
        },
        directions: [
          {
            directionId: "dir-1",
            name: "Option A",
            status: "active",
            origin: {
              versionId: ids.version,
              sequence: 1,
              blockId: "block-1",
            },
            blockIds: ["block-1"],
            createdAt: later,
          },
        ],
      },
      createdBy: provenance.actor,
      createdAt: later,
    });

    const restored = admitCanvasVersionRestore({
      command: {
        kind: "canvas-version-restore",
        canvasId: ids.canvas,
        versionId: "33333333-3333-4333-8333-333333333336",
        targetVersionId: ids.version,
        scope: { kind: "whole-version" },
        expectedSequence: 2,
        acknowledgeConflicts: true,
        actor: v1.createdBy,
        issuedAt: "2026-08-01T21:20:00.000Z",
      },
      versions: [v1, v2],
      now: "2026-08-01T21:20:00.000Z" as never,
    });

    expect(restored.kind).toBe("accepted");
    if (restored.kind === "accepted") {
      expect(restored.next.definition.title).toBe(v1.definition.title);
      expect(restored.next.definition.designSystem).toBeUndefined();
      expect(restored.next.definition.directions).toBeUndefined();
      expect(restored.next.definition.document).toBeUndefined();
    }
  });
});

describe("an authored revision of an older Canvas", () => {
  const older = decodeCanvasDefinition({
    ...definition,
    schemaVersion: 35,
    blocks: [
      {
        blockId: "intro",
        schemaVersion: 35,
        kind: "rich-text",
        text: "See [above](#block-gone) and [a file](octant:file/notes).",
      },
    ],
  });
  const written = (text: string) =>
    decodeCanvasBlock({
      blockId: "added",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "rich-text",
      text,
    });

  it("keeps the links of the blocks it leaves as they were written", () => {
    const revised = applyAuthoredRevision(older, [
      ...older.blocks,
      written("See [the introduction](#block-intro)."),
    ]);
    expect(revised.schemaVersion).toBe(CANVAS_SCHEMA_VERSION);
    expect(revised.blocks.map((block) => block.schemaVersion)).toEqual([35, CANVAS_SCHEMA_VERSION]);
  });

  it("holds a block written at the current version to the links it makes", () => {
    expect(() =>
      applyAuthoredRevision(older, [...older.blocks, written("See [below](#block-missing).")]),
    ).toThrow(/block-missing/u);
    // A file of the Project is named from this version, but never by a path
    // that leaves the Project's folder.
    expect(() =>
      applyAuthoredRevision(older, [
        ...older.blocks,
        written("See [a file](octant:file/../notes)."),
      ]),
    ).toThrow(/writes octant:file\/\.\.\/notes/u);
  });
});
