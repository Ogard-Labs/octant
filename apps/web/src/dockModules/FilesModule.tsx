import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { pathParent, pathBasename } from "../lib/fileName";
import type { CodeRelativePath, PreviewTarget } from "@octant/contracts";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
import { unavailable } from "./moduleState";
import { FolderlessCitedFilesViewer } from "../folderless/FolderlessCitedFilesViewer";
import { StorageFileTools, StorageThreadContext } from "../storage/StorageThread";
import "../storage/storage.css";
import { WorkFilesPanel } from "../folder/WorkFilesPanel";
import { CodeFileExplorerPanel } from "../checkout/CodeFileExplorerPanel";
import { CodeFilesViewer } from "../checkout/CodeFilesViewer";
import { filesCloseScope } from "../checkout/filesCloseGuard";
import { decodeThreadId } from "@octant/contracts";
import { useContext, Suspense } from "react";
import { serverCodeProjectFor, useServerCodeProjects } from "../projects/serverProjectEntries";

type Props = Pick<
  ThreadUtilityDockContentProps,
  | "folderlessThreadClient"
  | "checkoutThreadController"
  | "checkoutThreadView"
  | "hostBridge"
  | "onOpenFile"
  | "onOpenWorkFile"
  | "onOpenDocument"
  | "onReviewFile"
  | "previewClient"
  | "projectExtraFolders"
  | "requestedCitedFile"
  | "serverUrl"
  | "subject"
  | "windowCapability"
  | "workFileListingClient"
>;

export default function FilesModule(props: Props) {
  const storage = useContext(StorageThreadContext);
  if (
    !storage ||
    storage.threadId !== props.subject.threadId ||
    (props.subject.hostId && props.subject.hostId !== "local")
  )
    return <ThreadFiles {...props} />;
  return (
    <div className="storage-files-panel">
      <StorageFileTools threadId={storage.threadId} />
      <ThreadFiles {...props} />
    </div>
  );
}

function ThreadFiles(props: Props) {
  const server = serverCodeProjectFor(
    useServerCodeProjects().folderProjects,
    props.subject.projectId,
  );
  if (props.subject.mode === THREAD_ROUTE.text) {
    return (
      <FolderlessCitedFilesViewer
        folderlessThreadClient={props.folderlessThreadClient}
        {...(props.requestedCitedFile === undefined
          ? {}
          : { requestedFile: props.requestedCitedFile })}
        threadId={decodeThreadId(props.subject.threadId)}
      />
    );
  }
  if (props.subject.mode === THREAD_ROUTE.folder) {
    return (
      <WorkFilesPanel
        {...(server === undefined ? {} : { serverLocation: server.location })}
        {...(props.workFileListingClient === undefined
          ? {}
          : { client: props.workFileListingClient })}
        {...(props.onOpenDocument === undefined
          ? {}
          : {
              onOpenDocument: (target: PreviewTarget, origin: string) =>
                props.onOpenDocument?.({ target, origin }),
            })}
        {...(props.onOpenWorkFile === undefined ? {} : { onOpenFile: props.onOpenWorkFile })}
        {...(props.subject.projectId === undefined ? {} : { projectId: props.subject.projectId })}
        {...(props.requestedCitedFile === undefined
          ? {}
          : { requestedFile: props.requestedCitedFile })}
        {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
        threadId={decodeThreadId(props.subject.threadId)}
        {...(props.windowCapability === undefined
          ? {}
          : { windowCapability: props.windowCapability })}
      />
    );
  }
  if (props.subject.mode !== THREAD_ROUTE.checkout) {
    return unavailable("files", "Open a thread with folder access.");
  }
  const explorer = {
    ...(props.subject.checkoutId === undefined ? {} : { checkoutId: props.subject.checkoutId }),
    ...(props.projectExtraFolders === undefined ? {} : { extraFolders: props.projectExtraFolders }),
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    threadId: decodeThreadId(props.subject.threadId),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
  };
  // A file opens in this tool, beside the thread. Without the thread's
  // controller (a surface that has none) the tree can only hand the path on.
  if (props.checkoutThreadController !== undefined) {
    const { checkoutId, projectId } = props.subject;
    const resolve = props.previewClient?.codeFile;
    const openDocument = props.onOpenDocument;
    const onOpenDocument =
      checkoutId === undefined || projectId === undefined || !resolve || !openDocument
        ? undefined
        : async (relativePath: CodeRelativePath, signal: AbortSignal) => {
            const target = await resolve(
              { threadId: explorer.threadId, checkoutId, projectId, relativePath },
              signal,
            );
            if (signal.aborted) return;
            if (
              target.kind !== "file" ||
              target.projectId !== projectId ||
              target.checkoutThreadId !== explorer.threadId ||
              target.displayName !== pathBasename(relativePath)
            ) {
              throw new Error("The preview did not match the selected file.");
            }
            openDocument({
              target,
              origin: pathBasename(pathParent(relativePath)) || "Checkout",
              checkoutPath: relativePath,
            });
          };
    return (
      <Suspense fallback={<OctantEmpty state="loading" title="Loading files" />}>
        <CodeFilesViewer
          controller={props.checkoutThreadController}
          {...(onOpenDocument === undefined ? {} : { onOpenDocument })}
          explorer={explorer}
          filesCloseScope={filesCloseScope(props.subject.hostId, props.subject.threadId)}
          hostBridge={props.hostBridge}
          onOpenInMainArea={props.onOpenFile}
          {...(props.onReviewFile === undefined ? {} : { onReviewFile: props.onReviewFile })}
          {...(props.requestedCitedFile === undefined
            ? {}
            : { requestedFile: props.requestedCitedFile })}
          view={props.checkoutThreadView ?? props.checkoutThreadController.activeView}
        />
      </Suspense>
    );
  }
  return (
    <Suspense fallback={<OctantEmpty state="loading" title="Loading files" />}>
      <CodeFileExplorerPanel
        {...(props.subject.checkoutId === undefined
          ? {}
          : { checkoutId: props.subject.checkoutId })}
        {...(props.projectExtraFolders === undefined
          ? {}
          : { extraFolders: props.projectExtraFolders })}
        onOpenFile={(entry) => props.onOpenFile(entry.path)}
        {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
        threadId={decodeThreadId(props.subject.threadId)}
        {...(props.windowCapability === undefined
          ? {}
          : { windowCapability: props.windowCapability })}
      />
    </Suspense>
  );
}
