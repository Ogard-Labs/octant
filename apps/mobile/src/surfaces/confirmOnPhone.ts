import type { CodeOperationApprovalClient } from "@octant/client-runtime";
import type {
  AndroidEmulatorRequest,
  AppleActionRequest,
  CodeOperationApprovalRequest,
  CodeOperationCommand,
} from "@octant/contracts";
import { decideWithConfirmation, type BiometricAuthenticator } from "../security/BiometricGate";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { t } from "../language/translate";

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

async function confirmEffectOnPhone(
  client: CodeOperationApprovalClient,
  alert: PhoneAlert,
  effect: CodeOperationApprovalRequest["effect"],
  authenticator?: BiometricAuthenticator,
  scope?: string,
): Promise<string | undefined> {
  const asked = await client.ask({ effect });
  if (asked.status === "refused") {
    alert(t("Couldn't confirm this"), asked.message, [{ text: "OK" }]);
    return undefined;
  }
  const { challenge } = asked;
  const approved = await new Promise<boolean>((resolve) => {
    alert(
      challenge.message,
      scope ? [challenge.detail, scope].filter(Boolean).join("\n\n") : challenge.detail,
      [
        { text: t("Cancel"), style: "cancel", onPress: () => resolve(false) },
        { text: t("Approve once"), onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
  if (!approved) {
    await client.cancel(challenge).catch(() => undefined);
    return undefined;
  }
  const outcome = await decideWithConfirmation({
    authenticator: authenticator ?? createExpoBiometricAuthenticator(),
    reason: "approve",
    send: () => client.confirm(challenge),
  });
  if (outcome.status === "blocked") {
    await client.cancel(challenge).catch(() => undefined);
    alert(t("Couldn't confirm this"), outcome.message, [{ text: "OK" }]);
    return undefined;
  }
  return outcome.value;
}

/**
 * Confirms on this phone an action it asked for, where a window confirms
 * natively: the computer words the question, the system alert asks it,
 * device authentication confirms Approve once, and the host mints a one-use
 * approval for this phone and this action alone. Declining, dismissing, or
 * failing device authentication cancels the question and runs nothing.
 */
export function confirmOnPhone(
  client: CodeOperationApprovalClient,
  alert: PhoneAlert,
  authenticator?: BiometricAuthenticator,
): (request: AppleActionRequest) => Promise<string | undefined> {
  return (request) =>
    confirmEffectOnPhone(client, alert, { kind: "apple-action", request }, authenticator);
}

/** Confirms on this phone an Android emulator action (such as Allow input or Rotate) below Full access. */
export function confirmAndroidOnPhone(
  client: CodeOperationApprovalClient,
  alert: PhoneAlert,
  authenticator?: BiometricAuthenticator,
): (request: AndroidEmulatorRequest) => Promise<string | undefined> {
  return (request) =>
    confirmEffectOnPhone(client, alert, { kind: "android-action", request }, authenticator);
}

/** Confirms on this phone a Code operation (such as an in-place file rewind) below Full access. */
export function confirmCodeOperationOnPhone(
  client: CodeOperationApprovalClient,
  alert: PhoneAlert,
  authenticator?: BiometricAuthenticator,
): (command: CodeOperationCommand, scope?: string) => Promise<string | undefined> {
  return (command, scope) =>
    confirmEffectOnPhone(client, alert, { kind: "operation", command }, authenticator, scope);
}
