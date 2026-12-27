import type { RemotePushTestResultV1 } from "@octant/contracts";

/**
 * One plain sentence per closed failure reason: what Apple, Google or the
 * notification service said, and the one thing the person does about it.
 * Shared by the phone and the desktop so both name the same fix.
 */
export function pushFailureAdvice(category: string | undefined): string {
  switch (category) {
    case "apns-wrong-environment":
      return "Apple refused the token for this service. On the computer, turn Development build off for a TestFlight build, or on for a build run from Xcode.";
    case "apns-wrong-topic":
      return "Apple says the Bundle ID stored on the computer is not this app's. Store app.octant.mobile, not an extension's.";
    case "apns-key-refused":
      return "Apple refused the key. Check the Key ID and Team ID stored on the computer.";
    case "apns-key-unreadable":
      return "The Apple key stored on the computer could not be read. Store the .p8 key again.";
    case "fcm-token-refused":
      return "Google refused the service account stored on the computer. Store its JSON key again.";
    case "fcm-sender-mismatch":
      return "This phone belongs to a different Firebase project than the service account stored on the computer.";
    case "fcm-auth-refused":
      return "Google refused the sender. Check that the service account may send Firebase messages.";
    case "platform-throttled":
      return "Apple or Google is limiting messages for now. Try again in a minute.";
    case "platform-unreachable":
      return "The computer could not reach Apple or Google.";
    case "service-unreachable":
      return "The computer could not reach its notification service. Check its internet connection, or try again later.";
    case "service-busy":
      return "The notification service is limiting messages for now. Try again in a minute.";
    case "service-wrong-app":
      return "The notification service cannot send to this app. An app you built yourself needs your own keys on the computer.";
    case "service-not-offered":
      return "The notification service cannot send to this kind of phone.";
    case "service-failed":
      return "The notification service could not deliver the notification. Try again later.";
    case "provider-unavailable":
      return "Notifications are off on the computer, or it holds no Apple or Google key.";
    default:
      return "Apple or Google did not take the notification.";
  }
}

/**
 * What to tell a person who asked for a test notification. The phone asks for
 * itself and the computer asks for one of its phones, so the one answer that
 * names where to act is worded for the side that asked.
 */
export function describePushTestResult(
  result: RemotePushTestResultV1,
  askedFrom: "phone" | "computer" = "phone",
): string {
  switch (result.outcome) {
    case "delivered":
      return "Test notification sent. It should arrive in a moment.";
    case "rate-limited":
      return "A test was just sent. Try again in half a minute.";
    case "destination-gone":
      return askedFrom === "computer"
        ? "This phone no longer has a notification registration on this computer. Turn notifications on again on the phone."
        : "The computer holds no notification registration for this device. Turn notifications on first.";
    case "failed":
      return pushFailureAdvice(result.failureCategory);
  }
}
