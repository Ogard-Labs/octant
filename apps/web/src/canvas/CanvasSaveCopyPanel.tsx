import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { CanvasExportOfferList } from "@octant/contracts/canvas-export";
import { useEffect, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogFooter } from "../ui/base/OctantDialogParts";
import { CanvasExportPanel, type CanvasExportPanelProps } from "./CanvasExportPanel";

interface CanvasSaveCopyPanelProps
  extends
    Pick<
      CanvasExportPanelProps,
      | "folder"
      | "headVersionId"
      | "loadHistory"
      | "onClose"
      | "onPrepare"
      | "onDecide"
      | "onDismissNotice"
    >,
    Pick<CanvasExportOfferList, "canvasId" | "versionId" | "sequence"> {
  readonly loadOffers: NonNullable<CanvasClient["exportOffers"]>;
}

/** Keep the saved version the person opened, even if a new head arrives while choosing a folder. */
export function CanvasSaveCopyPanel({
  canvasId,
  versionId,
  sequence,
  loadOffers,
  ...panel
}: CanvasSaveCopyPanelProps) {
  const [selection] = useState({ versionId, sequence });
  // Keep the picker mounted across a folder change. An older offer list can
  // show the person's selections but must not prepare a copy.
  const [offers, setOffers] = useState<
    { readonly list: CanvasExportOfferList; readonly revision: number } | "unavailable"
  >();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    void loadOffers(canvasId, selection.versionId).then(
      (result) => {
        if (!active) return;
        setOffers(
          result.canvasId === canvasId &&
            result.versionId === selection.versionId &&
            result.sequence === selection.sequence
            ? { list: result, revision }
            : "unavailable",
        );
      },
      () => {
        if (active) setOffers("unavailable");
      },
    );
    return () => {
      active = false;
    };
  }, [canvasId, loadOffers, selection, revision]);

  if (offers === undefined || offers === "unavailable") {
    return (
      <div className="canvas-export">
        <h2 className="canvas-export__title" id="canvas-export-title">
          Save a copy
        </h2>
        <p className="canvas-export__description" id="canvas-export-description" role="status">
          {offers === undefined
            ? "Checking the folder…"
            : "This version is unavailable. Reopen the artifact and try again."}
        </p>
        {panel.onClose === undefined ? null : (
          <OctantDialogFooter>
            <OctantButton type="button" variant="outline" onClick={panel.onClose}>
              Cancel
            </OctantButton>
          </OctantDialogFooter>
        )}
      </div>
    );
  }
  return (
    <CanvasExportPanel
      {...panel}
      folderOnly
      offers={offers.list}
      refreshing={offers.revision !== revision}
      onExportFolderChosen={() => setRevision((current) => current + 1)}
    />
  );
}
