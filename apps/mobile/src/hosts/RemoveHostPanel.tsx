import { Alert } from "react-native";
import { useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { ListRow, ListSection } from "../ui/NativeChrome";

export interface RemoveHostPanelProps {
  readonly hostLabel: string;
  /** Deletes this phone's key and connection for the host. Sends nothing to the host. */
  readonly onRemove: () => void;
  readonly testIdSuffix: string;
}

export function RemoveHostPanel(props: RemoveHostPanelProps) {
  const { colors } = useTheme();
  // Remove asks once, in the system's alert, before it deletes anything,
  // because it never reaches the computer: the computer keeps listing this
  // phone until it is revoked there.
  const ask = () =>
    Alert.alert(props.hostLabel, MOBILE_COPY.removeHostConfirm, [
      { text: MOBILE_COPY.removeHostCancel, style: "cancel" },
      { text: MOBILE_COPY.removeHostConfirmAction, style: "destructive", onPress: props.onRemove },
    ]);
  return (
    <ListSection
      footer={MOBILE_COPY.removeHostHint}
      testID={`mobile-host-remove-${props.testIdSuffix}`}
    >
      <ListRow
        accessibilityLabel={`${MOBILE_COPY.removeHostAction} ${props.hostLabel}`}
        accessory="none"
        label={MOBILE_COPY.removeHostAction}
        labelTone={colors.danger}
        last
        onPress={ask}
        testID={`mobile-host-remove-ask-${props.testIdSuffix}`}
      />
    </ListSection>
  );
}
