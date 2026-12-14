import type { LegendListProps, LegendListRef } from "@legendapp/list/react-native";
import type { TranscriptRow } from "./ThreadTranscript";

export type TranscriptListRef = LegendListRef;

export type TranscriptListProps = Pick<
  LegendListProps<TranscriptRow>,
  | "alignItemsAtEnd"
  | "contentContainerStyle"
  | "data"
  | "initialScrollAtEnd"
  | "ListFooterComponent"
  | "ListHeaderComponent"
  | "maintainScrollAtEnd"
  | "onScroll"
  | "scrollEnabled"
  | "style"
> & {
  /** What the screen already leaves at its foot, which the keyboard covers. */
  readonly keyboardOffset: number;
};

/** The rows draw themselves; the list holds only those in view. */
export const transcriptListBasics = {
  estimatedItemSize: 160,
  // Earlier turns put above the reader's place must not move it.
  maintainVisibleContentPosition: { data: true },
  keyExtractor: (row: TranscriptRow) => row.key,
  recycleItems: false,
  renderItem: ({ item }: { readonly item: TranscriptRow }) => item.node,
} as const;
