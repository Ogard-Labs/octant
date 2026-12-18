import { useEffect, useId, useRef, useState } from "react";
import { Plus, X } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";

export interface ArtifactTagsProps {
  readonly tags: ReadonlyArray<string>;
  /** Begins adding a tag; absent when this surface cannot change tags. */
  readonly onAdd?: (tag: string) => void;
  readonly onRemove?: (tag: string) => void;
  /** The row's add control is a quiet text button; the card's sits in a chip row. */
  readonly variant?: "card" | "row";
  /**
   * Whether the tag field is open, when a control outside the chips opens it
   * (the card's menu). The chips then draw no add control of their own.
   */
  readonly adding?: boolean;
  readonly onAddingChange?: (adding: boolean) => void;
}

/**
 * The tags one artifact carries, and the way to change them.
 *
 * A tag is the person's own label, so it reads as a chip with its own remove
 * control rather than as a fact of the artifact: removing one is undoable by
 * typing it again, which is also why there is no confirmation.
 */
export function ArtifactTags(props: ArtifactTagsProps) {
  const [addingHere, setAddingHere] = useState(false);
  const adding = props.adding ?? addingHere;
  const setAdding = (next: boolean) => {
    if (props.onAddingChange === undefined) setAddingHere(next);
    else props.onAddingChange(next);
  };
  const [draft, setDraft] = useState("");
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);
  const canChange = props.onAdd !== undefined || props.onRemove !== undefined;

  useEffect(() => {
    if (adding) {
      inputRef.current?.focus();
    } else if (restoreFocusRef.current) {
      restoreFocusRef.current = false;
      addButtonRef.current?.focus();
    }
  }, [adding]);

  const submit = () => {
    const tag = draft.trim();
    setDraft("");
    setAdding(false);
    if (tag !== "") props.onAdd?.(tag);
  };

  if (props.tags.length === 0 && !canChange) return null;
  // Opened from outside, the chips have no add control; with no tags and the
  // field closed there is nothing to draw.
  if (props.onAddingChange !== undefined && props.tags.length === 0 && !adding) return null;

  return (
    <span className="artifact-tags">
      {props.tags.map((tag) => (
        <span className="artifact-tags__chip" key={tag}>
          {tag}
          {props.onRemove === undefined ? null : (
            <OctantButton
              aria-label={`Remove tag ${tag}`}
              className="artifact-tags__chip-remove"
              onClick={() => props.onRemove?.(tag)}
              size="sm"
              type="button"
              variant="bare"
            >
              <X aria-hidden="true" size={12} />
            </OctantButton>
          )}
        </span>
      ))}
      {props.onAdd === undefined ? null : adding ? (
        <span className="artifact-tags__add">
          <label className="sr-only" htmlFor={inputId}>
            Tag name
          </label>
          <OctantInput
            className="artifact-tags__input"
            id={inputId}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") submit();
              if (event.key === "Escape") {
                setDraft("");
                restoreFocusRef.current = true;
                setAdding(false);
              }
            }}
            placeholder="Tag name"
            ref={inputRef}
            type="text"
            unstyled
            value={draft}
          />
          <OctantButton onClick={submit} size="sm" type="button" variant="ghost">
            Add
          </OctantButton>
        </span>
      ) : props.onAddingChange !== undefined ? null : (
        <OctantButton
          className="artifact-tags__chip-add"
          onClick={() => setAdding(true)}
          ref={addButtonRef}
          size="sm"
          type="button"
          variant="ghost"
        >
          <Plus aria-hidden="true" size={16} />
          Tag
        </OctantButton>
      )}
    </span>
  );
}
