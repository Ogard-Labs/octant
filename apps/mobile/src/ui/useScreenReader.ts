import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/** Whether VoiceOver or TalkBack is running, followed as the person turns it on or off. */
export function useScreenReaderRunning(): boolean {
  const [running, setRunning] = useState(false);
  useEffect(() => {
    let here = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
      if (here) setRunning(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener("screenReaderChanged", setRunning);
    return () => {
      here = false;
      subscription.remove();
    };
  }, []);
  return running;
}
