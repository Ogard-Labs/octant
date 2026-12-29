import {
  MAX_TURN_ATTACHMENT_TOTAL_BYTES,
  MAX_FOLDER_ATTACHMENT_BYTES,
  MAX_FOLDER_TURN_ATTACHMENTS,
  FOLDER_ATTACHMENT_MEDIA_TYPES,
} from "@octant/contracts";
import {
  attachmentCountRefusal,
  attachmentTotalRefusal,
  fitAttachmentImage,
} from "../../composer/attachmentImageFit";
import { isImageAttachment } from "../../composer/attachmentMediaType";
import type { PickerGroup } from "@octant/domain";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  clipboardHasImage,
  collectPastedImages,
  pastedImageName,
} from "../../folderless/composerImagePaste";
import { NewTaskDraftsContext, NewTaskDraftScopeContext } from "../../composer/useNewTaskPrompt";

/**
 * Whether the selected model reads images.
 *
 * `undefined` when this renderer cannot tell — an unlisted provider, a model
 * the picker never described. The host decides in that case; the composer
 * does not refuse an attachment on a guess.
 */
export function selectedModelReadsImages(
  groups: ReadonlyArray<PickerGroup>,
  selection: { readonly providerInstanceId?: unknown; readonly modelId?: unknown },
): boolean | undefined {
  if (selection.providerInstanceId === undefined || selection.modelId === undefined) {
    return undefined;
  }
  const model = groups
    .find((candidate) => String(candidate.instance.id) === String(selection.providerInstanceId))
    ?.sections.flatMap((section) => section.models)
    .find((candidate) => String(candidate.model.id) === String(selection.modelId));
  const modalities = model?.model.inputModalities;
  return modalities === undefined ? undefined : modalities.includes("image");
}

export interface StagedWorkImage {
  readonly id: string;
  readonly file: File;
  readonly displayName: string;
  readonly previewUrl: string;
}

export interface CapturedFolderImage {
  readonly id: string;
  readonly file: File;
}

export interface FolderComposerImages {
  readonly staged: ReadonlyArray<StagedWorkImage>;
  readonly message: string | undefined;
  /** Answers the reason nothing was attached, or undefined when an image was. */
  readonly attach: (files: ReadonlyArray<File>) => string | undefined;
  /** Restore image files detached for a send the host refused. */
  readonly restore: (files: ReadonlyArray<File>) => void;
  readonly refuse: (message: string | undefined) => void;
  readonly remove: (id: string) => void;
  readonly takeForSend: () => ReadonlyArray<File>;
  /**
   * Capture the staged attachment membership at submission start so files
   * added while preparing (e.g. compaction or image scaling) stay staged.
   */
  readonly captureForSend: () => ReadonlyArray<CapturedFolderImage>;
  /**
   * The wait until every attached picture (or only the captured ones) has been
   * scaled down, or undefined when none is being scaled. A send waits for it
   * before taking the files, so it sends what fits and later finds the same
   * files to consume.
   */
  readonly whenScaled: (captured?: ReadonlyArray<CapturedFolderImage>) => Promise<void> | undefined;
  readonly filesForSend: (captured?: ReadonlyArray<CapturedFolderImage>) => ReadonlyArray<File>;
  readonly clearAfterAccepted: () => void;
  readonly replaceDraftFiles: (files: ReadonlyArray<File>) => void;
  readonly consume: (
    files: ReadonlyArray<File>,
    captured?: ReadonlyArray<CapturedFolderImage>,
  ) => void;
  readonly consumePaste: (clipboard: DataTransfer | null) => boolean;
}

/**
 * Images the folder composer is holding until the thread exists.
 *
 * The host stores attachments against a thread id, so a new-thread composer
 * cannot upload until create succeeds. Files stay local; takeForSend hands
 * them to the create path, which stages them on the host before the first
 * turn names their ids. filesForSend leaves the chips in place until
 * clearAfterAccepted, so a failed create or turn can retry the same images.
 * A draft-scoped composer also keeps the File list in the new-task store so
 * a Settings remount restores the same chips.
 */
function stagePersistedFiles(files: ReadonlyArray<File>): ReadonlyArray<StagedWorkImage> {
  return files.map((file) => ({
    id: globalThis.crypto.randomUUID(),
    file,
    displayName: pastedImageName(file),
    previewUrl: isImageAttachment(file) ? URL.createObjectURL(file) : "",
  }));
}

const NO_IMAGES: ReadonlyArray<File> = [];

/**
 * Pictures any folder composer is still scaling down, with the wait for each.
 * A draft's total counts a file once it is settled, and every composer that
 * shows it (a remount, another pane on the same draft) waits for it before
 * sending, not only the one that attached it.
 */
const scalingFiles = new WeakMap<File, Promise<void>>();
/** What became of a scaled picture: the copy that is sent, or refused. */
const scaledAs = new WeakMap<File, File | "refused">();
const emptySubscribe = () => () => {};

function sameDraftFiles(left: ReadonlyArray<File>, right: ReadonlyArray<File>): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  return left.every((file, index) => file === right[index]);
}

export function useFolderComposerImages(): FolderComposerImages {
  const drafts = useContext(NewTaskDraftsContext);
  const scope = useContext(NewTaskDraftScopeContext);
  const previews = useRef(new Set<string>());
  const current = useRef<ReadonlyArray<StagedWorkImage>>([]);
  // Chips whose picture is still being scaled down, by id.
  const fitting = useRef(new Map<string, Promise<void>>());
  const [staged, setStaged] = useState<ReadonlyArray<StagedWorkImage>>([]);
  const [message, setMessage] = useState<string | undefined>(undefined);
  current.current = staged;
  const storedFiles = useSyncExternalStore(
    drafts?.subscribe ?? emptySubscribe,
    () => (scope === undefined || drafts === undefined ? NO_IMAGES : drafts.readImages(scope)),
    () => NO_IMAGES,
  );

  // Restore after commit so StrictMode's discarded initializer cannot mint
  // object URLs or a second ID list that the Remove control cannot see.
  // Skip when this instance already holds the stored files so a write from
  // this pane does not remint IDs, while a sibling pane on the same scope
  // still picks the change up.
  useLayoutEffect(() => {
    if (
      sameDraftFiles(
        storedFiles,
        current.current.map((attachment) => attachment.file),
      )
    ) {
      return;
    }
    for (const attachment of current.current) {
      if (!previews.current.delete(attachment.previewUrl)) continue;
      URL.revokeObjectURL(attachment.previewUrl);
    }
    if (storedFiles.length === 0) {
      current.current = [];
      setStaged([]);
      return;
    }
    const restored = stagePersistedFiles(storedFiles);
    current.current = restored;
    for (const attachment of restored) previews.current.add(attachment.previewUrl);
    setStaged(restored);
  }, [storedFiles]);

  const apply = useCallback(
    (next: (list: ReadonlyArray<StagedWorkImage>) => ReadonlyArray<StagedWorkImage>) => {
      current.current = next(current.current);
      setStaged(current.current);
      if (scope !== undefined && drafts !== undefined) {
        drafts.writeImages(
          scope,
          current.current.map((attachment) => attachment.file),
        );
      }
    },
    [drafts, scope],
  );

  const forget = useCallback((previewUrl: string) => {
    if (!previews.current.delete(previewUrl)) return;
    URL.revokeObjectURL(previewUrl);
  }, []);

  // Whether this composer is still on screen; a scaling that finishes after
  // it unmounts must not write the list it last held.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const previewUrl of previews.current) URL.revokeObjectURL(previewUrl);
      previews.current.clear();
    };
  }, []);

  const attach = useCallback(
    (files: ReadonlyArray<File>): string | undefined => {
      if (files.length === 0) return "No file was given.";
      // Any file may be attached (maintainer decision, 2026-11-16): an image
      // goes to the model as a picture, any other file by its path.
      let attached = false;
      let refusal: string | undefined;
      for (const file of files) {
        const image = isImageAttachment(file);
        // A picture is scaled down before it is sent, so its size as chosen
        // is judged once that is done; any other file is judged now.
        const tooLarge =
          file.size > (image ? MAX_TURN_ATTACHMENT_TOTAL_BYTES : MAX_FOLDER_ATTACHMENT_BYTES);
        if (file.size === 0 || tooLarge) {
          refusal = `${pastedImageName(file)} is ${file.size === 0 ? "empty" : "too large to attach"}.`;
          setMessage(refusal);
          continue;
        }
        if (current.current.length >= MAX_FOLDER_TURN_ATTACHMENTS) {
          refusal = attachmentCountRefusal(MAX_FOLDER_TURN_ATTACHMENTS);
          setMessage(refusal);
          break;
        }
        const previewUrl = image ? URL.createObjectURL(file) : "";
        if (previewUrl !== "") previews.current.add(previewUrl);
        const id = globalThis.crypto.randomUUID();
        apply((list) => [...list, { id, file, displayName: pastedImageName(file), previewUrl }]);
        attached = true;
        setMessage(undefined);
        // The chip shows at once and the file it holds is swapped for the one
        // that is sent. A file still too large then, or one that takes the
        // message past its total, leaves again with the reason.
        // The total counts only chips already scaled: one still being scaled
        // is judged when it is done, against every chip done before it, so
        // the last to finish sees the whole message.
        // The draft this picture was attached to; the composer may show
        // another by the time it is scaled.
        const ownerScope = scope;
        const scaling = fitAttachmentImage(file).then((fitted) => {
          fitting.current.delete(id);
          scalingFiles.delete(file);
          if (!mounted.current || !current.current.some((candidate) => candidate.id === id)) {
            // Removed, moved to another draft, or this composer is gone. The
            // list it holds is not the draft's any more, so the draft it was
            // attached to takes the verdict on its latest stored files, by the
            // same rules as a chip on screen: a restored draft judges nothing
            // again.
            if (ownerScope === undefined || drafts === undefined) return;
            const stored = drafts.readImages(ownerScope);
            if (!stored.includes(file)) return;
            const others = stored.filter((each) => each !== file);
            const refused =
              fitted.size > MAX_FOLDER_ATTACHMENT_BYTES ||
              attachmentTotalRefusal(
                others
                  .filter((each) => !scalingFiles.has(each))
                  .reduce((bytes, each) => bytes + each.size, 0),
                fitted,
              ) !== undefined;
            scaledAs.set(file, refused ? "refused" : fitted);
            drafts.writeImages(
              ownerScope,
              refused ? others : stored.map((each) => (each === file ? fitted : each)),
            );
            return;
          }
          apply((list) => {
            const entry = list.find((candidate) => candidate.id === id);
            if (entry === undefined) return list;
            const others = list.filter((candidate) => candidate.id !== id);
            const settled =
              fitted.size > MAX_FOLDER_ATTACHMENT_BYTES
                ? `${entry.displayName} is too large to attach.`
                : attachmentTotalRefusal(
                    others
                      .filter((other) => !scalingFiles.has(other.file))
                      .reduce((bytes, other) => bytes + other.file.size, 0),
                    { name: entry.displayName, size: fitted.size },
                  );
            scaledAs.set(file, settled === undefined ? fitted : "refused");
            if (settled !== undefined) {
              forget(entry.previewUrl);
              setMessage(settled);
              return others;
            }
            return fitted === entry.file
              ? list
              : list.map((candidate) =>
                  candidate.id === id ? { ...entry, file: fitted } : candidate,
                );
          });
        });
        fitting.current.set(id, scaling);
        scalingFiles.set(file, scaling);
      }
      return attached ? undefined : refusal;
    },
    [apply, drafts, forget, scope],
  );

  const restore = useCallback(
    (files: ReadonlyArray<File>) => {
      attach(files);
    },
    [attach],
  );

  const remove = useCallback(
    (id: string) => {
      apply((list) => {
        const removed = list.find((entry) => entry.id === id);
        if (removed !== undefined) forget(removed.previewUrl);
        return list.filter((entry) => entry.id !== id);
      });
    },
    [apply, forget],
  );

  const captureForSend = useCallback(
    (): ReadonlyArray<CapturedFolderImage> => current.current.map(({ id, file }) => ({ id, file })),
    [],
  );

  const whenScaled = useCallback(
    (captured?: ReadonlyArray<CapturedFolderImage>): Promise<void> | undefined => {
      // This composer's own scalings, and any other composer's of a file shown here.
      const pending = (): ReadonlyArray<Promise<void>> => {
        if (captured !== undefined) {
          const list: Promise<void>[] = [];
          for (const entry of captured) {
            const own = fitting.current.get(entry.id);
            if (own !== undefined) list.push(own);
            const shared = scalingFiles.get(entry.file);
            if (shared !== undefined && shared !== own) list.push(shared);
          }
          return list;
        }
        return [
          ...fitting.current.values(),
          ...current.current.flatMap((entry) => {
            const scaling = scalingFiles.get(entry.file);
            return scaling === undefined ? [] : [scaling];
          }),
        ];
      };
      if (pending().length === 0) return undefined;
      // A picture attached while waiting is waited for too (unless scoped to
      // captured entries), and each only once.
      const waited = new Set<Promise<void>>();
      const drain = async (): Promise<void> => {
        for (;;) {
          const open = pending().filter((scaling) => !waited.has(scaling));
          if (open.length === 0) return;
          for (const scaling of open) waited.add(scaling);
          await Promise.allSettled(open);
        }
      };
      return drain();
    },
    [],
  );

  // A chip may still hold an original another composer has since scaled or
  // refused, until the draft's new files reach this one; what is sent is what
  // the verdict left.
  const filesForSend = useCallback(
    (captured?: ReadonlyArray<CapturedFolderImage>): ReadonlyArray<File> => {
      if (captured === undefined) {
        return current.current.flatMap((entry) => {
          const settled = scaledAs.get(entry.file);
          return settled === "refused" ? [] : [settled ?? entry.file];
        });
      }
      return captured.flatMap((entry) => {
        const settledOriginal = scaledAs.get(entry.file);
        if (settledOriginal === "refused") return [];
        const liveById = current.current.find((candidate) => candidate.id === entry.id);
        if (liveById !== undefined) {
          const settledLive = scaledAs.get(liveById.file);
          return settledLive === "refused" ? [] : [settledLive ?? liveById.file];
        }
        const resolved = settledOriginal ?? entry.file;
        return current.current.some(
          (candidate) => candidate.file === resolved || candidate.file === entry.file,
        )
          ? [resolved]
          : [];
      });
    },
    [],
  );

  const clearAfterAccepted = useCallback(() => {
    apply((list) => {
      for (const attachment of list) forget(attachment.previewUrl);
      return [];
    });
    setMessage(undefined);
  }, [apply, forget]);

  const takeForSend = useCallback((): ReadonlyArray<File> => {
    const taken = filesForSend();
    clearAfterAccepted();
    return taken;
  }, [clearAfterAccepted, filesForSend]);

  const replaceDraftFiles = (files: ReadonlyArray<File>) => {
    apply((list) => {
      for (const attachment of list) forget(attachment.previewUrl);
      const replaced = stagePersistedFiles(files);
      for (const attachment of replaced) previews.current.add(attachment.previewUrl);
      return replaced;
    });
    setMessage(undefined);
  };

  const consumePaste = useCallback(
    (clipboard: DataTransfer | null): boolean => {
      if (!clipboardHasImage(clipboard)) return false;
      const selection = collectPastedImages(clipboard, {
        allowedMediaTypes: FOLDER_ATTACHMENT_MEDIA_TYPES,
        // A pasted screenshot is scaled down before it is sent; `attach`
        // judges what is left.
        maxBytes: MAX_TURN_ATTACHMENT_TOTAL_BYTES,
      });
      if (selection.files.length === 0 && selection.rejected.length === 0) return false;
      for (const rejection of selection.rejected) {
        setMessage(`${rejection.displayName}: ${rejection.reason}`);
      }
      if (selection.files.length > 0) attach(selection.files);
      return true;
    },
    [attach],
  );

  return {
    staged,
    message,
    attach,
    restore,
    refuse: setMessage,
    remove,
    takeForSend,
    captureForSend,
    whenScaled,
    filesForSend,
    clearAfterAccepted,
    replaceDraftFiles,
    consume: (files, captured) => {
      const capturedIds =
        captured === undefined ? undefined : new Set(captured.map((entry) => entry.id));
      apply((list) =>
        list.filter((entry) => {
          if (capturedIds !== undefined && !capturedIds.has(entry.id)) return true;
          const settled = scaledAs.get(entry.file);
          const sent =
            files.includes(entry.file) ||
            (settled !== undefined && settled !== "refused" && files.includes(settled));
          if (!sent) return true;
          forget(entry.previewUrl);
          return false;
        }),
      );
    },
    consumePaste,
  };
}
