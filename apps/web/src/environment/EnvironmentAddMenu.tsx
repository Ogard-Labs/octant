import type { ReactNode } from "react";
import { OctantMenu } from "../ui/base/OctantMenu";
import { Plus } from "../ui/icons";
import { EnvironmentTile } from "./EnvironmentGroup";

export interface EnvironmentAddItem {
  readonly value: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly run: () => void;
}

/**
 * What a person can add to the thread, behind one row at the panel's foot. A
 * thread with no automation, goal or issue once kept an empty row for each,
 * only to hold its plus.
 */
export function EnvironmentAddMenu(props: { readonly items: ReadonlyArray<EnvironmentAddItem> }) {
  if (props.items.length === 0) return null;
  return (
    <OctantMenu
      items={props.items.map(({ value, label, icon }) => ({ value, label, icon }))}
      onValueChange={(value) => props.items.find((item) => item.value === value)?.run()}
      selectionMode="action"
      trigger={
        <>
          <EnvironmentTile icon={Plus} />
          <span className="environment-row__title">Add…</span>
        </>
      }
      triggerClassName="environment-row environment-link"
      triggerLabel="Add to this thread"
      value=""
    />
  );
}
