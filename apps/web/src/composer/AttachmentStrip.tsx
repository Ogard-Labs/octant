import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { cancelStorageFile, useStorageFileStatus } from "../storage/storageDraft";
import { LinkedAttachment } from "../storage/StorageThread";
import { X } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { OctantDialog } from "../ui/base/OctantDialog";
import { ComposerAttachmentIcon } from "./ComposerAttachmentIcon";
import { ImagePreviewDialog } from "./ImagePreviewDialog";
import type { PreviewImage } from "./ImagePreviewLightbox";
import type { AttachmentFileDialogProps } from "./AttachmentFileDialog";
import { attachmentOpenKind, type AttachmentOpenKind } from "./attachmentOpenKind";
import { useKeyboardHome } from "./useKeyboardHome";
import "./attachment-strip.css";

// A window left open across an update asks for a chunk the new build no longer
// serves; the picture viewer says so in the same words.
const AttachmentFileDialog = lazy(() =>
  import("./AttachmentFileDialog").catch(() => ({ default: AttachmentFileDialogUnavailable })),
);

function AttachmentFileDialogUnavailable(props: AttachmentFileDialogProps) {
  return (
    <OctantDialog
      label={props.name}
      onClose={props.onClose}
      open
      {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
    >
      <p>Reload Octant to try opening the file again.</p>
    </OctantDialog>
  );
}

function OriginalStatus({ file }: { readonly file: File }) {
  const status = useStorageFileStatus(file);
  if (!status) return null;
  return (
    <span role="status">
      {status === "expired"
        ? "Expired · Choose again"
        : status === "cancelled"
          ? "Choose again"
          : "Original pending"}
    </span>
  );
}

/** One file a composer holds or a sent message carried. */
export interface StripAttachment {
  readonly id: string;
  readonly stagedFile?: File;
  readonly name: string;
  readonly mediaType?: string | undefined;
  /** A picture or a video this client can already draw (a staged file's object URL). */
  readonly url?: string | undefined;
  /** The host's small picture, for the chip alone; the viewer reads the file when it opens. */
  readonly thumbnailUrl?: string | undefined;
  readonly bytes?: number | undefined;
  /** The file's bytes, through the route that already serves them; absent where none does. */
  readonly read?: (() => Promise<Blob>) | undefined;
  /**
   * Why it cannot be read: the host no longer has it, or reading it failed.
   * The chip still names the file and opens to say which.
   */
  readonly unavailable?: "gone" | "failed" | undefined;
}

type Opened =
  | { readonly kind: "viewer"; readonly id: string }
  | {
      readonly kind: "file";
      readonly attachment: StripAttachment;
      readonly openKind: AttachmentOpenKind;
      readonly unavailable: StripAttachment["unavailable"];
    };

function draws(kind: AttachmentOpenKind | undefined): kind is "picture" | "video" {
  return kind === "picture" || kind === "video";
}

/**
 * The attachment strip of every composer (Chat, Work and Code, a new thread
 * or a follow-up) and of every sent message. Each chip is one button that
 * opens what it names: a picture or a video in the viewer, text and code in
 * the text preview, anything else in a window that says what this client can
 * do with it. Before it each composer drew its own row, and in some of them a
 * picture opened and in others nothing did.
 */
export function AttachmentStrip(props: {
  readonly attachments: ReadonlyArray<StripAttachment>;
  readonly label: string;
  readonly threadId?: string | undefined;
  /** "composer" carries a remove control on each chip; "message" does not. */
  readonly placement: "composer" | "message";
  readonly onRemove?: (id: string) => void;
  readonly removeDisabled?: boolean;
  readonly className?: string;
  /** A line after the chips, such as a refusal the composer has no card for. */
  readonly trailing?: ReactNode;
}) {
  const [opened, setOpened] = useState<Opened>();
  // Pictures read from the host when opened, kept until the strip goes.
  const [readUrls, setReadUrls] = useState<Readonly<Record<string, string>>>({});
  const owned = useRef(new Set<string>());
  const gone = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  // A removed file takes the button the keyboard was on with it. In the prompt
  // the next Enter would send the message, so it stays here while files do.
  const keyboard = useKeyboardHome(".chip-x:enabled");
  useEffect(() => {
    const urls = owned.current;
    gone.current = false;
    return () => {
      gone.current = true;
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  const kinds = props.attachments.map((attachment) =>
    attachmentOpenKind(attachment.name, attachment.mediaType),
  );
  const shown = props.attachments.flatMap((attachment, index): ReadonlyArray<PreviewImage> => {
    const kind = kinds[index];
    if (!draws(kind)) return [];
    const url = attachment.url ?? readUrls[attachment.id];
    return url === undefined
      ? []
      : [
          {
            id: attachment.id,
            name: attachment.name,
            url,
            bytes: attachment.bytes,
            video: kind === "video",
          },
        ];
  });

  async function readForViewer(attachment: StripAttachment) {
    const { id, read } = attachment;
    if (read === undefined) return undefined;
    try {
      const url = URL.createObjectURL(await read());
      // The strip went while the file was read: nothing will draw this.
      if (gone.current) {
        URL.revokeObjectURL(url);
        return undefined;
      }
      owned.current.add(url);
      return [id, url] as const;
    } catch {
      return undefined;
    }
  }

  async function open(attachment: StripAttachment, kind: AttachmentOpenKind | undefined) {
    if (kind === undefined) return;
    if (!draws(kind) || attachment.unavailable !== undefined) {
      setOpened({ kind: "file", attachment, openKind: kind, unavailable: attachment.unavailable });
      return;
    }
    // The viewer steps through the strip's pictures, so every picture it has
    // not drawn yet is read with the one that opens. A video is read only when
    // it is the one opened: it can be the size of the whole message.
    const unread = props.attachments.filter(
      (other, index) =>
        (other.id === attachment.id || kinds[index] === "picture") &&
        other.unavailable === undefined &&
        other.url === undefined &&
        readUrls[other.id] === undefined,
    );
    const read = Object.fromEntries(
      (await Promise.all(unread.map(readForViewer))).filter((entry) => entry !== undefined),
    );
    if (Object.keys(read).length > 0) setReadUrls((previous) => ({ ...previous, ...read }));
    if ((attachment.url ?? readUrls[attachment.id] ?? read[attachment.id]) === undefined) {
      setOpened({
        kind: "file",
        attachment,
        openKind: kind,
        unavailable: attachment.read === undefined ? undefined : "failed",
      });
      return;
    }
    setOpened({ kind: "viewer", id: attachment.id });
  }

  const viewing =
    opened?.kind === "viewer" ? shown.findIndex((image) => image.id === opened.id) : -1;

  if (props.attachments.length === 0 && props.trailing === undefined) return null;
  return (
    <div
      className={
        props.className === undefined ? "attachment-strip" : `attachment-strip ${props.className}`
      }
      data-placement={props.placement}
      {...keyboard}
    >
      <ul aria-label={props.label} className="attachment-strip__list">
        {props.attachments.map((attachment, index) => {
          const kind = kinds[index];
          const thumb = draws(kind)
            ? (attachment.url ?? readUrls[attachment.id] ?? attachment.thumbnailUrl)
            : undefined;
          const shownName =
            attachment.unavailable === undefined
              ? attachment.name
              : `${attachment.name} (unavailable)`;
          const openLabel = `Open ${shownName}`;
          const removeLabel = `Remove ${attachment.name}`;
          return (
            <li className="chip attachment-chip" key={attachment.id}>
              <OctantTooltip label={openLabel} side="top">
                <OctantButton
                  aria-label={openLabel}
                  className="attachment-chip__open window-no-drag"
                  onClick={(event) => {
                    opener.current = event.currentTarget;
                    void open(attachment, kind);
                  }}
                  type="button"
                  variant="bare"
                >
                  {thumb === undefined ? (
                    <span aria-hidden="true" className="attachment-chip__glyph">
                      <ComposerAttachmentIcon name={attachment.name} />
                    </span>
                  ) : kind === "video" ? (
                    <video
                      aria-hidden="true"
                      className="attachment-chip__thumb"
                      muted
                      preload="metadata"
                      src={thumb}
                    />
                  ) : (
                    <img alt={attachment.name} className="attachment-chip__thumb" src={thumb} />
                  )}
                  {props.placement === "composer" ? (
                    <AttachmentName
                      name={attachment.name}
                      unavailable={attachment.unavailable !== undefined}
                    />
                  ) : (
                    <span className="attachment-chip__name">{shownName}</span>
                  )}
                </OctantButton>
              </OctantTooltip>
              {attachment.stagedFile ? <OriginalStatus file={attachment.stagedFile} /> : null}
              {props.placement === "message" &&
              props.threadId &&
              attachment.unavailable === undefined ? (
                <LinkedAttachment threadId={props.threadId} attachmentId={attachment.id} />
              ) : null}
              {props.placement === "composer" && props.onRemove !== undefined ? (
                <OctantTooltip label={removeLabel} side="top">
                  <OctantButton
                    aria-label={removeLabel}
                    className="chip-x shrink-0 window-no-drag"
                    disabled={props.removeDisabled}
                    onClick={() => {
                      if (attachment.stagedFile) cancelStorageFile(attachment.stagedFile);
                      props.onRemove?.(attachment.id);
                    }}
                    type="button"
                    variant="bare"
                  >
                    <X aria-hidden="true" size={12} />
                  </OctantButton>
                </OctantTooltip>
              ) : null}
            </li>
          );
        })}
      </ul>
      {props.trailing}
      <ImagePreviewDialog
        images={shown}
        index={viewing >= 0 ? viewing : undefined}
        onClose={() => setOpened(undefined)}
        onIndexChange={(index) => {
          const next = shown[index];
          if (next !== undefined) setOpened({ kind: "viewer", id: next.id });
        }}
        restoreFocus={opener}
      />
      {opened?.kind === "file" ? (
        <Suspense fallback={null}>
          <AttachmentFileDialog
            bytes={opened.attachment.bytes}
            kind={opened.openKind}
            name={opened.attachment.name}
            onClose={() => setOpened(undefined)}
            read={opened.attachment.read}
            restoreFocus={opener}
            unavailable={opened.unavailable}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

// A shared prefix often runs the width of a chip. Reserve the end of the
// name for its distinguishing suffix and extension, even in a narrow box.
function AttachmentName({
  name,
  unavailable,
}: {
  readonly name: string;
  readonly unavailable: boolean;
}) {
  const label = useRef<HTMLSpanElement>(null);
  const [splitName, setSplitName] = useState(false);
  useLayoutEffect(() => {
    const element = label.current;
    if (!element || splitName) return;
    // Keep a fitting filename intact. Once split, flex can give its stem
    // back as much room as it needs without measuring the two parts again.
    const measure = () => {
      if (element.scrollWidth > element.clientWidth) setSplitName(true);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [name, splitName]);
  if (!splitName) {
    return (
      <span ref={label} className="attachment-chip__name">
        {name}
        {unavailable ? " (unavailable)" : null}
      </span>
    );
  }
  const extension = name.lastIndexOf(".");
  const characters = Array.from(name);
  const tail = characters.slice(-Math.min(9, Math.floor(characters.length / 2))).join("");
  const split = Math.min(name.length - tail.length, extension > 0 ? extension : name.length);
  return (
    <span className="attachment-chip__name attachment-chip__name--split">
      <span className="attachment-chip__stem">{name.slice(0, split)}</span>
      <span className="attachment-chip__suffix">{name.slice(split)}</span>
      {unavailable ? " (unavailable)" : null}
    </span>
  );
}
