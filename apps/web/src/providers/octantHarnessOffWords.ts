import {
  OCTANT_HARNESS_OFF_MESSAGE,
  OCTANT_HARNESS_OFF_POOL_MESSAGE,
} from "@octant/domain/octant-harness-policy";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";

/**
 * Why a thread takes no message while Octant Harness is off, in the words the
 * host refuses it with. `computer` names a paired computer that runs the
 * thread: the switch that counts is its own.
 */
export function octantHarnessOffMessage(computer?: string): string {
  return computer === undefined
    ? OCTANT_HARNESS_OFF_MESSAGE
    : offThere(computer, "choose another model");
}

/** The same where a conversation uses multiple models and waits for one of those. */
export function octantHarnessOffPoolMessage(computer?: string): string {
  return computer === undefined
    ? OCTANT_HARNESS_OFF_POOL_MESSAGE
    : offThere(computer, "turn off Use multiple models");
}

function offThere(computer: string, otherWayOn: string): string {
  return `Octant Harness is off on ${computer}. Turn it on there in Settings › Octant Harness, or ${otherWayOn}.`;
}

/**
 * What a person is told where another model answers meanwhile. It names that
 * model and its account, because the message goes there and not to the model
 * the thread still shows.
 */
export function octantHarnessStandInMessage(
  standIn: { readonly model: string; readonly account: string },
  computer?: string,
): string {
  const where = computer === undefined ? "" : ` on ${computer}`;
  return `Octant Harness is off${where}. ${standIn.model} from ${standIn.account} answers here.`;
}

/** The reason over the message box, where it says why Send is held. */
export function octantHarnessOffNotices(
  reason: string | undefined,
): ReadonlyArray<ComposerNoticeItem> {
  return reason === undefined
    ? []
    : [
        {
          key: "octant-harness-off",
          holdsSend: true,
          tone: "warning",
          role: "status",
          text: reason,
        },
      ];
}
