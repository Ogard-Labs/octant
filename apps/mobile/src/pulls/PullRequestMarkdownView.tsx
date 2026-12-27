import { useMemo, useState } from "react";
import { Alert, Linking, Pressable, StyleSheet, View } from "react-native";
import { radii, useTheme } from "../../design-system";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { Icon } from "../ui/Icon";
import { MessageBlocks } from "../ui/MessageBlocks";
import { Text } from "../ui/Text";
import { parsePullRequestMarkdown, type PullRequestMarkdownBlock } from "./pullRequestMarkdown";
import { t, tShared } from "../language/translate";

export interface PullRequestMarkdownProps {
  readonly text: string;
}

function confirmOpenRemoteImage(url: string, alt: string) {
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    // Keep full URL as fallback label.
  }
  Alert.alert(
    t("Open external image?"),
    t`Open "${alt}" on ${host} in your browser? Octant does not load remote pull-request images automatically.`,
    [
      { text: t("Cancel"), style: "cancel" },
      { text: t("Open"), onPress: () => void Linking.openURL(url) },
    ],
  );
}

function DetailsBlock(props: { readonly summary: string; readonly body: string }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        card: {
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          borderRadius: radii.sm,
          backgroundColor: colors.surfaceSolid,
          overflow: "hidden",
        },
        head: {
          flexDirection: "row",
          alignItems: "center",
          gap: mobileSpacing.xs,
          paddingHorizontal: mobileSpacing.sm,
          paddingVertical: mobileSpacing.xs,
          minHeight: 36,
        },
        summary: {
          ...mobileTypography.detail,
          flex: 1,
          color: colors.textPrimary,
          fontWeight: "500",
        },
        body: {
          paddingHorizontal: mobileSpacing.sm,
          paddingBottom: mobileSpacing.sm,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.border,
          paddingTop: mobileSpacing.xs,
        },
      }),
    [colors],
  );
  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((current) => !current)}
        style={styles.head}
      >
        <Icon
          color={colors.textSecondary}
          name={open ? "chevron-down" : "chevron-forward"}
          size={14}
        />
        <Text numberOfLines={2} style={styles.summary}>
          {tShared(props.summary)}
        </Text>
      </Pressable>
      {open ? (
        <View style={styles.body}>
          <PullRequestMarkdown text={props.body} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * Renders GitHub/GHE pull request descriptions and review comments with HTML
 * comments stripped, `<details>` collapsible, severity badges styled calmly,
 * and remote images gated behind confirmation links.
 */
export function PullRequestMarkdown(props: PullRequestMarkdownProps) {
  const { colors } = useTheme();
  const blocks = useMemo(() => parsePullRequestMarkdown(props.text), [props.text]);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        stack: { gap: mobileSpacing.xs },
        imageLink: {
          flexDirection: "row",
          alignItems: "center",
          gap: mobileSpacing.xs,
          paddingHorizontal: mobileSpacing.sm,
          paddingVertical: mobileSpacing.xs,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          backgroundColor: colors.control,
        },
        imageLabel: {
          ...mobileTypography.caption,
          color: colors.accent,
          flex: 1,
        },
        badge: {
          paddingHorizontal: mobileSpacing.sm,
          paddingVertical: 4,
          borderRadius: radii.sm,
          backgroundColor: colors.control,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
        },
        badgeText: {
          ...mobileTypography.caption,
          fontWeight: "600",
        },
      }),
    [colors],
  );

  if (blocks.length === 0) return null;

  const badgeColor = (
    severity: Extract<PullRequestMarkdownBlock, { readonly kind: "badge" }>["severity"],
  ) =>
    severity === "critical" || severity === "high"
      ? colors.danger
      : severity === "medium"
        ? colors.warning
        : colors.textSecondary;

  return (
    <View style={styles.stack}>
      {blocks.map((block, index) => {
        if (block.kind === "markdown") {
          return <MessageBlocks key={`md-${String(index)}`} text={block.text} tone="assistant" />;
        }
        if (block.kind === "details") {
          return (
            <DetailsBlock
              body={block.body}
              key={`details-${String(index)}`}
              summary={tShared(block.summary)}
            />
          );
        }
        if (block.kind === "image-link") {
          return (
            <Pressable
              accessibilityRole="link"
              key={`img-${String(index)}`}
              onPress={() => confirmOpenRemoteImage(block.url, block.alt)}
              style={styles.imageLink}
            >
              <Icon color={colors.textSecondary} name="image-outline" size={14} />
              <Text numberOfLines={1} style={styles.imageLabel}>
                {t`Open image: ${block.alt}`}
              </Text>
              <Icon color={colors.textTertiary} name="open-outline" size={13} />
            </Pressable>
          );
        }
        return (
          <View key={`badge-${String(index)}`} style={styles.badge}>
            <Text style={[styles.badgeText, { color: badgeColor(block.severity) }]}>
              {block.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}
