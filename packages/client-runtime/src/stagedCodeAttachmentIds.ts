import { decodeCodeAttachmentId, type CodeAttachmentId } from "@octant/contracts";
import { MobileInboxFailure } from "./mobileInboxClient";

export function stagedCodeAttachmentIds(
  ids: ReadonlyArray<string>,
): ReadonlyArray<CodeAttachmentId> {
  try {
    return ids.map((id) => decodeCodeAttachmentId(id));
  } catch {
    throw new MobileInboxFailure("rejected", "An attachment could not be sent with this turn.");
  }
}
