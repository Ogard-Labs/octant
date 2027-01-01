import { useEffect, useMemo, useRef, useState } from "react";
import { AttachmentStrip, type StripAttachment } from "./AttachmentStrip";
import { attachmentOpenKind } from "./attachmentOpenKind";

/** A file a sent message carried, with the reads its mode's host serves. */
export interface SentAttachment extends Omit<StripAttachment, "url" | "thumbnailUrl"> {
  /**
   * The host's small picture of an image, for the chip. Where a mode serves
   * none, the chip draws the file itself.
   */
  readonly thumbnail?: (() => Promise<Blob>) | undefined;
}

interface Drawn {
  readonly url: string;
  /** The host's small picture, not the file: the viewer still reads the file. */
  readonly small: boolean;
}

/**
 * The files a sent message carried. A picture's chip is drawn from the host
 * (its small picture where the mode serves one), so a transcript read long
 * after the send shows the picture the turn was given, or says plainly that it
 * is unavailable rather than drawing a broken frame; any other file is read
 * only when its chip opens.
 */
export function SentAttachmentStrip(props: {
  readonly attachments: ReadonlyArray<SentAttachment>;
  readonly className?: string;
  readonly threadId?: string;
}) {
  const { attachments } = props;
  const [drawn, setDrawn] = useState<Readonly<Record<string, Drawn>>>({});
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());

  // A transcript hands over a new list on every refresh of its thread, with
  // the same files in it. Reading on the list itself fetched every picture
  // again each time and closed a viewer that stood open on one of them, so the
  // read follows which files there are and takes the newest readers from here.
  const latest = useRef(attachments);
  useEffect(() => {
    latest.current = attachments;
  }, [attachments]);
  const files = attachments
    .map((attachment) =>
      [
        attachment.id,
        attachment.name,
        attachment.mediaType ?? "",
        attachment.unavailable ?? "",
        attachment.thumbnail === undefined ? "" : "thumbnail",
        attachment.read === undefined ? "" : "read",
      ].join("\u0000"),
    )
    .join("\u0001");

  useEffect(() => {
    let cancelled = false;
    const urls: string[] = [];
    for (const attachment of latest.current) {
      if (attachmentOpenKind(attachment.name, attachment.mediaType) !== "picture") continue;
      if (attachment.unavailable !== undefined) continue;
      const { id, read, thumbnail } = attachment;
      const small = thumbnail !== undefined;
      // No route reads it here: the chip keeps its glyph and opens to say so.
      const draw = thumbnail ?? read;
      if (draw === undefined) continue;
      draw()
        .then((blob) => {
          if (cancelled) return;
          const url = URL.createObjectURL(blob);
          urls.push(url);
          setDrawn((previous) => ({ ...previous, [id]: { url, small } }));
        })
        .catch(() => {
          // A missing small picture leaves the glyph; the file may still open.
          if (!cancelled && !small) setFailed((previous) => new Set(previous).add(id));
        });
    }
    return () => {
      cancelled = true;
      for (const url of urls) URL.revokeObjectURL(url);
      setDrawn({});
      setFailed(new Set());
    };
  }, [files]);

  const shown = useMemo(
    (): ReadonlyArray<StripAttachment> =>
      attachments.map(({ thumbnail: _thumbnail, ...attachment }) => {
        const picture = drawn[attachment.id];
        return {
          ...attachment,
          ...(picture === undefined
            ? {}
            : picture.small
              ? { thumbnailUrl: picture.url }
              : { url: picture.url }),
          unavailable: attachment.unavailable ?? (failed.has(attachment.id) ? "failed" : undefined),
        };
      }),
    [attachments, drawn, failed],
  );

  if (attachments.length === 0) return null;
  return (
    <AttachmentStrip
      attachments={shown}
      threadId={props.threadId}
      {...(props.className === undefined ? {} : { className: props.className })}
      label="Attached files"
      placement="message"
    />
  );
}
