import { chordFromEvent, isShadowedKeybinding, sameChord } from "@octant/domain";
import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useKeybindings } from "../keybindings/useKeybindings";
import { isApplePlatform } from "../platform";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { SavedDraftsDialog } from "./SavedDraftsDialog";
import { OctantMenu } from "../ui/base/OctantMenu";
import { Archive, FileStack, PencilLine, Plus, Trash2 } from "../ui/icons";
import {
  composerStashRecoveryKey,
  emptyComposerStashDraft,
  hasComposerStashContent,
} from "./composerStashDraft";
import { useRegisterComposerMenuAction } from "./ComposerMenuActions";
import { useComposerNoticeSink } from "./ComposerNotice";
import { useComposerStash } from "./useComposerStash";
import { usePromptLinkActions } from "./PromptLinkActions";

import {
  ComposerStashScopeContext,
  type ComposerStashControlsProps,
  type ComposerStashScope,
} from "./ComposerStashControls";
import "./composerStash.css";

export function ComposerStashActions(props: ComposerStashControlsProps) {
  const scope = useContext(ComposerStashScopeContext);
  const target = props.binding.target;
  const location = {
    ...target.location,
    host: scope?.host ?? target.location.host,
    windowId: scope?.windowId ?? target.location.windowId,
  };
  return (
    <BoundComposerStashActions
      binding={{ ...props.binding, target: { ...target, location } }}
      key={composerStashRecoveryKey(location)}
      reconcilePurges={scope?.reconcilePurges}
      surface={props.surface}
      draftTools={props.draftTools}
    />
  );
}

function BoundComposerStashActions(
  props: ComposerStashControlsProps & Pick<ComposerStashScope, "reconcilePurges">,
) {
  const { binding, surface } = props;
  const stash = useComposerStash(binding, props.reconcilePurges);
  const hasContent = hasComposerStashContent(binding.draft);
  const { keybindings } = useKeybindings();
  const chord = keybindings.bindings.get("composer-stash");
  const shortcut = useRef<() => void>(() => {});
  shortcut.current = () => void (hasContent ? stash.move() : stash.open(true));
  useEffect(() => {
    const element = surface.current;
    if (
      element === null ||
      chord === undefined ||
      isShadowedKeybinding(keybindings, "composer-stash")
    ) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.isComposing ||
        !(event.target instanceof Element) ||
        event.target.closest(".composer-input, textarea, [data-composer-draft-input]") === null ||
        !sameChord(chord, chordFromEvent(event, isApplePlatform()))
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) shortcut.current();
    };
    element.addEventListener("keydown", onKeyDown, true);
    return () => element.removeEventListener("keydown", onKeyDown, true);
  }, [chord, keybindings, surface]);

  // On New thread the stash's move is Save draft: the draft is kept in the
  // sidebar's Saved drafts and the composer is the next draft at once.
  const newThread = binding.newThreadDraft;
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const save = {
    about: "draft" as const,
    label: "Save draft",
    icon: <Archive size={16} />,
    disabled: !hasContent || stash.busy || binding.unavailable !== undefined,
    onSelect: () => void stash.move(),
  };
  const discardNow = () => {
    void Promise.resolve(binding.prepare(emptyComposerStashDraft(), binding.draft)).then(
      (prepared) => {
        if (prepared.kind === "ready") prepared.apply();
        newThread?.onDiscard();
      },
    );
  };
  // An empty draft is closed without a question; one with words asks first.
  const discard =
    newThread === undefined
      ? undefined
      : {
          about: "draft" as const,
          label: "Discard draft",
          icon: <Trash2 size={16} />,
          disabled: stash.busy,
          onSelect: () => (hasContent ? setConfirmingDiscard(true) : newThread.onDiscard()),
        };
  useRegisterComposerMenuAction("composer-discard-draft", discard);
  const browse = {
    about: "draft" as const,
    label: "Saved drafts",
    icon: <FileStack size={16} />,
    disabled: stash.busy,
    onSelect: () => void stash.open(false),
  };
  const usesAttachMenu = useRegisterComposerMenuAction("composer-stash", save);
  useRegisterComposerMenuAction("composer-saved-drafts", browse);
  const promptLink = usePromptLinkActions(binding);
  const noticeInComposer = useComposerNoticeSink(
    "composer-stash",
    stash.notice === undefined || stash.entries !== undefined
      ? undefined
      : {
          key: "composer-stash",
          text: stash.notice.text,
          tone: stash.notice.tone === "success" ? "neutral" : "warning",
          ...(stash.notice.tone === "success" ? { transient: true } : {}),
        },
  );

  return (
    <>
      {noticeInComposer || stash.entries !== undefined || stash.notice === undefined ? null : (
        <OctantAlert tone={stash.notice.tone} layout="row">
          {stash.notice.text}
        </OctantAlert>
      )}
      {props.draftTools &&
        createPortal(
          <>
            <OctantButton
              aria-label="Saved drafts"
              aria-haspopup="dialog"
              disabled={browse.disabled}
              onClick={browse.onSelect}
              title="Saved drafts"
              type="button"
              size="sm"
              variant="ghost"
            >
              <FileStack aria-hidden="true" size={16} />
              {!hasContent && <span>Saved drafts</span>}
            </OctantButton>
            {hasContent && (
              <OctantButton
                aria-label="Save draft"
                disabled={save.disabled}
                onClick={save.onSelect}
                size="sm"
                title={binding.unavailable ?? "Save draft and clear the composer"}
                type="button"
                variant="secondary"
              >
                <PencilLine aria-hidden="true" size={16} />
                <span>Save draft</span>
              </OctantButton>
            )}
          </>,
          props.draftTools,
        )}
      {usesAttachMenu ? null : (
        <div className="composer-field__attach">
          <OctantMenu
            actions={[
              save,
              browse,
              promptLink.alone,
              promptLink.withProject,
              ...(discard === undefined ? [] : [discard]),
            ]}
            items={[]}
            onValueChange={() => {}}
            selectionMode="action"
            trigger={<Plus size={16} />}
            triggerClassName={octantButtonClassName({ variant: "secondary", size: "icon" })}
            triggerLabel="Draft actions"
            triggerTitle="Draft actions"
            value=""
          />
        </div>
      )}
      {confirmingDiscard ? (
        <OctantConfirmDialog
          confirmLabel="Discard draft"
          destructive
          onCancel={() => setConfirmingDiscard(false)}
          onConfirm={() => {
            setConfirmingDiscard(false);
            discardNow();
          }}
          title="Discard this draft?"
        >
          Its words and attachments are removed from this computer.
        </OctantConfirmDialog>
      ) : null}
      {stash.entries === undefined ? null : (
        <SavedDraftsDialog
          binding={binding}
          entries={stash.entries}
          busy={stash.busy}
          warning={stash.notice?.tone === "warning" ? stash.notice.text : undefined}
          onRestore={stash.move}
          onRemove={stash.remove}
          onClose={stash.close}
        />
      )}
    </>
  );
}
