import type { ViewStyle } from "react-native";
import { radii, type ThemeColors } from "../../../design-system";
import { transcriptTarget } from "../../ui/transcriptLayout";

/**
 * A message that has not been sent yet, on the phone or in the computer's
 * queue: the sent bubble's own size at the trailing edge, with a dashed edge
 * and no fill, so it does not move when it goes. The edge takes a point of the
 * sent bubble's 12 by 8 padding.
 */
export function waitingBubble(colors: ThemeColors): ViewStyle {
  return {
    alignSelf: "flex-end",
    maxWidth: "84%",
    minWidth: transcriptTarget,
    minHeight: transcriptTarget,
    justifyContent: "center",
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: radii.bubble,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.hairlineStrong,
  };
}
