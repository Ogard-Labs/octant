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
  | "scrollIndicatorInsets"
  | "style"
> & {
  /** What the screen already leaves at its foot, which the keyboard covers. */
  readonly keyboardOffset: number;
};

/** The rows draw themselves; the list holds only those in view. */
export const transcriptListBasics = {
  estimatedItemSize: 160,
  // Earlier turns put above the reader's place must not move it. The list
  // keeps the first row in view where it was, so it skips the rows that stay
  // above the turns: held on Load earlier, a load showed the top of the new
  // page instead of the turn being read.
  maintainVisibleContentPosition: {
    data: true,
    shouldRestorePosition: (row: TranscriptRow) => row.aboveTurns !== true,
  },
  keyExtractor: (row: TranscriptRow) => row.key,
  recycleItems: false,
  renderItem: ({ item }: { readonly item: TranscriptRow }) => item.node,
} as const;
