import { useMemo } from "react";
import { ActivityIndicator, StyleSheet } from "react-native";
import { WebView } from "react-native-webview";
import { useTheme } from "../../design-system";
import type { DrawingProps } from "./CanvasDrawingImage";

/** Native Image does not decode SVG reliably. The one image is data, never an HTML document
 * supplied by the artifact. No bridge, scripts, storage, file access, or navigation. */
export function CanvasDrawingImage({ uri, onError, decorative }: DrawingProps) {
  const { colors } = useTheme();
  const source = useMemo(
    () => ({
      baseUrl: "about:blank",
      html: `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; base-uri 'none'; form-action 'none'"><body marginwidth="0" marginheight="0"><img width="100%" height="100%" alt="" src="${uri.replaceAll('"', "%22")}">`,
    }),
    [uri],
  );
  return (
    <WebView
      accessible={false}
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      allowsLinkPreview={false}
      cacheEnabled={false}
      domStorageEnabled={false}
      incognito
      javaScriptCanOpenWindowsAutomatically={false}
      javaScriptEnabled={false}
      onContentProcessDidTerminate={onError}
      onError={onError}
      onRenderProcessGone={onError}
      onShouldStartLoadWithRequest={(request) => request.url === "about:blank"}
      originWhitelist={["*"]}
      startInLoadingState={!decorative}
      renderLoading={() => (
        <ActivityIndicator style={StyleSheet.absoluteFill} color={colors.accent} />
      )}
      scrollEnabled={false}
      setSupportMultipleWindows={false}
      sharedCookiesEnabled={false}
      source={source}
      style={[StyleSheet.absoluteFill, { backgroundColor: "transparent" }]}
      thirdPartyCookiesEnabled={false}
    />
  );
}
