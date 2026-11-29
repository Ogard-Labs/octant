// Android Material 3 theme and predictive back wiring: ensures the generated
// Android app uses `Theme.Material3.DayNight.NoActionBar` (so native dialogs,
// top app bars, and system surfaces draw in Material 3 light/dark) and opts in
// to Android 13+ predictive back (`android:enableOnBackInvokedCallback="true"`).

import { withAndroidManifest, withAndroidStyles, type ConfigPlugin } from "expo/config-plugins";

export const MATERIAL3_APP_THEME_PARENT = "Theme.Material3.DayNight.NoActionBar";

const withMaterial3Theme: ConfigPlugin = (config) =>
  withAndroidStyles(config, (mod) => {
    const styles = mod.modResults.resources.style ?? [];
    const appTheme = styles.find((entry) => entry.$?.name === "AppTheme");
    if (appTheme !== undefined) {
      appTheme.$.parent = MATERIAL3_APP_THEME_PARENT;
    }
    return mod;
  });

const withPredictiveBackManifest: ConfigPlugin = (config) =>
  withAndroidManifest(config, (mod) => {
    const application = mod.modResults.manifest.application?.[0];
    if (application === undefined) return mod;
    const attrs = application.$ as Record<string, string>;
    attrs["android:enableOnBackInvokedCallback"] = "true";
    return mod;
  });

const withOctantAndroidMaterial: ConfigPlugin = (config) =>
  withPredictiveBackManifest(withMaterial3Theme(config));

export default withOctantAndroidMaterial;
