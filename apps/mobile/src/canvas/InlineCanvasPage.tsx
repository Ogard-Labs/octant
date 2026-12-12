import { typography, useTheme } from "../../design-system";
import { Text } from "../ui/Text";

export interface InlineCanvasPageProps {
  readonly src: string;
  readonly title: string;
  readonly initialHeight?: number;
  readonly onStop?: (note: string) => void;
  readonly testID?: string;
}

/** Validates that a design-page URL resolves strictly to the paired host's ticketed path. */
export function resolveInlineCanvasPageUrl(origin: string, pagePath: string): string | undefined {
  if (!/^\/api\/canvas\/design-page\?ticket=[A-Za-z0-9_-]{43}$/.test(pagePath)) {
    return undefined;
  }
  try {
    const base = new URL(origin);
    const full = new URL(pagePath, base);
    if (full.origin !== base.origin || full.pathname !== "/api/canvas/design-page") {
      return undefined;
    }
    return full.toString();
  } catch {
    return undefined;
  }
}

/**
 * Web/jsdom placeholder for the sandboxed WebView drawn in
 * `InlineCanvasPage.native.tsx`.
 */
export function InlineCanvasPage(props: InlineCanvasPageProps) {
  const { colors } = useTheme();
  return (
    <Text
      style={{ color: colors.textSecondary, fontSize: typography.caption.fontSize }}
      testID={props.testID}
    >
      {props.title} runs in the mobile app.
    </Text>
  );
}
