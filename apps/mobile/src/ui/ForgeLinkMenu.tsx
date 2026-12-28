import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Alert, Linking, Share, StyleSheet, View } from "react-native";
import { useTheme } from "../../design-system";
import { t } from "../language/translate";
import { Icon } from "./Icon";
import { MoreMenu } from "./MoreMenu";
import { MIN_TAP_TARGET } from "./touchTarget";
import { forgeLink } from "./forgeLink";

/** Opening a forge page and sharing its URL are separate, explicit choices. */
export function ForgeLinkMenu(props: {
  readonly url: string;
  readonly reference: string;
  readonly allowHttp?: boolean;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  const [copied, setCopied] = useState<string>();
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(undefined), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const parsed = forgeLink(props.url, props.allowHttp);
  if (!parsed) return null;
  const site =
    parsed.host === "github.com"
      ? "GitHub"
      : parsed.host === "gitlab.com"
        ? "GitLab"
        : parsed.host === "linear.app"
          ? "Linear"
          : parsed.host;
  const open = () =>
    Alert.alert(t`Open on ${site}?`, t`Open ${props.reference} on ${site} in your browser?`, [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Open"),
        onPress: () =>
          void Linking.openURL(props.url).catch(() => Alert.alert(t("Couldn’t open the link."))),
      },
    ]);
  const copy = () =>
    void Clipboard.setStringAsync(props.url)
      .then(() => {
        setCopied(props.url);
        AccessibilityInfo.announceForAccessibility(t("Link copied"));
      })
      .catch(() => Alert.alert(t("Couldn’t copy the link.")));
  return (
    <MoreMenu
      label={t`Share or open ${props.reference}`}
      testID={props.testID}
      sections={[
        {
          id: "link",
          items: [
            { id: "copy", icon: "copy-outline", label: t("Copy link"), onPress: copy },
            {
              id: "share",
              icon: "link-outline",
              label: t("Share link…"),
              onPress: () =>
                void Share.share({ message: props.url }).catch(() =>
                  Alert.alert(t("Couldn’t share the link.")),
                ),
            },
            { id: "open", icon: "open-outline", label: t`Open on ${site}`, onPress: open },
          ],
        },
      ]}
    >
      <View style={styles.target}>
        <Icon
          name={copied === props.url ? "checkmark" : "link-outline"}
          color={copied === props.url ? colors.success : colors.textSecondary}
          size={20}
        />
      </View>
    </MoreMenu>
  );
}
const styles = StyleSheet.create({
  target: {
    width: MIN_TAP_TARGET,
    height: MIN_TAP_TARGET,
    alignItems: "center",
    justifyContent: "center",
  },
});
