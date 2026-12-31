import "../styles.css";
import "../styles/dock.css";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { ThemeSettingsProvider } from "../theme/ThemeSettingsProvider";
import { OctantDialog } from "../ui/base/OctantDialog";
import { decodeCanvasPublicShareList } from "@octant/contracts/canvas-public-share";
import {
  buildCanvasDocx,
  buildCanvasSpreadsheetXlsx,
  serializeCanvasSpreadsheetCsv,
} from "@octant/domain";
import { CANVAS_DOCX_MIME_TYPE, CANVAS_PPTX_MIME_TYPE } from "@octant/contracts/canvas-export";
import { bytesToBase64 } from "../preview/renderedFileKind";
import { CANVAS_SCHEMA_VERSION } from "@octant/contracts/canvas";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { CanvasInventoryEntry } from "@octant/contracts";
import type { WorkspaceTab } from "@octant/contracts/shell";
import { StrictMode, useCallback, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { IconDefaults } from "../ui/IconDefaults";
import { CanvasWorkspaceTab } from "./CanvasWorkspaceTab";
import { CanvasExportPanel } from "./CanvasExportPanel";
import { publishingFixture } from "./publishingFixture";
import { CanvasSaveCopyPanel } from "./CanvasSaveCopyPanel";
import { useCanvasExportFolder } from "./useCanvasExportFolder";
import { earlierVersionId, folderCopyFixture } from "./folderCopyFixture";
import { ProjectCanvasInventory } from "../projects/ProjectCanvasInventory";
import {
  canvasInventoryEntries,
  canvasInventoryProjectId,
  quarterlyCanvasId,
  quarterlyInventoryEntry,
  roadmapInventoryEntry,
} from "../projects/canvasInventoryFixtures";
import {
  canvasFixture,
  earlierPowerPointDocument,
  earlierSpreadsheetDocument,
  earlierWordDocument,
} from "./test-fixtures";
import { OctantButton } from "../ui/base/OctantButton";
import "../styles/components.css";

type CanvasTab = Extract<WorkspaceTab, { readonly kind: "canvas" }>;

function createHarnessCanvasClient(): CanvasClient {
  return {
    inventory: async (_projectId, query) => {
      const normalized = query?.trim().toLowerCase() ?? "";
      const entries =
        normalized.length === 0
          ? [...canvasInventoryEntries]
          : canvasInventoryEntries.filter((entry) =>
              entry.title.toLowerCase().includes(normalized),
            );
      return { projectId: canvasInventoryProjectId, entries };
    },
    get: async (canvasId) => {
      if (canvasId === quarterlyCanvasId) {
        return {
          kind: "ready",
          version: {
            schemaVersion: CANVAS_SCHEMA_VERSION,
            canvasId: quarterlyCanvasId,
            versionId: quarterlyInventoryEntry.currentVersionId,
            sequence: quarterlyInventoryEntry.currentSequence,
            definition: canvasFixture,
            createdBy: {
              kind: "local-user",
              actorId: "88888888-8888-4888-8888-888888888888" as never,
            },
            createdAt: "2026-08-01T21:00:00.000Z" as never,
          },
        };
      }
      return {
        kind: "unavailable",
        canvasId,
        reason: "Artifact is no longer available in this Project.",
      };
    },
    history: async (canvasId) =>
      ({
        kind: "ready",
        history: {
          canvasId,
          currentVersionId: quarterlyInventoryEntry.currentVersionId,
          entries: [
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
      }) as Awaited<ReturnType<CanvasClient["history"]>>,
    revise: async () =>
      ({
        kind: "denied",
        denialCode: "malformed-request",
        message: "Harness revise is not configured.",
      }) as Awaited<ReturnType<NonNullable<CanvasClient["revise"]>>>,
    create: async () =>
      ({
        kind: "denied",
        denialCode: "unavailable",
        message: "Harness create is not configured.",
      }) as Awaited<ReturnType<NonNullable<CanvasClient["create"]>>>,
    threadReferenceCards: async ({ mode, threadId, projectId }) => ({
      mode,
      threadId: threadId as never,
      projectId,
      cards: [],
    }),
  };
}

function tabForEntry(entry: CanvasInventoryEntry): CanvasTab {
  return {
    kind: "canvas",
    id: `tab-${String(entry.canvasId)}` as never,
    mode: entry.mode,
    title: entry.title,
    canvasId: entry.canvasId,
    projectId: entry.projectId,
  };
}

function CanvasInventoryHarness() {
  const client = useMemo(() => createHarnessCanvasClient(), []);
  const [tabs, setTabs] = useState<ReadonlyArray<CanvasTab>>([]);
  const [activeCanvasId, setActiveCanvasId] = useState<string | undefined>(undefined);
  const [reloadToken, setReloadToken] = useState(0);

  const openCanvas = useCallback((entry: CanvasInventoryEntry) => {
    setTabs((current) => {
      const existing = current.find((tab) => tab.canvasId === entry.canvasId);
      if (existing !== undefined) {
        setActiveCanvasId(String(entry.canvasId));
        return current;
      }
      const next = [...current, tabForEntry(entry)];
      setActiveCanvasId(String(entry.canvasId));
      return next;
    });
  }, []);

  const closeActiveTab = useCallback(() => {
    if (activeCanvasId === undefined) return;
    setTabs((current) => current.filter((tab) => String(tab.canvasId) !== activeCanvasId));
    setActiveCanvasId(undefined);
  }, [activeCanvasId]);

  const reloadTabs = useCallback(() => {
    setReloadToken((value) => value + 1);
  }, []);

  const activeTab = tabs.find((tab) => String(tab.canvasId) === activeCanvasId);

  return (
    <main data-canvas-inventory-evidence="root">
      <section data-canvas-inventory-evidence="inventory">
        <ProjectCanvasInventory
          client={client}
          onOpenCanvas={openCanvas}
          projectId={canvasInventoryProjectId}
        />
      </section>
      <section data-canvas-inventory-evidence="tabs" aria-label="Artifact workspace tabs">
        <ul>
          {tabs.map((tab) => (
            <li key={String(tab.canvasId)}>
              <OctantButton
                data-canvas-tab-id={String(tab.canvasId)}
                onClick={() => setActiveCanvasId(String(tab.canvasId))}
                type="button"
              >
                {tab.title}
              </OctantButton>
            </li>
          ))}
        </ul>
        <OctantButton
          data-canvas-inventory-evidence="close-active"
          onClick={closeActiveTab}
          type="button"
        >
          Close active tab
        </OctantButton>
        <OctantButton
          data-canvas-inventory-evidence="reload"
          onClick={reloadTabs}
          type="button"
          variant="secondary"
        >
          Reload shell
        </OctantButton>
      </section>
      <section data-canvas-inventory-evidence="workspace" data-reload-token={reloadToken}>
        {activeTab === undefined ? (
          <p data-canvas-inventory-evidence="empty">No artifact tab selected.</p>
        ) : (
          <CanvasWorkspaceTab
            key={`${String(activeTab.canvasId)}-${reloadToken}`}
            tab={activeTab}
            client={client}
          />
        )}
      </section>
      <section data-canvas-inventory-evidence="unavailable">
        <CanvasWorkspaceTab
          tab={tabForEntry({
            ...roadmapInventoryEntry,
            title: "Missing projection row",
          })}
          client={client}
        />
      </section>
    </main>
  );
}

function PairedCanvasHarness() {
  const [open, setOpen] = useState(true);
  const client = useMemo<CanvasClient>(() => {
    const full = createHarnessCanvasClient();
    return {
      inventory: full.inventory,
      get: full.get,
      history: full.history,
      threadReferenceCards: full.threadReferenceCards,
      publicShares: async (canvasId) => {
        if (new URL(location.href).searchParams.get("public-links") === "error")
          throw Error("Owned unavailable fixture");
        return decodeCanvasPublicShareList({
          schemaVersion: 1,
          kind: "canvas-public-share-list",
          canvasId,
          enabled: true,
          serviceUrl: "https://shares.example.test",
          shares: [
            {
              canvasId,
              publicShareId: "AAAAAAAAAAAAAAAAAAAAAA",
              url: "https://shares.example.test/s/AAAAAAAAAAAAAAAAAAAAAA",
              serviceUrl: "https://shares.example.test",
              versionId: earlierVersionId,
              sequence: 1,
              publishedAt: "2026-11-01T00:00:00.000Z",
              updatedAt: "2026-11-01T00:00:00.000Z",
              expiresAt: null,
              passwordProtected: true,
              status: "active",
            },
          ],
        });
      },
    };
  }, []);
  return (
    <main>
      <OctantDialog
        label={quarterlyInventoryEntry.title}
        onClose={() => setOpen(false)}
        open={open}
      >
        <CanvasWorkspaceTab tab={tabForEntry(quarterlyInventoryEntry)} client={client} />
      </OctantDialog>
    </main>
  );
}

function OfficeDownloadHarness() {
  const client = useMemo<CanvasClient>(() => {
    const full = createHarnessCanvasClient();
    const excel = params.has("excel") ? earlierSpreadsheetDocument("xlsx") : undefined;
    const slides = params.has("powerpoint") ? earlierPowerPointDocument() : undefined;
    const definition = excel?.definition ?? slides?.definition ?? earlierWordDocument();
    return {
      ...full,
      get: async (canvasId, versionId) => {
        const head = await full.get(canvasId);
        return head.kind === "ready" && versionId === earlierVersionId
          ? {
              ...head,
              version: {
                ...head.version,
                versionId: earlierVersionId,
                sequence: 1,
                definition,
                createdAt: slides?.createdAt ?? head.version.createdAt,
              },
            }
          : head;
      },
      htmlFile: async ({ canvasId, versionId, form, xlsx, csv, pptx }) => {
        const refused = {
          kind: "refused",
          code: "unavailable",
          message: "Unexpected download.",
        } as const;
        if (versionId !== earlierVersionId || canvasId !== quarterlyCanvasId) return refused;
        if (slides !== undefined) {
          if (form !== "pptx" || pptx?.blockId !== "review") return refused;
          return {
            kind: "ready-binary",
            canvasId,
            versionId,
            fileName: "Earlier report.pptx",
            mimeType: CANVAS_PPTX_MIME_TYPE,
            base64: bytesToBase64(slides.bytes),
          };
        }
        if (excel !== undefined) {
          if (
            form === "csv" &&
            csv?.blockId === excel.forecast.blockId &&
            csv.sheetId === "inputs"
          ) {
            const text = serializeCanvasSpreadsheetCsv(excel.forecast, csv.sheetId);
            if (text === undefined) return refused;
            return {
              kind: "ready-binary",
              canvasId,
              versionId,
              fileName: "Earlier report.csv",
              mimeType: "text/csv;charset=utf-8",
              base64: bytesToBase64(new TextEncoder().encode(text)),
            };
          }
          if (form !== "xlsx" || xlsx?.blockId !== excel.forecast.blockId) return refused;
          return {
            kind: "ready-binary",
            canvasId,
            versionId,
            fileName: "Earlier report.xlsx",
            mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            base64: bytesToBase64(buildCanvasSpreadsheetXlsx(excel.forecast)),
          };
        }
        if (form !== "docx") return refused;
        return {
          kind: "ready-binary",
          canvasId,
          versionId,
          fileName: "Earlier report.docx",
          mimeType: CANVAS_DOCX_MIME_TYPE,
          base64: bytesToBase64(buildCanvasDocx(definition)),
        };
      },
    };
  }, []);
  return (
    <ThemeSettingsProvider
      rememberMode={false}
      settings={{
        ...DEFAULT_THEME_SETTINGS,
        mode:
          (params.get("word") ?? params.get("excel") ?? params.get("powerpoint")) === "light"
            ? "light"
            : "dark",
        reducedMotion: true,
      }}
    >
      <CanvasWorkspaceTab
        tab={{ ...tabForEntry(quarterlyInventoryEntry), initialVersionId: earlierVersionId }}
        client={client}
      />
    </ThemeSettingsProvider>
  );
}

function ExportHarness() {
  const publishing = params.has("publishing") ? publishingFixture() : undefined;
  const title = publishing ? "Export" : "Save a copy";
  const client = useMemo(
    () => ({
      ...createHarnessCanvasClient(),
      ...folderCopyFixture(params.has("decks") ? "decks" : "report"),
    }),
    [],
  );
  const folder = useCanvasExportFolder({ client, canvasId: quarterlyCanvasId });
  const [open, setOpen] = useState(true);
  const close = () => setOpen(false);
  return (
    <ThemeSettingsProvider
      rememberMode={false}
      settings={{
        ...DEFAULT_THEME_SETTINGS,
        mode:
          (params.get("folder-copy") ?? params.get("publishing")) === "light" ? "light" : "dark",
        reducedMotion: true,
      }}
    >
      <OctantButton type="button" onClick={() => setOpen(true)}>
        {title}…
      </OctantButton>
      {open ? (
        <OctantDialog
          className="canvas-workspace-tab__share-dialog"
          describedBy="canvas-export-description"
          label={title}
          labelledBy="canvas-export-title"
          onClose={close}
          open
        >
          {publishing ? (
            <CanvasExportPanel
              offers={publishing.offers}
              onPrepare={async () => ({ kind: "approval", card: publishing.card })}
              onDecide={async ({ decision }) =>
                decision === "approved"
                  ? { kind: "exported", record: publishing.record }
                  : { kind: "denied", message: "Export was not approved." }
              }
              onClose={close}
            />
          ) : (
            <CanvasSaveCopyPanel
              canvasId={quarterlyCanvasId}
              versionId={earlierVersionId}
              sequence={1}
              folder={folder}
              loadOffers={client.exportOffers}
              loadHistory={client.exportHistory}
              onPrepare={client.prepareExport}
              onDecide={client.decideExport}
              onClose={close}
            />
          )}
        </OctantDialog>
      ) : null}
    </ThemeSettingsProvider>
  );
}

const params = new URL(location.href).searchParams;
const root = document.getElementById("root");
if (!root) throw new Error("Artifact inventory browser evidence root is missing");

createRoot(root).render(
  <StrictMode>
    <IconDefaults>
      {params.has("word") || params.has("excel") || params.has("powerpoint") ? (
        <OfficeDownloadHarness />
      ) : params.has("folder-copy") || params.has("publishing") ? (
        <ExportHarness />
      ) : params.has("public-links") ? (
        <PairedCanvasHarness />
      ) : (
        <CanvasInventoryHarness />
      )}
    </IconDefaults>
  </StrictMode>,
);
