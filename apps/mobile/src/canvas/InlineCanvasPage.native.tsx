import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet } from "react-native";
import { WebView } from "react-native-webview";
import { radii, useTheme } from "../../design-system";
import {
  INLINE_CANVAS_DEFAULT_HEIGHT,
  INLINE_CANVAS_MAX_HEIGHT,
  INLINE_CANVAS_MIN_HEIGHT,
  inlineCanvasAllowsLoad,
  inlineCanvasAllowsSrcdocLoad,
  inlineCanvasHostBaseUrl,
  inlineCanvasHostShellHtml,
  inlineCanvasSrcdocShellHtml,
  inlineCanvasThemeMessage,
  readInlineCanvasHeightMessage,
  type InlineCanvasPageProps,
} from "./inlineCanvasPageUrl";
import { t } from "../language/translate";

export { resolveInlineCanvasPageUrl, type InlineCanvasPageProps } from "./inlineCanvasPageUrl";

/**
 * Sandboxed WebView loading one single-use `/api/canvas/design-page?ticket=...`
 * page from the paired computer inside an `<iframe sandbox="allow-scripts">`
 * hosted by a local shell whose `baseUrl` is the paired host's origin, so the
 * frame request carries `Sec-Fetch-Dest: iframe` and `Sec-Fetch-Site: same-origin`
 * while the untrusted design stays in a strict opaque origin.
 */
export function InlineCanvasPage(props: InlineCanvasPageProps) {
  const { colors } = useTheme();
  const [height, setHeight] = useState(
    Math.min(
      INLINE_CANVAS_MAX_HEIGHT,
      Math.max(INLINE_CANVAS_MIN_HEIGHT, props.initialHeight ?? INLINE_CANVAS_DEFAULT_HEIGHT),
    ),
  );
  const usesPinnedHtml = props.html !== undefined;
  const shellHtml = useMemo(
    () =>
      props.html !== undefined
        ? inlineCanvasSrcdocShellHtml(props.html, props.title)
        : inlineCanvasHostShellHtml(props.src, props.title),
    [props.html, props.src, props.title],
  );
  const baseUrl = useMemo(
    () => (usesPinnedHtml ? "about:blank" : inlineCanvasHostBaseUrl(props.src)),
    [props.src, usesPinnedHtml],
  );
  const source = useMemo(() => ({ html: shellHtml, baseUrl }), [baseUrl, shellHtml]);
  const view = useRef<WebView<unknown> | null>(null);
  const shareTheme = useCallback(() => {
    if (props.frameTheme !== undefined) {
      view.current?.postMessage(inlineCanvasThemeMessage(props.frameTheme));
    }
  }, [props.frameTheme]);
  useEffect(shareTheme, [shareTheme]);
  const style = useMemo(
    () =>
      StyleSheet.create({
        page: {
          height,
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          backgroundColor: colors.surface,
        },
      }).page,
    [colors, height],
  );

  return (
    <WebView
      accessibilityLabel={props.title}
      allowFileAccess={false}
      allowsLinkPreview={false}
      cacheEnabled={false}
      incognito
      javaScriptCanOpenWindowsAutomatically={false}
      javaScriptEnabled
      mediaPlaybackRequiresUserAction
      nestedScrollEnabled
      onContentProcessDidTerminate={() =>
        props.onStop?.(t("The visual stopped responding and was closed."))
      }
      onError={() => props.onStop?.(t("Could not load this visual from the computer."))}
      onHttpError={() => props.onStop?.(t("The computer refused this visual preview."))}
      onLoad={shareTheme}
      onMessage={(event) => {
        const next = readInlineCanvasHeightMessage(event.nativeEvent.data);
        if (next !== undefined) setHeight(next);
      }}
      onRenderProcessGone={() => props.onStop?.(t("The visual stopped responding and was closed."))}
      onShouldStartLoadWithRequest={(request) => {
        const allowed = usesPinnedHtml
          ? inlineCanvasAllowsSrcdocLoad(request)
          : inlineCanvasAllowsLoad(props.src, request);
        if (!allowed && request.isTopFrame !== false) {
          props.onStop?.(t("This visual tried to navigate away and was stopped."));
        }
        return allowed;
      }}
      originWhitelist={["*"]}
      setSupportMultipleWindows={false}
      sharedCookiesEnabled={false}
      ref={view}
      source={source}
      style={style}
      testID={props.testID}
      thirdPartyCookiesEnabled={false}
    />
  );
}
