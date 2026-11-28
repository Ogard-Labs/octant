// Static Android launcher shortcuts (`res/xml/shortcuts.xml`) for Home Screen
// quick actions: New chat and Inbox. Each opens Octant via `octant://` behind
// the normal vault/session gate with zero auto-send or mutating action.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withAndroidManifest, withDangerousMod, type ConfigPlugin } from "expo/config-plugins";

export const ANDROID_SHORTCUTS_RESOURCE_NAME = "shortcuts";

export function androidShortcutsXml(androidPackage: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">
  <shortcut
    android:shortcutId="new_chat"
    android:enabled="true"
    android:shortcutShortLabel="@string/octant_shortcut_new_chat"
    android:shortcutLongLabel="@string/octant_shortcut_new_chat">
    <intent
      android:action="android.intent.action.VIEW"
      android:targetPackage="${androidPackage}"
      android:data="octant://new-chat" />
  </shortcut>
  <shortcut
    android:shortcutId="inbox"
    android:enabled="true"
    android:shortcutShortLabel="@string/octant_shortcut_inbox"
    android:shortcutLongLabel="@string/octant_shortcut_inbox">
    <intent
      android:action="android.intent.action.VIEW"
      android:targetPackage="${androidPackage}"
      android:data="octant://inbox" />
  </shortcut>
</shortcuts>
`;
}

export function androidShortcutStringsXml(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<resources>
  <string name="octant_shortcut_new_chat">New chat</string>
  <string name="octant_shortcut_inbox">Inbox</string>
</resources>
`;
}

const withAndroidShortcutFiles: ConfigPlugin = (config) => {
  const androidPackage = config.android?.package ?? "app.octant.mobile";
  return withDangerousMod(config, [
    "android",
    async (mod) => {
      const resDir = join(mod.modRequest.platformProjectRoot, "app", "src", "main", "res");
      const xmlDir = join(resDir, "xml");
      const valuesDir = join(resDir, "values");
      mkdirSync(xmlDir, { recursive: true });
      mkdirSync(valuesDir, { recursive: true });
      writeFileSync(
        join(xmlDir, `${ANDROID_SHORTCUTS_RESOURCE_NAME}.xml`),
        androidShortcutsXml(androidPackage),
      );
      writeFileSync(join(valuesDir, "octant_shortcuts.xml"), androidShortcutStringsXml());
      return mod;
    },
  ]);
};

const withAndroidShortcutManifest: ConfigPlugin = (config) =>
  withAndroidManifest(config, (mod) => {
    const application = mod.modResults.manifest.application?.[0];
    const activities = application?.activity;
    if (!Array.isArray(activities)) return mod;
    const launcher = activities.find((activity) =>
      activity["intent-filter"]?.some(
        (filter) =>
          filter.action?.some(
            (action) => action.$["android:name"] === "android.intent.action.MAIN",
          ) &&
          filter.category?.some(
            (category) => category.$["android:name"] === "android.intent.category.LAUNCHER",
          ),
      ),
    );
    if (launcher === undefined) return mod;
    type ShortcutMetaData = {
      readonly $: {
        readonly "android:name": string;
        readonly "android:resource": string;
      };
    };
    const launcherWithMeta = launcher as typeof launcher & {
      "meta-data"?: ShortcutMetaData[];
    };
    launcherWithMeta["meta-data"] ??= [];
    const existing = launcherWithMeta["meta-data"].find(
      (entry) => entry.$["android:name"] === "android.app.shortcuts",
    );
    if (existing === undefined) {
      launcherWithMeta["meta-data"].push({
        $: {
          "android:name": "android.app.shortcuts",
          "android:resource": `@xml/${ANDROID_SHORTCUTS_RESOURCE_NAME}`,
        },
      });
    }
    return mod;
  });

const withOctantQuickActions: ConfigPlugin = (config) =>
  withAndroidShortcutManifest(withAndroidShortcutFiles(config));

export default withOctantQuickActions;
