import { useMemo, useState } from "react";
import { StyleSheet } from "react-native";
import { WebView } from "react-native-webview";
import { radii, useTheme } from "../../design-system";
import type { InlineCanvasPageProps } from "./InlineCanvasPage";

export { resolveInlineCanvasPageUrl, type InlineCanvasPageProps } from "./InlineCanvasPage";

const MIN_HEIGHT = 140;
const MAX_HEIGHT = 680;
const DEFAULT_HEIGHT = 320;

function readHeightMessage(raw: string): number | undefined {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const height = (parsed as { readonly height?: unknown }).height;
    if (typeof height !== "number" || !Number.isFinite(height)) return undefined;
    return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(height)));
  } catch {
    return undefined;
  }
}

/**
 * Sandboxed WebView loading one single-use `/api/canvas/design-page?ticket=...`
 * page from the paired computer. No cookies, no file access, no navigation away
 * from the ticketed page, and bounded auto-height from the host bridge.
 */
export function InlineCanvasPage(props: InlineCanvasPageProps) {
  const { colors } = useTheme();
  const [height, setHeight] = useState(
    Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, props.initialHeight ?? DEFAULT_HEIGHT)),
  );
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
        props.onStop?.("The visual stopped responding and was closed.")
      }
      onError={() => props.onStop?.("Could not load this visual from the computer.")}
      onHttpError={() => props.onStop?.("The computer refused this visual preview.")}
      onMessage={(event) => {
        const next = readHeightMessage(event.nativeEvent.data);
        if (next !== undefined) setHeight(next);
      }}
      onRenderProcessGone={() => props.onStop?.("The visual stopped responding and was closed.")}
      onShouldStartLoadWithRequest={(request) => {
        const allowed =
          request.url === props.src ||
          request.url === "about:blank" ||
          request.url === "about:srcdoc";
        if (!allowed && request.isTopFrame !== false) {
          props.onStop?.("This visual tried to navigate away and was stopped.");
        }
        return allowed;
      }}
      originWhitelist={["*"]}
      setSupportMultipleWindows={false}
      sharedCookiesEnabled={false}
      source={{ uri: props.src }}
      style={style}
      testID={props.testID}
      thirdPartyCookiesEnabled={false}
    />
  );
}
