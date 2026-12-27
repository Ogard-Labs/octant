import { useEffect, useId } from "react";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";

// A phone that refuses sleeps as usual; nothing the person did depends on it.
const ignore = () => undefined;

/** Keeps the screen on while `on`; two threads side by side each hold their own. */
export function useKeepScreenOn(on: boolean): void {
  const tag = useId();
  useEffect(() => {
    if (!on) return;
    activateKeepAwakeAsync(tag).catch(ignore);
    return () => {
      deactivateKeepAwake(tag).catch(ignore);
    };
  }, [on, tag]);
}
