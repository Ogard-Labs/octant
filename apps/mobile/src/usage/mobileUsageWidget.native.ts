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

/**
 * The usage widget's publisher over the push module. Only an iOS build made
 * with the status widget extension (`OCTANT_MOBILE_PUSH=1`) reports it
 * supported. Android offers Agent Activity only.
 */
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
