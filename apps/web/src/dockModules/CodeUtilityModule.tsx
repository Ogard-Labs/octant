import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { Suspense } from "react";
import { autoReviewFor } from "../checkout/autoReview";
import { decodeThreadId, decodeWorkspaceTab, type WorkspaceTab } from "@octant/contracts";
import CodeWorkspaceTab from "../checkout/CodeWorkspaceTab";
import { unavailable, loading } from "./moduleState";
import { addedTerminalId, dockTabIds, workspaceDockTabId } from "./workspaceDockTab";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
export type CodeUtilityProps = Pick<
  ThreadUtilityDockContentProps,
  | "appleProjectPath"
  | "appleToolchainClient"
  | "checkoutThreadController"
  | "checkoutProviderGroups"
  | "hostBridge"
  | "onOpenSettings"
  | "projectClient"
  | "projectExtraFolders"
  | "projects"
  | "providerController"
  | "serverUrl"
  | "subject"
  | "utilityTabId"
  | "windowCapability"
>;
export function CodeUtilityModule(
  props: CodeUtilityProps & { readonly surface: "terminal" | "tests" | "ios-simulator" },
) {
  const label = surfaceLabel(props.surface);
  if (props.subject.mode !== THREAD_ROUTE.checkout)
    return unavailable(props.surface, "Open a thread with a checkout.");
  const controller = props.checkoutThreadController;
  const threadId = decodeThreadId(props.subject.threadId);
  if (
    controller?.activeView === undefined ||
    String(controller.activeView.thread.id) !== String(threadId)
  ) {
    return loading(label);
  }
  if (
    props.surface === "ios-simulator" &&
    (props.appleToolchainClient === undefined || props.appleProjectPath === undefined)
  ) {
    return unavailable(
      "ios-simulator",
      "It needs an Xcode project in this thread's checkout and Xcode on this computer.",
    );
  }
  const tab = codeUtilityTab(props.surface, threadId, props.appleProjectPath, props.utilityTabId);
  const view = controller.activeView;
  // The dock shows whichever thread it was opened for, not the window's active
  // Project, so the checkout's unreadable reason resolves against that thread's
  // own Project.
  const project = props.projects?.find(
    (candidate) =>
      candidate.type === THREAD_ROUTE.checkout &&
      String(candidate.id) === String(view.thread.projectId),
  );
  const providerInstanceId = view.thread.providerInstanceId;
  const autoReview =
    props.providerController === undefined
      ? undefined
      : autoReviewFor({
          providerInstanceId,
          instances: props.providerController.instances,
          observedByInstance: props.providerController.observedByInstance,
          chosen: controller.bootstrap?.settings.autoReviewer,
          shieldModel: controller.bootstrap?.settings.shieldModel,
        });
  const harnessAutoReviewSupported = autoReview?.status === "reviewer" ? true : undefined;
  return (
    <Suspense
      fallback={<OctantEmpty state="loading" title={`Loading ${surfaceLabel(props.surface)}`} />}
    >
      <CodeWorkspaceTab
        {...(props.appleToolchainClient === undefined
          ? {}
          : { appleToolchainClient: props.appleToolchainClient })}
        controller={controller}
        {...(props.checkoutProviderGroups === undefined
          ? {}
          : { providerGroups: props.checkoutProviderGroups })}
        {...(harnessAutoReviewSupported === undefined ? {} : { harnessAutoReviewSupported })}
        {...(autoReview === undefined ? {} : { autoReview })}
        {...(props.projectExtraFolders === undefined
          ? {}
          : { projectExtraFolders: props.projectExtraFolders })}
        {...(project === undefined ? {} : { project })}
        {...(props.projectClient === undefined ? {} : { projectClient: props.projectClient })}
        {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
        {...(props.onOpenSettings === undefined
          ? {}
          : {
              onOpenResourceSettings: () =>
                props.onOpenSettings?.({ section: "host", setting: "resource-limits" }),
            })}
        {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
        tab={tab}
        {...(props.windowCapability === undefined
          ? {}
          : { windowCapability: props.windowCapability })}
      />
    </Suspense>
  );
}
function codeUtilityTab(
  surface: "terminal" | "tests" | "ios-simulator",
  threadId: ReturnType<typeof decodeThreadId>,
  appleProjectPath?: string,
  utilityTabId?: string,
): Extract<WorkspaceTab, { readonly mode: typeof THREAD_ROUTE.checkout }> {
  const title = surfaceLabel(surface);
  if (surface === "terminal") {
    const terminalId = addedTerminalId(utilityTabId);
    return {
      kind: "code-terminal",
      id: workspaceDockTabId(utilityTabId, "terminal"),
      mode: THREAD_ROUTE.checkout,
      threadId,
      title,
      ...(terminalId === undefined ? {} : { terminalId }),
    };
  }
  if (surface === "ios-simulator") {
    if (appleProjectPath === undefined) throw new Error("Expected an Apple project path.");
    const tab = decodeWorkspaceTab({
      kind: "apple-workbench",
      id: dockTabIds["ios-simulator"],
      mode: THREAD_ROUTE.checkout,
      threadId,
      title,
      projectPath: appleProjectPath,
      pane: "device",
    });
    if (tab.kind !== "apple-workbench") throw new Error("Expected an Apple workbench tab.");
    return tab;
  }
  return { kind: "code-test", id: dockTabIds.tests, mode: THREAD_ROUTE.checkout, threadId, title };
}

function surfaceLabel(surface: "terminal" | "tests" | "ios-simulator"): string {
  if (surface === "terminal") return "Terminal";
  if (surface === "ios-simulator") return "iOS Simulator";
  return "Tests";
}
