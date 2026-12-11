import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { ArtifactLibraryEntry } from "@octant/contracts/artifact-library";
import { decodeWorkspaceTabId } from "@octant/contracts/shell";
import { useMemo, useState } from "react";
import { ArtifactLibrarySurface } from "../artifacts/ArtifactLibrarySurface";
import { CanvasWorkspaceTab } from "../canvas/CanvasWorkspaceTab";
import { HomePinningContext } from "../home/homePinningContext";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import type { RemoteProductPort } from "./remoteProductClients";

export interface RemoteArtifactLibraryDialogProps {
  readonly port: RemoteProductPort;
  readonly canvasClient: CanvasClient;
  readonly onClose: () => void;
}

/**
 * The host's Artifact library, tags, synced artifact controls, and Canvas
 * viewer inside a dialog on a browser the host's own person paired at Full.
 */
export function RemoteArtifactLibraryDialog(props: RemoteArtifactLibraryDialogProps) {
  const { port, canvasClient, onClose } = props;
  const [openEntry, setOpenEntry] = useState<ArtifactLibraryEntry>();
  const openTabId = useMemo(
    () => (openEntry === undefined ? undefined : decodeWorkspaceTabId(crypto.randomUUID())),
    [openEntry],
  );

  return (
    <OctantDialog
      label={openEntry === undefined ? "Artifact library" : openEntry.title}
      onClose={onClose}
      open
    >
      {openEntry !== undefined && openTabId !== undefined ? (
        <div className="flex min-w-0 flex-col gap-2">
          <div>
            <OctantButton
              onClick={() => setOpenEntry(undefined)}
              size="sm"
              type="button"
              variant="ghost"
            >
              Back to artifacts
            </OctantButton>
          </div>
          <HomePinningContext.Provider value={undefined}>
            <CanvasWorkspaceTab
              client={canvasClient}
              key={String(openEntry.canvasId)}
              tab={{
                kind: "canvas",
                id: openTabId,
                mode: openEntry.mode,
                title: openEntry.title,
                canvasId: openEntry.canvasId,
                projectId: openEntry.projectId ?? null,
              }}
            />
          </HomePinningContext.Provider>
        </div>
      ) : (
        <ArtifactLibrarySurface
          fetch={port.fetch}
          onClose={onClose}
          onOpen={setOpenEntry}
          serverUrl={port.baseUrl}
          windowCapability={port.windowCapability}
        />
      )}
    </OctantDialog>
  );
}
