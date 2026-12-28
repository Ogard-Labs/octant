import { createHash } from "node:crypto";
import {
  decodeFolderExternalInputReceipt,
  type FolderExternalInputReceipt,
} from "@octant/contracts/folder-turns";
import type { FramedExternalContent } from "../context/externalContentFraming";

/** The host's accepted input, not proof of provider completion or external effects. */
export function folderExternalInputReceipt(input: {
  readonly referenceId: string;
  readonly content: FramedExternalContent;
}): FolderExternalInputReceipt {
  return decodeFolderExternalInputReceipt({
    referenceId: input.referenceId,
    digest: createHash("sha256")
      .update(JSON.stringify([input.content.section, input.content.text]))
      .digest("hex"),
  });
}

export function sameWorkExternalInput(
  left: FolderExternalInputReceipt | undefined,
  right: FolderExternalInputReceipt | undefined,
): boolean {
  return left === undefined
    ? right === undefined
    : right !== undefined && left.referenceId === right.referenceId && left.digest === right.digest;
}
