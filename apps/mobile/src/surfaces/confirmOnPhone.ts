import type { CodeOperationApprovalClient } from "@octant/client-runtime";
import type { AppleActionRequest } from "@octant/contracts";

/**
 * The system alert, as React Native's `Alert.alert` takes it. Its buttons
 * are a mutable array there, so they are here too.
 */
export type PhoneAlert = (
  title: string,
  message?: string,
  buttons?: Array<{
    text: string;
    style?: "default" | "cancel" | "destructive";
    onPress?: () => void;
  }>,
  options?: { cancelable?: boolean; onDismiss?: () => void },
) => void;

/**
 * Confirms on this phone an action it asked for, where a window confirms
 * natively: the computer words the question, the system alert asks it, and
 * Approve once mints a one-use approval for this phone and this action alone.
 * Declining, or dismissing the alert, cancels the question and runs nothing.
 */
export function confirmOnPhone(
  client: CodeOperationApprovalClient,
  alert: PhoneAlert,
): (request: AppleActionRequest) => Promise<string | undefined> {
  return async (request) => {
    const asked = await client.ask({ effect: { kind: "apple-action", request } });
    if (asked.status === "refused") {
      alert("Couldn't confirm this", asked.message, [{ text: "OK" }]);
      return undefined;
    }
    const { challenge } = asked;
    const approved = await new Promise<boolean>((resolve) => {
      alert(
        challenge.message,
        challenge.detail,
        [
          { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
          { text: "Approve once", onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      );
    });
    if (!approved) {
      await client.cancel(challenge).catch(() => undefined);
      return undefined;
    }
    return await client.confirm(challenge);
  };
}
