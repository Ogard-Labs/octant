import { CANVAS_SCHEMA_VERSION } from "@octant/contracts/canvas";
import { decodeHostId } from "@octant/contracts/host";
import { HOST_EXPORT_MAX_PAGE_ITEMS } from "@octant/contracts/host-export";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import {
  decodePersonMemoryEntry,
  PERSON_MEMORY_ENTRY_MAX_CHARACTERS,
  PERSON_MEMORY_TITLE_MAX_CHARACTERS,
} from "@octant/contracts/person-memory";
import { decodeProjectId } from "@octant/contracts/projects";
import { ThreadPurgeTombstone } from "@octant/contracts/thread-retention";
import { decodeWindowId } from "@octant/contracts";
import { decodeProviderInstanceId, decodeProviderModelId } from "@octant/contracts/providers";
import {
  assembleHostExportBundle,
  buildThreadExportBundle,
  encodeHostExportPage,
  pageHostExportSlice,
  transcriptWithCounts,
  type ThreadExportSource,
} from "@octant/domain";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createLiveHostExportService,
  HostExportService,
  type HostExportServiceOptions,
} from "./hostExportService";
import { applyMigrations, MIGRATIONS } from "./persistence/migrations";
import { openSqlite } from "./persistence/sqlitePort";
import { holdSecretValue, noteIssuedSecret } from "./process/secretRedaction";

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

/** A Canvas a Chat thread owns outside every Project, as the live wiring lists it. */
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
  mode: "chat" | "work" | "code",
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
    readonly projectInstructions?: HostExportServiceOptions["projectInstructions"];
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
    ...(overrides.projectInstructions === undefined
      ? {}
      : { projectInstructions: overrides.projectInstructions }),
    canvases: {
      list: ({ cursor, limit }) =>
        pageHostExportSlice(
          [{ canvasId: "canvas", apiKey: SEEDED_CREDENTIAL }, THREAD_OWNED_CANVAS],
          cursor,
          limit,
        ),
    },
    readSettings: () => ({
      chatEnabled: true,
      workEnabled: true,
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

  it("exports one bundle per projected thread in every mode, carries a Chat thread's own Canvas whole, and never writes a seeded credential", async () => {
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
        listWorkThreadIds: () => [...THREADS.work],
        listProjects: () => [],
        readProjectMemory: (id) => ({ projectId: decodeProjectId(id), active: [], history: [] }),
        personMemoryEntries: () => [],
        instructions: () => ({ yours: "" }),
        projectInstructions: () => [],
        listCanvases: () => [],
        readSettings: () => ({ chatEnabled: true, workEnabled: true, themeMode: "dark" }),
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
          listWorkThreadIds: () => [],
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
          }),
          projectInstructions: () => [{ projectId, instructions: `Project token ${held}` }],
          listCanvases: () => [
            {
              ...THREAD_OWNED_CANVAS,
              title: `Canvas ${fakeKey}`,
              definition: {
                ...THREAD_OWNED_CANVAS.definition,
                title: `Canvas ${issued}`,
                blocks: [
                  {
                    ...THREAD_OWNED_CANVAS.definition.blocks[0],
                    text: `Secret body ${held} and ${fakeKey}`,
                  },
                ],
              },
            },
          ],
          readSettings: () => ({ chatEnabled: true, workEnabled: true, themeMode: "dark" }),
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
