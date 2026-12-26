import { I18nManager, Platform, Settings } from "react-native";

/** The phone's languages in the person's order, as far as the system tells an app. */
export function phoneLanguages(): ReadonlyArray<string> {
  if (Platform.OS === "ios") {
    // Holds the language chosen for Octant alone in the phone's Settings first.
    const listed: unknown = Settings.get("AppleLanguages");
    if (Array.isArray(listed)) {
      return listed.filter((tag): tag is string => typeof tag === "string");
    }
  }
  const tag = I18nManager.getConstants().localeIdentifier;
  return typeof tag === "string" && tag !== "" ? [tag] : [];
}
