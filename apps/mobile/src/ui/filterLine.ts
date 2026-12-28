import { Platform } from "react-native";
import { space, typography } from "../../design-system";
import { SIDEBAR_ROW } from "./sidebarRow";

const ios = Platform.OS === "ios";

/** The words, chevron and touch height every filter in a list's filter line has. */
export const FILTER_WORD = {
  text: { fontSize: typography.detail.fontSize, fontWeight: "500" },
  chevron: ios ? 10 : 14,
  gap: 5,
  height: Platform.OS === "android" ? 48 : 44,
  maxWidth: 200,
} as const;

/** A filter line's own spacing: words apart, on the list's edge. */
export function filterLine(embedded: boolean) {
  return {
    gap: space.md,
    paddingHorizontal: embedded ? SIDEBAR_ROW.edge : space.md,
  } as const;
}
