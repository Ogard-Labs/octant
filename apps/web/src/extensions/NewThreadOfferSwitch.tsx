import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import { decodeConnectorAccessRequest } from "@octant/contracts/extension-rpc";
import { useId } from "react";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantSwitch } from "../ui/base/OctantSwitch";

/** Why a window that may only read shows the switch without letting it change. */
export const NEW_THREAD_OFFER_READ_ONLY =
  "Only the computer's own window or a device you paired can change this.";

/** Records the person's mark on one server; undefined once the host has it, else why not. */
export async function setNewThreadOffer(
  access: NonNullable<ExtensionClient["connectorAccess"]>,
  target: { readonly extensionId: string; readonly componentId: string },
  offered: boolean,
): Promise<string | undefined> {
  try {
    const result = await access(
      decodeConnectorAccessRequest({ kind: "set-new-thread-offer", ...target, offered }),
    );
    return result.kind === "refused" ? result.message : undefined;
  } catch {
    return "The choice could not be saved. Try again.";
  }
}

/**
 * The person's mark to offer a server in every new thread. It grants nothing:
 * Agent access, where the server has it, and approvals still decide every call.
 */
export function NewThreadOfferSwitch(props: {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly disabledReason?: string;
  readonly agentAccessOff: boolean;
  /** What is offered: a connector has Agent access of its own, a server added by hand asks instead. */
  readonly kind?: "connector" | "server";
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  const help = useId();
  return (
    <div className="library-detail__new-thread-offer">
      <span className="library-detail__label">Offer in every new thread</span>
      <OctantSwitch
        checked={props.checked}
        describedBy={help}
        disabled={props.disabled}
        {...(props.disabledReason === undefined ? {} : { disabledReason: props.disabledReason })}
        label="Offer in every new thread"
        onCheckedChange={props.onCheckedChange}
      />
      <div id={help}>
        <p className="oct-meta">
          {props.kind === "server"
            ? "New threads start with this server, without @. Running threads keep their tools. Its tools still ask before they act."
            : "New threads start with this connector, without @. Running threads keep their tools. Agent access still applies."}
        </p>
        {props.agentAccessOff ? (
          <p className="oct-meta">Agent access is Off, so it is not offered.</p>
        ) : null}
        {props.disabledReason === undefined ? null : (
          <p className="oct-meta">{props.disabledReason}</p>
        )}
      </div>
    </div>
  );
}

export const NEW_THREAD_OFFER_OTHERWISE =
  "Otherwise a thread gets it when you name it with @ or use it in the thread's Project. You can change this later.";

/** The same mark as a choice while a server is added; off until the person ticks it. */
export function NewThreadOfferChoice(props: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const help = useId();
  return (
    <div className="mcp-servers__choice">
      <label className="check">
        <OctantCheckbox
          aria-describedby={help}
          checked={props.checked}
          onChange={(event) => props.onChange(event.currentTarget.checked)}
        />
        <span>Offer in every new thread</span>
      </label>
      <p className="mcp-servers__note" id={help}>
        {NEW_THREAD_OFFER_OTHERWISE}
      </p>
    </div>
  );
}
