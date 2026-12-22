import {
  composerValueShown,
  composerTextReplaced,
  noteTypedComposerText,
} from "@octant/client-runtime/typed-composer-text";
import type {
  MobileMentionFileScope,
  MobileProviderDirectoryEntry,
  MobileRemoteTransport,
} from "@octant/client-runtime";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Keyboard,
  Platform,
  ScrollView,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type TextInputKeyPressEvent,
} from "react-native";
import { Text, TextInput, type TextInputRef } from "./Text";
import { Icon } from "./Icon";
import { radii, space, typography, useTheme } from "../../design-system";
import type { ComposerVoice } from "../voice/useVoiceDictation";
import { classifyComposerKeyPress } from "./composerKeyInput";
import { LiquidGlassGroup } from "./LiquidGlassSurface";
import { ComposerSurface } from "./ComposerSurface";
import { ComposerVoiceButton } from "./ComposerVoiceButton";
import { ComposerInsertSheet } from "./ComposerInsertSheet";
import { insertAtSelection, type ComposerInserts, type DraftSelection } from "./composerInserts";
import { MOBILE_COPY } from "../copy";
import { agentMentionDraft } from "./agentMentionDraft";
import {
  AtMentionSuggestions,
  CopyAgentReference,
  type MentionKeyboard,
} from "./AtMentionSuggestions";
import { activeFileMentionQuery } from "./fileMentions";
import type { AgentMentionScope } from "./useAtMentionResults";
import { TrackerMentionSuggestions, type TrackerMentionScope } from "./TrackerMentionSuggestions";
import { hapticSend } from "./haptics";
import { IconButton, type MobileIconName } from "./IconButton";
import { useKeyboardHeight } from "./KeyboardRoom";
import { NativeKeyboardScope } from "./NativeKeyboardScope";
import { hasProviderMark, ProviderMark } from "./ProviderMark";
import { SlashCommandSuggestions } from "./SlashCommandSuggestions";
import { WorkingPill } from "./WorkingPill";
import type { ProviderSlashCommand } from "@octant/contracts";

// The chip shares one line with the message, so its name stops growing before
// it takes the message's room. The message itself follows the system size.
const CONTROL_TEXT_SCALE = 1.3;
const INPUT_LINE_HEIGHT = 22;

export interface FloatingComposerProps {
  readonly placeholder: string;
  readonly value?: string;
  /** The draft this composer holds, which says whose typing a send may claim. */
  readonly typedScope: string;
  readonly prediction?:
    | { readonly turnId: string; readonly messages: ReadonlyArray<string> }
    | undefined;
  readonly onChangeText?: (value: string) => void;
  readonly onSubmit?: () => void;
  readonly onFocusChange?: (focused: boolean) => void;
  readonly onKeyboardChange?: (open: boolean) => void;
  readonly inserts?: ComposerInserts | undefined;
  readonly onInsertsChange?: (open: boolean) => void;
  /** When set with busy, show Stop instead of Send (interrupt in-flight turn). */
  readonly onStop?: () => void;
  readonly modelLabel?: string;
  /** The model's provider, whose mark stands for the model where it has one. */
  readonly modelDriverKind?: string | undefined;
  readonly onPressModel?: () => void;
  /** The Work or Code model and permission level are separate controls. */
  readonly onPressThreadModel?: (() => void) | undefined;
  readonly modelUnavailable?: string | undefined;
  readonly threadModel?:
    | {
        readonly driverKind?: string;
        readonly modelLabel: string;
        readonly fullLabel: string;
      }
    | undefined;
  /**
   * A glyph for a chip that names something other than a model, such as the
   * mode the next turn runs under; a bare word with a chevron read as a model.
   */
  readonly modelIcon?: MobileIconName | undefined;
  readonly onPressAttach?: () => void;
  readonly busy?: boolean;
  /** While a turn runs, a message may still be written and waits behind it. */
  readonly queues?: boolean;
  /** A message is on its way, so it cannot be sent again. */
  readonly sending?: boolean;
  readonly editable?: boolean;
  /** Takes the keyboard as its page opens: a page opened to write its first message. */
  readonly autoFocus?: boolean;
  /** Takes the keyboard each time this number changes: a Reply tapped on a notification. */
  readonly focusRequest?: number;
  readonly testID?: string;
  readonly footerHint?: string | undefined;
  readonly busyLabel?: string;
  readonly agents?: ReactNode;
  readonly queueSummary?: string | undefined;
  /** What a screen reader hears of the busy label, where it differs. */
  readonly busySpoken?: string | undefined;
  /** When the running turn started, where the thread says. */
  readonly busySince?: string | undefined;
  /** Dictation through the host; absent while the host is not ready for it. */
  readonly voice?: ComposerVoice | undefined;
  /** The provider's own slash commands for the model, offered while a message begins with `/`. */
  readonly slashCommands?: ReadonlyArray<ProviderSlashCommand> | undefined;
  /** The provider account's name, shown on each command. */
  readonly slashProviderLabel?: string | undefined;
  /** Source of an agent reference. The paired host owns its available choices. */
  readonly agentMentionScope?: AgentMentionScope | undefined;
  readonly providerDirectory?: ReadonlyArray<MobileProviderDirectoryEntry> | undefined;
  /** Authenticated transport for `@` file mention suggestions in Work and Code threads. */
  readonly fileMentionTransport?: MobileRemoteTransport | undefined;
  /** Bound Work or Code scope for `@` file mentions; absent offers no file mentions. */
  readonly fileMentionScope?: MobileMentionFileScope | undefined;
  /** Called with the picked relative path whenever the person selects an `@` file mention. */
  readonly onChooseFileMention?: (relativePath: string) => void;
  /** Optional scope for read-only `#` PR/issue autocomplete (`POST /api/thread-mentions/trackers`). */
  readonly trackerMentionScope?: TrackerMentionScope | undefined;
}

export function FloatingComposer(props: FloatingComposerProps) {
  const { colors } = useTheme();
  // The system scales the line with the text but not a fixed height, so an
  // empty box at the largest accessibility sizes clipped its placeholder.
  const { width, height, fontScale } = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  const [focused, setFocused] = useState(false);
  const { onKeyboardChange } = props;
  useEffect(() => {
    onKeyboardChange?.(focused && keyboard > 0);
  }, [focused, keyboard, onKeyboardChange]);
  const available = Math.max(0, height - keyboard);
  const [measured, setMeasured] = useState<number>();
  const lineWidth = measured ?? width - space.md * 2 - 12;
  const lineBox = Math.ceil(INPUT_LINE_HEIGHT * Math.max(fontScale, 1));
  // At larger text sizes a single mention can wrap. Give it two whole lines
  // if they fit in a third of the space above the keyboard.
  const twoLinesFit = fontScale > CONTROL_TEXT_SCALE && lineBox * 2 <= available / 3;
  const lines = Math.max(twoLinesFit ? 2 : 1, Math.floor(available / 5 / lineBox));
  const maxDraftHeight = Math.max(24, Math.min(Math.max(140, lineBox * 3), lines * lineBox));
  const suggestionHeight = Math.max(56, Math.min(220, Math.floor(available / 3)));
  const styles = useMemo(
    () =>
      StyleSheet.create({
        wrap: {
          paddingHorizontal: space.md,
          paddingBottom: space.sm,
          paddingTop: space.xs,
          backgroundColor: "transparent",
        },
        card: { paddingHorizontal: 6, paddingVertical: 5 },
        line: { flexDirection: "row", alignItems: "center", gap: 2 },
        // Under a message that has wrapped: the controls leave its line, so
        // the words have the composer's whole width.
        controls: { flexDirection: "row", alignItems: "center", gap: 2, marginTop: 2 },
        spring: { flex: 1 },
        activity: { flexGrow: 1, alignItems: "center", justifyContent: "center", gap: space.sm },
        queue: { paddingBottom: space.sm },
        queueContent: {
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          paddingHorizontal: 12,
          paddingVertical: 8,
        },
        queueText: {
          color: colors.textPrimary,
          fontSize: typography.caption.fontSize,
          fontWeight: "500",
        },
        placeholder: {
          color: colors.textTertiary,
          flex: 1,
          fontSize: typography.body.fontSize,
          paddingHorizontal: 6,
          paddingVertical: 8,
        },
        // No flex of its own: it stands in the keyboard scope, a column, where
        // flex would be its height and hold it to one line however much was
        // written (iPhone 18 Pro Simulator, iOS 27.2: a three-line message
        // showed its last line only). The scope gives it its width.
        input: {
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          minHeight: Math.max(24, lineBox),
          marginVertical: 6,
          paddingHorizontal: 6,
          paddingVertical: 0,
          textAlignVertical: "top",
          lineHeight: INPUT_LINE_HEIGHT,
          // The surface it stands on marks the field; a browser's own focus
          // ring drew a second box inside it.
          outlineColor: "transparent",
          outlineStyle: "solid",
          outlineWidth: 0,
        },
        draftLimit: { maxHeight: maxDraftHeight },
        identity: {
          flexDirection: "row",
          alignItems: "center",
          flexShrink: 1,
          gap: 5,
          paddingHorizontal: 5,
          minHeight: 34,
        },
        identityText: {
          flexShrink: 1,
          color: colors.textSecondary,
          fontSize: typography.caption.fontSize,
        },
        modelChipWide: { maxWidth: 220 },
        modelChip: {
          maxWidth: 128,
          flexShrink: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          minHeight: 30,
          marginVertical: 2,
          paddingHorizontal: 8,
          borderRadius: radii.pill,
          backgroundColor: colors.glassFillThin,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.glassStroke,
        },
        // A mark names the model by itself, so it needs no box around it.
        modelMark: { backgroundColor: "transparent", borderWidth: 0, paddingHorizontal: 6 },
        modelLabel: {
          color: colors.textPrimary,
          fontSize: typography.caption.fontSize,
          fontWeight: "500",
          flexShrink: 1,
        },
        footerHint: {
          marginTop: space.sm,
          textAlign: "center",
          color: colors.textTertiary,
          fontSize: typography.meta.fontSize,
          lineHeight: 16,
        },
      }),
    [colors, lineBox, maxDraftHeight],
  );

  const inputRef = useRef<TextInputRef>(null);
  const mentionKeyboard = useRef<MentionKeyboard>(null);
  useEffect(() => {
    if (props.focusRequest !== undefined && props.focusRequest > 0) inputRef.current?.focus();
  }, [props.focusRequest]);
  const [selection, setSelection] = useState<DraftSelection>();
  const [placed, setPlaced] = useState<{
    readonly value: string;
    readonly selection: DraftSelection;
  }>();
  const resumeTyping = useRef(false);
  const [picker, setPicker] = useState<{
    readonly scope: string;
    readonly transport: MobileRemoteTransport;
    readonly draft: string;
    readonly selection: DraftSelection | undefined;
  }>();
  // One line while the message fits one, beside its controls. Once it wraps
  // the controls move under it, and they stay there until the draft is empty:
  // moved back as soon as the wider line held the words again, the message
  // and the controls would trade places with every word.
  const [wrapped, setWrapped] = useState(false);
  // On iOS the field can keep the height of the typed query until the next
  // keystroke. Measure the visible words until native typing takes over.
  const [measurePick, setMeasurePick] = useState(false);
  const drafted = props.value ?? "";
  useEffect(() => {
    if (drafted === "") {
      setWrapped(false);
      setMeasurePick(false);
    }
  }, [drafted]);

  // What the person types is theirs; a value a screen writes is not, and
  // replaces the draft's note unless it is text the person left there.
  useEffect(() => {
    if (props.value !== undefined) composerValueShown(props.typedScope, props.value);
  }, [props.value, props.typedScope]);
  const marked = props.modelDriverKind !== undefined && hasProviderMark(props.modelDriverKind);
  const multiline = props.value !== undefined;
  const queues = props.busy === true && props.queues === true;
  const editable = props.editable !== false && (props.busy !== true || queues);
  const inserts =
    editable && multiline && props.onChangeText && !props.sending ? props.inserts : undefined;
  const insertScope = JSON.stringify([
    inserts?.demo,
    inserts?.pairingKey,
    inserts?.thread?.id,
    props.agentMentionScope,
    props.fileMentionScope,
    props.typedScope,
  ]);
  // The same pairing and access check that gates the insert sheet also gates
  // model and computer discovery. File suggestions keep their own permissions.
  const agentTransport =
    props.agentMentionScope && inserts && !inserts.demo ? inserts.transport : undefined;
  const [names, setNames] = useState<{
    readonly scope: string;
    readonly labels: ReadonlyMap<string, string>;
  }>();
  useEffect(() => {
    setSelection(undefined);
    setPlaced(undefined);
    setNames(undefined);
    setMeasurePick(false);
  }, [insertScope]);
  useEffect(() => {
    if (!drafted) setNames(undefined);
  }, [drafted]);
  const labels = names?.scope === insertScope ? names.labels : inserts?.agentLabels;
  const projection = useMemo(
    () => agentMentionDraft(drafted, labels, props.providerDirectory),
    [drafted, labels, props.providerDirectory],
  );
  const picking =
    picker !== undefined &&
    picker.scope === insertScope &&
    picker.transport === inserts?.transport &&
    picker.draft === drafted;
  const mention =
    !picking &&
    !props.sending &&
    (agentTransport || (props.fileMentionScope && props.fileMentionTransport)) &&
    selection?.start === selection?.end &&
    !projection.touchesTag(selection?.end ?? drafted.length)
      ? activeFileMentionQuery(drafted, selection?.end)
      : undefined;
  const copyReference =
    selection && !picking && !props.sending ? projection.copySelection(selection) : undefined;
  useEffect(() => {
    if (!picking) setPicker(undefined);
  }, [picking]);
  const { onInsertsChange } = props;
  useEffect(() => {
    if (!picking) return;
    onInsertsChange?.(true);
    return () => onInsertsChange?.(false);
  }, [picking, onInsertsChange]);
  const canSend =
    !picking &&
    props.sending !== true &&
    editable &&
    (props.value ?? "").trim().length > 0 &&
    props.onSubmit !== undefined;

  const showVoice = (props.busy !== true || queues) && props.voice !== undefined;
  const showStop = props.busy === true && props.onStop !== undefined;
  const showSend = props.onSubmit !== undefined && (!showStop || (queues && canSend));
  // Measure the pane, not the whole tablet. Keep space for a useful line
  // before the access label or an extra Queue button can squeeze it out.
  const buttonCount = [
    props.onPressAttach !== undefined,
    inserts,
    showVoice,
    showStop,
    showSend,
  ].filter(Boolean).length;
  const thread = props.threadModel;
  const chipWidth = props.modelLabel === undefined ? 0 : marked ? 48 : thread ? 106 : 112;
  const threadMark = thread?.driverKind !== undefined && hasProviderMark(thread.driverKind);
  // Leave room for the model beside access. On a narrow pane, move the
  // controls below the draft before collapsing the model to a mark.
  const identityWidth = thread === undefined ? 0 : 128;
  const remaining = lineWidth - buttonCount * 36 - chipWidth - identityWidth;
  const recording = showVoice && props.voice?.state !== "idle";
  const [choice, setChoice] = useState<{ readonly key: string; readonly index: number | null }>();
  const predictions = props.prediction;
  const key = JSON.stringify([props.typedScope, predictions?.turnId]);
  const index = choice?.key === key ? choice.index : 0;
  const count = predictions?.messages.length ?? 0;
  const suggestion =
    focused &&
    editable &&
    props.value === "" &&
    props.onChangeText &&
    !props.sending &&
    !props.busy &&
    !recording &&
    index !== null
      ? predictions?.messages[index]
      : undefined;
  const sizingText = suggestion || (measurePick ? projection.shown : undefined);
  const hideSuggestion = () => setChoice({ key, index: null });
  const acceptSuggestion = () => {
    if (!suggestion) return;
    hideSuggestion();
    composerTextReplaced(props.typedScope, suggestion);
    props.onChangeText?.(suggestion);
    inputRef.current?.focus();
  };
  const tall =
    suggestion !== undefined ||
    (drafted !== "" && (wrapped || drafted.includes("\n"))) ||
    remaining < 106 * Math.max(1, fontScale) ||
    recording;
  // Reserve a usable line for a draft. Put the label on the controls row
  // whenever the model and the access control cannot share it with the text.
  const textRoom =
    lineWidth -
    buttonCount * 36 -
    (thread ? chipWidth : 0) -
    (tall ? 0 : 106 * Math.max(1, fontScale));
  const showName = !recording && textRoom >= (thread ? 88 : 112);
  const showThreadMark = threadMark && (!showName || textRoom >= 130);
  const labelWidth = Math.min(220, Math.max(48, textRoom));

  const submitNow = () => {
    if (!canSend) return;
    hapticSend();
    props.onSubmit?.();
  };

  const handleKeyPress = (event: TextInputKeyPressEvent) => {
    const native = event.nativeEvent as TextInputKeyPressEvent["nativeEvent"] & {
      readonly shiftKey?: boolean;
      readonly metaKey?: boolean;
      readonly ctrlKey?: boolean;
      readonly altKey?: boolean;
    };
    if (
      !native.shiftKey &&
      !native.metaKey &&
      !native.ctrlKey &&
      !native.altKey &&
      (Platform.OS === "web" || native.key !== "Enter") &&
      mentionKeyboard.current?.handleKey(native.key)
    ) {
      event.preventDefault();
      return;
    }
    if (suggestion && native.key === "Escape") {
      event.preventDefault();
      hideSuggestion();
      return;
    }
    const action = classifyComposerKeyPress({
      key: native.key,
      shiftKey: native.shiftKey,
      metaKey: native.metaKey,
      ctrlKey: native.ctrlKey,
      altKey: native.altKey,
      canSend,
      hardwareKeyboard: Platform.OS === "web",
    });
    if (action === "send") {
      event.preventDefault();
      submitNow();
    }
  };

  const addButtons = (
    <>
      {props.onPressAttach !== undefined ? (
        <IconButton
          accessibilityLabel="Add attachment"
          name="add"
          onPress={props.onPressAttach}
          size={34}
          testID="mobile-composer-attach"
          variant="ghost"
        />
      ) : null}
      {inserts && (
        <IconButton
          accessibilityLabel="Insert prompt, snippet or reference"
          name="bookmark-outline"
          onPress={() => {
            resumeTyping.current = focused;
            setPicker({
              scope: insertScope,
              transport: inserts.transport,
              draft: drafted,
              selection,
            });
            inputRef.current?.blur();
          }}
          size={34}
          variant="ghost"
          testID="mobile-composer-insert"
        />
      )}
    </>
  );
  const [explainingModel, setExplainingModel] = useState(false);
  const reason = props.onPressThreadModel ? undefined : props.modelUnavailable;
  useEffect(() => {
    if (!reason) setExplainingModel(false);
  }, [reason]);
  const pressModel =
    props.onPressThreadModel ?? (reason ? () => setExplainingModel((open) => !open) : undefined);
  const ThreadControl = pressModel ? Pressable : View;
  const identity =
    thread === undefined ? null : (
      <ThreadControl
        accessible
        accessibilityLabel={reason ? `${thread.fullLabel}. ${reason}` : thread.fullLabel}
        {...(pressModel
          ? {
              onPress: pressModel,
              ...(reason ? { accessibilityState: { expanded: explainingModel } } : {}),
              accessibilityRole: "button" as const,
              hitSlop: { top: 6, bottom: 6 },
            }
          : {})}
        style={[
          styles.identity,
          { maxWidth: labelWidth },
          showName && !showThreadMark ? { paddingHorizontal: 1, gap: 2 } : null,
        ]}
        testID="mobile-composer-thread-model"
      >
        {showThreadMark && thread.driverKind !== undefined ? (
          <ProviderMark driverKind={thread.driverKind} size={18} />
        ) : null}
        {!threadMark || showName ? (
          <Text
            maxFontSizeMultiplier={CONTROL_TEXT_SCALE}
            numberOfLines={1}
            style={styles.identityText}
          >
            {thread.modelLabel}
          </Text>
        ) : null}
        {props.onPressThreadModel ? (
          <Icon color={colors.textSecondary} name="chevron-down" size={13} />
        ) : reason ? (
          <Icon color={colors.textSecondary} name="information-circle-outline" size={14} />
        ) : null}
      </ThreadControl>
    );
  const modelChip =
    props.modelLabel !== undefined && props.onPressModel !== undefined ? (
      <Pressable
        accessibilityLabel={props.modelLabel}
        accessibilityRole="button"
        hitSlop={8}
        onPress={props.onPressModel}
        style={[
          styles.modelChip,
          thread ? { paddingHorizontal: 5 } : null,
          marked && !showName ? styles.modelMark : null,
          tall ? styles.modelChipWide : null,
          marked && showName ? { maxWidth: labelWidth } : null,
        ]}
        testID="mobile-composer-model"
      >
        {props.modelDriverKind !== undefined && marked ? (
          <ProviderMark driverKind={props.modelDriverKind} size={18} />
        ) : props.modelIcon === undefined ? null : (
          <Icon color={colors.textSecondary} name={props.modelIcon} size={14} />
        )}
        {marked && !showName ? null : (
          <Text
            maxFontSizeMultiplier={CONTROL_TEXT_SCALE}
            numberOfLines={1}
            style={styles.modelLabel}
          >
            {props.modelLabel}
          </Text>
        )}
        <Icon color={colors.textSecondary} name="chevron-down" size={13} />
      </Pressable>
    ) : props.modelLabel !== undefined ? (
      <Text maxFontSizeMultiplier={CONTROL_TEXT_SCALE} numberOfLines={1} style={styles.modelLabel}>
        {props.modelLabel}
      </Text>
    ) : null;
  const sendButtons = (
    <>
      {showVoice && props.voice !== undefined ? (
        <ComposerVoiceButton size={34} voice={props.voice} />
      ) : null}
      {showStop ? (
        <IconButton
          accessibilityLabel="Stop"
          name="stop"
          onPress={props.onStop}
          size={34}
          testID="mobile-composer-stop"
          variant="stop"
        />
      ) : null}
      {showSend ? (
        <IconButton
          accessibilityLabel={queues ? MOBILE_COPY.queueSend : "Send"}
          disabled={!canSend}
          name="arrow-up"
          onPress={submitNow}
          size={34}
          testID="mobile-composer-send"
          variant="send"
        />
      ) : null}
    </>
  );

  const working =
    props.busy === true ? (
      <WorkingPill
        label={props.busyLabel ?? "Working"}
        since={props.busySince}
        spoken={props.busySpoken}
      />
    ) : null;
  const typing = focused && keyboard > 0;
  return (
    <LiquidGlassGroup
      spacing={space.xs}
      style={styles.wrap}
      testID={props.testID ?? "mobile-floating-composer"}
    >
      {typing && (props.queueSummary || props.agents) ? (
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.activity}
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0 }}
        >
          {props.queueSummary ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={props.queueSummary}
              accessibilityHint="Dismisses the keyboard to show the message queue."
              onPress={Keyboard.dismiss}
              hitSlop={6}
              style={styles.queue}
              testID="mobile-composer-show-queue"
            >
              <ComposerSurface contentStyle={styles.queueContent} radius={18}>
                <Icon color={colors.textSecondary} name="layers-outline" size={15} />
                <Text maxFontSizeMultiplier={1.6} style={styles.queueText}>
                  {props.queueSummary}
                </Text>
              </ComposerSurface>
            </Pressable>
          ) : null}
          {working}
          {props.agents}
        </ScrollView>
      ) : (
        <>
          {props.agents}
          {working}
        </>
      )}
      {/* A composer that cannot send has no draft to write a command or mention into. */}
      {!editable || props.value === undefined || props.onChangeText === undefined ? null : (
        <>
          <SlashCommandSuggestions
            commands={props.slashCommands}
            maxHeight={suggestionHeight}
            draft={props.value}
            onChoose={props.onChangeText}
            providerLabel={props.slashProviderLabel ?? ""}
          />
          {mention && (
            <AtMentionSuggestions
              ref={mentionKeyboard}
              key={insertScope + mention.start}
              active={mention}
              stackDetails={fontScale > CONTROL_TEXT_SCALE}
              maxHeight={suggestionHeight}
              draft={props.value}
              agentScope={props.agentMentionScope}
              agentTransport={agentTransport}
              fileScope={props.fileMentionScope}
              fileTransport={props.fileMentionTransport}
              onChoose={({ draft, caret, label, path }) => {
                if (label) {
                  inserts?.rememberAgentLabel?.(label.text, label.shown);
                  setNames({
                    scope: insertScope,
                    labels: new Map(labels).set(label.text, label.shown),
                  });
                }
                if (path) props.onChooseFileMention?.(path);
                if (Platform.OS === "ios") setMeasurePick(true);
                noteTypedComposerText(props.typedScope, draft);
                props.onChangeText?.(draft);
                const position = { start: caret, end: caret };
                setSelection(position);
                setPlaced({ value: draft, selection: position });
                inputRef.current?.focus();
              }}
            />
          )}
          {copyReference && (
            <CopyAgentReference
              key={copyReference}
              text={copyReference}
              selection={selection?.start !== selection?.end}
            />
          )}
          <TrackerMentionSuggestions
            maxHeight={suggestionHeight}
            draft={props.value}
            onChoose={(nextDraft) => {
              noteTypedComposerText(props.typedScope, nextDraft);
              props.onChangeText?.(nextDraft);
              setSelection(undefined);
            }}
            scope={props.trackerMentionScope}
            selectionEnd={selection?.end}
            transport={props.fileMentionTransport}
          />
        </>
      )}
      <ComposerSurface contentStyle={styles.card}>
        {/* The field keeps its place in the tree as the controls move, so the
            keyboard and the cursor stay where they are. */}
        <View
          onLayout={(event) => setMeasured(event.nativeEvent.layout.width)}
          style={styles.line}
          testID={tall ? "mobile-composer-tall" : undefined}
        >
          {tall ? null : addButtons}
          {multiline ? (
            <NativeKeyboardScope
              key="message"
              onShortcut={(id) => {
                if (id === "return" && mentionKeyboard.current?.handleKey("Enter")) return;
                if (id === "return" || id === "send") submitNow();
              }}
              returnToSend={canSend}
              style={{ flex: 1 }}
            >
              {sizingText ? (
                <Text
                  accessible={false}
                  accessibilityElementsHidden
                  pointerEvents="none"
                  numberOfLines={suggestion ? Math.min(lines, 3) : lines}
                  style={{
                    ...typography.body,
                    lineHeight: INPUT_LINE_HEIGHT,
                    color: colors.textTertiary,
                    opacity: suggestion ? 1 : 0,
                    minHeight: Math.max(24, lineBox),
                    maxHeight: maxDraftHeight,
                    marginVertical: 6,
                    paddingHorizontal: 6,
                  }}
                >
                  {sizingText}
                </Text>
              ) : null}
              <TextInput
                key="draft"
                accessibilityLabel={props.placeholder}
                autoFocus={props.autoFocus === true}
                ref={inputRef}
                editable={editable}
                multiline
                onChangeText={(value) => {
                  if (measurePick) setMeasurePick(false);
                  if (suggestion && value === " ") {
                    acceptSuggestion();
                    return;
                  }
                  const next = projection.input(value, selection);
                  if (next.caret === undefined) setPlaced(undefined);
                  else {
                    const position = { start: next.caret, end: next.caret };
                    setSelection(position);
                    setPlaced({ value: next.value, selection: position });
                  }
                  noteTypedComposerText(props.typedScope, next.value);
                  props.onChangeText?.(next.value);
                }}
                onFocus={() => {
                  setFocused(true);
                  props.onFocusChange?.(true);
                }}
                onBlur={() => {
                  setFocused(false);
                  props.onFocusChange?.(false);
                }}
                onKeyPress={handleKeyPress}
                onContentSizeChange={(event) => {
                  if (drafted !== "" && event.nativeEvent.contentSize.height > lineBox * 1.5)
                    setWrapped(true);
                }}
                onSelectionChange={(event) => {
                  if (picking) return;
                  setSelection(projection.fromShown(event.nativeEvent.selection));
                  setPlaced(undefined);
                }}
                {...(placed && placed.value === drafted
                  ? { selection: projection.toShown(placed.selection) }
                  : {})}
                placeholder={suggestion ? "" : props.placeholder}
                placeholderTextColor={colors.textTertiary}
                {...(Platform.OS === "android"
                  ? { cursorColor: colors.accent }
                  : { selectionColor: colors.accent })}
                style={[styles.input, sizingText ? StyleSheet.absoluteFill : styles.draftLimit]}
                testID="mobile-composer-input"
                value={projection.shown}
              />
            </NativeKeyboardScope>
          ) : (
            <Text style={styles.placeholder}>{props.placeholder}</Text>
          )}
          {tall ? null : identity}
          {tall ? null : modelChip}
          {tall ? null : sendButtons}
        </View>
        {suggestion ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: 6,
              minHeight: Platform.OS === "android" ? 48 : 44,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Use suggestion: ${suggestion}`}
              accessibilityHint="Adds the text to your draft."
              onPress={acceptSuggestion}
              testID="mobile-next-message-use"
              style={{ flexShrink: 1, justifyContent: "center", alignSelf: "stretch" }}
            >
              <Text
                maxFontSizeMultiplier={CONTROL_TEXT_SCALE}
                style={{
                  ...typography.caption,
                  fontWeight: "500",
                  color: colors.textSecondary,
                  backgroundColor: colors.control,
                  borderRadius: radii.pill,
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  overflow: "hidden",
                }}
              >
                Space to use
              </Text>
            </Pressable>
            <View style={styles.spring} />
            {count > 1 && index !== null ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Next suggestion, ${index + 1} of ${count}`}
                onPress={() => setChoice({ key, index: (index + 1) % count })}
                testID="mobile-next-message-cycle"
                style={{ ...styles.line, alignSelf: "stretch", paddingHorizontal: 8 }}
              >
                <Text
                  maxFontSizeMultiplier={CONTROL_TEXT_SCALE}
                  style={{ ...typography.caption, color: colors.textSecondary }}
                >
                  {index + 1} of {count}
                </Text>
                <Icon color={colors.textSecondary} name="chevron-forward" size={14} />
              </Pressable>
            ) : null}
            <IconButton
              accessibilityLabel="Dismiss suggestions"
              name="close"
              variant="ghost"
              size={32}
              iconSize={17}
              onPress={hideSuggestion}
              testID="mobile-next-message-dismiss"
            />
          </View>
        ) : null}
        {tall ? (
          <View style={styles.controls}>
            {addButtons}
            {identity}
            {modelChip}
            <View style={styles.spring} />
            {sendButtons}
          </View>
        ) : null}
      </ComposerSurface>
      {thread && explainingModel && reason ? (
        <Text accessibilityLiveRegion="polite" style={styles.footerHint}>
          {reason}
        </Text>
      ) : null}
      {props.voice?.notice !== undefined ? (
        <Text style={styles.footerHint} testID="mobile-composer-voice-notice">
          {props.voice.notice}
        </Text>
      ) : null}
      {props.footerHint !== undefined ? (
        <Text style={styles.footerHint}>{props.footerHint}</Text>
      ) : null}
      {inserts && (
        <ComposerInsertSheet
          key={insertScope}
          visible={picking}
          source={inserts}
          fileScope={props.fileMentionScope}
          onClose={() => {
            if (picking && picker.selection)
              setPlaced({ value: drafted, selection: picker.selection });
            setPicker(undefined);
          }}
          onGone={() => {
            if (resumeTyping.current) inputRef.current?.focus();
            resumeTyping.current = false;
          }}
          onChoose={(text, path) => {
            if (!picking) return;
            const next = insertAtSelection(drafted, picker.selection, text, path !== undefined);
            setPicker(undefined);
            const caret = { start: next.caret, end: next.caret };
            resumeTyping.current = true;
            setPlaced({ value: next.value, selection: caret });
            setSelection(caret);
            composerTextReplaced(props.typedScope, next.value);
            if (path) props.onChooseFileMention?.(path);
            props.onChangeText?.(next.value);
          }}
        />
      )}
    </LiquidGlassGroup>
  );
}
