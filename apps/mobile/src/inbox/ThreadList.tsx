import { useCallback, type ReactElement } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { LegendList } from "@legendapp/list/react-native";
import type { MobileInboxRow } from "@octant/client-runtime";
import { GroupHeading } from "../ui/GroupHeading";
import { ThreadRow } from "./ThreadRow";
import type { ThreadListItem } from "./threadArrangement";
import type { useKeptListScroll } from "../navigation/placeListState";

/**
 * Threads, grouped or not, drawn by the virtualized list: with thousands of
 * active threads a list that mounts every row holds a swipe handler, an icon
 * subscription and an outbox lookup for each. What stands above the rows (the
 * pills, notices and search hits) is the list's header.
 */
export function ThreadList(props: {
  readonly items: ReadonlyArray<ThreadListItem>;
  readonly onOpen: (row: MobileInboxRow) => void;
  readonly onToggleGroup?: ((groupId: string) => void) | undefined;
  readonly selectedKey?: string | undefined;
  readonly inset?: boolean | undefined;
  readonly header?: ReactElement | undefined;
  readonly footer?: ReactElement | undefined;
  readonly contentContainerStyle?: StyleProp<ViewStyle> | undefined;
  readonly scroll?: ReturnType<typeof useKeptListScroll> | undefined;
  readonly testID?: string | undefined;
}) {
  const { inset, onOpen, onToggleGroup, selectedKey } = props;
  const renderItem = useCallback(
    ({ item }: { readonly item: ThreadListItem }) =>
      item.kind === "heading" ? (
        <GroupHeading
          folded={item.folded}
          inset={inset}
          label={item.label}
          onToggle={
            item.foldable && onToggleGroup !== undefined
              ? () => onToggleGroup(item.groupId)
              : undefined
          }
          testID={item.foldable ? `mobile-home-group-${item.groupId}-toggle` : undefined}
        />
      ) : (
        <ThreadRow
          inset={inset}
          last={item.last}
          onOpen={onOpen}
          row={item.row}
          selected={selectedKey !== undefined && selectedKey === item.key}
        />
      ),
    [inset, onOpen, onToggleGroup, selectedKey],
  );
  return (
    <LegendList
      {...props.scroll}
      contentContainerStyle={props.contentContainerStyle}
      contentInsetAdjustmentBehavior="automatic"
      data={props.items}
      // Rows hold swipe and menu state, so a row is never reused for another thread.
      recycleItems={false}
      estimatedItemSize={64}
      extraData={selectedKey}
      getItemType={(item) => item.kind}
      keyboardDismissMode="on-drag"
      keyExtractor={(item) => item.key}
      ListFooterComponent={props.footer}
      ListHeaderComponent={props.header}
      renderItem={renderItem}
      testID={props.testID}
    />
  );
}
