import { chordFromEvent, isShadowedKeybinding, sameChord } from "@octant/domain";
import { useContext, useEffect, useId, useRef, useState } from "react";
import { useKeybindings } from "../keybindings/useKeybindings";
import { isApplePlatform } from "../platform";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantMenu } from "../ui/base/OctantMenu";
import { Archive, Plus, Trash2 } from "../ui/icons";
import {
  composerStashRecoveryKey,
  emptyComposerStashDraft,
  hasComposerStashContent,
} from "./composerStashDraft";
import { planComposerStashRestore } from "./composerStashRestore";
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
    />
  );
}

function BoundComposerStashActions(
  props: ComposerStashControlsProps & Pick<ComposerStashScope, "reconcilePurges">,
) {
  const { binding, surface } = props;
  const stashTitleId = useId();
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
  // sidebar's Drafts and the composer is the next draft at once.
  const newThread = binding.newThreadDraft;
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  useEffect(() => {
    if (newThread === undefined) return;
    newThread.save.current = () => void stash.move();
    return () => {
      newThread.save.current = undefined;
    };
  });
  const save = {
    label: newThread === undefined ? "Stash draft" : "Save draft",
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
          label: "Discard draft",
          icon: <Trash2 size={16} />,
          disabled: stash.busy,
          onSelect: () => (hasContent ? setConfirmingDiscard(true) : newThread.onDiscard()),
        };
  useRegisterComposerMenuAction("composer-discard-draft", discard);
  const browse = {
    label: "Saved drafts",
    icon: <Archive size={16} />,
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
          text:
            newThread !== undefined && stash.notice.text === "Draft stashed"
              ? "Draft saved. It waits in the sidebar's Drafts."
              : stash.notice.text,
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
            triggerLabel="Draft actions"
            triggerTitle="Draft actions"
            value=""
          />
        </div>
      )}
      {confirmingDiscard ? (
        <OctantConfirmDialog
          confirmLabel="Discard"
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
        <OctantDialog label="Saved drafts" labelledBy={stashTitleId} onClose={stash.close} open>
          <h2 className="octant-dialog__title" id={stashTitleId}>
            Saved drafts
          </h2>
          {stash.notice?.tone === "warning" ? (
            <OctantAlert tone="warning" layout="row">
              {stash.notice.text}
            </OctantAlert>
          ) : null}
          {stash.entries.length === 0 ? (
            <p>Drafts you stash on this computer appear here.</p>
          ) : (
            <ul className="composer-stash-list">
              {stash.entries.map((entry) => {
                const availability = planComposerStashRestore(
                  entry.source,
                  binding.target,
                  binding.draft,
                  entry.draft,
                );
                const text = entry.draft.text.trim().replace(/\s+/g, " ");
                const label =
                  text.length > 0
                    ? text.slice(0, 120)
                    : (entry.draft.files[0]?.name ?? "Draft with selected context");
                return (
                  <li className="composer-stash-list__entry" key={entry.id}>
                    <div>
                      <div>{label}</div>
                      <small>
                        {entry.source.mode === "chat"
                          ? "Chat"
                          : entry.source.mode === "work"
                            ? "Work"
                            : "Code"}
                        {entry.draft.files.length > 0
                          ? ` · ${entry.draft.files.length} attachment${entry.draft.files.length === 1 ? "" : "s"}`
                          : ""}
                      </small>
                      {availability.kind === "refused" ? <p>{availability.reason}</p> : null}
                    </div>
                    <OctantButton
                      type="button"
                      size="sm"
                      disabled={stash.busy || availability.kind === "refused"}
                      onClick={() => void stash.move(entry)}
                    >
                      Restore
                    </OctantButton>
                    <OctantButton
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove saved draft ${label}`}
                      disabled={stash.busy}
                      onClick={() => void stash.remove(entry)}
                    >
                      <Trash2 size={16} />
                    </OctantButton>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="octant-dialog__actions">
            <OctantButton type="button" variant="outline" onClick={stash.close}>
              Close
            </OctantButton>
          </div>
        </OctantDialog>
      )}
    </>
  );
}
