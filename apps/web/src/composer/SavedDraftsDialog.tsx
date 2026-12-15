import { useId, useRef, useState } from "react";
import { absoluteTimeFormatter, relativeTimeLabel } from "../lib/relativeTime";
import { useMinuteTick } from "../polling/useMinuteTick";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantInput } from "../ui/base/OctantInput";
import { FileStack, Paperclip, Search, Trash2, X } from "../ui/icons";
import { planComposerStashRestore } from "./composerStashRestore";
import type { SavedComposerDraft } from "./composerStashStore";
import type { ComposerStashBinding } from "./useComposerStash";

function preview(entry: SavedComposerDraft, query: string) {
  const { text, files } = entry.draft;
  const words = text.trim().replace(/\s+/g, " ");
  const index = words.toLowerCase().indexOf(query);
  if (index > 32) return "…" + words.slice(index - 20, index + 100);
  if (index >= 0 && words) return words.slice(0, 120);
  const file = files.find((file) => file.name.toLowerCase().includes(query));
  if (file) return file.name;
  if (!entry.source.mode.includes(query)) return undefined;
  return words.slice(0, 120) || files[0]?.name || "Draft with selected context";
}

export function SavedDraftsDialog(props: {
  readonly binding: ComposerStashBinding;
  readonly entries: ReadonlyArray<SavedComposerDraft>;
  readonly busy: boolean;
  readonly warning: string | undefined;
  readonly onRestore: (entry: SavedComposerDraft) => void;
  readonly onRemove: (entry: SavedComposerDraft) => void;
  readonly onClose: () => void;
}) {
  const titleId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState("");
  const [removing, setRemoving] = useState<SavedComposerDraft>();
  const now = useMinuteTick().getTime();
  const query = filter.trim().replace(/\s+/g, " ").toLowerCase();
  const results = props.entries.flatMap((entry) => {
    const label = preview(entry, query);
    if (label === undefined) return [];
    const plan = planComposerStashRestore(
      entry.source,
      props.binding.target,
      props.binding.draft,
      entry.draft,
    );
    const reason = plan.kind === "refused" ? plan.reason : undefined;
    // A matching to-do's original seed is replaced, not appended.
    const add =
      plan.kind === "ready" &&
      (plan.draft.text !== entry.draft.text || props.binding.draft.files.length > 0);
    return [{ entry, label, reason, action: add ? "Add to draft" : "Restore" }];
  });
  return (
    <OctantDialog
      className="saved-drafts"
      label="Saved drafts"
      labelledBy={titleId}
      initialFocus={input}
      onClose={props.onClose}
      open
    >
      <div className="saved-drafts__header">
        <h2 className="octant-dialog__title" id={titleId}>
          Saved drafts
        </h2>
        <OctantIconButton label="Close" onClick={props.onClose} type="button">
          <X size={16} />
        </OctantIconButton>
      </div>
      {props.warning && (
        <OctantAlert tone="warning" layout="row">
          {props.warning}
        </OctantAlert>
      )}
      {props.entries.length === 0 ? (
        <p className="saved-drafts__empty">
          Save a message before sending it to keep it here on this device.
        </p>
      ) : (
        <>
          <div className="saved-drafts__search">
            <Search aria-hidden="true" size={16} />
            <OctantInput
              type="search"
              aria-label="Search drafts"
              placeholder="Search drafts…"
              ref={input}
              value={filter}
              onChange={(e) => setFilter(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape" && filter) {
                  e.preventDefault();
                  e.stopPropagation();
                  setFilter("");
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  const [only] = results;
                  if (!e.repeat && !props.busy && results.length === 1 && only && !only.reason)
                    props.onRestore(only.entry);
                } else if (e.key === "ArrowDown") {
                  e.preventDefault();
                  e.currentTarget
                    .closest(".saved-drafts")
                    ?.querySelector<HTMLButtonElement>(".saved-drafts__open:enabled")
                    ?.focus();
                }
              }}
            />
          </div>
          {results.length === 0 ? (
            <p role="status" className="saved-drafts__empty">
              No matching drafts
            </p>
          ) : (
            <ul className="saved-drafts__list">
              {results.map(({ entry, label, reason, action }) => {
                const id = titleId + entry.id;
                const count = entry.draft.files.length;
                return (
                  <li key={entry.id}>
                    <OctantButton
                      type="button"
                      variant="bare"
                      className="saved-drafts__open"
                      aria-label={action}
                      aria-describedby={id}
                      disabled={props.busy || reason !== undefined}
                      onClick={() => props.onRestore(entry)}
                    >
                      <span id={id} className="saved-drafts__copy">
                        <span className="saved-drafts__preview">{label}</span>
                        <span className="saved-drafts__details">
                          {{ chat: "Chat", work: "Work", code: "Code" }[entry.source.mode]}
                          {entry.savedAt > 0 && (
                            <span title={absoluteTimeFormatter.format(entry.savedAt)}>
                              {" "}
                              · {relativeTimeLabel(new Date(entry.savedAt).toISOString(), now)}
                            </span>
                          )}
                          {count > 0 && (
                            <span>
                              {" "}
                              · <Paperclip aria-hidden="true" size={12} /> {count}{" "}
                              {count === 1 ? "file" : "files"}
                            </span>
                          )}
                        </span>
                        {reason && <span className="saved-drafts__reason">{reason}</span>}
                      </span>
                      {!reason && <span className="saved-drafts__action">{action}</span>}
                    </OctantButton>
                    <OctantIconButton
                      label={`Remove saved draft ${label}`}
                      title="Remove saved draft"
                      disabled={props.busy}
                      type="button"
                      onClick={() => setRemoving(entry)}
                    >
                      <Trash2 size={16} />
                    </OctantIconButton>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="saved-drafts__hint">
            <FileStack aria-hidden="true" size={16} />
            Choosing a draft moves it to the composer without sending.
          </p>
        </>
      )}
      {removing && (
        <OctantConfirmDialog
          title="Remove this saved draft?"
          confirmLabel="Remove"
          destructive
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => {
            props.onRemove(removing);
            setRemoving(undefined);
          }}
        >
          {preview(removing, "")}
        </OctantConfirmDialog>
      )}
    </OctantDialog>
  );
}
