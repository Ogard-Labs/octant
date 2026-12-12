import type { CodeAttachmentReference, CodeThreadId } from "@octant/contracts";
import type { CodeClient } from "@octant/client-runtime";
import { useMemo } from "react";
import { SentAttachmentStrip } from "../composer/SentAttachmentStrip";

export type CodeAttachmentReader = Pick<CodeClient, "attachment">;

/**
 * The files a Code message carried, read from the host by the reference the
 * journal recorded.
 */
export function CodeAttachmentGallery(props: {
  readonly attachments: ReadonlyArray<CodeAttachmentReference>;
  readonly client?: CodeAttachmentReader;
  readonly threadId: CodeThreadId;
}) {
  const { attachments, client, threadId } = props;
  const entries = useMemo(
    () =>
      attachments.map((attachment) => ({
        id: String(attachment.attachmentId),
        name: attachment.displayName,
        mediaType: attachment.mediaType,
        bytes: attachment.byteLength,
        // A Code window without the attachment route has no read: the chip
        // opens to say this window can't read the file.
        read:
          client === undefined
            ? undefined
            : async () => {
                const { bytes, mediaType } = await client.attachment(threadId, attachment);
                return new Blob([bytes as BlobPart], { type: mediaType });
              },
      })),
    [attachments, client, threadId],
  );
  return <SentAttachmentStrip attachments={entries} />;
}
