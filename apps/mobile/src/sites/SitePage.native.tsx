import { useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { useTheme } from "../../design-system";
import type { SitePageProps } from "./SitePage";
import { judgeSiteLoad, sitePath } from "./siteLoads";

export type { SitePageHandle, SitePageProps } from "./SitePage";

/**
 * One site of a paired computer. The page is untrusted: it has no bridge to
 * the app (no `onMessage`), a store of its own that ends with it, no files,
 * and no camera, microphone or place. The forwarder
 * repeats that last rule in every answer, since Android would lend the page
 * the app's own permissions.
 */
export function SitePage(props: SitePageProps) {
  const { colors } = useTheme();
  const { entry, onReady, origin, sample, serverPort } = props;
  // The library's component is generic over extra props; this page adds none.
  const view = useRef<WebView<unknown> | null>(null);
  useEffect(() => {
    onReady({
      back: () => view.current?.goBack(),
      reload: () => view.current?.reload(),
    });
    return () => onReady(undefined);
  }, [onReady]);

  /** Whether the view may load it; anything else is passed on. */
  const allows = (request: { readonly url: string; readonly isTopFrame?: boolean }): boolean => {
    // The stand-in page is a document of its own and links nowhere.
    if (sample !== undefined) return request.url === "about:blank";
    const load = judgeSiteLoad({ origin, serverPort }, request);
    if (load.kind === "load") return true;
    if (load.kind === "move") {
      // A link by the server's own address goes to the same path of this page.
      view.current?.injectJavaScript(`location.assign(${JSON.stringify(load.url)}); true;`);
    } else props.onElsewhere(load);
    return false;
  };

  return (
    <View style={styles.fill}>
      <WebView
        accessibilityLabel={props.accessibilityLabel}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        allowsBackForwardNavigationGestures
        allowsInlineMediaPlayback
        allowsLinkPreview={false}
        cacheEnabled={false}
        geolocationEnabled={false}
        incognito
        javaScriptCanOpenWindowsAutomatically={false}
        javaScriptEnabled
        mediaCapturePermissionGrantType="deny"
        mediaPlaybackRequiresUserAction
        onContentProcessDidTerminate={() => props.onStopped("gone")}
        onError={() => props.onStopped("failed")}
        onLoadEnd={() => props.onLoading(false)}
        onLoadStart={({ nativeEvent }) => {
          props.onLoading(true);
          // Android loads an address unasked when the check below is slow to answer.
          if (sample !== undefined || allows({ url: nativeEvent.url })) return;
          view.current?.stopLoading();
          props.onStopped("elsewhere");
        }}
        onNavigationStateChange={(state) => {
          const path = sitePath(origin, state.url);
          if (path !== undefined) props.onPlace({ path, canGoBack: state.canGoBack });
        }}
        onRenderProcessGone={() => props.onStopped("gone")}
        onShouldStartLoadWithRequest={allows}
        // Every address reaches the check above. A narrower list would hand
        // each refused address to the system to open in another app.
        originWhitelist={["*"]}
        ref={view}
        // The screen says what went wrong, in place of the library's own page.
        renderError={() => <View style={[styles.cover, { backgroundColor: colors.canvas }]} />}
        setSupportMultipleWindows={false}
        sharedCookiesEnabled={false}
        source={sample === undefined ? { uri: entry } : { html: sample, baseUrl: "about:blank" }}
        style={styles.page}
        thirdPartyCookiesEnabled={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // A page without a background of its own is drawn on white, as in a browser.
  page: { flex: 1, backgroundColor: "#ffffff" },
  cover: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
});
