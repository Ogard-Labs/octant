import { useMemo } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { Icon } from "../ui/Icon";
import type { MobileInboxRow } from "@octant/client-runtime";
import { space, useTheme, withAlpha, type ThemeColors } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import type { MobileIconName } from "../ui/IconButton";
import { MOBILE_COPY } from "../copy";
import { useOutbox } from "../outbox/OutboxContext";
import { PointerHover } from "../ui/PointerHover";
import { ProviderMark } from "../ui/ProviderMark";
import { useMobileThreads } from "./MobileThreadsContext";
import { threadRowActions } from "./threadRowActions";
import { ThreadRowMenu } from "./ThreadRowMenu";
import { ThreadRowSwipe, type SwipeAction } from "./ThreadRowSwipe";
import { useThreadRowAction } from "./useThreadRowAction";
import {
  rowStepsBack,
  threadModeIcon,
  threadModeLabel,
  threadRowInk,
} from "./threadRowPresentation";
import {
  projectMonogram,
  pullRequestChip,
  threadRowState,
  type ThreadRowKind,
} from "./threadRowState";

const STATE_ICON: Readonly<Record<ThreadRowKind, MobileIconName | undefined>> = {
  input: "chatbubble-ellipses-outline",
  waiting: "alert-circle-outline",
  failed: "close-circle-outline",
  finished: "checkmark-circle-outline",
  review: "eye-outline",
  // A spinner, drawn beside the word.
  working: undefined,
  idle: undefined,
  settled: undefined,
};

/** One hue per Project name, the same on every launch. */
function projectHue(name: string, colors: ThemeColors): string {
  const hues = [
    colors.palettePurple,
    colors.paletteGreen,
    colors.paletteBlue,
    colors.paletteOrange,
    colors.paletteTeal,
  ];
  let sum = 0;
  for (const letter of name) sum = (sum * 31 + (letter.codePointAt(0) ?? 0)) % 9_973;
  return hues[sum % hues.length] ?? colors.paletteBlue;
}

const PULL_REQUEST_INK = (state: string, colors: ThemeColors): string =>
  state === "merged" ? colors.merged : state === "open" ? colors.paletteGreen : colors.textTertiary;

const SMALL_SPINNER = 20;

/** From here a title and its state no longer fit one line side by side. */
export const LARGE_TEXT = 1.4;

/**
 * One thread in any list: its Project's letters and title, the computer and
 * mode under it, and at the end its state in words with its pull requests and,
 * when the person's computers offer more than one provider, its provider's
 * mark. At the largest text sizes the title takes the width and its state goes
 * under it. A long press offers what the row menu offers. A running thread
 * says Working beside a spinner at full contrast; only a settled one steps back.
 * A thread with turns the person has not read carries a dot at its leading edge.
 *
 * In the iPad sidebar the row is two lines: the state's glyph at the leading
 * edge, the title with its state in words, then the Project, computer and mode
 * on one line. Three lines a row there (Project, title, place) read as a wall.
 */
export function ThreadRow(props: {
  readonly row: MobileInboxRow;
  readonly last: boolean;
  readonly onOpen: (row: MobileInboxRow) => void;
  /** Highlighted as the active thread in a split sidebar. */
  readonly selected?: boolean | undefined;
  /** Inset rounded row geometry inside the iPad/tablet sidebar. */
  readonly inset?: boolean | undefined;
}) {
  const { row } = props;
  const selected = props.selected === true;
  const inset = props.inset === true;
  const { colors } = useTheme();
  const { transports } = useMobileSession();
  const { hostLabel, projectName, provider: providerOf, refresh, settled } = useMobileThreads();
  const transport = transports.find((entry) => entry.hostId === row.hostId);
  const project = projectName(row);
  const provider = providerOf(row);
  const outgoing = useOutbox().waitingFor(row).length > 0;
  const state = outgoing
    ? ({ kind: "waiting", word: MOBILE_COPY.outboxRow, spoken: MOBILE_COPY.outboxWaiting } as const)
    : threadRowState(row, new Date());
  const quiet = rowStepsBack(state.kind);
  const ink = threadRowInk(state.kind, colors);
  const letters = project === undefined ? "" : projectMonogram(project);
  const hue = project === undefined ? colors.textSecondary : projectHue(project, colors);
  // The glyphs stand for words, so they follow the text size as words would.
  const { fontScale } = useWindowDimensions();
  const large = fontScale >= LARGE_TEXT;
  const glyph = (size: number) => Math.round(size * Math.min(Math.max(fontScale, 1), 2));
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: {
          minHeight: quiet && !large ? 42 : 66,
          flexDirection: "row",
          alignItems: quiet && !large ? "center" : "flex-start",
          paddingHorizontal: inset ? 10 : space.md,
          ...(inset
            ? {
                marginHorizontal: space.sm,
                marginVertical: 1,
                borderRadius: 11,
              }
            : null),
        },
        selected: { backgroundColor: colors.selection },
        unread: {
          position: "absolute",
          left: inset ? 1 : 5,
          top: quiet && !large ? 18 : inset ? 18 : 16,
          width: 7,
          height: 7,
          borderRadius: 4,
          backgroundColor: colors.accent,
        },
        lead: { width: 20, paddingTop: 2, alignItems: "center" },
        sidebarRow: { flexDirection: "row", alignItems: "flex-start", gap: 9 },
        sidebarText: { flex: 1, minWidth: 0, gap: 3 },
        titleLine: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
        pressed: { backgroundColor: colors.controlHover },
        badge: {
          width: 17,
          height: 17,
          borderRadius: 4,
          alignItems: "center",
          justifyContent: "center",
        },
        letters: { fontSize: 8.5, fontWeight: "700" },
        body: { flex: 1, paddingVertical: quiet && !large ? 9 : 10, gap: 3 },
        separator: {
          position: "absolute",
          left: inset ? 10 : space.md,
          right: inset ? 10 : 0,
          bottom: 0,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
        quiet: { opacity: 0.6 },
        line: { flexDirection: "row", alignItems: "center", gap: space.sm },
        lines: { alignItems: "flex-start", gap: 2 },
        metaLeft: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
        projectText: {
          flexShrink: 1,
          color: colors.textSecondary,
          fontSize: 12.5,
          fontWeight: "500",
        },
        placeAlone: { flexDirection: "row", alignItems: "center", gap: 5 },
        title: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: 15.5,
          fontWeight: "600",
          letterSpacing: -0.2,
        },
        settledTitle: {
          flex: 1,
          color: colors.textSecondary,
          fontSize: 14.5,
          fontWeight: "400",
        },
        state: { flexDirection: "row", alignItems: "center", gap: 4 },
        stateWord: { fontSize: 12.5, fontWeight: "600" },
        place: { flex: 1, flexDirection: "row", alignItems: "center", gap: 5, minWidth: 0 },
        placeText: { flexShrink: 1, color: colors.textTertiary, fontSize: 12.5 },
        pullRequest: { flexDirection: "row", alignItems: "center", gap: 3 },
        pullRequestText: { fontSize: 12.5, fontVariant: ["tabular-nums"] },
      }),
    [colors, inset, large, quiet],
  );
  const title = formatScreenshotSafeLabel(row.title);
  const projectLabel =
    project === undefined ? threadModeLabel(row.mode) : formatScreenshotSafeLabel(project);
  const place = `${hostLabel(row.hostId)} · ${threadModeLabel(row.mode)}`;
  const icon = STATE_ICON[state.kind];
  const pullRequests = row.pullRequests;
  const pullRequestInk =
    pullRequests === undefined ? "" : PULL_REQUEST_INK(pullRequests.state, colors);
  const { run } = useThreadRowAction({
    row,
    transport,
    onDone: (action) => {
      if (action.kind === "put-away") settled(row);
      void refresh();
    },
    onFailed: (message) => Alert.alert(title, message),
  });
  const offered = threadRowActions(row, new Date()).flatMap((offer) =>
    offer.kind === "action" ? [offer.action] : [],
  );
  const swiped = (id: string, fill: string): ReadonlyArray<SwipeAction> =>
    offered
      .filter((action) => action.id === id)
      .map((action) => ({ ...action, fill, onPress: () => run(action.run) }));
  // The everyday ones; the row's menu holds the rest, snooze times among them.
  const leading = swiped("pin", colors.paletteOrange);
  const trailing = [
    ...swiped("put-away", colors.success),
    ...swiped("reopen", colors.paletteBlue),
    ...swiped("wake", colors.palettePurple),
  ];
  const pullRequestChipView =
    pullRequests === undefined ? null : (
      <View style={styles.pullRequest}>
        <Icon color={pullRequestInk} name="git-pull-request-outline" size={glyph(13)} />
        <Text style={[styles.pullRequestText, { color: pullRequestInk }]}>
          {pullRequestChip(pullRequests)}
        </Text>
      </View>
    );
  const providerMark =
    provider === undefined ? null : (
      <ProviderMark driverKind={provider.driverKind} size={glyph(15)} />
    );
  const projectBadge = (opacity: number) => (
    <View style={[styles.badge, { backgroundColor: withAlpha(hue, opacity) }]}>
      {letters === "" ? (
        <Icon color={hue} name={threadModeIcon(row.mode)} size={11} />
      ) : (
        <Text allowFontScaling={false} style={[styles.letters, { color: hue }]}>
          {letters}
        </Text>
      )}
    </View>
  );
  // The sidebar's leading glyph: the state where it has one, else the Project.
  const leadGlyph =
    state.kind === "working" ? (
      <ActivityIndicator
        color={ink}
        size="small"
        style={{ transform: [{ scale: glyph(14) / SMALL_SPINNER }], margin: -3 }}
      />
    ) : icon === undefined ? (
      projectBadge(0.18)
    ) : (
      <Icon color={ink} name={icon} size={glyph(16)} />
    );
  const sidebarPlace = [
    project === undefined ? undefined : formatScreenshotSafeLabel(project),
    hostLabel(row.hostId),
    threadModeLabel(row.mode),
  ]
    .filter((part) => part !== undefined)
    .join(" · ");
  const stateWord = (
    <View style={styles.state}>
      {state.kind === "working" ? (
        // The system's small spinner is 20pt; it takes the glyphs' size and room.
        <ActivityIndicator
          color={ink}
          size="small"
          style={{
            margin: (glyph(15) - SMALL_SPINNER) / 2,
            transform: [{ scale: glyph(15) / SMALL_SPINNER }],
          }}
        />
      ) : icon === undefined ? null : (
        <Icon color={ink} name={icon} size={glyph(15)} />
      )}
      <Text numberOfLines={1} style={[styles.stateWord, { color: ink }]}>
        {state.word}
      </Text>
    </View>
  );
  return (
    <ThreadRowSwipe
      leading={leading}
      surfaceColor={inset ? colors.sidebar : undefined}
      trailing={trailing}
    >
      <ThreadRowMenu onChanged={() => void refresh()} row={row} transport={transport}>
        {({ onLongPress, onOffer }) => (
          <Pressable
            accessibilityActions={[{ name: "longpress", label: "Thread actions" }]}
            accessibilityLabel={[
              title,
              row.unread === true ? MOBILE_COPY.unread : "",
              state.spoken,
              project === undefined ? "" : formatScreenshotSafeLabel(project),
              place,
              pullRequests === undefined
                ? ""
                : pullRequests.count === 1
                  ? `Pull request ${pullRequests.number}`
                  : `${pullRequests.count} pull requests`,
              provider === undefined ? "" : formatScreenshotSafeLabel(provider.displayName),
            ]
              .filter((part) => part.length > 0)
              .join(", ")}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onAccessibilityAction={onOffer}
            {...(onLongPress === undefined ? {} : { onLongPress })}
            onPress={() => props.onOpen(row)}
            style={({ pressed }) => [
              styles.row,
              selected ? styles.selected : null,
              pressed ? styles.pressed : null,
            ]}
            testID={`mobile-home-thread-row-${row.mode}-${row.threadId}`}
          >
            {/* The row is the outermost view: under the system menu's host a
              wrapper around it kept its content width, and the title column
              shrank to nothing on the iPad Simulator. */}
            {row.unread === true ? (
              <View
                style={styles.unread}
                testID={`mobile-thread-row-unread-${row.mode}-${row.threadId}`}
              />
            ) : null}
            <PointerHover effect="hover" radius={8} style={styles.body}>
              {inset && !quiet && !large ? (
                <View style={styles.sidebarRow}>
                  <View style={styles.lead}>{leadGlyph}</View>
                  <View style={styles.sidebarText}>
                    <View style={styles.titleLine}>
                      {row.pinned === true ? (
                        <Icon color={colors.textTertiary} name="pin" size={glyph(13)} />
                      ) : null}
                      <Text numberOfLines={2} style={styles.title}>
                        {title}
                      </Text>
                      <Text numberOfLines={1} style={[styles.stateWord, { color: ink }]}>
                        {state.word}
                      </Text>
                    </View>
                    <View style={styles.line}>
                      <View style={styles.place}>
                        <Text numberOfLines={1} style={styles.placeText}>
                          {sidebarPlace}
                        </Text>
                      </View>
                      {pullRequestChipView}
                      {providerMark}
                    </View>
                  </View>
                </View>
              ) : quiet && !large ? (
                <View style={[styles.line, styles.quiet]}>
                  {projectBadge(0.16)}
                  <Text numberOfLines={1} style={styles.settledTitle}>
                    {title}
                  </Text>
                  {stateWord}
                </View>
              ) : (
                <>
                  <View style={[styles.line, quiet ? styles.quiet : null]}>
                    <View style={styles.metaLeft}>
                      {projectBadge(0.18)}
                      <Text numberOfLines={1} style={styles.projectText}>
                        {projectLabel}
                      </Text>
                    </View>
                    {large ? null : stateWord}
                  </View>
                  <View style={[styles.line, quiet ? styles.quiet : null]}>
                    {row.pinned === true ? (
                      <Icon color={colors.textTertiary} name="pin" size={glyph(13)} />
                    ) : null}
                    <Text numberOfLines={large ? 3 : 1} style={styles.title}>
                      {title}
                    </Text>
                  </View>
                  {large ? <View style={quiet ? styles.quiet : null}>{stateWord}</View> : null}
                  <View style={[large ? styles.lines : styles.line, quiet ? styles.quiet : null]}>
                    <View style={large ? styles.placeAlone : styles.place}>
                      <Text numberOfLines={large ? 2 : 1} style={styles.placeText}>
                        {place}
                      </Text>
                    </View>
                    {pullRequestChipView}
                    {providerMark}
                  </View>
                </>
              )}
            </PointerHover>
            {inset || props.last || selected ? null : (
              <View pointerEvents="none" style={styles.separator} />
            )}
          </Pressable>
        )}
      </ThreadRowMenu>
    </ThreadRowSwipe>
  );
}
