import type { Node as ProseNode } from "prosemirror-model";
import type { EditorView, NodeView, ViewMutationRecord } from "prosemirror-view";
import { OCTANT_CHECKBOX_CLASS } from "../../ui/base/OctantCheckbox";

/**
 * A list item as the editor draws it. A task's box is the same checkbox the
 * read view draws, in the look's ink and accent, on the first line of the
 * task's text: ticking it ticks the task in the text, and the caret stays
 * where it was.
 */
export class RichTextListItemView implements NodeView {
  readonly dom: HTMLLIElement;
  readonly contentDOM: HTMLElement;
  readonly #box: HTMLInputElement | undefined;
  #node: ProseNode;

  constructor(node: ProseNode, view: EditorView, getPos: () => number | undefined) {
    this.#node = node;
    this.dom = document.createElement("li");
    const checked: unknown = node.attrs["checked"];
    if (checked === null) {
      this.contentDOM = this.dom;
      this.#box = undefined;
      return;
    }
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = `${OCTANT_CHECKBOX_CLASS} rich-text-editor__task-box`;
    box.setAttribute("contenteditable", "false");
    box.setAttribute("aria-label", "Checklist item");
    // The caret stays in the text while the box is ticked.
    box.addEventListener("mousedown", (event) => event.preventDefault());
    box.addEventListener("change", () => {
      const at = getPos();
      const item = at === undefined ? null : view.state.doc.nodeAt(at);
      if (at === undefined || item === null) return;
      view.dispatch(
        view.state.tr.setNodeMarkup(at, undefined, { ...item.attrs, checked: box.checked }),
      );
    });
    this.#box = box;
    this.contentDOM = document.createElement("div");
    this.contentDOM.className = "rich-text-editor__task-text";
    this.dom.append(box, this.contentDOM);
    this.#draw(checked === true);
  }

  update(node: ProseNode): boolean {
    if (node.type !== this.#node.type) return false;
    const checked: unknown = node.attrs["checked"];
    // An item that becomes a task, or a task an item, is drawn afresh.
    if ((checked === null) !== (this.#box === undefined)) return false;
    this.#node = node;
    if (this.#box !== undefined) this.#draw(checked === true);
    return true;
  }

  stopEvent(event: Event): boolean {
    return this.#box !== undefined && event.target === this.#box;
  }

  ignoreMutation(mutation: ViewMutationRecord): boolean {
    return this.#box !== undefined && mutation.target === this.#box;
  }

  #draw(done: boolean): void {
    if (this.#box === undefined) return;
    this.#box.checked = done;
    this.dom.dataset["task"] = done ? "done" : "open";
  }
}
