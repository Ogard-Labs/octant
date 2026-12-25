import { Alert, Platform } from "react-native";

/**
 * Asks once, in the system's alert, before something that cannot be undone.
 * The browser stand-in has no such alert, so it asks with the browser's.
 */
export function askFirst(question: {
  readonly title: string;
  readonly body?: string;
  /** Leaves everything as it is. */
  readonly cancel: string;
  readonly confirm: string;
  readonly onConfirm: () => void;
  readonly onCancel?: (() => void) | undefined;
}): void {
  if (Platform.OS === "web") {
    const words =
      question.body === undefined ? question.title : `${question.title}\n\n${question.body}`;
    if (window.confirm(words)) question.onConfirm();
    else question.onCancel?.();
    return;
  }
  Alert.alert(question.title, question.body, [
    { text: question.cancel, style: "cancel", onPress: () => question.onCancel?.() },
    { text: question.confirm, style: "destructive", onPress: question.onConfirm },
  ]);
}
