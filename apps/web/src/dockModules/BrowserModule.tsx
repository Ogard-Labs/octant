import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
import { unavailable } from "./moduleState";
import { lazy, Suspense } from "react";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import {
  decodeBrowserThreadId,
  decodeBrowserContextId,
  type WorkspaceTab,
} from "@octant/contracts";
import { workspaceDockTabId } from "./workspaceDockTab";

type Props = Pick<
  ThreadUtilityDockContentProps,
  | "onAgentBrowserRecovery"
  | "browserAutomationClient"
  | "browserContextId"
  | "hostBridge"
  | "onBrowserContextCreated"
  | "serverUrl"
  | "subject"
  | "utilityTabId"
  | "windowCapability"
>;

const BrowserWorkspace = lazy(() =>
  import("../browser/BrowserWorkspace").then((module) => ({ default: module.BrowserWorkspace })),
);

export default function BrowserModule(props: Props) {
  if (props.subject.mode === THREAD_ROUTE.text || props.browserAutomationClient === undefined) {
    return unavailable("browser", "Open a thread with folder access on this computer.");
  }
  const tab: Extract<WorkspaceTab, { readonly kind: "browser" }> = {
    kind: "browser",
    id: workspaceDockTabId(props.utilityTabId, "browser"),
    mode: props.subject.mode,
    title: "Browser",
    threadId: decodeBrowserThreadId(props.subject.threadId),
    ...(props.browserContextId === undefined
      ? {}
      : { contextId: decodeBrowserContextId(props.browserContextId) }),
  };
  return (
    <Suspense fallback={<OctantEmpty state="loading" title="Loading browser" />}>
      <BrowserWorkspace
        canDrawOnPage
        dockTabId={props.utilityTabId ?? "browser"}
        client={props.browserAutomationClient}
        {...(props.onAgentBrowserRecovery === undefined
          ? {}
          : { onAgentBrowserRecovery: props.onAgentBrowserRecovery })}
        {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
        {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
        {...(props.subject.projectId === undefined ? {} : { projectId: props.subject.projectId })}
        {...(props.onBrowserContextCreated === undefined
          ? {}
          : { onContextCreated: props.onBrowserContextCreated })}
        startFresh={props.utilityTabId !== undefined && props.utilityTabId !== "browser"}
        tab={tab}
        {...(props.windowCapability === undefined
          ? {}
          : { windowCapability: props.windowCapability })}
      />
    </Suspense>
  );
}
