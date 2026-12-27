import { t } from "../language/translate";
import type { MobileNotificationPermissionPort } from "./notificationPermissionPort";

/** Who carries a computer's notifications, and what that one and this phone can read of them. */
export function notificationServiceWords(
  service: string,
  permission: Pick<MobileNotificationPermissionPort, "opensSealedText">,
): string {
  const { host } = new URL(service);
  return permission.opensSealedText === false
    ? t`Sent through ${host}. It can't read the text. This iPhone needs iOS 17 to show it, and until then says only that there is an update.`
    : t`Sent through ${host}. It can't read the text.`;
}
