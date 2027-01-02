import type { ThreadRoute } from "@octant/contracts/thread-route";
import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import { decodeCanvasCreateResult } from "@octant/contracts/canvas-cards";
import { CANVAS_SCHEMA_VERSION } from "@octant/contracts/canvas";
import { decodeHostId } from "@octant/contracts/host";
import { HOST_EXPORT_MAX_PAGE_ITEMS, type HostExportPage } from "@octant/contracts/host-export";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import {
  decodePersonMemoryEntry,
  PERSON_MEMORY_ENTRY_MAX_CHARACTERS,
  PERSON_MEMORY_TITLE_MAX_CHARACTERS,
} from "@octant/contracts/person-memory";
import { decodeProjectId } from "@octant/contracts/projects";
import { decodeReviewFlowsDocument } from "@octant/contracts/review-flows";
import { ThreadPurgeTombstone } from "@octant/contracts/thread-retention";
import {
  decodeCodeOperationId,
  decodeThreadId,
  decodeEventActor,
  decodeWindowId,
} from "@octant/contracts";
import { decodeCodeOperationEvent } from "@octant/contracts/code-operation-events";
import { decodeProviderInstanceId, decodeProviderModelId } from "@octant/contracts/providers";
import {
  assembleHostExportBundle,
  buildThreadExportBundle,
  encodeHostExportPage,
  pageHostExportSlice,
  transcriptWithCounts,
  type ThreadExportSource,
} from "@octant/domain";
import { Effect, Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { plainFolderCheckoutIdentity } from "./checkout/codeCheckoutRootResolver";
import { CodeEvidenceStore } from "./checkout/codeEvidenceStore";
import { CodeOperationEventStore } from "./checkout/codeOperationEventStore";
import {
  createLiveHostExportService,
  HostExportService,
  type HostExportServiceOptions,
} from "./hostExportService";
import { Journal } from "./persistence/journal";
import { applyMigrations, MIGRATIONS } from "./persistence/migrations";
import { makePersistenceLive } from "./persistence/persistenceService";
import { createPhase1RuntimeRegistries } from "./persistence/runtimeRegistry";
import { openSqlite } from "./persistence/sqlitePort";
import { holdSecretValue, noteIssuedSecret } from "./process/secretRedaction";
import { startOctantServer } from "./server";
import { ThreadExportService } from "./threadExportService";

const now = "2026-08-19T12:00:00.000Z";
const generatedAt = decodeUtcTimestamp(now);
const hostId = decodeHostId("local");
const MEMORY_ENTRY = decodePersonMemoryEntry({
  id: "30000000-0000-4000-8000-000000000001",
  kind: "preference",
  content: "Prefers short answers.",
  sources: [
    {
      mode: "chat",
      threadId: "10000000-0000-4000-8000-0000000000c1",
      title: "Tidy the README",
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      endedAt: "2026-08-19T11:00:00.000Z",
    },
  ],
  createdAt: "2026-08-19T11:00:00.000Z",
  updatedAt: "2026-08-19T11:00:00.000Z",
});
const windowId = decodeWindowId("70000000-0000-4000-8000-000000000002");
const projectId = decodeProjectId("20000000-0000-4000-8000-000000000001");
const SEEDED_CREDENTIAL = "seeded-credential-do-not-export";

const THREADS = {
  chat: ["00000000-0000-4000-8000-000000000901", "00000000-0000-4000-8000-000000000902"],
  work: ["00000000-0000-4000-8000-000000000903"],
  code: ["00000000-0000-4000-8000-000000000904"],
} as const;

/** A Canvas a text thread owns outside every Project, as the live wiring lists it. */
const THREAD_OWNED_CANVAS = {
  canvasId: "11111111-1111-4111-8111-111111111112",
  projectId: null,
  mode: "chat",
  title: "Memo",
  updatedAt: now,
  definition: {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Memo",
    provenance: {
      mode: "chat",
      hostId: "local",
      projectId: null,
      threadId: THREADS.chat[0],
      actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      createdAt: now,
    },
    sourceManifest: [],
    blocks: [
      {
        blockId: "block-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "heading",
        level: 1,
        text: "Memo",
      },
    ],
  },
};

/** One kept tool-call record, as the thread export carries it. */
const TOOL_CALL = {
  turnId: "40000000-0000-4000-8000-0000000000a1",
  toolCallId: "call-1",
  toolName: "run-command",
  input: { text: '{"command":"ls -la"}', truncated: false },
  output: { text: "README.md", truncated: true },
  recordedAt: now,
};

function bundleFor(
  mode: ThreadRoute,
  threadId: string,
  toolCalls?: ThreadExportSource["toolCalls"],
) {
  const source: ThreadExportSource = {
    threadId,
    mode,
    title: `${mode} thread`,
    hostId,
    projectId,
    version: 1,
    sequence: 1,
    generatedAt,
    providerInstanceId: decodeProviderInstanceId("10000000-0000-4000-8000-000000000001"),
    modelId: decodeProviderModelId("model-a"),
    createdAt: generatedAt,
    updatedAt: generatedAt,
    transcript: transcriptWithCounts(
      [{ role: "user", text: "hello", occurredAt: generatedAt, status: "completed" }],
      0,
    ),
    artifacts: [],
    attachments: [],
    citations: [],
    omissions: [],
    ...(toolCalls === undefined ? {} : { toolCalls }),
  };
  return buildThreadExportBundle(source);
}

function service(
  overrides: {
    readonly pageSize?: number;
    readonly observeResident?: (section: string, count: number) => void;
    readonly exportThread?: HostExportServiceOptions["threads"]["exportThread"];
    readonly listIds?: HostExportServiceOptions["threads"]["listIds"];
    readonly instructions?: HostExportServiceOptions["instructions"];
    readonly projectInstructions?: HostExportServiceOptions["projectInstructions"];
    readonly reviewFlows?: HostExportServiceOptions["reviewFlows"];
    readonly personMemoryEntries?: HostExportServiceOptions["personMemory"]["entries"];
    readonly memorySync?: HostExportServiceOptions["personMemory"]["sync"];
  } = {},
) {
  const limits: number[] = [];
  const listIds = vi.fn<HostExportServiceOptions["threads"]["listIds"]>(
    overrides.listIds ??
      ((input) => {
        limits.push(input.limit);
        return pageHostExportSlice([...THREADS[input.mode]], input.cursor, input.limit);
      }),
  );
  const options: HostExportServiceOptions = {
    hostId,
    clock: () => now,
    ...(overrides.pageSize === undefined ? {} : { pageSize: overrides.pageSize }),
    ...(overrides.observeResident === undefined
      ? {}
      : { observeResident: overrides.observeResident }),
    threads: {
      listIds,
      exportThread:
        overrides.exportThread ??
        (async (_windowId, mode, threadId) => ({
          kind: "exported",
          bundle: bundleFor(mode, threadId),
        })),
    },
    projects: {
      list: ({ cursor, limit }) =>
        pageHostExportSlice(
          [
            {
              projectId,
              name: "Notes",
              type: "work" as const,
              lifecycle: "active" as const,
              canonicalRoot: "/Users/ada/secret",
              apiKey: SEEDED_CREDENTIAL,
            },
          ],
          cursor,
          limit,
        ),
    },
    projectMemory: {
      read: (id) => ({
        projectId: decodeProjectId(id),
        active: [],
        history: [],
      }),
    },
    personMemory: {
      entries: overrides.personMemoryEntries ?? (() => [MEMORY_ENTRY]),
      ...(overrides.memorySync === undefined ? {} : { sync: overrides.memorySync }),
    },
    ...(overrides.instructions === undefined ? {} : { instructions: overrides.instructions }),
    ...(overrides.projectInstructions === undefined
      ? {}
      : { projectInstructions: overrides.projectInstructions }),
    ...(overrides.reviewFlows === undefined ? {} : { reviewFlows: overrides.reviewFlows }),
    canvases: {
      list: ({ cursor, limit }) =>
        pageHostExportSlice(
          [{ canvasId: "canvas", apiKey: SEEDED_CREDENTIAL }, THREAD_OWNED_CANVAS],
          cursor,
          limit,
        ),
    },
    readSettings: () => ({
      textThreadsEnabled: true,
      folderThreadsEnabled: true,
      themeMode: "dark",
      apiKey: SEEDED_CREDENTIAL,
      password: SEEDED_CREDENTIAL,
    }),
    usage: {
      list: () => ({ rows: [], nextAfterSequence: undefined }),
    },
    retention: {
      windows: () => ({ items: [], nextCursor: undefined }),
      tombstones: ({ cursor, limit }) =>
        pageHostExportSlice(
          [
            Schema.decodeUnknownSync(ThreadPurgeTombstone)({
              mode: "chat",
              threadId: THREADS.chat[0],
              purgedAt: now,
            }),
          ],
          cursor,
          limit,
        ),
    },
  };
  return { service: new HostExportService(options), listIds, limits };
}

describe("host export", () => {
  it("refuses a remote principal and a paired device before reading stores", async () => {
    for (const principal of ["remote-device", "paired-device"] as const) {
      const fixture = service();
      const pages = [];
      for await (const page of fixture.service.exportPages({ principal, windowId }))
        pages.push(page);
      expect(pages).toEqual([{ kind: "refused", reason: "local-owner-only" }]);
      expect(fixture.listIds).not.toHaveBeenCalled();
      expect(JSON.stringify(pages)).not.toContain(SEEDED_CREDENTIAL);
    }
  });

  it("exports each applied shared entry once and names computers still waiting", async () => {
    const shared = {
      id: MEMORY_ENTRY.id,
      content: MEMORY_ENTRY.content,
      kind: MEMORY_ENTRY.kind,
      updatedAt: MEMORY_ENTRY.updatedAt,
      revision: 3,
      computers: ["Desktop"],
    };
    const fixture = service({
      pageSize: 1,
      memorySync: () => ({
        role: "primary",
        availableComputers: [],
        enrolledComputers: [],
        entries: [shared],
        revision: 5,
        pending: false,
        pendingErasure: false,
        lastErasureRevision: 4,
        pendingComputers: ["Laptop"],
        atCapacity: false,
        unconfirmedComputers: ["Laptop"],
      }),
    });
    const pages = [];
    for await (const page of fixture.service.exportPages({ principal: "local-window", windowId }))
      pages.push(page);
    expect(assembleHostExportBundle(pages)).toMatchObject({
      kind: "exported",
      bundle: {
        personMemory: [shared],
        personMemorySync: { complete: false, revision: 5, unconfirmedComputers: ["Laptop"] },
      },
    });
    expect(JSON.stringify(pages.filter(({ kind }) => kind === "person-memory"))).not.toContain(
      "Tidy the README",
    );
  });

  it("exports one bundle per projected thread in every mode, carries a text thread's own Canvas whole, and never writes a seeded credential", async () => {
    const resident: number[] = [];
    const fixture = service({
      pageSize: 1,
      observeResident: (section, count) => {
        if (section === "threads") resident.push(count);
      },
    });
    const collected = [];
    for await (const page of fixture.service.exportPages({ principal: "local-window", windowId })) {
      collected.push(page);
    }
    const assembled = assembleHostExportBundle(collected);
    expect(assembled.kind).toBe("exported");
    if (assembled.kind !== "exported") return;
    expect(assembled.bundle.octant.format).toBe("octant.host-export/1");
    expect(assembled.bundle.octant.threadCount).toBe(4);
    expect(assembled.bundle.threads).toHaveLength(4);
    expect(assembled.bundle.threads.map((thread) => thread.octant.mode).sort()).toEqual([
      "chat",
      "chat",
      "code",
      "work",
    ]);
    expect(assembled.bundle.projects).toEqual([
      { projectId, name: "Notes", type: "work", lifecycle: "active" },
    ]);
    // The credential-carrying record is the one omission; the thread-owned
    // Canvas, which names no Project, is carried with its definition.
    expect(assembled.bundle.canvases).toEqual([THREAD_OWNED_CANVAS]);
    // Person memory leaves with its entries and the threads each came from.
    expect(assembled.bundle.personMemory).toEqual([MEMORY_ENTRY]);
    expect(assembled.bundle.retention.tombstones).toHaveLength(1);
    expect(assembled.bundle.omissions.map((omission) => omission.subject)).toContain(
      "unrepresentable-record",
    );
    expect(assembled.bundle.omissions.map((omission) => omission.subject)).toContain("credentials");
    const serialized = JSON.stringify(assembled.bundle);
    expect(serialized).not.toContain(SEEDED_CREDENTIAL);
    expect(serialized).not.toContain("/Users/ada/secret");
    expect(fixture.limits.every((limit) => limit === 1)).toBe(true);
    expect(Math.max(...resident)).toBe(1);
    expect(resident.length).toBe(4);
  });

  it.each([
    ["names the Octant Harness text a person wrote", "Run the tests first.", true],
    ["leaves out an empty Octant Harness text, which an older window refuses", "", false],
  ])("%s", async (_title, harness, named) => {
    const fixture = service({ instructions: () => ({ yours: "Be brief.", harness }) });
    const collected = [];
    for await (const page of fixture.service.exportPages({ principal: "local-window", windowId })) {
      collected.push(page);
    }
    expect(collected.filter((page) => page.kind === "instructions")).toEqual([
      { kind: "instructions", instructions: { yours: "Be brief.", ...(named ? { harness } : {}) } },
    ]);
  });

  it("carries the instructions of more Projects than one page holds, in bounded pages", async () => {
    const written = Array.from({ length: HOST_EXPORT_MAX_PAGE_ITEMS + 6 }, (_, index) => ({
      projectId: decodeProjectId(
        `20000000-0000-4000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
      ),
      instructions: `Rules for Project ${index + 1}.`,
    }));
    const resident: number[] = [];
    const fixture = service({
      projectInstructions: () => written,
      observeResident: (section, count) => {
        if (section === "project-instructions") resident.push(count);
      },
    });
    const collected = [];
    for await (const page of fixture.service.exportPages({ principal: "local-window", windowId })) {
      collected.push(page);
    }

    const assembled = assembleHostExportBundle(collected);
    expect(assembled.kind).toBe("exported");
    if (assembled.kind !== "exported") return;
    expect(assembled.bundle.projectInstructions).toEqual(written);
    expect(resident.length).toBeGreaterThan(1);
    expect(Math.max(...resident)).toBeLessThanOrEqual(HOST_EXPORT_MAX_PAGE_ITEMS);
  });

  it("carries the review flows as one page, with a secret in the person's own words redacted, and none on a host that sends none", async () => {
    const fakeKey = `gh${"p"}_${"x".repeat(32)}`;
    const written = decodeReviewFlowsDocument({
      flows: [
        {
          name: "Security",
          when: "For rights, money or data.",
          default: true,
          steps: [
            [{ kind: "build", modelRole: "deep" }],
            [
              {
                kind: "role-check",
                name: "Diff review",
                modelRole: "slow",
                note: "Read the diff.",
              },
            ],
            [{ kind: "lead-check", name: "Fact check" }],
          ],
        },
      ],
      otherChecks: [{ name: "Need check", when: "When the need is unclear.", modelRole: "task" }],
      bounds: { fixesAfterFailedCheck: 2 },
      useFlowsIn: THREAD_PROTOCOL.everyCheckoutThread,
    });
    const pagesOf = async (fixture: ReturnType<typeof service>) => {
      const collected = [];
      for await (const page of fixture.service.exportPages({
        principal: "local-window",
        windowId,
      })) {
        collected.push(page);
      }
      return collected;
    };

    const pages = await pagesOf(service({ reviewFlows: () => written }));
    expect(pages.filter((page) => page.kind === "review-flows")).toEqual([
      { kind: "review-flows", reviewFlows: written },
    ]);
    const assembled = assembleHostExportBundle(pages);
    expect(assembled.kind).toBe("exported");
    if (assembled.kind !== "exported") return;
    expect(assembled.bundle.reviewFlows).toEqual(written);

    const withSecret = decodeReviewFlowsDocument({
      ...written,
      flows: [{ ...written.flows[0], when: `Use ${fakeKey}` }],
    });
    const redacted = assembleHostExportBundle(
      await pagesOf(service({ reviewFlows: () => withSecret })),
    );
    expect(redacted.kind).toBe("exported");
    expect(JSON.stringify(redacted)).not.toContain(fakeKey);

    const none = await pagesOf(service());
    expect(none.some((page) => page.kind === "review-flows")).toBe(false);
    const without = assembleHostExportBundle(none);
    expect(without.kind === "exported" && "reviewFlows" in without.bundle).toBe(false);
  });

  it("carries each thread's tool-call records in Export my data, as the thread export wrote them", async () => {
    const fixture = service({
      exportThread: async (_windowId, mode, threadId) => ({
        kind: "exported",
        bundle: bundleFor(mode, threadId, mode === "code" ? undefined : [TOOL_CALL as never]),
      }),
    });
    const collected = [];
    for await (const page of fixture.service.exportPages({ principal: "local-window", windowId })) {
      collected.push(page);
    }
    const assembled = assembleHostExportBundle(collected);
    expect(assembled.kind).toBe("exported");
    if (assembled.kind !== "exported") return;
    const byMode = (mode: string) =>
      assembled.bundle.threads.filter((thread) => thread.octant.mode === mode);
    for (const thread of [...byMode("chat"), ...byMode("work")]) {
      expect(thread.evidence.toolCalls).toEqual([TOOL_CALL]);
    }
    // Code keeps no such records, so its bundle names none.
    expect(byMode("code")[0]?.evidence.toolCalls).toBeUndefined();
  });

  it("asks for every thread as a local window, the one export that carries tool-call records", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-host-export-"));
    const connection = openSqlite(join(directory, "events.sqlite3"));
    try {
      applyMigrations(connection, MIGRATIONS, () => now);
      for (const id of THREADS.work)
        connection
          .prepare(`
      INSERT INTO thread_projection (
        stream, thread_id, project_id, lifecycle, schema_version, thread_json,
        aggregate_version, updated_at, last_sequence
      ) VALUES ('thread.folder', ?, ?, 'active', 1, '{}', 1, ?, 1)
    `)
          .run(id, projectId, now);
      const exportThread = vi.fn(
        async (_window: unknown, _actor: unknown, request: { readonly threadId: string }) => ({
          kind: "exported" as const,
          bundle: bundleFor("work", request.threadId, [TOOL_CALL as never]),
        }),
      );
      const live = createLiveHostExportService({
        hostId,
        clock: () => now,
        threads: { exportThread } as never,
        connection,
        listProjects: () => [],
        readProjectMemory: (id) => ({ projectId: decodeProjectId(id), active: [], history: [] }),
        personMemoryEntries: () => [],
        instructions: () => ({ yours: "" }),
        projectInstructions: () => [],
        listCanvases: () => [],
        readSettings: () => ({
          textThreadsEnabled: true,
          folderThreadsEnabled: true,
          themeMode: "dark",
        }),
        listProjectIds: () => [],
      });
      const collected = [];
      for await (const page of live.exportPages({ principal: "local-window", windowId })) {
        collected.push(page);
      }
      const assembled = assembleHostExportBundle(collected);
      expect(assembled.kind).toBe("exported");
      if (assembled.kind !== "exported") return;
      expect(exportThread).toHaveBeenCalledExactlyOnceWith(windowId, "local-window", {
        mode: "work",
        threadId: THREADS.work[0],
      });
      expect(assembled.bundle.threads[0]?.evidence.toolCalls).toEqual([TOOL_CALL]);
    } finally {
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("redacts known key formats, broker-issued values, and held secrets across non-thread export pages", async () => {
    const fakeKey = `gh${"p"}_${"x".repeat(32)}`;
    const issued = `host-export-issued-${"a".repeat(12)}`;
    const held = `host-export-held-${"b".repeat(12)}`;
    noteIssuedSecret(issued);
    const release = holdSecretValue(held);
    try {
      const directory = mkdtempSync(join(tmpdir(), "octant-host-export-redact-"));
      const connection = openSqlite(join(directory, "events.sqlite3"));
      try {
        applyMigrations(connection, MIGRATIONS, () => now);
        const live = createLiveHostExportService({
          hostId,
          clock: () => now,
          threads: {
            exportThread: async () => ({
              kind: "exported" as const,
              bundle: bundleFor("chat", THREADS.chat[0]),
            }),
          } as never,
          connection,
          listProjects: () => [
            {
              projectId,
              name: `App ${fakeKey}`,
              type: "code",
              lifecycle: "active",
            },
          ],
          readProjectMemory: () => ({
            projectId,
            active: [
              {
                id: "50000000-0000-4000-8000-000000000001" as never,
                projectId,
                kind: "fact",
                content: `Use ${issued} and ${held}`,
                provenance: { kind: "user-authored" },
                author: {
                  kind: "local-user",
                  actorId: "00000000-0000-4000-8000-000000000002" as never,
                },
                version: 1 as never,
                createdAt: generatedAt,
                updatedAt: generatedAt,
                status: "active",
              },
            ],
            history: [],
          }),
          personMemoryEntries: () => [
            decodePersonMemoryEntry({
              ...MEMORY_ENTRY,
              content: `Remember ${fakeKey} and ${held}`,
              sources: [
                {
                  ...MEMORY_ENTRY.sources[0],
                  title: `Title ${issued}`,
                },
              ],
            }),
          ],
          instructions: () => ({
            yours: `Always use ${fakeKey}`,
            orchestration: `Coordinate with ${issued}`,
            harness: `Run with ${held}`,
          }),
          projectInstructions: () => [{ projectId, instructions: `Project token ${held}` }],
          listCanvases: () => [
            {
              ...THREAD_OWNED_CANVAS,
              title: `Artifact ${fakeKey}`,
              definition: {
                ...THREAD_OWNED_CANVAS.definition,
                title: `Artifact ${issued}`,
                blocks: [
                  {
                    ...THREAD_OWNED_CANVAS.definition.blocks[0],
                    text: `Secret body ${held} and ${fakeKey}`,
                  },
                ],
              },
            },
          ],
          readSettings: () => ({
            textThreadsEnabled: true,
            folderThreadsEnabled: true,
            themeMode: "dark",
          }),
          listProjectIds: () => [String(projectId)],
        });
        const collected = [];
        for await (const page of live.exportPages({ principal: "local-window", windowId })) {
          collected.push(page);
        }
        const assembled = assembleHostExportBundle(collected);
        expect(assembled.kind).toBe("exported");
        if (assembled.kind !== "exported") return;
        const serialized = JSON.stringify(assembled.bundle);
        expect(serialized).not.toContain(fakeKey);
        expect(serialized).not.toContain(issued);
        expect(serialized).not.toContain(held);
        expect(assembled.bundle.instructions?.harness).toContain("Run with ");
        expect(assembled.bundle.canvases).toHaveLength(1);
        expect(assembled.bundle.projectMemory).toHaveLength(1);
        expect(assembled.bundle.personMemory).toHaveLength(1);
      } finally {
        connection.close();
        rmSync(directory, { recursive: true, force: true });
      }
    } finally {
      release();
    }
  });

  it("bounds redacted person-memory content and source titles to contract limits for both local and synced entries", async () => {
    const shortIssued = "tok9x7q2";
    const shortHeld = "k9#mP2";
    noteIssuedSecret(shortIssued);
    const release = holdSecretValue(shortHeld);
    try {
      // Near-limit local entry: expanding the short secrets to `[redacted secret]`
      // overflows the 400-char content and 200-char title caps, and slicing at 400
      // lands on the space inside `[redacted secret]`.
      const localEntry = decodePersonMemoryEntry({
        ...MEMORY_ENTRY,
        content: `${"a".repeat(389)} ${shortIssued}`,
        sources: [
          {
            ...MEMORY_ENTRY.sources[0],
            title: `${"t".repeat(190)} ${shortHeld}`,
          },
        ],
      });
      const localFixture = service({ personMemoryEntries: () => [localEntry] });
      const localPages = [];
      for await (const page of localFixture.service.exportPages({
        principal: "local-window",
        windowId,
      })) {
        expect(encodeHostExportPage(page).kind).toBe("ok");
        localPages.push(page);
      }
      const localAssembled = assembleHostExportBundle(localPages);
      expect(localAssembled.kind).toBe("exported");
      if (localAssembled.kind !== "exported") return;
      const localSerialized = JSON.stringify(localAssembled.bundle);
      expect(localSerialized).not.toContain(shortIssued);
      expect(localSerialized).not.toContain(shortHeld);
      const exportedLocal = localAssembled.bundle.personMemory?.[0];
      expect(exportedLocal).toBeDefined();
      expect(exportedLocal?.content.length).toBeLessThanOrEqual(PERSON_MEMORY_ENTRY_MAX_CHARACTERS);
      expect(exportedLocal?.content).toBe(exportedLocal?.content.trim());
      if (exportedLocal !== undefined && "sources" in exportedLocal) {
        expect(exportedLocal.sources[0]?.title.length).toBeLessThanOrEqual(
          PERSON_MEMORY_TITLE_MAX_CHARACTERS,
        );
        expect(exportedLocal.sources[0]?.title).toBe(exportedLocal.sources[0]?.title.trim());
      } else {
        expect.unreachable("expected local person-memory entry with sources");
      }

      // Near-limit synced entry: passes through the exact same redaction and bounding.
      const syncedEntry = {
        id: MEMORY_ENTRY.id,
        kind: MEMORY_ENTRY.kind,
        content: `${"s".repeat(389)} ${shortHeld}`,
        updatedAt: MEMORY_ENTRY.updatedAt,
        revision: 4,
        computers: ["Desktop", `Host ${shortIssued}`],
      };
      const syncedFixture = service({
        memorySync: () => ({
          role: "primary",
          availableComputers: [],
          enrolledComputers: [],
          entries: [syncedEntry],
          revision: 6,
          pending: false,
          pendingErasure: false,
          lastErasureRevision: 4,
          pendingComputers: [`Laptop ${shortHeld}`],
          atCapacity: false,
          unconfirmedComputers: [`Laptop ${shortHeld}`],
        }),
      });
      const syncedPages = [];
      for await (const page of syncedFixture.service.exportPages({
        principal: "local-window",
        windowId,
      })) {
        expect(encodeHostExportPage(page).kind).toBe("ok");
        syncedPages.push(page);
      }
      const syncedAssembled = assembleHostExportBundle(syncedPages);
      expect(syncedAssembled.kind).toBe("exported");
      if (syncedAssembled.kind !== "exported") return;
      const syncedSerialized = JSON.stringify(syncedAssembled.bundle);
      expect(syncedSerialized).not.toContain(shortIssued);
      expect(syncedSerialized).not.toContain(shortHeld);
      const exportedSynced = syncedAssembled.bundle.personMemory?.[0];
      expect(exportedSynced).toBeDefined();
      expect(exportedSynced?.content.length).toBeLessThanOrEqual(
        PERSON_MEMORY_ENTRY_MAX_CHARACTERS,
      );
      expect(exportedSynced?.content).toBe(exportedSynced?.content.trim());
    } finally {
      release();
    }
  });
});

describe("live GET /api/host-control/export across multiple and archived Projects", () => {
  const tempDirectories: string[] = [];
  afterEach(() => {
    for (const directory of tempDirectories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  const actor = decodeEventActor({
    kind: "local-user",
    actorId: "00000000-0000-4000-8000-000000000002",
  });
  const bridgeSecret = `${"H".repeat(42)}A`;
  const listenerOrigin = "http://127.0.0.1:13779";

  async function seedMultiProjectHost(
    dataDirectory: string,
    roots: {
      readonly codeA: string;
      readonly codeB: string;
      readonly codeArchived: string;
      readonly workArchived: string;
    },
  ) {
    const ids = {
      provider: "10000000-0000-4000-8000-000000000001",
      session: "10000000-0000-4000-8000-000000000002",
      codeProjectA: "20000000-0000-4000-8000-000000000101",
      codeProjectB: "20000000-0000-4000-8000-000000000102",
      codeProjectArchived: "20000000-0000-4000-8000-000000000103",
      workProjectArchived: "20000000-0000-4000-8000-000000000104",
      unfiledChat: randomUUID(),
      checkoutThreadA: "30000000-0000-4000-8000-000000000201",
      checkoutThreadB: "30000000-0000-4000-8000-000000000202",
      checkoutThreadArchived: "30000000-0000-4000-8000-000000000203",
      folderThreadArchivedProject: "30000000-0000-4000-8000-000000000204",
      windowWithCodeA: "70000000-0000-4000-8000-000000000301",
      windowWithNoCodeProject: "70000000-0000-4000-8000-000000000302",
    } as const;
    const secretInCode = `gh${"p"}_${"c".repeat(32)}`;
    const secretInWork = `gh${"p"}_${"w".repeat(32)}`;

    const connection = openSqlite(join(dataDirectory, "octant.sqlite3"));
    try {
      applyMigrations(connection, MIGRATIONS, () => now);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => now,
      });
      const evidence = new CodeEvidenceStore({ connection, clock: () => now });
      const codeEvents = new CodeOperationEventStore({
        journal,
        uuid: randomUUID,
        clock: () => now,
        actor,
      });

      journal.append({
        aggregate: { aggregateType: "thread.text", aggregateId: ids.unfiledChat },
        expectedVersion: 0,
        events: [
          {
            eventId: randomUUID(),
            eventName: "thread.created@1",
            eventVersion: 1,
            correlationId: randomUUID(),
            actor,
            occurredAt: now,
            payload: {
              kind: "thread-created",
              thread: {
                id: ids.unfiledChat,
                title: "Unfiled discussion",
                lifecycle: "active",
                providerInstanceId: ids.provider,
                modelId: "model-a",
                researchEnabled: false,
                researchRouting: "automatic",
                personalityInstructions: "Be calm.",
                version: 1,
                createdAt: now,
                updatedAt: now,
              },
            },
          },
        ],
      });

      const appendProject = (
        id: string,
        name: string,
        type: "code" | "work",
        canonicalRoot: string,
        lifecycle: "active" | "archived",
        rank: string,
      ) => {
        const bindingRevisionId = randomUUID();
        const created = {
          id,
          name,
          type,
          lifecycle: "active" as const,
          pinned: false,
          rank,
          binding: { canonicalRoot },
          bindingHistory: [
            {
              revisionId: bindingRevisionId,
              revision: 1,
              currentBinding: { canonicalRoot },
              actor,
              changedAt: now,
            },
          ],
          ...(type === "code" ? { codeAccessPersistence: "project-default" as const } : {}),
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
        journal.append({
          aggregate: { aggregateType: "project", aggregateId: id },
          expectedVersion: 0,
          events: [
            {
              eventId: randomUUID(),
              eventName: "project.created@1",
              eventVersion: 1,
              correlationId: randomUUID(),
              actor,
              occurredAt: now,
              payload: { project: created },
            },
          ],
        });
        if (lifecycle === "archived") {
          journal.append({
            aggregate: { aggregateType: "project", aggregateId: id },
            expectedVersion: 1,
            events: [
              {
                eventId: randomUUID(),
                eventName: "project.lifecycle-changed@1",
                eventVersion: 1,
                correlationId: randomUUID(),
                actor,
                occurredAt: now,
                payload: { project: { ...created, lifecycle: "archived", version: 2 } },
              },
            ],
          });
        }
        return bindingRevisionId;
      };

      const appendCheckoutThread = (input: {
        readonly threadId: string;
        readonly projectId: string;
        readonly bindingRevisionId: string;
        readonly title: string;
        readonly promptText: string;
        readonly replyText: string;
        readonly canonicalRoot: string;
      }) => {
        const { checkoutId, repositoryId } = plainFolderCheckoutIdentity(input);
        journal.append({
          aggregate: { aggregateType: "code-checkout", aggregateId: checkoutId },
          expectedVersion: 0,
          events: [
            {
              eventId: randomUUID(),
              eventName: "checkout.observed@1",
              eventVersion: 1,
              correlationId: randomUUID(),
              actor,
              occurredAt: now,
              payload: {
                kind: "checkout-observed",
                checkout: {
                  id: checkoutId,
                  repositoryId,
                  kind: "plain-folder",
                  availability: "available",
                  head: { kind: "none" },
                  observedAt: now,
                },
              },
            },
          ],
        });
        journal.append({
          aggregate: { aggregateType: "thread.checkout", aggregateId: input.threadId },
          expectedVersion: 0,
          events: [
            {
              eventId: randomUUID(),
              eventName: "thread.created@1",
              eventVersion: 1,
              correlationId: randomUUID(),
              actor,
              occurredAt: now,
              payload: {
                kind: "thread-created",
                thread: {
                  id: input.threadId,
                  projectId: input.projectId,
                  bindingRevisionId: input.bindingRevisionId,
                  repositoryId,
                  checkoutId,
                  title: input.title,
                  lifecycle: "active",
                  providerInstanceId: ids.provider,
                  modelId: "model-a",
                  executionPolicy: "approval-gated",
                  permissionPersistence: "current-session",
                  deliveryTarget: {
                    branchIntent: "main",
                    remoteName: "origin",
                    proposedBaseRepository: "octocat/octant",
                    proposedBaseBranch: "main",
                    outcomeKind: "opened-pr",
                    confirmedAt: now,
                  },
                  version: 1,
                  createdAt: now,
                  updatedAt: now,
                },
              },
            },
          ],
        });
        const operationId = decodeCodeOperationId(randomUUID());
        const threadId = decodeThreadId(input.threadId);
        const promptRef = evidence.put(input.promptText);
        const replyRef = evidence.put(input.replyText);
        codeEvents.append({
          threadId,
          operationId,
          expectedCursor: 0,
          event: decodeCodeOperationEvent({
            kind: "conversation-turn-started",
            providerInstanceId: ids.provider,
            modelId: "model-a",
            sessionId: ids.session,
            prompt: promptRef,
          }),
        });
        codeEvents.append({
          threadId,
          operationId,
          expectedCursor: 1,
          event: decodeCodeOperationEvent({
            kind: "provider-content",
            channel: "message",
            content: replyRef,
          }),
        });
        codeEvents.append({
          threadId,
          operationId,
          expectedCursor: 2,
          event: decodeCodeOperationEvent({
            kind: "operation-result",
            result: {
              kind: "provider-turn-state",
              operationId,
              state: "completed",
            },
          }),
        });
      };

      const bindingA = appendProject(
        ids.codeProjectA,
        "Code Alpha",
        "code",
        roots.codeA,
        "active",
        "1/1",
      );
      const bindingB = appendProject(
        ids.codeProjectB,
        "Code Beta",
        "code",
        roots.codeB,
        "active",
        "2/1",
      );
      const bindingArchivedCode = appendProject(
        ids.codeProjectArchived,
        "Code Archived",
        "code",
        roots.codeArchived,
        "archived",
        "3/1",
      );
      const bindingArchivedWork = appendProject(
        ids.workProjectArchived,
        "Work Archived",
        "work",
        roots.workArchived,
        "archived",
        "4/1",
      );

      appendCheckoutThread({
        threadId: ids.checkoutThreadA,
        projectId: ids.codeProjectA,
        bindingRevisionId: bindingA,
        title: "Alpha thread",
        promptText: "Inspect Alpha",
        replyText: "Alpha ready",
        canonicalRoot: roots.codeA,
      });
      appendCheckoutThread({
        threadId: ids.checkoutThreadB,
        projectId: ids.codeProjectB,
        bindingRevisionId: bindingB,
        title: "Beta thread",
        promptText: `Inspect Beta with ${secretInCode}`,
        replyText: "Beta ready",
        canonicalRoot: roots.codeB,
      });
      appendCheckoutThread({
        threadId: ids.checkoutThreadArchived,
        projectId: ids.codeProjectArchived,
        bindingRevisionId: bindingArchivedCode,
        title: "Archived Code thread",
        promptText: "Inspect archived Code",
        replyText: "Archived Code ready",
        canonicalRoot: roots.codeArchived,
      });

      journal.append({
        aggregate: { aggregateType: "thread.folder", aggregateId: ids.folderThreadArchivedProject },
        expectedVersion: 0,
        events: [
          {
            eventId: randomUUID(),
            eventName: "thread.created@1",
            eventVersion: 1,
            correlationId: randomUUID(),
            actor,
            occurredAt: now,
            payload: {
              kind: "thread-created",
              thread: {
                id: ids.folderThreadArchivedProject,
                projectId: ids.workProjectArchived,
                title: "Archived Work thread",
                lifecycle: "active",
                providerInstanceId: ids.provider,
                modelId: "model-a",
                version: 1,
                createdAt: now,
                updatedAt: now,
              },
            },
          },
        ],
      });
      const workRequestId = randomUUID();
      const folderTurnId = randomUUID();
      journal.append({
        aggregate: { aggregateType: "work-turn", aggregateId: workRequestId },
        expectedVersion: 0,
        events: [
          {
            eventId: randomUUID(),
            eventName: "thread.folder.turn-accepted@1",
            eventVersion: 1,
            correlationId: randomUUID(),
            actor,
            occurredAt: now,
            payload: {
              kind: "turn-accepted",
              requestId: workRequestId,
              threadId: ids.folderThreadArchivedProject,
              turnId: folderTurnId,
              projectId: ids.workProjectArchived,
              authority: {
                hostId: "local",
                projectId: ids.workProjectArchived,
                bindingRevisionId: bindingArchivedWork,
                workingDirectory: ".",
                confinementPosture: "project-root-confined",
                providerInstanceId: ids.provider,
                modelId: "model-a",
              },
              providerSessionId: ids.session,
              prompt: `Draft archived memo with ${secretInWork}`,
              capabilities: {
                workspace: "project-backed",
                confinement: "project-root-confined",
                shell: "denied",
                git: "denied",
                worktree: "denied",
                pullRequest: "denied",
                code: "denied",
              },
              acceptedAt: now,
            },
          },
          {
            eventId: randomUUID(),
            eventName: "thread.folder.turn-updated@1",
            eventVersion: 1,
            correlationId: randomUUID(),
            actor,
            occurredAt: now,
            payload: {
              kind: "turn-updated",
              requestId: workRequestId,
              threadId: ids.folderThreadArchivedProject,
              turnId: folderTurnId,
              status: "completed",
              response: "Archived memo done",
              transcript: [
                { role: "user", text: `Draft archived memo with ${secretInWork}` },
                { role: "assistant", text: "Archived memo done" },
              ],
              updatedAt: now,
            },
          },
        ],
      });

      // Seed windowWithCodeA with ONLY checkout Project A open; windowWithNoCodeProject stays open on no Project.
      const pane = (prefix: string, mode: ThreadRoute) => ({
        kind: "pane" as const,
        nodeId: `${prefix}0000000-0000-4000-8000-000000000001`,
        paneId: `${prefix}0000000-0000-4000-8000-000000000002`,
        surface: {
          kind: "welcome" as const,
          id: `${prefix}0000000-0000-4000-8000-000000000003`,
          mode,
          title: `Welcome to ${mode}`,
        },
      });
      journal.append({
        aggregate: { aggregateType: "window-workspace", aggregateId: ids.windowWithCodeA },
        expectedVersion: 0,
        events: [
          {
            eventId: randomUUID(),
            eventName: "workspace.layout-replaced",
            eventVersion: 1,
            correlationId: randomUUID(),
            actor,
            occurredAt: now,
            payload: {
              workspace: {
                windowId: ids.windowWithCodeA,
                activeMode: "code",
                layouts: {
                  chat: pane("1", "chat"),
                  work: pane("2", "work"),
                  code: pane("3", "code"),
                },
                activePaneIds: {
                  chat: "10000000-0000-4000-8000-000000000002",
                  work: "20000000-0000-4000-8000-000000000002",
                  code: "30000000-0000-4000-8000-000000000002",
                },
                contextByMode: {
                  chat: { host: "local", mode: "chat", projectId: null, boundRoot: null },
                  work: { host: "local", mode: "work", projectId: null, boundRoot: null },
                  code: {
                    host: "local",
                    mode: "code",
                    projectId: ids.codeProjectA,
                    boundRoot: roots.codeA,
                  },
                },
                stowedLayouts: [],
                version: 1,
              },
            },
          },
        ],
      });
    } finally {
      connection.close();
    }
    return { ids, secretInCode, secretInWork };
  }

  it("exports all checkout and folder threads across multiple, non-open, and archived Projects without widening window-scoped routes", async () => {
    const root = mkdtempSync(join(tmpdir(), "octant-host-export-live-"));
    tempDirectories.push(root);
    const dataDirectory = join(root, "data");
    const roots = {
      codeA: join(root, "code-a"),
      codeB: join(root, "code-b"),
      codeArchived: join(root, "code-archived"),
      workArchived: join(root, "work-archived"),
    };
    mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
    for (const folder of Object.values(roots)) mkdirSync(folder, { recursive: true });
    const canonicalRoots = {
      codeA: realpathSync(roots.codeA),
      codeB: realpathSync(roots.codeB),
      codeArchived: realpathSync(roots.codeArchived),
      workArchived: realpathSync(roots.workArchived),
    };

    const { ids, secretInCode, secretInWork } = await seedMultiProjectHost(
      dataDirectory,
      canonicalRoots,
    );

    let handler: ((request: Request) => Response | Promise<Response>) | undefined;
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: bridgeSecret,
            serve: (options) => {
              handler = options.fetch;
              return { url: new URL(listenerOrigin), stop: () => undefined };
            },
          });

          const call = async (path: string, init: RequestInit = {}) => {
            const response = await handler?.(new Request(`${listenerOrigin}${path}`, init));
            if (response === undefined) throw new Error(`No route answered ${path}.`);
            return response;
          };

          const registerWindow = async (targetWindowId: string) => {
            const capability = randomBytes(32).toString("base64url");
            const created = await call("/api/desktop/launch-sessions", {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-octant-desktop-secret": bridgeSecret,
              },
              body: JSON.stringify({
                windowId: targetWindowId,
                capability,
                origin: listenerOrigin,
              }),
            });
            expect(created.status).toBe(201);
            const { launchToken } = (await created.json()) as { launchToken: string };
            const exchanged = await call("/api/shell/launch-session", {
              method: "POST",
              headers: { "content-type": "application/json", origin: listenerOrigin },
              body: JSON.stringify({ launchToken }),
            });
            expect(exchanged.status).toBe(200);
            return capability;
          };

          const runHostExport = async (capability: string) => {
            const response = await call("/api/host-control/export", {
              method: "GET",
              headers: {
                "x-octant-window-capability": capability,
                origin: listenerOrigin,
              },
            });
            expect(response.status).toBe(200);
            const text = await response.text();
            const pages = text
              .split("\n")
              .filter((line) => line.trim().length > 0)
              .map((line) => JSON.parse(line) as HostExportPage);
            return assembleHostExportBundle(pages);
          };

          const capWithCodeA = yield* Effect.promise(() => registerWindow(ids.windowWithCodeA));
          const capWithNoCode = yield* Effect.promise(() =>
            registerWindow(ids.windowWithNoCodeProject),
          );

          // (a) & (c): window holds only checkout Project A, while checkout Project B is active-but-unopened
          // and checkout Project C + folder Project D are archived.
          const exportFromWindowA = yield* Effect.promise(() => runHostExport(capWithCodeA));
          expect(exportFromWindowA.kind).toBe("exported");
          if (exportFromWindowA.kind === "exported") {
            const exportedIds = exportFromWindowA.bundle.threads
              .map((thread) => thread.octant.threadId)
              .sort();
            expect(exportedIds).toEqual(
              [
                ids.unfiledChat,
                ids.checkoutThreadA,
                ids.checkoutThreadB,
                ids.checkoutThreadArchived,
                ids.folderThreadArchivedProject,
              ].sort(),
            );
            const serialized = JSON.stringify(exportFromWindowA.bundle);
            expect(serialized).toContain("Alpha ready");
            expect(serialized).toContain("Beta ready");
            expect(serialized).toContain("Archived Code ready");
            expect(serialized).toContain("Archived memo done");
            expect(serialized).not.toContain(secretInCode);
            expect(serialized).not.toContain(secretInWork);
          }

          // (b): window has NO checkout Project open at all, yet host export still exports every thread.
          const exportFromEmptyWindow = yield* Effect.promise(() => runHostExport(capWithNoCode));
          expect(exportFromEmptyWindow.kind).toBe("exported");
          if (exportFromEmptyWindow.kind === "exported") {
            expect(exportFromEmptyWindow.bundle.threads).toHaveLength(5);
          }

          // Ordinary window-scoped Code and Work routes MUST NOT be widened:
          // windowWithCodeA can read its own open checkout Project A, but cannot read
          // Checkout Project B or archived checkout Project C, and windowWithNoCodeProject
          // cannot read checkout Project A.
          const readCodeA = yield* Effect.promise(() =>
            call(`/api/code/threads/${ids.checkoutThreadA}`, {
              headers: { "x-octant-window-capability": capWithCodeA, origin: listenerOrigin },
            }),
          );
          expect(readCodeA.status).toBe(200);

          const readCodeB = yield* Effect.promise(() =>
            call(`/api/code/threads/${ids.checkoutThreadB}`, {
              headers: { "x-octant-window-capability": capWithCodeA, origin: listenerOrigin },
            }),
          );
          expect(readCodeB.status).toBe(401);

          const readCodeArchived = yield* Effect.promise(() =>
            call(`/api/code/threads/${ids.checkoutThreadArchived}`, {
              headers: { "x-octant-window-capability": capWithCodeA, origin: listenerOrigin },
            }),
          );
          expect(readCodeArchived.status).toBe(401);

          const readCodeAFromEmpty = yield* Effect.promise(() =>
            call(`/api/code/threads/${ids.checkoutThreadA}`, {
              headers: { "x-octant-window-capability": capWithNoCode, origin: listenerOrigin },
            }),
          );
          expect(readCodeAFromEmpty.status).toBe(401);

          const singleThreadExportCodeB = yield* Effect.promise(() =>
            call("/api/threads/export", {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-octant-window-capability": capWithCodeA,
                origin: listenerOrigin,
              },
              body: JSON.stringify({ mode: "code", threadId: ids.checkoutThreadB }),
            }),
          );
          expect(singleThreadExportCodeB.status).toBe(404);

          const singleThreadExportWorkArchived = yield* Effect.promise(() =>
            call("/api/threads/export", {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-octant-window-capability": capWithCodeA,
                origin: listenerOrigin,
              },
              body: JSON.stringify({ mode: "work", threadId: ids.folderThreadArchivedProject }),
            }),
          );
          expect(singleThreadExportWorkArchived.status).toBe(404);

          const post = async (path: string, body: unknown) => {
            const response = await call(path, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-octant-window-capability": capWithCodeA,
                origin: listenerOrigin,
              },
              body: JSON.stringify(body),
            });
            expect(response.status).toBe(200);
            return await response.json();
          };
          const prepare = (mode: string, threadId: string) =>
            Effect.promise(async () =>
              decodeCanvasCreateResult(
                await post("/api/threads/share-snapshot", { mode, threadId }),
              ),
            );
          expect((yield* prepare("code", ids.checkoutThreadB)).kind).toBe("denied");
          expect((yield* prepare("work", ids.folderThreadArchivedProject)).kind).toBe("denied");
          // The checkout is waiting after restart. Only the ordinary Code bootstrap can verify it.
          expect((yield* prepare("code", ids.checkoutThreadA)).kind).toBe("denied");
          const bootstrap = yield* Effect.promise(() =>
            call("/api/code/bootstrap", {
              headers: { "x-octant-window-capability": capWithCodeA, origin: listenerOrigin },
            }),
          );
          expect(bootstrap.status).toBe(200);
          const preparedCode = yield* prepare("code", ids.checkoutThreadA);
          if (preparedCode.kind === "denied") throw new Error(preparedCode.message);
          expect(preparedCode).toMatchObject({
            kind: "accepted",
            card: { scope: { mode: "code", workspace: { projectId: ids.codeProjectA } } },
          });
          expect(yield* prepare("chat", ids.unfiledChat)).toMatchObject({
            kind: "accepted",
            card: { scope: { mode: "chat", workspace: { projectId: null } } },
          });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
    );
  });

  it("refuses host-export thread reads for non-local-window actors", async () => {
    const threadExport = new ThreadExportService({
      hostId,
      clock: () => now,
      chat: { read: () => undefined },
      work: { read: async () => undefined },
      code: {
        readThread: async () => undefined,
        conversation: async () => {
          throw new Error("unused");
        },
        readEvidence: async () => {
          throw new Error("unused");
        },
      },
      canvases: { byThread: () => [] },
    });
    const outcome = await threadExport.exportThreadForHostExport(windowId, "remote-device", {
      mode: "code",
      threadId: THREADS.code[0],
    });
    expect(outcome).toEqual({ kind: "refused", reason: "unauthorized" });
  });
});
