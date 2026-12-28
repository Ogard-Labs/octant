// Native project changes the phone's push notifications need, applied when the
// iOS project is generated. The Android side needs none here: the module's
// own manifest declares the messaging service and permissions, and the Firebase
// project file is named in `app.config.ts` only when the build supplies it.
//
// Off unless the build asks for it. The push entitlement, App Group, and the
// notification service extension need the push and App Group capabilities on
// the app's App ID; a build made before that would fail at signing. A build
// without push declares nothing, and the module reports push unavailable
// (`OctantPushEnabled` is absent from its Info.plist).
//
// On iOS this adds the Apple push entitlement to the app, a shared status App
// Group (`group.<bundleIdentifier>.status`, used for non-secret status and
// forgotten-host tracking), and the notification service extension target. The
// App Group is also the Keychain access group for the keys computers seal
// alerts to, which iOS allows without a Keychain entitlement of its own.

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  IOSConfig,
  withEntitlementsPlist,
  withInfoPlist,
  withXcodeProject,
  type ConfigPlugin,
} from "expo/config-plugins";

export const NOTIFICATION_SERVICE_TARGET = "OctantNotificationService";
/** Distinct from any CocoaPods module name (`OctantPush`, etc.) so `ExpoModulesProvider.swift` compiles cleanly. */
export const STATUS_WIDGET_TARGET = "OctantStatusWidgetExtension";
const APP_GROUP_SUFFIX = "status";
const EXTENSION_BUNDLE_SUFFIX = "notification-service";
const WIDGET_BUNDLE_SUFFIX = "status-widget";
const IOS_DEPLOYMENT_TARGET = "16.4";

/** Files shared with the app's module, then each extension's own, relative to the module. */
const NOTIFICATION_SHARED_SOURCES = [
  "ios/DirectNotification.swift",
  "ios/NotificationKeyVault.swift",
  "ios/SealedPushText.swift",
  "ios/WidgetSnapshot.swift",
  "ios/OutsideWords.swift",
] as const;
const NOTIFICATION_EXTENSION_SOURCES = ["notification-service/NotificationService.swift"] as const;
const WIDGET_SHARED_SOURCES = [
  "ios/ShortcutEntry.swift",
  "shortcuts/OctantOpenIntent.swift",
  "ios/WidgetSnapshot.swift",
  "ios/UsageWidgetSnapshot.swift",
  "ios/AgentActivityAttributes.swift",
  "ios/ComputerNames.swift",
  "ios/OutsideWords.swift",
] as const;
const WIDGET_EXTENSION_SOURCES = [
  "status-widget/OctantMark.swift",
  "status-widget/OctantStatusWidget.swift",
  "status-widget/OctantUsageWidget.swift",
] as const;
const PRIVACY_MANIFEST_FILE = "PrivacyInfo.xcprivacy";

/**
 * The notification service's own privacy manifest. App Store Connect checks
 * each extension's binary apart from the app's (ITMS-91053): the
 * forgotten-host list it reads lives in the status App Group's defaults,
 * which is reason 1C8F.1. The widget reads only its own cached files and
 * needs none.
 */
export const NOTIFICATION_SERVICE_PRIVACY_MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>NSPrivacyAccessedAPITypes</key>
	<array>
		<dict>
			<key>NSPrivacyAccessedAPIType</key>
			<string>NSPrivacyAccessedAPICategoryUserDefaults</string>
			<key>NSPrivacyAccessedAPITypeReasons</key>
			<array>
				<string>1C8F.1</string>
			</array>
		</dict>
	</array>
	<key>NSPrivacyCollectedDataTypes</key>
	<array/>
	<key>NSPrivacyTracking</key>
	<false/>
	<key>NSPrivacyTrackingDomains</key>
	<array/>
</dict>
</plist>
`;

function bundleIdentifierOf(config: { ios?: { bundleIdentifier?: string | undefined } }): string {
  const bundleIdentifier = config.ios?.bundleIdentifier;
  if (bundleIdentifier === undefined || bundleIdentifier.length === 0) {
    throw new Error("Push notifications need ios.bundleIdentifier to be set.");
  }
  return bundleIdentifier;
}

/** The shared non-secret status App Group (`group.app.octant.mobile.status`). */
export function statusAppGroup(bundleIdentifier: string): string {
  return `group.${bundleIdentifier}.${APP_GROUP_SUFFIX}`;
}

export function extensionBundleIdentifier(bundleIdentifier: string): string {
  return `${bundleIdentifier}.${EXTENSION_BUNDLE_SUFFIX}`;
}

export function statusWidgetBundleIdentifier(bundleIdentifier: string): string {
  return `${bundleIdentifier}.${WIDGET_BUNDLE_SUFFIX}`;
}

/** The extension's entitlements file: the shared non-secret status App Group only. */
export function extensionEntitlements(bundleIdentifier: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>com.apple.security.application-groups</key>
	<array>
		<string>${statusAppGroup(bundleIdentifier)}</string>
	</array>
</dict>
</plist>
`;
}

/** Read by the push module: only a build made with the capability reports push supported. */
export const PUSH_ENABLED_INFO_KEY = "OctantPushEnabled";
export const STATUS_APP_GROUP_INFO_KEY = "OctantStatusAppGroup";

const withPushEntitlements: ConfigPlugin = (config) => {
  const bundleIdentifier = bundleIdentifierOf(config);
  const group = statusAppGroup(bundleIdentifier);
  // `development` here; signing a build for distribution replaces it with
  // `production`, which is the value Apple's push service expects for it.
  config = withEntitlementsPlist(config, (mod) => {
    mod.modResults["aps-environment"] ??= "development";
    const groups = new Set<string>(
      Array.isArray(mod.modResults["com.apple.security.application-groups"])
        ? (mod.modResults["com.apple.security.application-groups"] as string[])
        : [],
    );
    groups.add(group);
    mod.modResults["com.apple.security.application-groups"] = [...groups];
    return mod;
  });
  return withInfoPlist(config, (mod) => {
    mod.modResults[STATUS_APP_GROUP_INFO_KEY] = group;
    mod.modResults[PUSH_ENABLED_INFO_KEY] = true;
    mod.modResults.NSSupportsLiveActivities = true;
    return mod;
  });
};

function lastKnownFileTypeOf(fileName: string): string {
  if (fileName.endsWith(".swift")) return "sourcecode.swift";
  if (fileName.endsWith(".entitlements")) return "text.plist.entitlements";
  return "text.plist.xml";
}

function addExtensionTarget(input: {
  readonly project: Awaited<ReturnType<Parameters<typeof withXcodeProject>[1]>>["modResults"];
  readonly projectRoot: string;
  readonly platformProjectRoot: string;
  readonly targetName: string;
  readonly targetBundleId: string;
  readonly appBundleId: string;
  readonly statusGroup: string;
  readonly teamId: string | undefined;
  readonly version: string | undefined;
  readonly infoPlistSource: string;
  readonly sourceFiles: ReadonlyArray<string>;
  /** The target's privacy manifest; a target that uses no API needing a reason has none. */
  readonly privacyManifest: string | undefined;
}): void {
  const { project } = input;
  if (project.pbxTargetByName(input.targetName)) return;

  const moduleRoot = join(input.projectRoot, "modules", "octant-push");
  const folder = join(input.platformProjectRoot, input.targetName);
  mkdirSync(folder, { recursive: true });
  const sources: string[] = [];
  for (const source of input.sourceFiles) {
    const name = source.slice(source.lastIndexOf("/") + 1);
    copyFileSync(join(moduleRoot, source), join(folder, name));
    sources.push(name);
  }
  const infoPlist = readFileSync(join(moduleRoot, input.infoPlistSource), "utf8").replace(
    "__STATUS_APP_GROUP__",
    input.statusGroup,
  );
  writeFileSync(join(folder, "Info.plist"), infoPlist);
  const entitlementsName = `${input.targetName}.entitlements`;
  writeFileSync(join(folder, entitlementsName), extensionEntitlements(input.appBundleId));

  // Create an empty PBXGroup and attach each file with a fresh, target-scoped
  // PBXFileReference (using `<targetName>/<file>` paths like the main app
  // target) and a fresh PBXBuildFile for compiled sources. Calling
  // `addPbxGroup(files, ...)` + `addBuildPhase(sources, ...)` in the `xcode`
  // library reuses existing PBXFileReference/PBXBuildFile UUIDs globally by
  // bare filename, which causes CocoaPods' Ruby `xcodeproj` to fail with
  // `Consistency issue: no parent for object` when two extensions share
  // `WidgetSnapshot.swift` or `Info.plist`.
  const pbxGroup = project.addPbxGroup([], input.targetName, undefined);
  const objects = project.hash.project.objects;
  const groupObject = objects.PBXGroup?.[pbxGroup.uuid] as
    | { path?: string; children: Array<{ value: string; comment: string }> }
    | undefined;
  if (groupObject !== undefined) {
    delete groupObject.path;
  }
  const mainGroup = project.getFirstProject().firstProject.mainGroup;
  project.addToPbxGroup(pbxGroup.uuid, mainGroup);

  const target = project.addTarget(
    input.targetName,
    "app_extension",
    input.targetName,
    input.targetBundleId,
  );
  objects.PBXTargetDependency ??= {};
  objects.PBXContainerItemProxy ??= {};
  project.addTargetDependency(project.getFirstTarget().uuid, [target.uuid]);
  const sourcesPhase = project.addBuildPhase([], "PBXSourcesBuildPhase", "Sources", target.uuid);
  project.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", target.uuid);
  project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);

  const fileRefSection = project.pbxFileReferenceSection() as Record<string, unknown>;
  const buildFileSection = project.pbxBuildFileSection() as Record<string, unknown>;
  const sourcesPhaseObj = objects.PBXSourcesBuildPhase?.[sourcesPhase.uuid] as
    | { files: Array<{ value: string; comment: string }> }
    | undefined;
  const sourceSet = new Set(sources);

  for (const fileName of [...sources, "Info.plist", entitlementsName]) {
    const fileRefUuid = project.generateUuid();
    const relativePath = `${input.targetName}/${fileName}`;
    fileRefSection[fileRefUuid] = {
      isa: "PBXFileReference",
      fileEncoding: 4,
      lastKnownFileType: lastKnownFileTypeOf(fileName),
      name: `"${fileName}"`,
      path: `"${relativePath}"`,
      sourceTree: '"<group>"',
    };
    fileRefSection[`${fileRefUuid}_comment`] = fileName;
    groupObject?.children.push({ value: fileRefUuid, comment: fileName });

    if (sourceSet.has(fileName)) {
      const buildFileUuid = project.generateUuid();
      const comment = `${fileName} in Sources`;
      buildFileSection[buildFileUuid] = {
        isa: "PBXBuildFile",
        fileRef: fileRefUuid,
        fileRef_comment: fileName,
      };
      buildFileSection[`${buildFileUuid}_comment`] = comment;
      sourcesPhaseObj?.files.push({ value: buildFileUuid, comment });
    }
  }
  if (input.privacyManifest !== undefined) {
    writeFileSync(join(folder, PRIVACY_MANIFEST_FILE), input.privacyManifest);
    IOSConfig.XcodeUtils.addResourceFileToGroup({
      filepath: `${input.targetName}/${PRIVACY_MANIFEST_FILE}`,
      groupName: input.targetName,
      isBuildFile: true,
      project,
      targetUuid: target.uuid,
    });
  }

  const allSettings = Object.values(
    project.pbxXCBuildConfigurationSection() as Record<string, unknown>,
  ).flatMap((entry) => {
    const settings = (entry as { buildSettings?: Record<string, string> } | null)?.buildSettings;
    return settings === undefined ? [] : [settings];
  });
  const appSettings = allSettings.find(
    (settings) => settings.PRODUCT_BUNDLE_IDENTIFIER === `"${input.appBundleId}"`,
  );
  for (const settings of allSettings) {
    if (settings.PRODUCT_NAME !== `"${input.targetName}"`) continue;
    settings.PRODUCT_BUNDLE_IDENTIFIER = `"${input.targetBundleId}"`;
    settings.INFOPLIST_FILE = `"${input.targetName}/Info.plist"`;
    settings.CODE_SIGN_ENTITLEMENTS = `"${input.targetName}/${entitlementsName}"`;
    settings.IPHONEOS_DEPLOYMENT_TARGET = IOS_DEPLOYMENT_TARGET;
    settings.SWIFT_VERSION = "5.9";
    settings.TARGETED_DEVICE_FAMILY = '"1,2"';
    settings.CODE_SIGN_STYLE = "Automatic";
    if (input.teamId !== undefined) settings.DEVELOPMENT_TEAM = input.teamId;
    // The app's Info.plist takes `version` from the config, while its
    // MARKETING_VERSION setting keeps the template's 1.0; an extension at a
    // version other than the app's draws an App Store Connect warning
    // (ITMS-90473). EAS sets the build number in every target.
    if (input.version !== undefined) settings.MARKETING_VERSION = input.version;
    const buildNumber = appSettings?.CURRENT_PROJECT_VERSION;
    if (buildNumber !== undefined) settings.CURRENT_PROJECT_VERSION = buildNumber;
  }
}

const withExtensionTargets: ConfigPlugin = (config) => {
  const bundleIdentifier = bundleIdentifierOf(config);
  const group = statusAppGroup(bundleIdentifier);
  const teamId = config.ios?.appleTeamId;
  return withXcodeProject(config, (mod) => {
    addExtensionTarget({
      project: mod.modResults,
      projectRoot: mod.modRequest.projectRoot,
      platformProjectRoot: mod.modRequest.platformProjectRoot,
      targetName: NOTIFICATION_SERVICE_TARGET,
      targetBundleId: extensionBundleIdentifier(bundleIdentifier),
      appBundleId: bundleIdentifier,
      statusGroup: group,
      teamId,
      version: config.version,
      infoPlistSource: "notification-service/Info.plist",
      sourceFiles: [...NOTIFICATION_SHARED_SOURCES, ...NOTIFICATION_EXTENSION_SOURCES],
      privacyManifest: NOTIFICATION_SERVICE_PRIVACY_MANIFEST,
    });
    addExtensionTarget({
      project: mod.modResults,
      projectRoot: mod.modRequest.projectRoot,
      platformProjectRoot: mod.modRequest.platformProjectRoot,
      targetName: STATUS_WIDGET_TARGET,
      targetBundleId: statusWidgetBundleIdentifier(bundleIdentifier),
      appBundleId: bundleIdentifier,
      statusGroup: group,
      teamId,
      version: config.version,
      infoPlistSource: "status-widget/Info.plist",
      sourceFiles: [...WIDGET_SHARED_SOURCES, ...WIDGET_EXTENSION_SOURCES],
      privacyManifest: undefined,
    });
    return mod;
  });
};

const withExtensionCredentials: ConfigPlugin = (config) => {
  const bundleIdentifier = bundleIdentifierOf(config);
  const group = statusAppGroup(bundleIdentifier);
  const eas = (config.extra?.eas ?? {}) as Record<string, unknown>;
  const build = (eas.build ?? {}) as Record<string, unknown>;
  const experimental = (build.experimental ?? {}) as Record<string, unknown>;
  const ios = (experimental.ios ?? {}) as Record<string, unknown>;
  const existing = Array.isArray(ios.appExtensions) ? (ios.appExtensions as unknown[]) : [];
  return {
    ...config,
    extra: {
      ...config.extra,
      eas: {
        ...eas,
        build: {
          ...build,
          experimental: {
            ...experimental,
            ios: {
              ...ios,
              appExtensions: [
                ...existing,
                {
                  targetName: NOTIFICATION_SERVICE_TARGET,
                  bundleIdentifier: extensionBundleIdentifier(bundleIdentifier),
                  entitlements: {
                    "com.apple.security.application-groups": [group],
                  },
                },
                {
                  targetName: STATUS_WIDGET_TARGET,
                  bundleIdentifier: statusWidgetBundleIdentifier(bundleIdentifier),
                  entitlements: {
                    "com.apple.security.application-groups": [group],
                  },
                },
              ],
            },
          },
        },
      },
    },
  };
};

const withOctantPush: ConfigPlugin<{ readonly enabled?: boolean } | void> = (config, options) =>
  options?.enabled === true
    ? withExtensionCredentials(withExtensionTargets(withPushEntitlements(config)))
    : config;

export default withOctantPush;
