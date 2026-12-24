import { Linking, Platform } from "react-native";
import { openAuthSessionAsync } from "expo-web-browser";
import type { ConnectDevice } from "@octant/client-runtime/connect-device";
import { CONNECT_RETURN_LINK, type ConnectHostSignIn } from "@octant/contracts/octant-connect";
import { readConnectReturnLink } from "@octant/domain/octant-connect-policy";
import { beginMobileHighRiskPrompt } from "../security/mobileAuthPromptState";

/**
 * Opens the page of the service a sign-in waits for. On iPhone and iPad it
 * comes up over the app and hands its answer back itself; elsewhere the person's
 * own browser opens, and its answer comes as a link.
 */
export async function openConnectTrip(
  signIn: ConnectHostSignIn | undefined,
  connect: Pick<ConnectDevice, "returned" | "stopSignIn">,
): Promise<void> {
  if (signIn === undefined || signIn.via.kind === "email") return;
  const { openUrl } = signIn.via;
  if (Platform.OS !== "ios") {
    // Its page keeps a button that opens it again.
    await Linking.openURL(openUrl).catch(() => undefined);
    return;
  }
  // Asking for the passkey makes the app inactive, which would lock it under the page.
  const release = beginMobileHighRiskPrompt();
  const result = await openAuthSessionAsync(openUrl, CONNECT_RETURN_LINK)
    .catch(() => undefined)
    .finally(release);
  // Closed without an answer, it is the person who goes no further.
  if (result?.type === "success") await connect.returned(result.url);
  else await connect.stopSignIn();
}

/**
 * Hears the link the browser comes back with, for as long as the app runs, and
 * the one that opened the app when it was closed meanwhile. Whether it belongs
 * to the sign-in that waits is for the sign-in to say.
 */
export function hearConnectReturns(connect: Pick<ConnectDevice, "returned">): void {
  const hear = (url: string): void => {
    if (readConnectReturnLink(url) !== undefined) void connect.returned(url);
  };
  Linking.addEventListener("url", ({ url }) => hear(url));
  void Linking.getInitialURL()
    .then((url) => hear(url ?? ""))
    .catch(() => undefined);
}
