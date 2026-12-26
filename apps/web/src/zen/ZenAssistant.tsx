import type { ZenAssistantSnapshot } from "@octant/contracts/zen";
import type { NavigatorAssistantModelRef, SettingsDeepLink } from "@octant/contracts";
import type { ReactNode } from "react";
import { NavigatorPanel, type NavigatorConversationClients } from "../navigator/NavigatorPanel";
import type { NavigatorAssistantController } from "../navigator/useNavigatorAssistant";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCard } from "../ui/base/OctantCard";

export interface ZenAssistantProps {
  /** The shared Navigator reader — the same one the profile popover uses. */
  readonly controller: NavigatorAssistantController;
  /** What the window lends Navigator to show its conversation as a thread. */
  readonly conversation?: NavigatorConversationClients;
  /** Zen's own fact about the conversation: whether its model can use Zen's tool. */
  readonly snapshot: ZenAssistantSnapshot | null;
  /** Saves the model Navigator runs on inline, matching the other Navigator fronts. */
  readonly onChooseModel?: (model: NavigatorAssistantModelRef) => void;
  readonly onClose: () => void;
  readonly onOpenSettings: (target: SettingsDeepLink) => void;
  readonly onOpenThreads: () => void;
  /** A turn stopped running; its tool calls may have changed this space. */
  readonly onTurnSettled?: () => void;
  /** What the window shows above the conversation, such as the work waiting on the person. */
  readonly lead?: ReactNode;
}

/**
 * Zen's front onto Navigator.
 *
 * The conversation, its readiness, and the model it runs on are not Zen's to
 * own: this is a wrapper over the same Navigator panel the profile popover shows,
 * driven by the same controller, so both surfaces are one conversation on the
 * one configured model. What stays here is what is genuinely Zen's: the notice
 * of whether that model can use Zen's tool.
 */
export function ZenAssistant(props: ZenAssistantProps) {
  const provider = props.snapshot?.provider;
  const toolsAvailable = provider?.toolCapability === "supported";
  // Capability only applies once Navigator is configured/ready and Zen has
  // bound its snapshot; rendering the unavailable notice while loading or
  // unconfigured misstates why Navigator cannot act yet.
  const showCapability = props.controller.state.kind === "ready" && props.snapshot !== null;

  return (
    /* ui-boundary-exception: non-modal-panel */
    <OctantCard className="zen-panel zen-assistant gap-0 p-0" role="dialog" variant="glass">
      <NavigatorPanel
        controller={props.controller}
        {...(props.conversation === undefined ? {} : { conversation: props.conversation })}
        {...(props.onChooseModel === undefined ? {} : { onChooseModel: props.onChooseModel })}
        onClose={props.onClose}
        onOpenSettings={props.onOpenSettings}
        {...(props.onTurnSettled === undefined ? {} : { onTurnSettled: props.onTurnSettled })}
        // Until Zen has bound the conversation to this space, a turn would be
        // answered without Zen's own actions.
        opening={props.snapshot === null}
      >
        {props.lead}
        {!showCapability ? null : toolsAvailable ? (
          <p className="zen-assistant__capability">Navigator can add and arrange windows here.</p>
        ) : (
          <div
            className="zen-assistant__capability"
            role="status"
            title={provider?.toolCapabilityReason}
          >
            <strong>Navigator can't change this desk</strong>
            <p>
              The model it runs on can't use the desk's tools. Threads and Add in the bar still
              work.
            </p>
            <OctantButton onClick={props.onOpenThreads} type="button" variant="secondary">
              Open Threads
            </OctantButton>
          </div>
        )}
      </NavigatorPanel>
    </OctantCard>
  );
}
