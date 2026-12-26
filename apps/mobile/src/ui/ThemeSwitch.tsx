import { Switch, type SwitchProps } from "react-native";
import { useTheme } from "../../design-system/theme";

/**
 * Theme-aware switch using the active accent (`colors.primary` — or strong
 * neutral ink in Mono / Increase Contrast) with contrast-safe knob inks.
 */
export function ThemeSwitch(props: SwitchProps) {
  const { colors } = useTheme();
  const checked = props.value === true;
  return (
    <Switch
      ios_backgroundColor={colors.switchTrackOff}
      thumbColor={checked ? colors.switchThumbOn : colors.switchThumbOff}
      trackColor={{ false: colors.switchTrackOff, true: colors.primary }}
      // The system's switch hangs from the top of its row unless told otherwise.
      style={{ alignSelf: "center" }}
      {...props}
    />
  );
}
