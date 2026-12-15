import { forwardRef } from "react";
import { Platform } from "react-native";
import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import {
  transcriptListBasics,
  type TranscriptListProps,
  type TranscriptListRef,
} from "./transcriptListShape";

/**
 * The transcript follows the keyboard as a chat does: dragging the messages
 * pulls the keyboard down with the finger, and the newest message stays above
 * the composer while it opens, closes or is dragged.
 */
export const TranscriptList = forwardRef<TranscriptListRef, TranscriptListProps>(
  function TranscriptList({ keyboardOffset, ...props }, ref) {
    return (
      <KeyboardAwareLegendList
        ref={ref}
        {...transcriptListBasics}
        // Android's scroll view has no interactive dismissal; a drag closes it.
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        // Lift new turns with the composer. Keep an earlier turn where the
        // reader left it when they bring up the keyboard to reply.
        keyboardLiftBehavior="whenAtEnd"
        keyboardOffset={keyboardOffset}
        keyboardShouldPersistTaps="handled"
        testID="mobile-thread-transcript"
        {...props}
      />
    );
  },
);
