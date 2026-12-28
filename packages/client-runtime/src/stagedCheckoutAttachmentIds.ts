import { decodeCheckoutAttachmentId, type CheckoutAttachmentId } from "@octant/contracts";
import { MobileInboxFailure } from "./mobileInboxClient";

export function stagedCheckoutAttachmentIds(
  ids: ReadonlyArray<string>,
): ReadonlyArray<CheckoutAttachmentId> {
  try {
    return ids.map((id) => decodeCheckoutAttachmentId(id));
  } catch {
    throw new MobileInboxFailure("rejected", "An attachment could not be sent with this turn.");
  }
}
