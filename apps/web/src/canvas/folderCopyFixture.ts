import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import { decodeCanvasVersionId } from "@octant/contracts/canvas";
import {
  type CanvasExportPrepareRequest,
  decodeCanvasExportHistory,
  decodeCanvasExportOfferList,
  decodeCanvasExportPrepareResult,
} from "@octant/contracts/canvas-export";
import {
  decodeCanvasExportFolderResult,
  decodeCanvasExportFolderView,
} from "@octant/contracts/canvas-export-folder";
import { decodeFolderBrowseResult } from "@octant/contracts/folder-browse";
import { canvasInventoryProjectId, quarterlyCanvasId } from "../projects/canvasInventoryFixtures";

export const earlierVersionId = decodeCanvasVersionId("22222222-2222-4222-8222-222222222222");
const folder = "/home/example/Studio sync/Reports";
export const copyPath = `${folder}/Earlier report (2).md`;
const mount = "66666666-6666-4666-8666-666666666666";
const reports = "77777777-7777-4777-8777-777777777777";
const now = "2026-08-01T21:00:00.000Z";
const copy = {
  versionId: earlierVersionId,
  sequence: 1,
  approvalId: "44444444-4444-4444-8444-444444444444",
  targetId: "folder-on-this-mac",
  destinationLabel: "A folder on this computer",
  format: "markdown",
};

const deck = { blockId: "sales", title: "Quarterly review" };
const deckFile = { name: "Quarterly review.pptx", byteLength: 24576 };

function savedEntry(details: typeof copy, path: string) {
  return {
    ...details,
    exportId: "55555555-5555-4555-8555-555555555555",
    recordedAt: now,
    outcome: { kind: "saved", path },
  };
}

/** The same confirmed version-one copy seen from Export as the artifact advances. */
export function savedCopyHistory(canvasId: string, currentSequence: number) {
  return decodeCanvasExportHistory({
    schemaVersion: 1,
    kind: "canvas-export-history",
    canvasId,
    scope: "all",
    currentSequence,
    entries: [savedEntry(copy, copyPath)],
  });
}

/** The same synthetic host replies for the DOM and rendered picker checks. */
export function folderCopyFixture(scenario: "report" | "decks" = "report") {
  const decks = scenario === "decks";
  const destinationPath = decks ? `${folder}/${deckFile.name}` : copyPath;
  const details = decks ? { ...copy, format: "pptx" } : copy;
  let chosen = decks;
  let saved = false;
  const settings = () => ({
    kind: "canvas-export-folder-settings",
    overrides: chosen ? [{ projectId: canvasInventoryProjectId, folder }] : [],
    version: chosen ? 1 : 0,
    updatedAt: now,
  });
  return {
    exportFolder: async () =>
      decodeCanvasExportFolderView({
        kind: "canvas-export-folder-view",
        settings: settings(),
        scope: "project",
        hostId: "local",
        mode: THREAD_ROUTE.folder,
        ...(chosen ? { folder } : {}),
      }),
    browseFolders: async ({ parentCandidateId }) => {
      const nested = parentCandidateId === mount;
      return decodeFolderBrowseResult({
        candidates: [
          {
            candidateId: nested ? reports : mount,
            displayName: nested ? "Reports" : "Studio sync",
            isGitRepository: false,
            isSelectable: true,
          },
        ],
        breadcrumbs: nested
          ? [
              { label: "example", candidateId: "88888888-8888-4888-8888-888888888888" },
              { label: "Studio sync" },
            ]
          : [{ label: "example" }],
        hasMore: false,
        browsedAt: now,
      });
    },
    chooseExportFolder: async ({ candidateId }) => {
      if (candidateId !== reports) throw new Error("Unexpected folder choice.");
      chosen = true;
      return decodeCanvasExportFolderResult({
        kind: "canvas-export-folder-settings",
        settings: settings(),
      });
    },
    exportOffers: async () =>
      decodeCanvasExportOfferList({
        schemaVersion: 1,
        kind: "canvas-export-offers",
        canvasId: quarterlyCanvasId,
        versionId: earlierVersionId,
        sequence: 1,
        targets: [
          {
            targetId: copy.targetId,
            label: copy.destinationLabel,
            formats: decks ? ["markdown", "pdf", "pptx"] : ["markdown"],
            ...(decks
              ? {
                  editableDecks: [
                    {
                      blockId: "charts",
                      title: deck.title,
                      unavailable: "Slide 2 cannot be made editable. Use PDF for a fixed copy.",
                    },
                    deck,
                  ],
                }
              : {}),
            status: chosen ? "ready" : "not-connected",
          },
          {
            targetId: "public-link",
            label: "Public link",
            formats: ["share-document"],
            status: "ready",
          },
        ],
      }),
    prepareExport: async (request?: CanvasExportPrepareRequest) => {
      if (
        decks &&
        (request?.format !== "pptx" ||
          request.editableDeck?.blockId !== deck.blockId ||
          request.versionId !== earlierVersionId)
      ) {
        throw new Error("Expected the second deck from the reviewed version.");
      }
      return decodeCanvasExportPrepareResult({
        kind: "approval",
        card: {
          ...details,
          schemaVersion: 1,
          kind: "canvas-export-approval",
          canvasId: quarterlyCanvasId,
          title: "Earlier report",
          ...(decks
            ? {
                files: [deckFile],
                byteLength: deckFile.byteLength,
                editableDeck: {
                  ...deck,
                  slideCount: 2,
                  preview: "Sales\n[redacted]\n\nGrowth\n45%",
                },
              }
            : { payload: "# Earlier report", byteLength: 16 }),
          payloadDigest: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
          expiresAt: "2026-08-01T21:10:00.000Z",
          destinationPath,
          replacesExisting: false,
        },
      });
    },
    decideExport: async ({ approvalId, decision }) => {
      saved = approvalId === copy.approvalId && decision === "approved";
      throw new Error("Lost reply");
    },
    exportHistory: async () =>
      decodeCanvasExportHistory({
        schemaVersion: 1,
        kind: "canvas-export-history",
        canvasId: quarterlyCanvasId,
        scope: "folder",
        currentSequence: 2,
        entries: saved ? [savedEntry(details, destinationPath)] : [],
      }),
  } satisfies Partial<CanvasClient>;
}
