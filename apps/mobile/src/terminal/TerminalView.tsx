import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import * as Clipboard from "expo-clipboard";
import type { TerminalPalette } from "@octant/theme/terminal-colors";
import { memo, useMemo, useRef, useState } from "react";
import {
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type TextInputInstance,
} from "react-native";
import { IconButton } from "../ui/IconButton";
import { MIN_TAP_TARGET } from "../ui/touchTarget";
import { Text, TextInput } from "../ui/Text";
import { fonts, radii, space, typography, useTheme } from "../../design-system";
import { useTerminalColors } from "../../design-system/theme";
import { MOBILE_COPY } from "../copy";
import { terminalHits, terminalRunColours, type TerminalHit } from "./terminalColours";
import { controlCharacter, pastedText, terminalKeyData, type TerminalKey } from "./terminalInput";
import {
  extractTerminalLineLinks,
  type TerminalDetectedLink,
  type TerminalRow,
  type TerminalSnapshot,
} from "./terminalScreen";
import { TERMINAL_FONT_SIZE, useTextScale } from "../ui/textSizes";
import { t } from "../language/translate";

/** Measured across this many cells, so a fraction of a point per cell is not lost. */
const SAMPLE = "MMMMMMMMMMMMMMMMMMMM";
/**
 * Text that arrives at once past this length, or with a line break, is a
 * paste rather than typing that outran the field's clearing.
 */
const PASTE_LENGTH = 4;

export interface TerminalViewProps {
  readonly snapshot: TerminalSnapshot;
  /** Bytes for the shell: typed text, keys, and pastes. */
  readonly onInput: (data: string) => void;
  /** The whole cells that fit, each time the view's size changes. */
  readonly onSize: (columns: number, rows: number) => void;
  /** False once the shell has ended: output stays, typing stops. */
  readonly accepting: boolean;
  /** Opens a detected checkout-relative file path when tapped. */
  readonly onOpenFile?: ((path: string) => void) | undefined;
  readonly testID?: string;
}

/**
 * A shell's screen in the system's own text, one row per line in the mono
 * face, coloured from the theme's terminal palette. Tapping it brings up the
 * keyboard; the key row above adds the keys a phone keyboard lacks.
 */
export function TerminalView(props: TerminalViewProps) {
  const { colors, scheme } = useTheme();
  const { palette, minimumContrastRatio } = useTerminalColors();
  const hits = useMemo(() => terminalHits(palette, scheme), [palette, scheme]);
  // An estimate for the mono face until the sample is measured, so the rows
  // draw at once; only a measured size is reported to the host.
  // The size is worked out here and the text drawn as it stands, so the rows,
  // the cursor and the size the shell is told of all come from one number.
  const fontSize = TERMINAL_FONT_SIZE * useTextScale("terminal");
  const lineHeight = Math.ceil(fontSize * 1.4);
  const [measuredCell, setMeasuredCell] = useState<number>();
  const cellWidth = measuredCell ?? fontSize * 0.6;
  // Both layouts can arrive in one batch, before either state lands, so the
  // size is worked out from the latest of each kept here.
  const latestCell = useRef<number | undefined>(undefined);
  const latestFrame = useRef<{ width: number; height: number } | undefined>(undefined);
  const [control, setControl] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findMatchPos, setFindMatchPos] = useState(0);
  const input = useRef<TextInputInstance>(null);
  const listRef = useRef<LegendListRef | null>(null);
  const reported = useRef<string>("");
  const { onSize } = props;

  const report = () => {
    const cell = latestCell.current;
    const box = latestFrame.current;
    if (cell === undefined || box === undefined) return;
    const columns = Math.max(2, Math.floor((box.width - space.sm * 2) / cell));
    const rows = Math.max(2, Math.floor((box.height - space.sm * 2) / lineHeight));
    const key = `${String(columns)}x${String(rows)}`;
    if (key === reported.current) return;
    reported.current = key;
    onSize(columns, rows);
  };

  const measured = (event: LayoutChangeEvent) => {
    const { width } = event.nativeEvent.layout;
    if (width === 0) return;
    latestCell.current = width / SAMPLE.length;
    setMeasuredCell(latestCell.current);
    report();
  };
  const laidOut = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    latestFrame.current = { width, height };
    report();
  };

  const send = (data: string) => {
    if (props.accepting) props.onInput(data);
  };
  // The hidden field is emptied after every change, so what it holds is what
  // was just typed; Backspace arrives as a key press, which an empty field
  // still reports.
  const typed = (text: string) => {
    if (text.length === 0) return;
    input.current?.clear();
    if (text.length === 1) {
      send(control ? controlCharacter(text) : text);
      setControl(false);
    } else if (text.length >= PASTE_LENGTH || /[\r\n]/.test(text)) {
      send(pastedText(text, props.snapshot.modes));
    } else {
      send(text);
    }
  };

  const textStyle = {
    fontFamily: fonts.mono,
    fontSize,
    letterSpacing: 0,
    lineHeight,
  } as const;
  const rows = props.snapshot.rows;
  const cursor = props.snapshot.cursor;
  const normalizedFind = findQuery.trim().toLowerCase();
  const matchedRowIndices = useMemo(() => {
    if (!findOpen || normalizedFind.length === 0) return [];
    const hits: number[] = [];
    rows.forEach((row, index) => {
      const text = row.runs
        .map((run) => run.text)
        .join("")
        .toLowerCase();
      if (text.includes(normalizedFind)) hits.push(index);
    });
    return hits;
  }, [findOpen, normalizedFind, rows]);
  const activeMatchRowIndex =
    matchedRowIndices.length === 0
      ? undefined
      : matchedRowIndices[Math.min(findMatchPos, matchedRowIndices.length - 1)];

  // The list keeps a row it has drawn until there is output, or this changes.
  const drawnWith = useMemo(
    () => ({ activeMatchRowIndex, cellWidth, cursor, hits, matchedRowIndices, palette }),
    [activeMatchRowIndex, cellWidth, cursor, hits, matchedRowIndices, palette],
  );

  const stepMatch = (delta: number) => {
    if (matchedRowIndices.length === 0) return;
    const next = (findMatchPos + delta + matchedRowIndices.length) % matchedRowIndices.length;
    setFindMatchPos(next);
    const targetRow = matchedRowIndices[next];
    if (targetRow !== undefined) {
      listRef.current?.scrollToIndex?.({ index: targetRow, animated: true });
    }
  };

  const handleTapLink = (link: TerminalDetectedLink) => {
    if (link.kind === "url") {
      Alert.alert(t("Open link?"), link.url, [
        { text: t("Cancel"), style: "cancel" },
        { text: t("Open"), onPress: () => void Linking.openURL(link.url) },
      ]);
      return;
    }
    props.onOpenFile?.(link.path);
  };

  return (
    <View style={styles.frame}>
      {findOpen ? (
        <View
          style={[
            styles.findBar,
            { backgroundColor: colors.instrumentWell, borderColor: colors.edge },
          ]}
          testID="mobile-terminal-find-bar"
        >
          <TextInput
            accessibilityLabel={t("Find in terminal output")}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(next) => {
              setFindQuery(next);
              setFindMatchPos(0);
            }}
            placeholder={t("Find in scrollback…")}
            placeholderTextColor={colors.textTertiary}
            style={[styles.findInput, { color: colors.textPrimary }]}
            testID="mobile-terminal-find-input"
            value={findQuery}
          />
          <Text style={[styles.findCount, { color: colors.textTertiary }]}>
            {matchedRowIndices.length === 0
              ? normalizedFind.length > 0
                ? "0/0"
                : ""
              : `${String(Math.min(findMatchPos, matchedRowIndices.length - 1) + 1)}/${String(matchedRowIndices.length)}`}
          </Text>
          <IconButton
            accessibilityLabel={t("Previous match")}
            name="arrow-up"
            variant="ghost"
            size={MIN_TAP_TARGET}
            iconSize={18}
            color={colors.textPrimary}
            disabled={matchedRowIndices.length === 0}
            onPress={() => stepMatch(-1)}
            testID="mobile-terminal-find-prev"
          />
          <IconButton
            accessibilityLabel={t("Next match")}
            name="arrow-down"
            variant="ghost"
            size={MIN_TAP_TARGET}
            iconSize={18}
            color={colors.textPrimary}
            disabled={matchedRowIndices.length === 0}
            onPress={() => stepMatch(1)}
            testID="mobile-terminal-find-next"
          />
          <IconButton
            accessibilityLabel={t("Close find")}
            name="close"
            variant="ghost"
            size={MIN_TAP_TARGET}
            iconSize={18}
            color={colors.textPrimary}
            onPress={() => {
              setFindOpen(false);
              setFindQuery("");
            }}
            testID="mobile-terminal-find-close"
          />
        </View>
      ) : null}
      <Pressable
        accessibilityHint={props.accepting ? MOBILE_COPY.projectTerminalTypeHint : undefined}
        accessibilityLabel={MOBILE_COPY.projectTerminalOutput}
        onLayout={laidOut}
        onPress={() => input.current?.focus()}
        style={[styles.screen, { backgroundColor: palette.background, borderColor: colors.edge }]}
        testID={props.testID}
      >
        <Text
          accessibilityElementsHidden
          allowFontScaling={false}
          importantForAccessibility="no-hide-descendants"
          onLayout={measured}
          style={[textStyle, styles.sample]}
        >
          {SAMPLE}
        </Text>
        <View style={styles.rows} testID="mobile-terminal-rows">
          <LegendList
            alignItemsAtEnd
            contentContainerStyle={styles.content}
            data={rows}
            estimatedItemSize={lineHeight}
            extraData={drawnWith}
            // A row is one line of the grid; its height never changes.
            getFixedItemSize={() => lineHeight}
            initialScrollAtEnd
            // The list keeps the heights it has worked out, so another size is another list.
            key={lineHeight}
            keyExtractor={(row) => String(row.id)}
            maintainScrollAtEnd
            recycleItems
            ref={listRef}
            renderItem={({ item, index }) => (
              <TerminalLine
                cellWidth={cellWidth}
                cursorColumn={cursor?.row === index ? cursor.column : undefined}
                hit={
                  activeMatchRowIndex === index
                    ? hits.current
                    : matchedRowIndices.includes(index)
                      ? hits.match
                      : undefined
                }
                minimumContrast={minimumContrastRatio}
                onTapLink={handleTapLink}
                palette={palette}
                row={item}
                textStyle={textStyle}
              />
            )}
          />
        </View>
        <TextInput
          accessibilityLabel={MOBILE_COPY.projectTerminalLine}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect={false}
          caretHidden
          contextMenuHidden
          editable={props.accepting}
          // Suggestions would rewrite what was typed after it was sent.
          keyboardType={Platform.OS === "android" ? "visible-password" : "ascii-capable"}
          onChangeText={typed}
          onKeyPress={(event) => {
            if (event.nativeEvent.key === "Backspace") send("\u007f");
          }}
          onSubmitEditing={() => send("\r")}
          ref={input}
          smartInsertDelete={false}
          spellCheck={false}
          style={styles.hiddenInput}
          submitBehavior="submit"
          testID="mobile-terminal-input"
        />
      </Pressable>
      {props.accepting ? (
        <KeyRow
          control={control}
          findOpen={findOpen}
          onControl={() => setControl((held) => !held)}
          onKey={(key) => send(terminalKeyData(key, props.snapshot.modes))}
          // The hidden field has no edit menu, so the row offers Paste itself.
          onPaste={() =>
            void Clipboard.getStringAsync().then((text) => {
              if (text.length > 0) send(pastedText(text, props.snapshot.modes));
            })
          }
          onText={send}
          onToggleFind={() => setFindOpen((open) => !open)}
        />
      ) : null}
    </View>
  );
}

const TerminalLine = memo(
  function TerminalLine(props: {
    readonly row: TerminalRow;
    readonly palette: TerminalPalette;
    readonly minimumContrast: number;
    readonly cursorColumn: number | undefined;
    readonly cellWidth: number;
    readonly textStyle: object;
    readonly hit: TerminalHit | undefined;
    readonly onTapLink: (link: TerminalDetectedLink) => void;
  }) {
    const { hit, palette } = props;
    const ground = hit === undefined ? palette : { ...palette, background: hit.fill };
    const links = useMemo(() => extractTerminalLineLinks(props.row), [props.row]);
    const primaryLink = links[0];
    return (
      <View style={hit && { backgroundColor: hit.fill }}>
        <Text
          allowFontScaling={false}
          numberOfLines={1}
          onPress={primaryLink === undefined ? undefined : () => props.onTapLink(primaryLink)}
          style={[props.textStyle, { color: palette.foreground }]}
        >
          {props.row.runs.map((run, index) => {
            const colours =
              hit?.ink === undefined
                ? terminalRunColours(run.style, ground, props.minimumContrast)
                : { color: hit.ink };
            const runLink = run.style.link;
            return (
              <Text
                allowFontScaling={false}
                key={index}
                onPress={
                  runLink === undefined
                    ? undefined
                    : () =>
                        props.onTapLink({
                          kind: "url",
                          label: run.text.trim() || runLink,
                          url: runLink,
                        })
                }
                style={{
                  ...colours,
                  ...(run.style.bold === true ? { fontWeight: "700" as const } : {}),
                  ...(run.style.italic === true ? { fontStyle: "italic" as const } : {}),
                  ...(run.style.underline === true || runLink !== undefined
                    ? { textDecorationLine: "underline" as const }
                    : {}),
                  ...(run.style.dim === true ? { opacity: 0.7 } : {}),
                }}
              >
                {run.text}
              </Text>
            );
          })}
          {/* An empty line still takes a line's height. */}
          {props.row.runs.length === 0 ? " " : null}
        </Text>
        {props.cursorColumn === undefined ? null : (
          <View
            pointerEvents="none"
            style={[
              styles.cursor,
              {
                left: props.cursorColumn * props.cellWidth,
                width: props.cellWidth,
                backgroundColor: palette.cursor,
              },
            ]}
          />
        )}
      </View>
    );
  },
  (before, after) =>
    before.row.id === after.row.id &&
    before.row.version === after.row.version &&
    before.cursorColumn === after.cursorColumn &&
    before.palette === after.palette &&
    before.cellWidth === after.cellWidth &&
    before.hit === after.hit,
);

const KEYS: ReadonlyArray<{
  readonly label: string;
  readonly spoken: string;
  readonly key: TerminalKey;
}> = [
  { label: "esc", spoken: t("Escape"), key: "escape" },
  { label: "tab", spoken: t("Tab"), key: "tab" },
  { label: "←", spoken: t("Left"), key: "left" },
  { label: "↑", spoken: t("Up"), key: "up" },
  { label: "↓", spoken: t("Down"), key: "down" },
  { label: "→", spoken: t("Right"), key: "right" },
];

const CHARACTERS = ["|", "~", "/", "-", "*", "$"] as const;

/** The keys a phone keyboard lacks, in one row that scrolls sideways when narrow. */
function KeyRow(props: {
  readonly control: boolean;
  readonly findOpen: boolean;
  readonly onControl: () => void;
  readonly onKey: (key: TerminalKey) => void;
  readonly onPaste: () => void;
  readonly onText: (text: string) => void;
  readonly onToggleFind: () => void;
}) {
  const { colors } = useTheme();
  const keyStyle = [styles.key, { backgroundColor: colors.control, borderColor: colors.edge }];
  const label = [styles.keyLabel, { color: colors.textPrimary }];
  return (
    <ScrollView
      contentContainerStyle={styles.keys}
      horizontal
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
      // Without this it shares the screen's height with the terminal.
      style={styles.keyRow}
      testID="mobile-terminal-keys"
    >
      <Pressable
        accessibilityLabel={MOBILE_COPY.projectTerminalControlKey}
        accessibilityRole="togglebutton"
        accessibilityState={{ checked: props.control }}
        onPress={props.onControl}
        style={[keyStyle, props.control ? { backgroundColor: colors.primary } : null]}
        testID="mobile-terminal-key-control"
      >
        <Text style={[label, props.control ? { color: colors.primaryForeground } : null]}>
          {t("ctrl")}
        </Text>
      </Pressable>
      <Pressable
        accessibilityLabel={MOBILE_COPY.projectTerminalInterruptLabel}
        accessibilityRole="button"
        onPress={() => props.onText("\u0003")}
        style={keyStyle}
        testID="mobile-project-terminal-interrupt"
      >
        <Text style={label}>⌃C</Text>
      </Pressable>
      <Pressable
        accessibilityLabel={MOBILE_COPY.projectTerminalPaste}
        accessibilityRole="button"
        onPress={props.onPaste}
        style={keyStyle}
        testID="mobile-terminal-key-paste"
      >
        <Text style={label}>{MOBILE_COPY.projectTerminalPaste}</Text>
      </Pressable>
      <Pressable
        accessibilityLabel={t("Find in terminal")}
        accessibilityRole="togglebutton"
        accessibilityState={{ checked: props.findOpen }}
        onPress={props.onToggleFind}
        style={[keyStyle, props.findOpen ? { backgroundColor: colors.primary } : null]}
        testID="mobile-terminal-key-find"
      >
        <Text style={[label, props.findOpen ? { color: colors.primaryForeground } : null]}>
          {t("find")}
        </Text>
      </Pressable>
      {KEYS.map((key) => (
        <Pressable
          accessibilityLabel={key.spoken}
          accessibilityRole="button"
          key={key.key}
          onPress={() => props.onKey(key.key)}
          style={keyStyle}
          testID={`mobile-terminal-key-${key.key}`}
        >
          <Text style={label}>{key.label}</Text>
        </Pressable>
      ))}
      {CHARACTERS.map((character) => (
        <Pressable
          accessibilityLabel={character}
          accessibilityRole="button"
          key={character}
          onPress={() => props.onText(character)}
          style={keyStyle}
        >
          <Text style={label}>{character}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1, gap: space.xs },
  screen: {
    flex: 1,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  rows: { flex: 1 },
  content: { padding: space.sm },
  sample: { position: "absolute", opacity: 0, top: 0, left: 0 },
  cursor: { position: "absolute", top: 0, bottom: 0, opacity: 0.55 },
  hiddenInput: { position: "absolute", width: 1, height: 1, opacity: 0, bottom: 0, left: 0 },
  keyRow: { flexGrow: 0, flexShrink: 0 },
  keys: { gap: space.xs, paddingVertical: 2 },
  key: {
    minWidth: 44,
    minHeight: 36,
    paddingHorizontal: space.sm,
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  keyLabel: { fontFamily: fonts.mono, fontSize: typography.detail.fontSize },
  findBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
  },
  findInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 30,
    fontFamily: fonts.mono,
    fontSize: typography.detail.fontSize,
  },
  findCount: {
    fontFamily: fonts.mono,
    fontSize: typography.meta.fontSize,
  },
});
