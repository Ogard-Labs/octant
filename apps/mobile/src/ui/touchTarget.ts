import { Platform } from "react-native";

// Keep a full touch target even when the visible icon or label is smaller.
export const MIN_TAP_TARGET = Platform.OS === "android" ? 48 : 44;
