import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createContext, useContext, useMemo } from "react";
import { createWorkFileListingClient } from "@octant/client-runtime/work-file-listing-client";
import type { ProjectId } from "@octant/contracts/projects";
import type { CitedFile } from "../markdown/citedFile";
import { NO_FILE_VIEW_NOTICE } from "./terminalLinkActions";
import { TerminalOpenerInputsContext } from "./terminalOpenerInputs";

/**
 * Opens a path a Project terminal printed in Work's own file preview, where
 * the window cannot launch an editor. Resolves to one line saying why when
 * nothing opened.
 */
export type ProjectFileView = (
  projectId: ProjectId,
  file: CitedFile,
  terminalId?: string,
) => Promise<string | undefined>;

/** Stands in for the window's own file view where a test or a scene names one. */
export const ProjectFileViewContext = createContext<ProjectFileView | undefined>(undefined);

/**
 * Asks the host to resolve the path inside the Project's folder and opens the
 * preview it answers with. The host refuses a path outside the folder, and a
 * Project it has no preview for; the window never names a root.
 */
export function useProjectFileView(): ProjectFileView | undefined {
  const named = useContext(ProjectFileViewContext);
  const inputs = useContext(TerminalOpenerInputsContext);
  const serverUrl = named === undefined ? inputs?.serverUrl : undefined;
  const windowCapability = inputs?.windowCapability;
  const openPreview = inputs?.openPreview;
  const derived = useMemo<ProjectFileView | undefined>(() => {
    if (serverUrl === undefined || windowCapability === undefined || openPreview === undefined)
      return undefined;
    let resolvePrinted: ReturnType<typeof createWorkFileListingClient>["resolvePrinted"];
    try {
      resolvePrinted = createWorkFileListingClient({
        baseUrl: serverUrl,
        fetch: globalThis.fetch,
        windowCapability,
      }).resolvePrinted;
    } catch {
      return undefined;
    }
    if (resolvePrinted === undefined) return undefined;
    const resolve = resolvePrinted;
    return async (projectId, file, terminalId) => {
      let answer;
      try {
        answer = await resolve(projectId, file.path, terminalId);
      } catch {
        // A Project the host lists no files for (a checkout Project) has no view.
        return NO_FILE_VIEW_NOTICE;
      }
      if (answer.status === "resolved") {
        const displayName = answer.path.slice(answer.path.lastIndexOf("/") + 1);
        void openPreview({
          mode: THREAD_ROUTE.folder,
          title: displayName,
          targetId: answer.preview.targetId,
          projectId,
          hostId: answer.previewHostId,
          targetKind: "file",
          opaqueRef: answer.preview.opaqueRef,
          displayName,
        });
        return undefined;
      }
      if (answer.status === "failed") return answer.failure.message;
      // Work's preview shows only the Project's folder; the desktop app's
      // editor opens a path anywhere outside Strict.
      if (answer.reason === "outside-folder")
        return `${file.path} is outside the Project folder available for preview.`;
      if (answer.reason === "missing") return `Octant could not find ${file.path} in this Project.`;
      return NO_FILE_VIEW_NOTICE;
    };
  }, [openPreview, serverUrl, windowCapability]);
  return named ?? derived;
}
