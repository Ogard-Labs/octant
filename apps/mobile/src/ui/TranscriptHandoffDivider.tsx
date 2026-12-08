import { useMemo } from "react";
import { StyleSheet, View, type TextStyle, type ViewStyle } from "react-native";
import { Text } from "./Text";
import { Icon } from "./Icon";
import { PROVIDER_GLYPH_COLOR_FALLBACKS } from "@octant/theme";
import { radii, space, typography, useTheme } from "../../design-system";
import type {
  MobileHandoffEndpoint,
  MobileTranscriptHandoffEntry,
  MobileTranscriptHandoffKind,
} from "./transcriptHandoffPresentation";

type LeadIconName = "swap-horizontal-outline" | "git-branch-outline" | "return-up-back-outline";

function leadIconFor(kind: MobileTranscriptHandoffKind): LeadIconName {
  switch (kind) {
    case "context-handoff":
    case "model-switch":
      return "swap-horizontal-outline";
    case "fork":
    case "branch":
      return "git-branch-outline";
    case "rewind":
      return "return-up-back-outline";
  }
}

function ProviderBadge(props: { readonly endpoint: MobileHandoffEndpoint }) {
  const { colors } = useTheme();
  const accent =
    props.endpoint.driverKind === undefined
      ? undefined
      : PROVIDER_GLYPH_COLOR_FALLBACKS[props.endpoint.driverKind];
  if (props.endpoint.monogram === undefined) return null;
  return (
    <View
      accessible={false}
      style={{
        width: 15,
        height: 15,
        borderRadius: radii.xs,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: accent ?? colors.glassStroke,
        backgroundColor: colors.glassFillThin,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text
        style={{
          fontSize: 8,
          fontWeight: "600",
          color: accent ?? colors.textSecondary,
          includeFontPadding: false,
        }}
      >
        {props.endpoint.monogram}
      </Text>
    </View>
  );
}

function HandoffEndpoint(props: {
  readonly endpoint: MobileHandoffEndpoint;
  readonly showMark: boolean;
  readonly styles: {
    readonly endpoint: ViewStyle;
    readonly namedEndpoint: ViewStyle;
    readonly account: TextStyle;
    readonly model: TextStyle;
  };
  readonly textStyle: TextStyle;
}) {
  const { endpoint, styles, textStyle } = props;
  const named = endpoint.named;
  return (
    <View style={named === undefined ? styles.endpoint : [styles.endpoint, styles.namedEndpoint]}>
      {props.showMark ? <ProviderBadge endpoint={endpoint} /> : null}
      {named === undefined ? (
        <Text numberOfLines={1} style={textStyle}>
          {endpoint.label}
        </Text>
      ) : (
        <>
          <Text numberOfLines={1} style={[textStyle, styles.account]}>
            {named.account}
          </Text>
          <Text numberOfLines={1} style={[textStyle, styles.model]}>
            {`· ${named.model}`}
          </Text>
        </>
      )}
    </View>
  );
}

/**
 * Shared inline handoff boundary for the phone's Chat, Work, and Code
 * transcripts: a full-width hairline with the transition icon, label, and
 * source-to-target models with provider marks, followed by the host's
 * disclosure note when context was carried.
 */
export function TranscriptHandoffDivider(props: {
  readonly entry: MobileTranscriptHandoffEntry;
  readonly testID?: string;
}) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          alignItems: "center",
          gap: space.xs,
          paddingVertical: space.xs,
          width: "100%",
        },
        ruleRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          width: "100%",
        },
        hairline: {
          flex: 1,
          minWidth: 12,
          height: StyleSheet.hairlineWidth,
          backgroundColor: colors.hairline,
        },
        content: {
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "center",
          gap: space.xs,
          flexShrink: 1,
        },
        lead: {
          flexDirection: "row",
          alignItems: "center",
          gap: space.xs,
        },
        leadText: {
          fontSize: typography.meta.fontSize,
          lineHeight: 16,
          color: colors.textTertiary,
        },
        route: {
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "center",
          gap: space.xs,
          flexShrink: 1,
        },
        endpoint: {
          flexDirection: "row",
          alignItems: "center",
          gap: space.xs,
          maxWidth: 160,
        },
        // An end that names its account holds two names, so it takes a row of
        // its own when it must and shrinks to the row; the account gives way.
        namedEndpoint: {
          maxWidth: 320,
          flexShrink: 1,
        },
        account: {
          flexShrink: 1,
        },
        // The model never gives way to the account. Its own cap leaves the
        // mark and a little of the account room in the narrowest row.
        model: {
          flexShrink: 0,
          maxWidth: 200,
        },
        fromModel: {
          fontSize: typography.meta.fontSize,
          lineHeight: 16,
          color: colors.textSecondary,
          flexShrink: 1,
        },
        toModel: {
          fontSize: typography.meta.fontSize,
          lineHeight: 16,
          fontWeight: "500",
          color: colors.textPrimary,
          flexShrink: 1,
        },
        note: {
          fontSize: typography.meta.fontSize,
          lineHeight: 16,
          color: colors.textTertiary,
          textAlign: "center",
          paddingHorizontal: space.sm,
        },
      }),
    [colors],
  );

  const { entry } = props;
  const route = entry.route;

  return (
    <View style={styles.container} testID={props.testID ?? "mobile-transcript-handoff"}>
      <View
        accessibilityLabel={entry.accessibleLabel}
        accessible
        style={styles.ruleRow}
        testID={`${props.testID ?? "mobile-transcript-handoff"}-rule`}
      >
        <View style={styles.hairline} />
        <View style={styles.content}>
          <View style={styles.lead}>
            <Icon color={colors.textTertiary} name={leadIconFor(entry.kind)} size={12} />
            <Text style={styles.leadText}>{entry.heading}</Text>
          </View>
          {route === undefined ? null : (
            <View style={styles.route}>
              <HandoffEndpoint
                endpoint={route.from}
                showMark
                styles={styles}
                textStyle={styles.fromModel}
              />
              <Icon color={colors.textTertiary} name="arrow-forward" size={11} />
              <HandoffEndpoint
                endpoint={route.to}
                showMark={route.showToMark}
                styles={styles}
                textStyle={styles.toModel}
              />
            </View>
          )}
        </View>
        <View style={styles.hairline} />
      </View>
      {entry.disclosure === undefined ? null : (
        <Text style={styles.note} testID={`${props.testID ?? "mobile-transcript-handoff"}-note`}>
          {entry.disclosure}
        </Text>
      )}
    </View>
  );
}
