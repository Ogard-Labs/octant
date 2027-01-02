import { decodeCanvasWorkspaceScope } from "@octant/contracts/canvas-cards";
import { decodeCanvasExportFolderView } from "@octant/contracts/canvas-export-folder";
import {
  CANVAS_PPTX_MIME_TYPE,
  decodeCanvasExportOfferList,
  decodeCanvasExportPrepareResult,
} from "@octant/contracts/canvas-export";
import { decodeCanvasPublicShareList } from "@octant/contracts/canvas-public-share";
import { decodeCanvasShareOverview } from "@octant/contracts/canvas-share-access-log";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import { readCanvasPowerPointImport } from "@octant/domain/canvas-powerpoint-import";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  decodeCanvasVersion,
  decodeCanvasVersionId,
  decodeCanvasDefinition,
  type CanvasDefinition,
} from "@octant/contracts/canvas";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  canvasInventoryProjectId,
  quarterlyCanvasId,
  quarterlyInventoryEntry,
} from "../projects/canvasInventoryFixtures";
import { RIGHT_UTILITY_DOCK_SURFACES } from "../shell/rightUtilityDockModel";
import { RightUtilityDock } from "../shell/RightUtilityDock";
import { quietPanel } from "../shell/sidePanel.test-support";
import { useState } from "react";
import type { HomeCardCustomization } from "@octant/contracts/shell";
import { HomePinningContext, useHomePinningPort } from "../home/homePinningContext";
import { CanvasWorkspaceTab } from "./CanvasWorkspaceTab";
import { DesignStudio } from "./studio/DesignStudio";
import { buildCanvasSpreadsheetXlsx, parseCanvasSpreadsheetXlsx } from "@octant/domain";
import { bytesToBase64 } from "../preview/renderedFileKind";
import {
  budgetWorkbook as budget,
  canvasFixture,
  earlierPowerPointDocument,
  earlierSpreadsheetDocument,
  earlierWordDocument,
} from "./test-fixtures";
import {
  earlierVersionId,
  copyPath,
  folderCopyFixture,
  savedCopyHistory,
} from "./folderCopyFixture";
import { CANVAS_SELECTION_STALE_MESSAGE } from "./selectionAsk/canvasSelectionAsk";
import { DockBarTestHost } from "../shell/dockBarHost.test-support";
import { installProseMirrorDom } from "./editor/proseMirrorDom.test-support";

// Keep the fixture's code excerpt in plain text. Monaco's theme service
// reads matchMedia from a timer after render, which jsdom doesn't provide.
vi.mock("../checkout/monacoRuntime", () => ({ colorizeCode: async () => undefined }));

const skillDigest = "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const canvasTab = {
  kind: "canvas" as const,
  id: "55555555-5555-4555-8555-555555555555" as never,
  mode: "chat" as const,
  title: quarterlyInventoryEntry.title,
  canvasId: quarterlyCanvasId,
  projectId: canvasInventoryProjectId,
};

const workRootId = "77777777-7777-4777-8777-777777777777";
const folderThreadId = "12121212-1212-4212-8212-121212121212";

const readyVersion = {
  kind: "ready" as const,
  workspace: { kind: "chat-virtual" as const, projectId: null },
  version: {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId: quarterlyCanvasId,
    versionId: quarterlyInventoryEntry.currentVersionId,
    sequence: quarterlyInventoryEntry.currentSequence,
    definition: canvasFixture,
    createdBy: {
      kind: "local-user" as const,
      actorId: "88888888-8888-4888-8888-888888888888" as never,
    },
    createdAt: "2026-08-01T21:00:00.000Z" as never,
  },
};

const codeTab = { ...canvasTab, mode: "code" as const };
const codePlan = {
  kind: "plan",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  blockId: "ranges",
  title: "Range syntax",
  phases: [{ phaseId: "build", title: "Build" }],
  tasks: [
    {
      taskId: "docs",
      phaseId: "build",
      title: "Add examples",
      status: "todo",
      dependsOn: ["parse", "format"],
    },
    {
      taskId: "parse",
      phaseId: "build",
      title: "Parse ranges",
      status: "todo",
      owner: { kind: "agent", label: "Parser team" },
    },
    { taskId: "format", phaseId: "build", title: "Format ranges", status: "todo" },
  ],
};

function codeCanvas(blocks: readonly unknown[] = [codePlan], verified = true) {
  return {
    kind: "ready" as const,
    workspace: decodeCanvasWorkspaceScope({
      kind: "code-worktree",
      verified,
      projectId: canvasInventoryProjectId,
      repositoryId: `repo_${"b".repeat(64)}`,
      bindingRevisionId: "44444444-4444-4444-8444-444444444444",
      checkoutId: "55555555-5555-4555-8555-555555555555",
    }),
    version: decodeCanvasVersion({
      ...readyVersion.version,
      definition: {
        ...canvasFixture,
        provenance: {
          ...canvasFixture.provenance,
          mode: "code",
          projectId: canvasInventoryProjectId,
        },
        sourceManifest: [],
        blocks,
      },
    }),
  };
}

function createCanvasClient(
  outcome: Awaited<ReturnType<CanvasClient["get"]>>,
  historyOutcome?: Awaited<ReturnType<CanvasClient["history"]>>,
  overrides?: Partial<CanvasClient>,
): CanvasClient {
  return {
    inventory: vi.fn(),
    get: vi.fn(async () => outcome),
    history: vi.fn(
      async () =>
        historyOutcome ?? {
          kind: "ready",
          history: {
            canvasId: quarterlyCanvasId,
            currentVersionId: quarterlyInventoryEntry.currentVersionId,
            entries: [
              {
                versionId: quarterlyInventoryEntry.currentVersionId,
                sequence: quarterlyInventoryEntry.currentSequence,
                schemaVersion: 1,
                title: quarterlyInventoryEntry.title,
                createdAt: "2026-08-01T21:00:00.000Z",
                createdBy: {
                  kind: "local-user",
                  actorId: "88888888-8888-4888-8888-888888888888" as never,
                },
                providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
                modelId: "octant-test-model",
              },
            ],
          },
        },
    ),
    revise: vi.fn(),
    create: vi.fn(),
    threadReferenceCards: vi.fn(),
    ...overrides,
  } as CanvasClient;
}

async function openVersionHistory() {
  fireEvent.click(await screen.findByRole("button", { name: /^Version history/ }));
}

async function openCanvasTool(label: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "More artifact actions" }));
  await user.click(await screen.findByRole("menuitem", { name: label }));
}

describe("CanvasWorkspaceTab in a bar", () => {
  it("hands its toolbar to the bar that hosts it, keeps its file note in the tool and draws no header", async () => {
    render(
      <DockBarTestHost placement="side" toolLabel="Artifact">
        <CanvasWorkspaceTab tab={canvasTab} client={createCanvasClient(readyVersion)} />
      </DockBarTestHost>,
    );
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Signed Q3 report" })).toBeInTheDocument(),
    );
    const bar = within(screen.getByTestId("bar"));
    expect(bar.getByRole("button", { name: /Version history/ })).toBeInTheDocument();
    expect(document.querySelector(".canvas-workspace-tab__toolbar")).toBeNull();
    expect(bar.queryByTestId("canvas-html-file-status")).toBeNull();
  });

  it("draws its own toolbar again where no bar hosts it", async () => {
    render(<CanvasWorkspaceTab tab={canvasTab} client={createCanvasClient(readyVersion)} />);
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Signed Q3 report" })).toBeInTheDocument(),
    );
    const header = document.querySelector(".canvas-workspace-tab__toolbar");
    expect(header).not.toBeNull();
    expect(
      within(header as HTMLElement).getByRole("button", { name: /Version history/ }),
    ).toBeInTheDocument();
  });
});

/** No place on the web stands chosen, so a review starts by picking one. */
async function chooseExportDestination(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("combobox", { name: "Destination" }));
  const ready = (await screen.findAllByRole("option")).find(
    (option) => option.getAttribute("aria-disabled") !== "true",
  );
  if (ready === undefined) throw new Error("Expected a destination that can be used.");
  await user.click(ready);
}

describe("CanvasWorkspaceTab", () => {
  it("renders the authorized canvas definition when get returns ready", async () => {
    render(<CanvasWorkspaceTab tab={canvasTab} client={createCanvasClient(readyVersion)} />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Signed Q3 report" })).toBeInTheDocument();
    });
    expect(screen.queryByText("Artifact unavailable")).not.toBeInTheDocument();
  });

  it("shows an unavailable placeholder when the projection row is missing", async () => {
    render(
      <CanvasWorkspaceTab
        tab={canvasTab}
        client={createCanvasClient({
          kind: "unavailable",
          canvasId: quarterlyCanvasId,
          reason: "Artifact is no longer available in this Project.",
        })}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Artifact unavailable")).toBeInTheDocument();
      expect(
        screen.getByText("Artifact is no longer available in this Project."),
      ).toBeInTheDocument();
      expect(screen.getByText(quarterlyInventoryEntry.title)).toBeInTheDocument();
    });
    expect(screen.queryByRole("heading", { name: "Signed Q3 report" })).not.toBeInTheDocument();
  });

  it("fails closed when the host canvas client is unavailable", () => {
    render(<CanvasWorkspaceTab tab={canvasTab} client={undefined} />);
    expect(screen.getByText("This computer's artifact client is unavailable.")).toBeInTheDocument();
  });

  it("exposes focus-zone pin and attach-context actions when handlers are provided", async () => {
    const onPinCanvasInFocusZone = vi.fn();
    const onAttachContext = vi.fn();

    render(
      <CanvasWorkspaceTab
        tab={canvasTab}
        client={createCanvasClient(readyVersion)}
        onAttachContext={onAttachContext}
        onPinCanvasInFocusZone={onPinCanvasInFocusZone}
      />,
    );

    await openCanvasTool("Pin in Zen");
    expect(onPinCanvasInFocusZone).toHaveBeenCalledWith({
      canvasId: quarterlyCanvasId,
      title: "Signed Q3 report",
    });

    await openCanvasTool("Attach to the message");
    expect(onAttachContext).toHaveBeenCalledWith(
      expect.objectContaining({
        canvasId: quarterlyCanvasId,
        displayName: "Signed Q3 report",
        scope: "whole-canvas",
        sequence: quarterlyInventoryEntry.currentSequence,
        versionId: quarterlyInventoryEntry.currentVersionId,
      }),
    );
  });

  it("attaches a Canvas whose title is not a name a message can carry", async () => {
    const onAttachContext = vi.fn();
    const { version } = readyVersion;
    render(
      <CanvasWorkspaceTab
        tab={canvasTab}
        client={createCanvasClient({
          ...readyVersion,
          version: { ...version, definition: { ...version.definition, title: "Home / landing" } },
        })}
        onAttachContext={onAttachContext}
      />,
    );
    await openCanvasTool("Attach to the message");
    expect(onAttachContext).toHaveBeenCalledWith(
      expect.objectContaining({ displayName: "Home - landing", scope: "whole-canvas" }),
    );
  });

  it("discards a superseded version selection when responses arrive out of order", async () => {
    type GetOutcome = Awaited<ReturnType<CanvasClient["get"]>>;
    const olderVersionId = "22222222-2222-4222-8222-222222222222";
    const currentVersionId = String(quarterlyInventoryEntry.currentVersionId);
    const olderVersion: GetOutcome = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        versionId: olderVersionId as never,
        sequence: 1,
        definition: { ...canvasFixture, title: "Draft Q3 report" },
      },
    } as GetOutcome;
    const resolvers = new Map<string, (outcome: GetOutcome) => void>();
    const get = vi.fn((_canvasId: unknown, versionId?: string) => {
      if (versionId === undefined) return Promise.resolve(readyVersion as GetOutcome);
      return new Promise<GetOutcome>((resolve) => {
        resolvers.set(versionId, resolve);
      });
    });
    const historyEntryBase = {
      schemaVersion: 1,
      title: quarterlyInventoryEntry.title,
      createdAt: "2026-08-01T21:00:00.000Z",
      createdBy: {
        kind: "local-user" as const,
        actorId: "88888888-8888-4888-8888-888888888888" as never,
      },
      providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
      modelId: "octant-test-model",
    };
    const historyOutcome = {
      kind: "ready",
      history: {
        canvasId: quarterlyCanvasId,
        currentVersionId: quarterlyInventoryEntry.currentVersionId,
        entries: [
          {
            ...historyEntryBase,
            versionId: quarterlyInventoryEntry.currentVersionId,
            sequence: quarterlyInventoryEntry.currentSequence,
          },
          { ...historyEntryBase, versionId: olderVersionId as never, sequence: 1 },
        ],
      },
    } as unknown as Awaited<ReturnType<CanvasClient["history"]>>;
    const onAttachContext = vi.fn();

    render(
      <CanvasWorkspaceTab
        tab={canvasTab}
        client={createCanvasClient(readyVersion, historyOutcome, {
          get,
        } as unknown as Partial<CanvasClient>)}
        onAttachContext={onAttachContext}
      />,
    );

    // Two quick selections: first the older version, then back to the tip.
    await openVersionHistory();
    fireEvent.click(await screen.findByTestId("canvas-version-1"));
    await openVersionHistory();
    fireEvent.click(
      await screen.findByTestId(`canvas-version-${quarterlyInventoryEntry.currentSequence}`),
    );

    // The later selection answers first; the abandoned earlier one straggles
    // in last and must not win.
    await act(async () => {
      resolvers.get(currentVersionId)?.(readyVersion as GetOutcome);
    });
    await act(async () => {
      resolvers.get(olderVersionId)?.(olderVersion);
    });

    expect(screen.getByRole("heading", { name: "Signed Q3 report" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Draft Q3 report" })).toBeNull();

    // Attach reads the same state share does; it must target the version the
    // user actually has selected.
    await openCanvasTool("Attach to the message");
    expect(onAttachContext).toHaveBeenCalledWith(
      expect.objectContaining({
        versionId: quarterlyInventoryEntry.currentVersionId,
        sequence: quarterlyInventoryEntry.currentSequence,
      }),
    );
  });

  it("starts a plan task as a prefilled draft in the Canvas's Project, never as a created thread", async () => {
    const user = userEvent.setup();
    const planVersion = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        definition: {
          ...canvasFixture,
          blocks: [
            {
              blockId: "plan-1",
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "plan" as const,
              title: "Launch plan",
              phases: [{ phaseId: "build", title: "Build" }],
              tasks: [
                {
                  taskId: "docs",
                  phaseId: "build",
                  title: "Write the docs",
                  status: "todo" as const,
                  notes: "The setup guide covers sync.",
                },
                { taskId: "api", phaseId: "build", title: "Ship the API", status: "done" as const },
              ],
            },
          ],
        },
      },
    } as unknown as Awaited<ReturnType<CanvasClient["get"]>>;
    const onStartPlanTask = vi.fn();
    const client = createCanvasClient(planVersion);
    const { unmount } = render(
      <CanvasWorkspaceTab
        client={client}
        onStartPlanTask={onStartPlanTask}
        tab={{ ...canvasTab, mode: "work" }}
      />,
    );

    await user.click(
      await screen.findByRole("button", { name: "Start Write the docs in a new thread" }),
    );
    expect(onStartPlanTask).toHaveBeenCalledWith({
      mode: "work",
      projectId: canvasInventoryProjectId,
      prompt:
        'Work on this task from the plan "Launch plan": Write the docs\nDone when: The setup guide covers sync.',
    });
    // A done task has nothing to start, and starting writes nothing to the Canvas.
    expect(screen.queryByRole("button", { name: "Start Ship the API in a new thread" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Preview task execution" })).toBeNull();
    expect(client.revise).not.toHaveBeenCalled();
    unmount();

    render(
      <CanvasWorkspaceTab client={client} onStartPlanTask={onStartPlanTask} tab={canvasTab} />,
    );
    await screen.findByText("Write the docs");
    expect(screen.queryByRole("button", { name: /in a new thread$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Preview task execution" })).toBeNull();
  });

  it("journals a node drag as a new version and reloads the board it produced", async () => {
    const reviseDiagramLayout = vi.fn<NonNullable<CanvasClient["reviseDiagramLayout"]>>(
      async () => ({
        kind: "accepted" as const,
        canvasId: quarterlyCanvasId,
        versionId: "56565656-5656-4656-8656-565656565656" as never,
        sequence: quarterlyInventoryEntry.currentSequence + 1,
      }),
    );
    const client = createCanvasClient(readyVersion, undefined, { reviseDiagramLayout });
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    const node = await screen.findByRole("button", { name: "Report" });

    fireEvent.pointerDown(node, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(node, { clientX: 110, clientY: 10, pointerId: 1 });
    fireEvent.pointerUp(node, { clientX: 110, clientY: 10, pointerId: 1 });

    await waitFor(() => expect(reviseDiagramLayout).toHaveBeenCalledTimes(1));
    const command = reviseDiagramLayout.mock.calls[0]?.[0];
    expect(command).toMatchObject({
      kind: "canvas-diagram-layout-revise",
      canvasId: quarterlyCanvasId,
      blockId: "diagram-1",
      expectedSequence: quarterlyInventoryEntry.currentSequence,
      // The person's drag, never the creating agent's provenance.
      actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
      positions: [expect.objectContaining({ nodeId: "b" })],
    });
    // Reloaded: the board the host now holds, plus its history.
    await waitFor(() => expect(client.get).toHaveBeenCalledTimes(2));
    expect(client.history).toHaveBeenCalledTimes(2);
  });

  it("reloads and explains when a drag targets a version the host has moved past", async () => {
    const reviseDiagramLayout = vi.fn(async () => ({
      kind: "denied" as const,
      denialCode: "stale-version" as const,
      message: "Artifact diagram layout revision targets a stale artifact sequence.",
    }));
    const client = createCanvasClient(readyVersion, undefined, { reviseDiagramLayout });
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    const node = await screen.findByRole("button", { name: "Report" });
    node.focus();
    fireEvent.keyDown(node, { key: "ArrowRight" });

    expect(await screen.findByRole("alert")).toHaveTextContent(/changed on this computer/);
    await waitFor(() => expect(client.get).toHaveBeenCalledTimes(2));
  });

  it("writes a link drawn on a flow's board as the person's document revision", async () => {
    const mockup = (blockId: string, title: string) =>
      decodeCanvasBlock({
        schemaVersion: CANVAS_SCHEMA_VERSION,
        blockId,
        kind: "mockup",
        device: "phone",
        title,
        nodes: [{ nodeId: "window", component: "window", label: title }],
      });
    const flowVersion = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        definition: {
          ...readyVersion.version.definition,
          blocks: [
            mockup("search", "Search"),
            mockup("results", "Results"),
            decodeCanvasBlock({
              schemaVersion: CANVAS_SCHEMA_VERSION,
              blockId: "app-flow",
              kind: "flow",
              title: "Search flow",
              screens: [
                { screenId: "s1", blockId: "search" },
                { screenId: "s2", blockId: "results" },
              ],
              edges: [],
            }),
          ],
        },
      },
    };
    const reviseDocument = vi.fn<NonNullable<CanvasClient["reviseDocument"]>>(async (request) => ({
      kind: "accepted" as const,
      canvasId: quarterlyCanvasId,
      versionId: request.versionId,
      sequence: quarterlyInventoryEntry.currentSequence + 1,
    }));
    const client = createCanvasClient(flowVersion, undefined, {
      reviseDiagramLayout: vi.fn(),
      reviseDocument,
    });
    const user = userEvent.setup();
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    await user.click(await screen.findByRole("button", { name: "Link Search to a screen" }));
    await user.click(screen.getByRole("button", { name: "Link Search to Results" }));

    await waitFor(() => expect(reviseDocument).toHaveBeenCalledTimes(1));
    const command = reviseDocument.mock.calls[0]?.[0];
    expect(command).toMatchObject({
      kind: "canvas-document-revise",
      canvasId: quarterlyCanvasId,
      expectedSequence: quarterlyInventoryEntry.currentSequence,
      // The person's edit, never the creating agent's provenance.
      actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
    });
    const written = command?.blocks.find((block) => block.kind === "flow");
    expect(
      written?.kind === "flow"
        ? written.edges.map((edge) => [String(edge.fromScreenId), String(edge.toScreenId)])
        : [],
    ).toEqual([["s1", "s2"]]);
    // Every other block is written as it was.
    expect(command?.blocks.map((block) => String(block.blockId))).toEqual([
      "search",
      "results",
      "app-flow",
    ]);
  });

  it("keeps a board read-only while an older version is selected", async () => {
    const reviseDiagramLayout = vi.fn();
    const olderVersionId = "45454545-4545-4545-8545-454545454545";
    const client = createCanvasClient(
      readyVersion,
      {
        kind: "ready",
        history: {
          canvasId: quarterlyCanvasId,
          currentVersionId: quarterlyInventoryEntry.currentVersionId,
          entries: [
            {
              versionId: olderVersionId as never,
              sequence: 1,
              schemaVersion: 1,
              title: quarterlyInventoryEntry.title,
              createdAt: "2026-08-01T20:00:00.000Z" as never,
              createdBy: {
                kind: "local-user",
                actorId: "88888888-8888-4888-8888-888888888888" as never,
              },
              providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
              modelId: "octant-test-model" as never,
            },
            {
              versionId: quarterlyInventoryEntry.currentVersionId,
              sequence: quarterlyInventoryEntry.currentSequence,
              schemaVersion: 1,
              title: quarterlyInventoryEntry.title,
              createdAt: "2026-08-01T21:00:00.000Z" as never,
              createdBy: {
                kind: "local-user",
                actorId: "88888888-8888-4888-8888-888888888888" as never,
              },
              providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
              modelId: "octant-test-model" as never,
            },
          ],
        },
      },
      {
        reviseDiagramLayout,
        get: vi.fn(async (_canvasId, versionId) =>
          versionId === olderVersionId
            ? {
                ...readyVersion,
                version: {
                  ...readyVersion.version,
                  versionId: olderVersionId as never,
                  sequence: 1,
                },
              }
            : readyVersion,
        ),
      },
    );
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    await screen.findByRole("button", { name: "Report" });
    await openVersionHistory();
    fireEvent.click(await screen.findByTestId("canvas-version-1"));
    await waitFor(() =>
      expect(screen.getByRole("group", { name: "Board" })).toHaveAttribute(
        "data-editable",
        "false",
      ),
    );
    expect(reviseDiagramLayout).not.toHaveBeenCalled();
  });

  it.each(["unavailable", "changed"])(
    "requires a new pick when folder confirmation is %s",
    async (state) => {
      const user = userEvent.setup();
      const fixture = folderCopyFixture();
      const originalRead = fixture.exportFolder;
      const read = vi.spyOn(fixture, "exportFolder");
      const prepare = vi.spyOn(fixture, "prepareExport");
      const client = createCanvasClient(readyVersion, undefined, {
        ...fixture,
        get: async () => ({
          ...readyVersion,
          version: { ...readyVersion.version, versionId: earlierVersionId, sequence: 1 },
        }),
      });
      render(
        <CanvasWorkspaceTab
          tab={{ ...canvasTab, initialVersionId: earlierVersionId }}
          client={client}
        />,
      );
      await openCanvasTool("Save a copy…");
      await user.click(await screen.findByRole("button", { name: "Choose folder…" }));
      await user.click(await screen.findByRole("button", { name: "Studio sync" }));
      if (state === "unavailable") {
        read.mockRejectedValueOnce(new Error("Offline"));
      } else {
        read.mockImplementationOnce(async () => {
          const confirmed = await originalRead();
          const folder = "/home/example/Personal";
          return decodeCanvasExportFolderView({
            ...confirmed,
            folder,
            settings: {
              ...confirmed.settings,
              version: 2,
              overrides: [{ projectId: canvasInventoryProjectId, folder }],
            },
          });
        });
      }
      await user.click(await screen.findByRole("button", { name: "Select" }));
      expect(await screen.findByText(/couldn’t confirm the export folder/)).toBeVisible();
      expect(screen.getByRole("button", { name: "Review copy" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Choose folder…" })).toBeEnabled();
      expect(prepare).not.toHaveBeenCalled();
    },
  );

  it("keeps a nested folder and the historical version through refresh and recovers a lost receipt", async () => {
    const user = userEvent.setup();
    const fixture = folderCopyFixture();
    const choose = vi.spyOn(fixture, "chooseExportFolder");
    const offers = vi.spyOn(fixture, "exportOffers");
    const prepare = vi.spyOn(fixture, "prepareExport");
    const decide = vi.spyOn(fixture, "decideExport");
    const history = vi.spyOn(fixture, "exportHistory");
    const client = createCanvasClient(readyVersion, undefined, {
      ...fixture,
      get: vi.fn<CanvasClient["get"]>(async (_id, selected) =>
        selected === earlierVersionId
          ? {
              ...readyVersion,
              version: {
                ...readyVersion.version,
                versionId: earlierVersionId,
                sequence: 1,
                definition: { ...canvasFixture, title: "Earlier report" },
              },
            }
          : readyVersion,
      ),
    });
    const tab = { ...canvasTab, initialVersionId: earlierVersionId };
    const { rerender } = render(<CanvasWorkspaceTab tab={tab} client={client} />);
    await screen.findByRole("heading", { name: "Earlier report" });
    await openCanvasTool("Save a copy…");
    expect(await screen.findByRole("button", { name: "Review copy" })).toBeDisabled();
    expect(screen.queryByText("Public link")).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Choose folder…" }));
    await user.click(await screen.findByRole("button", { name: "Studio sync" }));
    await screen.findByRole("button", { name: "Reports" });
    rerender(<CanvasWorkspaceTab tab={tab} client={client} />);
    await user.click(await screen.findByRole("button", { name: "Select" }));
    await waitFor(() =>
      expect(choose).toHaveBeenCalledWith({
        schemaVersion: 1,
        kind: "choose-canvas-export-folder",
        canvasId: quarterlyCanvasId,
        mode: "work",
        candidateId: "77777777-7777-4777-8777-777777777777",
        scope: "project",
        expectedVersion: 0,
      }),
    );
    expect(await screen.findByTestId("canvas-export-folder")).toHaveTextContent(
      "/Studio sync/Reports",
    );
    expect(offers).toHaveBeenLastCalledWith(quarterlyCanvasId, earlierVersionId);
    await user.click(await screen.findByRole("button", { name: "Review copy" }));
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        canvasId: quarterlyCanvasId,
        versionId: earlierVersionId,
        expectedSequence: 1,
        targetId: "folder-on-this-mac",
        format: "markdown",
      }),
    );
    expect(await screen.findByTestId("canvas-export-destination")).toHaveTextContent(copyPath);
    expect(decide).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save a copy" }));
    await user.click(await screen.findByRole("button", { name: "Copy path" }));
    expect(await navigator.clipboard.readText()).toBe(copyPath);
    expect(screen.queryByRole("button", { name: "Review copy" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Done" }));
    await openCanvasTool("Save a copy…");
    await user.click(await screen.findByText("Export history"));
    expect(await screen.findByText(/Version 2 is newer/)).toBeVisible();
    expect(screen.getByText(copyPath)).toBeVisible();
    expect(history).toHaveBeenLastCalledWith(quarterlyCanvasId, "folder");
    expect(decide).toHaveBeenCalledOnce();
    expect(prepare).toHaveBeenCalledOnce();
  });

  it.each(["current", "pinned", "pinned with refreshed offers"] as const)(
    "refreshes open Export history for the %s version and ignores a late reply",
    async (selection) => {
      const pinned = selection !== "current";
      const earlier = { ...readyVersion.version, versionId: earlierVersionId, sequence: 1 };
      const offers = await folderCopyFixture().exportOffers();
      let head = readyVersion.version;
      const tab = pinned ? { ...canvasTab, initialVersionId: earlierVersionId } : canvasTab;
      const delayed = Promise.withResolvers<ReturnType<typeof savedCopyHistory>>();
      const exportHistory = vi
        .fn<NonNullable<CanvasClient["exportHistory"]>>()
        .mockResolvedValueOnce(savedCopyHistory(quarterlyCanvasId, 2))
        .mockReturnValueOnce(delayed.promise)
        .mockResolvedValue(savedCopyHistory(quarterlyCanvasId, 4));
      const client = createCanvasClient(readyVersion, undefined, {
        get: vi.fn<CanvasClient["get"]>(async (_, id) => ({
          ...readyVersion,
          version: id === earlierVersionId ? earlier : head,
        })),
        history: async () => ({
          kind: "ready",
          history: { canvasId: quarterlyCanvasId, currentVersionId: head.versionId, entries: [] },
        }),
        // The history read can observe a newer head than the offered version.
        exportOffers: async () =>
          selection === "pinned" || (pinned && head.sequence === 2)
            ? offers
            : { ...offers, versionId: head.versionId, sequence: head.sequence },
        exportHistory,
        prepareExport: vi
          .fn()
          .mockResolvedValue({ kind: "refused", code: "refused", message: "Not now." }),
        decideExport: vi.fn(),
      });
      const view = () => (
        <CanvasWorkspaceTab tab={tab} client={client} revisionKey={head.versionId} />
      );
      const { rerender } = render(view());
      await openCanvasTool("Export…");
      expect(await screen.findByText(/Version 2 is newer/)).toBeVisible();
      head = { ...head, sequence: 3, versionId: decodeCanvasVersionId(crypto.randomUUID()) };
      rerender(view());
      await waitFor(() => expect(exportHistory).toHaveBeenCalledTimes(2));
      head = { ...head, sequence: 4, versionId: decodeCanvasVersionId(crypto.randomUUID()) };
      rerender(view());
      expect(await screen.findByText(/Version 4 is newer/)).toBeVisible();
      await act(async () => delayed.resolve(savedCopyHistory(quarterlyCanvasId, 3)));
      expect(screen.getByText(/Version 4 is newer/)).toBeVisible();
      expect(exportHistory).toHaveBeenLastCalledWith(quarterlyCanvasId, "all");
      expect(client.prepareExport).not.toHaveBeenCalled();
      expect(client.decideExport).not.toHaveBeenCalled();
      if (pinned) {
        expect(client.get).toHaveBeenCalledExactlyOnceWith(quarterlyCanvasId, earlierVersionId);
        expect(screen.getByTestId("canvas-historical-banner")).toHaveTextContent(
          "viewing version 1",
        );
      }
      const review = screen.getByRole("button", { name: "Review export" });
      if (selection === "pinned with refreshed offers") {
        expect(review).toBeDisabled();
        expect(screen.getByText(/Choose Save a copy to save the version on screen/)).toBeVisible();
        const form = (review as HTMLButtonElement).form;
        if (form === null) throw new Error("Expected an export form");
        fireEvent.submit(form);
        expect(client.prepareExport).not.toHaveBeenCalled();
        expect(client.decideExport).not.toHaveBeenCalled();
        return;
      }
      const user = userEvent.setup();
      await chooseExportDestination(user);
      await user.click(review);
      expect(client.prepareExport).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          versionId: pinned ? earlierVersionId : head.versionId,
          expectedSequence: pinned ? 1 : head.sequence,
        }),
      );
      expect(client.decideExport).not.toHaveBeenCalled();
    },
  );

  it("keeps Export disabled with an explanation while no destination is admitted", async () => {
    const prepareExport = vi.fn();
    const client = createCanvasClient(readyVersion, undefined, {
      exportOffers: vi.fn(async () => ({
        canvasId: quarterlyCanvasId,
        versionId: quarterlyInventoryEntry.currentVersionId,
        sequence: quarterlyInventoryEntry.currentSequence,
        targets: [],
      })),
      prepareExport,
    } as unknown as Partial<CanvasClient>);

    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Signed Q3 report" })).toBeInTheDocument();
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "More artifact actions" }));
    const exportItem = await screen.findByRole("menuitem", { name: /Export/ });
    expect(exportItem).toHaveAttribute("aria-disabled", "true");
    expect(exportItem).toHaveTextContent(/No export destination is installed/);
    await user.click(exportItem);
    expect(screen.queryByRole("dialog", { name: "Export artifact" })).toBeNull();
    expect(prepareExport).not.toHaveBeenCalled();
  });

  it("offers no refresh control when the host transport cannot refresh", async () => {
    render(<CanvasWorkspaceTab tab={canvasTab} client={createCanvasClient(readyVersion)} />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Signed Q3 report" })).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /Refresh artifact/i })).toBeNull();
  });

  it("offers no refresh control when the canvas carries no refreshable source", async () => {
    const refresh = vi.fn();
    const client = createCanvasClient(
      {
        ...readyVersion,
        version: {
          ...readyVersion.version,
          definition: { ...canvasFixture, sourceManifest: [], blocks: [] },
        },
      },
      undefined,
      { refresh } as unknown as Partial<CanvasClient>,
    );

    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);

    await waitFor(() => {
      expect(client.get).toHaveBeenCalled();
    });
    expect(screen.queryByRole("button", { name: /Refresh artifact/i })).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refreshes the canvas and reloads the accepted version", async () => {
    const refresh = vi.fn(async () => ({
      kind: "accepted",
      receipt: {
        schemaVersion: 1,
        kind: "canvas-refresh-receipt",
        requestId: "99999999-9999-4999-8999-999999999999",
        recipeId: "22222222-2222-4222-8222-222222222222",
        canvasId: quarterlyCanvasId,
        outcome: "ready",
        sources: [],
        completedAt: "2026-08-02T09:00:00.000Z",
      },
    }));
    const client = createCanvasClient(readyVersion, undefined, {
      refresh,
    } as unknown as Partial<CanvasClient>);

    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);

    await openCanvasTool("Refresh…");
    fireEvent.click(await screen.findByRole("button", { name: /Refresh artifact/i }));

    await waitFor(() => {
      expect(screen.getByTestId("canvas-refresh-status")).toHaveTextContent("Artifact refreshed.");
    });
    // An accepted, ready refresh appends a version, so the tab reloads the
    // canvas and its history rather than showing stale content.
    expect(client.get).toHaveBeenCalledTimes(2);
    expect(client.history).toHaveBeenCalledTimes(2);
  });

  it("reloads the canvas when a cancel loses the race to a completed refresh", async () => {
    const refresh = vi.fn(() => new Promise(() => {}));
    // The authoritative cancel receipt reports the refresh already finished:
    // a new version was saved, so the tab must reload instead of pretending
    // the previous canvas is unchanged.
    const cancelRefresh = vi.fn(async () => ({
      kind: "accepted",
      receipt: {
        schemaVersion: 1,
        kind: "canvas-refresh-receipt",
        requestId: "99999999-9999-4999-8999-999999999999",
        recipeId: "22222222-2222-4222-8222-222222222222",
        canvasId: quarterlyCanvasId,
        outcome: "ready",
        sources: [],
        completedAt: "2026-08-02T09:00:00.000Z",
      },
    }));
    const client = createCanvasClient(readyVersion, undefined, {
      refresh,
      cancelRefresh,
    } as unknown as Partial<CanvasClient>);

    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);

    await openCanvasTool("Refresh…");
    fireEvent.click(await screen.findByRole("button", { name: /Refresh artifact/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Cancel refresh/i }));

    await waitFor(() => {
      expect(screen.getByTestId("canvas-refresh-status")).toHaveTextContent("Artifact refreshed.");
    });
    expect(cancelRefresh).toHaveBeenCalledTimes(1);
    expect(client.get).toHaveBeenCalledTimes(2);
    expect(client.history).toHaveBeenCalledTimes(2);
  });

  it("refreshes a Work canvas inside the workspace scope the host published", async () => {
    const refresh = vi.fn(async () => ({
      kind: "denied",
      denialCode: "unavailable",
      message: "Host refresh is unavailable.",
    }));
    const client = createCanvasClient(
      {
        ...readyVersion,
        workspace: {
          kind: "work-root",
          projectId: canvasFixture.provenance.projectId,
          rootId: workRootId,
        },
        version: {
          ...readyVersion.version,
          definition: {
            ...canvasFixture,
            provenance: { ...canvasFixture.provenance, mode: "work", threadId: folderThreadId },
          },
        },
      } as unknown as Awaited<ReturnType<CanvasClient["get"]>>,
      undefined,
      { refresh } as unknown as Partial<CanvasClient>,
    );

    render(<CanvasWorkspaceTab tab={{ ...canvasTab, mode: "work" }} client={client} />);

    await openCanvasTool("Refresh…");
    fireEvent.click(await screen.findByRole("button", { name: /Refresh artifact/i }));

    // The scope the host published travels back verbatim; a fabricated
    // `chat-virtual` scope is exactly what the server denies as a mismatch.
    await waitFor(() => {
      expect(refresh).toHaveBeenCalled();
    });
    const [request] = refresh.mock.calls[0] as unknown as [
      { readonly workspace: unknown; readonly recipe: { readonly workspace: unknown } },
    ];
    expect(request.workspace).toEqual({
      kind: "work-root",
      projectId: canvasFixture.provenance.projectId,
      rootId: workRootId,
    });
    expect(request.recipe.workspace).toEqual(request.workspace);
  });

  it("withholds mutation surfaces when the host publishes no workspace scope", async () => {
    const refresh = vi.fn();
    const { workspace: _omitted, ...withoutWorkspace } = readyVersion;
    const client = createCanvasClient(withoutWorkspace, undefined, {
      refresh,
    } as unknown as Partial<CanvasClient>);

    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);

    // The canvas still reads; only the surfaces that would send a scope close.
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Signed Q3 report" })).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /Refresh artifact/i })).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("keeps the document full width and opens a block's comments over it from the margin marker", async () => {
    const author = readyVersion.version.createdBy;
    const thread = (commentId: string, blockId: string, body: string, resolved = false) => ({
      comment: {
        commentId: commentId as never,
        anchor: { kind: "block" as const, blockId: blockId as never },
        author,
        origin: { kind: "host" as const },
        body,
        createdAt: "2026-08-01T21:00:00.000Z" as never,
        ...(resolved ? { resolvedAt: "2026-08-01T22:00:00.000Z" as never } : {}),
      },
      replies: [],
    });
    const comments = vi.fn(async () => ({
      kind: "ready" as const,
      canvasId: quarterlyCanvasId,
      sequence: 3,
      threads: [
        thread("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1", "heading-1", "Rename the overview"),
        thread("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2", "callout-1", "Cite the source"),
        thread("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3", "heading-1", "Already fixed", true),
        thread("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4", "removed-block", "About a deleted block"),
      ],
    }));
    const client = createCanvasClient(readyVersion, undefined, {
      comments,
      comment: vi.fn(),
    } as unknown as Partial<CanvasClient>);

    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);

    // The count appears only once the drawer has loaded the threads, after the
    // Canvas itself has rendered. Under a loaded parallel run that took longer
    // than the one-second default and the test failed before the comments
    // arrived. The wait stays below this test's own budget so a slow load still
    // ends in this query's diagnostic rather than a bare test timeout, with
    // time left for the clicks that follow.
    const toggle = await screen.findByRole(
      "button",
      { name: "Comments, 3 open" },
      { timeout: 10_000 },
    );
    expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(screen.getByRole("button", { name: "1 open comment on Q3 Overview" }));
    expect(screen.getByRole("complementary", { name: "Comments" })).toBeVisible();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Rename the overview")).toBeInTheDocument();
    expect(screen.queryByText("Cite the source")).toBeNull();
    expect(screen.queryByText("Already fixed")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.getByText("Cite the source")).toBeInTheDocument();
    expect(screen.getByText("About a deleted block")).toBeInTheDocument();
    expect(screen.getByText("No longer on the artifact")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Resolved" }));
    expect(screen.getByText("Already fixed")).toBeInTheDocument();
    expect(screen.queryByText("Rename the overview")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Close comments" }));
    expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
  }, 15_000);

  it("moves focus into the comments drawer so Escape closes it and returns to the marker", async () => {
    const comments = vi.fn(async () => ({
      kind: "ready" as const,
      canvasId: quarterlyCanvasId,
      sequence: 3,
      threads: [],
    }));
    const client = createCanvasClient(readyVersion, undefined, {
      comments,
      comment: vi.fn(),
    } as unknown as Partial<CanvasClient>);

    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);

    const marker = await screen.findByRole("button", { name: "Comment on Q3 Overview" });
    marker.focus();
    fireEvent.click(marker);
    const close = screen.getByRole("button", { name: "Close comments" });
    await waitFor(() => expect(screen.getByLabelText("New comment")).toHaveFocus());

    fireEvent.keyDown(close, { key: "Escape" });
    expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
    expect(marker).toHaveFocus();
  });

  const text = (blockId: string) => ({
    blockId,
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "rich-text",
    text: "We ship on Friday.",
  });

  it("narrows the text for reading from a control with a glyph of its own", async () => {
    const definition = decodeCanvasDefinition({ ...canvasFixture, blocks: [text("text-1")] });
    const client = createCanvasClient({
      ...readyVersion,
      version: { ...readyVersion.version, definition },
    });
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    const reading = await screen.findByRole("button", { name: "Reading view" });
    // The open book is the Notebook's, and the letter is the Text tool's.
    expect(reading.querySelector(".octant-icon-reading-view")).not.toBeNull();
    expect(document.querySelector("[data-reading]")).toBeNull();
    fireEvent.click(reading);
    expect(reading).toHaveAttribute("aria-pressed", "true");
    expect(document.querySelector('[data-reading="true"]')).not.toBeNull();
  });

  it("names each block's comment marker as the drawer it opens does", async () => {
    const client = createCanvasClient(
      {
        ...readyVersion,
        version: {
          ...readyVersion.version,
          definition: decodeCanvasDefinition({
            ...canvasFixture,
            blocks: [text("text-1"), text("text-2")],
          }),
        },
      },
      undefined,
      {
        comments: async () => ({
          kind: "ready" as const,
          canvasId: quarterlyCanvasId,
          sequence: 0,
          threads: [],
        }),
        comment: vi.fn(),
      } as unknown as Partial<CanvasClient>,
    );
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    expect(
      await screen.findByRole("button", { name: "Comment on We ship on Friday." }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Comment on We ship on Friday. (2)" }));
    expect(await screen.findByRole("combobox", { name: "Comment anchor" })).toHaveTextContent(
      "We ship on Friday. (2)",
    );
  });

  function commentingClient(comment = vi.fn()) {
    const comments = vi.fn(async () => ({
      kind: "ready" as const,
      canvasId: quarterlyCanvasId,
      sequence: 3,
      threads: [],
    }));
    return createCanvasClient(readyVersion, undefined, {
      comments,
      comment,
    } as unknown as Partial<CanvasClient>);
  }

  function inDocument(selector: string): Element {
    const element = document.querySelector(selector);
    if (element === null) throw new Error(`Nothing matches ${selector}`);
    return element;
  }

  // The document's renderers load on demand, so a block arrives after the
  // rail that is drawn beside it.
  const findInDocument = (selector: string) => waitFor(() => inDocument(selector));
  const boardNode = (nodeId: string) =>
    findInDocument(`[data-block-id="diagram-1"] [data-node-id="${nodeId}"]`);

  it("opens comments on the board node a person points at with the Comment tool", async () => {
    render(<CanvasWorkspaceTab tab={canvasTab} client={commentingClient()} />);

    expect(await screen.findByRole("button", { name: "Select" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));
    // `detail` is what tells a pointer's click from a key's.
    fireEvent.click(await boardNode("b"), { detail: 1 });

    expect(screen.getByRole("complementary", { name: "Comments" })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Comment anchor" })).toHaveTextContent(
      "Board · Report",
    );
  });

  it("shows no tools on a Canvas that takes no comments here", async () => {
    render(<CanvasWorkspaceTab tab={canvasTab} client={createCanvasClient(readyVersion)} />);

    await screen.findByRole("heading", { name: "Signed Q3 report" });
    expect(screen.queryByRole("group", { name: "Artifact tools" })).toBeNull();
  });

  it("returns focus to the tool after a second pick, when the drawer already held focus", async () => {
    render(<CanvasWorkspaceTab tab={canvasTab} client={commentingClient()} />);

    const tool = await screen.findByRole("button", { name: "Add comment" });
    tool.focus();
    fireEvent.click(tool);
    fireEvent.click(await boardNode("b"), { detail: 1 });
    const close = screen.getByRole("button", { name: "Close comments" });
    await waitFor(() => expect(screen.getByLabelText("New comment")).toHaveFocus());
    fireEvent.click(await boardNode("a"), { detail: 1 });
    expect(screen.getByRole("combobox", { name: "Comment anchor" })).toHaveTextContent(
      "Board · Ingest",
    );

    fireEvent.keyDown(close, { key: "Escape" });
    expect(tool).toHaveFocus();
  });

  it("marks nothing for an area drag the browser cancelled", async () => {
    render(<CanvasWorkspaceTab tab={canvasTab} client={commentingClient()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Area" }));
    const block = await findInDocument('section[data-block-id="chart-1"]');
    vi.spyOn(block, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 200,
      width: 400,
      height: 200,
    } as DOMRect);
    fireEvent.pointerDown(block, { button: 0, clientX: 200, clientY: 250, pointerId: 1 });
    fireEvent.pointerCancel(block, { clientX: 0, clientY: 0, pointerId: 1 });

    expect(document.querySelector(".canvas-block__area")).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
  });

  it("holds a block's own controls still under the Hand tool, and gives them back on Escape", async () => {
    render(<CanvasWorkspaceTab tab={canvasTab} client={commentingClient()} />);

    const hand = await screen.findByRole("button", { name: "Hand" });
    fireEvent.click(hand);
    const marker = await screen.findByRole("button", { name: "Comment on Q3 Overview" });
    fireEvent.click(marker, { detail: 1 });
    expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();

    fireEvent.keyDown(hand, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Select" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(marker, { detail: 1 });
    expect(screen.getByRole("complementary", { name: "Comments" })).toBeVisible();
  });

  it("lets a click made from the keyboard through while a tool holds the pointer", async () => {
    render(<CanvasWorkspaceTab tab={canvasTab} client={commentingClient()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Hand" }));
    fireEvent.click(await screen.findByRole("button", { name: "Comment on Q3 Overview" }), {
      detail: 0,
    });
    expect(screen.getByRole("complementary", { name: "Comments" })).toBeVisible();
  });

  it("lands a comment on the area a person drags over a block", async () => {
    const comment = vi.fn(async () => ({
      kind: "accepted" as const,
      canvasId: quarterlyCanvasId,
      sequence: 4,
    }));
    render(<CanvasWorkspaceTab tab={canvasTab} client={commentingClient(comment)} />);

    fireEvent.click(await screen.findByRole("button", { name: "Area" }));
    const block = await findInDocument('section[data-block-id="chart-1"]');
    vi.spyOn(block, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 200,
      width: 400,
      height: 200,
    } as DOMRect);
    fireEvent.pointerDown(block, { button: 0, clientX: 200, clientY: 250, pointerId: 1 });
    fireEvent.pointerMove(block, { clientX: 300, clientY: 350, pointerId: 1 });
    fireEvent.pointerUp(block, { clientX: 300, clientY: 350, pointerId: 1 });

    // The marked area waits on the block, washed, until it has its comment.
    const mark = inDocument('section[data-block-id="chart-1"] > .canvas-block__area');
    expect(mark).toHaveAttribute("data-draft", "true");
    expect(mark).toHaveStyle({ left: "25%", top: "25%", width: "25%", height: "50%" });

    fireEvent.change(await screen.findByRole("textbox", { name: "New comment" }), {
      target: { value: "This dip looks wrong" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(comment).toHaveBeenCalledTimes(1));
    expect(comment).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "canvas-comment-add",
        body: "This dip looks wrong",
        anchor: expect.objectContaining({
          kind: "region",
          blockId: "chart-1",
          x: 25,
          y: 25,
          width: 25,
          height: 50,
        }),
      }),
    );
    await waitFor(() => expect(document.querySelector(".canvas-block__area")).toBeNull());
  });

  it("lands a comment on the line a person draws over a block with the Pen", async () => {
    const comment = vi.fn(async () => ({
      kind: "accepted" as const,
      canvasId: quarterlyCanvasId,
      sequence: 4,
    }));
    render(<CanvasWorkspaceTab tab={canvasTab} client={commentingClient(comment)} />);

    fireEvent.click(await screen.findByRole("button", { name: "Pen" }));
    const block = await findInDocument('section[data-block-id="chart-1"]');
    vi.spyOn(block, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 200,
      width: 400,
      height: 200,
    } as DOMRect);
    fireEvent.pointerDown(block, { button: 0, clientX: 200, clientY: 250, pointerId: 1 });
    fireEvent.pointerMove(block, { clientX: 300, clientY: 300, pointerId: 1 });
    fireEvent.pointerUp(block, { clientX: 400, clientY: 250, pointerId: 1 });

    const line = inDocument('section[data-block-id="chart-1"] > .canvas-block__stroke');
    expect(line).toHaveAttribute("data-draft", "true");
    expect(line.querySelector("polyline")).toHaveAttribute("points", "25,25 50,50 75,25");

    fireEvent.change(await screen.findByRole("textbox", { name: "New comment" }), {
      target: { value: "Why does it peak here?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(comment).toHaveBeenCalledTimes(1));
    expect(comment).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "canvas-comment-add",
        anchor: expect.objectContaining({
          kind: "stroke",
          blockId: "chart-1",
          points: [
            { x: 25, y: 25 },
            { x: 50, y: 50 },
            { x: 75, y: 25 },
          ],
        }),
      }),
    );
  });

  it("pins a note where a person clicks with the Text tool and draws its words there", async () => {
    const author = readyVersion.version.createdBy;
    const threads: Array<unknown> = [];
    const comment = vi.fn(async (command: { anchor: unknown; body: string; commentId: string }) => {
      threads.push({
        comment: {
          commentId: command.commentId,
          anchor: command.anchor,
          author,
          origin: { kind: "host" as const },
          body: command.body,
          createdAt: "2026-08-01T21:00:00.000Z",
        },
        replies: [],
      });
      return { kind: "accepted" as const, canvasId: quarterlyCanvasId, sequence: 4 };
    });
    const client = createCanvasClient(readyVersion, undefined, {
      comments: vi.fn(async () => ({
        kind: "ready" as const,
        canvasId: quarterlyCanvasId,
        sequence: 3,
        threads: [...threads],
      })),
      comment,
    } as unknown as Partial<CanvasClient>);
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);

    fireEvent.click(await screen.findByRole("button", { name: "Text" }));
    const block = await findInDocument('section[data-block-id="chart-1"]');
    vi.spyOn(block, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 200,
      width: 400,
      height: 200,
    } as DOMRect);
    fireEvent.click(block, { detail: 1, clientX: 200, clientY: 300 });

    const pin = inDocument('section[data-block-id="chart-1"] > .canvas-block__note');
    expect(pin).toHaveAttribute("data-draft", "true");
    expect(pin).toHaveStyle({ left: "25%", top: "50%" });

    fireEvent.change(await screen.findByRole("textbox", { name: "New comment" }), {
      target: { value: "Label this axis" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(comment).toHaveBeenCalledTimes(1));
    expect(comment).toHaveBeenCalledWith(
      expect.objectContaining({
        anchor: expect.objectContaining({ kind: "region", x: 25, y: 50, width: 0, height: 0 }),
      }),
    );
    await waitFor(() =>
      expect(
        inDocument('section[data-block-id="chart-1"] > .canvas-block__note[data-draft="false"]'),
      ).toHaveTextContent("Label this axis"),
    );
  });

  it("keeps a finger's drag for the Area and Pen tools alone, so the page does not scroll under a mark", () => {
    for (const tool of ["area", "pen"]) {
      expect(cssDeclarations(`.canvas-tool-surface[data-tool="${tool}"] *`)["touch-action"]).toBe(
        "none",
      );
    }
    expect(
      cssDeclarations('.canvas-tool-surface[data-tool="hand"] *')["touch-action"],
    ).toBeUndefined();
  });

  it("takes no area on a board, whose picture moves under its block", async () => {
    render(<CanvasWorkspaceTab tab={canvasTab} client={commentingClient()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Area" }));
    const block = await findInDocument('section[data-block-id="diagram-1"]');
    vi.spyOn(block, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 200,
    } as DOMRect);
    const board = await findInDocument('section[data-block-id="diagram-1"] .canvas-board__svg');
    fireEvent.pointerDown(board, { button: 0, clientX: 50, clientY: 50, pointerId: 1 });
    fireEvent.pointerUp(board, { clientX: 250, clientY: 150, pointerId: 1 });

    expect(document.querySelector(".canvas-block__area")).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
  });

  it("opens a table row's comments from its marker and returns focus there on Escape", async () => {
    const author = readyVersion.version.createdBy;
    const onRow = (commentId: string, rowId: string, body: string) => ({
      comment: {
        commentId: commentId as never,
        anchor: { kind: "row" as const, blockId: "vendors" as never, rowId: rowId as never },
        author,
        origin: { kind: "host" as const },
        body,
        createdAt: "2026-08-01T21:00:00.000Z" as never,
      },
      replies: [],
    });
    const comments = vi.fn(async () => ({
      kind: "ready" as const,
      canvasId: quarterlyCanvasId,
      sequence: 2,
      threads: [
        onRow("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1", "globex", "Globex is cheaper"),
        onRow("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab2", "hooli", "Hooli dropped out"),
      ],
    }));
    const withTable = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        definition: {
          ...canvasFixture,
          blocks: [
            {
              blockId: "vendors",
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "table" as const,
              columns: [{ id: "vendor", label: "Vendor", type: "text" as const }],
              rows: [
                { id: "acme", cells: ["Acme"] },
                { id: "globex", cells: ["Globex"] },
              ],
            },
          ],
        },
      },
    };
    const client = createCanvasClient(withTable as never, undefined, {
      comments,
      comment: vi.fn(),
    } as unknown as Partial<CanvasClient>);

    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);

    const marker = await screen.findByRole(
      "button",
      { name: "1 open comment on row Globex" },
      { timeout: 10_000 },
    );
    // The thread on a row that is gone still counts on its table's marker.
    expect(screen.getByRole("button", { name: "2 open comments on Table" })).toBeInTheDocument();
    marker.focus();
    fireEvent.click(marker);
    const close = screen.getByRole("button", { name: "Close comments" });
    await waitFor(() => expect(screen.getByLabelText("New comment")).toHaveFocus());
    expect(screen.getByText("Globex is cheaper")).toBeInTheDocument();
    expect(screen.queryByText("Hooli dropped out")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.getByText("Hooli dropped out")).toBeInTheDocument();
    expect(screen.getByText("No longer on the artifact")).toBeInTheDocument();

    fireEvent.keyDown(close, { key: "Escape" });
    expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
    expect(marker).toHaveFocus();
  }, 15_000);

  it("compares the selected version with the one before it, block by block", async () => {
    const olderVersionId = "45454545-4545-4545-8545-454545454545";
    const blocks = canvasFixture.blocks;
    const olderDefinition = {
      ...canvasFixture,
      title: "Draft Q3 report",
      blocks: [
        { ...blocks[0], text: "Q3 Draft" },
        ...blocks.slice(2),
        { schemaVersion: CANVAS_SCHEMA_VERSION, blockId: "dropped-1", kind: "divider" },
      ],
    } as unknown as typeof canvasFixture;
    const entry = (versionId: string, sequence: number) => ({
      versionId: versionId as never,
      sequence,
      schemaVersion: 1,
      title: quarterlyInventoryEntry.title,
      createdAt: "2026-08-01T21:00:00.000Z" as never,
      createdBy: readyVersion.version.createdBy,
      providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
      modelId: "octant-test-model" as never,
    });
    const client = createCanvasClient(
      readyVersion,
      {
        kind: "ready",
        history: {
          canvasId: quarterlyCanvasId,
          currentVersionId: quarterlyInventoryEntry.currentVersionId,
          entries: [
            entry(
              quarterlyInventoryEntry.currentVersionId,
              quarterlyInventoryEntry.currentSequence,
            ),
            entry(olderVersionId, 1),
          ],
        },
      } as unknown as Awaited<ReturnType<CanvasClient["history"]>>,
      {
        get: vi.fn(async (_canvasId, versionId) =>
          versionId === olderVersionId
            ? {
                ...readyVersion,
                version: {
                  ...readyVersion.version,
                  versionId: olderVersionId as never,
                  sequence: 1,
                  definition: olderDefinition,
                },
              }
            : readyVersion,
        ),
      },
    );

    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    await screen.findByRole("heading", { name: "Signed Q3 report" });
    await openVersionHistory();
    fireEvent.click(await screen.findByRole("button", { name: "Compare with v1" }));

    const changes = await screen.findByRole("region", {
      name: `Changes from v1 to v${String(quarterlyInventoryEntry.currentSequence)}`,
    });
    expect(changes).toHaveTextContent("Title changed from “Draft Q3 report”.");
    expect(changes).toHaveTextContent("ChangedQ3 Overview");
    expect(changes).toHaveTextContent("AddedRich text");
    expect(changes).toHaveTextContent("RemovedDivider");
  });

  it("refetches export offers after a revision advances the canvas", async () => {
    const exportOffers = vi.fn(async () => ({
      schemaVersion: 1 as const,
      canvasId: quarterlyCanvasId,
      versionId: quarterlyInventoryEntry.currentVersionId,
      targets: [],
    }));
    const revise = vi.fn(async () => ({ kind: "accepted" as const }));
    const client = createCanvasClient(readyVersion, undefined, {
      exportOffers,
      revise,
    } as unknown as Partial<CanvasClient>);
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    await screen.findByRole("heading", { name: "Signed Q3 report" });
    await waitFor(() => expect(exportOffers).toHaveBeenCalledTimes(1));

    await openCanvasTool("Refine…");
    fireEvent.change(screen.getByRole("textbox", { name: "Revision prompt" }), {
      target: { value: "Tighten the summary" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Revise" }));
    await waitFor(() => expect(exportOffers).toHaveBeenCalledTimes(2));
  });
  describe("Allow network", () => {
    const withPrototype = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        definition: {
          ...readyVersion.version.definition,
          blocks: [
            {
              blockId: "live" as never,
              schemaVersion: 18 as const,
              kind: "design" as const,
              title: "Live board",
              size: "document" as const,
              runsScript: true as const,
              frames: [{ frameId: "board" as never, title: "Board", html: "<p>Board</p>" }],
            },
          ],
        },
      },
    };
    const switchOf = (allowed: boolean) => ({
      runDesign: vi.fn(async () => ({ kind: "refused" as const, reason: "Not run in this test." })),
      networkAccess: vi.fn(async () => ({
        kind: "canvas-network-access" as const,
        canvasId: quarterlyCanvasId,
        allowed,
      })),
      setNetworkAccess: vi.fn(async (command: { readonly allowed: boolean }) => ({
        kind: "canvas-network-access" as const,
        canvasId: quarterlyCanvasId,
        allowed: command.allowed,
      })),
    });

    it("offers the switch on a Canvas with a prototype and shows Network on while it holds", async () => {
      const user = userEvent.setup();
      const host = switchOf(false);
      render(
        <CanvasWorkspaceTab
          client={createCanvasClient(withPrototype, undefined, host)}
          tab={canvasTab}
        />,
      );
      await screen.findByRole("region", { name: /Live board/ });
      expect(screen.queryByRole("button", { name: "Network on" })).toBeNull();

      await openCanvasTool("Allow network…");
      await user.click(await screen.findByRole("switch", { name: "Allow network" }));
      expect(host.setNetworkAccess).toHaveBeenCalledWith(
        expect.objectContaining({ canvasId: quarterlyCanvasId, allowed: true }),
      );
      await waitFor(() =>
        expect(screen.getByRole("switch", { name: "Allow network" })).toBeChecked(),
      );
      await user.keyboard("{Escape}");
      expect(await screen.findByRole("button", { name: "Network on" })).toBeVisible();
      expect(screen.getByText(/Network on: this prototype can fetch/)).toBeVisible();
    });

    it("offers the switch in the desktop app, where a prototype is drawn from the prototype host", async () => {
      const bridge = () => undefined;
      (window as { octantHost?: unknown }).octantHost = {
        setProviderCredential: bridge,
        providerCredentialStatus: bridge,
        clearProviderCredential: bridge,
        listProviderApiKeys: bridge,
        addProviderApiKey: bridge,
      };
      try {
        const host = switchOf(true);
        render(
          <CanvasWorkspaceTab
            client={createCanvasClient(withPrototype, undefined, host)}
            tab={canvasTab}
          />,
        );
        await screen.findByRole("region", { name: /Live board/ });
        expect(await screen.findByRole("button", { name: "Network on" })).toBeVisible();
        expect(host.networkAccess).toHaveBeenCalledWith(quarterlyCanvasId);
        await openCanvasTool("Allow network…");
        expect(await screen.findByRole("switch", { name: "Allow network" })).toBeChecked();
      } finally {
        delete (window as { octantHost?: unknown }).octantHost;
      }
    });

    it("offers no switch on a Canvas with no prototype, or where the host has none", async () => {
      const host = switchOf(true);
      const { unmount } = render(
        <CanvasWorkspaceTab
          client={createCanvasClient(readyVersion, undefined, host)}
          tab={canvasTab}
        />,
      );
      await screen.findByRole("button", { name: /^Version history/ });
      expect(host.networkAccess).not.toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "Network on" })).toBeNull();
      unmount();

      render(<CanvasWorkspaceTab client={createCanvasClient(withPrototype)} tab={canvasTab} />);
      await screen.findByRole("region", { name: /Live board/ });
      expect(screen.queryByRole("button", { name: "Network on" })).toBeNull();
      const more = screen.queryByRole("button", { name: "More artifact actions" });
      if (more !== null) {
        await userEvent.setup().click(more);
        expect(screen.queryByRole("menuitem", { name: "Allow network…" })).toBeNull();
      }
    });
  });

  it("sends this window's frame theme with an HTML export of a Canvas that holds a design, and with no other export", async () => {
    const offers = (formats: ReadonlyArray<string>) =>
      vi.fn(async () => ({
        schemaVersion: 1 as const,
        kind: "canvas-export-offers" as const,
        canvasId: quarterlyCanvasId,
        versionId: quarterlyInventoryEntry.currentVersionId,
        sequence: quarterlyInventoryEntry.currentSequence,
        targets: [{ targetId: "reading-copy", label: "Reading copy", formats, status: "ready" }],
      }));
    const withDesign = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        definition: {
          ...readyVersion.version.definition,
          blocks: [
            {
              blockId: "spec",
              schemaVersion: 16,
              kind: "design",
              title: "Spec",
              size: "document",
              frames: [
                { frameId: "spec", title: "Spec", html: "<article><h1>Ranking</h1></article>" },
              ],
            },
          ],
        },
      },
    };
    const review = async (version: unknown, formats: ReadonlyArray<string>) => {
      const prepareExport = vi.fn(async (_request: { readonly frameTheme?: unknown }) => ({
        kind: "refused" as const,
        code: "refused" as const,
        message: "Not this time.",
      }));
      const view = render(
        <CanvasWorkspaceTab
          tab={canvasTab}
          client={createCanvasClient(version as typeof readyVersion, undefined, {
            exportOffers: offers(formats),
            prepareExport,
            decideExport: vi.fn(),
          } as unknown as Partial<CanvasClient>)}
        />,
      );
      await openCanvasTool("Export…");
      await chooseExportDestination(userEvent.setup());
      fireEvent.click(await screen.findByRole("button", { name: "Review export" }));
      await waitFor(() => expect(prepareExport).toHaveBeenCalledTimes(1));
      view.unmount();
      return prepareExport.mock.calls[0]?.[0];
    };

    // The export has no Octant page to read the theme from, so the window
    // hands over the scheme and tokens it draws the design with.
    document.documentElement.style.setProperty("--oct-fg", "rgb(240, 240, 240)");
    try {
      const themed = await review(withDesign, ["html"]);
      expect(themed?.frameTheme).toMatchObject({
        scheme: expect.stringMatching(/^(light|dark)$/),
        tokens: expect.arrayContaining([["--oct-fg", "rgb(240, 240, 240)"]]),
      });
      expect(await review(withDesign, ["markdown"])).not.toHaveProperty("frameTheme");
      expect(await review(readyVersion, ["html"])).not.toHaveProperty("frameTheme");
    } finally {
      document.documentElement.style.removeProperty("--oct-fg");
    }
  });

  it("saves and copies the version on screen as one HTML file, saying only what happened", async () => {
    const ready = {
      kind: "ready" as const,
      canvasId: quarterlyCanvasId,
      versionId: quarterlyInventoryEntry.currentVersionId,
      fileName: "Signed Q3 report.html",
      html: "<!DOCTYPE html><html><body><h1>Signed Q3 report</h1></body></html>\n",
      writesDesignMarkup: false,
      imagesLeftOut: 0,
    };
    const htmlFile = vi.fn(async () => ready as never);
    render(
      <CanvasWorkspaceTab
        tab={canvasTab}
        client={createCanvasClient(readyVersion, undefined, {
          htmlFile,
        } as unknown as Partial<CanvasClient>)}
      />,
    );

    // Copy writes the host's file to the clipboard and nowhere else. The user
    // is set up first, because setting one up installs its own clipboard.
    const user = userEvent.setup();
    const choose = async (label: string) => {
      await user.click(await screen.findByRole("button", { name: "More artifact actions" }));
      await user.click(await screen.findByRole("menuitem", { name: label }));
    };
    const writeText = vi.fn(async (_value: string) => undefined);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      await choose("Copy HTML");
      expect(await screen.findByTestId("canvas-html-file-status")).toHaveTextContent(
        "Copied the artifact as HTML.",
      );
      expect(writeText).toHaveBeenCalledWith(ready.html);
      expect(htmlFile).toHaveBeenLastCalledWith({
        schemaVersion: 1,
        kind: "canvas-html-file",
        canvasId: quarterlyCanvasId,
        versionId: quarterlyInventoryEntry.currentVersionId,
      });

      // A refused clipboard is reported, never claimed as a copy.
      writeText.mockRejectedValueOnce(new Error("denied"));
      await choose("Copy HTML");
      await waitFor(() =>
        expect(screen.getByTestId("canvas-html-file-status")).toHaveTextContent(
          "The clipboard refused the HTML.",
        ),
      );
    } finally {
      if (clipboard === undefined) Reflect.deleteProperty(navigator, "clipboard");
      else Object.defineProperty(navigator, "clipboard", clipboard);
    }

    // Save downloads the same file under the Canvas's own name.
    const createObjectURL = vi.fn((_blob: Blob) => "blob:canvas-html");
    const revokeObjectURL = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    const clicked: Array<{ readonly download: string; readonly href: string }> = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push({ download: this.download, href: this.href });
    });
    try {
      await openCanvasTool("Save as HTML file");
      await waitFor(() =>
        expect(screen.getByTestId("canvas-html-file-status")).toHaveTextContent(
          "Saved Signed Q3 report.html.",
        ),
      );
      expect(clicked).toEqual([{ download: "Signed Q3 report.html", href: "blob:canvas-html" }]);
      const blob = createObjectURL.mock.calls[0]?.[0];
      expect(blob?.type).toBe("text/html;charset=utf-8");
      expect(await blob?.text()).toBe(ready.html);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:canvas-html");

      // A host refusal is the host's own words.
      htmlFile.mockResolvedValueOnce({
        kind: "refused",
        code: "too-large",
        message: "This artifact is too large for one HTML file (over 7 MB).",
      } as never);
      await openCanvasTool("Save as HTML file");
      await waitFor(() =>
        expect(screen.getByTestId("canvas-html-file-status")).toHaveTextContent(
          "This artifact is too large for one HTML file (over 7 MB).",
        ),
      );
      expect(clicked).toHaveLength(1);
    } finally {
      click.mockRestore();
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it("offers no HTML file actions on a host without the route", async () => {
    const user = userEvent.setup();
    render(<CanvasWorkspaceTab tab={canvasTab} client={createCanvasClient(readyVersion)} />);
    await screen.findByText("Q3 Overview");
    const more = screen.queryByRole("button", { name: "More artifact actions" });
    if (more !== null) {
      await user.click(more);
      expect(screen.queryByRole("menuitem", { name: "Copy HTML" })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: "Save as HTML file" })).toBeNull();
    }
  });

  it.each([false, true])(
    "keeps an explicit folder destination when a new version only offers a public link (retry %s)",
    async (retry) => {
      const user = userEvent.setup();
      const offers = await folderCopyFixture().exportOffers();
      const [folder, publisher] = offers.targets;
      if (!folder || !publisher) throw new Error("Expected a folder and a publisher.");
      const nextVersionId = decodeCanvasVersionId("99999999-9999-4999-8999-999999999999");
      const nextSequence = readyVersion.version.sequence + 1;
      const nextOffers: typeof offers = {
        ...offers,
        versionId: nextVersionId,
        sequence: nextSequence,
        targets: [publisher, { ...folder, status: "refused", message: "Folder unavailable." }],
      };
      const prepareExport = vi.fn();
      const client = createCanvasClient(readyVersion, undefined, {
        get: vi
          .fn<CanvasClient["get"]>()
          .mockResolvedValueOnce(readyVersion)
          .mockResolvedValue({
            ...readyVersion,
            version: { ...readyVersion.version, versionId: nextVersionId, sequence: nextSequence },
          }),
        exportOffers: vi
          .fn()
          .mockResolvedValueOnce({
            ...offers,
            versionId: readyVersion.version.versionId,
            sequence: readyVersion.version.sequence,
            targets: [publisher, { ...folder, status: "ready" }],
          })
          .mockImplementationOnce(async () => {
            if (retry) throw new Error("Offline");
            return nextOffers;
          })
          .mockResolvedValue(nextOffers),
        prepareExport,
        decideExport: vi.fn(),
      });
      const { rerender } = render(
        <CanvasWorkspaceTab
          tab={canvasTab}
          client={client}
          revisionKey={readyVersion.version.versionId}
        />,
      );
      await openCanvasTool("Export…");
      await user.click(await screen.findByRole("combobox", { name: "Destination" }));
      await user.click(await screen.findByRole("option", { name: /A folder on this computer/ }));
      expect(screen.getByRole("button", { name: "Review export" })).toBeEnabled();

      rerender(<CanvasWorkspaceTab tab={canvasTab} client={client} revisionKey={nextVersionId} />);
      if (retry) {
        const again = await screen.findByRole("button", { name: "Try again" });
        expect(screen.queryByRole("button", { name: "Review export" })).not.toBeInTheDocument();
        expect(
          screen.queryByText("No export destination is installed yet."),
        ).not.toBeInTheDocument();
        await user.click(again);
      }
      expect(
        await screen.findByText("Folder unavailable.", { selector: ".artifact-line__detail" }),
      ).toBeVisible();
      expect(screen.getByRole("combobox", { name: "Destination" })).toHaveTextContent(folder.label);
      expect(screen.getByRole("button", { name: "Review export" })).toBeDisabled();
      expect(prepareExport).not.toHaveBeenCalled();
    },
  );

  it("resets an open export review when the canvas advances to a new version", async () => {
    const nextVersionId = "99999999-9999-4999-8999-999999999999";
    const offerFor = (versionId: string, sequence: number) => ({
      schemaVersion: 1 as const,
      kind: "canvas-export-offers" as const,
      canvasId: quarterlyCanvasId,
      versionId,
      sequence,
      targets: [
        {
          targetId: "reading-copy",
          label: "Reading copy",
          formats: ["markdown"],
          status: "ready",
        },
      ],
    });
    const exportOffers = vi
      .fn()
      .mockResolvedValueOnce(
        offerFor(quarterlyInventoryEntry.currentVersionId, quarterlyInventoryEntry.currentSequence),
      )
      .mockResolvedValue(offerFor(nextVersionId, quarterlyInventoryEntry.currentSequence + 1));
    let finishRevise: (() => void) | undefined;
    const revise = vi.fn(
      () =>
        new Promise<{ kind: "accepted" }>((resolve) => {
          finishRevise = () => resolve({ kind: "accepted" });
        }),
    );
    const prepareExport = vi.fn(async () => ({
      kind: "approval" as const,
      card: {
        schemaVersion: 1,
        kind: "canvas-export-approval",
        approvalId: "44444444-4444-4444-8444-444444444444",
        canvasId: quarterlyCanvasId,
        versionId: quarterlyInventoryEntry.currentVersionId,
        sequence: quarterlyInventoryEntry.currentSequence,
        targetId: "reading-copy",
        destinationLabel: "Reading copy",
        format: "markdown",
        title: "Signed Q3 report",
        payload: "# Signed Q3 report\n",
        payloadDigest: skillDigest,
        byteLength: 20,
        expiresAt: "2026-08-01T21:05:00.000Z",
      },
    }));
    const client = createCanvasClient(readyVersion, undefined, {
      exportOffers,
      prepareExport,
      decideExport: vi.fn(),
      revise,
    } as unknown as Partial<CanvasClient>);
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    await screen.findByRole("heading", { name: "Signed Q3 report" });
    await waitFor(() => expect(exportOffers).toHaveBeenCalledTimes(1));

    await openCanvasTool("Refine…");
    fireEvent.change(screen.getByRole("textbox", { name: "Revision prompt" }), {
      target: { value: "Tighten the summary" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Revise" }));
    await waitFor(() => expect(revise).toHaveBeenCalledTimes(1));

    // The revision keeps running after the dialog closes, so it can land while
    // the person is already reviewing an export of the older version.
    const user = userEvent.setup();
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Refine artifact" })).toBeNull(),
    );
    await openCanvasTool("Export…");
    await chooseExportDestination(user);
    await user.click(await screen.findByRole("button", { name: "Review export" }));
    expect(await screen.findByText("Export to Reading copy")).toBeInTheDocument();

    await act(async () => {
      finishRevise?.();
    });
    await waitFor(() => expect(exportOffers).toHaveBeenCalledTimes(2));

    expect(await screen.findByRole("button", { name: "Review export" })).toBeInTheDocument();
    expect(screen.queryByText("Export to Reading copy")).toBeNull();
  });

  it("keeps a sticky table header inside the document, under the comments drawer", async () => {
    const client = createCanvasClient(readyVersion, undefined, {
      comments: vi.fn(async () => ({
        kind: "ready" as const,
        canvasId: quarterlyCanvasId,
        sequence: 0,
        threads: [],
      })),
      comment: vi.fn(),
    } as unknown as Partial<CanvasClient>);
    const { container } = render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);

    fireEvent.click(await screen.findByRole("button", { name: "Comments" }));
    const drawer = screen.getByRole("complementary", { name: "Comments" });
    // A wide tab gives the open drawer its own room beside the document.
    expect(container.querySelector(".canvas-workspace-tab__body")).toHaveAttribute(
      "data-drawer",
      "open",
    );
    const header = container.querySelector(".canvas-block__table-grid th");
    const document = container.querySelector(".canvas-workspace-tab__document");
    expect(header).not.toBeNull();
    expect(document).not.toBeNull();

    // A sticky header raises itself above its scrolling rows. It may only do
    // that inside the document's own stacking context; the drawer is outside
    // it and above it, so its Comment button is the topmost thing it covers.
    expect(document?.contains(header ?? null)).toBe(true);
    expect(document?.contains(drawer)).toBe(false);
    expect(cssDeclarations(".canvas-workspace-tab__document")).toMatchObject({
      isolation: "isolate",
      overflow: "auto",
    });
    expect(Number(cssDeclarations(".canvas-workspace-tab__drawer")["z-index"])).toBeGreaterThan(0);
    // The drawer is laid over the body, not over the scrolled document, so
    // scrolling a long Canvas no longer carries the drawer away with it.
    expect(cssDeclarations(".canvas-workspace-tab__body").overflow).not.toBe("auto");
    // In the dock and its narrow sheet the tab is given a bounded height, so
    // it is the document that scrolls under a drawer that stays in view: the
    // sheet stands between a top and a bottom edge of its own.
    expect(cssDeclarations(".dock-canvas-tool:has(> .canvas-workspace-tab)", dockCss).height).toBe(
      "100%",
    );
    const sheet = cssDeclarations(
      '.workspace-layer > .right-utility-dock[data-sheet="true"]',
      sheetCss,
    );
    expect(sheet).toMatchObject({ position: "absolute", top: "var(--oct-pane-header-h)" });
    expect(sheet.bottom).toMatch(/^min\(/);
  });

  it("pins the row comment gutter to the left edge, opaque, so markers stay in view while a wide table scrolls", () => {
    // jsdom has no layout, so this holds the rules: a pinned cell that is not
    // opaque lets the scrolled columns show through it, and the corner cell
    // must ride above both the sticky header and the pinned gutter.
    const gutter = cssDeclarations(".canvas-block__table-grid .canvas-block__table-comment");
    expect(gutter).toMatchObject({ position: "sticky", left: "0" });
    // Its warm surface is a tint on glass, so the header's own ground lies under it:
    // a solid colour, covered over a picture with a piece of the sheet.
    const ground = { "background-color": "var(--canvas-ground, var(--oct-surface))" };
    expect(gutter).toMatchObject({
      ...ground,
      background: "linear-gradient(var(--oct-surface-warm) 0 0), var(--canvas-cover, none)",
    });
    expect(cssDeclarations(".canvas-block__table-grid thead th")).toMatchObject({
      ...ground,
      background: "var(--canvas-cover, none)",
    });
    expect(cssDeclarations(".canvas-block__table-grid [data-pinned]")).toMatchObject(ground);
    expect(
      cssDeclarations(".canvas-block__table-grid th.canvas-block__table-comment")["z-index"],
    ).toBe("calc(var(--oct-z-sticky) + 1)");
  });

  it("keeps what a suggested change is about in view where the row is narrow", () => {
    // jsdom has no layout, so this holds the rules. On a phone the answers and
    // the decision left the label no width: the row said "Rejected" of nothing.
    // In the side panel the line stands in the tab's own column, where the
    // toolbar's full width would be the panel's full height.
    for (const notice of [".canvas-suggestion-notice", ".canvas-workspace-tab__notice"]) {
      expect(cssDeclarations(`.canvas-workspace-tab > ${notice}`).flex, notice).toBe("none");
    }
    expect(cssDeclarations(".canvas-suggestion-review__head")["flex-wrap"]).toBe("wrap");
    expect(cssDeclarations(".canvas-suggestion-review__label").flex).toBe("1 1 12ch");
    expect(cssDeclarations(".canvas-suggestion-review__actions")["margin-inline-start"]).toBe(
      "auto",
    );
  });

  it("hides a narrow Studio bar's zoom buttons only where a wheel and keys can zoom", () => {
    const rules = designStudioCss.replace(/\s+/g, " ");
    const hidden =
      ".design-studio__topbar .canvas-board__zoom-group > .shell-icon-button { display: none; }";
    expect(rules.split(hidden)).toHaveLength(2);
    expect(rules).toContain(`@media (pointer: fine) { ${hidden} }`);
  });

  it("never lets a long unbreakable title widen the tab past its column", () => {
    // jsdom has no layout, so this holds the three rules that measured the
    // 446px Canvas tab in a 411px dock column back to 411px: the dock's grid
    // track and the tab may shrink below their content, and a heading breaks
    // inside a word rather than set that content width.
    expect(cssDeclarations(".dock-canvas-tool", dockCss)["grid-template-columns"]).toBe(
      "minmax(0, 1fr)",
    );
    expect(cssDeclarations(".canvas-workspace-tab")["min-width"]).toBe("0");
    // The same holds inside the tab: the drawer's anchor picker and the
    // version history name blocks and versions by those titles.
    for (const grid of [
      ".canvas-comments__thread",
      ".canvas-comments__compose",
      ".canvas-workspace-tab__versions",
    ]) {
      expect(cssDeclarations(grid)["grid-template-columns"], grid).toBe("minmax(0, 1fr)");
    }
    expect(cssDeclarations(".canvas-comments")["min-width"]).toBe("0");
    expect(cssDeclarations(".canvas-version-history__item")).toMatchObject({
      "white-space": "normal",
      "overflow-wrap": "anywhere",
    });
    for (const heading of [".canvas-view__header h1", ".canvas-block__heading"]) {
      expect(cssDeclarations(heading)["overflow-wrap"], heading).toBe("anywhere");
    }
  });

  it("draws a Canvas without a look with its section headings under its title", () => {
    // jsdom has no layout: this holds the rules. Without them a heading block
    // took the page's bare h2, 44px under the Canvas's 22px title.
    const title = cssDeclarations(".canvas-view__header h1")["font-size"];
    expect(title).toBe("var(--oct-text-xl)");
    // Under a look a second heading is that size too, so the title takes the display
    // step where the pane has room for it.
    expect(cssDeclarations(".canvas-view[data-look] > .canvas-view__header h1")["font-size"]).toBe(
      "var(--oct-text-3xl)",
    );
    const lookless = ".canvas-view:not([data-look])";
    expect(cssDeclarations(`${lookless} h1.canvas-block__heading`)["font-size"]).toBe(title);
    expect(cssDeclarations(`${lookless} h2.canvas-block__heading`)["font-size"]).toBe(
      "var(--oct-text-lg)",
    );
    expect(cssDeclarations(`${lookless} .canvas-block__heading`)["font-size"]).toBe(
      "var(--oct-text-base)",
    );
  });

  it("says why an older version cannot be refined", async () => {
    const olderVersionId = "45454545-4545-4545-8545-454545454545";
    const client = createCanvasClient(readyVersion, twoVersionHistory(olderVersionId), {
      get: vi.fn(async (_canvasId, versionId) =>
        versionId === olderVersionId ? versionOf(olderVersionId, 1) : readyVersion,
      ),
    } as unknown as Partial<CanvasClient>);
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    await screen.findByRole("heading", { name: "Signed Q3 report" });

    await openVersionHistory();
    fireEvent.click(await screen.findByTestId("canvas-version-1"));
    await screen.findByText("older");

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "More artifact actions" }));
    const refine = await screen.findByRole("menuitem", { name: "Refine…" });
    expect(refine).toHaveAttribute("aria-disabled", "true");
    expect(refine).toHaveAccessibleDescription("Older versions can't be refined.");
  });

  const shareOverview = async () =>
    decodeCanvasShareOverview({
      schemaVersion: 1,
      kind: "canvas-share-overview",
      canvasId: quarterlyCanvasId,
      hostId: "local",
      projectId: canvasInventoryProjectId,
      sharingEnabled: true,
      owner: readyVersion.version.createdBy,
      snapshots: [],
      accessLog: [],
    });
  const publishedUrl = "https://canvas.octant.sh/s/AAAAAAAAAAAAAAAAAAAAAA";
  const publicShares = async () =>
    decodeCanvasPublicShareList({
      schemaVersion: 1,
      kind: "canvas-public-share-list",
      canvasId: quarterlyCanvasId,
      enabled: true,
      serviceUrl: "https://canvas.octant.sh",
      shares: [
        {
          canvasId: quarterlyCanvasId,
          publicShareId: "AAAAAAAAAAAAAAAAAAAAAA",
          url: publishedUrl,
          serviceUrl: "https://canvas.octant.sh",
          versionId: earlierVersionId,
          sequence: 1,
          publishedAt: readyVersion.version.createdAt,
          updatedAt: readyVersion.version.createdAt,
          expiresAt: null,
          passwordProtected: false,
          status: "active",
        },
      ],
    });

  it("lists public links against the head while viewing history without sharing that snapshot", async () => {
    const client = createCanvasClient(
      versionOf(earlierVersionId, 1),
      twoVersionHistory(earlierVersionId),
      {
        shareOverview,
        publicShares,
        revokePublicShare: vi.fn(),
        exportOffers: folderCopyFixture().exportOffers,
        prepareExport: vi.fn(),
        decideExport: vi.fn(),
      },
    );
    render(
      <CanvasWorkspaceTab
        tab={{ ...canvasTab, initialVersionId: earlierVersionId }}
        client={client}
      />,
    );
    await screen.findByText("older");
    fireEvent.click(await screen.findByRole("button", { name: "Share" }));

    const dialog = await screen.findByRole("dialog", { name: "Share" });
    expect(
      await within(dialog).findByText("Published version 1 · Version 2 is newer."),
    ).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Copy link" })).toBeEnabled();
    expect(within(dialog).getByRole("button", { name: "Revoke" })).toBeEnabled();
    expect(within(dialog).queryByRole("button", { name: "Update" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Keep snapshot" })).toBeNull();
    expect(dialog).not.toHaveAttribute("aria-describedby");
  });

  it("leads from Share to an export with Public link chosen, and says there when links are off", async () => {
    const user = userEvent.setup();
    const offers = await folderCopyFixture().exportOffers();
    const exportOffers = vi.fn(async () => ({
      ...offers,
      canvasId: quarterlyCanvasId,
      versionId: readyVersion.version.versionId,
      sequence: readyVersion.version.sequence,
    }));
    const client = createCanvasClient(readyVersion, undefined, {
      shareOverview,
      publicShares,
      revokePublicShare: vi.fn(),
      exportOffers,
      prepareExport: vi.fn(),
      decideExport: vi.fn(),
    } as unknown as Partial<CanvasClient>);
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    await user.click(await screen.findByRole("button", { name: "Share" }));
    const share = await screen.findByRole("dialog", { name: "Share" });
    await user.click(await within(share).findByRole("button", { name: "Make a public link…" }));

    const dialog = await screen.findByRole("dialog", { name: "Export" });
    const offered = offers.targets.some((target) => String(target.targetId) === "public-link");
    if (offered) {
      expect(await within(dialog).findByLabelText("Destination")).toHaveTextContent("Public link");
    } else {
      expect(await within(dialog).findByTestId("canvas-export-no-public-link")).toHaveTextContent(
        "Public links are off. Turn them on in Settings › Computers & devices › Public links.",
      );
    }
  });

  it("checks the link chosen in Share before offering approval for the current version", async () => {
    const user = userEvent.setup();
    const offers = await folderCopyFixture().exportOffers();
    const { versionId, sequence } = readyVersion.version;
    const prepareExport = vi.fn(async () =>
      decodeCanvasExportPrepareResult({
        kind: "approval",
        card: {
          schemaVersion: 1,
          kind: "canvas-export-approval",
          approvalId: "44444444-4444-4444-8444-444444444444",
          canvasId: quarterlyCanvasId,
          versionId,
          sequence,
          targetId: "public-link",
          destinationLabel: "Public link",
          format: "share-document",
          title: quarterlyInventoryEntry.title,
          payload: "{}",
          payloadDigest: skillDigest,
          byteLength: 2,
          expiresAt: "2026-08-01T21:10:00.000Z",
          destinationLinkTerms: {
            defaultExpiryDays: 30,
            allowsPassword: true,
            updatesLink: "https://canvas.octant.sh/s/BBBBBBBBBBBBBBBBBBBBBB",
          },
        },
      }),
    );
    const client = createCanvasClient(readyVersion, twoVersionHistory(earlierVersionId), {
      publicShares,
      exportOffers: async () => ({ ...offers, versionId, sequence }),
      prepareExport,
      decideExport: vi.fn(),
    });
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    await user.click(await screen.findByRole("button", { name: "Share" }));
    expect(await screen.findByText(publishedUrl)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Update" }));
    expect(prepareExport).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Review export" }));
    expect(prepareExport).toHaveBeenCalledWith(
      expect.objectContaining({
        canvasId: quarterlyCanvasId,
        versionId,
        expectedSequence: sequence,
        targetId: "public-link",
        format: "share-document",
      }),
    );
    expect(await screen.findByText(/Reopen Share/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Approve export" })).toBeNull();
    expect(client.decideExport).not.toHaveBeenCalled();
  });

  it("says why an older version cannot be shared instead of offering a share the host refuses", async () => {
    const olderVersionId = "45454545-4545-4545-8545-454545454545";
    const client = createCanvasClient(readyVersion, twoVersionHistory(olderVersionId), {
      get: vi.fn(async (_canvasId, versionId) =>
        versionId === olderVersionId ? versionOf(olderVersionId, 1) : readyVersion,
      ),
      shareOverview,
    } as unknown as Partial<CanvasClient>);
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    await screen.findByRole("heading", { name: "Signed Q3 report" });

    expect(await screen.findByRole("button", { name: "Share" })).toBeEnabled();

    await openVersionHistory();
    fireEvent.click(await screen.findByTestId("canvas-version-1"));
    await screen.findByText("older");

    const share = screen.getByRole("button", { name: "Share" });
    expect(share).toBeDisabled();
    expect(share).toHaveAccessibleDescription("Older versions can't be shared.");
  });

  it("holds Share while a picked version is still loading", async () => {
    const olderVersionId = "45454545-4545-4545-8545-454545454545";
    const client = createCanvasClient(readyVersion, twoVersionHistory(olderVersionId), {
      get: vi.fn((_canvasId, versionId) =>
        versionId === olderVersionId ? new Promise(() => undefined) : Promise.resolve(readyVersion),
      ),
      shareOverview,
    } as unknown as Partial<CanvasClient>);
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    await screen.findByRole("heading", { name: "Signed Q3 report" });

    await openVersionHistory();
    fireEvent.click(await screen.findByTestId("canvas-version-1"));

    const share = await screen.findByRole("button", { name: "Share" });
    expect(share).toBeDisabled();
    expect(share).toHaveAccessibleDescription("Loading this version…");
  });

  it("names Share by a title a person can see when only the public links stand in it", async () => {
    const client = createCanvasClient(readyVersion, undefined, {
      publicShares: vi.fn(async () => ({
        schemaVersion: 1,
        kind: "canvas-public-share-list",
        canvasId: quarterlyCanvasId,
        enabled: false,
        serviceUrl: "https://canvas.octant.sh",
        shares: [],
      })),
    } as unknown as Partial<CanvasClient>);
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    await screen.findByRole("heading", { name: "Signed Q3 report" });

    fireEvent.click(await screen.findByRole("button", { name: "Share" }));

    // No share panel is drawn, so the dialog draws the title itself: the
    // name it is called by resolves to words on the screen, and it points at
    // no description that is not there.
    const dialog = await screen.findByRole("dialog", { name: "Share" });
    expect(within(dialog).getByRole("heading", { name: "Share" })).toHaveAttribute(
      "id",
      dialog.getAttribute("aria-labelledby"),
    );
    expect(dialog).not.toHaveAttribute("aria-describedby");
    expect(await within(dialog).findByTestId("canvas-public-links-off")).toBeInTheDocument();
  });

  it("leaves a block's comment marker to the ghost button's hover fill and focus ring", () => {
    // Focus shows the marker; the shared ghost button draws its fill and ring,
    // so the canvas stylesheet paints neither.
    const focus = cssDeclarations(".canvas-block__comment-marker:focus-visible");
    expect(focus.opacity).toBe("1");
    expect(focus.background).toBeUndefined();
    expect(cssDeclarations(".canvas-block__comment-marker:hover", canvasCss, false)).toEqual({});
  });

  it("holds Compare until a version just picked has loaded, then compares that version", async () => {
    type GetOutcome = Awaited<ReturnType<CanvasClient["get"]>>;
    const firstVersionId = "45454545-4545-4545-8545-454545454541";
    const secondVersionId = "45454545-4545-4545-8545-454545454542";
    let finishSecond: ((outcome: GetOutcome) => void) | undefined;
    const tipVersionId = String(quarterlyInventoryEntry.currentVersionId);
    const tip = versionOf(tipVersionId, 3);
    const second = versionOf(secondVersionId, 2, { ...canvasFixture, title: "Second draft" });
    const get = vi.fn((_canvasId: unknown, versionId?: string) => {
      if (versionId === secondVersionId && finishSecond === undefined) {
        return new Promise<GetOutcome>((resolve) => {
          finishSecond = resolve;
        });
      }
      if (versionId === secondVersionId) return Promise.resolve(second);
      if (versionId === firstVersionId) {
        return Promise.resolve(
          versionOf(firstVersionId, 1, { ...canvasFixture, title: "First draft" }),
        );
      }
      return Promise.resolve(tip);
    });
    const client = createCanvasClient(
      tip,
      historyOf([
        [firstVersionId, 1],
        [secondVersionId, 2],
        [tipVersionId, 3],
      ]),
      { get } as unknown as Partial<CanvasClient>,
    );
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    await screen.findByRole("heading", { name: "Signed Q3 report" });

    await openVersionHistory();
    fireEvent.click(await screen.findByTestId("canvas-version-2"));
    // Reopened at once, the popover still describes the head, whose
    // neighbour is v2; comparing now would pair v2 with the v2 arriving.
    await openVersionHistory();
    expect(await screen.findByRole("button", { name: "Compare with v2" })).toBeDisabled();

    // The popover stays open and catches up with the version that arrived.
    await act(async () => {
      finishSecond?.(second);
    });
    fireEvent.click(await screen.findByRole("button", { name: "Compare with v1" }));
    const changes = await screen.findByRole("region", { name: "Changes from v1 to v2" });
    expect(changes).toHaveTextContent("Title changed from “First draft”.");
  });

  it("releases Compare when a version it was waiting for fails to load", async () => {
    const olderVersionId = "45454545-4545-4545-8545-454545454545";
    const get = vi.fn(async (_canvasId: unknown, versionId?: string) => {
      if (versionId === olderVersionId) throw new Error("network down");
      return readyVersion;
    });
    const client = createCanvasClient(readyVersion, twoVersionHistory(olderVersionId), {
      get,
    } as unknown as Partial<CanvasClient>);
    const unhandled = (event: PromiseRejectionEvent) => event.preventDefault();
    window.addEventListener("unhandledrejection", unhandled);
    const swallow = (reason: unknown) => {
      if (!(reason instanceof Error && reason.message === "network down")) throw reason;
    };
    process.on("unhandledRejection", swallow);
    try {
      render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
      await screen.findByRole("heading", { name: "Signed Q3 report" });
      await openVersionHistory();
      fireEvent.click(await screen.findByTestId("canvas-version-1"));
      await waitFor(() => expect(get).toHaveBeenCalledWith(quarterlyCanvasId, olderVersionId));
      await openVersionHistory();
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Compare with v1" })).toBeEnabled(),
      );
    } finally {
      window.removeEventListener("unhandledrejection", unhandled);
      process.off("unhandledRejection", swallow);
    }
  });
});

describe("CanvasWorkspaceTab templates", () => {
  it("keeps the head as a template in the person's library and says what stayed behind", async () => {
    const changeLibrary = vi.fn(async () => ({
      kind: "canvas-library" as const,
      library: { looks: [], templates: [] },
      omitted: [
        { blockId: "q3-photo" as never, what: "project-file" as const, label: "Team photo" },
      ],
    }));
    render(
      <CanvasWorkspaceTab
        tab={canvasTab}
        client={createCanvasClient(readyVersion, undefined, { changeLibrary })}
      />,
    );
    await openCanvasTool("Save as template…");
    const dialog = await screen.findByRole("dialog", { name: "Save as template" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("Signed Q3 report");
    await userEvent.clear(name);
    await userEvent.type(name, "Quarterly report");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save template" }));
    expect(changeLibrary).toHaveBeenCalledWith({
      kind: "save-template",
      canvasId: quarterlyCanvasId,
      title: "Quarterly report",
    });
    expect(await within(dialog).findByRole("status")).toHaveTextContent("Your templates");
    expect(
      within(dialog).getByRole("list", { name: "Left out of the template" }),
    ).toHaveTextContent("Team photo (Project file)");
  });

  it("offers no template to a host that keeps no library", async () => {
    render(<CanvasWorkspaceTab tab={canvasTab} client={createCanvasClient(readyVersion)} />);
    await userEvent.click(await screen.findByRole("button", { name: "More artifact actions" }));
    await screen.findByRole("menu");
    expect(screen.queryByRole("menuitem", { name: "Save as template…" })).toBeNull();
  });
});

describe("Code Canvas plan preview", () => {
  const preview = { name: "Preview task execution" };
  const workers = { name: "Agents at once" };

  it("reads only the selected plan in dependency order and leaves the draft and status actions alone", async () => {
    const user = userEvent.setup();
    const onStartPlanTask = vi.fn();
    const revisePlanTask = vi.fn();
    const otherPlan = { ...codePlan, blockId: "other", title: "Other plan", tasks: [] };
    const client = createCanvasClient(codeCanvas([otherPlan, codePlan]), undefined, {
      revisePlanTask,
    });
    render(<CanvasWorkspaceTab tab={codeTab} client={client} onStartPlanTask={onStartPlanTask} />);
    const buttons = await screen.findAllByRole("button", preview);
    expect(buttons).toHaveLength(2);
    const selected = buttons[1];
    if (selected === undefined) throw new Error("Missing second preview");
    await user.click(selected);
    const region = await screen.findByRole("region", {
      name: "Execution preview for Range syntax",
    });
    expect(region).toHaveTextContent(
      `Plan ranges · v2 · ${quarterlyInventoryEntry.currentVersionId} · Current v2`,
    );
    const summary = within(region).getByRole("status");
    expect(summary).toHaveTextContent(
      "2 ready · 2 could start together · 1 waiting on prerequisites",
    );
    const limit = within(region).getByRole("combobox", workers);
    expect(limit).toHaveTextContent("3");
    expect(limit).toHaveAccessibleDescription(/Preview starts no work and incurs no charges/);
    const rows = within(region).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Ready · Parse ranges (parse)");
    expect(rows[0]).toHaveTextContent("Parser team");
    expect(rows[1]).toHaveTextContent("Ready · Format ranges (format)");
    expect(rows[2]).toHaveTextContent("Waiting · Add examples (docs)");
    expect(rows[2]).toHaveTextContent("Waits on parse, format");
    await user.click(limit);
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
    ]);
    await user.click(screen.getByRole("option", { name: "1" }));
    expect(summary).toHaveTextContent(
      "2 ready · 1 could start · 1 would queue · 1 waiting on prerequisites",
    );
    expect(rows[0]).toHaveTextContent("Ready · Parse ranges");
    expect(rows[1]).toHaveTextContent("Would queue for an Agent · Format ranges");
    expect(rows[2]).toHaveTextContent("Waits on parse, format");
    await user.click(limit);
    await user.click(await screen.findByRole("option", { name: "8" }));
    expect(summary).toHaveTextContent(
      "2 ready · 2 could start together · 1 waiting on prerequisites",
    );
    expect(rows[1]).toHaveTextContent("Ready · Format ranges");
    expect(rows[2]).toHaveTextContent("Waits on parse, format");
    expect(screen.queryByRole("region", { name: "Execution preview for Other plan" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Change status|Start .* in a new thread|Run tasks/ }),
    ).toBeNull();
    expect(client.create).not.toHaveBeenCalled();
    expect(client.revise).not.toHaveBeenCalled();
    expect(onStartPlanTask).not.toHaveBeenCalled();
    expect(revisePlanTask).not.toHaveBeenCalled();
  });

  it("rechecks the head on opening, refuses stale tasks, and requires a new choice on the changed plan", async () => {
    const user = userEvent.setup();
    const current = codeCanvas();
    const oldId = decodeCanvasVersionId("45454545-4545-4545-8545-454545454545");
    const older = { ...current, version: { ...current.version, versionId: oldId, sequence: 1 } };
    const client = createCanvasClient(current, twoVersionHistory(), {
      get: vi.fn<CanvasClient["get"]>().mockResolvedValueOnce(older).mockResolvedValue(current),
      history: vi
        .fn<CanvasClient["history"]>()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue(twoVersionHistory()),
    });
    render(<CanvasWorkspaceTab tab={codeTab} client={client} />);
    await user.click(await screen.findByRole("button", preview));
    expect(await screen.findByText(/This version is out of date/)).toBeInTheDocument();
    expect(screen.queryByRole("combobox", workers)).toBeNull();
    expect(screen.queryByText(/could start together/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Jump to current" }));
    expect(await screen.findByText(/Choose Preview again to check v2/)).toBeInTheDocument();
    expect(screen.queryByText(/could start together/)).toBeNull();
    await user.click(screen.getByRole("button", preview));
    expect(await screen.findByText(/could start together/)).toBeInTheDocument();
  });

  it("withholds readiness when history fails and checks again without changing the plan", async () => {
    const user = userEvent.setup();
    const history = vi
      .fn<CanvasClient["history"]>()
      .mockResolvedValueOnce(twoVersionHistory())
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(twoVersionHistory());
    const client = createCanvasClient(codeCanvas(), undefined, { history });
    render(<CanvasWorkspaceTab tab={codeTab} client={client} />);
    await user.click(await screen.findByRole("button", preview));
    await screen.findByText(/verify the current version/);
    expect(screen.queryByRole("combobox", workers)).toBeNull();
    expect(screen.queryByText(/could start together/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByText(/could start together/)).toBeInTheDocument();
    expect(client.revise).not.toHaveBeenCalled();
  });

  it("does not count an unsaved status as a completed prerequisite", async () => {
    const user = userEvent.setup();
    const saving = Promise.withResolvers<never>();
    const client = createCanvasClient(codeCanvas(), undefined, {
      revisePlanTask: () => saving.promise,
    });
    render(<CanvasWorkspaceTab tab={codeTab} client={client} />);
    await user.click(
      await screen.findByRole("button", { name: /Parse ranges: To do. Change status/ }),
    );
    await user.click(await screen.findByRole("menuitemradio", { name: "Done" }));
    await user.click(screen.getByRole("button", preview));
    expect(await screen.findByText(/Wait for the plan changes to save/)).toBeVisible();
    expect(screen.queryByRole("combobox", workers)).toBeNull();
    expect(screen.queryByText(/could start together/)).toBeNull();
    saving.reject(new Error("offline"));
    expect(await screen.findByText("Waits on parse, format")).toBeVisible();
    expect(screen.getByText(/2 ready · 2 could start together/)).toBeVisible();
  });

  it("keeps the saved checklist intact when one task lists the same prerequisite twice", async () => {
    const user = userEvent.setup();
    const plan = {
      ...codePlan,
      tasks: codePlan.tasks.map((task) =>
        task.taskId === "docs" ? { ...task, dependsOn: ["parse", "parse"] } : task,
      ),
    };
    render(<CanvasWorkspaceTab tab={codeTab} client={createCanvasClient(codeCanvas([plan]))} />);
    await user.click(await screen.findByRole("button", preview));
    expect(await screen.findByText(/docs lists parse twice/)).toBeInTheDocument();
    expect(screen.queryByRole("combobox", workers)).toBeNull();
    expect(screen.queryByText(/could start together/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Checklist" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("offers no preview without a verified Code checkout", async () => {
    render(
      <CanvasWorkspaceTab
        tab={codeTab}
        client={createCanvasClient(codeCanvas([codePlan], false))}
      />,
    );
    await screen.findByText("Range syntax");
    expect(screen.queryByRole("button", preview)).toBeNull();
  });

  it("drops the selection when the checkout loses verification, even if the same version returns", async () => {
    const user = userEvent.setup();
    const current = codeCanvas();
    const client = createCanvasClient(current, undefined, {
      get: vi
        .fn<CanvasClient["get"]>()
        .mockResolvedValueOnce(current)
        .mockResolvedValueOnce(codeCanvas([codePlan], false))
        .mockResolvedValue(current),
    });
    const view = (revisionKey: string) => (
      <CanvasWorkspaceTab client={client} tab={codeTab} revisionKey={revisionKey} />
    );
    const { rerender } = render(view("verified"));
    await user.click(await screen.findByRole("button", preview));
    await user.click(await screen.findByRole("combobox", workers));
    await user.click(await screen.findByRole("option", { name: "1" }));
    expect(screen.getByText(/1 would queue/)).toBeVisible();

    rerender(view("unverified"));
    await waitFor(() => expect(screen.queryByRole("button", preview)).toBeNull());
    expect(screen.queryByRole("combobox", workers)).toBeNull();
    rerender(view("verified-again"));
    const reopen = await screen.findByRole("button", preview);
    expect(reopen).toHaveAttribute("aria-pressed", "false");
    await user.click(reopen);
    expect(await screen.findByRole("combobox", workers)).toHaveTextContent("3");
  });

  it("keeps a dependency cycle behind the existing Canvas safety check", async () => {
    const tasks = codePlan.tasks.map((task) =>
      task.taskId === "parse" ? { ...task, dependsOn: ["docs"] } : task,
    );
    const client = createCanvasClient(codeCanvas([{ ...codePlan, tasks }]));
    render(<CanvasWorkspaceTab tab={codeTab} client={client} />);
    expect(await screen.findByText("Unable to render artifact")).toBeInTheDocument();
    expect(screen.queryByRole("button", preview)).toBeNull();
  });

  it("shows the execution limit without trimming a larger plan or previewing any subset", async () => {
    const user = userEvent.setup();
    const tasks = Array.from({ length: 21 }, (_, index) => ({
      taskId: "t" + index,
      phaseId: "build",
      title: "Step " + index,
      status: "todo",
    }));
    const client = createCanvasClient(codeCanvas([{ ...codePlan, tasks }]));
    render(<CanvasWorkspaceTab tab={codeTab} client={client} />);
    await user.click(await screen.findByRole("button", preview));
    expect(await screen.findByText(/21 tasks.*at most 20/)).toBeInTheDocument();
    expect(screen.queryByText(/could start together/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Checklist" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(21);
    expect(client.revise).not.toHaveBeenCalled();
  });
});

describe("CanvasWorkspaceTab in the narrow dock sheet", () => {
  const canvasSurface = dockCanvasSurface();

  function renderInSheet(client: CanvasClient, tab: typeof canvasTab | typeof codeTab = canvasTab) {
    const onClose = vi.fn();
    render(
      <RightUtilityDock
        activeTabId={canvasSurface.id}
        artifacts={<CanvasWorkspaceTab tab={tab} client={client} />}
        isNarrow
        onClose={onClose}
        onCloseTab={vi.fn()}
        onCommitWidth={vi.fn()}
        onPreviewWidth={vi.fn()}
        onSelectSurface={vi.fn()}
        open
        panel={quietPanel({ narrow: true })}
        resolution={{ kind: "surface", surface: canvasSurface }}
        tabs={[canvasSurface]}
        width={360}
      />,
    );
    return onClose;
  }

  it("opens the Code plan preview by keyboard and wraps its controls and long identifiers", async () => {
    const user = userEvent.setup();
    renderInSheet(createCanvasClient(codeCanvas()), codeTab);
    const sheet = within(await screen.findByRole("complementary", { name: "Side panel" }));
    const button = await sheet.findByRole("button", { name: "Preview task execution" });
    sheet.getByRole("button", { name: "Gantt" }).focus();
    await user.keyboard("{ArrowRight}{Enter}");
    expect(button).toHaveFocus();
    expect(await sheet.findByText(/could start together/)).toBeInTheDocument();
    const limit = sheet.getByRole("combobox", { name: "Agents at once" });
    await user.tab();
    expect(limit).toHaveFocus();
    await user.keyboard("{Enter}");
    await screen.findByRole("option", { name: "1" });
    await user.keyboard("{Home}{Enter}");
    await waitFor(() => expect(limit).toHaveFocus());
    expect(limit).toHaveTextContent("1");
    expect(sheet.getByText(/1 would queue/)).toBeVisible();
    await user.keyboard("{Enter}");
    await screen.findByRole("option", { name: "8" });
    await user.keyboard("{End}{Enter}");
    await waitFor(() => expect(limit).toHaveFocus());
    expect(limit).toHaveTextContent("8");
    expect(sheet.queryByText(/would queue/i)).toBeNull();
    expect(sheet.getByText("Waits on parse, format")).toBeVisible();
    expect(cssDeclarations(".canvas-plan__views")).toMatchObject({
      "max-width": "100%",
      "flex-wrap": "wrap",
    });
    expect(cssDeclarations(".canvas-plan__preview")["overflow-wrap"]).toBe("anywhere");
    expect(limit).toHaveClass("w-auto", "max-w-full");
    expect(cssDeclarations(".canvas-plan__head")["flex-wrap"]).toBe("wrap");
  });

  /** A layer as a number: written out, or one of the stylesheet's named layers. */
  function layerNumber(value: string): number {
    const named = /var\((--oct-z-[a-z-]+)\)/.exec(value);
    if (named === null) return Number(value);
    const token = new RegExp(`${named[1]}:\\s*(\\d+)`).exec(octantCss);
    if (token === null) throw new Error(`No layer named ${named[1]}.`);
    return Number(token[1]);
  }

  /** The stacking order the root context gives a fixed or positioned box. */
  function rootLayer(element: Element): { readonly node: Element; readonly z: number } {
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      const tailwind = /(?:^|\s)z-(\d+|\[var\(--oct-z-[a-z-]+\)\])(?:\s|$)/.exec(
        node.getAttribute("class") ?? "",
      );
      if (tailwind?.[1] !== undefined) return { node, z: layerNumber(tailwind[1]) };
      const declared = (node.getAttribute("class") ?? "")
        .split(/\s+/)
        .map((name) => cssDeclarations(`.${name}`, dockCss, false)["z-index"])
        .find((value) => value !== undefined);
      if (declared !== undefined) return { node, z: layerNumber(declared) };
    }
    throw new Error("No stacking layer above the element.");
  }

  it("raises the version history and the More menu above the sheet", async () => {
    renderInSheet(createCanvasClient(readyVersion, twoVersionHistory()));
    const sheet = await screen.findByRole("complementary", { name: "Side panel" });
    await screen.findByRole("heading", { name: "Signed Q3 report" });
    // The sheet stands in the workspace's own layer, which isolates it: what
    // opens outside that layer is in front of it whatever the sheet's level.
    const sheetLayer = layerNumber(
      cssDeclarations('.workspace-layer > .right-utility-dock[data-sheet="true"]', sheetCss)[
        "z-index"
      ] ?? "",
    );
    const paintsAboveSheet = (element: Element) =>
      !sheet.contains(element) && rootLayer(element).z > sheetLayer;

    await openVersionHistory();
    const history = await screen.findByRole("dialog", { name: "Version history" });
    expect(paintsAboveSheet(history)).toBe(true);
    fireEvent.keyDown(history, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Version history" })).toBeNull(),
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "More artifact actions" }));
    const menu = await screen.findByRole("menu");
    expect(paintsAboveSheet(menu)).toBe(true);
  });

  it("closes the comments drawer on the first Escape and the sheet on the next", async () => {
    const client = createCanvasClient(readyVersion, undefined, {
      comments: vi.fn(async () => ({
        kind: "ready" as const,
        canvasId: quarterlyCanvasId,
        sequence: 0,
        threads: [],
      })),
      comment: vi.fn(),
    } as unknown as Partial<CanvasClient>);
    const onClose = renderInSheet(client);
    await screen.findByRole("heading", { name: "Signed Q3 report" });

    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Comments" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Close comments" })).toHaveFocus(),
    );

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("complementary", { name: "Side panel" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});

const webRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const canvasCss = readFileSync(join(webRoot, "styles/canvas.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);
const designStudioCss = readFileSync(
  join(webRoot, "styles/canvas-design-studio.css"),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");
const dockCss = readFileSync(join(webRoot, "styles/dock.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);
const sheetCss = readFileSync(join(webRoot, "styles/side-panel-sheet.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);
const octantCss = readFileSync(join(webRoot, "styles/octant.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

function extractMediaPrintCss(css: string): string {
  const blocks: string[] = [];
  for (const match of css.matchAll(/@media\s+print\s*\{/g)) {
    const start = match.index + match[0].length;
    let depth = 1;
    let index = start;
    while (index < css.length && depth > 0) {
      if (css[index] === "{") depth += 1;
      else if (css[index] === "}") depth -= 1;
      index += 1;
    }
    if (depth === 0) blocks.push(css.slice(start, index - 1));
  }
  return blocks.join("\n");
}

/** The declarations of every top-level rule naming `selector`, later rules winning. */
function cssDeclarations(
  selector: string,
  css = canvasCss,
  required = true,
): Readonly<Record<string, string>> {
  const declarations: Record<string, string> = {};
  let found = false;
  for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = (rule[1] ?? "").split(",").map((value) => value.trim().replace(/\s+/g, " "));
    if (!selectors.includes(selector)) continue;
    found = true;
    for (const declaration of (rule[2] ?? "").split(";")) {
      const colon = declaration.indexOf(":");
      if (colon < 0) continue;
      declarations[declaration.slice(0, colon).trim()] = declaration.slice(colon + 1).trim();
    }
  }
  if (required) expect(found, `missing CSS rule for ${selector}`).toBe(true);
  return declarations;
}

function dockCanvasSurface(): (typeof RIGHT_UTILITY_DOCK_SURFACES)[number] {
  const surface = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === "artifacts");
  if (surface === undefined) throw new Error("Missing artifacts dock surface.");
  return surface;
}

function versionOf(
  versionId: string,
  sequence: number,
  definition: typeof canvasFixture = canvasFixture,
): Awaited<ReturnType<CanvasClient["get"]>> {
  return {
    ...readyVersion,
    version: { ...readyVersion.version, versionId: versionId as never, sequence, definition },
  } as Awaited<ReturnType<CanvasClient["get"]>>;
}

function historyOf(
  entries: ReadonlyArray<readonly [string, number]>,
): Awaited<ReturnType<CanvasClient["history"]>> {
  return {
    kind: "ready",
    history: {
      canvasId: quarterlyCanvasId,
      currentVersionId: quarterlyInventoryEntry.currentVersionId,
      entries: entries.map(([versionId, sequence]) => ({
        versionId: versionId as never,
        sequence,
        schemaVersion: 1,
        title: quarterlyInventoryEntry.title,
        createdAt: "2026-08-01T21:00:00.000Z" as never,
        createdBy: readyVersion.version.createdBy,
        providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
        modelId: "octant-test-model" as never,
      })),
    },
  } as unknown as Awaited<ReturnType<CanvasClient["history"]>>;
}

function twoVersionHistory(
  olderVersionId = "45454545-4545-4545-8545-454545454545",
): Awaited<ReturnType<CanvasClient["history"]>> {
  return historyOf([
    [olderVersionId, 1],
    [String(quarterlyInventoryEntry.currentVersionId), quarterlyInventoryEntry.currentSequence],
  ]);
}

describe("CanvasWorkspaceTab choice blocks", () => {
  const choice = {
    blockId: "pick-rollout",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "choice" as const,
    prompt: "Which rollout should we take?",
    questions: [
      {
        id: "rollout",
        prompt: "Rollout",
        selection: "single" as const,
        options: [
          { id: "staged", label: "Staged" },
          { id: "all", label: "All at once" },
        ],
      },
    ],
  };
  const withChoice = {
    ...readyVersion,
    version: {
      ...readyVersion.version,
      definition: { ...canvasFixture, blocks: [...canvasFixture.blocks, choice] },
    },
  } as Awaited<ReturnType<CanvasClient["get"]>>;

  function queueClient() {
    const scope = { mode: "chat" as const, threadId: canvasFixture.provenance.threadId as never };
    const snapshot = { scope, version: 0 as never, paused: false, items: [] };
    return {
      read: vi.fn(async () => snapshot),
      execute: vi.fn(async (command: { readonly requestId: string }) => ({
        status: "applied" as const,
        requestId: command.requestId as never,
        snapshot,
      })),
    };
  }

  it("sends the chosen answer once, as an ordinary message to the Canvas's own thread", async () => {
    const user = userEvent.setup();
    const queue = queueClient();
    render(
      <CanvasWorkspaceTab
        tab={canvasTab}
        client={createCanvasClient(withChoice)}
        queueClient={queue as never}
      />,
    );
    await user.click(await screen.findByRole("radio", { name: /Staged/ }));
    expect(queue.execute).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Send to this thread" }));

    await waitFor(() => expect(queue.execute).toHaveBeenCalledTimes(1));
    expect(queue.execute.mock.calls[0]?.[0]).toMatchObject({
      kind: "enqueue",
      scope: { mode: "chat", threadId: canvasFixture.provenance.threadId },
      payload: {
        mode: "chat",
        prompt: [
          `My answer to "Which rollout should we take?" in the artifact "Signed Q3 report" (canvasId ${String(quarterlyCanvasId)}, choice block "pick-rollout"):`,
          "- Rollout: Staged",
        ].join("\n"),
      },
    });
    expect(await screen.findByText(/Answers sent/)).toBeInTheDocument();
  });

  it("sends the same answer again as a new message after the tab is reopened", async () => {
    const user = userEvent.setup();
    const queue = queueClient();
    const send = async () => {
      const view = render(
        <CanvasWorkspaceTab
          tab={canvasTab}
          client={createCanvasClient(withChoice)}
          queueClient={queue as never}
        />,
      );
      await user.click(await screen.findByRole("radio", { name: /Staged/ }));
      await user.click(screen.getByRole("button", { name: "Send to this thread" }));
      expect(await screen.findByText(/Answers sent/)).toBeInTheDocument();
      view.unmount();
    };
    await send();
    await send();

    expect(queue.execute).toHaveBeenCalledTimes(2);
    const [first, second] = queue.execute.mock.calls.map((call) => call[0].requestId);
    expect(second).not.toBe(first);
  });

  it("reads only where the window has no way to send to the Canvas's thread", async () => {
    render(<CanvasWorkspaceTab tab={canvasTab} client={createCanvasClient(withChoice)} />);
    expect(
      await screen.findByText("This window cannot send to this artifact's thread."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Send to/ })).not.toBeInTheDocument();
  });

  it("reads only when the host gave no scope that reaches the Canvas's thread", async () => {
    const { workspace: _workspace, ...unscoped } = withChoice as typeof readyVersion;
    render(
      <CanvasWorkspaceTab
        tab={canvasTab}
        client={createCanvasClient(unscoped as Awaited<ReturnType<CanvasClient["get"]>>)}
        queueClient={queueClient() as never}
      />,
    );
    expect(
      await screen.findByText("This artifact's thread cannot be reached from here."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Send to/ })).not.toBeInTheDocument();
  });

  it("draws the changed placeholder on an older version with a replaced Project image and labels an unrecorded older version", async () => {
    const pixel =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const olderChangedId = "55555555-5555-4555-8555-555555555551";
    const olderUnrecordedId = "55555555-5555-4555-8555-555555555552";
    const designBlock = {
      blockId: "screen",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design" as const,
      title: "Screen",
      size: "document" as const,
      assets: [{ assetId: "shot", source: { kind: "project-file" as const, path: "home.png" } }],
      frames: [{ frameId: "home", title: "Home", html: '<img src="octant-asset:shot" alt="">' }],
    };
    const versionWithDesign = (versionId: string, sequence: number) => ({
      ...readyVersion,
      version: {
        ...readyVersion.version,
        versionId: versionId as never,
        sequence,
        definition: {
          ...canvasFixture,
          provenance: { ...canvasFixture.provenance, mode: "work" },
          blocks: [designBlock],
        },
      },
    });
    const entry = (versionId: string, sequence: number) => ({
      versionId: versionId as never,
      sequence,
      schemaVersion: 1,
      title: quarterlyInventoryEntry.title,
      createdAt: "2026-08-01T21:00:00.000Z" as never,
      createdBy: readyVersion.version.createdBy,
      providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
      modelId: "octant-test-model" as never,
    });
    const designAssets = vi.fn(async (input: { readonly versionId: string }) => {
      if (input.versionId === olderChangedId) {
        return {
          kind: "ready" as const,
          canvasId: quarterlyCanvasId,
          versionId: input.versionId as never,
          blockId: "screen" as never,
          assets: [
            {
              assetId: "shot" as never,
              status: "unavailable" as const,
              reason: "changed" as const,
            },
          ],
        };
      }
      if (input.versionId === olderUnrecordedId) {
        return {
          kind: "ready" as const,
          canvasId: quarterlyCanvasId,
          versionId: input.versionId as never,
          blockId: "screen" as never,
          assets: [
            {
              assetId: "shot" as never,
              status: "resolved" as const,
              mediaType: "image/png" as const,
              data: pixel,
              mark: "unrecorded" as const,
            },
          ],
        };
      }
      return {
        kind: "ready" as const,
        canvasId: quarterlyCanvasId,
        versionId: input.versionId as never,
        blockId: "screen" as never,
        assets: [
          {
            assetId: "shot" as never,
            status: "resolved" as const,
            mediaType: "image/png" as const,
            data: pixel,
          },
        ],
      };
    });
    const currentId = String(quarterlyInventoryEntry.currentVersionId);
    const client = createCanvasClient(
      versionWithDesign(currentId, 3) as never,
      {
        kind: "ready",
        history: {
          canvasId: quarterlyCanvasId,
          currentVersionId: quarterlyInventoryEntry.currentVersionId,
          entries: [entry(currentId, 3), entry(olderUnrecordedId, 2), entry(olderChangedId, 1)],
        },
      } as unknown as Awaited<ReturnType<CanvasClient["history"]>>,
      {
        designAssets,
        get: vi.fn(async (_canvasId, versionId) => {
          if (versionId === olderChangedId) return versionWithDesign(olderChangedId, 1) as never;
          if (versionId === olderUnrecordedId)
            return versionWithDesign(olderUnrecordedId, 2) as never;
          return versionWithDesign(currentId, 3) as never;
        }),
      },
    );

    const { container } = render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    await waitFor(() => {
      expect(designAssets).toHaveBeenCalledWith(
        expect.objectContaining({
          versionId: currentId,
          blockId: "screen",
          marks: "labelled",
          isCurrentVersion: true,
        }),
      );
    });
    expect(screen.queryByTestId("canvas-unrecorded-images-notice")).toBeNull();

    // Select v1 whose Project image changed: placeholder text is drawn in the design frame.
    await openVersionHistory();
    fireEvent.click(await screen.findByTestId("canvas-version-1"));
    await waitFor(() => {
      expect(designAssets).toHaveBeenCalledWith(
        expect.objectContaining({
          versionId: olderChangedId,
          blockId: "screen",
          marks: "labelled",
          isCurrentVersion: false,
        }),
      );
      const srcDoc = container.querySelector("iframe")?.getAttribute("srcdoc") ?? "";
      const match = srcDoc.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/);
      expect(match?.[1]).toBeTruthy();
      expect(atob(match?.[1] ?? "")).toContain("Image changed since this version");
    });
    expect(screen.queryByTestId("canvas-unrecorded-images-notice")).toBeNull();

    // Select v2 which has no recorded digests: label appears.
    await openVersionHistory();
    fireEvent.click(await screen.findByTestId("canvas-version-2"));
    expect(await screen.findByText("Project images are shown as they are now")).toBeInTheDocument();

    // Returning to newest v3 clears the label.
    await openVersionHistory();
    fireEvent.click(await screen.findByTestId("canvas-version-3"));
    await waitFor(() => {
      expect(screen.queryByTestId("canvas-unrecorded-images-notice")).toBeNull();
    });
  });

  it("shows a live Agent editing badge while an agent turn is actively revising the Canvas", async () => {
    const client = createCanvasClient(readyVersion);
    const { rerender } = render(
      <CanvasWorkspaceTab
        agentEditing={false}
        client={client}
        revisionKey="rev-1"
        tab={canvasTab}
      />,
    );
    await screen.findByRole("heading", { name: "Signed Q3 report" });
    expect(screen.queryByTestId("canvas-agent-editing-badge")).toBeNull();

    rerender(
      <CanvasWorkspaceTab agentEditing client={client} revisionKey="rev-1" tab={canvasTab} />,
    );
    expect(await screen.findByTestId("canvas-agent-editing-badge")).toHaveTextContent(
      "Agent editing",
    );

    rerender(
      <CanvasWorkspaceTab
        agentEditing={false}
        client={client}
        revisionKey="rev-2"
        tab={canvasTab}
      />,
    );
    expect(await screen.findByTestId("canvas-agent-editing-badge")).toHaveTextContent(
      "Agent editing",
    );
  });

  it("opens a single visual static design Artifact directly inline in Design Studio", async () => {
    const visualDesignVersion = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        definition: {
          ...canvasFixture,
          blocks: [
            decodeCanvasBlock({
              blockId: "hero-bento",
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "design",
              title: "Release Bento",
              size: "desktop",
              frames: [
                {
                  frameId: "frame-1",
                  title: "Frame 1",
                  customSize: { width: 1200, height: 900 },
                  html: '<section data-octant-id="root"><h1 data-octant-id="headline">Octant Studio</h1></section>',
                },
              ],
            }),
          ],
        },
      },
    };
    const client = createCanvasClient(visualDesignVersion, undefined, {
      comments: vi.fn(async () => ({
        kind: "ready" as const,
        canvasId: quarterlyCanvasId,
        sequence: 3,
        threads: [],
      })),
      comment: vi.fn(),
    } as unknown as Partial<CanvasClient>);
    const { container } = render(<CanvasWorkspaceTab client={client} tab={canvasTab} />);

    const studio = await screen.findByTestId("design-studio");
    expect(studio.getAttribute("data-mode")).toBe("inline");
    expect(container.querySelector(".canvas-workspace-tab")?.getAttribute("data-studio")).toBe(
      "true",
    );
    expect(screen.getByTestId("design-studio-expand")).toBeInTheDocument();
    // The Studio's own bar is its one tool bar, even where the Canvas takes comments.
    expect(screen.getByRole("button", { name: /^Comments/ })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Artifact tools" })).toBeNull();
  });

  it("flushes pending Studio edits before Export HTML, exports the new version, and aborts if save fails", async () => {
    let latestVersion = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        definition: {
          ...canvasFixture,
          blocks: [
            decodeCanvasBlock({
              blockId: "hero-bento",
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "design",
              title: "Release Bento",
              size: "desktop",
              frames: [
                {
                  frameId: "frame-1",
                  title: "Frame 1",
                  customSize: { width: 1200, height: 900 },
                  html: '<section data-octant-id="root"><h1 data-octant-id="headline">Octant Studio</h1></section>',
                },
              ],
            }),
          ],
        },
      },
    };
    let committedVersionId: string | undefined;
    let shouldFailSave = false;
    const htmlFile = vi.fn(async () => ({
      kind: "ready" as const,
      canvasId: canvasTab.canvasId,
      versionId: latestVersion.version.versionId,
      fileName: "release-bento.html",
      html: "<!doctype html><html></html>",
      imagesLeftOut: 0,
    }));
    const reviseDocument = vi.fn(
      async (request: {
        readonly versionId: typeof readyVersion.version.versionId;
        readonly blocks: typeof readyVersion.version.definition.blocks;
        readonly title: string;
      }) => {
        if (shouldFailSave) {
          return {
            kind: "denied" as const,
            denialCode: "denied" as const,
            message: "Save refused.",
          };
        }
        committedVersionId = String(request.versionId);
        latestVersion = {
          ...latestVersion,
          version: {
            ...latestVersion.version,
            versionId: request.versionId,
            sequence: latestVersion.version.sequence + 1,
            definition: {
              ...latestVersion.version.definition,
              title: request.title,
              blocks: [...request.blocks],
            },
          },
        };
        return {
          kind: "accepted" as const,
          canvasId: canvasTab.canvasId,
          versionId: request.versionId,
          sequence: latestVersion.version.sequence,
        };
      },
    );
    const baseClient = createCanvasClient(latestVersion);
    const client = {
      ...baseClient,
      get: vi.fn(async () => latestVersion),
      history: vi.fn(async () => ({
        kind: "ready" as const,
        history: {
          canvasId: canvasTab.canvasId,
          currentVersionId: latestVersion.version.versionId,
          entries: [
            {
              versionId: latestVersion.version.versionId,
              sequence: latestVersion.version.sequence,
              createdAt: latestVersion.version.createdAt,
              createdBy: latestVersion.version.createdBy,
              title: latestVersion.version.definition.title,
            },
          ],
        },
      })),
      reviseDocument,
      htmlFile,
    };

    const createObjectUrl = vi.fn(() => "blob:octant-test");
    const revokeObjectUrl = vi.fn();
    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    URL.createObjectURL = createObjectUrl;
    URL.revokeObjectURL = revokeObjectUrl;
    try {
      render(<CanvasWorkspaceTab client={client as never} tab={canvasTab} />);
      await screen.findByTestId("design-studio");

      // Edit a layer (dirty draft, before the 2.5s autosave fires) then immediately export HTML.
      fireEvent.click(screen.getByTestId("design-layer-select-headline"));
      fireEvent.change(screen.getByTestId("design-inspector-text"), {
        target: { value: "Updated Headline" },
      });
      // Switch back to frame inspector (unselect layer) to reveal Export HTML.
      const selectFrameButton = () => {
        const btn = screen.getAllByRole("button", { name: /Frame 1/i })[0];
        if (btn === undefined) throw new Error("Expected Frame 1 button.");
        return btn;
      };
      fireEvent.click(selectFrameButton());
      fireEvent.click(await screen.findByRole("button", { name: "Export HTML" }));

      await waitFor(() => {
        expect(reviseDocument).toHaveBeenCalledTimes(1);
        expect(htmlFile).toHaveBeenCalledTimes(1);
      });
      expect(committedVersionId).toBeDefined();
      expect(htmlFile).toHaveBeenCalledWith(
        expect.objectContaining({ versionId: committedVersionId }),
      );

      // Now edit again while save is configured to fail -> Export HTML must not run.
      shouldFailSave = true;
      fireEvent.click(screen.getByTestId("design-layer-select-headline"));
      fireEvent.change(screen.getByTestId("design-inspector-text"), {
        target: { value: "Unsaved Draft" },
      });
      fireEvent.click(selectFrameButton());
      fireEvent.click(await screen.findByRole("button", { name: "Export HTML" }));

      await waitFor(() => {
        expect(reviseDocument).toHaveBeenCalledTimes(2);
      });
      expect(htmlFile).toHaveBeenCalledTimes(1);
    } finally {
      URL.createObjectURL = origCreateObjectUrl;
      URL.revokeObjectURL = origRevokeObjectUrl;
    }
  });

  function makeStudioVersion() {
    return {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        definition: {
          ...canvasFixture,
          blocks: [
            decodeCanvasBlock({
              blockId: "hero-bento",
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "design",
              title: "Release Bento",
              size: "desktop",
              frames: [
                {
                  frameId: "frame-1",
                  title: "Frame 1",
                  customSize: { width: 1200, height: 900 },
                  html: '<section data-octant-id="root"><h1 data-octant-id="headline">Octant Studio</h1></section>',
                },
              ],
            }),
          ],
        },
      },
    };
  }

  it("keeps Studio frame export closed when a version is picked before the offers arrive", async () => {
    const user = userEvent.setup();
    const studio = makeStudioVersion();
    const offers = decodeCanvasExportOfferList({
      schemaVersion: 1,
      kind: "canvas-export-offers",
      canvasId: quarterlyCanvasId,
      versionId: studio.version.versionId,
      sequence: studio.version.sequence,
      targets: [{ targetId: "pictures", label: "Pictures", formats: ["png"], status: "ready" }],
    });
    const pendingOffers = Promise.withResolvers<typeof offers>();
    const earlier = Promise.withResolvers<ReturnType<typeof versionOf>>();
    const client = createCanvasClient(studio, twoVersionHistory(earlierVersionId), {
      get: vi.fn<CanvasClient["get"]>(async (_id, version) =>
        version === earlierVersionId ? earlier.promise : studio,
      ),
      exportOffers: vi.fn().mockResolvedValueOnce(offers).mockReturnValue(pendingOffers.promise),
      prepareExport: vi.fn(),
      decideExport: vi.fn(),
    });
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
    await user.click(await screen.findByRole("button", { name: "Hand off" }));
    await user.click(await screen.findByRole("menuitem", { name: "Export this frame…" }));
    await waitFor(() => expect(client.exportOffers).toHaveBeenCalledTimes(2));

    await openVersionHistory();
    fireEvent.click(await screen.findByTestId("canvas-version-1"));
    expect(client.get).toHaveBeenLastCalledWith(quarterlyCanvasId, earlierVersionId);
    await act(async () => pendingOffers.resolve(offers));
    expect(screen.queryByRole("dialog", { name: /^Export/ })).toBeNull();
    await act(async () =>
      earlier.resolve(versionOf(earlierVersionId, 1, studio.version.definition)),
    );
    expect(await screen.findByText("older")).toBeVisible();
    expect(screen.queryByRole("dialog", { name: /^Export/ })).toBeNull();
  });

  it("offers Copy as PNG only where the client draws frame pictures, and says the host's reason for a refusal", async () => {
    const studioVersion = makeStudioVersion();
    const user = userEvent.setup();
    // A paired browser's client carries the HTML file but no frame pictures,
    // which the host draws for this computer's own windows alone.
    const paired = createCanvasClient(studioVersion, undefined, {
      htmlFile: vi.fn(),
    } as Partial<CanvasClient>);
    const first = render(<CanvasWorkspaceTab client={paired} tab={canvasTab} />);
    await screen.findByTestId("design-studio");
    await user.click(screen.getByRole("button", { name: "Hand off" }));
    expect(await screen.findByRole("menuitem", { name: /^Print this frame/ })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: /^Copy as PNG/ })).toBeNull();
    await user.keyboard("{Escape}");
    first.unmount();

    const refusal = "Pictures of a frame are drawn for this computer's own windows.";
    const framePicture = vi.fn(async () => ({
      kind: "refused" as const,
      code: "unauthorized" as const,
      message: refusal,
    }));
    const windowClient = createCanvasClient(studioVersion, undefined, {
      htmlFile: vi.fn(),
      framePicture,
    } as unknown as Partial<CanvasClient>);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        write: async (items: ReadonlyArray<{ readonly data: Record<string, Promise<Blob>> }>) => {
          for (const item of items) await Promise.all(Object.values(item.data));
        },
      },
    });
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(readonly data: Record<string, Promise<Blob>>) {}
      },
    );
    try {
      render(<CanvasWorkspaceTab client={windowClient} tab={canvasTab} />);
      await screen.findByTestId("design-studio");
      await user.click(screen.getByRole("button", { name: "Hand off" }));
      await user.click(await screen.findByRole("menuitem", { name: /^Copy as PNG/ }));
      expect(await screen.findByText(refusal)).toBeTruthy();
      expect(framePicture).toHaveBeenCalledWith(
        expect.objectContaining({ frame: { blockId: "hero-bento", frameId: "frame-1" } }),
      );
      expect(screen.queryByText("Frame 1 could not be copied as a PNG.")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      if (clipboard === undefined) Reflect.deleteProperty(navigator, "clipboard");
      else Object.defineProperty(navigator, "clipboard", clipboard);
    }
  });

  it("recovers from a stale-version save conflict with Reload latest in both inline and dialog modes", async () => {
    const baseDesignBlock = decodeCanvasBlock({
      blockId: "hero-bento",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design",
      title: "Release Bento",
      size: "desktop",
      frames: [
        {
          frameId: "frame-1",
          title: "Frame 1",
          customSize: { width: 1200, height: 900 },
          html: '<section data-octant-id="root"><h1 data-octant-id="headline">Initial Headline</h1></section>',
        },
      ],
    });
    const remoteDesignBlock = decodeCanvasBlock({
      blockId: "hero-bento",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design",
      title: "Release Bento",
      size: "desktop",
      frames: [
        {
          frameId: "frame-1",
          title: "Frame 1",
          customSize: { width: 1200, height: 900 },
          html: '<section data-octant-id="root"><h1 data-octant-id="headline">Remote Head Headline</h1></section>',
        },
      ],
    });
    let currentVersion = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        sequence: 1,
        definition: {
          ...canvasFixture,
          blocks: [baseDesignBlock],
        },
      },
    };
    const nextVersionId = "44444444-4444-4444-8444-444444444444" as never;
    const reviseDocument = vi.fn(async () => {
      currentVersion = {
        ...currentVersion,
        version: {
          ...currentVersion.version,
          versionId: nextVersionId,
          sequence: 2,
          definition: {
            ...currentVersion.version.definition,
            blocks: [remoteDesignBlock],
          },
        },
      };
      return {
        kind: "denied" as const,
        denialCode: "stale-version" as const,
        message: "Another change arrived while editing.",
      };
    });
    const baseClient = createCanvasClient(currentVersion);
    const client = {
      ...baseClient,
      get: vi.fn(async () => currentVersion),
      history: vi.fn(async () => ({
        kind: "ready" as const,
        history: {
          canvasId: canvasTab.canvasId,
          currentVersionId: currentVersion.version.versionId,
          entries: [
            {
              versionId: currentVersion.version.versionId,
              sequence: currentVersion.version.sequence,
              createdAt: currentVersion.version.createdAt,
              createdBy: currentVersion.version.createdBy,
              title: currentVersion.version.definition.title,
            },
          ],
        },
      })),
      reviseDocument,
      htmlFile: vi.fn(async () => ({
        kind: "ready" as const,
        canvasId: canvasTab.canvasId,
        versionId: currentVersion.version.versionId,
        fileName: "release-bento.html",
        html: "<!doctype html><html></html>",
        imagesLeftOut: 0,
      })),
    };

    render(<CanvasWorkspaceTab client={client as never} tab={canvasTab} />);
    await screen.findByTestId("design-studio");

    // Expand to modal dialog mode, edit, and trigger Export HTML inside the dialog to flush and hit stale-version.
    fireEvent.click(screen.getByTestId("design-studio-expand"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByTestId("design-layer-select-headline"));
    fireEvent.change(within(dialog).getByTestId("design-inspector-text"), {
      target: { value: "Conflicting Draft" },
    });
    const frameButton = within(dialog).getAllByRole("button", { name: /Frame 1/i })[0];
    if (frameButton === undefined) throw new Error("Expected Frame 1 button inside dialog.");
    fireEvent.click(frameButton);
    fireEvent.click(await within(dialog).findByRole("button", { name: "Export HTML" }));

    const dialogNotice = await within(dialog).findByTestId("design-studio-external-notice");
    expect(dialogNotice).toHaveTextContent("This artifact changed while you were editing.");
    expect(screen.getByTestId("canvas-reload-discard")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByTestId("design-studio-reload-discard"));
    await waitFor(() => {
      expect(within(dialog).queryByTestId("design-studio-external-notice")).toBeNull();
      expect(within(dialog).getByTestId("design-studio-layer-list").textContent).toContain(
        "Remote Head Headline",
      );
    });
  });

  it("deduplicates design-assets requests when a design block declares both images and fonts", async () => {
    const designWithAssetsAndFonts = decodeCanvasBlock({
      blockId: "brand-hero",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design",
      title: "Brand Hero",
      size: "desktop",
      assets: [
        {
          assetId: "hero-photo",
          source: { kind: "project-file", path: "assets/hero.png" },
        },
      ],
      fonts: [
        {
          family: "Playfair Display",
          source: { kind: "google-font", weights: [400] },
        },
      ],
      frames: [
        {
          frameId: "frame-1",
          title: "Frame 1",
          html: '<section data-octant-id="root"><img src="octant-asset:hero-photo" alt="Hero" /></section>',
        },
      ],
    });
    const designVersion = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        definition: {
          ...canvasFixture,
          provenance: {
            ...canvasFixture.provenance,
            mode: "work" as const,
            projectId: canvasInventoryProjectId,
            threadId: folderThreadId as never,
          },
          blocks: [designWithAssetsAndFonts],
        },
      },
    };
    const designAssets = vi.fn(async () => ({
      kind: "ready" as const,
      canvasId: quarterlyCanvasId,
      versionId: readyVersion.version.versionId,
      blockId: "brand-hero" as never,
      assets: [
        {
          assetId: "hero-photo" as never,
          status: "resolved" as const,
          mediaType: "image/png" as const,
          data: "iVBORw0KGgo=",
        },
      ],
      fonts: [
        {
          family: "Playfair Display",
          status: "resolved" as const,
          weight: "400",
          style: "normal" as const,
          mediaType: "font/woff2" as const,
          data: "d09GMg==",
        },
      ],
    }));
    const client = createCanvasClient(designVersion, undefined, {
      designAssets: designAssets as never,
    });

    render(<CanvasWorkspaceTab client={client} tab={canvasTab} />);
    await screen.findByTestId("design-studio");
    await waitFor(() => {
      expect(designAssets).toHaveBeenCalledTimes(1);
    });

    // While both are still to come from another computer, one request asks again for both.
    cleanup();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      designAssets.mockClear();
      const comes = { status: "unavailable", reason: "missing", onItsWay: true };
      designAssets.mockResolvedValueOnce({
        ...(await designAssets()),
        assets: [{ assetId: "hero-photo", ...comes }],
        resolvedFonts: [{ family: "Playfair Display", ...comes }],
      } as never);
      designAssets.mockClear();
      render(<CanvasWorkspaceTab client={client} tab={canvasTab} />);
      await screen.findByTestId("design-studio");
      await waitFor(() => expect(designAssets).toHaveBeenCalledTimes(1));
      await act(async () => void (await vi.advanceTimersByTimeAsync(6_000)));
      expect(designAssets).toHaveBeenCalledTimes(2);
      await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
      expect(designAssets).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("suppresses the Agent editing pulse for the user's own manual edits and shows live presence when the owning thread runs", async () => {
    type ReadyGetOutcome = Extract<
      Awaited<ReturnType<CanvasClient["get"]>>,
      { readonly kind: "ready" }
    >;
    let latestVersion: ReadyGetOutcome = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        sequence: 1,
        definition: {
          ...canvasFixture,
          blocks: [
            decodeCanvasBlock({
              blockId: "hero-bento",
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "design",
              title: "Release Bento",
              size: "desktop",
              frames: [
                {
                  frameId: "frame-1",
                  title: "Frame 1",
                  html: '<section data-octant-id="root"><h1 data-octant-id="headline">Original</h1></section>',
                },
              ],
            }),
          ],
        },
      },
    };
    let committedVersionId = String(latestVersion.version.versionId);
    const reviseDocument = vi.fn(
      async (request: {
        readonly versionId: typeof readyVersion.version.versionId;
        readonly blocks: typeof readyVersion.version.definition.blocks;
        readonly title: string;
      }) => {
        committedVersionId = String(request.versionId);
        latestVersion = {
          ...latestVersion,
          version: {
            ...latestVersion.version,
            versionId: request.versionId,
            sequence: latestVersion.version.sequence + 1,
            checkpoint: { kind: "manual-edit" as const },
            definition: {
              ...latestVersion.version.definition,
              title: request.title,
              blocks: [...request.blocks],
            },
          },
        };
        return {
          kind: "accepted" as const,
          canvasId: canvasTab.canvasId,
          versionId: request.versionId,
          sequence: latestVersion.version.sequence,
        };
      },
    );
    const baseClient = createCanvasClient(latestVersion);
    const client = {
      ...baseClient,
      get: vi.fn(async () => latestVersion),
      history: vi.fn(async () => ({
        kind: "ready" as const,
        history: {
          canvasId: canvasTab.canvasId,
          currentVersionId: latestVersion.version.versionId,
          entries: [
            {
              versionId: latestVersion.version.versionId,
              sequence: latestVersion.version.sequence,
              createdAt: latestVersion.version.createdAt,
              createdBy: latestVersion.version.createdBy,
              title: latestVersion.version.definition.title,
            },
          ],
        },
      })),
      reviseDocument,
    };

    const { rerender } = render(
      <CanvasWorkspaceTab
        client={client as never}
        revisionKey={committedVersionId}
        runningThreadIds={new Set()}
        tab={canvasTab}
      />,
    );
    await screen.findByTestId("design-studio");
    expect(screen.queryByTestId("canvas-agent-editing-badge")).toBeNull();

    // User manually edits and saves -> echoing the new local versionId via revisionKey must NOT pulse Agent editing.
    fireEvent.click(screen.getByTestId("design-layer-select-headline"));
    fireEvent.change(screen.getByTestId("design-inspector-text"), {
      target: { value: "Person Edit" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(reviseDocument).toHaveBeenCalledTimes(1));

    rerender(
      <CanvasWorkspaceTab
        client={client as never}
        revisionKey={committedVersionId}
        runningThreadIds={new Set()}
        tab={canvasTab}
      />,
    );
    await Promise.resolve();
    expect(screen.queryByTestId("canvas-agent-editing-badge")).toBeNull();

    // When the owning provenance thread starts running, standalone CanvasWorkspaceTab shows live Agent editing.
    rerender(
      <CanvasWorkspaceTab
        client={client as never}
        revisionKey={committedVersionId}
        runningThreadIds={new Set([String(canvasFixture.provenance.threadId)])}
        tab={canvasTab}
      />,
    );
    expect(await screen.findByTestId("canvas-agent-editing-badge")).toHaveTextContent(
      "Agent editing",
    );
  });

  it("preserves a selected historical version while refreshing history and head metadata on live revisions", async () => {
    const v1Id = "00000000-0000-4000-8000-000000000501";
    const v2Id = "00000000-0000-4000-8000-000000000502";
    const v3Id = "00000000-0000-4000-8000-000000000503";
    const v4Id = "00000000-0000-4000-8000-000000000504";
    const makeVersion = (versionId: string, sequence: number, title: string) => ({
      ...readyVersion,
      version: {
        ...readyVersion.version,
        versionId: decodeCanvasVersionId(versionId),
        sequence,
        definition: {
          ...canvasFixture,
          title,
        },
      },
    });
    const versionsById = new Map([
      [v1Id, makeVersion(v1Id, 1, "Version One Draft")],
      [v2Id, makeVersion(v2Id, 2, "Version Two Current")],
      [v3Id, makeVersion(v3Id, 3, "Version Three Agent Update")],
      [v4Id, makeVersion(v4Id, 4, "Version Four Agent Update")],
    ]);
    const makeHistoryEntry = (versionId: string, sequence: number, title: string) => ({
      versionId: decodeCanvasVersionId(versionId),
      sequence,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      createdAt: readyVersion.version.createdAt,
      createdBy: readyVersion.version.createdBy,
      title,
      providerInstanceId: canvasFixture.provenance.providerInstanceId,
      modelId: canvasFixture.provenance.modelId,
    });
    let currentHeadId = v2Id;
    let historyEntries = [
      makeHistoryEntry(v2Id, 2, "Version Two Current"),
      makeHistoryEntry(v1Id, 1, "Version One Draft"),
    ];
    const get = vi.fn<CanvasClient["get"]>(async (_canvasId, versionId) => {
      const target = versionId ?? currentHeadId;
      return versionsById.get(target) ?? makeVersion(v2Id, 2, "Version Two Current");
    });
    const history = vi.fn<CanvasClient["history"]>(async () => ({
      kind: "ready" as const,
      history: {
        canvasId: canvasTab.canvasId,
        currentVersionId: decodeCanvasVersionId(currentHeadId),
        entries: historyEntries,
      },
    }));
    const client = createCanvasClient(makeVersion(v2Id, 2, "Version Two Current"), undefined, {
      get,
      history,
    });

    const { rerender } = render(
      <CanvasWorkspaceTab client={client} revisionKey={v2Id} tab={canvasTab} />,
    );
    expect(await screen.findByRole("heading", { name: "Version Two Current" })).toBeInTheDocument();

    // Person opens Versions and selects historical v1.
    await openVersionHistory();
    fireEvent.click(await screen.findByTestId("canvas-version-1"));
    expect(await screen.findByRole("heading", { name: "Version One Draft" })).toBeInTheDocument();
    expect(await screen.findByTestId("canvas-historical-banner")).toHaveTextContent(
      "You are viewing version 1, an older version",
    );

    const getCallsBeforeAgentRevision = get.mock.calls.length;
    const historyCallsBeforeAgentRevision = history.mock.calls.length;

    // Agent produces v3 while the person is reviewing historical v1.
    currentHeadId = v3Id;
    historyEntries = [makeHistoryEntry(v3Id, 3, "Version Three Agent Update"), ...historyEntries];
    rerender(<CanvasWorkspaceTab client={client} revisionKey={v3Id} tab={canvasTab} />);

    await waitFor(() => {
      expect(history.mock.calls.length).toBeGreaterThan(historyCallsBeforeAgentRevision);
    });
    // Historical selection stays stable; get() is not called to switch back to head.
    expect(get.mock.calls.length).toBe(getCallsBeforeAgentRevision);
    expect(screen.getByRole("heading", { name: "Version One Draft" })).toBeInTheDocument();
    expect(screen.getByTestId("canvas-historical-banner")).toBeInTheDocument();

    // Jumping to current uses the refreshed v3 head metadata and resumes live head tracking.
    fireEvent.click(screen.getByRole("button", { name: "Jump to current" }));
    expect(
      await screen.findByRole("heading", { name: "Version Three Agent Update" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByTestId("canvas-historical-banner")).toBeNull();
    });

    // Subsequent agent revision v4 updates the live head automatically again.
    currentHeadId = v4Id;
    historyEntries = [makeHistoryEntry(v4Id, 4, "Version Four Agent Update"), ...historyEntries];
    rerender(<CanvasWorkspaceTab client={client} revisionKey={v4Id} tab={canvasTab} />);
    expect(
      await screen.findByRole("heading", { name: "Version Four Agent Update" }),
    ).toBeInTheDocument();
  });

  it("flushes Design Studio edits immediately on Cmd+S in both inline and dialog modes", async () => {
    let latestVersion = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        definition: {
          ...canvasFixture,
          blocks: [
            decodeCanvasBlock({
              blockId: "hero-bento",
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "design",
              title: "Release Bento",
              size: "desktop",
              frames: [
                {
                  frameId: "frame-1",
                  title: "Frame 1",
                  customSize: { width: 1200, height: 900 },
                  html: '<section data-octant-id="root"><h1 data-octant-id="headline">Octant Studio</h1></section>',
                },
              ],
            }),
          ],
        },
      },
    };
    const reviseDocument = vi.fn(
      async (request: {
        readonly versionId: typeof readyVersion.version.versionId;
        readonly blocks: typeof readyVersion.version.definition.blocks;
        readonly title: string;
      }) => {
        latestVersion = {
          ...latestVersion,
          version: {
            ...latestVersion.version,
            versionId: request.versionId,
            sequence: latestVersion.version.sequence + 1,
            definition: {
              ...latestVersion.version.definition,
              title: request.title,
              blocks: [...request.blocks],
            },
          },
        };
        return {
          kind: "accepted" as const,
          canvasId: canvasTab.canvasId,
          versionId: request.versionId,
          sequence: latestVersion.version.sequence,
        };
      },
    );
    const client = {
      ...createCanvasClient(latestVersion),
      get: vi.fn(async () => latestVersion),
      history: vi.fn(async () => ({
        kind: "ready" as const,
        history: {
          canvasId: canvasTab.canvasId,
          currentVersionId: latestVersion.version.versionId,
          entries: [
            {
              versionId: latestVersion.version.versionId,
              sequence: latestVersion.version.sequence,
              createdAt: latestVersion.version.createdAt,
              createdBy: latestVersion.version.createdBy,
              title: latestVersion.version.definition.title,
            },
          ],
        },
      })),
      reviseDocument,
    };

    render(<CanvasWorkspaceTab client={client as never} tab={canvasTab} />);
    await screen.findByTestId("design-studio");

    // Inline mode edit + Cmd+S from the Studio root (non-input focus, where
    // DesignStudio's capture listener owns Cmd+S) flushes immediately.
    fireEvent.click(screen.getByTestId("design-layer-select-headline"));
    const inlineText = screen.getByTestId("design-inspector-text");
    fireEvent.change(inlineText, { target: { value: "Saved Inline" } });
    const inlineStudio = screen.getByTestId("design-studio");
    inlineStudio.focus();
    fireEvent.keyDown(inlineStudio, { key: "s", metaKey: true });
    await waitFor(() => expect(reviseDocument).toHaveBeenCalledTimes(1));

    // Expanded dialog mode edit + Ctrl+S from the dialog Studio also flushes immediately.
    fireEvent.click(screen.getByTestId("design-studio-expand"));
    const dialog = await screen.findByRole("dialog", { name: "Design Studio: Release Bento" });
    const dialogLayer = dialog.querySelector<HTMLElement>(
      '[data-testid="design-layer-select-headline"]',
    );
    if (dialogLayer === null) throw new Error("Expected dialog layer button.");
    fireEvent.click(dialogLayer);
    const dialogText = dialog.querySelector<HTMLTextAreaElement>(
      '[data-testid="design-inspector-text"]',
    );
    if (dialogText === null) throw new Error("Expected dialog inspector text field.");
    fireEvent.change(dialogText, { target: { value: "Saved Dialog" } });
    dialogLayer.focus();
    fireEvent.keyDown(dialogLayer, { key: "s", ctrlKey: true });
    await waitFor(() => expect(reviseDocument).toHaveBeenCalledTimes(2));
  });

  it("commits focused inline artboard text and inspector frame title drafts before flushing on Cmd+S", async () => {
    let latestVersion = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        definition: {
          ...canvasFixture,
          blocks: [
            decodeCanvasBlock({
              blockId: "hero-bento",
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "design",
              title: "Release Bento",
              size: "desktop",
              frames: [
                {
                  frameId: "frame-1",
                  title: "Frame 1",
                  customSize: { width: 1200, height: 900 },
                  html: '<section data-octant-id="root"><h1 data-octant-id="headline">Original Headline</h1></section>',
                },
              ],
            }),
          ],
        },
      },
    };
    const reviseDocument = vi.fn(
      async (request: {
        readonly versionId: typeof readyVersion.version.versionId;
        readonly blocks: typeof readyVersion.version.definition.blocks;
        readonly title: string;
      }) => {
        latestVersion = {
          ...latestVersion,
          version: {
            ...latestVersion.version,
            versionId: request.versionId,
            sequence: latestVersion.version.sequence + 1,
            definition: {
              ...latestVersion.version.definition,
              title: request.title,
              blocks: [...request.blocks],
            },
          },
        };
        return {
          kind: "accepted" as const,
          canvasId: canvasTab.canvasId,
          versionId: request.versionId,
          sequence: latestVersion.version.sequence,
        };
      },
    );
    const client = {
      ...createCanvasClient(latestVersion),
      get: vi.fn(async () => latestVersion),
      history: vi.fn(async () => ({
        kind: "ready" as const,
        history: {
          canvasId: canvasTab.canvasId,
          currentVersionId: latestVersion.version.versionId,
          entries: [
            {
              versionId: latestVersion.version.versionId,
              sequence: latestVersion.version.sequence,
              createdAt: latestVersion.version.createdAt,
              createdBy: latestVersion.version.createdBy,
              title: latestVersion.version.definition.title,
            },
          ],
        },
      })),
      reviseDocument,
    };

    const { container } = render(<CanvasWorkspaceTab client={client as never} tab={canvasTab} />);
    await screen.findByTestId("design-studio");

    // 1. Frame title draft in the inspector: type without blurring or pressing Enter, then Cmd+S.
    const frameTitleInput = screen.getByTestId<HTMLInputElement>("design-inspector-frame-title");
    frameTitleInput.focus();
    fireEvent.change(frameTitleInput, { target: { value: "  Hero Launch  " } });
    expect(frameTitleInput).toHaveValue("  Hero Launch  ");
    expect(reviseDocument).not.toHaveBeenCalled();

    fireEvent.keyDown(frameTitleInput, { key: "s", metaKey: true });
    await waitFor(() => expect(reviseDocument).toHaveBeenCalledTimes(1));
    const savedTitleBlock = reviseDocument.mock.calls[0]?.[0].blocks[0];
    expect(savedTitleBlock?.kind).toBe("design");
    if (savedTitleBlock?.kind !== "design") throw new Error("Expected design block.");
    expect(savedTitleBlock.frames[0]?.title).toBe("Hero Launch");

    // Subsequent blur after Cmd+S must not emit a duplicate revision.
    fireEvent.blur(frameTitleInput);
    await waitFor(() => expect(reviseDocument).toHaveBeenCalledTimes(1));

    // 2. Inline artboard text draft: double-click a leaf text layer, edit without blurring, then Ctrl+S.
    const iframe = container.querySelector<HTMLIFrameElement>("iframe.design-studio__iframe");
    if (iframe === null) throw new Error("Expected Design Studio iframe.");
    const fakeHeadline = document.createElement("h1");
    fakeHeadline.setAttribute("data-octant-id", "headline");
    fakeHeadline.textContent = "Original Headline";
    fakeHeadline.getBoundingClientRect = () =>
      ({
        left: 20,
        top: 30,
        width: 240,
        height: 40,
        right: 260,
        bottom: 70,
        x: 20,
        y: 30,
        toJSON: () => ({}),
      }) as DOMRect;
    const fakeDoc = {
      elementFromPoint: () => fakeHeadline,
      querySelector: (selector: string) =>
        selector === '[data-octant-id="headline"]' ? fakeHeadline : null,
    };
    Object.defineProperty(iframe, "contentDocument", {
      configurable: true,
      get: () => fakeDoc,
    });

    const overlay = screen.getByTestId("design-studio-overlay-frame-1");
    fireEvent.doubleClick(overlay, { clientX: 40, clientY: 50 });
    const inlineInput = await screen.findByTestId<HTMLInputElement>("design-studio-inline-text");
    inlineInput.focus();
    fireEvent.change(inlineInput, { target: { value: "Saved From Inline Editor" } });
    expect(reviseDocument).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(inlineInput, { key: "s", ctrlKey: true });
    await waitFor(() => expect(reviseDocument).toHaveBeenCalledTimes(2));
    const savedInlineBlock = reviseDocument.mock.calls[1]?.[0].blocks[0];
    expect(savedInlineBlock?.kind).toBe("design");
    if (savedInlineBlock?.kind !== "design") throw new Error("Expected design block.");
    expect(savedInlineBlock.frames[0]?.html).toContain("Saved From Inline Editor");
  });

  it("prints only the exported Canvas HTML inside a sandboxed print iframe instead of calling globalThis.print on the app shell", async () => {
    const designVersion = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        definition: {
          ...canvasFixture,
          blocks: [
            decodeCanvasBlock({
              blockId: "hero-bento",
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "design",
              title: "Release Bento",
              size: "desktop",
              frames: [
                {
                  frameId: "frame-1",
                  title: "Frame 1",
                  customSize: { width: 1200, height: 900 },
                  html: '<section data-octant-id="root"><h1 data-octant-id="headline">Print Me</h1></section>',
                },
              ],
            }),
          ],
        },
      },
    };
    const exportedHtml =
      "<!DOCTYPE html><html><body><main><h1>Release Bento</h1></main></body></html>";
    const htmlFile = vi.fn(async () => ({
      kind: "ready" as const,
      canvasId: canvasTab.canvasId,
      versionId: designVersion.version.versionId,
      fileName: "release-bento.html",
      html: exportedHtml,
      writesDesignMarkup: true,
      imagesLeftOut: 0,
    }));
    const client = {
      ...createCanvasClient(designVersion),
      reviseDocument: vi.fn(async () => ({
        kind: "accepted" as const,
        canvasId: canvasTab.canvasId,
        versionId: designVersion.version.versionId,
        sequence: designVersion.version.sequence,
      })),
      htmlFile,
    };
    const shellPrint = vi.fn();
    const framePrint = vi.fn();
    const frameFocus = vi.fn();
    let capturedFrame: HTMLIFrameElement | null = null;
    const originalPrint = globalThis.print;
    Object.defineProperty(globalThis, "print", {
      configurable: true,
      writable: true,
      value: shellPrint,
    });
    const originalAppend = document.body.append.bind(document.body);
    const appendSpy = vi.spyOn(document.body, "append").mockImplementation((...nodes) => {
      originalAppend(...nodes);
      for (const node of nodes) {
        if (
          node instanceof HTMLIFrameElement &&
          node.getAttribute("data-octant-print-frame") === "true" &&
          node.contentWindow !== null
        ) {
          capturedFrame = node;
          Object.defineProperty(node.contentWindow, "print", {
            configurable: true,
            writable: true,
            value: framePrint,
          });
          Object.defineProperty(node.contentWindow, "focus", {
            configurable: true,
            writable: true,
            value: frameFocus,
          });
        }
      }
    });

    try {
      render(<CanvasWorkspaceTab client={client as never} tab={canvasTab} />);
      await screen.findByTestId("design-studio");
      fireEvent.click(await screen.findByRole("button", { name: "Print / PDF" }));

      await waitFor(() => expect(framePrint).toHaveBeenCalledTimes(1));
      expect(htmlFile).toHaveBeenCalledTimes(1);
      expect(shellPrint).not.toHaveBeenCalled();
      expect(capturedFrame).not.toBeNull();
      if (capturedFrame === null) throw new Error("Expected print iframe.");
      const printFrame: HTMLIFrameElement = capturedFrame;
      expect(printFrame.getAttribute("sandbox")).toBe("allow-same-origin allow-modals");
      expect(printFrame.getAttribute("sandbox")).not.toContain("allow-scripts");
      expect(printFrame.srcdoc).toBe(exportedHtml);
      expect(screen.getByTestId("canvas-html-file-status")).toHaveTextContent(
        "Opened the print dialog for this artifact.",
      );

      printFrame.contentWindow?.dispatchEvent(new Event("afterprint"));
      await waitFor(() =>
        expect(document.querySelector('iframe[data-octant-print-frame="true"]')).toBeNull(),
      );
    } finally {
      appendSpy.mockRestore();
      Object.defineProperty(globalThis, "print", {
        configurable: true,
        writable: true,
        value: originalPrint,
      });
    }
  });

  it("shows a failure message without unhandled rejections when initial canvas or history load rejects", async () => {
    const rejections: unknown[] = [];
    const onProcessRejection = (reason: unknown) => {
      rejections.push(reason);
    };
    const onWindowRejection = (event: PromiseRejectionEvent) => {
      event.preventDefault();
      rejections.push(event.reason);
    };
    process.on("unhandledRejection", onProcessRejection);
    window.addEventListener("unhandledrejection", onWindowRejection);
    try {
      const failingClient = createCanvasClient(readyVersion, undefined, {
        get: vi.fn(async () => {
          throw new Error("host unreachable");
        }),
        history: vi.fn(async () => {
          throw new Error("history unreachable");
        }),
      } as unknown as Partial<CanvasClient>);

      const first = render(<CanvasWorkspaceTab client={failingClient} tab={canvasTab} />);
      expect(await screen.findByText("Artifact unavailable")).toBeInTheDocument();
      expect(screen.queryByText("Loading artifact…")).toBeNull();
      expect(screen.getByText(/host unreachable/i)).toBeInTheDocument();
      first.unmount();

      const historyFailingClient = createCanvasClient(readyVersion, undefined, {
        history: vi.fn(async () => {
          throw new Error("history failed");
        }),
      } as unknown as Partial<CanvasClient>);

      render(<CanvasWorkspaceTab client={historyFailingClient} tab={canvasTab} />);
      expect(await screen.findByRole("heading", { name: "Signed Q3 report" })).toBeInTheDocument();
      // Let microtasks flush so any unhandled rejection would surface.
      await act(async () => {
        await Promise.resolve();
      });
      expect(rejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onProcessRejection);
      window.removeEventListener("unhandledrejection", onWindowRejection);
    }
  });

  it("isolates only the open Design Studio dialog artboard during print and keeps inline Studio artboards in flow inside Canvas print", async () => {
    const designBlock = decodeCanvasBlock({
      blockId: "hero-bento",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design",
      title: "Release Bento",
      size: "desktop",
      frames: [
        {
          frameId: "frame-1",
          title: "Frame 1",
          customSize: { width: 1200, height: 900 },
          html: '<section data-octant-id="root"><h1 data-octant-id="headline">Print Isolation</h1></section>',
        },
      ],
    });
    if (designBlock.kind !== "design") throw new Error("Expected design block.");
    const designVersion = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        definition: {
          ...canvasFixture,
          blocks: [designBlock],
        },
      },
    };
    const canvasPrintCss = extractMediaPrintCss(canvasCss);
    const studioPrintCss = extractMediaPrintCss(designStudioCss);
    const styleEl = document.createElement("style");
    document.head.append(styleEl);

    try {
      const rendered = render(
        <CanvasWorkspaceTab client={createCanvasClient(designVersion)} tab={canvasTab} />,
      );
      const inlineStudio = await screen.findByTestId("design-studio");
      const canvasView = rendered.container.querySelector(".canvas-view");
      const canvasToolbar = rendered.container.querySelector(".canvas-workspace-tab__toolbar");
      const inlineArtboard = within(inlineStudio).getByTestId("design-studio-artboard");
      const inlineTopbar = inlineStudio.querySelector(".design-studio__topbar");
      const inlineFloatingBar = inlineStudio.querySelector(".design-studio__floating-bar");
      const inlineFrameBar = inlineStudio.querySelector(".design-studio__frame-bar");
      const inlineOverlay = inlineStudio.querySelector(".design-studio__overlay");
      if (
        canvasView === null ||
        canvasToolbar === null ||
        inlineTopbar === null ||
        inlineFloatingBar === null ||
        inlineFrameBar === null ||
        inlineOverlay === null
      ) {
        throw new Error("Expected artifact view and inline Design Studio elements.");
      }

      // 1. Inline Design Studio inside Canvas tab (no dialog open):
      // Canvas view prints full-page, Canvas/Studio chrome hides, and the inline
      // artboard stays in document flow instead of promoting over the Canvas.
      for (const combinedPrintCss of [
        `${canvasPrintCss}\n${studioPrintCss}`,
        `${studioPrintCss}\n${canvasPrintCss}`,
      ]) {
        styleEl.textContent = combinedPrintCss;
        expect(window.getComputedStyle(canvasView).visibility).toBe("visible");
        expect(window.getComputedStyle(canvasView).position).toBe("fixed");
        expect(window.getComputedStyle(canvasView).inset).toBe("0px");
        expect(window.getComputedStyle(canvasToolbar).display).toBe("none");

        expect(window.getComputedStyle(inlineArtboard).visibility).toBe("visible");
        expect(window.getComputedStyle(inlineArtboard).position).not.toBe("fixed");
        expect(window.getComputedStyle(inlineTopbar).display).toBe("none");
        expect(window.getComputedStyle(inlineFloatingBar).display).toBe("none");
        expect(window.getComputedStyle(inlineFrameBar).display).toBe("none");
        expect(window.getComputedStyle(inlineOverlay).display).toBe("none");
      }
      styleEl.textContent = "";

      // 2. Expanded Design Studio dialog open over the mounted Canvas tab:
      // Canvas print rules yield completely so the background Canvas view and
      // background inline artboard stay hidden and unpromoted while only the
      // dialog artboard prints full-page.
      fireEvent.click(screen.getByTestId("design-studio-expand"));
      const dialog = await screen.findByRole("dialog", { name: "Design Studio: Release Bento" });
      const dialogArtboard = within(dialog).getByTestId("design-studio-artboard");
      const dialogIframe = dialog.querySelector(".design-studio__iframe");
      const dialogTopbar = dialog.querySelector(".design-studio__topbar");
      const dialogPanel = dialog.querySelector(".design-studio__panel");
      const dialogFloatingBar = dialog.querySelector(".design-studio__floating-bar");
      const dialogFrameBar = dialog.querySelector(".design-studio__frame-bar");
      const dialogOverlay = dialog.querySelector(".design-studio__overlay");
      if (
        dialogIframe === null ||
        dialogTopbar === null ||
        dialogPanel === null ||
        dialogFloatingBar === null ||
        dialogFrameBar === null ||
        dialogOverlay === null
      ) {
        throw new Error("Expected Design Studio dialog elements.");
      }

      for (const combinedPrintCss of [
        `${canvasPrintCss}\n${studioPrintCss}`,
        `${studioPrintCss}\n${canvasPrintCss}`,
      ]) {
        styleEl.textContent = combinedPrintCss;
        expect(window.getComputedStyle(canvasView).visibility).toBe("hidden");
        expect(window.getComputedStyle(canvasView).position).not.toBe("fixed");
        expect(window.getComputedStyle(inlineArtboard).visibility).toBe("hidden");
        expect(window.getComputedStyle(inlineArtboard).position).not.toBe("fixed");

        expect(window.getComputedStyle(dialog).position).toBe("fixed");
        expect(window.getComputedStyle(dialog).inset).toBe("0px");
        expect(window.getComputedStyle(dialogArtboard).visibility).toBe("visible");
        expect(window.getComputedStyle(dialogArtboard).position).toBe("fixed");
        expect(window.getComputedStyle(dialogArtboard).inset).toBe("0px");
        expect(window.getComputedStyle(dialogIframe).visibility).toBe("visible");

        expect(window.getComputedStyle(dialogTopbar).display).toBe("none");
        expect(window.getComputedStyle(dialogPanel).display).toBe("none");
        expect(window.getComputedStyle(dialogFloatingBar).display).toBe("none");
        expect(window.getComputedStyle(dialogFrameBar).display).toBe("none");
        expect(window.getComputedStyle(dialogOverlay).display).toBe("none");
      }

      styleEl.textContent = "";
      rendered.unmount();

      // 3. Standalone Design Studio (no Canvas tab and no dialog):
      // Studio chrome hides and the standalone artboard promotes to full-page print.
      const standalone = render(
        <DesignStudio
          assetUrls={new Map()}
          block={designBlock}
          mode="inline"
          onUpdateBlock={vi.fn()}
        />,
      );
      const standaloneArtboard = screen.getByTestId("design-studio-artboard");
      const standaloneTopbar = standalone.container.querySelector(".design-studio__topbar");
      const standalonePanel = standalone.container.querySelector(".design-studio__panel");
      const standaloneFloatingBar = standalone.container.querySelector(
        ".design-studio__floating-bar",
      );
      if (standaloneTopbar === null || standalonePanel === null || standaloneFloatingBar === null) {
        throw new Error("Expected standalone Design Studio chrome elements.");
      }
      styleEl.textContent = `${canvasPrintCss}\n${studioPrintCss}`;
      expect(window.getComputedStyle(standaloneArtboard).position).toBe("fixed");
      expect(window.getComputedStyle(standaloneArtboard).inset).toBe("0px");
      expect(window.getComputedStyle(standaloneTopbar).display).toBe("none");
      expect(window.getComputedStyle(standalonePanel).display).toBe("none");
      expect(window.getComputedStyle(standaloneFloatingBar).display).toBe("none");
    } finally {
      styleEl.remove();
    }
  });

  it("keeps the saved edit active and editable at the new sequence when post-save reload rejects transiently", async () => {
    const v1Id = decodeCanvasVersionId("00000000-0000-4000-8000-000000000601");
    const v1Version = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        versionId: v1Id,
        sequence: 1,
        definition: {
          ...canvasFixture,
          blocks: [
            decodeCanvasBlock({
              blockId: "hero-bento",
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "design",
              title: "Release Bento",
              size: "desktop",
              frames: [
                {
                  frameId: "frame-1",
                  title: "Frame 1",
                  customSize: { width: 1200, height: 900 },
                  html: '<section data-octant-id="root"><h1 data-octant-id="headline">Original Headline</h1></section>',
                },
              ],
            }),
          ],
        },
      },
    };
    let latestVersion = v1Version;
    const historyEntries = [
      {
        versionId: v1Id,
        sequence: 1,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        createdAt: v1Version.version.createdAt,
        createdBy: v1Version.version.createdBy,
        title: v1Version.version.definition.title,
        providerInstanceId: canvasFixture.provenance.providerInstanceId,
        modelId: canvasFixture.provenance.modelId,
      },
    ];
    let getCallCount = 0;
    const get = vi.fn<CanvasClient["get"]>(async () => {
      getCallCount += 1;
      if (getCallCount === 2) {
        throw new Error("transient reload failure");
      }
      return latestVersion;
    });
    const history = vi.fn<CanvasClient["history"]>(async () => ({
      kind: "ready" as const,
      history: {
        canvasId: canvasTab.canvasId,
        currentVersionId: latestVersion.version.versionId,
        entries: [...historyEntries],
      },
    }));
    const reviseDocument = vi.fn<NonNullable<CanvasClient["reviseDocument"]>>(async (request) => {
      const nextSequence = latestVersion.version.sequence + 1;
      latestVersion = {
        ...latestVersion,
        version: {
          ...latestVersion.version,
          versionId: request.versionId,
          sequence: nextSequence,
          definition: {
            ...latestVersion.version.definition,
            title: request.title ?? latestVersion.version.definition.title,
            blocks: [...request.blocks],
          },
        },
      };
      historyEntries.unshift({
        versionId: request.versionId,
        sequence: nextSequence,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        createdAt: v1Version.version.createdAt,
        createdBy: v1Version.version.createdBy,
        title: latestVersion.version.definition.title,
        providerInstanceId: canvasFixture.provenance.providerInstanceId,
        modelId: canvasFixture.provenance.modelId,
      });
      return {
        kind: "accepted" as const,
        canvasId: canvasTab.canvasId,
        versionId: request.versionId,
        sequence: nextSequence,
      };
    });
    const client = createCanvasClient(v1Version, undefined, {
      get,
      history,
      reviseDocument,
    });

    const rejections: unknown[] = [];
    const onProcessRejection = (reason: unknown) => {
      rejections.push(reason);
    };
    const onWindowRejection = (event: PromiseRejectionEvent) => {
      event.preventDefault();
      rejections.push(event.reason);
    };
    process.on("unhandledRejection", onProcessRejection);
    window.addEventListener("unhandledrejection", onWindowRejection);
    try {
      render(<CanvasWorkspaceTab client={client} tab={canvasTab} />);
      await screen.findByTestId("design-studio");
      await waitFor(() => expect(history).toHaveBeenCalledTimes(1));

      // Edit and save: reviseDocument accepts v2 (sequence 2), the post-save
      // get() rejects transiently, and history() succeeds with v2 as head.
      fireEvent.click(screen.getByTestId("design-layer-select-headline"));
      fireEvent.change(screen.getByTestId("design-inspector-text"), {
        target: { value: "Saved Headline" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(reviseDocument).toHaveBeenCalledTimes(1);
        expect(get).toHaveBeenCalledTimes(2);
        expect(history).toHaveBeenCalledTimes(2);
      });
      expect(reviseDocument.mock.calls[0]?.[0]?.expectedSequence).toBe(1);

      await act(async () => {
        await Promise.resolve();
      });

      // No unhandled rejection, no historical-version downgrade, saved edit
      // stays on screen, and editing remains enabled at v2.
      expect(rejections).toEqual([]);
      expect(screen.queryByTestId("canvas-historical-banner")).toBeNull();
      expect(screen.queryByTestId("canvas-edit-status")).toBeNull();
      expect(screen.getByRole("button", { name: "Version history, v2" })).toBeInTheDocument();
      expect(screen.getByTestId("design-studio-layer-list").textContent).toContain(
        "Saved Headline",
      );
      expect(screen.getByTestId("design-studio-layer-list").textContent).not.toContain(
        "Original Headline",
      );

      // A subsequent edit must still be permitted and send expectedSequence: 2.
      fireEvent.change(screen.getByTestId("design-inspector-text"), {
        target: { value: "Follow-up Headline" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(reviseDocument).toHaveBeenCalledTimes(2));
      expect(reviseDocument.mock.calls[1]?.[0]?.expectedSequence).toBe(2);
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Version history, v3" })).toBeInTheDocument(),
      );
      expect(screen.queryByTestId("canvas-historical-banner")).toBeNull();
      expect(screen.getByTestId("design-studio-layer-list").textContent).toContain(
        "Follow-up Headline",
      );
      expect(rejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onProcessRejection);
      window.removeEventListener("unhandledrejection", onWindowRejection);
    }
  });

  it("does not overwrite a newer historical version selection when a superseded post-save reload rejects", async () => {
    const v1Id = decodeCanvasVersionId("00000000-0000-4000-8000-000000000701");
    const v0Id = decodeCanvasVersionId("00000000-0000-4000-8000-000000000700");
    const makeDesignVersion = (
      versionId: typeof v1Id,
      sequence: number,
      headline: string,
      title: string,
    ) => ({
      ...readyVersion,
      version: {
        ...readyVersion.version,
        versionId,
        sequence,
        definition: {
          ...canvasFixture,
          title,
          blocks: [
            decodeCanvasBlock({
              blockId: "hero-bento",
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "design",
              title: "Release Bento",
              size: "desktop",
              frames: [
                {
                  frameId: "frame-1",
                  title: "Frame 1",
                  customSize: { width: 1200, height: 900 },
                  html: `<section data-octant-id="root"><h1 data-octant-id="headline">${headline}</h1></section>`,
                },
              ],
            }),
          ],
        },
      },
    });
    const v0Version = makeDesignVersion(v0Id, 1, "Archived Headline", "Archived Bento");
    const v1Version = makeDesignVersion(v1Id, 2, "Current Headline", "Current Bento");
    let currentHeadId = v1Id;
    const historyEntries = [
      {
        versionId: v1Id,
        sequence: 2,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        createdAt: v1Version.version.createdAt,
        createdBy: v1Version.version.createdBy,
        title: "Current Bento",
        providerInstanceId: canvasFixture.provenance.providerInstanceId,
        modelId: canvasFixture.provenance.modelId,
      },
      {
        versionId: v0Id,
        sequence: 1,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        createdAt: v0Version.version.createdAt,
        createdBy: v0Version.version.createdBy,
        title: "Archived Bento",
        providerInstanceId: canvasFixture.provenance.providerInstanceId,
        modelId: canvasFixture.provenance.modelId,
      },
    ];
    let rejectPostSaveGet: ((error: Error) => void) | undefined;
    let headGetCount = 0;
    const get = vi.fn<CanvasClient["get"]>((_canvasId, versionId) => {
      if (versionId === String(v0Id)) return Promise.resolve(v0Version);
      headGetCount += 1;
      if (headGetCount === 2) {
        return new Promise((_resolve, reject) => {
          rejectPostSaveGet = reject;
        });
      }
      return Promise.resolve(v1Version);
    });
    const history = vi.fn<CanvasClient["history"]>(async () => ({
      kind: "ready" as const,
      history: {
        canvasId: canvasTab.canvasId,
        currentVersionId: currentHeadId,
        entries: [...historyEntries],
      },
    }));
    const reviseDocument = vi.fn<NonNullable<CanvasClient["reviseDocument"]>>(async (request) => {
      currentHeadId = request.versionId;
      historyEntries.unshift({
        versionId: request.versionId,
        sequence: 3,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        createdAt: v1Version.version.createdAt,
        createdBy: v1Version.version.createdBy,
        title: "Current Bento",
        providerInstanceId: canvasFixture.provenance.providerInstanceId,
        modelId: canvasFixture.provenance.modelId,
      });
      return {
        kind: "accepted" as const,
        canvasId: canvasTab.canvasId,
        versionId: request.versionId,
        sequence: 3,
      };
    });
    const client = createCanvasClient(v1Version, undefined, {
      get,
      history,
      reviseDocument,
    });

    render(<CanvasWorkspaceTab client={client} tab={canvasTab} />);
    await screen.findByTestId("design-studio");
    await waitFor(() => expect(history).toHaveBeenCalledTimes(1));

    // Start saving v3; its post-save head get() stays in flight.
    fireEvent.click(screen.getByTestId("design-layer-select-headline"));
    fireEvent.change(screen.getByTestId("design-inspector-text"), {
      target: { value: "Saved v3 Headline" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(rejectPostSaveGet).toBeDefined());

    // While the post-save get() is still pending, pick historical v1 from Version history.
    await openVersionHistory();
    fireEvent.click(await screen.findByTestId("canvas-version-1"));
    await waitFor(() =>
      expect(screen.getByTestId("canvas-historical-banner")).toHaveTextContent(
        "You are viewing version 1, an older version",
      ),
    );
    expect(screen.getByTestId("design-studio-layer-list").textContent).toContain(
      "Archived Headline",
    );

    // Now the superseded post-save get() rejects transiently: it must not
    // clobber the user's selected historical v1 view.
    await act(async () => {
      rejectPostSaveGet?.(new Error("superseded reload failure"));
      await Promise.resolve();
    });
    await waitFor(() => expect(history).toHaveBeenCalledTimes(2));

    expect(screen.getByTestId("canvas-historical-banner")).toHaveTextContent(
      "You are viewing version 1, an older version",
    );
    expect(screen.getByTestId("design-studio-layer-list").textContent).toContain(
      "Archived Headline",
    );
    expect(screen.getByTestId("design-studio-layer-list").textContent).not.toContain(
      "Saved v3 Headline",
    );
  });

  it("pins displayable Canvas blocks to Home, updates to Pinned to Home, and omits pinning on structural blocks or without a pinning port", async () => {
    const user = userEvent.setup();
    const onCustomizationChange = vi.fn<(next: HomeCardCustomization) => void>();

    function PinningHarness() {
      const [homeCards, setHomeCards] = useState<HomeCardCustomization>({
        order: [],
        visibility: [],
        sections: [{ id: "working-now", column: "main" }],
      });
      const homePinning = useHomePinningPort({
        customization: homeCards,
        onCustomizationChange: (next) => {
          setHomeCards(next);
          onCustomizationChange(next);
        },
      });
      return (
        <HomePinningContext.Provider value={homePinning}>
          <CanvasWorkspaceTab client={createCanvasClient(readyVersion)} tab={canvasTab} />
        </HomePinningContext.Provider>
      );
    }

    const withPinning = render(<PinningHarness />);
    const metricSection = await waitFor(() => {
      const el = withPinning.container.querySelector<HTMLElement>('[data-block-id="metric-1"]');
      if (el === null) throw new Error("metric-1 not mounted yet");
      return el;
    });
    // Structural blocks (heading, divider) never offer Pin to Home.
    const headingSection = withPinning.container.querySelector<HTMLElement>(
      '[data-block-id="heading-1"]',
    );
    expect(headingSection).not.toBeNull();
    expect(
      within(headingSection as HTMLElement).queryByRole("button", { name: /Pin .* to Home/ }),
    ).toBeNull();

    const pinButton = within(metricSection).getByRole("button", { name: /Pin .* to Home/ });
    expect(pinButton).toHaveTextContent("Pin to Home");

    await user.click(pinButton);

    expect(
      within(metricSection).getByRole("button", { name: /Pinned .* to Home/ }),
    ).toHaveTextContent("Pinned to Home");
    const saved = onCustomizationChange.mock.lastCall?.[0];
    expect(saved?.customWidgets).toHaveLength(1);
    expect(saved?.customWidgets?.[0]).toMatchObject({
      kind: "canvas-block",
      title: "Volume",
      canvasId: quarterlyCanvasId,
      blockId: "metric-1",
      sourceLabel: "Signed Q3 report",
      defaultSize: "small",
    });
    expect(saved?.sections?.map((entry) => entry.id)).toContain(saved?.customWidgets?.[0]?.id);

    // Pinning the same block a second time deduplicates instead of creating a duplicate widget.
    await user.click(within(metricSection).getByRole("button", { name: /Pinned .* to Home/ }));
    expect(onCustomizationChange.mock.lastCall?.[0]?.customWidgets).toHaveLength(1);
    withPinning.unmount();

    // Without a HomePinningPort (e.g. unpinned preview), Pin to Home is omitted.
    const withoutPinning = render(
      <CanvasWorkspaceTab client={createCanvasClient(readyVersion)} tab={canvasTab} />,
    );
    await waitFor(() => {
      expect(withoutPinning.container.querySelector('[data-block-id="metric-1"]')).not.toBeNull();
    });
    expect(screen.queryByRole("button", { name: /Pin .* to Home/ })).toBeNull();
  });
});

async function tabToDownload(
  user: ReturnType<typeof userEvent.setup>,
  dialog: ReturnType<typeof within>,
) {
  await user.tab();
  expect(dialog.getByText("What the file holds", { selector: "summary" })).toHaveFocus();
  await user.tab();
  expect(dialog.getByRole("button", { name: "Cancel" })).toHaveFocus();
  await user.tab();
}

describe("CanvasWorkspaceTab page setup and inserts", () => {
  beforeAll(installProseMirrorDom);

  type ReviseRequest = Parameters<NonNullable<CanvasClient["reviseDocument"]>>[0];
  type ReadyGetOutcome = Extract<
    Awaited<ReturnType<CanvasClient["get"]>>,
    { readonly kind: "ready" }
  >;

  /** A head the person may edit; the host takes each revision and reads it back. */
  function editable(definition: CanvasDefinition) {
    let latest: ReadyGetOutcome = {
      ...readyVersion,
      version: { ...readyVersion.version, definition },
    };
    const reviseDocument = vi.fn(async (request: ReviseRequest) => {
      latest = {
        ...latest,
        version: {
          ...latest.version,
          versionId: request.versionId,
          sequence: latest.version.sequence + 1,
          definition: {
            ...latest.version.definition,
            ...(request.title === undefined ? {} : { title: request.title }),
            blocks: [...request.blocks],
          },
        },
      };
      return {
        kind: "accepted" as const,
        canvasId: canvasTab.canvasId,
        versionId: request.versionId,
        sequence: latest.version.sequence,
      };
    });
    const client = {
      ...createCanvasClient(latest),
      get: vi.fn(async () => latest),
      history: vi.fn(async () => ({
        kind: "ready" as const,
        history: {
          canvasId: canvasTab.canvasId,
          currentVersionId: latest.version.versionId,
          entries: [
            {
              versionId: latest.version.versionId,
              sequence: latest.version.sequence,
              schemaVersion: latest.version.schemaVersion,
              providerInstanceId: latest.version.definition.provenance.providerInstanceId,
              modelId: latest.version.definition.provenance.modelId,
              createdAt: latest.version.createdAt,
              createdBy: latest.version.createdBy,
              title: latest.version.definition.title,
            },
          ],
        },
      })),
      reviseDocument,
    };
    return { client, reviseDocument };
  }

  it.each([true, false])(
    "offers spreadsheet downloads only for an active workbook (discarded %s)",
    async (discarded) => {
      const definition = decodeCanvasDefinition({
        ...canvasFixture,
        blocks: [...canvasFixture.blocks, budget],
        directions: discarded
          ? [
              {
                directionId: "old",
                name: "Old plan",
                status: "discarded",
                origin: {
                  versionId: readyVersion.version.versionId,
                  sequence: 1,
                  blockId: canvasFixture.blocks[0]?.blockId,
                },
                blockIds: ["budget"],
                createdAt: readyVersion.version.createdAt,
              },
            ]
          : undefined,
      });
      const { client } = editable(definition);
      render(
        <CanvasWorkspaceTab client={{ ...client, htmlFile: vi.fn() } as never} tab={canvasTab} />,
      );
      await userEvent
        .setup()
        .click(await screen.findByRole("button", { name: "More artifact actions" }));
      expect(
        await screen.findByRole("menuitem", { name: "Save as Word (.docx)…" }),
      ).toBeInTheDocument();
      for (const name of ["Save as CSV…", "Save as Excel (.xlsx)…"]) {
        expect(screen.queryByRole("menuitem", { name }) !== null).toBe(!discarded);
      }
    },
  );

  it("reviews an older Word document by keyboard and sends only the confirmed version", async () => {
    const definition = earlierWordDocument();
    const htmlFile = vi.fn<NonNullable<CanvasClient["htmlFile"]>>(async () => ({
      kind: "refused",
      code: "unauthorized",
      message: "Access changed.",
    }));
    const client = createCanvasClient(readyVersion, undefined, {
      get: vi.fn<CanvasClient["get"]>(async (_id, selected) =>
        selected === earlierVersionId
          ? {
              ...readyVersion,
              version: {
                ...readyVersion.version,
                versionId: earlierVersionId,
                sequence: 1,
                definition,
              },
            }
          : readyVersion,
      ),
      htmlFile,
      prepareExport: vi.fn(),
      reviseDocument: vi.fn(),
    });
    render(
      <CanvasWorkspaceTab
        tab={{ ...canvasTab, initialVersionId: earlierVersionId }}
        client={client}
      />,
    );
    const user = userEvent.setup();
    await openCanvasTool("Save as Word (.docx)…");
    const dialog = within(await screen.findByRole("dialog", { name: "Save as Word" }));
    expect(dialog.getByText(/Version 1/)).toHaveTextContent("A newer version is available");
    expect(dialog.getByText(/Earlier report.docx/)).toHaveTextContent(/KB/);
    const preview = dialog.getByRole("region", { name: "Word preview" });
    await waitFor(() => expect(preview).toHaveFocus());
    expect(preview).toHaveTextContent("Image: A bounded diagram");
    expect(preview).toHaveTextContent(/Approved text\s*\[redacted\]/);
    expect(preview).not.toHaveTextContent(/private|Signed Q3|Discarded budget|Requests/);
    expect(preview).toHaveTextContent("Volume: ");
    expect(
      dialog.getByText("The chart is not in the file. Only a caption stands in for the image."),
    ).toBeInTheDocument();
    const table = within(preview).getByRole("table");
    expect(within(table).getAllByRole("columnheader").length).toBeGreaterThan(0);
    expect(dialog.getByText(/discarded/)).toBeInTheDocument();
    expect(dialog.getByText(/Print \/ Save PDF/)).toBeInTheDocument();
    expect(htmlFile).not.toHaveBeenCalled();
    await tabToDownload(user, dialog);
    expect(dialog.getByRole("button", { name: "Download DOCX" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(htmlFile).toHaveBeenCalledExactlyOnceWith({
      schemaVersion: 1,
      kind: "canvas-html-file",
      canvasId: quarterlyCanvasId,
      versionId: earlierVersionId,
      form: "docx",
    });
    expect(await screen.findByTestId("canvas-html-file-status")).toHaveTextContent(
      "Access changed.",
    );
    expect(client.prepareExport).not.toHaveBeenCalled();
    expect(client.reviseDocument).not.toHaveBeenCalled();
  });

  it.each(["Word (.docx)", "Excel (.xlsx)", "PowerPoint (.pptx)", "CSV"])(
    "retires a requested %s review when a different version starts loading during the save",
    async (format) => {
      const title = `Save as ${format.split(" ")[0]}`;
      const { client: base } = editable({
        ...canvasFixture,
        blocks: [
          ...canvasFixture.blocks,
          budget,
          decodeCanvasBlock({
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "deck",
            blockId: "results",
            title: "Results",
            slides: [
              { slideId: "a", blockId: "metric-1" },
              { slideId: "b", blockId: "table-1" },
            ],
          }),
        ],
      });
      const saved = Promise.withResolvers<void>();
      const earlier = Promise.withResolvers<ReadyGetOutcome>();
      const client = createCanvasClient(readyVersion, undefined, {
        ...base,
        get: vi.fn<CanvasClient["get"]>(async (_id, version) =>
          version === earlierVersionId ? earlier.promise : base.get(),
        ),
        history: vi
          .fn<CanvasClient["history"]>(base.history)
          .mockResolvedValueOnce(twoVersionHistory(earlierVersionId)),
        reviseDocument: vi.fn(async (request: ReviseRequest) => {
          await saved.promise;
          return base.reviseDocument(request);
        }),
        htmlFile: vi.fn(),
      });
      const user = userEvent.setup();
      const { container } = render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);
      const grip = await waitFor(() => {
        const button = container.querySelector<HTMLElement>('[data-grip-for="heading-1"]');
        if (!button) throw new Error("Waiting for the heading's grip");
        return button;
      });
      await user.click(grip);
      await user.click(await screen.findByRole("menuitem", { name: "Move down" }));
      await openCanvasTool(`Save as ${format}…`);
      expect(client.reviseDocument).toHaveBeenCalledOnce();
      await openVersionHistory();
      fireEvent.click(await screen.findByTestId("canvas-version-1"));
      expect(client.get).toHaveBeenLastCalledWith(quarterlyCanvasId, earlierVersionId);
      await act(async () => saved.resolve());
      expect(base.reviseDocument).toHaveBeenCalledOnce();
      expect(screen.queryByRole("dialog", { name: title })).toBeNull();
      await act(async () =>
        earlier.resolve({
          ...readyVersion,
          version: {
            ...readyVersion.version,
            versionId: earlierVersionId,
            sequence: 1,
            definition: earlierWordDocument(),
          },
        }),
      );
      expect(await screen.findByTestId("canvas-historical-banner")).toHaveTextContent(
        "You are viewing version 1, an older version",
      );
      expect(screen.queryByRole("dialog", { name: title })).toBeNull();
      expect(client.htmlFile).not.toHaveBeenCalled();
    },
  );

  it("closes a pinned Word review when the host denies the history refresh", async () => {
    const source = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        versionId: earlierVersionId,
        sequence: 1,
        definition: earlierWordDocument(),
      },
    };
    const client = createCanvasClient(source, undefined, { htmlFile: vi.fn() });
    const view = (revisionKey: string) => (
      <CanvasWorkspaceTab
        tab={{ ...canvasTab, initialVersionId: earlierVersionId }}
        client={client}
        revisionKey={revisionKey}
      />
    );
    const { rerender } = render(view("before"));
    await openCanvasTool("Save as Word (.docx)…");
    expect(await screen.findByRole("region", { name: "Word preview" })).toBeVisible();
    vi.mocked(client.history).mockResolvedValueOnce({
      kind: "unauthorized",
      canvasId: quarterlyCanvasId,
    });
    rerender(view("revoked"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Save as Word" })).toBeNull());
    expect(screen.queryByRole("button", { name: "Download DOCX" })).toBeNull();
    expect(screen.getByText("Artifact unavailable")).toBeInTheDocument();
    expect(client.get).toHaveBeenCalledOnce();
    rerender(view("restored"));
    await screen.findByRole("button", { name: "More artifact actions" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(client.htmlFile).not.toHaveBeenCalled();
  });

  it("cancels a Word review, then keeps the reopened review pinned across head updates", async () => {
    const user = userEvent.setup();
    const htmlFile = vi.fn<NonNullable<CanvasClient["htmlFile"]>>(async () => ({
      kind: "refused",
      code: "unavailable",
      message: "This version is no longer available.",
    }));
    let current = readyVersion.version;
    const client = createCanvasClient(readyVersion, undefined, {
      get: vi.fn<CanvasClient["get"]>(async () => ({ ...readyVersion, version: current })),
      history: vi.fn<CanvasClient["history"]>(async () => ({
        kind: "ready",
        history: { canvasId: quarterlyCanvasId, currentVersionId: current.versionId, entries: [] },
      })),
      htmlFile,
    });
    const view = () => (
      <CanvasWorkspaceTab tab={canvasTab} client={client} revisionKey={current.versionId} />
    );
    const { rerender } = render(view());
    await openCanvasTool("Save as Word (.docx)…");
    await screen.findByRole("dialog", { name: "Save as Word" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(htmlFile).not.toHaveBeenCalled();
    await openCanvasTool("Save as Word (.docx)…");
    const dialog = within(await screen.findByRole("dialog", { name: "Save as Word" }));
    current = {
      ...current,
      sequence: 3,
      versionId: decodeCanvasVersionId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
      definition: { ...canvasFixture, title: "Latest report" },
    };
    rerender(view());
    expect(await dialog.findByText(/A newer version is available/)).toHaveTextContent("Version 2");
    expect(dialog.getByRole("region")).toHaveTextContent("Signed Q3 report");
    await user.click(dialog.getByRole("button", { name: "Download DOCX" }));
    expect(htmlFile).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ form: "docx", versionId: readyVersion.version.versionId }),
    );
    expect(await screen.findByTestId("canvas-html-file-status")).toHaveTextContent(
      "This version is no longer available.",
    );
  });

  it.each(["accepted", "stale"] as const)(
    "keeps edits available for undo and reviews only saved content in Word (%s save)",
    async (outcome) => {
      const { client, reviseDocument } = editable(canvasFixture);
      const commit =
        outcome === "accepted"
          ? reviseDocument
          : vi.fn<NonNullable<CanvasClient["reviseDocument"]>>(async () => ({
              kind: "denied",
              denialCode: "stale-version",
              message: "Another change arrived.",
            }));
      const htmlFile = vi.fn();
      const user = userEvent.setup();
      const { container } = render(
        <CanvasWorkspaceTab
          client={{ ...client, reviseDocument: commit, htmlFile }}
          tab={canvasTab}
        />,
      );
      const grip = await waitFor(() => {
        const button = container.querySelector<HTMLElement>('[data-grip-for="heading-1"]');
        if (!button) throw new Error("Waiting for the heading's grip");
        return button;
      });
      await user.click(grip);
      await user.click(await screen.findByRole("menuitem", { name: "Move down" }));
      await openCanvasTool("Save as Word (.docx)…");
      if (outcome === "stale") {
        expect(await screen.findByTestId("canvas-edit-status")).toHaveTextContent(
          /changed while you were editing/,
        );
        expect(screen.queryByRole("dialog", { name: "Save as Word" })).toBeNull();
        expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
      } else {
        const dialog = within(await screen.findByRole("dialog", { name: "Save as Word" }));
        expect(dialog.getByText(/Version 3/)).toBeInTheDocument();
        expect(dialog.getByRole("region")).toHaveTextContent(
          /Shipment volumes grew this quarter\.\s*Q3 Overview/,
        );
        await user.click(dialog.getByRole("button", { name: "Cancel" }));
        expect(reviseDocument).toHaveBeenCalledOnce();
      }
      expect(htmlFile).not.toHaveBeenCalled();
      expect(await screen.findByRole("button", { name: "Undo" })).toBeEnabled();
    },
  );

  it("previews an older editable deck by keyboard and blocks a mixed deck without sending it", async () => {
    const older = decodeCanvasVersionId("22222222-2222-4222-8222-222222222222");
    const { definition, createdAt } = earlierPowerPointDocument();
    const htmlFile = vi.fn<NonNullable<CanvasClient["htmlFile"]>>(async () => ({
      kind: "refused",
      code: "unauthorized",
      message: "Access changed.",
    }));
    const client = createCanvasClient(readyVersion, undefined, {
      get: vi.fn<CanvasClient["get"]>(async (_id, selected) =>
        selected === older
          ? {
              ...readyVersion,
              version: {
                ...readyVersion.version,
                versionId: older,
                sequence: 1,
                definition,
                createdAt,
              },
            }
          : readyVersion,
      ),
      htmlFile,
      prepareExport: vi.fn(),
    });
    render(<CanvasWorkspaceTab tab={{ ...canvasTab, initialVersionId: older }} client={client} />);
    const user = userEvent.setup();
    expect(await screen.findByRole("article", { name: "Earlier report" })).toBeVisible();
    await openCanvasTool("Save as PowerPoint (.pptx)…");
    const dialog = within(await screen.findByRole("dialog", { name: "Save as PowerPoint" }));
    expect(dialog.getByText(/Version 1/)).toBeInTheDocument();
    const picker = dialog.getByRole("combobox", { name: "Deck" });
    expect(picker).toHaveTextContent("1. Report");
    // The first deck cannot be written, so its answer is the PDF instead.
    expect(dialog.getByText(/^Slide 2 cannot be made editable/)).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Print / Save PDF" })).toBeEnabled();
    expect(dialog.queryByRole("button", { name: "Download PPTX" })).toBeNull();
    await waitFor(() => expect(picker).toHaveFocus());
    await user.keyboard("{Enter}");
    const report = await screen.findByRole("option", { name: "2. Report" });
    expect(screen.queryByRole("option", { name: /Discarded deck/ })).toBeNull();
    await waitFor(() => expect(screen.getByRole("option", { selected: true })).toHaveFocus());
    await user.keyboard("{End}");
    await waitFor(() => expect(report).toHaveFocus());
    await user.keyboard("{Enter}");
    await waitFor(() => expect(picker).toHaveFocus());
    expect(dialog.getByRole("status")).toHaveTextContent(
      /Earlier report.pptx · \d+ KB · 3 editable slides/,
    );
    const preview = dialog.getByRole("region", { name: "PowerPoint preview" });
    // Each slide is drawn as the file holds it, its words in reading order.
    const slide = (number: number) =>
      within(preview).getByRole("listitem", { name: `Slide ${String(number)}` });
    expect(slide(1)).toHaveTextContent(/^Quarterly review\s*Highlights\s*First slide/);
    expect(slide(2)).toHaveTextContent(/Volume\s*45%\s*\[redacted\]/);
    expect(slide(3)).toHaveTextContent(/Budget.*Operations\s*3 \/ 3$/);
    expect(
      within(slide(3))
        .getAllByRole("row")
        .map((row) => (row as HTMLTableRowElement).cells.length),
    ).toEqual([2, 2, 2]);
    expect(within(slide(3)).getByRole("columnheader", { name: "Cost" })).toBeInTheDocument();
    expect(within(slide(3)).getByRole("row", { name: "[redacted] 80" })).toBeInTheDocument();
    expect(preview).not.toHaveTextContent(/private|My own notes|Last slide/);
    expect(dialog.getByText(/Speaker notes/)).toHaveTextContent(/discarded directions/);
    expect(dialog.getByText(/Print \/ Save PDF/)).toHaveTextContent("version 1");
    expect(htmlFile).not.toHaveBeenCalled();
    await user.tab();
    expect(preview).toHaveFocus();
    await tabToDownload(user, dialog);
    expect(dialog.getByRole("button", { name: "Download PPTX" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(htmlFile).toHaveBeenCalledExactlyOnceWith({
      schemaVersion: 1,
      kind: "canvas-html-file",
      canvasId: quarterlyCanvasId,
      versionId: older,
      form: "pptx",
      pptx: { blockId: "review" },
    });
    expect(await screen.findByTestId("canvas-html-file-status")).toHaveTextContent(
      "Access changed.",
    );
    expect(client.prepareExport).not.toHaveBeenCalled();
  });

  it("cancels, reopens and downloads the reviewed slides even after the head changes", async () => {
    const { definition, createdAt, bytes } = earlierPowerPointDocument();
    const source = { ...readyVersion.version, definition, createdAt };
    let current = source;
    const htmlFile = vi.fn<NonNullable<CanvasClient["htmlFile"]>>(async () => ({
      kind: "ready-binary",
      canvasId: source.canvasId,
      versionId: source.versionId,
      fileName: "Earlier report.pptx",
      mimeType: CANVAS_PPTX_MIME_TYPE,
      base64: bytesToBase64(bytes),
    }));
    const client = createCanvasClient(readyVersion, undefined, {
      get: vi.fn<CanvasClient["get"]>(async () => ({ ...readyVersion, version: current })),
      history: vi.fn<CanvasClient["history"]>(async () => ({
        kind: "ready",
        history: { canvasId: quarterlyCanvasId, currentVersionId: current.versionId, entries: [] },
      })),
      htmlFile,
      prepareExport: vi.fn(),
    });
    const user = userEvent.setup();
    const view = () => (
      <CanvasWorkspaceTab tab={canvasTab} client={client} revisionKey={current.versionId} />
    );
    const { rerender } = render(view());
    const choose = async () => {
      await openCanvasTool("Save as PowerPoint (.pptx)…");
      const opened = async () =>
        within(await screen.findByRole("dialog", { name: "Save as PowerPoint" }));
      const blocked = await opened();
      // The first deck holds a part no slide can carry: a PDF is the way out.
      expect(blocked.queryByRole("button", { name: "Download PPTX" })).toBeNull();
      expect(blocked.getByRole("status")).toHaveTextContent(
        /cannot be made editable because of its/,
      );
      const print = vi.fn();
      vi.stubGlobal("print", print);
      await user.click(blocked.getByRole("button", { name: "Print / Save PDF" }));
      expect(print).toHaveBeenCalledOnce();
      vi.unstubAllGlobals();
      await openCanvasTool("Save as PowerPoint (.pptx)…");
      const dialog = await opened();
      await user.click(dialog.getByRole("combobox", { name: "Deck" }));
      await user.click(await screen.findByRole("option", { name: "2. Report" }));
      expect(dialog.getByRole("region")).toHaveTextContent("First slide");
      return dialog;
    };
    for (const action of ["Cancel", "Escape"]) {
      const review = await choose();
      if (action === "Cancel") await user.click(review.getByRole("button", { name: "Cancel" }));
      else await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(htmlFile).not.toHaveBeenCalled();
    }
    const dialog = await choose();
    current = {
      ...source,
      sequence: source.sequence + 1,
      versionId: decodeCanvasVersionId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
      createdAt: decodeUtcTimestamp("2026-09-06T05:06:07.000Z"),
      definition: canvasFixture,
    };
    rerender(view());
    expect(await dialog.findByText(/A newer version is available/)).toHaveTextContent("Version 2");
    expect(dialog.getByRole("status")).toHaveTextContent("Earlier report.pptx");
    expect(dialog.getByRole("row", { name: "Design 150" })).toBeInTheDocument();
    const create = vi.fn((_blob: Blob) => "blob:pptx");
    const original = URL.createObjectURL;
    const revoke = URL.revokeObjectURL;
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    URL.createObjectURL = create;
    URL.revokeObjectURL = vi.fn();
    try {
      await user.click(dialog.getByRole("button", { name: "Download PPTX" }));
      expect(htmlFile).toHaveBeenCalledExactlyOnceWith({
        schemaVersion: 1,
        kind: "canvas-html-file",
        canvasId: source.canvasId,
        versionId: source.versionId,
        form: "pptx",
        pptx: { blockId: "review" },
      });
      expect(await screen.findByTestId("canvas-html-file-status")).toHaveTextContent(
        "Download requested for Earlier report.pptx.",
      );
      expect(click).toHaveBeenCalledOnce();
      expect(click.mock.contexts[0]).toMatchObject({ download: "Earlier report.pptx" });
      const blob = create.mock.calls[0]?.[0];
      if (blob === undefined) throw new Error("Missing presentation");
      const reopened = readCanvasPowerPointImport(
        new Uint8Array(await blob.arrayBuffer()),
        undefined,
      );
      expect(reopened.ok && reopened.parts.find((part) => part.kind === "table")).toMatchObject({
        header: ["Team", "Cost"],
        rows: [
          ["Design", "150"],
          ["[redacted]", "80"],
        ],
      });
      expect(client.prepareExport).not.toHaveBeenCalled();
    } finally {
      click.mockRestore();
      URL.createObjectURL = original;
      URL.revokeObjectURL = revoke;
    }
  });

  function historicalSpreadsheetDownload(format: "csv" | "xlsx") {
    const excel = format === "xlsx";
    const older = decodeCanvasVersionId("22222222-2222-4222-8222-222222222222");
    const { definition, forecast } = earlierSpreadsheetDocument(format);
    const htmlFile = vi.fn<NonNullable<CanvasClient["htmlFile"]>>(async () => ({
      kind: "ready-binary",
      canvasId: quarterlyCanvasId,
      versionId: older,
      fileName: excel ? "Earlier report.xlsx" : "Earlier report.csv",
      mimeType: excel
        ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        : "text/csv;charset=utf-8",
      base64: excel ? bytesToBase64(buildCanvasSpreadsheetXlsx(forecast)) : btoa("Net\r\n50\r\n"),
    }));
    const client = createCanvasClient(readyVersion, undefined, {
      get: vi.fn<CanvasClient["get"]>(async (_id, selected) =>
        selected === older
          ? {
              ...readyVersion,
              version: { ...readyVersion.version, versionId: older, sequence: 1, definition },
            }
          : readyVersion,
      ),
      htmlFile,
      prepareExport: vi.fn(),
    });
    const view = (revisionKey: string) => (
      <CanvasWorkspaceTab
        tab={{ ...canvasTab, initialVersionId: older }}
        client={client}
        revisionKey={revisionKey}
      />
    );
    const { rerender } = render(view("initial"));
    return {
      older,
      htmlFile,
      client,
      refresh: (revisionKey: string) => rerender(view(revisionKey)),
    };
  }

  it("clears a pinned Excel review when history becomes unavailable and restores only the head", async () => {
    const { older, htmlFile, client, refresh } = historicalSpreadsheetDownload("xlsx");
    await openCanvasTool("Save as Excel (.xlsx)…");
    const dialog = within(await screen.findByRole("dialog", { name: "Save as Excel" }));
    expect(dialog.getByText(/Version 1/)).toBeInTheDocument();
    expect(dialog.getByRole("region", { name: "Excel preview" })).toHaveTextContent("Design");
    expect(dialog.getByRole("button", { name: "Download XLSX" })).toBeEnabled();

    vi.mocked(client.history).mockResolvedValueOnce({
      kind: "unavailable",
      canvasId: quarterlyCanvasId,
      reason: "The artifact's Project is unavailable.",
    });
    refresh("unavailable");
    await screen.findByText("Artifact unavailable");
    expect(screen.getByText("The artifact's Project is unavailable.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Save as Excel" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Excel preview" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Download XLSX" })).toBeNull();
    expect(client.get).toHaveBeenCalledExactlyOnceWith(quarterlyCanvasId, older);

    refresh("restored");
    await screen.findByRole("heading", { name: "Signed Q3 report" });
    expect(client.get).toHaveBeenLastCalledWith(quarterlyCanvasId, undefined);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(htmlFile).not.toHaveBeenCalled();
  });

  it("previews every sheet and downloads the chosen historical Excel workbook by keyboard", async () => {
    const { older, htmlFile, client } = historicalSpreadsheetDownload("xlsx");
    const user = userEvent.setup();
    await openCanvasTool("Save as Excel (.xlsx)…");
    const dialog = within(await screen.findByRole("dialog", { name: "Save as Excel" }));
    expect(dialog.getByText(/Version 1/)).toBeInTheDocument();
    const workbook = dialog.getByRole("combobox", { name: "Workbook" });
    expect(workbook).toHaveTextContent("1. Budget");
    expect(dialog.queryByRole("combobox", { name: "Worksheet" })).toBeNull();
    expect(dialog.getByRole("status")).toHaveTextContent("1 worksheet");
    const costs = dialog.getByRole("table", { name: "Costs" });
    expect(costs).toHaveTextContent("Design");
    // A column of numbers and its name are both set from the right.
    const fromTheRight = (role: "columnheader" | "cell", count: number) =>
      within(costs)
        .getAllByRole(role)
        .slice(0, count)
        .map((cell) => cell.classList.contains("text-right"));
    expect(fromTheRight("columnheader", 2)).toEqual([false, true]);
    expect(fromTheRight("cell", 2)).toEqual([false, true]);
    // The review scrolls between its title and its answers.
    expect(screen.getByRole("dialog", { name: "Save as Excel" })).toHaveClass("octant-form-dialog");
    expect(dialog.getByRole("status")).toHaveTextContent("Earlier report.xlsx");
    await waitFor(() => expect(workbook).toHaveFocus());
    await user.keyboard("{Enter}");
    const forecast = await screen.findByRole("option", { name: "2. Budget" });
    expect(screen.queryByRole("option", { name: /Old budget/ })).toBeNull();
    await waitFor(() => expect(screen.getByRole("option", { selected: true })).toHaveFocus());
    await user.keyboard("{End}");
    await waitFor(() => expect(forecast).toHaveFocus());
    await user.keyboard("{Enter}");
    await waitFor(() => expect(workbook).toHaveFocus());
    expect(workbook).toHaveTextContent("2. Budget");
    expect(dialog.getByRole("status")).toHaveTextContent("3 worksheets");
    const preview = dialog.getByRole("list", { name: "Worksheets in the Excel file" });
    const inputs = within(preview).getByRole("table", { name: "Inputs" });
    expect(inputs).toHaveTextContent("Net");
    expect(inputs).toHaveTextContent("25");
    expect(inputs).toHaveTextContent("[redacted]");
    expect(inputs).toHaveTextContent("false");
    expect(inputs).toHaveTextContent("…");
    expect(preview).toHaveTextContent("3 of 4 columns");
    expect(preview).toHaveTextContent("3 of 4 data rows");
    expect(within(preview).getByRole("table", { name: "Inputs (2)" })).toHaveTextContent("50");
    expect(preview).not.toHaveTextContent(/Outside|Design|sk-|Inputs!|cached|Signed Q3/);
    expect(dialog.getByText(/filtered rows/)).toHaveTextContent(/Every row/);
    expect(preview).toHaveTextContent("0 data rows");
    expect(preview).toHaveTextContent("redacted");
    expect(preview).not.toHaveTextContent("/private/");
    expect(preview).not.toHaveTextContent("Costs");
    expect(dialog.getByText(/Other workbooks/)).toHaveTextContent(/summaries/);
    expect(htmlFile).not.toHaveBeenCalled();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const original = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const create = vi.fn((_blob: Blob) => "blob:xlsx");
    URL.createObjectURL = create;
    URL.revokeObjectURL = vi.fn();
    try {
      await user.tab();
      expect(dialog.getByRole("region", { name: "Excel preview" })).toHaveFocus();
      await tabToDownload(user, dialog);
      expect(dialog.getByRole("button", { name: "Download XLSX" })).toHaveFocus();
      await user.keyboard("{Enter}");
      expect(htmlFile).toHaveBeenCalledExactlyOnceWith({
        schemaVersion: 1,
        kind: "canvas-html-file",
        canvasId: quarterlyCanvasId,
        versionId: older,
        form: "xlsx",
        xlsx: { blockId: "forecast" },
      });
      expect(await screen.findByTestId("canvas-html-file-status")).toHaveTextContent(
        "Download requested for Earlier report.xlsx.",
      );
      const blob = create.mock.calls[0]?.[0];
      if (blob === undefined) throw new Error("Missing workbook");
      const reopened = parseCanvasSpreadsheetXlsx(new Uint8Array(await blob.arrayBuffer()), {
        blockId: "fresh",
        title: "Report",
      });
      if (!reopened.ok) throw new Error(reopened.message);
      expect(reopened.block.sheets.map((item) => item.name)).toEqual([
        "Inputs",
        "Inputs (2)",
        "redacted",
      ]);
      expect(reopened.block.sheets[0].rows[3]?.cells[1]).toBe("Outside sample");
      expect(reopened.block.sheets[1]?.rows[0]?.cells[0]).toEqual({
        formula: "=Inputs!A1*2",
        cached: 50,
      });
      expect(click).toHaveBeenCalledOnce();
      expect(client.prepareExport).not.toHaveBeenCalled();
    } finally {
      click.mockRestore();
      URL.createObjectURL = original;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it("reviews one historical worksheet and downloads the selected CSV by keyboard", async () => {
    const { older, htmlFile, client } = historicalSpreadsheetDownload("csv");
    const user = userEvent.setup();
    await openCanvasTool("Save as CSV…");
    const dialog = within(await screen.findByRole("dialog", { name: "Save as CSV" }));
    expect(dialog.getByText(/Version 1/)).toBeInTheDocument();
    const workbook = dialog.getByRole("combobox", { name: "Workbook" });
    const worksheet = dialog.getByRole("combobox", { name: "Worksheet" });
    expect(workbook).toHaveTextContent("Budget");
    expect(worksheet).toHaveTextContent("Costs");
    expect(dialog.getByRole("status")).toHaveTextContent("2 data rows");
    const omissions = dialog.getByText(/Other worksheets/);
    expect(omissions).toHaveTextContent("formatting");
    expect(dialog.getByText("Detected paths and secrets are redacted.")).toBeInTheDocument();
    expect(dialog.getByText(/Design,120/)).toBeInTheDocument();
    const choose = async (field: HTMLElement, key: "Home" | "End", name: RegExp) => {
      await waitFor(() => expect(field).toHaveFocus());
      await user.keyboard("{Enter}");
      const option = await screen.findByRole("option", { name });
      expect(screen.queryByRole("option", { name: /Old budget/ })).toBeNull();
      // The portal mounts before the select moves keyboard focus into it.
      await waitFor(() => expect(screen.getByRole("option", { selected: true })).toHaveFocus());
      await user.keyboard(`{${key}}`);
      await waitFor(() => expect(option).toHaveFocus());
      await user.keyboard("{Enter}");
      expect(field).toHaveTextContent(name);
      await waitFor(() => expect(field).toHaveFocus());
    };
    await choose(workbook, "End", /Forecast/);
    expect(worksheet).toHaveTextContent("Inputs");
    expect(dialog.getByText(/Net 25/)).toBeInTheDocument();
    await user.tab();
    await choose(worksheet, "End", /Projected costs/);
    expect(dialog.getByText(/Net 50/)).toBeInTheDocument();
    expect(dialog.getByRole("status")).toHaveTextContent("Earlier report.csv · 9 B");
    expect(dialog.queryByText(/Design,120/)).toBeNull();
    // Moving to a one-sheet workbook clears the previous second sheet, even
    // when both workbooks reuse the same sheet ID.
    await user.tab({ shift: true });
    await choose(workbook, "Home", /Budget/);
    expect(worksheet).toHaveTextContent("Costs");
    expect(dialog.getByText(/Design,120/)).toBeInTheDocument();
    await choose(workbook, "End", /Forecast/);
    expect(worksheet).toHaveTextContent("Inputs");
    await user.tab();
    await choose(worksheet, "End", /Projected costs/);
    expect(dialog.getByText(/Net 50/)).toBeInTheDocument();
    expect(htmlFile).not.toHaveBeenCalled();
    const original = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const create = vi.fn((_blob: Blob) => "blob:csv");
    URL.createObjectURL = create;
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      await user.tab();
      expect(dialog.getByRole("region", { name: "CSV preview" })).toHaveFocus();
      await tabToDownload(user, dialog);
      expect(dialog.getByRole("button", { name: "Download CSV" })).toHaveFocus();
      await user.keyboard("{Enter}");
      expect(htmlFile).toHaveBeenCalledExactlyOnceWith({
        schemaVersion: 1,
        kind: "canvas-html-file",
        canvasId: quarterlyCanvasId,
        versionId: older,
        form: "csv",
        csv: { blockId: "forecast", sheetId: "costs" },
      });
      expect(await screen.findByTestId("canvas-html-file-status")).toHaveTextContent(
        "Download requested for Earlier report.csv.",
      );
      expect(await create.mock.calls[0]?.[0].text()).toBe("Net\r\n50\r\n");
      expect(click).toHaveBeenCalledOnce();
      expect(client.prepareExport).not.toHaveBeenCalled();
    } finally {
      click.mockRestore();
      URL.createObjectURL = original;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it.each([
    {
      menu: "Save as CSV…",
      title: "Save as CSV",
      action: "Download CSV",
      choice: { csv: { blockId: "budget", sheetId: "costs" } },
    },
    {
      menu: "Save as Excel (.xlsx)…",
      title: "Save as Excel",
      action: "Download XLSX",
      choice: { xlsx: { blockId: "budget" } },
    },
  ])(
    "cancels and keeps an open $title choice on its version across a new head",
    async ({ menu, title, action, choice }) => {
      const user = userEvent.setup();
      const source = {
        ...readyVersion.version,
        definition: { ...canvasFixture, blocks: [budget] },
      };
      let current = source.versionId;
      const htmlFile = vi.fn<NonNullable<CanvasClient["htmlFile"]>>().mockResolvedValue({
        kind: "refused",
        code: "unavailable",
        message: "This version is no longer available.",
      });
      const client = createCanvasClient(readyVersion, undefined, {
        get: vi.fn<CanvasClient["get"]>(async () =>
          current === source.versionId
            ? { ...readyVersion, version: source }
            : {
                ...readyVersion,
                version: {
                  ...readyVersion.version,
                  versionId: current,
                  sequence: source.sequence + 1,
                },
              },
        ),
        history: vi.fn<CanvasClient["history"]>(async () => ({
          kind: "ready",
          history: { canvasId: quarterlyCanvasId, currentVersionId: current, entries: [] },
        })),
        htmlFile,
      });
      const view = () => (
        <CanvasWorkspaceTab tab={canvasTab} client={client} revisionKey={current} />
      );
      const { rerender } = render(view());
      await openCanvasTool(menu);
      await screen.findByRole("dialog", { name: title });
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(htmlFile).not.toHaveBeenCalled();
      await openCanvasTool(menu);
      const dialog = within(await screen.findByRole("dialog", { name: title }));
      current = decodeCanvasVersionId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
      rerender(view());
      expect(await dialog.findByText(/A newer version is available/)).toHaveTextContent(
        `Version ${source.sequence}`,
      );
      // One workbook of one worksheet is no choice, so nothing asks for it.
      expect(dialog.queryByRole("combobox")).toBeNull();
      expect(dialog.getByRole("region")).toHaveTextContent("Design");
      await user.click(dialog.getByRole("button", { name: action }));
      expect(htmlFile).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          versionId: source.versionId,
          ...choice,
        }),
      );
      expect(await screen.findByTestId("canvas-html-file-status")).toHaveTextContent(
        "This version is no longer available.",
      );
      await user.click(screen.getByRole("button", { name: "More artifact actions" }));
      await screen.findByRole("menuitem", { name: "Save as Word (.docx)…" });
      expect(screen.queryByRole("menuitem", { name: menu })).toBeNull();
    },
  );

  it.each(["Excel (.xlsx)", "CSV", "Word (.docx)", "PowerPoint (.pptx)"])(
    "closes Save as %s when access is lost and never reopens with different content",
    async (format) => {
      const menu = `Save as ${format}…`;
      const user = userEvent.setup();
      const source = {
        ...readyVersion.version,
        definition: menu.includes("PowerPoint")
          ? earlierPowerPointDocument().definition
          : decodeCanvasDefinition({
              ...canvasFixture,
              blocks: [
                budget,
                {
                  ...budget,
                  blockId: "other",
                  title: menu.includes("Excel") ? "/private/plan.txt" : "Other",
                },
              ],
            }),
      };
      const htmlFile = vi.fn();
      let available = true;
      const client = createCanvasClient(readyVersion, undefined, {
        get: vi.fn<CanvasClient["get"]>(async () =>
          available
            ? { ...readyVersion, version: source }
            : { kind: "unavailable", canvasId: quarterlyCanvasId, reason: "No longer available." },
        ),
        htmlFile,
      });
      const view = (key: string) => (
        <CanvasWorkspaceTab tab={canvasTab} client={client} revisionKey={key} />
      );
      const { rerender } = render(view("initial"));
      await openCanvasTool(menu);
      if (menu === "Save as Word (.docx)…") {
        await screen.findByRole("region", { name: "Word preview" });
      } else if (menu.includes("PowerPoint")) {
        await user.click(await screen.findByRole("combobox", { name: "Deck" }));
        await user.click(await screen.findByRole("option", { name: "2. Report" }));
        await screen.findByRole("region", { name: "PowerPoint preview" });
      } else {
        await user.click(await screen.findByRole("combobox", { name: "Workbook" }));
        const title = menu.includes("Excel") ? "2. [redacted]" : "2. Other";
        await user.click(await screen.findByRole("option", { name: title }));
        expect(screen.getByRole("combobox", { name: "Workbook" })).toHaveTextContent(title);
      }
      available = false;
      rerender(view("unavailable"));
      await screen.findByText("Artifact unavailable");
      expect(screen.queryByRole("region", { name: "Excel preview" })).toBeNull();
      expect(screen.queryByRole("region", { name: "PowerPoint preview" })).toBeNull();
      available = true;
      rerender(view("restored"));
      await screen.findByRole("button", { name: "More artifact actions" });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(htmlFile).not.toHaveBeenCalled();
    },
  );

  // A text block whose last line is a `/`, so the editor opens on its menu.
  const slash = decodeCanvasBlock({
    blockId: "intro",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "rich-text",
    text: "Intro.\n\n/",
  });

  async function openInsertMenu() {
    fireEvent.doubleClick(await screen.findByText("Intro."));
    // The editor loads lazily, and the first test to open it pays for the
    // load, which under a loaded parallel run took longer than the one-second
    // default. The wait stays below the tests' own budget, so a slow load
    // still ends in this query's diagnostic rather than a bare test timeout.
    await screen.findByRole("toolbar", { name: "Formatting" }, { timeout: 10_000 });
    // The bar draws before the editor holds its text, its tools disabled until
    // then; the first test to load the editor would otherwise press a disabled Bold.
    const bold = screen.getByRole("button", { name: "Bold" });
    await waitFor(() => expect(bold).toBeEnabled(), { timeout: 10_000 });
    fireEvent.click(bold);
    return screen.findByRole("listbox", { name: "Insert" });
  }

  it("sets the page from Page setup… as an edit the revision carries", async () => {
    const { client, reviseDocument } = editable(canvasFixture);
    render(<CanvasWorkspaceTab client={client as never} tab={canvasTab} />);
    await screen.findByRole("heading", { name: "Signed Q3 report" });

    await openCanvasTool("Page setup…");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Letter" }));
    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(reviseDocument).toHaveBeenCalledTimes(1));
    expect(reviseDocument.mock.calls[0]?.[0]).toMatchObject({
      document: { page: { size: "letter" } },
    });
  });

  it("keeps the page setup when a person moves a block", async () => {
    const { client, reviseDocument } = editable({
      ...canvasFixture,
      document: { page: { size: "letter", pageNumbers: true } },
    });
    const { container } = render(<CanvasWorkspaceTab client={client as never} tab={canvasTab} />);
    await screen.findByRole("heading", { name: "Signed Q3 report" });

    const user = userEvent.setup();
    await waitFor(() =>
      expect(container.querySelector('[data-grip-for="heading-1"]')).not.toBeNull(),
    );
    const grip = container.querySelector<HTMLElement>('[data-grip-for="heading-1"]');
    if (grip === null) throw new Error("expected the heading's grip");
    await user.click(grip);
    await user.click(await screen.findByRole("menuitem", { name: "Move down" }));
    await user.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => expect(reviseDocument).toHaveBeenCalledTimes(1));
    const request = reviseDocument.mock.calls[0]?.[0];
    expect(request?.document).toEqual({ page: { size: "letter", pageNumbers: true } });
    expect(request?.blocks.map((block) => String(block.blockId)).slice(0, 2)).toEqual([
      "rich-text-1",
      "heading-1",
    ]);
  });

  it("inserts a chart of a sheet from / that reads the sheet", async () => {
    const { client, reviseDocument } = editable({ ...canvasFixture, blocks: [budget, slash] });
    render(<CanvasWorkspaceTab client={client as never} tab={canvasTab} />);

    const menu = await openInsertMenu();
    fireEvent.click(within(menu).getByRole("option", { name: /Chart of Budget/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => expect(reviseDocument).toHaveBeenCalledTimes(1));
    const blocks = reviseDocument.mock.calls[0]?.[0].blocks ?? [];
    expect(blocks.map((block) => block.kind)).toEqual(["spreadsheet", "rich-text", "chart"]);
    expect(blocks[2]).toMatchObject({ sourceSheet: { blockId: "budget", sheetId: "costs" } });
  }, 15_000);

  it("inserts a picture the Canvas's thread made from the / menu's picker", async () => {
    const attachmentId = "a3000000-0000-4000-8000-0000000000aa";
    const imageResults = {
      list: vi.fn(async () => ({
        jobs: [
          {
            id: "a3000000-0000-4000-8000-000000000101",
            status: "completed",
            threadKind: "thread.text",
            scopeId: String(canvasFixture.provenance.threadId),
            profileInstanceId: "a3000000-0000-4000-8000-000000000005",
            modelId: "image-model",
            promptHash: "a".repeat(64),
            artifacts: [{ attachmentId }],
            version: 1,
            createdAt: "2026-08-01T00:00:00.000Z",
            updatedAt: "2026-08-01T00:00:00.000Z",
          },
        ],
      })),
      artifact: vi.fn(async () => new Blob(["<svg/>"], { type: "image/svg+xml" })),
    };
    const { client, reviseDocument } = editable({ ...canvasFixture, blocks: [slash] });
    render(
      <CanvasWorkspaceTab
        client={client as never}
        imageResults={imageResults as never}
        tab={canvasTab}
      />,
    );

    const menu = await openInsertMenu();
    fireEvent.click(within(menu).getByRole("option", { name: /Image…/ }));
    const dialog = await screen.findByRole("dialog", { name: "Insert a picture" });
    const user = userEvent.setup();
    await user.click(await within(dialog).findByRole("radio", { name: "Picture 1" }));
    await user.type(within(dialog).getByRole("textbox", { name: "What it shows" }), "A harbour");
    await user.click(within(dialog).getByRole("button", { name: "Insert" }));
    await user.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => expect(reviseDocument).toHaveBeenCalledTimes(1));
    const blocks = reviseDocument.mock.calls[0]?.[0].blocks ?? [];
    expect(blocks[1]).toMatchObject({
      kind: "image",
      generatedImageId: attachmentId,
      alt: "A harbour",
    });
  }, 15_000);
});

describe("CanvasWorkspaceTab suggestions", () => {
  const pending = {
    suggestionId: "a6000000-0000-4000-8000-000000000001",
    baseVersionId: quarterlyInventoryEntry.currentVersionId,
    baseSequence: quarterlyInventoryEntry.currentSequence,
    author: { kind: "agent", actorId: "a6000000-0000-4000-8000-000000000002" },
    turnId: "turn-retitle",
    prompt: "Retitle the report",
    proposedAt: "2026-12-21T10:00:00.000Z",
    definition: { ...canvasFixture, title: "Signed Q3 report, final" },
    changes: [{ changeId: "canvas", kind: "canvas" }],
    decisions: [],
    stale: false,
  } as const;

  it("shows the agent's waiting suggestion, compares it with its base, and accepts it", async () => {
    const user = userEvent.setup();
    let waiting = true;
    const suggestions = vi.fn(async () => ({
      kind: "ready" as const,
      canvasId: quarterlyCanvasId,
      sequence: waiting ? 4 : 5,
      ...(waiting ? { suggestion: pending } : {}),
    }));
    const decideSuggestion = vi.fn(async () => {
      waiting = false;
      return {
        kind: "accepted" as const,
        canvasId: quarterlyCanvasId,
        suggestionId: pending.suggestionId,
        closed: true,
        applied: { versionId: "a6000000-0000-4000-8000-000000000003", sequence: 3 },
      };
    });
    const client = createCanvasClient(readyVersion, undefined, {
      suggestions,
      decideSuggestion,
    } as unknown as Partial<CanvasClient>);
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);

    expect(await screen.findByTestId("canvas-suggestion-notice")).toHaveTextContent(
      "The agent suggests 1 change.",
    );
    await user.click(screen.getByRole("button", { name: "Review" }));
    const review = await screen.findByTestId("canvas-suggestion-review");
    expect(await within(review).findByText("Changes the title.")).toBeInTheDocument();
    expect(client.get).toHaveBeenCalledWith(
      quarterlyCanvasId,
      String(quarterlyInventoryEntry.currentVersionId),
    );

    await user.click(within(review).getByRole("button", { name: "Accept all" }));
    expect(decideSuggestion).toHaveBeenCalledWith({
      kind: "canvas-suggestion-decide",
      canvasId: quarterlyCanvasId,
      suggestionId: pending.suggestionId,
      scope: { kind: "all" },
      decision: "accepted",
      // The decision names the suggestions as the review read them.
      suggestionSequence: 4,
    });
    await waitFor(() => expect(screen.queryByTestId("canvas-suggestion-notice")).toBeNull());
    expect(screen.queryByTestId("canvas-suggestion-review")).toBeNull();
  });

  it("keeps the review open with the host's reason when it refuses a decision", async () => {
    const user = userEvent.setup();
    const suggestions = vi.fn(async () => ({
      kind: "ready" as const,
      canvasId: quarterlyCanvasId,
      sequence: 1,
      suggestion: pending,
    }));
    const decideSuggestion = vi.fn(async () => ({
      kind: "denied" as const,
      denialCode: "stale-head" as const,
      message: "The artifact changed after this suggestion. Only Reject all is left.",
    }));
    const client = createCanvasClient(readyVersion, undefined, {
      suggestions,
      decideSuggestion,
    } as unknown as Partial<CanvasClient>);
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);

    await user.click(await screen.findByRole("button", { name: "Review" }));
    const review = await screen.findByTestId("canvas-suggestion-review");
    await within(review).findByText("Changes the title.");
    await user.click(within(review).getByRole("button", { name: "Accept: The artifact itself" }));
    expect(await within(review).findByRole("alert")).toHaveTextContent(
      "The artifact changed after this suggestion. Only Reject all is left.",
    );
    // A stale head asks the host again for the suggestion as it now stands.
    await waitFor(() => expect(suggestions.mock.calls.length).toBeGreaterThan(1));
  });

  it("outdates a selection held before the person accepted the agent's suggestion", async () => {
    const user = userEvent.setup();
    const deck = {
      schemaVersion: canvasFixture.schemaVersion,
      blockId: "deck-1",
      kind: "deck",
      title: "Launch deck",
      slides: [
        { slideId: "a", blockId: "metric-1" },
        { slideId: "b", blockId: "chart-1" },
      ],
    };
    const withDeck = {
      ...readyVersion,
      version: {
        ...readyVersion.version,
        definition: { ...canvasFixture, blocks: [...canvasFixture.blocks, deck] },
      },
    } as Awaited<ReturnType<CanvasClient["get"]>>;
    const scope = { mode: "chat" as const, threadId: canvasFixture.provenance.threadId as never };
    const snapshot = { scope, version: 0 as never, paused: false, items: [] };
    const queue = {
      read: vi.fn(async () => snapshot),
      execute: vi.fn(async (command: { readonly requestId: string }) => ({
        status: "applied" as const,
        requestId: command.requestId as never,
        snapshot,
      })),
    };
    let waiting = true;
    const suggestions = vi.fn(async () => ({
      kind: "ready" as const,
      canvasId: quarterlyCanvasId,
      sequence: waiting ? 1 : 2,
      ...(waiting ? { suggestion: pending } : {}),
    }));
    const decideSuggestion = vi.fn(async () => {
      waiting = false;
      return {
        kind: "accepted" as const,
        canvasId: quarterlyCanvasId,
        suggestionId: pending.suggestionId,
        closed: true,
        applied: { versionId: "a6000000-0000-4000-8000-000000000006", sequence: 2 },
      };
    });
    const client = createCanvasClient(withDeck, undefined, {
      suggestions,
      decideSuggestion,
    } as unknown as Partial<CanvasClient>);
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} queueClient={queue as never} />);

    await user.click(await screen.findByRole("button", { name: "Ask the agent about slide 1" }));
    await user.click(screen.getByRole("button", { name: "Ask…" }));
    await user.keyboard("Make it warmer");
    await user.click(screen.getByRole("button", { name: "Review" }));
    const review = await screen.findByTestId("canvas-suggestion-review");
    await within(review).findByText("Changes the title.");
    await user.click(within(review).getByRole("button", { name: "Accept all" }));
    await waitFor(() => expect(screen.queryByTestId("canvas-suggestion-review")).toBeNull());

    await user.click(screen.getByRole("textbox", { name: "Ask the agent about slide 1" }));
    await user.keyboard("{Enter}");
    expect(await screen.findByText(CANVAS_SELECTION_STALE_MESSAGE)).toBeInTheDocument();
    expect(queue.execute).not.toHaveBeenCalled();
  });

  it("reads the suggestion again when the agent replaced it before the decision", async () => {
    const user = userEvent.setup();
    const replacement = {
      ...pending,
      suggestionId: "a6000000-0000-4000-8000-000000000005",
      definition: { ...canvasFixture, title: "Signed Q3 report, second draft" },
    };
    let replaced = false;
    const suggestions = vi.fn(async () => ({
      kind: "ready" as const,
      canvasId: quarterlyCanvasId,
      sequence: replaced ? 2 : 1,
      suggestion: replaced ? replacement : pending,
    }));
    const decideSuggestion = vi.fn(async (command: { readonly suggestionSequence: number }) => {
      if (command.suggestionSequence === 1) {
        replaced = true;
        return {
          kind: "denied" as const,
          denialCode: "stale-version" as const,
          message: "The agent's suggestion changed since you opened it. Look again, then decide.",
        };
      }
      return {
        kind: "accepted" as const,
        canvasId: quarterlyCanvasId,
        suggestionId: replacement.suggestionId,
        closed: true,
      };
    });
    const client = createCanvasClient(readyVersion, undefined, {
      suggestions,
      decideSuggestion,
    } as unknown as Partial<CanvasClient>);
    render(<CanvasWorkspaceTab tab={canvasTab} client={client} />);

    await user.click(await screen.findByRole("button", { name: "Review" }));
    const review = await screen.findByTestId("canvas-suggestion-review");
    await within(review).findByText("Changes the title.");
    await user.click(within(review).getByRole("button", { name: "Accept all" }));
    expect(await within(review).findByRole("alert")).toHaveTextContent(
      "The agent's suggestion changed since you opened it.",
    );
    await waitFor(() => expect(suggestions.mock.calls.length).toBeGreaterThan(1));

    await user.click(within(review).getByRole("button", { name: "Accept all" }));
    await waitFor(() => expect(decideSuggestion).toHaveBeenCalledTimes(2));
    expect(decideSuggestion.mock.calls[1]?.[0]).toMatchObject({
      suggestionId: replacement.suggestionId,
      suggestionSequence: 2,
    });
  });

  it("sets the head to have the agent suggest its changes", async () => {
    const setAgentEdits = vi.fn(async () => ({
      kind: "accepted" as const,
      versionId: "a6000000-0000-4000-8000-000000000004",
      sequence: 3,
    }));
    render(
      <CanvasWorkspaceTab
        tab={canvasTab}
        client={createCanvasClient(readyVersion, undefined, {
          setAgentEdits,
        } as unknown as Partial<CanvasClient>)}
      />,
    );
    await openCanvasTool("Have the agent suggest changes");
    await waitFor(() =>
      expect(setAgentEdits).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "canvas-agent-edits",
          canvasId: quarterlyCanvasId,
          agentEdits: "suggest",
          expectedSequence: quarterlyInventoryEntry.currentSequence,
        }),
      ),
    );
    expect(
      await screen.findByText("The agent's changes to this artifact now wait for your review."),
    ).toBeInTheDocument();
  });
});
