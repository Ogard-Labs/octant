import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { CanvasId } from "@octant/contracts";
import type { CanvasExportFolderView } from "@octant/contracts/canvas-export-folder";
import type { FolderCandidateId } from "@octant/contracts/folder-browse";
import { useCallback, useEffect, useRef, useState } from "react";

export interface CanvasExportFolderState {
  /** Where this Canvas exports to, as the host resolved it. */
  readonly view: CanvasExportFolderView | undefined;
  readonly busy: boolean;
  readonly message: string | undefined;
  /**
   * The host's folder browser for this Canvas. Absent on a host with no folder
   * surface at all, which is also why no chooser is shown.
   */
  readonly browse: CanvasClient["browseFolders"];
  readonly refresh?: () => Promise<CanvasExportFolderView | undefined>;
  /** Record a picked candidate. Answers whether the host took it. */
  readonly choose: (candidateId: FolderCandidateId) => Promise<boolean>;
}

/**
 * The folder a Canvas exports to.
 *
 * The host owns the folder, its version, and the host identity the browser
 * works against; this reads them and sends back only a candidate the host
 * itself listed. A refusal is shown in the host's words rather than re-derived.
 */
export function useCanvasExportFolder(options: {
  readonly client: CanvasClient | undefined;
  /** Absent before a Canvas is chosen, e.g. before an export dialog opens. */
  readonly canvasId: CanvasId | undefined;
}): CanvasExportFolderState {
  const { client, canvasId } = options;
  const [view, setView] = useState<CanvasExportFolderView | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | undefined>(undefined);

  // The library reuses this hook when the person opens a different artifact.
  const scope = useRef(0);
  const read = client?.exportFolder;
  const load = useCallback(async () => {
    if (read === undefined || canvasId === undefined) return;
    const current = scope.current;
    try {
      const next = await read(canvasId);
      if (current !== scope.current) return;
      setView(next);
      return next;
    } catch {
      // Keep the picker available if a follow-up read failed.
      return undefined;
    }
  }, [read, canvasId]);

  useEffect(() => {
    setView(undefined);
    setBusy(false);
    setMessage(undefined);
    void load();
    return () => {
      scope.current += 1;
    };
  }, [load]);

  const choose = useCallback(
    async (candidateId: FolderCandidateId): Promise<boolean> => {
      const send = client?.chooseExportFolder;
      if (send === undefined || view === undefined || canvasId === undefined) return false;
      const current = scope.current;
      setBusy(true);
      setMessage(undefined);
      try {
        const result = await send({
          schemaVersion: 1,
          kind: "choose-canvas-export-folder",
          canvasId,
          mode: view.mode,
          candidateId,
          scope: view.scope,
          expectedVersion: view.settings.version,
        });
        if (current !== scope.current) return false;
        if (result.kind === "canvas-export-folder-refused") {
          setMessage(result.message);
          // A choice in another window invalidates this expectedVersion.
          // Show that choice and let a new pick use its version.
          if (result.reason === "stale-version") await load();
          return false;
        }
        const confirmed = await load();
        if (current !== scope.current) return false;
        if (
          confirmed?.folder === undefined ||
          confirmed.settings.version !== result.settings.version
        ) {
          // A second window may have picked another folder between write and read.
          if (confirmed === undefined) {
            setView({ ...view, settings: result.settings, folder: undefined });
          }
          setMessage("Octant couldn’t confirm the export folder. Choose the folder again.");
          return false;
        }
        return true;
      } catch {
        if (current === scope.current) setMessage("The export folder could not be saved.");
        return false;
      } finally {
        if (current === scope.current) setBusy(false);
      }
    },
    [client, canvasId, load, view],
  );

  return { view, busy, message, browse: client?.browseFolders, choose, refresh: load };
}
