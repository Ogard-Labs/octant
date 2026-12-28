import type { NavigatorAssistantModelRef, SettingsDeepLink } from "@octant/contracts";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import type { FolderlessWorkspacePageThread } from "../folderless/FolderlessWorkspace";
import type { NavigatorConversationActivity, NavigatorConversationClients } from "./NavigatorPanel";
import type { NavigatorAssistantController } from "./useNavigatorAssistant";

// Opened from the rail, a menu or a shortcut, so its conversation stays out of the first bundle.
const NavigatorPanel = lazy(() =>
  import("./NavigatorPanel").then((module) => ({ default: module.NavigatorPanel })),
);

export interface NavigatorSidePanelProps {
  readonly controller: NavigatorAssistantController;
  readonly conversation?: NavigatorConversationClients;
  readonly onChooseModel?: (model: NavigatorAssistantModelRef) => void;
  readonly onClose: () => void;
  readonly onOpenSettings: (target: SettingsDeepLink) => void;
  /** `undefined` when the conversation stops being followed, which says nothing about a reply. */
  readonly onActivity?: (activity: NavigatorConversationActivity | undefined) => void;
  readonly open: boolean;
  /**
   * `workspace` mounts Navigator as a full-width primary thread inside the main
   * workspace stage; `side-panel` preserves the legacy right-edge sheet layout.
   */
  readonly presentation?: "workspace" | "side-panel";
  /** The thread the window is showing, offered to Navigator's next message. */
  readonly pageThread?: FolderlessWorkspacePageThread;
  /** What the window shows above the conversation, such as the work waiting on the person. */
  readonly children?: ReactNode;
}

/**
 * Navigator's persistent workspace surface. Once opened it stays mounted while
 * closed, only hidden, so its conversation keeps following a reply still on its
 * way (the rail icon says so) and opens again where it was, the draft in its
 * composer included.
 */
export function NavigatorSidePanel(props: NavigatorSidePanelProps) {
  const presentation = props.presentation ?? "workspace";
  const [opened, setOpened] = useState(props.open);
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (props.open) setOpened(true);
  }, [props.open]);
  // Opening Navigator is asking to type to it. The composer is already
  // there when it opens again; the first time it is still loading, and
  // the conversation puts the caret in it once it is (`takeFocus`).
  useEffect(() => {
    if (!props.open || !opened) return;
    frame.current?.querySelector<HTMLElement>('[role="textbox"]')?.focus();
  }, [opened, props.open]);
  if (!opened) return null;
  return (
    <div
      className={
        presentation === "workspace" ? "navigator-workspace-layer" : "navigator-side-panel"
      }
      hidden={!props.open}
      ref={frame}
    >
      <Suspense fallback={null}>
        <NavigatorPanel
          controller={props.controller}
          {...(props.conversation === undefined ? {} : { conversation: props.conversation })}
          {...(props.onActivity === undefined ? {} : { onActivity: props.onActivity })}
          {...(props.onChooseModel === undefined ? {} : { onChooseModel: props.onChooseModel })}
          onClose={props.onClose}
          onOpenSettings={props.onOpenSettings}
          {...(props.pageThread === undefined ? {} : { pageThread: props.pageThread })}
          takeFocus
          variant={presentation === "workspace" ? "workspace" : "default"}
        >
          {/* What is waiting is read while it is on screen, not behind a
              closed surface. */}
          {props.open ? props.children : null}
        </NavigatorPanel>
      </Suspense>
    </div>
  );
}
