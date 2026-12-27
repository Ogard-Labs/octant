import { Platform } from "react-native";
import { typography } from "../../design-system";

const ios = Platform.OS === "ios";

/**
 * A pill that opens its own sheet stands in a row with ChoicePills, which iOS
 * draws itself. These give it the same words, chevron and height there.
 */
export const PILL_TEXT = ios
  ? ({ fontSize: typography.detail.fontSize, fontWeight: "500" } as const)
  : { fontSize: typography.body.fontSize };
export const PILL_CHEVRON = ios ? 10 : 14;
export const PILL_HEIGHT = ios ? 32 : 34;
