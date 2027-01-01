import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { radii, useTheme } from "../../design-system";
import { ShownAskContext } from "./AskSlot";
import { MOBILE_COPY } from "../copy";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { Icon } from "../ui/Icon";
import { StateDots } from "../ui/StateDots";
import { Text } from "../ui/Text";

export type AskKind = "permission" | "question" | "input" | "sign-in" | "proposal";

const ASK_KIND_LABEL: Readonly<Record<AskKind, string>> = {
  permission: MOBILE_COPY.askKindPermission,
  question: MOBILE_COPY.askKindQuestion,
  input: MOBILE_COPY.askKindInput,
  "sign-in": MOBILE_COPY.askKindSignIn,
  proposal: MOBILE_COPY.askKindProposal,
};

/**
 * Shared container for cards that ask above the composer
 * (`DESIGN.md#cards-above-the-composer`): a solid fill and `radii.md`, with no
 * frame and no shadow. It adds no side margin: the transcript already holds it
 * to the composer's sides, and a page without that inset supplies its own.
 * Never carries a coloured rail or a tinted kind badge.
 */
export function AskCard(props: {
  readonly children: ReactNode;
  readonly accessibilityLabel?: string | undefined;
  readonly testID?: string | undefined;
}) {
  const { colors, increasedContrast } = useTheme();
  return (
    <View
      accessibilityLabel={props.accessibilityLabel}
      style={[
        styles.card,
        { backgroundColor: colors.decision },
        increasedContrast
          ? { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.hairlineStrong }
          : null,
      ]}
      testID={props.testID}
    >
      {props.children}
    </View>
  );
}

/**
 * The answers of an ask card: a bar from edge to edge under one hairline. The
 * way out comes first and quiet, and the answer that lets the work go on last.
 */
export function AskAnswers(props: {
  readonly wayOut?: ReactNode;
  readonly children?: ReactNode;
  readonly testID?: string | undefined;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.answers, { borderTopColor: colors.hairline }]} testID={props.testID}>
      {props.wayOut === undefined ? null : <View style={styles.wayOut}>{props.wayOut}</View>}
      {props.children}
    </View>
  );
}

/**
 * What the card asks for, in the words' own case, after the mark of whatever
 * waits for the person. The mark is the card's one colour above its answers.
 */
export function AskCardHead(props: {
  readonly kind: AskKind;
  readonly label?: string | undefined;
  readonly trailing?: ReactNode | undefined;
}) {
  const { colors } = useTheme();
  const shown = useContext(ShownAskContext);
  return (
    <View style={styles.head}>
      <View style={styles.headLead}>
        <StateDots color={colors.warning} name="state-needs-you" size={14} />
        <Text style={[mobileTypography.caption, styles.headLabel, { color: colors.textPrimary }]}>
          {props.label ?? ASK_KIND_LABEL[props.kind]}
        </Text>
      </View>
      {props.trailing}
      {shown?.pager}
    </View>
  );
}

const DEFAULT_CLAMP_LINES = 3;
const APPROX_CHARS_PER_LINE = 44;

/**
 * Recessed detail well for commands, paths, tool inputs, scripts, and plans
 * inside an ask card (`DESIGN.md#cards-above-the-composer`).
 *
 * Clamps long text to three lines by default with a Show all / Show less
 * toggle, or scrolls the whole text when `scrollable` is set. When `copyable`
 * is true, draws a quiet trailing Copy button that copies the full text even
 * while clamped.
 */
export function AskWell(props: {
  readonly value: string;
  readonly copyable?: boolean | undefined;
  readonly scrollable?: boolean | undefined;
  readonly prose?: boolean;
  readonly maxHeight?: number | undefined;
  readonly clampLines?: number | undefined;
  readonly accessibilityLabel?: string | undefined;
  readonly testID?: string | undefined;
  readonly scrollTestID?: string | undefined;
  readonly textTestID?: string | undefined;
  readonly showAllTestID?: string | undefined;
  readonly copyTestID?: string | undefined;
}) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const [wrapped, setWrapped] = useState<string>();
  const width = useRef<number>(undefined);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      if (timerRef.current !== undefined) clearTimeout(timerRef.current);
    },
    [],
  );

  const clampLines = props.clampLines ?? DEFAULT_CLAMP_LINES;
  const clamped =
    props.scrollable !== true &&
    (wrapped === props.value ||
      props.value.split("\n").length > clampLines ||
      props.value.length > clampLines * APPROX_CHARS_PER_LINE);

  const copy = () => {
    void Clipboard.setStringAsync(props.value)
      .then(() => {
        setCopied(true);
        if (timerRef.current !== undefined) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setCopied(false), 1_500);
      })
      .catch(() => undefined);
  };

  return (
    <View
      style={[
        styles.well,
        {
          backgroundColor: colors.instrumentWell,
        },
      ]}
      testID={props.testID}
    >
      <View style={styles.wellRow}>
        {props.scrollable === true ? (
          <ScrollView
            accessibilityLabel={props.accessibilityLabel}
            nestedScrollEnabled
            persistentScrollbar
            style={[styles.wellScroll, { maxHeight: props.maxHeight ?? 240 }]}
            testID={props.scrollTestID}
          >
            <Text
              selectable
              style={[
                props.prose ? mobileTypography.detail : mobileTypography.mono,
                styles.wellText,
                { color: colors.textPrimary },
              ]}
              testID={props.textTestID}
            >
              {props.value}
            </Text>
          </ScrollView>
        ) : (
          <Text
            numberOfLines={expanded || !clamped ? undefined : clampLines}
            onLayout={({ nativeEvent }) => {
              const next = nativeEvent.layout.width;
              if (width.current !== undefined && width.current !== next) setWrapped(undefined);
              width.current = next;
            }}
            onTextLayout={({ nativeEvent }) => {
              // A short command can still wrap past three lines on a narrow phone.
              if (!clamped && nativeEvent.lines.length > clampLines) setWrapped(props.value);
            }}
            selectable
            style={[
              mobileTypography.mono,
              styles.wellText,
              styles.wellBody,
              { color: colors.textPrimary },
            ]}
            testID={props.textTestID}
          >
            {props.value}
          </Text>
        )}
        {props.copyable === true ? (
          <Pressable
            accessibilityLabel={copied ? MOBILE_COPY.askCopied : MOBILE_COPY.askCopy}
            accessibilityRole="button"
            hitSlop={{ top: 8, bottom: 8 }}
            onPress={copy}
            style={styles.copyButton}
            testID={props.copyTestID ?? "mobile-ask-well-copy"}
          >
            <Icon
              color={colors.textSecondary}
              name={copied ? "checkmark" : "copy-outline"}
              size={16}
            />
          </Pressable>
        ) : null}
      </View>
      {clamped ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setExpanded((open) => !open)}
          style={styles.toggle}
          testID={props.showAllTestID ?? "mobile-ask-well-show-all"}
        >
          <Text
            style={[mobileTypography.caption, styles.toggleLabel, { color: colors.textPrimary }]}
          >
            {expanded ? MOBILE_COPY.approvalShowLess : MOBILE_COPY.approvalShowAll}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radii.md,
    marginVertical: mobileSpacing.sm,
    padding: mobileSpacing.md,
    gap: mobileSpacing.sm,
  },
  // Let native text measurement wrap the answers to rows at larger text sizes.
  answers: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    columnGap: mobileSpacing.sm,
    marginHorizontal: -mobileSpacing.md,
    marginTop: mobileSpacing.xs,
    // The buttons' targets are taller than what is drawn of them.
    marginBottom: -mobileSpacing.sm,
    paddingHorizontal: mobileSpacing.md,
    paddingTop: mobileSpacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  // Its words stand on the edge of the words above it.
  wayOut: { marginRight: "auto", marginLeft: -mobileSpacing.md },
  head: {
    flexShrink: 1,
    flexWrap: "wrap",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: mobileSpacing.sm,
  },
  headLead: {
    flexGrow: 1,
    flexBasis: 96,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
  },
  headLabel: {
    flexShrink: 1,
    fontWeight: "600",
  },
  well: {
    borderRadius: radii.sm,
    padding: mobileSpacing.sm,
    gap: mobileSpacing.xs,
  },
  wellRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: mobileSpacing.sm,
  },
  wellScroll: {
    flex: 1,
  },
  wellBody: {
    flex: 1,
  },
  wellText: {
    lineHeight: 19,
  },
  copyButton: {
    minWidth: 44,
    justifyContent: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 4,
    minHeight: 28,
  },
  toggle: {
    alignSelf: "flex-start",
    minHeight: 44,
    justifyContent: "center",
  },
  toggleLabel: {
    fontWeight: "500",
  },
});
