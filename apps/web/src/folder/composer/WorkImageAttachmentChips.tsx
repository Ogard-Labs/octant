import { AttachmentStrip } from "../../composer/AttachmentStrip";
import { attachmentMediaType } from "../../composer/attachmentMediaType";
import type { FolderComposerImages } from "./useFolderComposerImages";

/**
 * Staged attachments for a folder composer, and for a new checkout thread's, which
 * stages through the same hook. One definition keeps the chips, removal, and
 * the refusal notice identical wherever Work accepts files.
 */
export function WorkImageAttachmentChips(props: {
  readonly images: FolderComposerImages;
  /**
   * A thread composer says the refusal in its pill above the box and passes
   * false; the overview's quick start has no pill and keeps it here.
   */
  readonly withMessage?: boolean;
}) {
  const images = props.images;
  const message = props.withMessage === false ? undefined : images.message;
  if (images.staged.length === 0 && message === undefined) return null;
  return (
    <AttachmentStrip
      attachments={images.staged.map((attachment) => ({
        id: attachment.id,
        stagedFile: attachment.file,
        name: attachment.displayName,
        mediaType: attachmentMediaType(attachment.file),
        ...(attachment.previewUrl === "" ? {} : { url: attachment.previewUrl }),
        bytes: attachment.file.size,
        read: async () => attachment.file,
      }))}
      className="folder-composer-adapter__attachments"
      label="Attached files"
      onRemove={images.remove}
      placement="composer"
      trailing={
        message === undefined ? undefined : (
          <span className="folder-composer-adapter__hint" role="status">
            {message}
          </span>
        )
      }
    />
  );
}
