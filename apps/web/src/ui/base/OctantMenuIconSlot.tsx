import type { ReactNode } from "react";
import { menuIconColumn } from "../shadcn/menu-row";

/**
 * One icon column. A menu where some rows carry an icon reserves the column on
 * the rest so the words stand on one edge; the adapters do it for their own
 * items, and a hand-built menu that mixes the two puts this first in each row,
 * with the row's icon inside it or with none.
 */
export function OctantMenuIconSlot(props: { readonly children?: ReactNode }) {
  return (
    <span aria-hidden="true" className={menuIconColumn} data-slot="menu-icon-slot">
      {props.children}
    </span>
  );
}
