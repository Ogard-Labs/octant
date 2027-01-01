import { useEffect, useId, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import type { GroupThread, RelatedGroupThread, ThreadGroup } from "./threadGroupStore";
import "../styles/thread-folders.css";

export interface ThreadFolderRelatedDialogProps {
  readonly open: boolean;
  readonly group: Pick<ThreadGroup, "id" | "name">;
  /** A thread without a title is not in the sidebar, and is not offered. */
  readonly titleOf: (thread: GroupThread) => string | undefined;
  readonly onLoadSuggestions: (groupId: string) => Promise<ReadonlyArray<RelatedGroupThread>>;
  readonly onConfirmAdd: (threads: ReadonlyArray<GroupThread>) => void;
  readonly onClose: () => void;
}

export function ThreadFolderRelatedDialog(props: ThreadFolderRelatedDialogProps) {
  const titleId = useId();
  const [loading, setLoading] = useState(true);
  const [suggestions, setSuggestions] = useState<ReadonlyArray<RelatedGroupThread>>([]);
  const [selected, setSelected] = useState<ReadonlySet<RelatedGroupThread>>(new Set());
  // Read once for each opening: a sidebar that refreshes under the dialog
  // must not tick again what the person unticked.
  const load = useRef(props.onLoadSuggestions);
  load.current = props.onLoadSuggestions;

  useEffect(() => {
    if (!props.open) return;
    let cancelled = false;
    setLoading(true);
    void load
      .current(props.group.id)
      .then((items) => {
        if (cancelled) return;
        setSuggestions(items);
        setSelected(new Set(items));
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setSuggestions([]);
          setSelected(new Set());
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [props.open, props.group.id]);

  const offered = suggestions.filter((thread) => props.titleOf(thread) !== undefined);
  const chosen = offered.filter((thread) => selected.has(thread));
  const toggleThread = (thread: RelatedGroupThread, checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(thread);
      else next.delete(thread);
      return next;
    });
  };

  return (
    <OctantDialog
      className="thread-folder-dialog"
      label={`Add related threads to ${props.group.name}`}
      labelledBy={titleId}
      onClose={props.onClose}
      open={props.open}
    >
      <OctantDialogHeader
        description="Review the suggested threads before moving them into this group."
        title={`Add related threads · ${props.group.name}`}
        titleId={titleId}
      />

      {loading ? (
        <p className="thread-folders__empty-copy" role="status">
          Finding related threads…
        </p>
      ) : offered.length === 0 ? (
        <p className="thread-folders__empty-copy" role="status">
          No related ungrouped threads found for this group.
        </p>
      ) : (
        <div className="thread-folder-dialog__checklist">
          {offered.map((suggestion) => (
            <label
              className="thread-folder-dialog__check-item"
              key={`${suggestion.mode}:${suggestion.threadId}`}
            >
              <OctantCheckbox
                checked={selected.has(suggestion)}
                onChange={(event) => toggleThread(suggestion, event.target.checked)}
              />
              <span>
                <span>{props.titleOf(suggestion)}</span>
                <span className="thread-folder-dialog__check-meta"> · {suggestion.reason}</span>
              </span>
            </label>
          ))}
        </div>
      )}

      <OctantDialogFooter>
        <OctantButton onClick={props.onClose} type="button" variant="secondary">
          Cancel
        </OctantButton>
        <OctantButton
          disabled={chosen.length === 0}
          onClick={() => props.onConfirmAdd(chosen)}
          type="button"
          variant="solid"
        >
          Add {chosen.length === 0 ? "threads" : String(chosen.length)}
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
