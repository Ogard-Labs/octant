import { useId, useRef, useState, type ReactNode } from "react";
import { Camera, FolderOpen, Plus } from "../ui/icons";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantMenu, type OctantMenuActionChoices } from "../ui/base/OctantMenu";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { useComposerMenuActions } from "./ComposerMenuActions";
import { WindowCaptureDialog, windowCaptureBridge } from "./WindowCaptureDialog";

export interface ComposerAttachButtonProps {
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
   * What the thread offers besides attachments (marking it done, how it
   * delivers documents), under its own caption in the same menu. The plus is
   * then always a menu, since the thread's actions are not an attachment.
   */
  readonly threadActions?: ReadonlyArray<ComposerThreadAction>;
}

export interface ComposerThreadAction {
  /** What the action is about: the thread, or the draft in the box. The thread when absent. */
  readonly about?: "draft" | undefined;
  readonly disabled?: boolean;
  readonly icon?: ReactNode;
  readonly label: string;
  readonly onSelect: () => void;
  /** One choice of several: the row opens the list beside it. */
  readonly choices?: OctantMenuActionChoices;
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
  const inputId = useId();
  const [capturing, setCapturing] = useState(false);
  const capture = windowCaptureBridge(window.octantHost);
  // What the thread's own controls registered (its info, a plan to propose)
  // follows what the surface passes.
  const registered = useComposerMenuActions();
  const threadActions = [...(props.threadActions ?? []), ...registered]
    .map((action) => ({ ...action, caption: action.about === "draft" ? "Draft" : "Thread" }))
    // The thread's own actions first, whichever control registered first.
    .toSorted((left, right) => Number(left.about === "draft") - Number(right.about === "draft"));
  function canChoose(): boolean {
    if (props.busy === true) return false;
    if (props.refusedReason === undefined) return true;
    props.onRefused?.(props.refusedReason);
    return false;
  }
  const { onFileSelected } = props;
  if (onFileSelected === undefined) {
    if (threadActions.length === 0) return null;
    const name = threadActions.every((action) => action.about === "draft")
      ? "Draft actions"
      : "Thread actions";
    return (
      <OctantMenu
        actions={threadActions}
        items={[]}
        onValueChange={() => {}}
        selectionMode="action"
        trigger={<Plus aria-hidden="true" size={16} />}
        triggerClassName={octantButtonClassName({ variant: "ghost", size: "icon" })}
        triggerDisabled={props.busy === true}
        triggerLabel={name}
        triggerTitle={name}
        value=""
      />
    );
  }
  return (
    <>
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
      {capture === undefined && threadActions.length === 0 ? (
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
            actions={threadActions}
            itemsCaption={threadActions.length === 0 ? undefined : "Add to message"}
            items={[
              {
                icon: <FolderOpen aria-hidden="true" size={16} />,
                label: "Choose file…",
                value: "file",
              },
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
              else if (value === "capture-window") setCapturing(true);
            }}
            selectionMode="action"
            trigger={<Plus aria-hidden="true" size={16} />}
            triggerClassName={octantButtonClassName({ variant: "ghost", size: "icon" })}
            triggerDisabled={props.busy === true}
            triggerLabel={
              threadActions.length === 0 ? "Add attachment" : "Add attachment or thread action"
            }
            triggerTitle={threadActions.length === 0 ? "Add attachment" : "Add"}
            value=""
          />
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
