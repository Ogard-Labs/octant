import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { OctantInput } from "../ui/base/OctantInput";

/**
 * Closes the field and puts the focus on what is drawn in its place. The field
 * goes away with the focus in it, which would leave the keyboard at the top of
 * the page instead of on the row that was just named.
 */
function closeOntoRow(field: HTMLElement, close: () => void): void {
  const places: { readonly parent: HTMLElement; readonly index: number }[] = [];
  for (let node = field; node.parentElement !== null; node = node.parentElement)
    places.push({
      parent: node.parentElement,
      index: [...node.parentElement.children].indexOf(node),
    });
  flushSync(close);
  if (field.isConnected) return;
  // Some lists replace the field alone, others the box that holds it.
  const place = places.find(({ parent }) => parent.isConnected);
  const drawn = place?.parent.children[place.index];
  const row = drawn?.matches("button") ? drawn : drawn?.querySelector("button");
  if (row instanceof HTMLElement) row.focus();
}

/**
 * The rename field for one thread.
 *
 * Enter commits and Escape abandons, and a blank title is abandoned rather than
 * committed — a thread with no name is harder to find than one still carrying
 * the name Octant gave it.
 *
 * Both thread lists rename in place, so the field lives beside the rows rather
 * than inside either one of them. After either key the focus is on the row
 * again; a press elsewhere commits and keeps the focus where it was pressed.
 */
export function ThreadRenameField(props: {
  readonly label?: string;
  readonly title: string;
  readonly onRename: (title: string) => void;
  readonly onCancel: () => void;
}) {
  const [value, setValue] = useState(props.title);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.select();
  }, []);
  const commit = (): void => {
    const next = value.trim();
    if (next === "" || next === props.title) {
      props.onCancel();
      return;
    }
    props.onRename(next);
  };
  return (
    <OctantInput
      aria-label={props.label ?? "Rename thread"}
      autoFocus
      className="sidebar-navigation__thread-rename"
      onBlur={commit}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          closeOntoRow(event.currentTarget, commit);
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          closeOntoRow(event.currentTarget, props.onCancel);
        }
      }}
      ref={inputRef}
      value={value}
    />
  );
}
