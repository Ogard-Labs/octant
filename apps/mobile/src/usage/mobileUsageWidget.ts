import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import {
  createUsageWidgetPreference,
  createUsageWidgetPublisher,
  UNSUPPORTED_USAGE_WIDGET_PORT,
  type UsageWidgetPublisher,
} from "./usageWidget";

let shared: UsageWidgetPublisher | undefined;

/**
 * The web build has no Home Screen widget, so the publisher reports itself
 * unsupported and writes nothing. The phone build uses the push module
 * (`.native.ts`).
 */
export function mobileUsageWidget(): UsageWidgetPublisher {
  shared ??= createUsageWidgetPublisher({
    port: UNSUPPORTED_USAGE_WIDGET_PORT,
    preference: createUsageWidgetPreference(createExpoSecureStringStorage()),
  });
  return shared;
}
