import { requireOptionalNativeModule } from "expo";
import { PermissionsAndroid, Platform } from "react-native";
import type { MobileNotificationPermissionPort } from "./notificationPermissionPort";
import {
  createNativeNotificationPermissionPort,
  type OctantPushNativeModule,
} from "./octantPushModule";

const native = requireOptionalNativeModule<OctantPushNativeModule>("OctantPush");

// App Intents also work on a phone with notifications switched off.
export function observeAppShortcuts(open: (url: string) => void) {
  if (Platform.OS !== "ios" || !native?.takeShortcut) return undefined;
  return native.addListener?.("onShortcut", () => {
    void native.takeShortcut?.().then((url) => {
      if (typeof url === "string") open(url);
    });
  });
}

/** Android 13 added a run-time notification permission; earlier releases have none to ask. */
async function requestAndroidRuntimePermission(): Promise<boolean> {
  if (typeof Platform.Version !== "number" || Platform.Version < 33) return true;
  const answer = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
  );
  return answer === PermissionsAndroid.RESULTS.GRANTED;
}

/**
 * The phone's notification port: the in-tree native module, which reports
 * itself unsupported on the Simulator, in an iOS build made without the push
 * capability, and on an Android build with no push project. A build without
 * the module (Expo Go) gets the unavailable port.
 */
export const mobileNotificationPort: MobileNotificationPermissionPort =
  createNativeNotificationPermissionPort(native, {
    platform: Platform.OS === "android" ? "android" : "ios",
    // The system's own cipher for the text came with iOS 17.
    opensSealedText: Platform.OS !== "ios" || Number.parseInt(String(Platform.Version), 10) >= 17,
    ...(Platform.OS === "android"
      ? { requestRuntimePermission: requestAndroidRuntimePermission }
      : {}),
  });
