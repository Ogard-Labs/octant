import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { PreviewClient } from "@octant/client-runtime/preview-client";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodeCodeCheckoutId, decodeCodeRelativePath } from "@octant/contracts/checkout-threads";
import { decodePreviewSourceVersion } from "@octant/contracts/previews";
import { decodeWorkspaceTabId } from "@octant/contracts/shell";
import { createRoot } from "react-dom/client";
import { CloudDocumentReader } from "../cloudDocuments/CloudDocumentReader";
import DocumentModule from "../dockModules/DocumentModule";
import { DocumentComposerContext } from "../preview/documentComposer";
import { PreviewWorkspaceTab } from "../preview/PreviewWorkspaceTab";
import { buildChunk, buildManifest } from "../preview/previewViewTestModel";
import { FileDisplayMaskContext } from "../privacy/displayMask";
import { IconDefaults } from "../ui/IconDefaults";

const host = document.createElement("div");
host.className = "visual-check";
host.dataset.workbookProbe = "";
document.getElementById("root")?.setAttribute("hidden", "");
document.body.append(host);
const root = createRoot(host);

declare global {
  interface Window {
    showWorkbook: (
      mode: typeof THREAD_ROUTE.folder | typeof THREAD_ROUTE.checkout,
      dock?: boolean,
    ) => void;
    workbookDraft: string;
    showSheetRange: (anchor: string, text: string, editable?: boolean) => void;
    maskSheetRange: (enabled: boolean) => void;
  }
}

window.showSheetRange = (anchor, text, editable = false) => {
  const drive = {
    opaqueRef: "drive",
    label: "Drive",
    account: "Lea",
    service: "files",
    route: "Personal",
    access: editable ? "read-write" : "read-only",
  } as const;
  const refused = async () => ({ outcome: "refused" }) as const;
  const reader = (
    <IconDefaults>
      <CloudDocumentReader
        key={String(editable)}
        entry={{ kind: "document", title: "Forecast", opaqueRef: "forecast" }}
        root={drive}
        detail={(copyOnly) =>
          copyOnly
            ? "Drive · Lea · Changes are saved as a copy"
            : editable
              ? "Drive · Lea · Read and write"
              : "Drive · Personal · Read only"
        }
        documents={{
          scopeKey: "drive",
          roots: [drive],
          destinations: editable
            ? [{ opaqueRef: "mine", label: "My Drive", account: "Lea", formats: ["sheets"] }]
            : [],
          client: {
            open: async () => ({
              outcome: "opened",
              revision: "30000000-0000-4000-8000-000000000003",
              content: { kind: "formula", anchor, text },
              canSave: false,
              canCopy: editable,
              ...(editable && { copyFormat: "sheets" }),
            }),
            browse: refused,
            save: refused,
            saveCopy: refused,
            reconcile: refused,
          },
        }}
        onBack={() => undefined}
        onChoose={() => undefined}
      />
    </IconDefaults>
  );
  window.maskSheetRange = (enabled) =>
    root.render(<FileDisplayMaskContext value={{ enabled }}>{reader}</FileDisplayMaskContext>);
  window.maskSheetRange(false);
};

// Work and Code docks and a Code tab reading the same two-window worksheet.
// On refresh the second row unfreezes and the selected calculation changes.
window.showWorkbook = (mode, dock = mode === THREAD_ROUTE.folder) => {
  window.workbookDraft = mode + " draft";
  const base = buildManifest({
    kind: "workbook",
    displayName: "Costs.xlsx",
    bounds: { worksheets: 2, rows: 600, columns: 26 },
  });
  const threadId = decodeThreadId("20000000-0000-4000-8000-000000000002");
  const target = {
    ...base.target,
    ...(mode === THREAD_ROUTE.checkout ? { checkoutThreadId: threadId } : {}),
  };
  const checkoutId =
    mode === THREAD_ROUTE.checkout
      ? decodeCodeCheckoutId("30000000-0000-4000-8000-000000000003")
      : undefined;
  const subject = {
    mode,
    threadId,
    projectId: target.projectId,
    ...(checkoutId && { checkoutId }),
  };
  let opened = false;
  let current = { ...base, target };
  const client: PreviewClient = {
    text: async ({ workbookCell, change }) => {
      if (
        change ||
        workbookCell?.worksheet !== 2 ||
        workbookCell.sheetId !== 42 ||
        workbookCell.worksheetName !== "Rates" ||
        workbookCell.row !== 1 ||
        (workbookCell.column !== 1 && workbookCell.column !== 3)
      )
        return { kind: "unsupported" };
      return {
        kind: "ready",
        text: '0.35,-0.125,1234.567,"1,234.57",2469.134\nPlan,,Budget,,',
        revision: "2".repeat(64),
        fileKey: current.sourceVersion.contentSha256,
      };
    },
    open: async () => {
      const sourceVersion = decodePreviewSourceVersion({
        ...base.sourceVersion,
        contentSha256: (opened ? "1" : "0").repeat(64),
      });
      opened = true;
      current = { ...base, target, sourceVersion };
      return { kind: "limited-fidelity", manifest: current };
    },
    readChunks: async (_target, sourceVersion) => {
      const revised = sourceVersion.contentSha256.startsWith("1");
      const frozenPane = { rows: revised ? 1 : 2, columns: mode === THREAD_ROUTE.folder ? 1 : 2 };
      const mergedCells = [
        { startRow: 500, endRow: 502, startColumn: 3, endColumn: 4 },
        ...(!revised
          ? [{ startRow: 1, endRow: 2, startColumn: 1, endColumn: frozenPane.columns }]
          : []),
      ];
      const chunks = [0, 1].map((sequence) => {
        const startRow = sequence * 500 + 1;
        const endRow = sequence === 0 ? 500 : 600;
        const rows = Array.from({ length: endRow - startRow + 1 }, (_, index) => {
          const row = startRow + index;
          return Array.from({ length: 26 }, (_, column) => {
            if (
              mergedCells.some(
                (range) =>
                  row >= range.startRow &&
                  row <= range.endRow &&
                  column + 1 >= range.startColumn &&
                  column + 1 <= range.endColumn &&
                  (row !== range.startRow || column + 1 !== range.startColumn),
              )
            )
              return "";
            return row === 600 && column === 2
              ? revised
                ? 3
                : 2
              : String.fromCharCode(65 + column) + row;
          });
        });
        return {
          ...buildChunk({
            kind: "workbook",
            sequence,
            isFinal: false,
            descriptor: {
              kind: "workbook",
              worksheet: 1,
              startRow,
              endRow,
              startColumn: 1,
              endColumn: 26,
            },
            payload: {
              kind: "workbook",
              worksheetName: mode === THREAD_ROUTE.folder ? "Costs" : "Forecast",
              rows,
              ...(sequence === 0
                ? { frozenPane, mergedCells }
                : {
                    cellDetails: [
                      {
                        row: 600,
                        column: 3,
                        result: "cached" as const,
                        formula: revised ? "1+2" : "1+1",
                      },
                    ],
                  }),
            },
          }),
          sourceVersion,
        };
      });
      chunks.push({
        ...buildChunk({
          kind: "workbook",
          sequence: 2,
          isFinal: true,
          descriptor: {
            kind: "workbook",
            worksheet: 2,
            startRow: 1,
            endRow: 2,
            startColumn: 1,
            endColumn: 5,
          },
          payload: {
            kind: "workbook",
            worksheetName: "Rates",
            sheetId: 42,
            rows: [
              ["35%", "-12.50%", "1,234.57", "1,234.57", "2,469.13"],
              ["Plan", "", "Budget"],
            ],
            numericColumns: [[1, [1, 2, 3, 5]]],
            cellDetails: [
              { row: 1, column: 2, result: "cached", formula: "-1/8" },
              { row: 1, column: 5, result: "cached", formula: "C1*2" },
            ],
          },
        }),
        sourceVersion,
      });
      return { kind: "chunks", chunks };
    },
    refresh: async () => ({ kind: "limited-fidelity", manifest: current }),
    cancel: async () => ({ kind: "cancelled" }),
    handoff: async () => ({ kind: "unauthorized", targetId: target.targetId }),
  };
  root.render(
    <IconDefaults>
      {dock ? (
        <DocumentComposerContext
          value={{
            ...subject,
            checkoutId,
            canEditOffice: true,
            append: (tools, quote) => {
              window.workbookDraft = tools.appendComposerQuote(window.workbookDraft, quote);
              return true;
            },
          }}
        >
          <DocumentModule
            subject={subject}
            previewClient={client}
            localDocuments={[
              {
                target,
                origin: "Reports",
                ...(checkoutId && { checkoutPath: decodeCodeRelativePath(target.displayName) }),
              },
            ]}
            onOpenFile={() => undefined}
            onOpenPreview={() => undefined}
          />
        </DocumentComposerContext>
      ) : (
        <PreviewWorkspaceTab
          tab={{
            ...target,
            kind: "preview",
            mode,
            targetKind: target.kind,
            title: target.displayName,
            id: decodeWorkspaceTabId("20000000-0000-4000-8000-000000000004"),
          }}
          client={client}
        />
      )}
    </IconDefaults>,
  );
};
