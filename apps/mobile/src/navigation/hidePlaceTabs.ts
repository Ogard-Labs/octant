import { useFocusEffect } from "@react-navigation/native";
import { createContext, useCallback, useContext } from "react";

/** An inline detail still lives on the list route. Only its focused screen owns the bar. */
export const SetPlaceReading = createContext<((reading: boolean) => void) | undefined>(undefined);

export function useHidePlaceTabs(active: boolean) {
  const setReading = useContext(SetPlaceReading);
  useFocusEffect(
    useCallback(() => {
      if (!active || !setReading) return;
      setReading(true);
      return () => setReading(false);
    }, [active, setReading]),
  );
}
