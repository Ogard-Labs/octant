import {
  Platform,
  type PressableProps,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { space } from "../../design-system";
import { withAlpha } from "../../design-system/tone";

const android = Platform.OS === "android";

// A touch cannot extend beyond a row's parent, even with hitSlop.
export const transcriptTarget = android ? 48 : 44;

/** Short thinking and tool summaries share a line. Open panels and prose take a full line. */
export const activityLine = {
  width: "100%",
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "center",
  columnGap: space.md,
  rowGap: space.xs,
} as const;

/** What a transcript row shows under a finger: a ripple on Android, a dimmed row elsewhere. */
export function pressFeedback(
  ink: string,
  style: StyleProp<ViewStyle>,
): Pick<PressableProps, "android_ripple" | "style"> {
  return android
    ? { android_ripple: { color: withAlpha(ink, 0.16), foreground: true }, style }
    : {
        style: ({ pressed }: PressableStateCallbackType) => [
          style,
          pressed ? { opacity: 0.6 } : null,
        ],
      };
}
