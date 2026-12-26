import { readFileSync } from "node:fs";
import type { ExpoConfig } from "expo/config";

const configuredMockScenario = process.env.OCTANT_MOBILE_MOCK_SCENARIO?.trim();
// Only a local run or a development-side EAS profile may carry a mock
// scenario. A release profile (`production`, `android-internal`) or one added
// later without a decision gets none, whatever the environment holds.
const easBuildProfile = process.env.EAS_BUILD_PROFILE;
const allowMockScenario =
  process.env.NODE_ENV !== "production" &&
  (easBuildProfile === undefined ||
    easBuildProfile === "development" ||
    easBuildProfile === "preview");

// EAS resolves this file locally before its builder makes secret file variables available.
const androidPackage = "app.octant.mobile";
const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;

function validFirebaseClient(file: string | undefined): boolean {
  if (!file) return false;
  try {
    const { project_info: project, client } = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(client)) return false;
    const entry = client.find(
      (item) => item?.client_info?.android_client_info?.package_name === androidPackage,
    );
    const appId = entry?.client_info?.mobilesdk_app_id;
    return (
      typeof project?.project_id === "string" &&
      project.project_id.trim() !== "" &&
      typeof project.project_number === "string" &&
      /^\d+$/.test(project.project_number) &&
      typeof appId === "string" &&
      appId.startsWith(`1:${project.project_number}:android:`) &&
      Array.isArray(entry.api_key) &&
      entry.api_key.some(
        (key: { current_key?: unknown } | null) =>
          typeof key?.current_key === "string" && key.current_key.trim(),
      )
    );
  } catch {
    // Public build logs must never include the file path or a JSON parser's input excerpt.
    return false;
  }
}

if (
  process.env.EAS_BUILD_PLATFORM === "android" &&
  (easBuildProfile === "android-internal" || easBuildProfile === "production") &&
  !validFirebaseClient(googleServicesFile)
) {
  throw new Error(
    `Set GOOGLE_SERVICES_JSON to the Firebase Android client file for ${androidPackage}.`,
  );
}

// Both camera uses are named, because the image picker and the pairing scanner
// each write this one reason. The app asks for no location access at all.
const CAMERA_PERMISSION =
  "Octant uses the camera to scan the pairing QR code another computer shows, and to take a photo you attach to a thread.";
const PHOTO_LIBRARY_PERMISSION =
  "Octant uses your photo library to attach a photo you choose to a thread, and to set a local app background.";

// Every plugin that can declare the microphone names the same single use:
// one of them left at `false` would remove the iOS string, or block the
// Android permission, that dictation needs.
const DICTATION_MICROPHONE_PERMISSION =
  "Octant uses the microphone only while you record a message to dictate. Your paired computer turns it into text, and the recording is not kept.";

// What the system itself shows (permission questions, the icon's shortcuts) in
// each language the app speaks; its own words are in `src/language/catalogs`.
// Naming them here is also what lists the languages under Octant in the phone's
// own Settings.
const SYSTEM_TEXT_LANGUAGES = [
  "nb",
  "sv",
  "de",
  "es",
  "fr",
  "pt-BR",
  "pl",
  "ru",
  "ja",
  "ko",
  "zh-Hans",
] as const;

const config: ExpoConfig = {
  name: "Octant",
  slug: "octant-mobile",
  owner: "henrikogard",
  githubUrl: "https://github.com/Ogard-Labs/octant",
  scheme: "octant",
  icon: "./assets/icon.png",
  version: "0.1.0",
  // Every orientation, so a foldable's inner screen (a landscape panel about
  // an iPad mini's size on iPhone Duo) and an Android foldable or tablet are
  // filled the way the device is held, as an iPad already was.
  orientation: "default",
  userInterfaceStyle: "automatic",
  experiments: {
    autolinkingModuleResolution: true,
  },
  locales: Object.fromEntries(
    SYSTEM_TEXT_LANGUAGES.map((language) => [language, `./src/language/system/${language}.json`]),
  ),
  ios: {
    supportsTablet: true,
    bundleIdentifier: "app.octant.mobile",
    appleTeamId: "45AD7E7G5G",
    icon: "./assets/icon-ios.png",
    config: {
      usesNonExemptEncryption: false,
    },
    // Merged into the manifest Expo writes for React Native's own APIs. Expo's
    // file system module checks free disk space and the push module reads the
    // status App Group's defaults; App Store Connect wants a stated reason for
    // each (ITMS-91053), and neither is in that manifest by default.
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyCollectedDataTypes: [
        "DeviceID",
        "OtherUserContent",
        "PhotosorVideos",
        "AudioData",
      ].map((type) => ({
        NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${type}`,
        NSPrivacyCollectedDataTypeLinked: true,
        NSPrivacyCollectedDataTypeTracking: false,
        NSPrivacyCollectedDataTypePurposes: ["NSPrivacyCollectedDataTypePurposeAppFunctionality"],
      })),
      NSPrivacyAccessedAPITypes: [
        {
          NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryDiskSpace",
          NSPrivacyAccessedAPITypeReasons: ["E174.1"],
        },
        {
          NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults",
          NSPrivacyAccessedAPITypeReasons: ["CA92.1", "1C8F.1"],
        },
      ],
    },
    infoPlist: {
      // System controls (Cancel, Paste, a date picker) follow the app's language.
      CFBundleAllowMixedLocalizations: true,
      NSFaceIDUsageDescription:
        "Octant uses Face ID or your device passcode to unlock the app and confirm high-risk actions.",
      // A paired computer on a private LAN address is a local-network
      // destination: iOS asks before the app may reach it and shows this
      // reason. No Bonjour service is declared, since Octant browses none.
      NSLocalNetworkUsageDescription:
        "Octant connects to computers you pair with on your local network.",
      // Home-screen Quick Actions: awareness/navigation shortcuts only, opening
      // behind the ordinary vault and session gate with no auto-send or mutation.
      UIApplicationShortcutItems: [
        {
          UIApplicationShortcutItemType: "octant.quick-action.new-chat",
          UIApplicationShortcutItemTitle: "New thread",
          UIApplicationShortcutItemIconSymbolName: "square.and.pencil",
          UIApplicationShortcutItemUserInfo: { url: "octant://new-chat" },
        },
        {
          UIApplicationShortcutItemType: "octant.quick-action.inbox",
          UIApplicationShortcutItemTitle: "Inbox",
          UIApplicationShortcutItemIconSymbolName: "tray",
          UIApplicationShortcutItemUserInfo: { url: "octant://inbox" },
        },
      ],
    },
  },
  android: {
    package: androidPackage,
    // Android 13+ predictive back gesture + edge-to-edge IME resizing.
    predictiveBackGestureEnabled: true,
    softwareKeyboardLayoutMode: "resize",
    // Android backup would copy the app's data off the phone; the keystore
    // key that encrypts secure storage never leaves it, so a restored copy
    // is unreadable at best. Nothing is backed up.
    allowBackup: false,
    ...(googleServicesFile ? { googleServicesFile } : {}),
    // Expo adds the overlay permission by default and no library here needs
    // it. Location is never asked for, and without the media-location
    // permission Android removes a picked photo's location before Octant
    // reads it.
    blockedPermissions: [
      "android.permission.SYSTEM_ALERT_WINDOW",
      "android.permission.ACCESS_FINE_LOCATION",
      "android.permission.ACCESS_COARSE_LOCATION",
      "android.permission.ACCESS_BACKGROUND_LOCATION",
      "android.permission.ACCESS_MEDIA_LOCATION",
    ],
  },
  plugins: [
    // SDK 58 shrinks Android release builds by default. Shrinking removes code
    // reached only by reflection, so a break would show only in a release
    // build. It stays off until a release build has been run on a device.
    ["expo-build-properties", { android: { enableMinifyInReleaseBuilds: false } }],
    // The push entitlement, the shared non-secret status App Group, and the
    // keyless notification service extension target. Off until the build is
    // made with the push capability on its App ID (`OCTANT_MOBILE_PUSH=1`),
    // so a build made before then signs as it does today.
    ["./plugins/withOctantPush", { enabled: process.env.OCTANT_MOBILE_PUSH === "1" }],
    "./plugins/withOctantQuickActions",
    "./plugins/withOctantShare",
    "./plugins/withOctantAndroidMaterial",
    "./plugins/withOctantSiteLoopback",
    "expo-secure-store",
    "expo-local-authentication",
    [
      "expo-font",
      {
        // The app's text on Android: one family whose four files follow
        // `fontWeight`. The name is `fonts.androidSans` in the design tokens.
        android: {
          fonts: [
            {
              fontFamily: "DMSans",
              fontDefinitions: [
                {
                  path: "@expo-google-fonts/dm-sans/400Regular/DMSans_400Regular.ttf",
                  weight: 400,
                },
                { path: "@expo-google-fonts/dm-sans/500Medium/DMSans_500Medium.ttf", weight: 500 },
                {
                  path: "@expo-google-fonts/dm-sans/600SemiBold/DMSans_600SemiBold.ttf",
                  weight: 600,
                },
                { path: "@expo-google-fonts/dm-sans/700Bold/DMSans_700Bold.ttf", weight: 700 },
              ],
            },
          ],
        },
      },
    ],
    "expo-system-ui",
    [
      "expo-image-picker",
      {
        photosPermission: PHOTO_LIBRARY_PERMISSION,
        cameraPermission: CAMERA_PERMISSION,
        microphonePermission: DICTATION_MICROPHONE_PERMISSION,
      },
    ],
    [
      "expo-camera",
      {
        cameraPermission: CAMERA_PERMISSION,
        microphonePermission: DICTATION_MICROPHONE_PERMISSION,
        recordAudioAndroid: false,
      },
    ],
    // A reply read aloud plays on with the phone locked: the audio background
    // mode on iOS, a media playback service on Android. Dictation records in
    // the foreground only.
    [
      "expo-audio",
      {
        microphonePermission: DICTATION_MICROPHONE_PERMISSION,
        recordAudioAndroid: true,
        enableBackgroundRecording: false,
        enableBackgroundPlayback: true,
      },
    ],
  ],
  extra: {
    eas: {
      projectId: "348816ec-d222-4e6a-bc5c-1c2c89e4bff6",
    },
    ...(allowMockScenario && configuredMockScenario
      ? { mobileMockScenario: configuredMockScenario }
      : {}),
  },
};

export default config;
