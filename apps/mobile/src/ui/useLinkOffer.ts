import * as Clipboard from "expo-clipboard";
import { useCallback } from "react";
import { Alert, Linking } from "react-native";
import { MOBILE_COPY } from "../copy";
import { useWhileHere } from "./useWhileHere";
import { t } from "../language/translate";

/**
 * Asks first, with the address written out: a message can name one place and
 * lead to another, and opening it tells that place whatever the address holds.
 */
export function useLinkOffer(): (url: string) => void {
  const whileHere = useWhileHere();
  return useCallback(
    (url) => {
      if (!/^https?:\/\//i.test(url)) return;
      let host: string;
      try {
        host = new URL(url).host;
      } catch {
        return;
      }
      Alert.alert(MOBILE_COPY.linkOpen(host), url, [
        { text: t("Cancel"), style: "cancel" },
        {
          text: MOBILE_COPY.linkCopy,
          onPress: whileHere(() => void Clipboard.setStringAsync(url)),
        },
        { text: MOBILE_COPY.linkOpenAction, onPress: whileHere(() => void Linking.openURL(url)) },
      ]);
    },
    [whileHere],
  );
}
