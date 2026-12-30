import { watchScrollFade } from "../ui/scrollFade";

const LABEL = ".folderless-composer__command-group-label";

/**
 * The ref of a list above the message box that fades where it runs on. A list
 * that would end on a group's bare name ends just before it: a name with
 * nothing under it reads as an empty group and not as more to scroll to.
 */
export function commandListRef(list: HTMLElement | null): (() => void) | undefined {
  if (list === null) return undefined;
  return watchScrollFade(list, () => {
    if (list.scrollTop > 0) return;
    list.style.maxHeight = "";
    const view = list.clientHeight;
    if (view === 0 || list.scrollHeight <= view + 1) return;
    const top = list.getBoundingClientRect().top + list.clientTop;
    for (const label of list.querySelectorAll<HTMLElement>(LABEL)) {
      const at = label.getBoundingClientRect().top - top;
      if (at > 0 && at < view && at + 2 * label.offsetHeight > view) {
        list.style.maxHeight = `${String(at + list.offsetHeight - view)}px`;
      }
    }
  });
}
