import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExpoConfig } from "expo/config";
import { AndroidConfig, compileModsAsync } from "expo/config-plugins";
import { describe, expect, it } from "vitest";
import appConfig from "../app.config";
import withOctantPush, {
  NOTIFICATION_SERVICE_TARGET,
  STATUS_APP_GROUP_INFO_KEY,
  STATUS_WIDGET_TARGET,
  extensionEntitlements,
  statusAppGroup,
} from "./withOctantPush";
import withOctantShare from "./withOctantShare";
import withOctantAndroidMaterial, { MATERIAL3_APP_THEME_PARENT } from "./withOctantAndroidMaterial";
import withOctantSiteLoopback from "./withOctantSiteLoopback";
import withOctantQuickActions, {
  androidShortcutStringsXml,
  androidShortcutsXml,
} from "./withOctantQuickActions";

const MINIMAL_PBXPROJ = `// !$*UTF8*$!
{
	archiveVersion = 1;
	classes = {
	};
	objectVersion = 54;
	objects = {

/* Begin PBXBuildFile section */
/* End PBXBuildFile section */

/* Begin PBXFileReference section */
		13B07F961A680F5B00A75B9A /* Octant.app */ = {isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = Octant.app; sourceTree = BUILT_PRODUCTS_DIR; };
		13B07FB61A68108700A75B9A /* Info.plist */ = {isa = PBXFileReference; fileEncoding = 4; lastKnownFileType = text.plist.xml; name = Info.plist; path = Octant/Info.plist; sourceTree = "<group>"; };
/* End PBXFileReference section */

/* Begin PBXFrameworksBuildPhase section */
		13B07F8C1A680F5B00A75B9A /* Frameworks */ = {
			isa = PBXFrameworksBuildPhase;
			buildActionMask = 2147483647;
			files = (
			);
			runOnlyForDeploymentPostprocessing = 0;
		};
/* End PBXFrameworksBuildPhase section */

/* Begin PBXGroup section */
		13B07FAE1A68108700A75B9A /* Octant */ = {
			isa = PBXGroup;
			children = (
				13B07FB61A68108700A75B9A /* Info.plist */,
			);
			name = Octant;
			sourceTree = "<group>";
		};
		832341AE1AAA6A7D00B99B32 /* Products */ = {
			isa = PBXGroup;
			children = (
				13B07F961A680F5B00A75B9A /* Octant.app */,
			);
			name = Products;
			sourceTree = "<group>";
		};
		83CBB9F61A601CBA00E9B192 = {
			isa = PBXGroup;
			children = (
				13B07FAE1A68108700A75B9A /* Octant */,
				832341AE1AAA6A7D00B99B32 /* Products */,
			);
			indentWidth = 2;
			sourceTree = "<group>";
			tabWidth = 2;
		};
/* End PBXGroup section */

/* Begin PBXNativeTarget section */
		13B07F861A680F5B00A75B9A /* Octant */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = 13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "Octant" */;
			buildPhases = (
				13B07F871A680F5B00A75B9A /* Sources */,
				13B07F8C1A680F5B00A75B9A /* Frameworks */,
			);
			buildRules = (
			);
			dependencies = (
			);
			name = Octant;
			productName = Octant;
			productReference = 13B07F961A680F5B00A75B9A /* Octant.app */;
			productType = "com.apple.product-type.application";
		};
/* End PBXNativeTarget section */

/* Begin PBXProject section */
		83CBB9F71A601CBA00E9B192 /* Project object */ = {
			isa = PBXProject;
			attributes = {
				LastUpgradeCheck = 1210;
			};
			buildConfigurationList = 83CBB9FA1A601CBA00E9B192 /* Build configuration list for PBXProject "Octant" */;
			compatibilityVersion = "Xcode 12.0";
			developmentRegion = en;
			hasScannedForEncodings = 0;
			knownRegions = (
				en,
			);
			mainGroup = 83CBB9F61A601CBA00E9B192;
			productRefGroup = 832341AE1AAA6A7D00B99B32 /* Products */;
			projectDirPath = "";
			projectRoot = "";
			targets = (
				13B07F861A680F5B00A75B9A /* Octant */,
			);
		};
/* End PBXProject section */

/* Begin PBXSourcesBuildPhase section */
		13B07F871A680F5B00A75B9A /* Sources */ = {
			isa = PBXSourcesBuildPhase;
			buildActionMask = 2147483647;
			files = (
			);
			runOnlyForDeploymentPostprocessing = 0;
		};
/* End PBXSourcesBuildPhase section */

/* Begin XCBuildConfiguration section */
		13B07F941A680F5B00A75B9A /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				CODE_SIGN_ENTITLEMENTS = Octant/Octant.entitlements;
				CURRENT_PROJECT_VERSION = 1;
				INFOPLIST_FILE = Octant/Info.plist;
				MARKETING_VERSION = 1.0;
				PRODUCT_BUNDLE_IDENTIFIER = "app.octant.mobile";
				PRODUCT_NAME = Octant;
			};
			name = Debug;
		};
		13B07F951A680F5B00A75B9A /* Release */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				CODE_SIGN_ENTITLEMENTS = Octant/Octant.entitlements;
				CURRENT_PROJECT_VERSION = 1;
				INFOPLIST_FILE = Octant/Info.plist;
				MARKETING_VERSION = 1.0;
				PRODUCT_BUNDLE_IDENTIFIER = "app.octant.mobile";
				PRODUCT_NAME = Octant;
			};
			name = Release;
		};
		83CBBA201A601CBA00E9B192 /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				ALWAYS_SEARCH_USER_PATHS = NO;
			};
			name = Debug;
		};
		83CBBA211A601CBA00E9B192 /* Release */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				ALWAYS_SEARCH_USER_PATHS = NO;
			};
			name = Release;
		};
/* End XCBuildConfiguration section */

/* Begin XCConfigurationList section */
		13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "Octant" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				13B07F941A680F5B00A75B9A /* Debug */,
				13B07F951A680F5B00A75B9A /* Release */,
			);
			defaultConfigurationIsVisible = 0;
			defaultConfigurationName = Release;
		};
		83CBB9FA1A601CBA00E9B192 /* Build configuration list for PBXProject "Octant" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				83CBBA201A601CBA00E9B192 /* Debug */,
				83CBBA211A601CBA00E9B192 /* Release */,
			);
			defaultConfigurationIsVisible = 0;
			defaultConfigurationName = Release;
		};
/* End XCConfigurationList section */
	};
	rootObject = 83CBB9F71A601CBA00E9B192 /* Project object */;
}
`;

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Run the iOS plugins, push on, over a minimal generated project; returns its `project.pbxproj`. */
async function prebuildIosProject(tempProject: string): Promise<string> {
  const xcodeprojDir = join(tempProject, "ios", "Octant.xcodeproj");
  mkdirSync(xcodeprojDir, { recursive: true });
  mkdirSync(join(tempProject, "ios", "Octant"), { recursive: true });
  writeFileSync(join(xcodeprojDir, "project.pbxproj"), MINIMAL_PBXPROJ);
  writeFileSync(
    join(tempProject, "ios", "Octant", "Info.plist"),
    '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict/></plist>',
  );
  writeFileSync(
    join(tempProject, "ios", "Octant", "Octant.entitlements"),
    '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict/></plist>',
  );
  writeFileSync(
    join(tempProject, "ios", "Octant", "AppDelegate.swift"),
    "import UIKit\nclass AppDelegate: UIResponder, UIApplicationDelegate {}\n",
  );

  // Copy only the module sources the plugins read into the temporary project.
  for (const file of [
    "modules/octant-push/ios/DirectNotification.swift",
    "modules/octant-push/ios/NotificationKeyVault.swift",
    "modules/octant-push/ios/SealedPushText.swift",
    "modules/octant-push/ios/ShortcutEntry.swift",
    "modules/octant-push/shortcuts/OctantOpenIntent.swift",
    "modules/octant-push/shortcuts/OctantShortcuts.swift",
    "modules/octant-push/ios/WidgetSnapshot.swift",
    "modules/octant-push/ios/UsageWidgetSnapshot.swift",
    "modules/octant-push/ios/AgentActivityAttributes.swift",
    "modules/octant-push/ios/ComputerNames.swift",
    "modules/octant-push/ios/OutsideWords.swift",
    "modules/octant-push/notification-service/NotificationService.swift",
    "modules/octant-push/notification-service/Info.plist",
    "modules/octant-push/status-widget/OctantMark.swift",
    "modules/octant-push/status-widget/OctantStatusWidget.swift",
    "modules/octant-push/status-widget/OctantUsageWidget.swift",
    "modules/octant-push/status-widget/Info.plist",
    "modules/octant-share/share-extension/ShareViewController.swift",
    "modules/octant-share/share-extension/Info.plist",
  ]) {
    mkdirSync(join(tempProject, dirname(file)), { recursive: true });
    writeFileSync(join(tempProject, file), readFileSync(join(mobileRoot, file), "utf8"));
  }

  const configured = withOctantAndroidMaterial(
    withOctantShare(
      withOctantQuickActions(withOctantPush({ ...appConfig } as ExpoConfig, { enabled: true })),
    ),
  );
  expect(configured.android?.predictiveBackGestureEnabled).toBe(true);
  expect(MATERIAL3_APP_THEME_PARENT).toBe("Theme.Material3.DayNight.NoActionBar");
  await compileModsAsync(configured, {
    projectRoot: tempProject,
    platforms: ["ios"],
  });
  return readFileSync(join(xcodeprojDir, "project.pbxproj"), "utf8");
}

function pbxprojSection(pbxproj: string, name: string): string {
  const match = new RegExp(
    `/\\* Begin ${name} section \\*/([\\s\\S]*?)/\\* End ${name} section \\*/`,
  ).exec(pbxproj);
  return match?.[1] ?? "";
}

describe("mobile native extension targets and quick actions", () => {
  it("keeps iOS extension target names distinct from every CocoaPods module name", () => {
    const podModuleNames = new Set([
      "OctantDeviceProtection",
      "OctantNativeUi",
      "OctantPinnedTls",
      "OctantPush",
      "OctantShare",
      "OctantVideoSave",
    ]);
    expect(podModuleNames.has(NOTIFICATION_SERVICE_TARGET)).toBe(false);
    expect(podModuleNames.has(STATUS_WIDGET_TARGET)).toBe(false);
    expect(NOTIFICATION_SERVICE_TARGET).not.toBe(STATUS_WIDGET_TARGET);
  });

  it("keeps the notification keys on this device, for the app and its notification extension alone", () => {
    const module = join(mobileRoot, "modules", "octant-push");
    const vault = readFileSync(join(module, "ios", "NotificationKeyVault.swift"), "utf8");
    // Never restored onto another device, and never synchronised.
    expect(vault).toContain("kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly");
    expect(vault).not.toContain("kSecAttrSynchronizable");
    // Shared through the App Group both are signed with, so no entitlement is added.
    expect(vault).toContain(`"${STATUS_APP_GROUP_INFO_KEY}"`);

    const plugin = readFileSync(join(mobileRoot, "plugins", "withOctantPush.ts"), "utf8");
    const sources = (list: string) =>
      plugin.split(`const ${list} = [`)[1]?.split("] as const")[0] ?? "";
    expect(sources("NOTIFICATION_SHARED_SOURCES")).toContain("ios/NotificationKeyVault.swift");
    expect(sources("WIDGET_SHARED_SOURCES")).not.toContain("NotificationKeyVault");
  });

  it("keeps the iOS extensions' own code free of Keychain calls, credentials, and network calls", () => {
    const entitlements = extensionEntitlements("app.octant.mobile");
    expect(entitlements).toContain(statusAppGroup("app.octant.mobile"));
    expect(entitlements).not.toContain("keychain-access-groups");

    const widgetSource = readFileSync(
      join(mobileRoot, "modules", "octant-push", "status-widget", "OctantStatusWidget.swift"),
      "utf8",
    );
    const snapshotSource = readFileSync(
      join(mobileRoot, "modules", "octant-push", "ios", "WidgetSnapshot.swift"),
      "utf8",
    );
    const nseSource = readFileSync(
      join(
        mobileRoot,
        "modules",
        "octant-push",
        "notification-service",
        "NotificationService.swift",
      ),
      "utf8",
    );
    const usageWidgetSource = readFileSync(
      join(mobileRoot, "modules", "octant-push", "status-widget", "OctantUsageWidget.swift"),
      "utf8",
    );
    const usageSnapshotSource = readFileSync(
      join(mobileRoot, "modules", "octant-push", "ios", "UsageWidgetSnapshot.swift"),
      "utf8",
    );
    const computerNamesSource = readFileSync(
      join(mobileRoot, "modules", "octant-push", "ios", "ComputerNames.swift"),
      "utf8",
    );
    for (const source of [
      widgetSource,
      snapshotSource,
      computerNamesSource,
      nseSource,
      usageWidgetSource,
      usageSnapshotSource,
    ]) {
      const codeOnly = source
        .split("\n")
        .filter((line) => !line.trimStart().startsWith("//"))
        .join("\n");
      expect(codeOnly).not.toContain("URLSession");
      expect(codeOnly).not.toContain("SecItem");
      expect(codeOnly).not.toContain("UserDefaults");
    }
    expect(snapshotSource).toContain("isExcludedFromBackup = true");
    expect(snapshotSource).toContain("Caches");
    expect(usageSnapshotSource).toContain("isExcludedFromBackup = true");
    expect(usageSnapshotSource).toContain("Caches");
  });

  it("gives the usage widget no buttons or actions; a tap only opens the Usage page", () => {
    const usageWidgetSource = readFileSync(
      join(mobileRoot, "modules", "octant-push", "status-widget", "OctantUsageWidget.swift"),
      "utf8",
    )
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("//"))
      .join("\n");
    for (const action of ["Button(", "Link(", "AppIntent", "Toggle("]) {
      expect(usageWidgetSource).not.toContain(action);
    }
    for (const family of ["accessoryInline", "accessoryCircular", "accessoryRectangular"]) {
      expect(usageWidgetSource).toContain("." + family);
    }
    expect(usageWidgetSource).toContain(".privacySensitive()");
    expect([...usageWidgetSource.matchAll(/widgetURL\((.*)\)$/gm)].map((m) => m[1])).toEqual([
      'URL(string: "octant://usage")',
    ]);
  });

  it("keeps Android Usage local and private with a single gated destination", () => {
    const main = join(mobileRoot, "modules/octant-push/android/src/main");
    const manifest = readFileSync(join(main, "AndroidManifest.xml"), "utf8");
    const receiver = manifest.match(
      /<receiver\s+android:name="sh\.octant\.push\.OctantUsageWidget"[\s\S]*?<\/receiver>/,
    )?.[0];
    expect(receiver).toContain('android:exported="false"');
    expect(receiver).toContain('android:resource="@xml/octant_usage_widget"');
    const metadata = readFileSync(join(main, "res/xml/octant_usage_widget.xml"), "utf8");
    expect(metadata).toContain('android:widgetCategory="home_screen"');
    const widget = readFileSync(join(main, "java/sh/octant/push/OctantUsageWidget.kt"), "utf8");
    expect(widget).toContain("context.cacheDir");
    expect(widget).not.toMatch(/HttpURLConnection|NotificationKeyVault|Firebase/);
    expect(widget.match(/setOnClickPendingIntent\(/g)).toHaveLength(1);
    expect(widget).toContain('openOctant(context, "octant://usage")');
  });

  it("declares New thread and Inbox quick actions on iOS and Android with zero mutating actions", () => {
    const iosItems = appConfig.ios?.infoPlist?.UIApplicationShortcutItems as
      | ReadonlyArray<Record<string, unknown>>
      | undefined;
    expect(iosItems).toHaveLength(2);
    expect(iosItems?.map((item) => item.UIApplicationShortcutItemType)).toEqual([
      "octant.quick-action.new-thread",
      "octant.quick-action.inbox",
    ]);
    expect(iosItems?.map((item) => item.UIApplicationShortcutItemTitle)).toEqual([
      "New thread",
      "Inbox",
    ]);

    const xml = androidShortcutsXml("app.octant.mobile");
    expect(xml).toContain('android:data="octant://new-thread"');
    expect(xml).toContain('android:data="octant://inbox"');
    expect(xml).not.toContain("approve");
    expect(xml).not.toContain("send");

    const strings = androidShortcutStringsXml();
    expect(strings).toContain(">New thread<");
    expect(strings).toContain(">Inbox<");
  });

  it("disables automatic Android Firebase registration and analytics on startup", async () => {
    const manifest = await AndroidConfig.Manifest.readAndroidManifestAsync(
      join(mobileRoot, "modules", "octant-push", "android", "src", "main", "AndroidManifest.xml"),
    );
    const metadata = manifest.manifest.application?.[0]?.["meta-data"] ?? [];
    for (const key of [
      "firebase_messaging_auto_init_enabled",
      "firebase_analytics_collection_enabled",
    ]) {
      const entries = metadata.filter((item) => item.$["android:name"] === key);
      expect(entries, key).toHaveLength(1);
      expect(entries[0]?.$["android:value"], key).toBe("false");
    }
  });

  it("schedules and cancels Android stale-deadline redraws with no exact-alarm permission", () => {
    const manifest = readFileSync(
      join(mobileRoot, "modules", "octant-push", "android", "src", "main", "AndroidManifest.xml"),
      "utf8",
    );
    expect(manifest).toContain('android:name="sh.octant.push.OctantLiveStatusRedrawReceiver"');
    expect(manifest).toContain('android:exported="false"');
    expect(manifest).not.toContain("SCHEDULE_EXACT_ALARM");
    expect(manifest).not.toContain("USE_EXACT_ALARM");

    const messaging = readFileSync(
      join(
        mobileRoot,
        "modules",
        "octant-push",
        "android",
        "src",
        "main",
        "java",
        "sh",
        "octant",
        "push",
        "OctantMessagingService.kt",
      ),
      "utf8",
    );
    const receiver = readFileSync(
      join(
        mobileRoot,
        "modules",
        "octant-push",
        "android",
        "src",
        "main",
        "java",
        "sh",
        "octant",
        "push",
        "OctantLiveStatusRedrawReceiver.kt",
      ),
      "utf8",
    );
    expect(messaging).toContain("OctantLiveStatusRedrawReceiver.scheduleOrCancel(");
    expect(messaging).toContain("OctantLiveStatusRedrawReceiver.cancelAlarmAndCache(");
    expect(receiver).toContain("context.cacheDir");
    expect(receiver).toContain("silentRedraw = true");
    expect(receiver).toContain("OctantForgottenHosts.read(context)");
  });

  it("gives each iOS extension the app's version and its own privacy manifest", async () => {
    // App Store Connect warns when an extension's version differs from the
    // app's (ITMS-90473), and checks each extension's binary for APIs that
    // need a stated reason (ITMS-91053). The first archived build showed
    // extensions at 1.0 beside the app's 0.1.0, and no manifest in either.
    const tempProject = mkdtempSync(join(tmpdir(), "octant-pbxproj-test-"));
    try {
      const pbxproj = await prebuildIosProject(tempProject);
      const extensionSettings = [...pbxproj.matchAll(/buildSettings = \{([\s\S]*?)\};/g)]
        .map((match) => match[1] ?? "")
        .filter((settings) =>
          /PRODUCT_NAME = "?(OctantShareExtension|OctantNotificationService|OctantStatusWidgetExtension)"?;/.test(
            settings,
          ),
        );
      // Three extension targets, each with a Debug and a Release configuration.
      expect(extensionSettings).toHaveLength(6);
      for (const settings of extensionSettings) {
        expect(settings).toMatch(
          new RegExp(
            `MARKETING_VERSION = "?${(appConfig.version ?? "").replaceAll(".", "\\.")}"?;`,
          ),
        );
      }

      const manifest = (target: string): string =>
        readFileSync(join(tempProject, "ios", target, "PrivacyInfo.xcprivacy"), "utf8");
      expect(manifest("OctantShareExtension")).toContain(
        "<string>NSPrivacyAccessedAPICategoryFileTimestamp</string>",
      );
      expect(manifest("OctantShareExtension")).toContain("<string>C617.1</string>");
      expect(manifest("OctantNotificationService")).toContain(
        "<string>NSPrivacyAccessedAPICategoryUserDefaults</string>",
      );
      expect(manifest("OctantNotificationService")).toContain("<string>1C8F.1</string>");
      const resources = pbxprojSection(pbxproj, "PBXResourcesBuildPhase");
      expect(resources.match(/PrivacyInfo\.xcprivacy in Resources/g)).toHaveLength(2);
    } finally {
      rmSync(tempProject, { recursive: true, force: true });
    }
  });

  it("compiles the control's opening intent into the app and widget, with Siri shortcuts in the app only", async () => {
    const tempProject = mkdtempSync(join(tmpdir(), "octant-intents-test-"));
    try {
      const project = await prebuildIosProject(tempProject);
      const sources = pbxprojSection(project, "PBXSourcesBuildPhase");
      const phases = sources.split("isa = PBXSourcesBuildPhase;").slice(1);
      expect(phases.filter((p) => p.includes("OctantOpenIntent.swift in Sources"))).toHaveLength(2);
      expect(phases.filter((p) => p.includes("OctantShortcuts.swift in Sources"))).toHaveLength(1);
      const widget = phases.find((p) => p.includes("OctantStatusWidget.swift in Sources"));
      expect(widget).toContain("OctantOpenIntent.swift in Sources");
      expect(widget).toContain("OctantMark.swift in Sources");
      const share = phases.find((p) => p.includes("ShareViewController.swift"));
      expect(share).toContain("ShareOctantMark.swift");
      expect(widget).not.toContain("OctantShortcuts.swift in Sources");
      expect(phases[0]).toContain("OctantOpenIntent.swift in Sources");
      expect(phases[0]).toContain("OctantShortcuts.swift in Sources");
      const shortcuts = readFileSync(
        join(tempProject, "ios", "Octant", "OctantShortcuts.swift"),
        "utf8",
      );
      expect(shortcuts).toContain("Open a new thread to write a draft. Nothing is sent.");
      expect(shortcuts).toContain('ShortcutEntry.open("octant://new-thread")');
    } finally {
      rmSync(tempProject, { recursive: true, force: true });
    }
  });

  it("gives every PBXBuildFile fileRef and PBXFileReference in generated extension targets exactly one parent PBXGroup and SourcesBuildPhase", async () => {
    const tempProject = mkdtempSync(join(tmpdir(), "octant-pbxproj-test-"));
    try {
      const pbxproj = await prebuildIosProject(tempProject);
      const section = (name: string): string => pbxprojSection(pbxproj, name);

      const groupParents = new Map<string, string[]>();
      const groupSection = section("PBXGroup");
      for (const match of groupSection.matchAll(
        /([A-F0-9]{24})(?:\s*\/\*\s*([^*]*?)\s*\*\/)?\s*=\s*\{[\s\S]*?children\s*=\s*\(([\s\S]*?)\);/g,
      )) {
        const groupLabel = match[2] || match[1] || "unknown";
        const childrenBlock = match[3] ?? "";
        for (const child of childrenBlock.matchAll(/([A-F0-9]{24})\s*\/\*/g)) {
          const childId = child[1];
          if (childId === undefined) continue;
          const list = groupParents.get(childId) ?? [];
          list.push(groupLabel);
          groupParents.set(childId, list);
        }
      }

      const sourcePhaseParents = new Map<string, string[]>();
      const sourcesSection = section("PBXSourcesBuildPhase");
      for (const match of sourcesSection.matchAll(
        /([A-F0-9]{24})\s*\/\*[^*]*?\*\/\s*=\s*\{[\s\S]*?files\s*=\s*\(([\s\S]*?)\);/g,
      )) {
        const phaseId = match[1] ?? "unknown";
        const filesBlock = match[2] ?? "";
        for (const entry of filesBlock.matchAll(/([A-F0-9]{24})\s*\/\*/g)) {
          const buildFileId = entry[1];
          if (buildFileId === undefined) continue;
          const list = sourcePhaseParents.get(buildFileId) ?? [];
          list.push(phaseId);
          sourcePhaseParents.set(buildFileId, list);
        }
      }

      const fileRefSection = section("PBXFileReference");
      const widgetSnapshotRefs: string[] = [];
      for (const match of fileRefSection.matchAll(
        /([A-F0-9]{24})\s*\/\*\s*([^*]*?)\s*\*\/\s*=\s*\{isa = PBXFileReference;/g,
      )) {
        const refId = match[1];
        const label = match[2] ?? "";
        if (refId === undefined) continue;
        expect(
          groupParents.get(refId) ?? [],
          `PBXFileReference ${refId} (${label}) must belong to exactly one PBXGroup`,
        ).toHaveLength(1);
        if (label === "WidgetSnapshot.swift") widgetSnapshotRefs.push(refId);
      }
      // Both OctantNotificationService and OctantStatusWidgetExtension keep distinct WidgetSnapshot.swift refs.
      expect(widgetSnapshotRefs).toHaveLength(2);

      const buildFileSection = section("PBXBuildFile");
      for (const match of buildFileSection.matchAll(
        /([A-F0-9]{24})\s*\/\*\s*([^*]*?)\s*\*\/\s*=\s*\{isa = PBXBuildFile; fileRef = ([A-F0-9]{24})/g,
      )) {
        const buildFileId = match[1];
        const label = match[2] ?? "";
        const fileRefId = match[3];
        if (buildFileId === undefined || fileRefId === undefined) continue;
        expect(
          groupParents.get(fileRefId) ?? [],
          `PBXBuildFile ${buildFileId} (${label}) fileRef ${fileRefId} must belong to exactly one PBXGroup`,
        ).toHaveLength(1);
        const phases = sourcePhaseParents.get(buildFileId) ?? [];
        expect(
          phases.length,
          `PBXBuildFile ${buildFileId} (${label}) must not be shared across multiple PBXSourcesBuildPhase entries`,
        ).toBeLessThanOrEqual(1);
      }
    } finally {
      rmSync(tempProject, { recursive: true, force: true });
    }
  });

  it("configures Android Material 3 DayNight theme and predictive back", async () => {
    expect(appConfig.android?.predictiveBackGestureEnabled).toBe(true);
    expect(appConfig.android?.softwareKeyboardLayoutMode).toBe("resize");
    expect(appConfig.plugins).toContain("./plugins/withOctantAndroidMaterial");

    const tempProject = mkdtempSync(join(tmpdir(), "octant-android-material-"));
    try {
      const mainResValues = join(tempProject, "android", "app", "src", "main", "res", "values");
      mkdirSync(mainResValues, { recursive: true });
      writeFileSync(
        join(tempProject, "android", "app", "src", "main", "AndroidManifest.xml"),
        `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="app.octant.mobile">
  <application android:name=".MainApplication" android:theme="@style/AppTheme" />
</manifest>\n`,
        "utf8",
      );
      writeFileSync(
        join(mainResValues, "styles.xml"),
        `<resources>
  <style name="AppTheme" parent="Theme.AppCompat.DayNight.NoActionBar">
    <item name="colorPrimary">@color/colorPrimary</item>
  </style>
</resources>\n`,
        "utf8",
      );

      let config: ExpoConfig = {
        name: "Octant",
        slug: "octant",
        android: { package: "app.octant.mobile" },
      };
      config = withOctantAndroidMaterial(config);
      await compileModsAsync(config, { projectRoot: tempProject });

      const manifest = readFileSync(
        join(tempProject, "android", "app", "src", "main", "AndroidManifest.xml"),
        "utf8",
      );
      const styles = readFileSync(join(mainResValues, "styles.xml"), "utf8");
      expect(manifest).toContain('android:enableOnBackInvokedCallback="true"');
      expect(styles).toContain(`parent="${MATERIAL3_APP_THEME_PARENT}"`);
    } finally {
      rmSync(tempProject, { recursive: true, force: true });
    }
  });

  it("lets an Android release load plain HTTP from the phone's own address and no other", async () => {
    expect(appConfig.plugins).toContain("./plugins/withOctantSiteLoopback");
    const tempProject = mkdtempSync(join(tmpdir(), "octant-android-loopback-"));
    try {
      const source = join(tempProject, "android", "app", "src");
      mkdirSync(join(source, "main"), { recursive: true });
      writeFileSync(
        join(source, "main", "AndroidManifest.xml"),
        `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="app.octant.mobile">
  <application android:name=".MainApplication" />
</manifest>\n`,
        "utf8",
      );
      await compileModsAsync(
        withOctantSiteLoopback({
          name: "Octant",
          slug: "octant",
          android: { package: "app.octant.mobile" },
        }),
        { projectRoot: tempProject, platforms: ["android"] },
      );

      expect(readFileSync(join(source, "main", "AndroidManifest.xml"), "utf8")).toContain(
        'android:networkSecurityConfig="@xml/octant_network_security"',
      );
      const rules = (variant: string) =>
        readFileSync(join(source, variant, "res", "xml", "octant_network_security.xml"), "utf8");
      expect(rules("main")).not.toContain("base-config");
      expect(rules("main").match(/<domain[ >][^<]*/g)).toEqual([
        '<domain includeSubdomains="false">127.0.0.1',
      ]);
      // A development build still reaches Metro on the network.
      expect(rules("debug")).toContain('<base-config cleartextTrafficPermitted="true" />');
    } finally {
      rmSync(tempProject, { recursive: true, force: true });
    }
  });
});
