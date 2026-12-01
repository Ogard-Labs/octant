import type { NavigatorAssistantModelRef, SettingsDeepLink } from "@octant/contracts";
import { lazy, Suspense, type ReactNode, type RefObject } from "react";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import type { ChatWorkspacePageThread } from "../chat/ChatWorkspace";
import type { NavigatorConversationClients } from "./NavigatorPanel";
import type { NavigatorAssistantController } from "./useNavigatorAssistant";

// Opened from a menu or a shortcut, so its conversation stays out of the first bundle.
const NavigatorPanel = lazy(() =>
  import("./NavigatorPanel").then((module) => ({ default: module.NavigatorPanel })),
);

export interface NavigatorPopoverProps {
  readonly controller: NavigatorAssistantController;
  readonly conversation?: NavigatorConversationClients;
  readonly onChooseModel?: (model: NavigatorAssistantModelRef) => void;
  readonly onClose: () => void;
  readonly onOpenSettings: (target: SettingsDeepLink) => void;
  readonly open: boolean;
  readonly restoreFocus?: RefObject<HTMLElement | null>;
  /** The thread the window is showing, offered to Navigator's next message. */
  readonly pageThread?: ChatWorkspacePageThread;
  /** What the window shows above the conversation, such as the work waiting on the person. */
  readonly children?: ReactNode;
}

/**
 * Host-owned Navigator as an app-wide popover. Opening it never changes the
 * active Project or thread; the conversation is the host's, not a pane's.
 */
export function NavigatorPopover(props: NavigatorPopoverProps) {
  return (
    <OctantDialogPresence>
      {props.open ? (
        // Outside the dialog, so it opens once with its panel and focuses into it.
        <Suspense fallback={null}>
          <OctantDialog
            className="navigator-popover"
            label="Navigator"
            onClose={props.onClose}
            open
            popupId="navigator-popover"
            {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
          >
            <NavigatorPanel
              controller={props.controller}
              {...(props.conversation === undefined ? {} : { conversation: props.conversation })}
              {...(props.onChooseModel === undefined ? {} : { onChooseModel: props.onChooseModel })}
              onClose={props.onClose}
              onOpenSettings={props.onOpenSettings}
              {...(props.pageThread === undefined ? {} : { pageThread: props.pageThread })}
            >
              {props.children}
            </NavigatorPanel>
          </OctantDialog>
        </Suspense>
      ) : null}
    </OctantDialogPresence>
  );
}
