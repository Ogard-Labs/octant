import { memo, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../ui/Text";
import { Icon } from "../ui/Icon";
import type { MobileThreadDetail } from "@octant/contracts";
import type { MobileInboxRow } from "@octant/client-runtime";
import { presentStaleHostSecurity } from "@octant/domain";
import { useAppearance } from "../appearance/AppearanceContext";
import { useMobileSession } from "../session/MobileSessionContext";
import {
  LARGE_TEXT,
  fonts,
  hasActiveGroundPicture,
  radii,
  space,
  typography,
  useTheme,
  withAlpha,
  type ThemeColors,
} from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { MOBILE_COPY } from "../copy";
import { useOutbox } from "../outbox/OutboxContext";
import { PointerHover } from "../ui/PointerHover";
import { ProviderMark } from "../ui/ProviderMark";
import { SIDEBAR_ROW } from "../ui/sidebarRow";
import { useMobileThreadActions } from "./MobileThreadsContext";
import { PromoteScratchProjectSheet } from "./PromoteScratchProjectSheet";
import { useProjectIcon } from "./projectIcons";
import { threadRowActions } from "./threadRowActions";
import { ThreadRowActionsSheet } from "./ThreadRowActionsSheet";
import { MoveToFolderSheet } from "./MoveToFolderSheet";
import { useThreadFolders } from "./useThreadFolders";
import { ThreadRowMenu, type ThreadRowMenuProps } from "./ThreadRowMenu";
import { ThreadRowSwipe, type SwipeAction } from "./ThreadRowSwipe";
import { useMinute } from "./useMinute";
import { useThreadRowAction } from "./useThreadRowAction";
import { PULL_REQUEST_PRESENTATION } from "@octant/theme/status-presentation";
import { pullRequestStateInk, STATUS_GLYPH_ICONS } from "../ui/statusPresentation";
import { rowStepsBack, THREAD_ROW_PRESENTATION, threadRowInk } from "./threadRowPresentation";
import {
  projectMonogram,
  pullRequestChip,
  pullRequestSpoken,
  threadRowState,
  type ThreadRowState,
} from "./threadRowState";
import { useTextScale } from "../ui/textSizes";
import { t, tShared } from "../language/translate";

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

const SMALL_SPINNER = 20;
const TOUCH_SIZE = Platform.OS === "android" ? 48 : 44;
const CHEVRON = 15;
/** Room for the longest age, "59m", so chevrons beside ages stand in a column. */
const AGE_WIDTH = 30;

/** The system's menu acts on a held row; the row itself does nothing with it. */
function holdForSystemMenu(): void {}

function WithoutMenu(props: ThreadRowMenuProps) {
  return props.children({});
}

/**
 * One thread in any list. By default a thread still in play is a
 * full row: its Project's letters, its title with its age in a column of its
 * own at the end, under it the state in words before the computer,
 * its provider's mark when there is more than one provider, and a Code
 * thread's branch and pull requests together on the last line.
 * A settled thread is one slim line, title and age: at one height for every
 * thread, a shelf of settled ones took the room of the few that need the
 * person, and the age stood where a waiting thread's state stands, so the eye
 * found no column to run down (maintainer request, 2026-11-30).
 *
 * At the largest text sizes the title takes the width and the rest goes under
 * it. A long press offers what the row menu offers. A running thread says
 * Working beside a spinner at full contrast; only a settled one steps back.
 * A thread with turns the person has not read carries a dot at its leading edge.
 *
 * The sidebar keeps the same Project mark when a turn starts or finishes.
 * Compact folds optional details behind the disclosure. Expanding a row
 * never reveals a field the person hid in Thread views. The chevron ends the
 * second line, or stands before the age where a row has one line, so titles
 * and ages reach the row's edge; its button is laid over it at full size.
 */
export const ThreadRow = memo(function ThreadRow(props: {
  readonly row: MobileInboxRow;
  readonly hidden?: ReadonlyArray<MobileThreadDetail> | undefined;
  readonly last: boolean;
  readonly onOpen: (row: MobileInboxRow) => void;
  /** Absent outside Select mode. Independent of the thread open on the stage. */
  readonly checked?: boolean | undefined;
  readonly onSelect?: ((row: MobileInboxRow) => void) | undefined;
  /** Highlighted as the thread open in the iPad workbench's stage. */
  readonly selected?: boolean | undefined;
  /** Rounded, inset row geometry inside the iPad workbench's sidebar. */
  readonly inset?: boolean | undefined;
  /** Its heading says Finished, so a finished row leaves the word to a screen reader. */
  readonly stateSaid?: boolean | undefined;
  /**
   * A menu action took. The shared list is read again either way; a list
   * that holds rows of its own (Archived) reads them again here.
   */
  readonly onChanged?: (() => void) | undefined;
}) {
  const { row, hidden } = props;
  const { customImageUri, picture: groundPicture, threadDensity } = useAppearance().preferences;
  const compact = threadDensity === "compact";
  const spacious = threadDensity === "spacious";
  const [expanded, setExpanded] = useState(false);
  const [secondLineTop, setSecondLineTop] = useState<number>();
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const { health } = useMobileSession();
  const showProject = !hidden?.includes("project");
  const selecting = props.checked !== undefined;
  const selected = selecting ? props.checked === true : props.selected === true;
  const Menu = selecting ? WithoutMenu : ThreadRowMenu;
  const inset = props.inset === true;
  const { colors: themeColors, increasedContrast } = useTheme();
  const overPicture = hasActiveGroundPicture({
    picture: groundPicture,
    customImageUri,
    increasedContrast,
  });
  // A selected row's fill stands off the page, and the meta ink read 4.32:1 on
  // the light one; there the row draws its meta in the secondary ink, as a
  // selected row does on the desktop.
  const colors = useMemo(
    () => (selected ? { ...themeColors, textTertiary: themeColors.textSecondary } : themeColors),
    [selected, themeColors],
  );
  // Only the list's actions, which a refresh does not change: reading the whole
  // list here drew every mounted row again on each refresh.
  const {
    transportFor,
    hostLabel,
    isScratchProject,
    lastStanding,
    projectFor,
    projectName,
    provider: providerOf,
    refresh,
  } = useMobileThreadActions();
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [filing, setFiling] = useState(false);
  const canFile = useThreadFolders().canFile(row);
  const transport = transportFor(row.hostId);
  const project = showProject ? projectName(row) : undefined;
  const scratchProject =
    row.projectId !== undefined &&
    typeof isScratchProject === "function" &&
    isScratchProject(row) &&
    typeof projectFor === "function"
      ? projectFor(row.hostId, row.projectId)
      : undefined;
  const hostStanding = typeof lastStanding === "function" ? lastStanding(row.hostId) : undefined;
  const hostHealth = health.find((entry) => entry.hostId === row.hostId)?.kind ?? "idle";
  const canChange =
    transport !== undefined &&
    row.version !== undefined &&
    hostStanding !== undefined &&
    hostStanding.accessLevel !== "read-only" &&
    presentStaleHostSecurity(hostHealth).allowProductMutations;
  const canPromoteScratch =
    scratchProject !== undefined &&
    transport !== undefined &&
    hostStanding?.actsAsHostPerson === true &&
    hostStanding.accessLevel !== "read-only" &&
    presentStaleHostSecurity(hostHealth).allowProductMutations;
  const provider = hidden?.includes("provider") ? undefined : providerOf(row);
  const outgoing = useOutbox().waitingFor(row).length > 0;
  const now = useMinute();
  const held = threadRowState(row, now, !hidden?.includes("age"));
  const state: ThreadRowState = outgoing
    ? {
        ...held,
        kind: "sending",
        word: MOBILE_COPY.outboxRow,
        spoken: MOBILE_COPY.outboxWaiting,
      }
    : held;
  const slim = rowStepsBack(state.kind);
  const named =
    state.kind !== "idle" && !slim && !(props.stateSaid === true && state.kind === "finished");
  const padding = compact ? 6 : spacious ? 15 : 10;
  const minimum = slim || compact ? TOUCH_SIZE : 60;
  const ink = threadRowInk(state.kind, colors);
  const letters = project === undefined ? "" : projectMonogram(project);
  // The Project's own picture where its folder has one; its letters otherwise.
  const picture = useProjectIcon(transport, showProject ? row.projectId : undefined);
  const hue = project === undefined ? colors.textSecondary : projectHue(project, colors);
  // The glyphs stand for words, so they follow the text size as words would.
  const fontScale = useTextScale();
  const large = fontScale >= LARGE_TEXT;
  const centered = !expanded && !large && (slim || (compact && !named));
  const glyph = (size: number) => Math.round(size * Math.min(Math.max(fontScale, 1), 2));
  const stateSize = glyph(16);
  const mark = slim || inset ? SIDEBAR_ROW.mark : 30;
  // Extend the selection behind the unread dot, keeping the same gutters
  // for the Project mark and age whether or not the row is selected.
  const gutter = inset ? SIDEBAR_ROW.gutter : space.md;
  const bodyPadding = slim ? padding - 4 : padding;
  const lineGap = spacious ? 5 : 1;
  // The lines as drawn, which the disclosure's button is laid over.
  const titleHeight = typography.rowLabel.lineHeight * fontScale;
  const detailHeight = typography.detail.lineHeight * fontScale;
  const chevron = glyph(CHEVRON);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        inset: { paddingHorizontal: space.xs, paddingVertical: 1 },
        row: {
          minHeight: minimum + (spacious ? 10 : 0),
          flexDirection: "row",
          alignItems: centered ? "center" : "flex-start",
          paddingLeft: gutter,
          borderRadius: inset ? radii.sm : 0,
        },
        selected: { backgroundColor: colors.selection },
        pressed: { backgroundColor: colors.controlHover },
        unread: {
          position: "absolute",
          left: 5,
          top: slim ? 18 : padding + 12,
          width: 7,
          height: 7,
          borderRadius: radii.pill,
          backgroundColor: colors.accent,
        },
        choice: { alignSelf: "center", marginRight: 12 },
        badge: {
          width: mark,
          height: mark,
          marginTop: centered ? 0 : padding,
          marginRight: mark === 30 ? 12 : 10,
          borderRadius: mark === 30 ? radii.sm : radii.xs,
          alignItems: "center",
          justifyContent: "center",
        },
        letters: { fontSize: mark === 30 ? 12 : 9.5, fontWeight: "700" },
        picture: { width: mark, height: mark, borderRadius: mark === 30 ? radii.sm : radii.xs },
        body: {
          flex: 1,
          paddingVertical: bodyPadding,
          paddingRight: gutter,
          gap: lineGap,
        },
        disclosure: {
          position: "absolute",
          height: TOUCH_SIZE,
          width: TOUCH_SIZE,
          borderRadius: radii.pill,
        },
        // Centres a small mark on the title's first line.
        titleMark: { height: titleHeight, justifyContent: "center" },
        chevronRoom: { paddingRight: chevron + space.sm },
        chevron: { position: "absolute", right: 0, top: (detailHeight - chevron) / 2 },
        separator: {
          position: "absolute",
          left: inset || !showProject ? space.md : space.md + mark + (mark === 30 ? 12 : 10),
          right: 0,
          bottom: 0,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
        quiet: { opacity: 0.6 },
        line: { flexDirection: "row", alignItems: "center", gap: space.sm },
        titleLine: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
        lines: { alignItems: "flex-start", gap: 3 },
        title: {
          flex: 1,
          color: slim ? colors.textSecondary : colors.textPrimary,
          fontSize: typography.rowLabel.fontSize,
          lineHeight: typography.rowLabel.lineHeight,
          ...(slim ? {} : { fontWeight: typography.rowLabel.fontWeight }),
        },
        selectedTitle: { color: colors.textStrong, fontWeight: typography.rowLabel.fontWeight },
        // A column of its own: every row's age ends on one edge, in figures
        // of one width.
        time: { flexDirection: "row", alignItems: "center", gap: 3, marginTop: large ? 0 : 1 },
        age: {
          color: colors.textTertiary,
          fontSize: typography.detail.fontSize,
          lineHeight: typography.detail.lineHeight,
          fontVariant: ["tabular-nums"],
        },
        ageColumn: { minWidth: AGE_WIDTH * fontScale, textAlign: "right" },
        about: { flex: 1, flexDirection: "row", alignItems: "center", gap: 5 },
        aboutAlone: { flexDirection: "row", alignItems: "center", gap: 5, flexWrap: "wrap" },
        // Keep the glyph and its label together as a large age or host wraps.
        state: { flexDirection: "row", alignItems: "center", gap: space.xs, maxWidth: "100%" },
        stateWord: {
          flexShrink: 1,
          fontSize: typography.detail.fontSize,
          lineHeight: typography.detail.lineHeight,
          fontWeight: "600",
        },
        placeText: {
          flexShrink: 1,
          color: colors.textTertiary,
          fontSize: typography.detail.fontSize,
          lineHeight: typography.detail.lineHeight,
        },
        // A line of the row's column, so no flex: with it the line took what
        // height the row was offered, and after a thread above was settled the
        // row filled the screen with its branch in the middle and pushed every
        // row below out of sight (iPhone 18 Pro Simulator, iOS 27.2).
        branchLine: { flexDirection: "row", alignItems: "center", gap: 5 },
        branch: {
          flex: 1,
          color: colors.textTertiary,
          fontFamily: fonts.mono,
          fontSize: typography.meta.fontSize,
          lineHeight: typography.meta.lineHeight,
        },
        pullRequest: { flexDirection: "row", alignItems: "center", gap: 3, maxWidth: "100%" },
        pullRequestText: {
          flexShrink: 1,
          fontSize: typography.detail.fontSize,
          lineHeight: typography.detail.lineHeight,
          fontVariant: ["tabular-nums"],
        },
        roleBadge: {
          flexDirection: "row",
          alignItems: "center",
          gap: 3,
          paddingHorizontal: space.xs,
          paddingVertical: 1,
          borderRadius: radii.xs,
          backgroundColor: colors.control,
        },
        roleBadgeText: {
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
          lineHeight: typography.meta.lineHeight,
          fontWeight: "500",
        },
      }),
    [
      bodyPadding,
      centered,
      chevron,
      colors,
      detailHeight,
      fontScale,
      gutter,
      inset,
      large,
      lineGap,
      mark,
      minimum,
      padding,
      showProject,
      slim,
      spacious,
      titleHeight,
    ],
  );
  const title = formatScreenshotSafeLabel(row.title);
  const roleLabel =
    row.coordinator === true
      ? t("Coordinator")
      : row.coordinatorThreadId !== undefined
        ? t("Worker")
        : undefined;
  const computer = hidden?.includes("computer")
    ? undefined
    : formatScreenshotSafeLabel(hostLabel(row.hostId));
  const place = computer ?? "";
  const branch =
    hidden?.includes("branch") || row.branch === undefined
      ? undefined
      : formatScreenshotSafeLabel(row.branch);
  const stateGlyphName = THREAD_ROW_PRESENTATION[state.kind].glyph;
  const pullRequests = hidden?.includes("pullRequest") ? undefined : row.pullRequests;
  const expandable =
    !selecting &&
    (project !== undefined ||
      place.length > 0 ||
      provider !== undefined ||
      roleLabel !== undefined ||
      branch !== undefined ||
      pullRequests !== undefined);
  const detailed = expanded && expandable;
  const hasTime = state.age !== "" || state.wakes === true;
  const linesOf = (open: boolean) => {
    const details = open || (!slim && !compact);
    const stacks = large || open;
    // A pull request beside the state squeezed the computer down to "Studio M…"
    // even with a short name in a 300-point sidebar.
    const onBranch = branch !== undefined && details && !stacks;
    const onTitle = slim && !stacks && !compact;
    const below = pullRequests !== undefined && !onBranch && !onTitle && (open || !compact);
    const second =
      named ||
      (large && hasTime) ||
      below ||
      (details && (place.length > 0 || roleLabel !== undefined || provider !== undefined)) ||
      (open && project !== undefined);
    return { details, stacks, onBranch, onTitle, below, second };
  };
  const {
    details: showDetails,
    stacks: stacked,
    onBranch: pullRequestOnBranch,
    onTitle: pullRequestOnTitle,
    below: pullRequestBelow,
    second: showMetadata,
  } = linesOf(detailed);
  // Opening a row leaves the chevron on the line it already stands on, so the
  // next tap in the same place closes it again.
  const chevronOnTitle = expandable && !linesOf(false).second;
  const chevronBelow = expandable && !chevronOnTitle;
  // The pull request's own state colours its glyph and number; its checks and
  // review say theirs on the thread's bar.
  const pullRequestInk =
    pullRequests === undefined ? "" : pullRequestStateInk(pullRequests.state, colors);
  const changed = () => {
    void refresh();
    props.onChanged?.();
  };
  const { busy, run } = useThreadRowAction({
    row,
    transport,
    onDone: changed,
    onFailed: (message) => Alert.alert(title, tShared(message)),
  });
  const leading: SwipeAction[] = [];
  const trailing: SwipeAction[] = [];
  if (
    !selecting &&
    canChange &&
    !busy &&
    row.status !== "archived" &&
    row.status !== "deleting" &&
    row.status !== "deleted"
  ) {
    for (const offer of threadRowActions(row, now)) {
      if (offer.kind === "choice" && offer.id === "snooze") {
        leading.push({ ...offer, fill: colors.palettePurple, onPress: () => setSnoozeOpen(true) });
      }
      if (offer.kind !== "action") continue;
      const action = offer.action;
      const onPress = () => run(action.run);
      // Never put Settle on the side a person pulls to choose a snooze time.
      if (action.id === "pin") leading.unshift({ ...action, fill: colors.paletteOrange, onPress });
      if (action.id === "wake") leading.push({ ...action, fill: colors.palettePurple, onPress });
      if (action.id === "put-away") trailing.push({ ...action, fill: colors.success, onPress });
      if (action.id === "reopen") trailing.push({ ...action, fill: colors.paletteBlue, onPress });
    }
  }
  // A lost connection or a new ask dismisses the picker for good. Reconnecting
  // must not bring it back over whatever the person is doing then.
  const showSnooze = snoozeOpen && leading.some((action) => action.id === "snooze");
  if (snoozeOpen && !showSnooze) setSnoozeOpen(false);
  const stateGlyph =
    stateGlyphName === "spinner" ? (
      // The system's small spinner is 20pt; it takes the glyphs' size and room.
      <ActivityIndicator
        color={ink}
        size="small"
        style={{
          margin: (stateSize - SMALL_SPINNER) / 2,
          transform: [{ scale: stateSize / SMALL_SPINNER }],
        }}
      />
    ) : stateGlyphName === undefined ? null : (
      <Icon color={ink} name={STATUS_GLYPH_ICONS[stateGlyphName]} size={stateSize} />
    );
  // A quiet thread's only state is its age, which has its own column. A
  // snoozed one's column says when it comes back, and a clock sets that apart.
  const time = !hasTime ? null : (
    <View style={styles.time}>
      {state.wakes === true ? (
        <Icon color={colors.textTertiary} name="time-outline" size={glyph(13)} />
      ) : null}
      {state.age === "" ? null : (
        <Text numberOfLines={1} style={[styles.age, chevronOnTitle ? styles.ageColumn : null]}>
          {state.age}
        </Text>
      )}
    </View>
  );
  const chevronGlyph = (
    <Icon
      color={colors.textTertiary}
      name={detailed ? "chevron-up" : "chevron-down"}
      size={chevron}
    />
  );
  const pullRequestChipView =
    pullRequests === undefined ? null : (
      <View style={styles.pullRequest}>
        <Icon
          color={pullRequestInk}
          name={STATUS_GLYPH_ICONS[PULL_REQUEST_PRESENTATION[pullRequests.state].glyph]}
          size={glyph(14)}
        />
        <Text style={[styles.pullRequestText, { color: pullRequestInk }]}>
          {detailed ? pullRequestSpoken(pullRequests) : pullRequestChip(pullRequests)}
        </Text>
      </View>
    );
  /** Where the disclosure's button lies, its middle on the chevron. */
  const disclosurePlace = () => {
    const middle = (line: number) => (line - TOUCH_SIZE) / 2;
    if (chevronOnTitle) {
      const clock = state.wakes === true ? glyph(13) + (state.age === "" ? 0 : 3) : 0;
      const column = clock + (state.age === "" ? 0 : AGE_WIDTH * fontScale);
      const after = !hasTime || large ? 0 : column + space.sm;
      return {
        right: Math.max(0, gutter + after + middle(chevron)),
        top: centered
          ? middle(minimum + (spacious ? 10 : 0))
          : Math.max(0, bodyPadding + middle(titleHeight)),
      };
    }
    // Stacked lines wrap, so only drawing them says where the second one is.
    if (stacked) {
      const second = secondLineTop ?? bodyPadding + titleHeight + lineGap;
      return { right: 0, top: Math.max(0, second + middle(detailHeight)) };
    }
    // The title above takes one line or two; what is under it has one height.
    const branchHeight =
      pullRequestOnBranch && pullRequests !== undefined
        ? detailHeight
        : typography.meta.lineHeight * fontScale;
    const under = branch === undefined || !showDetails ? 0 : lineGap + branchHeight;
    return { right: 0, bottom: Math.max(0, bodyPadding + under + middle(detailHeight)) };
  };
  const content = (
    <ThreadRowSwipe
      leading={leading}
      surfaceColor={inset && !overPicture ? colors.sidebar : undefined}
      trailing={trailing}
    >
      <Menu
        onSelect={props.onSelect === undefined ? undefined : () => props.onSelect?.(row)}
        onChanged={changed}
        onMoveToFolder={canFile ? () => setFiling(true) : undefined}
        onPromoteScratch={canPromoteScratch ? () => setPromoteOpen(true) : undefined}
        row={row}
        transport={transport}
      >
        {({ onLongPress, onOffer }) => (
          <Pressable
            accessibilityActions={
              selecting ? [] : [{ name: "longpress", label: t("Thread actions") }]
            }
            accessibilityLabel={[
              title,
              props.checked === false ? t("not selected") : "",
              row.unread === true ? MOBILE_COPY.unread : "",
              state.spoken,
              project === undefined ? "" : formatScreenshotSafeLabel(project),
              roleLabel ?? "",
              place,
              branch === undefined ? "" : t`Branch ${branch}`,
              pullRequests === undefined ? "" : pullRequestSpoken(pullRequests),
              provider === undefined ? "" : formatScreenshotSafeLabel(provider.displayName),
            ]
              .filter((part) => part.length > 0)
              .join(", ")}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            aria-selected={selected}
            onAccessibilityAction={onOffer}
            // Where the system's menu answers a long press, the row still claims
            // the hold, so letting go never also opens the thread: on a slow iOS
            // Simulator the release reached the row while the menu was open, and
            // the thread opened under it.
            onLongPress={selecting ? undefined : (onLongPress ?? holdForSystemMenu)}
            onPress={() => (selecting ? props.onSelect?.(row) : props.onOpen(row))}
            style={({ pressed }) => [
              styles.row,
              selected ? styles.selected : null,
              pressed ? styles.pressed : null,
            ]}
            testID={`mobile-home-thread-row-${row.mode}-${row.threadId}`}
          >
            {row.unread === true ? (
              <View
                style={styles.unread}
                testID={`mobile-thread-row-unread-${row.mode}-${row.threadId}`}
              />
            ) : null}
            {selecting ? (
              <View style={styles.choice}>
                <Icon
                  color={selected ? colors.accent : colors.textTertiary}
                  name={
                    Platform.OS === "android"
                      ? selected
                        ? "checkbox"
                        : "square-outline"
                      : selected
                        ? "checkmark-circle"
                        : "radio-button-off"
                  }
                  size={24}
                />
              </View>
            ) : !showProject ? null : picture !== undefined ? (
              <View style={[styles.badge, slim ? styles.quiet : null]}>
                <Image
                  accessibilityIgnoresInvertColors
                  resizeMode="contain"
                  source={{ uri: picture }}
                  style={styles.picture}
                  testID={`mobile-thread-row-project-icon-${row.mode}-${row.threadId}`}
                />
              </View>
            ) : (
              <View
                style={[
                  styles.badge,
                  { backgroundColor: withAlpha(hue, 0.18) },
                  slim ? styles.quiet : null,
                ]}
              >
                {letters === "" ? (
                  <Icon
                    color={hue}
                    name={
                      row.projectId === undefined || scratchProject !== undefined
                        ? "chatbubble-outline"
                        : "folder-outline"
                    }
                    size={mark === 30 ? 15 : 12}
                  />
                ) : (
                  <Text allowFontScaling={false} style={[styles.letters, { color: hue }]}>
                    {letters}
                  </Text>
                )}
              </View>
            )}
            <PointerHover effect="hover" radius={radii.sm} style={styles.body}>
              <View style={styles.titleLine}>
                {row.pinned === true ? (
                  <View style={styles.titleMark}>
                    <Icon color={colors.textTertiary} name="pin" size={glyph(13)} />
                  </View>
                ) : null}
                <Text
                  numberOfLines={detailed ? 0 : large ? 3 : slim ? 1 : 2}
                  style={[styles.title, selected ? styles.selectedTitle : null]}
                  testID={`mobile-thread-row-title-${row.mode}-${row.threadId}`}
                >
                  {title}
                </Text>
                {pullRequestOnTitle && pullRequestChipView !== null ? (
                  <View style={styles.titleMark}>{pullRequestChipView}</View>
                ) : null}
                {chevronOnTitle ? <View style={styles.titleMark}>{chevronGlyph}</View> : null}
                {large ? null : time}
              </View>
              {!showMetadata ? null : (
                <View
                  onLayout={
                    stacked && chevronBelow
                      ? ({ nativeEvent }) => setSecondLineTop(nativeEvent.layout.y)
                      : undefined
                  }
                  style={[
                    stacked ? styles.lines : styles.line,
                    chevronBelow ? styles.chevronRoom : null,
                  ]}
                >
                  <View style={stacked ? styles.aboutAlone : styles.about}>
                    {named ? (
                      <View style={styles.state}>
                        {stateGlyph}
                        <Text
                          numberOfLines={detailed ? 0 : large ? 2 : 1}
                          style={[styles.stateWord, { color: ink }]}
                          testID={`mobile-thread-row-state-${row.mode}-${row.threadId}`}
                        >
                          {state.word}
                        </Text>
                      </View>
                    ) : computer === undefined || !showDetails ? null : (
                      <Icon color={colors.textTertiary} name="desktop-outline" size={glyph(13)} />
                    )}
                    {large && named ? time : null}
                    {!showDetails || !place ? null : (
                      <Text numberOfLines={detailed ? 0 : large ? 2 : 1} style={styles.placeText}>
                        {named && !stacked ? "· " : ""}
                        {place}
                      </Text>
                    )}
                    {/* After the computer it names, so its glyph and its name stay together. */}
                    {large && !named ? time : null}
                    {roleLabel === undefined || !showDetails ? null : (
                      <View
                        style={styles.roleBadge}
                        testID={`mobile-thread-row-role-${row.mode}-${row.threadId}`}
                      >
                        <Text style={styles.roleBadgeText}>{roleLabel}</Text>
                      </View>
                    )}
                  </View>
                  {detailed && project !== undefined ? (
                    <Text style={styles.placeText}>{formatScreenshotSafeLabel(project)}</Text>
                  ) : null}
                  {pullRequestBelow ? pullRequestChipView : null}
                  {provider === undefined || !showDetails ? null : detailed ? (
                    <View style={styles.line}>
                      <ProviderMark driverKind={provider.driverKind} size={glyph(15)} />
                      <Text style={styles.placeText}>
                        {formatScreenshotSafeLabel(provider.displayName)}
                      </Text>
                    </View>
                  ) : (
                    <ProviderMark driverKind={provider.driverKind} size={glyph(15)} />
                  )}
                  {chevronBelow ? <View style={styles.chevron}>{chevronGlyph}</View> : null}
                </View>
              )}
              {branch === undefined || !showDetails ? null : (
                <View style={styles.branchLine}>
                  <Icon color={colors.textTertiary} name="git-branch-outline" size={glyph(13)} />
                  <Text
                    numberOfLines={detailed ? 0 : 1}
                    style={styles.branch}
                    testID={`mobile-thread-row-branch-${row.mode}-${row.threadId}`}
                  >
                    {branch}
                  </Text>
                  {pullRequestOnBranch ? pullRequestChipView : null}
                </View>
              )}
            </PointerHover>
            {props.last || inset || selected ? null : (
              <View pointerEvents="none" style={styles.separator} />
            )}
          </Pressable>
        )}
      </Menu>
      {expandable ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            detailed ? t`Hide details for ${title}` : t`Show details for ${title}`
          }
          aria-expanded={detailed}
          onPress={() => setExpanded((value) => !value)}
          style={({ pressed }) => [
            styles.disclosure,
            disclosurePlace(),
            pressed ? styles.pressed : null,
          ]}
          testID={`mobile-thread-row-details-${row.mode}-${row.threadId}`}
        />
      ) : null}
      {showSnooze ? (
        <ThreadRowActionsSheet
          onChanged={changed}
          onClose={() => setSnoozeOpen(false)}
          row={row}
          snoozeOnly
          transport={transport}
        />
      ) : null}
      {filing ? <MoveToFolderSheet onClose={() => setFiling(false)} rows={[row]} /> : null}
      {canPromoteScratch && scratchProject !== undefined && transport !== undefined ? (
        <PromoteScratchProjectSheet
          expectedVersion={scratchProject.version}
          initialName={row.title}
          onClose={() => setPromoteOpen(false)}
          onPromoted={() => void refresh()}
          projectId={scratchProject.projectId}
          transport={transport}
          visible={promoteOpen}
        />
      ) : null}
    </ThreadRowSwipe>
  );
  // The native menu measures its child before applying the child's margins.
  // Inset the menu itself so measuring and drawing wrap the same titles.
  return <View style={inset ? styles.inset : undefined}>{content}</View>;
});
