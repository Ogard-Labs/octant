import { useContext, useEffect, useRef } from "react";
import { OctantDialog } from "../ui/base/OctantDialog";
import { DialogPresenceContext } from "../ui/base/OctantDialogPresence";
import "./image-preview.css";

export interface PreviewImage {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  /** Absent when the source does not know the size, as for a staged file read lazily. */
  readonly bytes?: number | undefined;
  /** A video plays in the same frame; absent is a picture. */
  readonly video?: boolean | undefined;
}

export function formatImageSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface ImagePreviewDialogProps {
  readonly images: ReadonlyArray<PreviewImage>;
  readonly index: number | undefined;
  readonly onIndexChange: (index: number) => void;
  readonly onClose: () => void;
  readonly restoreFocus?: React.RefObject<HTMLElement | null>;
}

/**
 * One image or video shown large over the window. Arrow keys move between the images of
 * the same message or composer; Escape and a press outside close it. The frame
 * keeps one size from image to image, so stepping never moves the caption.
 */
export default function ImagePreviewLightbox(props: ImagePreviewDialogProps) {
  const { images, index, onIndexChange, onClose } = props;
  const current = index === undefined ? undefined : images[index];
  const open = current !== undefined;
  const frame = useRef<HTMLDivElement>(null);
  // Put away with its page under Settings, it leaves the window's keys alone.
  const shown = useContext(DialogPresenceContext).open;

  useEffect(() => {
    if (index === undefined || !shown) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (images.length < 2) return;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        onIndexChange((index + 1) % images.length);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        onIndexChange((index - 1 + images.length) % images.length);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [images.length, index, onIndexChange, shown]);

  return (
    <OctantDialog
      className="image-preview-dialog"
      initialFocus={frame}
      label={current === undefined ? "Image preview" : `Preview ${current.name}`}
      onClose={onClose}
      open={open}
      {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
    >
      <div className="image-preview" ref={frame} tabIndex={-1}>
        <div className="image-preview__stage">
          {current === undefined ? null : current.video === true ? (
            <video
              aria-label={current.name}
              className="image-preview__image"
              controls
              src={current.url}
            />
          ) : (
            <img alt={current.name} className="image-preview__image" src={current.url} />
          )}
        </div>
        <p className="image-preview__caption">
          <span className="image-preview__name">{current?.name}</span>
          <span className="image-preview__meta">
            {[
              current?.bytes === undefined ? undefined : formatImageSize(current.bytes),
              images.length > 1 && index !== undefined
                ? `${index + 1} of ${images.length}`
                : undefined,
            ]
              .filter((part) => part !== undefined)
              .join(" · ")}
          </span>
        </p>
      </div>
    </OctantDialog>
  );
}
