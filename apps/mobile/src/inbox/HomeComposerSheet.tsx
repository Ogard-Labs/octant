import {
  composerValueShown,
  noteTypedComposerText,
} from "@octant/client-runtime/typed-composer-text";
import { useEffect, useMemo, type ReactNode } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputKeyPressEvent,
  useWindowDimensions,
} from "react-native";
import { Icon } from "../ui/Icon";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { BottomSheet } from "../ui/BottomSheet";
import { ChoicePill } from "../ui/ChoicePill";
import { classifyComposerKeyPress } from "../ui/composerKeyInput";
import { ComposerSurface } from "../ui/ComposerSurface";
import { NativeKeyboardScope } from "../ui/NativeKeyboardScope";
import { SlashCommandSuggestions } from "../ui/SlashCommandSuggestions";
import type { ProviderSlashCommand } from "@octant/contracts";
import { hapticSend } from "../ui/haptics";
import { hasProviderMark, ProviderMark } from "../ui/ProviderMark";
import { SegmentedControl } from "../ui/SegmentedControl";
import { ComposerVoiceButton } from "../ui/ComposerVoiceButton";
import { IconButton, type MobileIconName } from "../ui/IconButton";
import type { ComposerVoice } from "../voice/useVoiceDictation";
import type { MobileCreateMode } from "./createModePresentation";

const MOBILE_CREATE_MODES: ReadonlyArray<{
  readonly id: MobileCreateMode;
  readonly label: string;
  readonly icon: MobileIconName;
}> = [
  { id: "chat", label: "No folder", icon: "chatbubble-outline" },
  { id: "work", label: "In a folder", icon: "folder-outline" },
  { id: "code", label: "Code", icon: "code-slash" },
];

// The bar's title shares its row with the close button, so it stops growing
// before the message does; the message follows the system size all the way.
const BAR_TEXT_SCALE = 1.2;

/**
 * Below this window height the sheet draws its tight form: the modes beside
 * the close button and the composer on one line. A phone on its side leaves
 * about 177 points above its keyboard (iPhone 18 Pro, iOS 27.2), where the
 * full form stands 250 points tall: its bar left the top of the screen and
 * Send went under the keys. A foldable's inner screen and a tablet on its
 * side are taller than this and keep the full form.
 */
const SHORT_WINDOW_HEIGHT = 560;

function placeholderFor(mode: MobileCreateMode): string {
  if (mode === "work") return MOBILE_COPY.composerWork;
  if (mode === "code") return MOBILE_COPY.composerCode;
  return MOBILE_COPY.composerHome;
}

export function HomeComposerSheet(props: {
  readonly visible: boolean;
  readonly mode: MobileCreateMode;
  readonly prompt: string;
  /** The draft this sheet holds, which says whose typing a send may claim. */
  readonly typedScope: string;
  readonly modelLabel: string;
  readonly modelDriverKind?: string | undefined;
  /** The chosen model's provider commands, offered while the message begins with `/`. */
  readonly slashCommands?: ReadonlyArray<ProviderSlashCommand> | undefined;
  readonly slashProviderLabel?: string | undefined;
  readonly placementLabel?: string | undefined;
  readonly projectLabel?: string | undefined;
  readonly busy?: boolean;
  readonly editable?: boolean;
  readonly error?: string | undefined;
  /** The Projects this computer offers the chosen mode; a Chat has none. */
  readonly projects?: ReadonlyArray<{ readonly id: string; readonly label: string }> | undefined;
  /** The paired computers a new thread may go to. */
  readonly hosts?: ReadonlyArray<{ readonly id: string; readonly label: string }> | undefined;
  readonly selectedHostId?: string | undefined;
  readonly onSelectHost?: ((hostId: string) => void) | undefined;
  readonly selectedProjectId?: string | undefined;
  readonly onSelectProject?: ((projectId: string) => void) | undefined;
  readonly onChangePrompt: (value: string) => void;
  readonly onClose: () => void;
  readonly onPressModel: () => void;
  readonly onSelectMode: (mode: MobileCreateMode) => void;
  readonly onSubmit: () => void;
  readonly placementDisabledReason?: string | undefined;
  readonly onRefreshHost?: (() => void) | undefined;
  /** Dictation through the host; absent while the host is not ready for it. */
  readonly voice?: ComposerVoice | undefined;
  /** Where the draft came from ("From to-do"); removing it leaves an ordinary draft. */
  readonly sourceLabel?: string | undefined;
  readonly onRemoveSource?: (() => void) | undefined;
  /** Sheets shown over this one, which the system stacks only from inside it. */
  readonly over?: ReactNode;
}) {
  const { colors } = useTheme();
  const windowHeight = useWindowDimensions().height;
  const short = windowHeight < SHORT_WINDOW_HEIGHT;
  // How tall a long message may grow before it scrolls: a share of the
  // window, since the keyboard takes the rest. On an iPad mini on its side the
  // sheet has 64 points to grow into above the keys, where a fixed 160 let a
  // long message push its bar off the top.
  const inputMaxHeight = Math.round(Math.min(160, Math.max(69, windowHeight * 0.16)));
  useEffect(() => {
    composerValueShown(props.typedScope, props.prompt);
  }, [props.prompt, props.typedScope]);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        // As tall as what it holds and no taller: a fixed least height pushed
        // the composer under the keyboard wherever the window was short (a
        // phone on its side, a foldable's inner screen).
        content: { paddingHorizontal: space.md, gap: short ? 6 : 10 },
        header: {
          minHeight: short ? 34 : 44,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
        },
        headerModes: { flex: 1 },
        headerTitle: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: 17,
          fontWeight: "600",
          letterSpacing: -0.2,
        },
        // One wrapping line that reads as a sentence: the question, the
        // Project's menu, the computer's menu.
        context: {
          minHeight: 34,
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          columnGap: space.sm,
          rowGap: 6,
        },
        contextText: {
          flexShrink: 1,
          color: colors.textSecondary,
          fontSize: typography.body.fontSize,
        },
        contextValue: {
          flexShrink: 1,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          fontWeight: "500",
        },
        notice: { gap: 4 },
        source: { flexDirection: "row", alignItems: "center", gap: 6 },
        composer: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 6, gap: 4 },
        composerLine: {
          flexDirection: "row",
          alignItems: "flex-end",
          gap: 2,
          paddingLeft: 14,
          paddingRight: 6,
          paddingVertical: 6,
        },
        inputRoom: { flex: 1 },
        inputLine: { minHeight: 24, maxHeight: 69, marginVertical: 5 },
        tools: { flexDirection: "row", alignItems: "center", gap: 2 },
        toolsSpace: { flex: 1 },
        input: {
          // Room for a few lines from the start, so the sheet does not jump
          // as the second line is typed.
          minHeight: 69,
          maxHeight: inputMaxHeight,
          color: colors.textPrimary,
          fontSize: 17,
          lineHeight: 23,
          paddingVertical: 0,
          textAlignVertical: "top",
          outlineColor: "transparent",
          outlineStyle: "solid",
          outlineWidth: 0,
        },
        disabled: { opacity: 0.45 },
        placementReason: {
          color: colors.textSecondary,
          fontSize: typography.caption.fontSize,
          lineHeight: 18,
        },
        refresh: {
          color: colors.accent,
          fontSize: typography.caption.fontSize,
          fontWeight: "500",
        },
        error: { color: colors.danger, fontSize: typography.caption.fontSize, lineHeight: 18 },
        model: {
          height: 34,
          maxWidth: short ? 120 : 220,
          marginLeft: short ? 0 : -8,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 8,
          borderRadius: radii.pill,
        },
        modelPressed: { backgroundColor: colors.controlPressed },
        modelText: {
          flexShrink: 1,
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
      }),
    [colors, inputMaxHeight, short],
  );

  const editable = props.editable !== false && props.busy !== true;
  const canSubmit = editable && props.prompt.trim().length > 0;
  const projectLabel =
    props.mode === "chat" ? MOBILE_COPY.newConversation : (props.projectLabel ?? "Choose on host");
  const question =
    props.mode === "code"
      ? MOBILE_COPY.newCodeQuestion
      : props.mode === "work"
        ? MOBILE_COPY.newWorkQuestion
        : undefined;

  const choices = props.projects ?? [];
  const hosts = props.hosts ?? [];
  const modes = (
    <SegmentedControl
      onSelect={props.onSelectMode}
      optionTestID={(id) => `mobile-home-composer-mode-${id}`}
      options={MOBILE_CREATE_MODES}
      selected={props.mode}
    />
  );
  const marked = props.modelDriverKind !== undefined && hasProviderMark(props.modelDriverKind);
  const tools = (
    <>
      <Pressable
        accessibilityLabel={`Choose model, ${props.modelLabel}`}
        accessibilityRole="button"
        hitSlop={6}
        onPress={props.onPressModel}
        style={({ pressed }) => [styles.model, pressed ? styles.modelPressed : null]}
        testID="mobile-home-composer-model"
      >
        {marked && props.modelDriverKind !== undefined ? (
          <ProviderMark driverKind={props.modelDriverKind} size={18} />
        ) : null}
        {/* Under the message the model has the row to itself, so its name
            stands beside the provider's mark; beside the message there is
            room for the mark alone. */}
        {short && marked ? null : (
          <Text maxFontSizeMultiplier={1.3} numberOfLines={1} style={styles.modelText}>
            {props.modelLabel}
          </Text>
        )}
        <Icon color={colors.textSecondary} name="chevron-down" size={12} />
      </Pressable>
      {short ? null : <View style={styles.toolsSpace} />}
      {props.voice === undefined ? null : <ComposerVoiceButton size={34} voice={props.voice} />}
      <IconButton
        accessibilityLabel={props.busy === true ? "Creating" : "Send"}
        disabled={!canSubmit}
        iconSize={18}
        name={props.busy === true ? "hourglass-outline" : "arrow-up"}
        onPress={() => {
          hapticSend();
          props.onSubmit();
        }}
        size={34}
        testID="mobile-home-composer-submit"
        variant="send"
      />
    </>
  );
  return (
    <BottomSheet
      contentStyle={styles.content}
      headerVisible={false}
      onClose={props.onClose}
      size="fitted"
      testID="mobile-home-composer-sheet"
      title={MOBILE_COPY.newThread}
      visible={props.visible}
    >
      <View style={styles.header}>
        <IconButton
          accessibilityLabel="Cancel"
          iconSize={17}
          name="close"
          onPress={props.onClose}
          size={34}
          testID="mobile-home-composer-cancel"
        />
        {short ? (
          <View style={styles.headerModes}>{modes}</View>
        ) : (
          <Text
            accessibilityRole="header"
            maxFontSizeMultiplier={BAR_TEXT_SCALE}
            numberOfLines={1}
            style={styles.headerTitle}
          >
            {MOBILE_COPY.newThread}
          </Text>
        )}
      </View>
      {short ? null : modes}

      <View style={styles.context} testID="mobile-home-composer-context">
        {question === undefined ? (
          <Text
            accessibilityLabel={projectLabel}
            style={styles.contextText}
            testID="mobile-home-composer-project-label"
          >
            {projectLabel}
          </Text>
        ) : (
          <>
            <Text style={styles.contextText}>{question}</Text>
            {choices.length === 0 || props.selectedProjectId === undefined ? (
              <Text
                numberOfLines={1}
                style={styles.contextValue}
                testID="mobile-home-composer-project-label"
              >
                {projectLabel}
              </Text>
            ) : (
              <ChoicePill
                onSelect={(id) => props.onSelectProject?.(id)}
                options={choices}
                selected={props.selectedProjectId}
                testID="mobile-home-composer-project-label"
                title={MOBILE_COPY.projects}
              />
            )}
          </>
        )}
        {hosts.length > 1 && props.selectedHostId !== undefined ? (
          <ChoicePill
            onSelect={(id) => props.onSelectHost?.(id)}
            options={hosts}
            selected={props.selectedHostId}
            testID="mobile-home-composer-host-label"
            title={MOBILE_COPY.workspaces}
          />
        ) : (
          <Text
            accessibilityLabel={props.placementLabel ?? "No host"}
            numberOfLines={1}
            style={styles.contextValue}
            testID="mobile-home-composer-host-label"
          >
            {props.placementLabel ?? "No host"}
          </Text>
        )}
      </View>
      {props.placementDisabledReason === undefined ? null : (
        <View style={styles.notice}>
          <Text selectable style={styles.placementReason}>
            {props.placementDisabledReason}
          </Text>
          {props.onRefreshHost === undefined ? null : (
            <Pressable
              accessibilityRole="button"
              hitSlop={10}
              onPress={props.onRefreshHost}
              testID="mobile-home-composer-refresh-host"
            >
              <Text style={styles.refresh}>Refresh host</Text>
            </Pressable>
          )}
        </View>
      )}

      {props.sourceLabel === undefined ? null : (
        <View style={styles.source} testID="mobile-home-composer-source">
          <Icon color={colors.textTertiary} name="checkmark-circle-outline" size={16} />
          <Text numberOfLines={1} style={styles.contextText}>
            {props.sourceLabel}
          </Text>
          {props.onRemoveSource === undefined ? null : (
            <Pressable
              accessibilityLabel={`Remove ${props.sourceLabel}`}
              accessibilityRole="button"
              hitSlop={10}
              onPress={props.onRemoveSource}
              testID="mobile-home-composer-source-remove"
            >
              <Icon color={colors.textTertiary} name="close-circle" size={16} />
            </Pressable>
          )}
        </View>
      )}
      {props.error === undefined ? null : (
        <Text selectable style={styles.error}>
          {props.error}
        </Text>
      )}
      {/* The sheet is a modal over the thread's composer, so a dictation
          refusal (microphone denied, allowance used) must be said here too. */}
      {props.voice?.notice === undefined ? null : (
        <Text style={styles.placementReason} testID="mobile-home-composer-voice-notice">
          {props.voice.notice}
        </Text>
      )}

      <SlashCommandSuggestions
        commands={editable ? props.slashCommands : undefined}
        draft={props.prompt}
        onChoose={props.onChangePrompt}
        providerLabel={props.slashProviderLabel ?? ""}
      />
      <ComposerSurface contentStyle={short ? styles.composerLine : styles.composer}>
        <NativeKeyboardScope
          onShortcut={(id) => {
            if ((id === "return" || id === "send") && canSubmit) {
              hapticSend();
              props.onSubmit();
            }
          }}
          returnToSend={canSubmit}
          style={short ? styles.inputRoom : undefined}
        >
          <TextInput
            autoFocus
            editable={editable}
            multiline
            onChangeText={(value) => {
              noteTypedComposerText(props.typedScope, value);
              props.onChangePrompt(value);
            }}
            onKeyPress={(event: TextInputKeyPressEvent) => {
              const native = event.nativeEvent as TextInputKeyPressEvent["nativeEvent"] & {
                readonly shiftKey?: boolean;
                readonly metaKey?: boolean;
                readonly ctrlKey?: boolean;
                readonly altKey?: boolean;
              };
              if (
                classifyComposerKeyPress({
                  key: native.key,
                  shiftKey: native.shiftKey,
                  metaKey: native.metaKey,
                  ctrlKey: native.ctrlKey,
                  altKey: native.altKey,
                  canSend: canSubmit,
                  hardwareKeyboard: Platform.OS === "web",
                }) === "send"
              ) {
                event.preventDefault();
                hapticSend();
                props.onSubmit();
              }
            }}
            placeholder={placeholderFor(props.mode)}
            placeholderTextColor={colors.textTertiary}
            style={[
              styles.input,
              short ? styles.inputLine : null,
              !editable ? styles.disabled : null,
            ]}
            testID="mobile-home-composer-input"
            value={props.prompt}
          />
        </NativeKeyboardScope>
        {short ? tools : <View style={styles.tools}>{tools}</View>}
      </ComposerSurface>
      {props.over}
    </BottomSheet>
  );
}
