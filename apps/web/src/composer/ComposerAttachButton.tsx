import { useId, useRef, useState, type ReactNode } from "react";
import { useStorageActions } from "../storage/StorageThread";
import type { StorageTarget } from "../storage/StoragePicker";
import { Bookmark, Cloud, Camera, FolderOpen, Plus } from "../ui/icons";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import {
  OctantMenu,
  type OctantMenuAction,
  type OctantMenuActionChoices,
  type OctantMenuProps,
} from "../ui/base/OctantMenu";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { useComposerMenuActions } from "./ComposerMenuActions";
import { composerPopupOffset } from "./composerPopupOffset";
import { WindowCaptureDialog, windowCaptureBridge } from "./WindowCaptureDialog";

export interface ComposerAttachButtonProps {
  readonly storage?: StorageTarget | undefined;
  readonly accept?: string | undefined;
  readonly busy?: boolean | undefined;
  readonly refusedReason?: string | undefined;
  readonly onRefused?: (reason: string) => void;
  /**
   * Takes a chosen file. A surface that takes none leaves it out: the plus is
   * then the menu alone, and is not drawn while the menu has nothing in it.
   */
  readonly onFileSelected?: (file: File) => void;
  /**
   * What the thread offers besides attachments, such as how it delivers
   * documents, in the same menu. The plus is then always a menu, since the
   * thread's actions are not an attachment.
   */
  readonly threadActions?: ReadonlyArray<ComposerThreadAction>;
}

export interface ComposerThreadAction {
  /**
   * What the action is about. The next message when absent (a file, an image,
   * web research): these are the menu's own rows. The draft in the box: its
   * actions stand together behind one row. The thread: last, under a line.
   */
  readonly about?: "draft" | "thread" | undefined;
  readonly disabled?: boolean;
  /** The danger ink, for a row that discards. */
  readonly destructive?: boolean | undefined;
  readonly icon?: ReactNode;
  /** A line under the name: what the row does, or why it waits. */
  readonly description?: string | undefined;
  readonly label: string;
  readonly onSelect: () => void;
  /**
   * The panel this row opens is open now. The menu is closed by then, so the
   * plus the person pressed stays pressed until the panel closes.
   */
  readonly showing?: boolean;
  /** One choice of several: the row opens the list beside it. */
  readonly choices?: OctantMenuActionChoices;
}

/** One action as a menu row; a row that discards stands under a line of its own. */
function menuRow(
  { about: _about, description, destructive, showing: _showing, ...action }: ComposerThreadAction,
  startsGroup: boolean,
): OctantMenuAction {
  const danger = destructive === true;
  return {
    ...action,
    ...(description === undefined ? {} : { description }),
    ...(danger ? { destructive: true } : {}),
    ...(startsGroup || danger ? { startsGroup: true } : {}),
  };
}

/**
 * The menu's rows, in one order whichever control registered first: what goes
 * with the message, the draft's own actions behind one row, then the thread.
 * Three headings over eight rows made a short menu read as a form.
 */
function menuRows(actions: ReadonlyArray<ComposerThreadAction>): ReadonlyArray<OctantMenuAction> {
  const message = actions.filter((action) => action.about === undefined);
  const drafts = actions.filter((action) => action.about === "draft");
  const thread = actions.filter((action) => action.about === "thread");
  const before = message.length + drafts.length;
  return [
    ...message.map((action) => menuRow(action, false)),
    ...(drafts.length === 0
      ? []
      : [
          {
            icon: <Bookmark aria-hidden="true" size={16} />,
            label: "Draft",
            onSelect: () => {},
            rows: drafts.map((action) => menuRow(action, false)),
          },
        ]),
    ...thread.map((action, index) => menuRow(action, index === 0 && before > 0)),
  ];
}

/**
 * The plus before the message. The visible control owns the only tab stop;
 * refusals use the caller's status line. It opens a menu of the ways to attach
 * (a file, and in the macOS desktop app a capture of an open window) and of
 * everything else the composer's controls put there. With nothing but the file
 * to offer it opens the file chooser directly.
 */
export function ComposerAttachButton(props: ComposerAttachButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  const plus = useRef<HTMLButtonElement>(null);
  const inputId = useId();
  const [capturing, setCapturing] = useState(false);
  const capture = windowCaptureBridge(window.octantHost);
  // What the thread's own controls registered (its info, a plan to propose)
  // follows what the surface passes.
  const registered = useComposerMenuActions();
  const storage = useStorageActions(props.storage);
  const proposals =
    storage.thread?.links.filter((link) => link.proposal && link.status !== "unconfirmed") ?? [];
  const threadActions: ComposerThreadAction[] = [...(props.threadActions ?? []), ...registered];
  if (storage.thread)
    threadActions.push({
      about: "thread",
      icon: <FolderOpen size={16} aria-hidden="true" />,
      label: "Changed in this thread",
      description: storage.thread.links.some((l) => l.proposal)
        ? "Review proposed changes"
        : "Linked files and version history",
      onSelect: () => storage.thread?.open(),
    });
  const showing = threadActions.some((action) => action.showing === true);
  const ghost = octantButtonClassName({ variant: "ghost", size: "icon" });
  const plusMenu: Pick<OctantMenuProps, "sideOffset" | "triggerClassName" | "triggerRef"> = {
    sideOffset: ({ positioner, side }) =>
      side === "top" ? composerPopupOffset(plus.current, positioner.height) : 4,
    triggerClassName: showing ? `${ghost} composer-plus--showing` : ghost,
    triggerRef: plus,
  };
  function canChoose(): boolean {
    if (props.busy === true) return false;
    if (props.refusedReason === undefined) return true;
    props.onRefused?.(props.refusedReason);
    return false;
  }
  const { onFileSelected } = props;
  if (onFileSelected === undefined) {
    if (threadActions.length === 0) return null;
    const draftAlone = threadActions.every((action) => action.about === "draft");
    // A start screen has a draft and no thread yet.
    const name =
      threadActions.some((action) => action.about === "draft") &&
      !threadActions.some((action) => action.about === "thread")
        ? "Draft actions"
        : "Thread actions";
    return (
      <OctantMenu
        {...plusMenu}
        // The draft's actions alone need no row to stand behind.
        actions={
          draftAlone
            ? threadActions.map((action) => menuRow(action, false))
            : menuRows(threadActions)
        }
        actionsContinueItems
        items={[]}
        onValueChange={() => {}}
        selectionMode="action"
        trigger={<Plus aria-hidden="true" size={16} />}
        triggerDisabled={props.busy === true}
        triggerLabel={name}
        triggerTitle={name}
        value=""
      />
    );
  }
  return (
    <>
      {proposals.length ? (
        <OctantButton
          type="button"
          size="sm"
          variant="secondary"
          onClick={() =>
            storage.thread?.open(proposals.length === 1 ? proposals[0]?.linkId : undefined)
          }
        >
          {proposals.length === 1 ? "Review change" : "Review changes"}
        </OctantButton>
      ) : null}
      <label className="composer-attachment-input" hidden htmlFor={inputId}>
        Choose attachment file
        {/* ui-boundary-exception: native-file-input */}
        <input
          accept={props.accept}
          disabled={props.busy === true}
          id={inputId}
          multiple
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            if (files.length === 0 || !canChoose()) return;
            for (const file of files) onFileSelected(file);
          }}
          ref={input}
          tabIndex={-1}
          type="file"
        />
      </label>
      {!storage.enabled && capture === undefined && threadActions.length === 0 ? (
        <OctantButton
          aria-label="Add attachment"
          disabled={props.busy === true}
          onClick={() => {
            if (canChoose()) input.current?.click();
          }}
          size="icon"
          title={props.refusedReason ?? "Add attachment"}
          type="button"
          variant="ghost"
        >
          <Plus aria-hidden="true" size={16} />
        </OctantButton>
      ) : (
        <>
          <OctantMenu
            {...plusMenu}
            actions={menuRows(threadActions)}
            actionsContinueItems
            items={[
              {
                icon: <FolderOpen aria-hidden="true" size={16} />,
                label: "Choose file…",
                value: "file",
              },
              ...(storage.enabled
                ? [
                    {
                      icon: <Cloud size={16} aria-hidden="true" />,
                      label: "Attach from storage",
                      value: "storage",
                    },
                  ]
                : []),
              ...(capture === undefined
                ? []
                : [
                    {
                      icon: <Camera aria-hidden="true" size={16} />,
                      label: "Capture window…",
                      value: "capture-window",
                    },
                  ]),
            ]}
            onValueChange={(value) => {
              if (!canChoose()) return;
              if (value === "file") input.current?.click();
              else if (value === "storage") storage.pick();
              else if (value === "capture-window") setCapturing(true);
            }}
            selectionMode="action"
            trigger={<Plus aria-hidden="true" size={16} />}
            triggerDisabled={props.busy === true}
            triggerLabel={
              threadActions.length === 0 ? "Add attachment" : "Add attachment or thread action"
            }
            triggerTitle={threadActions.length === 0 ? "Add attachment" : "Add"}
            value=""
          />
          {storage.picker((file) => {
            if (canChoose()) onFileSelected(file);
          })}
          <OctantDialogPresence>
            {capturing && capture !== undefined ? (
              <WindowCaptureDialog
                bridge={capture}
                onCaptured={(file) => {
                  if (canChoose()) onFileSelected(file);
                }}
                onClose={() => setCapturing(false)}
                onNotice={(reason) => props.onRefused?.(reason)}
              />
            ) : null}
          </OctantDialogPresence>
        </>
      )}
    </>
  );
}
