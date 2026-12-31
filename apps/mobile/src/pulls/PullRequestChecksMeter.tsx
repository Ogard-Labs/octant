import { View } from "react-native";
import { useTheme } from "../../design-system";
import { CHECK_PRESENTATION } from "@octant/theme/status-presentation";
import { DotMeter } from "../ui/DotMeter";
import { forgeStatusInk } from "../ui/statusPresentation";
import { t } from "../language/translate";

export interface PullRequestChecksMeterProps {
  readonly passed: number;
  readonly failed: number;
  readonly pending: number;
  readonly total: number;
}

/** Eight columns: enough to see how far the checks are, with the words beside it. */
const WIDTH = 38;

/** How far a pull request's checks are, in dots: what failed first, then what passed. */
export function PullRequestChecksMeter(props: PullRequestChecksMeterProps) {
  const { colors } = useTheme();
  const total = Math.max(1, props.total);
  return (
    <View
      accessibilityLabel={t`${String(props.passed)} of ${String(props.total)} checks passing`}
      testID="mobile-pr-checks-meter"
    >
      <DotMeter
        parts={[
          {
            share: props.failed / total,
            color: forgeStatusInk(CHECK_PRESENTATION.failing.tone, colors),
          },
          { share: props.passed / total, color: colors.textSecondary },
        ]}
        width={WIDTH}
      />
    </View>
  );
}
