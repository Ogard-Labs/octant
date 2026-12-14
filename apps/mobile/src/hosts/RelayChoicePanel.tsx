import { useEffect, useMemo, useState } from "react";
import { StyleSheet, Switch, View } from "react-native";
import { Text } from "../ui/Text";
import type { PairedHostRelayChoice } from "@octant/client-runtime";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { useTheme } from "../../design-system";
import type { RelayChoiceStore } from "./relayChoiceStore";

export interface RelayChoicePanelProps {
  readonly hostLabel: string;
  readonly origin: string;
  readonly choices: Pick<RelayChoiceStore, "read" | "setEnabled" | "subscribe">;
  readonly testIdSuffix: string;
}

/**
 * This phone's own choice to reach one computer through its approved relay when away.
 * Off until the person turns it on; the phone then relays only when it
 * cannot reach the computer directly, and only once the computer told it
 * the address over a direct connection.
 */
export function RelayChoicePanel(props: RelayChoicePanelProps) {
  const { colors } = useTheme();
  const [choice, setChoice] = useState<PairedHostRelayChoice | undefined>();
  const { choices, origin } = props;
  useEffect(() => {
    let current = true;
    const show = (): void => {
      void choices
        .read(origin)
        .then((read) => {
          if (current) setChoice(read);
        })
        .catch(() => undefined);
    };
    show();
    const unsubscribe = choices.subscribe(show);
    return () => {
      current = false;
      unsubscribe();
    };
  }, [choices, origin]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        panel: { marginTop: mobileSpacing.lg, gap: mobileSpacing.sm },
        row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
        label: { ...mobileTypography.body, color: colors.textPrimary, flex: 1 },
        help: { ...mobileTypography.body, color: colors.textSecondary },
      }),
    [colors],
  );

  const enabled = choice?.enabled === true;
  const change = (next: boolean): void => {
    setChoice((current) => ({ ...current, enabled: next }));
    void choices.setEnabled(origin, next).catch(() => {
      setChoice((current) => ({ ...current, enabled: !next }));
    });
  };

  return (
    <View style={styles.panel} testID={`mobile-host-relay-${props.testIdSuffix}`}>
      <View style={styles.row}>
        <Text style={styles.label}>Use a relay when away</Text>
        <Switch
          accessibilityLabel={`Use a relay for ${props.hostLabel} when away`}
          onValueChange={change}
          testID={`mobile-host-relay-switch-${props.testIdSuffix}`}
          value={enabled}
        />
      </View>
      {enabled ? (
        <Text style={styles.help}>
          {choice?.address === undefined
            ? "Connect directly once to get the relay address. Check that this computer allows your phone."
            : "When the computer is out of reach, this phone tries the saved relay. Traffic stays encrypted."}
          {choice?.address && choice.fallbacks?.length
            ? ` ${choice.fallbacks.length} other ${choice.fallbacks.length === 1 ? "address" : "addresses"} saved.`
            : null}
        </Text>
      ) : null}
    </View>
  );
}
