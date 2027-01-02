import type { ContinuationLine } from "@octant/contracts/continue-on-desktop";
import { memo, useMemo } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { FileMark } from "./FileMark";
import { markedText } from "./markedText";
import { Text } from "./Text";
import { LegendList } from "@legendapp/list/react-native";
import type { MobileDiffFile } from "@octant/client-runtime";
import { radii, space, typography, useTheme, withAlpha } from "../../design-system";
import { diffColors } from "../../design-system/diffColors";
import {
  diffstatMarks,
  diffstatText,
  numberedDiffLines,
  type NumberedDiffLine,
} from "../panes/threadPanesPresentation";
import {
  useKeptListScroll,
  type KeptListScroll,
  type PlaceList,
} from "../navigation/placeListState";
import { diffSides, grammarForPath, type CodeToken } from "./codeHighlight";
import { HighlightedCode } from "./HighlightedCode";
import { useCodeHighlight } from "./useCodeHighlight";
import { useTextScale } from "./textSizes";
import { t } from "../language/translate";

export interface DiffLineCommentTarget {
  readonly path: string;
  readonly side: "LEFT" | "RIGHT";
  readonly line: number;
  readonly text: string;
}

export interface DraftDiffLineComment {
  readonly id: string;
  readonly path: string;
  readonly side: "LEFT" | "RIGHT";
  readonly line: number;
  readonly body: string;
}

function commentTargetForLine(
  path: string,
  line: NumberedDiffLine,
): DiffLineCommentTarget | undefined {
  if (line.kind === "removed" && line.oldNumber !== undefined) {
    return { path, side: "LEFT", line: line.oldNumber, text: line.text };
  }
  if ((line.kind === "added" || line.kind === "context") && line.newNumber !== undefined) {
    return { path, side: "RIGHT", line: line.newNumber, text: line.text };
  }
  return undefined;
}

/**
 * One file's unified diff in mono. A changed line is told by its ground and its
 * sign, and its code keeps the colours it has everywhere else. A virtualized
 * list so a large change stays smooth; long lines wrap rather than scroll
 * sideways, and each row carries its old and new line numbers.
 */
export function UnifiedDiff(props: {
  readonly file: MobileDiffFile;
  readonly position?: PlaceList<{ readonly scroll: KeptListScroll }> | undefined;
  readonly selectedLine?: ContinuationLine | undefined;
  readonly onSelectChange?: ((side: ContinuationLine["side"], number: number) => void) | undefined;
  readonly truncated?: boolean;
  /** The file is a pull request's, whose page draws green and red as its host does. */
  readonly request?: boolean;
  readonly testID?: string;
  readonly onPressLine?: ((target: DiffLineCommentTarget) => void) | undefined;
  readonly draftLineComments?: ReadonlyArray<DraftDiffLineComment> | undefined;
  readonly onPressDraftComment?: ((draft: DraftDiffLineComment) => void) | undefined;
}) {
  const { colors, scheme } = useTheme();
  // Line heights and the gutter follow the text size, as the digits do,
  // so a number never wraps and a line never clips at the largest size.
  const { fontScale } = useWindowDimensions();
  const codeScale = useTextScale("code");
  const lines = useMemo(() => numberedDiffLines(props.file.lines), [props.file.lines]);
  // An index identifies one diff row for this file and commit, even when wrapping changes.
  const scroll = useKeptListScroll(props.position, () => lines.map((_, index) => String(index)));
  const selected = props.selectedLine;
  const selectedIndex = useMemo(
    () =>
      selected === undefined
        ? -1
        : lines.findIndex((row) =>
            selected.side === "original"
              ? row.kind === "removed" && row.oldNumber === selected.number
              : row.kind === "added" && row.newNumber === selected.number,
          ),
    [selected, lines],
  );
  const sides = useMemo(() => diffSides(lines), [lines]);
  const grammar = grammarForPath(props.file.path);
  const oldColours = useCodeHighlight(sides.oldCode, grammar);
  const newColours = useCodeHighlight(sides.newCode, grammar);
  const draftsByKey = useMemo(() => {
    const map = new Map<string, DraftDiffLineComment[]>();
    for (const draft of props.draftLineComments ?? []) {
      if (draft.path !== props.file.path) continue;
      const key = `${draft.side}:${draft.line}`;
      const existing = map.get(key);
      if (existing === undefined) map.set(key, [draft]);
      else existing.push(draft);
    }
    return map;
  }, [props.draftLineComments, props.file.path]);
  const digits = String(
    lines.reduce((most, line) => Math.max(most, line.oldNumber ?? 0, line.newNumber ?? 0), 0),
  ).length;
  const { added, removed } = useMemo(
    () => diffColors(colors, scheme, props.request),
    [colors, props.request, scheme],
  );
  const diffStyles = useMemo(
    () =>
      StyleSheet.create({
        frame: {
          flex: 1,
          marginHorizontal: space.md,
          borderRadius: radii.md,
          overflow: "hidden",
          backgroundColor: colors.surfaceSolid,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.edge,
        },
        heading: {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: space.sm,
          paddingVertical: space.xs,
        },
        headingPath: {
          flex: 1,
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
          fontFamily: typography.mono.fontFamily,
        },
        path: {
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
          fontFamily: typography.mono.fontFamily,
          paddingHorizontal: space.sm,
          paddingVertical: space.xs,
        },
        row: { flexDirection: "row" },
        selected: { borderLeftWidth: 3, borderLeftColor: colors.accent },
        gutter: {
          // Two columns of mono digits about 0.62 of the font size wide, with their padding.
          width: Math.ceil(2 * (digits * 11 * 0.62 * codeScale + space.xs) + space.xs),
          flexDirection: "row",
          paddingLeft: space.xs,
        },
        number: {
          flex: 1,
          textAlign: "right",
          fontFamily: typography.mono.fontFamily,
          fontSize: typography.micro.fontSize,
          lineHeight: Math.ceil(18 * fontScale),
          paddingRight: space.xs,
          color: colors.textTertiary,
        },
        line: {
          flex: 1,
          fontFamily: typography.mono.fontFamily,
          fontSize: typography.meta.fontSize,
          lineHeight: Math.ceil(18 * fontScale),
          paddingRight: space.sm,
          color: colors.textPrimary,
        },
        added: { backgroundColor: added.fill },
        addedSign: { color: added.sign },
        addedNumber: { color: added.number },
        removed: { backgroundColor: removed.fill },
        removedSign: { color: removed.sign },
        removedNumber: { color: removed.number },
        hunk: { backgroundColor: colors.control },
        hunkText: { color: colors.textTertiary },
        draftBox: {
          marginHorizontal: space.sm,
          marginVertical: 4,
          paddingHorizontal: space.sm,
          paddingVertical: 6,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.accent,
          backgroundColor: withAlpha(colors.accent, 0.1),
          gap: 2,
        },
        draftMeta: {
          color: colors.textStrong,
          fontSize: typography.meta.fontSize,
          fontWeight: "600",
        },
        draftBody: {
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
        },
      }),
    [added, codeScale, colors, digits, fontScale, removed],
  );
  const extraData = useMemo(
    () => ({ oldColours, newColours, diffStyles, draftsByKey, selectedIndex }),
    [diffStyles, draftsByKey, newColours, oldColours, selectedIndex],
  );
  return (
    <View style={diffStyles.frame} testID={props.testID ?? "mobile-pane-review-diff"}>
      <LegendList
        {...(props.position ? scroll : {})}
        // Rows hold no state, so recycling them while scrolling is safe.
        recycleItems
        // Web hands this style to the DOM as written, so no shorthand padding.
        contentContainerStyle={{ paddingBottom: space.sm }}
        data={lines}
        {...(selectedIndex < 0 ? {} : { initialScrollIndex: selectedIndex })}
        estimatedItemSize={Math.ceil(18 * codeScale)}
        // The colours arrive after the first draw, and follow the theme; rows on
        // screen draw again then.
        extraData={extraData}
        keyExtractor={(_line, index) => String(index)}
        ListHeaderComponent={
          <View style={diffStyles.heading}>
            <FileMark path={props.file.path} size={15} />
            <Text style={diffStyles.headingPath}>
              {props.file.path}
              {props.truncated === true && lines.length === 0
                ? ""
                : markedText(
                    " " + diffstatText(props.file.additions, props.file.deletions),
                    diffstatMarks(props.file.additions, props.file.deletions, colors),
                  )}
            </Text>
          </View>
        }
        ListEmptyComponent={
          <Text style={diffStyles.path} testID="mobile-pane-review-diff-empty">
            {props.truncated === true
              ? t("The diff was cut at the phone's limit; this file's patch is not available.")
              : t("No patch lines available for this file.")}
          </Text>
        }
        ListFooterComponent={
          props.truncated === true && lines.length > 0 ? (
            <Text style={diffStyles.path} testID="mobile-pane-review-diff-truncated">
              {t("The diff was cut at the phone's limit; later lines or files may be missing.")}
            </Text>
          ) : undefined
        }
        renderItem={({ item, index }) => {
          const at = sides.rowLines[index];
          const runs =
            at === null || at === undefined
              ? undefined
              : (at.side === "old" ? oldColours : newColours)?.[at.line];
          const target = commentTargetForLine(props.file.path, item);
          const rowDrafts =
            target === undefined ? undefined : draftsByKey.get(`${target.side}:${target.line}`);
          return (
            <DiffRow
              drafts={rowDrafts}
              selected={index === selectedIndex}
              onSelectChange={
                item.kind === "added" || item.kind === "removed" ? props.onSelectChange : undefined
              }
              line={item}
              onPressDraft={props.onPressDraftComment}
              onPressTarget={props.onPressLine}
              runs={runs}
              styles={diffStyles}
              target={target}
            />
          );
        }}
      />
    </View>
  );
}

interface DiffRowStyles {
  readonly selected: object;
  readonly row: object;
  readonly gutter: object;
  readonly number: object;
  readonly line: object;
  readonly added: object;
  readonly addedSign: object;
  readonly addedNumber: object;
  readonly removed: object;
  readonly removedSign: object;
  readonly removedNumber: object;
  readonly hunk: object;
  readonly hunkText: object;
  readonly draftBox: object;
  readonly draftMeta: object;
  readonly draftBody: object;
}

const DIFF_KIND_WORDS = {
  added: t("Added line"),
  removed: t("Removed line"),
  context: t("Line"),
  hunk: t("Section"),
  meta: t("Note"),
} as const;

/**
 * What a screen reader says for a line: its kind in words, then its number and
 * text, without the diff's own + or - mark, which the kind already says.
 */
function diffRowLabel(line: NumberedDiffLine): string {
  const number = line.newNumber ?? line.oldNumber;
  const head = DIFF_KIND_WORDS[line.kind];
  const text = line.kind === "hunk" || line.kind === "meta" ? line.text : line.text.slice(1);
  return number === undefined ? `${head}: ${text}` : `${head} ${number}: ${text}`;
}

const DiffRow = memo(function DiffRow(props: {
  readonly selected: boolean;
  readonly onSelectChange: ((side: ContinuationLine["side"], number: number) => void) | undefined;
  readonly line: NumberedDiffLine;
  /** The line's syntax colours, without its mark; absent while plain. */
  readonly runs: ReadonlyArray<CodeToken> | undefined;
  readonly styles: DiffRowStyles;
  readonly target: DiffLineCommentTarget | undefined;
  readonly onPressTarget: ((target: DiffLineCommentTarget) => void) | undefined;
  readonly drafts: ReadonlyArray<DraftDiffLineComment> | undefined;
  readonly onPressDraft: ((draft: DraftDiffLineComment) => void) | undefined;
}) {
  const { line, runs, styles: diff, target, onPressTarget, drafts, onPressDraft } = props;
  const code = line.kind !== "hunk" && line.kind !== "meta";
  const [fill, sign, number] =
    line.kind === "added"
      ? [diff.added, diff.addedSign, diff.addedNumber]
      : line.kind === "removed"
        ? [diff.removed, diff.removedSign, diff.removedNumber]
        : [line.kind === "hunk" ? diff.hunk : null, null, null];
  const rowContent = (
    <>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={diff.gutter}
      >
        <Text numberOfLines={1} style={[diff.number, number]}>
          {line.oldNumber ?? ""}
        </Text>
        <Text numberOfLines={1} style={[diff.number, number]}>
          {line.newNumber ?? ""}
        </Text>
      </View>
      {code ? (
        <Text style={diff.line}>
          <Text style={sign}>{line.text.slice(0, 1)}</Text>
          {runs === undefined ? (
            line.text.slice(1)
          ) : (
            <HighlightedCode code={line.text.slice(1)} lines={[runs]} style={null} />
          )}
        </Text>
      ) : (
        <Text style={[diff.line, diff.hunkText]}>{line.text}</Text>
      )}
    </>
  );

  const rowElement =
    (onPressTarget !== undefined || props.onSelectChange !== undefined) && target !== undefined ? (
      <Pressable
        accessibilityHint={
          props.onSelectChange
            ? t("Select line to continue on desktop")
            : t("Double tap to comment on this line")
        }
        accessibilityState={{ selected: props.selected }}
        accessibilityLabel={diffRowLabel(line)}
        accessibilityRole="button"
        onPress={() =>
          props.onSelectChange
            ? props.onSelectChange(target.side === "LEFT" ? "original" : "modified", target.line)
            : onPressTarget?.(target)
        }
        style={[diff.row, fill, props.selected && diff.selected]}
        testID={`mobile-diff-line-${target.side}-${target.line}`}
      >
        {rowContent}
      </Pressable>
    ) : (
      <View accessibilityLabel={diffRowLabel(line)} accessible style={[diff.row, fill]}>
        {rowContent}
      </View>
    );

  if (drafts === undefined || drafts.length === 0) return rowElement;

  return (
    <View>
      {rowElement}
      {drafts.map((draft) => (
        <Pressable
          accessibilityRole="button"
          key={draft.id}
          onPress={() => onPressDraft?.(draft)}
          style={diff.draftBox}
          testID={`mobile-diff-draft-${draft.id}`}
        >
          <Text style={diff.draftMeta}>{t`Draft · Line ${draft.line} (${draft.side})`}</Text>
          <Text style={diff.draftBody}>{draft.body}</Text>
        </Pressable>
      ))}
    </View>
  );
});
