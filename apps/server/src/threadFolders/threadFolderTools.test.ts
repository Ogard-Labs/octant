import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decodeWindowId,
  type ThreadWithCheckout,
  type ProjectId,
  type ShellSettings,
} from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { readThreadFolderState } from "../persistence/threadFolderProjection";
import { ThreadFolderService } from "./threadFolderService";
import {
  createThreadFolderTools,
  FILE_THREADS_TOOL_NAME,
  ORGANIZE_THREADS_TOOL_NAME,
} from "./threadFolderTools";

const NOW = "2026-12-12T12:00:00.000Z";
const WINDOW_ID = decodeWindowId("11111111-1111-4111-8111-111111111111");
const PROJECT_A = "22222222-2222-4222-8222-222222222222" as ProjectId;

function createToolFixture(overrides: Partial<ShellSettings>) {
  const connection = openSqlite(":memory:");
  applyMigrations(connection, MIGRATIONS, () => NOW);
  const { events, projections } = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: events,
    projections,
    clock: () => NOW,
  });
  const settings: ShellSettings = { ...defaultShellSettings(), ...overrides };
  const service = new ThreadFolderService({
    persistence: {
      journal,
      readShellSettings: () => ({ settings, aggregateVersion: 1 as never }),
      readThreadFolderState: (mode) => readThreadFolderState(connection, mode),
      readProjects: () => [],
      readThreadsWithoutFolder: () => [],
      readThreadsWithCheckout: () => [
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          projectId: PROJECT_A,
          title: "Improve sidebar keyboard navigation",
          lifecycle: "active",
          pinned: false,
          updatedAt: NOW,
          checkoutId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        } as unknown as ThreadWithCheckout,
      ],
      readCodeCheckouts: () => [],
    },
    readThreadsWithFolderGrant: () => [],
    uuid: randomUUID,
    clock: () => NOW,
  });

  return { service, close: () => connection.close() };
}

describe("thread folder agent tools", () => {
  it("registers no tools when threadFoldersEnabled is false or agent proposals are turned off", () => {
    const offAll = createToolFixture({
      threadFoldersEnabled: false,
      threadFoldersAgentProposalsEnabled: true,
    });
    const offProposals = createToolFixture({
      threadFoldersEnabled: true,
      threadFoldersAgentProposalsEnabled: false,
    });
    try {
      expect(
        createThreadFolderTools({
          windowId: WINDOW_ID,
          defaultMode: "code",
          service: offAll.service,
        }),
      ).toBeUndefined();
      expect(
        createThreadFolderTools({
          windowId: WINDOW_ID,
          defaultMode: "code",
          service: offProposals.service,
        }),
      ).toBeUndefined();
    } finally {
      offAll.close();
      offProposals.close();
    }
  });

  it("reads open threads with organize_threads and submits an approval-gated proposal with file_threads without mutating folders", async () => {
    const fixture = createToolFixture({
      threadFoldersEnabled: true,
      threadFoldersAgentProposalsEnabled: true,
    });
    try {
      const tools = createThreadFolderTools({
        windowId: WINDOW_ID,
        defaultMode: "code",
        service: fixture.service,
      });
      expect(tools).toBeDefined();
      if (tools === undefined) return;

      expect(tools.definitions.map((definition) => definition.name)).toEqual([
        ORGANIZE_THREADS_TOOL_NAME,
        FILE_THREADS_TOOL_NAME,
      ]);

      const readResult = await tools.execute({
        name: ORGANIZE_THREADS_TOOL_NAME,
        inputJson: JSON.stringify({ mode: "code" }),
      });
      expect(readResult.isError).toBeUndefined();
      expect(readResult.result).toMatchObject({
        status: "ok",
        mode: "code",
        threads: [
          expect.objectContaining({
            threadId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            title: "Improve sidebar keyboard navigation",
          }),
        ],
      });

      const proposeResult = await tools.execute({
        name: FILE_THREADS_TOOL_NAME,
        inputJson: JSON.stringify({
          mode: "code",
          summary: "Group accessibility work",
          groups: [
            {
              folderName: "Accessibility",
              colour: "purple",
              threadIds: ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],
            },
          ],
        }),
      });
      expect(proposeResult.isError).toBeUndefined();
      expect(proposeResult.result).toMatchObject({
        status: "proposed",
        mode: "code",
        groupCount: 1,
        threadCount: 1,
      });

      // Stored folder state remains untouched until the person approves.
      expect(fixture.service.readState("code").folders).toEqual([]);
      expect(fixture.service.listProposals(WINDOW_ID, "code")).toHaveLength(1);
    } finally {
      fixture.close();
    }
  });
});
