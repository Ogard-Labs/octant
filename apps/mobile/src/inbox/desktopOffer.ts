import { Alert } from "react-native";
import { t } from "../language/translate";

interface Offer {
  readonly computer: string;
  readonly currentDraft: () => string;
  readonly send: (text?: string) => void;
}

/** Choosing a destination only prepares the offer. Even a fresh offer needs a new choice. */
export function confirmDesktopOffer({ computer, currentDraft, send }: Offer) {
  const draft = currentDraft();
  const includesText = draft.trim().length > 0;
  const window = t`Open Octant on ${computer} and accept within one minute. Nothing is sent to the conversation.`;
  Alert.alert(
    t("Continue on desktop"),
    includesText
      ? t`${window} Include a copy of your draft? The original and attachments stay here.`
      : window,
    [
      { text: t("Cancel"), style: "cancel" },
      { text: includesText ? t("Location only") : t("Send offer"), onPress: () => send() },
      ...(includesText ? [{ text: t("Include draft"), onPress: () => send(draft) }] : []),
    ],
  );
}

export function desktopOfferSent(computer: string, includesText: boolean, again: () => void) {
  const choice = includesText ? t("Open with draft") : t("Open");
  Alert.alert(
    t("Ready on desktop"),
    t`Choose ${choice} in Octant on ${computer} within one minute. If it expires, send a fresh offer.`,
    [
      { text: t("Offer again"), onPress: again },
      { text: t("Done"), style: "cancel" },
    ],
  );
}
