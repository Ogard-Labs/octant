import { View } from "react-native";
import type { MobileInboxRow } from "@octant/client-runtime";
import { GroupHeading } from "../ui/GroupHeading";
import { ThreadRow } from "./ThreadRow";

/**
 * Threads on the page itself, under the page's group heading. A group that
 * folds shows its count, open or closed.
 */
export function ThreadGroup(props: {
  /** Absent where the rows need no heading: the list's first group. */
  readonly label?: string | undefined;
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly onOpen: (row: MobileInboxRow) => void;
  readonly folded?: boolean;
  readonly onToggle?: (() => void) | undefined;
  readonly selectedKey?: string | undefined;
  readonly inset?: boolean | undefined;
  /** False where the whole page's threads run on one computer. */
  readonly namesComputer?: boolean | undefined;
  readonly testID?: string;
  /** A row's action took, for a list that holds rows of its own. */
  readonly onChanged?: (() => void) | undefined;
}) {
  const { label, onToggle, rows } = props;
  const folded = props.folded === true;
  return (
    <View testID={props.testID}>
      {label === undefined ? null : (
        <GroupHeading
          count={onToggle === undefined ? undefined : rows.length}
          folded={folded}
          inset={props.inset}
          label={label}
          onToggle={onToggle}
          testID={
            onToggle === undefined || props.testID === undefined
              ? undefined
              : `${props.testID}-toggle`
          }
        />
      )}
      {folded
        ? null
        : rows.map((row, index) => {
            const key = `${row.hostId}:${row.mode}:${row.threadId}`;
            const next = rows[index + 1];
            const nextKey =
              next === undefined ? undefined : `${next.hostId}:${next.mode}:${next.threadId}`;
            const nextSelected = props.selectedKey !== undefined && nextKey === props.selectedKey;
            return (
              <ThreadRow
                inset={props.inset}
                key={key}
                last={index === rows.length - 1 || nextSelected}
                namesComputer={props.namesComputer}
                onChanged={props.onChanged}
                onOpen={props.onOpen}
                row={row}
                selected={props.selectedKey !== undefined && props.selectedKey === key}
              />
            );
          })}
    </View>
  );
}
