import { useFocusEffect } from "@react-navigation/native";
import { useCallback } from "react";
import { useMobileThreadActions } from "./MobileThreadsContext";

/**
 * While this screen is in front, each computer whose session acts as the
 * person is followed through its change feed, so a thread that starts or
 * finishes there is listed without a pull. Leaving the screen lets go.
 */
export function useFollowThreadList(): void {
  const { follow } = useMobileThreadActions();
  useFocusEffect(useCallback(() => follow(), [follow]));
}
