import { useEffect, useId, useState } from "react";
import type { ThreadFolder, ThreadFolderRelatedSuggestion } from "@octant/contracts/thread-folders";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialog } from "../ui/base/OctantDialog";
import "../styles/thread-folders.css";

export interface ThreadFolderRelatedDialogProps {
  readonly open: boolean;
  readonly folder: ThreadFolder;
  readonly threadTitleById: ReadonlyMap<string, string>;
  readonly onLoadSuggestions: () => Promise<ReadonlyArray<ThreadFolderRelatedSuggestion>>;
  readonly onConfirmAdd: (threadIds: ReadonlyArray<string>) => void;
  readonly onClose: () => void;
}

export function ThreadFolderRelatedDialog(props: ThreadFolderRelatedDialogProps) {
  const titleId = useId();
  const [loading, setLoading] = useState(true);
  const [suggestions, setSuggestions] = useState<ReadonlyArray<ThreadFolderRelatedSuggestion>>([]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (!props.open) return;
    let cancelled = false;
    setLoading(true);
    void props
      .onLoadSuggestions()
      .then((items) => {
        if (cancelled) return;
        setSuggestions(items);
        setSelected(new Set(items.map((item) => item.threadId)));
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
  }, [props.open, props.onLoadSuggestions]);

  const toggleThread = (threadId: string, checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(threadId);
      else next.delete(threadId);
      return next;
    });
  };

  return (
    <OctantDialog
      className="thread-folder-dialog"
      label={`Add related threads to ${props.folder.name}`}
      labelledBy={titleId}
      onClose={props.onClose}
      open={props.open}
    >
      <div className="thread-folder-dialog__header">
        <h2 className="thread-folder-dialog__title" id={titleId}>
          Add related threads · {props.folder.name}
        </h2>
        <p className="thread-folder-dialog__description">
          Review suggested unfiled threads before moving them into this folder.
        </p>
      </div>

      {loading ? (
        <p className="thread-folders__empty-copy" role="status">
          Finding related threads…
        </p>
      ) : suggestions.length === 0 ? (
        <p className="thread-folders__empty-copy" role="status">
          No related unfiled threads found for this folder.
        </p>
      ) : (
        <div className="thread-folder-dialog__checklist">
          {suggestions.map((suggestion) => (
            <label className="thread-folder-dialog__check-item" key={suggestion.threadId}>
              <OctantCheckbox
                checked={selected.has(suggestion.threadId)}
                onChange={(event) => toggleThread(suggestion.threadId, event.target.checked)}
              />
              <span>
                <span>{props.threadTitleById.get(suggestion.threadId) ?? suggestion.threadId}</span>
                <span className="thread-folder-dialog__check-meta"> · {suggestion.reason}</span>
              </span>
            </label>
          ))}
        </div>
      )}

      <div className="thread-folder-dialog__footer">
        <OctantButton onClick={props.onClose} type="button" variant="secondary">
          Cancel
        </OctantButton>
        <OctantButton
          disabled={selected.size === 0}
          onClick={() => props.onConfirmAdd([...selected])}
          type="button"
          variant="solid"
        >
          Add {selected.size === 0 ? "threads" : String(selected.size)}
        </OctantButton>
      </div>
    </OctantDialog>
  );
}
