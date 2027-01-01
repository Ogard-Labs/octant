import type { ViewStyle } from "react-native";
import { radii, type ThemeColors } from "../../../design-system/tokens";
import { withAlpha } from "../../../design-system/tone";
import { transcriptTarget } from "../../ui/transcriptLayout";

/**
 * A message that has not been sent yet, on the phone or in the computer's
 * queue: the sent bubble's own size at the trailing edge, with a
 * fainter fill, so it does not move when it goes.
 */
export function waitingBubble(colors: ThemeColors): ViewStyle {
  return {
    alignSelf: "flex-end",
    maxWidth: "84%",
    minWidth: transcriptTarget,
    minHeight: transcriptTarget,
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radii.bubble,
    backgroundColor: withAlpha(colors.textStrong, 0.05),
  };
}
