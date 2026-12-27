import { typography, useTheme } from "../../design-system";
import { Text } from "../ui/Text";
import { t } from "../language/translate";

export interface BrowserRecordingPlayerProps {
  readonly dataUrl: string;
  readonly label: string;
  readonly testID?: string;
}

/** Web/jsdom fallback; native builds play WebM captures via `expo-video`. */
export function BrowserRecordingPlayer(props: BrowserRecordingPlayerProps) {
  const { colors } = useTheme();
  return (
    <Text
      style={{ color: colors.textSecondary, fontSize: typography.caption.fontSize }}
      testID={props.testID}
    >{t`Recording ready (${props.label}) — play on iOS or Android.`}</Text>
  );
}
