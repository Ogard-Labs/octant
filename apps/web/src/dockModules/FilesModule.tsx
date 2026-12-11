import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
import { unavailable } from "./moduleState";
import { ChatCitedFilesViewer } from "../chat/ChatCitedFilesViewer";
import { WorkFilesPanel } from "../work/WorkFilesPanel";
import { CodeFileExplorerPanel } from "../code/CodeFileExplorerPanel";
import { CodeFilesViewer } from "../code/CodeFilesViewer";
import { filesCloseScope } from "../code/filesCloseGuard";
import { decodeChatThreadId, decodeCodeThreadId, decodeWorkThreadId } from "@octant/contracts";
import { Suspense } from "react";
import { serverCodeProjectFor, useServerCodeProjects } from "../projects/serverProjectEntries";

type Props = Pick<
  ThreadUtilityDockContentProps,
  | "chatClient"
  | "codeController"
  | "codeThreadView"
  | "hostBridge"
  | "onOpenFile"
  | "onOpenWorkFile"
  | "projectExtraFolders"
  | "requestedCitedFile"
  | "serverUrl"
  | "subject"
  | "windowCapability"
  | "workFileListingClient"
>;

export default function FilesModule(props: Props) {
  const server = serverCodeProjectFor(
    useServerCodeProjects().workProjects,
    props.subject.projectId,
  );
  if (props.subject.mode === "chat") {
    return (
      <ChatCitedFilesViewer
        chatClient={props.chatClient}
        {...(props.requestedCitedFile === undefined
          ? {}
          : { requestedFile: props.requestedCitedFile })}
        threadId={decodeChatThreadId(props.subject.threadId)}
      />
    );
  }
  if (props.subject.mode === "work") {
    return (
      <WorkFilesPanel
        {...(server === undefined ? {} : { serverLocation: server.location })}
        {...(props.workFileListingClient === undefined
          ? {}
          : { client: props.workFileListingClient })}
        {...(props.onOpenWorkFile === undefined ? {} : { onOpenFile: props.onOpenWorkFile })}
        {...(props.subject.projectId === undefined ? {} : { projectId: props.subject.projectId })}
        {...(props.requestedCitedFile === undefined
          ? {}
          : { requestedFile: props.requestedCitedFile })}
        {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
        threadId={decodeWorkThreadId(props.subject.threadId)}
        {...(props.windowCapability === undefined
          ? {}
          : { windowCapability: props.windowCapability })}
      />
    );
  }
  if (props.subject.mode !== "code") {
    return unavailable("Files", "Files opens from a thread.");
  }
  const explorer = {
    ...(props.subject.checkoutId === undefined ? {} : { checkoutId: props.subject.checkoutId }),
    ...(props.projectExtraFolders === undefined ? {} : { extraFolders: props.projectExtraFolders }),
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    threadId: decodeCodeThreadId(props.subject.threadId),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
  };
  // A file opens in this tool, beside the thread. Without the thread's
  // controller (a surface that has none) the tree can only hand the path on.
  if (props.codeController !== undefined) {
    return (
      <Suspense fallback={<OctantEmpty state="loading" title="Loading files" />}>
        <CodeFilesViewer
          controller={props.codeController}
          explorer={explorer}
          filesCloseScope={filesCloseScope(props.subject.hostId, props.subject.threadId)}
          hostBridge={props.hostBridge}
          onOpenInMainArea={props.onOpenFile}
          {...(props.requestedCitedFile === undefined
            ? {}
            : { requestedFile: props.requestedCitedFile })}
          view={props.codeThreadView ?? props.codeController.activeView}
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
        threadId={decodeCodeThreadId(props.subject.threadId)}
        {...(props.windowCapability === undefined
          ? {}
          : { windowCapability: props.windowCapability })}
      />
    </Suspense>
  );
}
