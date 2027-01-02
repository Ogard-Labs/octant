import type { CheckoutThreadController } from "./useCheckoutThreadController";

export type OutsideFollowUpResult =
  | {
      readonly status: "sent";
      /** The operation of the turn the message began. */
      readonly operationId?: string | undefined;
    }
  | { readonly status: "refused"; readonly message?: string };

/**
 * Sends a message composed outside the composer as one ordinary follow-up. It
 * counts as sent the moment the host accepts it and starts its turn: the
 * message is journaled then, so a turn that later waits, stops or fails must
 * not offer it again, where sending it would repeat the instructions.
 */
export function sendFollowUpFromOutside(
  controller: Pick<CheckoutThreadController, "sendFollowUp">,
  message: string,
): Promise<OutsideFollowUpResult> {
  // Only the first answer settles it. The send's own comes as its turn ends.
  return new Promise((resolve) => {
    controller
      .sendFollowUp(
        message,
        [],
        [],
        [],
        undefined,
        undefined,
        undefined,
        undefined,
        [],
        undefined,
        [],
        false,
        undefined,
        {
          onAccepted: (operationId) => resolve({ status: "sent", operationId }),
          onRefused: (reason) => resolve({ status: "refused", message: reason }),
        },
      )
      .then((sent) => resolve(sent ? { status: "sent" } : { status: "refused" }))
      .catch(() => resolve({ status: "refused" }));
  });
}
