import { useEffect, useMemo, useState } from "react";
import * as Clipboard from "expo-clipboard";
import type { CodeNewThreadWorkspace } from "@octant/contracts";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { buildMobilePromptDeepLink } from "../notifications/deepLinks";
import { ScreenBody } from "../navigation/ScreenBody";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { StageHeaderBar, type StageBarControls } from "../navigation/StageHeaderBar";
import { ChoicePill } from "../ui/ChoicePill";
import { FloatingComposer } from "../ui/FloatingComposer";
import { Icon } from "../ui/Icon";
import { KeyboardPage } from "../ui/KeyboardRoom";
import { SegmentedControl } from "../ui/SegmentedControl";
import type { MobileCreateMode } from "./createModePresentation";
import { useNewThreadPage, type NewCodeOutcome } from "./NewThreadContext";

const MOBILE_CREATE_MODES: ReadonlyArray<{
  readonly id: MobileCreateMode;
  readonly label: string;
}> = [
  { id: "chat", label: "No folder" },
  { id: "work", label: "In a folder" },
  { id: "code", label: "Code" },
];

const WORKSPACES: ReadonlyArray<{ readonly id: CodeNewThreadWorkspace; readonly label: string }> = [
  { id: "managed-worktree", label: MOBILE_COPY.newCodeWorktree },
  { id: "current-checkout", label: MOBILE_COPY.newCodeCheckout },
];

const OUTCOMES: ReadonlyArray<{ readonly id: NewCodeOutcome; readonly label: string }> = [
  { id: "from-message", label: MOBILE_COPY.newCodeOutcomeFromMessage },
  { id: "investigation-result", label: MOBILE_COPY.newCodeOutcomes["investigation-result"] },
  { id: "local-implementation", label: MOBILE_COPY.newCodeOutcomes["local-implementation"] },
  { id: "opened-pr", label: MOBILE_COPY.newCodeOutcomes["opened-pr"] },
  { id: "merged-pr", label: MOBILE_COPY.newCodeOutcomes["merged-pr"] },
];

const CHECKS: ReadonlyArray<{ readonly id: "start" | "check"; readonly label: string }> = [
  { id: "start", label: MOBILE_COPY.newCodeStartNow },
  { id: "check", label: MOBILE_COPY.newCodeCheckFirst },
];

const THREAD_ROLES: ReadonlyArray<{
  readonly id: "thread" | "coordinator";
  readonly label: string;
}> = [
  { id: "thread", label: "Thread" },
  { id: "coordinator", label: "Coordinator" },
];

// The question is large already, and shares what the keyboard leaves with the
// message, which follows the system size as far as it goes.
const QUESTION_TEXT_SCALE = 1.3;

function placeholderFor(mode: MobileCreateMode): string {
  if (mode === "work") return MOBILE_COPY.composerWork;
  if (mode === "code") return MOBILE_COPY.composerCode;
  return MOBILE_COPY.composerHome;
}

/**
 * New thread, a page of its own: the question in the middle of the room the
 * keyboard leaves, and at the foot the composer an open thread has, so the
 * first message is written where every later one is. It was a sheet over the
 * place it was opened from, which read as a card on a tablet's wide window
 * and stood over the list it had nothing to do with (maintainer request,
 * 2026-11-30). On the workbench it takes the stage with the stage's own bar.
 */
export function NewThreadScreen(props: { readonly stageBar?: StageBarControls | undefined }) {
  const page = useNewThreadPage();
  const { colors } = useTheme();
  const [linkCopied, setLinkCopied] = useState(false);
  const insets = useSafeAreaInsets();
  const { takesKeyboard } = page;
  const [autoFocus] = useState(takesKeyboard);
  // New pressed while the page already shows asks again; that asking is
  // answered here, so it is not kept for the next time the page comes back.
  useEffect(() => {
    takesKeyboard();
  }, [takesKeyboard]);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        page: { flex: 1, backgroundColor: "transparent" },
        fill: { flex: 1 },
        // Centred while there is room and scrolled where there is not: a
        // phone on its side keeps a few lines above its keyboard.
        hero: {
          flexGrow: 1,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
        },
        question: { alignItems: "center", gap: 6 },
        headline: {
          color: colors.textStrong,
          fontSize: typography.large.fontSize,
          fontWeight: "600",
          letterSpacing: -0.3,
          textAlign: "center",
        },
        host: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: space.sm },
        contextText: {
          flexShrink: 1,
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
        },
        // The column a thread's transcript and composer keep.
        foot: { width: "100%", maxWidth: 760, alignSelf: "center" },
        above: { paddingHorizontal: space.md, paddingBottom: space.xs, gap: space.sm },
        // As wide as a phone at most: across a tablet's stage three short
        // words stood a hand's width apart.
        modes: { width: "100%", maxWidth: 360 },
        // A pill's glass casts past the strip, which would cut it off.
        deliveryRow: { flexGrow: 0, overflow: "visible" },
        delivery: { gap: space.sm },
        files: { gap: space.sm },
        file: {
          maxWidth: 230,
          minHeight: 30,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 10,
          borderRadius: radii.pill,
          backgroundColor: colors.control,
        },
        notice: { gap: 4 },
        source: { flexDirection: "row", alignItems: "center", gap: 6 },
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
        confirmCard: {
          padding: space.sm,
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.surface,
          gap: space.xs,
        },
        confirmActions: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: space.sm,
        },
        confirmPrimary: {
          paddingHorizontal: space.sm,
          paddingVertical: 6,
          borderRadius: radii.sm,
          backgroundColor: colors.proceedFill,
        },
        confirmPrimaryLabel: {
          color: colors.proceedLabel,
          fontSize: typography.caption.fontSize,
          fontWeight: "600",
        },
        confirmSecondary: {
          paddingHorizontal: space.sm,
          paddingVertical: 6,
          borderRadius: radii.sm,
          backgroundColor: colors.control,
        },
        confirmSecondaryLabel: {
          color: colors.textPrimary,
          fontSize: typography.caption.fontSize,
          fontWeight: "500",
        },
        savedDraftRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: space.xs,
          paddingHorizontal: space.sm,
          paddingVertical: 6,
          borderRadius: radii.sm,
          backgroundColor: colors.control,
        },
        error: { color: colors.danger, fontSize: typography.caption.fontSize, lineHeight: 18 },
      }),
    [colors],
  );

  const projectLabel =
    page.mode === "chat" ? MOBILE_COPY.newConversation : (page.projectLabel ?? "Choose on host");
  const hostChosen = page.hosts.length > 1 && page.selectedHostId !== undefined;
  return (
    <ScreenBody style={styles.page} testID="mobile-new-thread-screen">
      {props.stageBar === undefined ? (
        <ScreenHeader title={MOBILE_COPY.newThread} />
      ) : (
        <StageHeaderBar controls={props.stageBar} title={MOBILE_COPY.newThread} />
      )}
      <KeyboardPage leaves={insets.bottom} style={styles.fill}>
        <ScrollView
          contentContainerStyle={styles.hero}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          style={styles.fill}
        >
          <View style={styles.question} testID="mobile-home-composer-context">
            {page.mode === "chat" ? (
              <Text
                accessibilityLabel={projectLabel}
                accessibilityRole="header"
                maxFontSizeMultiplier={QUESTION_TEXT_SCALE}
                style={styles.headline}
                testID="mobile-home-composer-project-label"
              >
                {projectLabel}
              </Text>
            ) : (
              <>
                <Text
                  accessibilityRole="header"
                  maxFontSizeMultiplier={QUESTION_TEXT_SCALE}
                  style={styles.headline}
                >
                  {page.coordinator?.enabled === true
                    ? "New coordinator"
                    : page.mode === "code"
                      ? MOBILE_COPY.newCodeQuestion
                      : MOBILE_COPY.newWorkQuestion}
                </Text>
                {page.coordinator?.enabled === true ? (
                  <Text style={styles.contextText}>
                    One thread plans the work and hands it to workers.
                  </Text>
                ) : null}
                {page.projects.length === 0 || page.selectedProjectId === undefined ? (
                  <Text
                    maxFontSizeMultiplier={QUESTION_TEXT_SCALE}
                    style={styles.headline}
                    testID="mobile-home-composer-project-label"
                  >
                    {projectLabel}
                  </Text>
                ) : (
                  <ChoicePill
                    look="title"
                    onSelect={page.onSelectProject}
                    options={page.projects}
                    selected={page.selectedProjectId}
                    testID="mobile-home-composer-project-label"
                    title={MOBILE_COPY.projects}
                  />
                )}
              </>
            )}
            <View style={styles.host}>
              {hostChosen || page.placementLabel !== undefined ? (
                <Text style={styles.contextText}>{MOBILE_COPY.newThreadOn}</Text>
              ) : null}
              {hostChosen && page.selectedHostId !== undefined ? (
                <ChoicePill
                  look="quiet"
                  onSelect={page.onSelectHost}
                  options={page.hosts}
                  selected={page.selectedHostId}
                  testID="mobile-home-composer-host-label"
                  title={MOBILE_COPY.workspaces}
                />
              ) : (
                <Text
                  accessibilityLabel={page.placementLabel ?? "No host"}
                  numberOfLines={1}
                  style={styles.contextText}
                  testID="mobile-home-composer-host-label"
                >
                  {page.placementLabel ?? "No host"}
                </Text>
              )}
            </View>
          </View>
        </ScrollView>

        {/* What must be read to send stands with the composer, above the keys:
            in the middle of the page it went out of sight wherever the
            keyboard left the question no room. */}
        <View style={styles.foot}>
          <View style={styles.above}>
            <View style={styles.modes}>
              <SegmentedControl
                onSelect={page.onSelectMode}
                optionTestID={(id) => `mobile-home-composer-mode-${id}`}
                options={MOBILE_CREATE_MODES}
                selected={page.mode}
              />
            </View>
            {page.delivery === undefined ? null : (
              <ScrollView
                contentContainerStyle={styles.delivery}
                horizontal
                keyboardShouldPersistTaps="handled"
                showsHorizontalScrollIndicator={false}
                style={styles.deliveryRow}
                testID="mobile-new-thread-delivery"
              >
                {page.delivery.allowsWorkspaceChoice ? (
                  <ChoicePill
                    onSelect={page.delivery.onSelectWorkspace}
                    options={WORKSPACES}
                    selected={page.delivery.workspace}
                    testID="mobile-new-thread-workspace"
                    title={MOBILE_COPY.newCodeWhere}
                  />
                ) : null}
                <ChoicePill
                  neutral="from-message"
                  onSelect={page.delivery.onSelectOutcome}
                  options={OUTCOMES}
                  selected={page.delivery.outcome}
                  testID="mobile-new-thread-outcome"
                  title={MOBILE_COPY.newCodeOutcome}
                />
                <ChoicePill
                  neutral="start"
                  onSelect={(id) => page.delivery?.onSelectChecked(id === "check")}
                  options={CHECKS}
                  selected={page.delivery.checked ? "check" : "start"}
                  testID="mobile-new-thread-check"
                  title={MOBILE_COPY.newCodeCheck}
                />
                {page.coordinator === undefined ? null : (
                  <ChoicePill
                    neutral="thread"
                    onSelect={(id) => page.coordinator?.onToggle(id === "coordinator")}
                    options={THREAD_ROLES}
                    selected={page.coordinator.enabled ? "coordinator" : "thread"}
                    testID="mobile-new-thread-coordinator"
                    title="Role"
                  />
                )}
              </ScrollView>
            )}
            {page.delivery === undefined && page.coordinator !== undefined ? (
              <View style={styles.source}>
                <ChoicePill
                  neutral="thread"
                  onSelect={(id) => page.coordinator?.onToggle(id === "coordinator")}
                  options={THREAD_ROLES}
                  selected={page.coordinator.enabled ? "coordinator" : "thread"}
                  testID="mobile-new-thread-coordinator"
                  title="Role"
                />
              </View>
            ) : null}
            {page.attachments.held.length === 0 ? null : (
              <ScrollView
                horizontal
                keyboardShouldPersistTaps="handled"
                style={{ flexGrow: 0 }}
                contentContainerStyle={styles.files}
                testID="mobile-new-thread-attachments"
              >
                {page.attachments.held.map((file) => (
                  <View key={file.id} style={styles.file}>
                    <Icon color={colors.textTertiary} name="document-attach-outline" size={15} />
                    <Text numberOfLines={1} style={styles.contextText}>
                      {file.displayName}
                    </Text>
                    <Pressable
                      accessibilityLabel={MOBILE_COPY.attachRemove(file.displayName)}
                      accessibilityRole="button"
                      hitSlop={12}
                      onPress={() => page.attachments.onRemove(file.id)}
                      testID={`mobile-new-thread-attachment-remove-${file.id}`}
                    >
                      <Icon color={colors.textTertiary} name="close-circle" size={16} />
                    </Pressable>
                  </View>
                ))}
              </ScrollView>
            )}
            {page.linkedBranch === undefined ? null : (
              <View style={styles.source} testID="mobile-new-thread-linked-branch">
                <Icon color={colors.textSecondary} name="git-branch-outline" size={15} />
                <Text numberOfLines={1} style={styles.contextText}>
                  {`Base branch · ${page.linkedBranch}`}
                </Text>
                {page.onClearLinkedBranch === undefined ? null : (
                  <Pressable
                    accessibilityLabel={`Remove base branch ${page.linkedBranch}`}
                    accessibilityRole="button"
                    disabled={page.creating}
                    hitSlop={10}
                    onPress={page.onClearLinkedBranch}
                    testID="mobile-new-thread-linked-branch-clear"
                  >
                    <Icon color={colors.textTertiary} name="close-circle" size={16} />
                  </Pressable>
                )}
              </View>
            )}
            {page.terminalSession === undefined ? null : (
              <View style={styles.source} testID="mobile-new-thread-terminal-session">
                <Pressable
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={page.terminalSession.onOpenPicker}
                  style={styles.source}
                  testID="mobile-new-thread-terminal-session-open"
                >
                  <Icon color={colors.textSecondary} name="terminal-outline" size={15} />
                  <Text numberOfLines={1} style={styles.contextText}>
                    {page.terminalSession.selectedTitle === undefined
                      ? "From terminal session…"
                      : `From session · ${page.terminalSession.selectedTitle}`}
                  </Text>
                </Pressable>
                {page.terminalSession.selectedTitle === undefined ? null : (
                  <Pressable
                    accessibilityLabel="Remove terminal session"
                    accessibilityRole="button"
                    hitSlop={10}
                    onPress={page.terminalSession.onClear}
                    testID="mobile-new-thread-terminal-session-clear"
                  >
                    <Icon color={colors.textTertiary} name="close-circle" size={16} />
                  </Pressable>
                )}
              </View>
            )}
            {page.sourceLabel === undefined ? null : (
              <View style={styles.source} testID="mobile-home-composer-source">
                <Icon color={colors.textTertiary} name="checkmark-circle-outline" size={16} />
                <Text numberOfLines={1} style={styles.contextText}>
                  {page.sourceLabel}
                </Text>
                <Pressable
                  accessibilityLabel={`Remove ${page.sourceLabel}`}
                  accessibilityRole="button"
                  hitSlop={10}
                  onPress={page.onRemoveSource}
                  testID="mobile-home-composer-source-remove"
                >
                  <Icon color={colors.textTertiary} name="close-circle" size={16} />
                </Pressable>
              </View>
            )}
            {page.placementDisabledReason === undefined ? null : (
              <View style={styles.notice}>
                <Text selectable style={styles.placementReason}>
                  {page.placementDisabledReason}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={10}
                  onPress={page.onRefreshHost}
                  testID="mobile-home-composer-refresh-host"
                >
                  <Text style={styles.refresh}>Refresh host</Text>
                </Pressable>
              </View>
            )}
            {page.pendingPromptLink === undefined ? null : (
              <View style={styles.confirmCard} testID="mobile-new-thread-prompt-link-confirm">
                <Text style={styles.contextText}>
                  A draft is already open. Open the linked prompt in its place? Your current draft
                  stays in Drafts.
                </Text>
                <View style={styles.confirmActions}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={page.creating}
                    onPress={page.pendingPromptLink.onReplace}
                    style={[styles.confirmPrimary, page.creating ? { opacity: 0.5 } : undefined]}
                    testID="mobile-new-thread-prompt-link-replace"
                  >
                    <Text style={styles.confirmPrimaryLabel}>Replace draft</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={page.creating}
                    onPress={page.pendingPromptLink.onKeep}
                    style={[styles.confirmSecondary, page.creating ? { opacity: 0.5 } : undefined]}
                    testID="mobile-new-thread-prompt-link-keep"
                  >
                    <Text style={styles.confirmSecondaryLabel}>Keep current draft</Text>
                  </Pressable>
                </View>
              </View>
            )}
            {page.savedDrafts.length === 0 ? null : (
              <View style={styles.notice} testID="mobile-new-thread-saved-drafts">
                {page.savedDrafts.map((draft) => (
                  <View
                    key={draft.id}
                    style={styles.savedDraftRow}
                    testID={`mobile-new-thread-saved-draft-${draft.id}`}
                  >
                    <Pressable
                      accessibilityRole="button"
                      disabled={page.creating}
                      onPress={draft.onRestore}
                      style={styles.fill}
                      testID={`mobile-new-thread-saved-draft-restore-${draft.id}`}
                    >
                      <Text numberOfLines={1} style={styles.contextText}>
                        Draft:{" "}
                        {draft.prompt.trim().length > 0
                          ? draft.prompt.trim()
                          : `${String(draft.attachmentCount)} attachment${draft.attachmentCount === 1 ? "" : "s"}`}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityLabel="Discard saved draft"
                      accessibilityRole="button"
                      disabled={page.creating}
                      hitSlop={10}
                      onPress={draft.onDiscard}
                      testID={`mobile-new-thread-saved-draft-discard-${draft.id}`}
                    >
                      <Icon color={colors.textTertiary} name="close-circle" size={16} />
                    </Pressable>
                  </View>
                ))}
              </View>
            )}
            {page.draftNotice === undefined ? null : (
              <Text style={styles.contextText} testID="mobile-new-thread-draft-notice">
                {page.draftNotice}
              </Text>
            )}
            {page.prompt.trim().length > 0 ? (
              <Pressable
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => {
                  const url = buildMobilePromptDeepLink({
                    mode: page.mode,
                    prompt: page.prompt,
                    ...(page.selectedProjectId !== undefined &&
                    page.selectedProjectId !== "__octant_no_project__"
                      ? { projectId: page.selectedProjectId }
                      : {}),
                  });
                  void Clipboard.setStringAsync(url)
                    .then(() => {
                      setLinkCopied(true);
                      setTimeout(() => setLinkCopied(false), 1_500);
                    })
                    .catch(() => undefined);
                }}
                style={styles.source}
                testID="mobile-new-thread-copy-prompt-link"
              >
                <Icon
                  color={colors.textSecondary}
                  name={linkCopied ? "checkmark" : "link-outline"}
                  size={15}
                />
                <Text style={styles.contextText}>
                  {linkCopied ? "Prompt link copied" : "Copy prompt link"}
                </Text>
              </Pressable>
            ) : null}
            {page.error === undefined ? null : (
              <Text selectable style={styles.error}>
                {page.error}
              </Text>
            )}
          </View>
          <FloatingComposer
            autoFocus={autoFocus}
            busy={page.creating}
            busyLabel={MOBILE_COPY.newThreadCreating}
            editable={page.editable}
            inserts={page.inserts}
            modelDriverKind={page.modelDriverKind}
            modelLabel={page.modelLabel}
            onChangeText={page.onChangePrompt}
            {...(page.attachments.onPressAttach === undefined
              ? {}
              : { onPressAttach: page.attachments.onPressAttach })}
            onPressModel={page.onPressModel}
            onSubmit={page.onSubmit}
            placeholder={placeholderFor(page.mode)}
            slashCommands={page.slashCommands}
            slashProviderLabel={page.slashProviderLabel}
            testID="mobile-new-thread-composer"
            typedScope={page.typedScope}
            value={page.prompt}
            voice={page.voice}
          />
        </View>
      </KeyboardPage>
    </ScreenBody>
  );
}
