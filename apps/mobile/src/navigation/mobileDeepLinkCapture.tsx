import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Linking } from "react-native";
import { observeAppShortcuts } from "../notifications/mobileNotificationPort";
import type {
  MobileComputersDeepLinkTarget,
  MobilePromptLinkTarget,
  MobileQuickActionTarget,
} from "../notifications/deepLinks";
import {
  captureMobileDeepLink,
  consumeMobileDeepLink,
  consumeMobileShareSignal,
  type MobileDeepLinkCaptureState,
  type PendingThreadLink,
} from "./mobileDeepLinkCaptureState";

export function MobileDeepLinkCapture(props: {
  readonly children: (
    pendingDeepLinkRow: PendingThreadLink | undefined,
    onDeepLinkConsumed: () => void,
    pendingComputersLink: MobileComputersDeepLinkTarget | undefined,
    pendingQuickAction: MobileQuickActionTarget | undefined,
    pendingShareSignal: number | undefined,
    onShareSignalConsumed: () => void,
    pendingPromptLink: MobilePromptLinkTarget | undefined,
  ) => ReactNode;
}) {
  const [state, setState] = useState<MobileDeepLinkCaptureState>({});
  const openUrl = useCallback((url: string | null | undefined) => {
    if (url === null || url === undefined) return;
    setState((current) => captureMobileDeepLink(current, url));
  }, []);

  useEffect(() => {
    let waitingForLaunch = true;
    const receive = (url: string) => {
      waitingForLaunch = false;
      openUrl(url);
    };
    const subscription = Linking.addEventListener("url", (event) => receive(event.url));
    const shortcuts = observeAppShortcuts(receive);
    void Linking.getInitialURL().then((url) => {
      if (waitingForLaunch) openUrl(url);
    });
    return () => {
      waitingForLaunch = false;
      shortcuts?.remove();
      subscription.remove();
    };
  }, [openUrl]);

  const onDeepLinkConsumed = useCallback(() => setState(consumeMobileDeepLink), []);
  const onShareSignalConsumed = useCallback(() => setState(consumeMobileShareSignal), []);

  return props.children(
    state.pendingDeepLinkRow,
    onDeepLinkConsumed,
    state.pendingComputersLink,
    state.pendingQuickAction,
    state.pendingShareSignal,
    onShareSignalConsumed,
    state.pendingPromptLink,
  );
}
