import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Linking } from "react-native";
import type { MobileInboxRow } from "@octant/client-runtime";
import type {
  MobileComputersDeepLinkTarget,
  MobileQuickActionTarget,
} from "../notifications/deepLinks";
import {
  captureMobileDeepLink,
  consumeMobileDeepLink,
  type MobileDeepLinkCaptureState,
} from "./mobileDeepLinkCaptureState";

export function MobileDeepLinkCapture(props: {
  readonly children: (
    pendingDeepLinkRow: MobileInboxRow | undefined,
    onDeepLinkConsumed: () => void,
    pendingComputersLink: MobileComputersDeepLinkTarget | undefined,
    pendingQuickAction: MobileQuickActionTarget | undefined,
  ) => ReactNode;
}) {
  const [state, setState] = useState<MobileDeepLinkCaptureState>({});
  const openUrl = useCallback((url: string | null | undefined) => {
    if (url === null || url === undefined) return;
    setState((current) => captureMobileDeepLink(current, url));
  }, []);

  useEffect(() => {
    const subscription = Linking.addEventListener("url", (event) => openUrl(event.url));
    void Linking.getInitialURL().then(openUrl);
    return () => subscription.remove();
  }, [openUrl]);

  return props.children(
    state.pendingDeepLinkRow,
    () => setState(consumeMobileDeepLink),
    state.pendingComputersLink,
    state.pendingQuickAction,
  );
}
