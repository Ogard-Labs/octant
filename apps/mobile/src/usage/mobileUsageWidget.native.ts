import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";
import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import {
  createNativeUsageWidgetPort,
  createUsageWidgetPreference,
  createUsageWidgetPublisher,
  type UsageWidgetNativeModule,
  type UsageWidgetPublisher,
} from "./usageWidget";

let shared: UsageWidgetPublisher | undefined;

/** Publish only to builds whose native module supports Usage widgets. */
export function mobileUsageWidget(): UsageWidgetPublisher {
  shared ??= createUsageWidgetPublisher({
    port: createNativeUsageWidgetPort(
      requireOptionalNativeModule<UsageWidgetNativeModule>("OctantPush"),
      Platform.OS,
    ),
    preference: createUsageWidgetPreference(createExpoSecureStringStorage()),
  });
  return shared;
}
