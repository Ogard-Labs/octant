import { relayConnectorAppCalls } from "@octant/client-runtime/connector-app-calls";
import { useEffect, useMemo, useRef } from "react";
import { StyleSheet } from "react-native";
import { WebView } from "react-native-webview";
import { appResultScript, readWebViewMessage } from "./connectorAppBridge";
import { radii, useTheme } from "../../../design-system";
import { connectorAppAllowsLoad, connectorAppWebViewGrants } from "./connectorApp";
import type { ConnectorAppPageProps } from "./ConnectorAppPage";

/** The page is drawn this tall and scrolls inside; the phone reads no size from it. */
const APP_HEIGHT = 360;

/**
 * The app's ticketed page as the WebView's own document. The page is its own
 * parent. The phone reads one kind of message from it, a tool call the ticketed
 * page sends, and answers each by dispatching the computer's answer into the
 * page; it injects nothing else. Nothing of Octant's session reaches it: no shared cookies,
 * a private store, and no file access. The page's own frame loads only the
 * one page, and a page that tries to leave is stopped, as a frame that loads
 * a second page is on the web. A subframe loads only what the page's policy
 * lets it frame: `blob:`, a blank or `srcdoc` document, or a declared frame
 * origin.
 */
export function ConnectorAppPage(props: ConnectorAppPageProps) {
  const { colors } = useTheme();
  const { frameOrigins, src, stop, ask } = props;
  // The library's component is generic over extra props; this page adds none.
  const view = useRef<WebView<unknown> | null>(null);
  const relay = useRef<ReturnType<typeof relayConnectorAppCalls> | undefined>(undefined);
  // Stopping the page or closing the view withdraws every call still waiting.
  useEffect(() => {
    const relayed = relayConnectorAppCalls({
      ask,
      post: (id, payload) => view.current?.injectJavaScript(appResultScript(id, payload)),
    });
    relay.current = relayed;
    return () => relayed.close();
  }, [ask]);
  const grants = connectorAppWebViewGrants(props.permissions);
  const style = useMemo(
    () =>
      StyleSheet.create({
        page: {
          height: APP_HEIGHT,
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          backgroundColor: colors.control,
        },
      }).page,
    [colors],
  );
  return (
    <WebView
      accessibilityLabel={props.title}
      allowFileAccess={false}
      allowsLinkPreview={false}
      cacheEnabled={false}
      geolocationEnabled={grants.geolocationEnabled}
      incognito
      javaScriptCanOpenWindowsAutomatically={false}
      javaScriptEnabled
      mediaCapturePermissionGrantType={grants.mediaCapturePermissionGrantType}
      mediaPlaybackRequiresUserAction
      nestedScrollEnabled
      onContentProcessDidTerminate={() => stop("The app's page went away, so it was stopped.")}
      onError={() => stop("The phone could not load the app's page.")}
      onHttpError={() => stop("The computer refused the app's page.")}
      onMessage={(event) => {
        relay.current?.take(readWebViewMessage(src, event.nativeEvent));
      }}
      onRenderProcessGone={() => stop("The app's page went away, so it was stopped.")}
      onShouldStartLoadWithRequest={(request) => {
        // iOS asks for subframe loads too, marked as not the top frame.
        const allowed = connectorAppAllowsLoad(
          { url: src, frameOrigins },
          { url: request.url, isTopFrame: request.isTopFrame },
        );
        if (!allowed && request.isTopFrame) {
          stop("The app tried to open another page, so it was stopped.");
        }
        return allowed;
      }}
      // Every address reaches the check above.
      // A narrower list would hand each refused address to the system to
      // open in another app, which is how the library treats an address
      // outside its list.
      originWhitelist={["*"]}
      ref={view}
      setSupportMultipleWindows={false}
      sharedCookiesEnabled={false}
      source={{ uri: src }}
      style={style}
      thirdPartyCookiesEnabled={false}
    />
  );
}
