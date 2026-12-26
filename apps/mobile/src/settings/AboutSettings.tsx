import Constants from "expo-constants";
import { Linking, Platform } from "react-native";
import { ListRow, ListSection } from "../ui/NativeChrome";

const GUIDE = "https://octant.sh/docs/use/phone";

/** The version, with the store's build number where the installed app has one. */
export function appVersion(): string {
  const version = Constants.expoConfig?.version ?? "Unknown";
  const build =
    Platform.OS === "ios"
      ? Constants.platform?.ios?.buildNumber
      : Constants.platform?.android?.versionCode;
  return build === undefined || build === null ? version : `${version} (${build})`;
}

export function AboutSettings() {
  return (
    <ListSection footer="Say this version when you report a problem.">
      <ListRow label="Version" testID="mobile-about-version" value={appVersion()} />
      <ListRow
        accessibilityLabel="Phone guide, opens in your browser"
        label="Phone guide"
        last
        onPress={() => void Linking.openURL(GUIDE).catch(() => undefined)}
        testID="mobile-about-guide"
      />
    </ListSection>
  );
}
