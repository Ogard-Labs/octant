import { typography, useTheme } from "../../design-system";
import { Text } from "../ui/Text";
import type { InlineCanvasPageProps } from "./inlineCanvasPageUrl";

export { resolveInlineCanvasPageUrl, type InlineCanvasPageProps } from "./inlineCanvasPageUrl";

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
