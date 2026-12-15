import { Platform } from "react-native";
import { space } from "../../design-system";

// A touch cannot extend beyond a row's parent, even with hitSlop.
export const transcriptTarget = Platform.OS === "android" ? 48 : 44;

/** Short thinking and tool summaries share a line. Open panels and prose take a full line. */
export const activityLine = {
  width: "100%",
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "center",
  columnGap: space.md,
  rowGap: space.xs,
} as const;
