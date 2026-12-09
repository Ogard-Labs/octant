import { useMemo } from "react";
import { StyleSheet } from "react-native";
import { WebView } from "react-native-webview";
import { radii, useTheme } from "../../../design-system";
import { connectorAppAllowsLoad, connectorAppWebViewGrants } from "./connectorApp";
import type { ConnectorAppPageProps } from "./ConnectorAppPage";

/** The page is drawn this tall and scrolls inside; the phone reads no size from it. */
const APP_HEIGHT = 360;

/**
 * The app's ticketed page as the WebView's own document. The page is its own
 * parent and the phone passes it no messages: no injected script and no
 * message handler. Nothing of Octant's session reaches it: no shared cookies,
 * a private store, and no file access. The page's own frame loads only the
 * one page, and a page that tries to leave is stopped, as a frame that loads
 * a second page is on the web. A subframe loads only what the page's policy
 * lets it frame: `blob:`, a blank or `srcdoc` document, or a declared frame
 * origin.
 */
export function ConnectorAppPage(props: ConnectorAppPageProps) {
  const { colors } = useTheme();
  const { frameOrigins, src, stop } = props;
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
      setSupportMultipleWindows={false}
      sharedCookiesEnabled={false}
      source={{ uri: src }}
      style={style}
      thirdPartyCookiesEnabled={false}
    />
  );
}
