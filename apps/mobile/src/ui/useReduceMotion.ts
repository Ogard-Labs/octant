import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/** Whether the person turned on the system's Reduce Motion; a moving part then jumps. */
export function useReduceMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled?.()
      .then((value) => {
        if (alive) setReduced(value);
      })
      .catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener?.("reduceMotionChanged", setReduced);
    return () => {
      alive = false;
      subscription?.remove();
    };
  }, []);
  return reduced;
}
