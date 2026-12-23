import { forwardRef } from "react";
import { LegendList } from "@legendapp/list/react-native";
import {
  transcriptListBasics,
  type TranscriptListProps,
  type TranscriptListRef,
} from "./transcriptListShape";

/**
 * A browser moves its own page for its keyboard, so the list is the plain one
 * there, and its scroll bar takes no insets.
 */
export const TranscriptList = forwardRef<TranscriptListRef, TranscriptListProps>(
  function TranscriptList(
    { keyboardOffset: _keyboardOffset, scrollIndicatorInsets: _scrollIndicatorInsets, ...props },
    ref,
  ) {
    return <LegendList ref={ref} {...transcriptListBasics} {...props} />;
  },
);
