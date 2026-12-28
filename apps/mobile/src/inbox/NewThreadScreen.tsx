import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useEffect, useMemo, useState } from "react";
import type { CodeNewThreadWorkspace } from "@octant/contracts";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { WAITING_FILES_COPY } from "../outbox/waitingFilesCopy";
import { ScreenBody } from "../navigation/ScreenBody";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { StageHeaderBar, type StageBarControls } from "../navigation/StageHeaderBar";
import { ChoicePill } from "../ui/ChoicePill";
import { ComposerSurface } from "../ui/ComposerSurface";
import { FloatingComposer } from "../ui/FloatingComposer";
import { Icon } from "../ui/Icon";
import { KeyboardPage } from "../ui/KeyboardRoom";
import { ADD_PROJECT_COPY } from "../projects/addProjectCopy";
import { AddProjectSheet } from "../projects/AddProjectSheet";
import { useProjectComputers } from "../projects/useProjectComputers";
import { NO_PROJECT_OPTION_ID, useNewThreadPage } from "./NewThreadContext";
import { t, tShared } from "../language/translate";

const WORKSPACES: ReadonlyArray<{ readonly id: CodeNewThreadWorkspace; readonly label: string }> = [
  { id: "managed-worktree", label: MOBILE_COPY.newCodeWorktree },
  { id: "current-checkout", label: MOBILE_COPY.newCodeCheckout },
];

const CHECKS: ReadonlyArray<{ readonly id: "start" | "check"; readonly label: string }> = [
  { id: "start", label: MOBILE_COPY.newCodeStartNow },
  { id: "check", label: MOBILE_COPY.newCodeCheckFirst },
];

const THREAD_ROLES: ReadonlyArray<{
  readonly id: "thread" | "coordinator";
  readonly label: string;
}> = [
  { id: "thread", label: t("Thread") },
  { id: "coordinator", label: t("Coordinator") },
];

// The question is large already, and shares what the keyboard leaves with the
// message, which follows the system size as far as it goes.
const QUESTION_TEXT_SCALE = 1.3;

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
        // Over the page's end, so it comes and goes without moving anything.
        passing: {
          position: "absolute",
          left: space.md,
          right: space.md,
          bottom: "100%",
          alignItems: "center",
          paddingBottom: space.sm,
        },
        passingContent: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.md },
        above: { paddingHorizontal: space.md, paddingBottom: space.xs, gap: space.sm },
        // A pill's glass casts past the strip, which would cut it off.
        checkoutRow: { flexGrow: 0, overflow: "visible" },
        checkout: { gap: space.sm },
        files: { gap: space.sm },
        file: {
          maxWidth: 230,
          minHeight: 30,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 10,
          borderRadius: radii.pill,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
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
          padding: space.md,
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.surface,
          gap: space.sm,
        },
        confirmActions: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: space.sm,
        },
        confirmPrimary: {
          minHeight: 44,
          justifyContent: "center",
          paddingHorizontal: space.md,
          paddingVertical: space.xs,
          borderRadius: radii.sm,
          backgroundColor: colors.proceedFill,
        },
        confirmPrimaryLabel: {
          color: colors.proceedLabel,
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
        },
        confirmSecondary: {
          minHeight: 44,
          justifyContent: "center",
          paddingHorizontal: space.md,
          paddingVertical: space.xs,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          backgroundColor: colors.control,
        },
        confirmSecondaryLabel: {
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
        confirmPressed: { opacity: 0.72 },
        savedDraftRow: {
          minHeight: 44,
          flexDirection: "row",
          alignItems: "center",
          gap: space.xs,
          paddingHorizontal: space.sm,
          paddingVertical: space.xs,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          backgroundColor: colors.control,
        },
        error: { color: colors.danger, fontSize: typography.caption.fontSize, lineHeight: 18 },
      }),
    [colors],
  );

  const projectLabel =
    page.projectLabel ??
    (page.mode === THREAD_ROUTE.text ? t("No working folder") : t("Choose project"));
  const [addingProject, setAddingProject] = useState(false);
  const projectComputers = useProjectComputers();
  const canAddProject = projectComputers.length > 0 && !page.creating;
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
            <Text
              accessibilityRole="header"
              maxFontSizeMultiplier={QUESTION_TEXT_SCALE}
              style={styles.headline}
            >
              {page.coordinator?.enabled === true
                ? t("New coordinator")
                : t("What would you like to do?")}
            </Text>
            {page.coordinator?.enabled === true ? (
              <Text style={styles.contextText}>
                {t("One thread plans the work and hands it to workers.")}
              </Text>
            ) : null}
            {page.projects.length === 0 && !canAddProject ? (
              <Text style={styles.contextText} testID="mobile-home-composer-project-label">
                {projectLabel}
              </Text>
            ) : (
              <ChoicePill
                action={
                  canAddProject
                    ? {
                        label: ADD_PROJECT_COPY.addProject,
                        icon: "add",
                        onPress: () => setAddingProject(true),
                      }
                    : undefined
                }
                look="title"
                onSelect={page.onSelectProject}
                options={page.projects}
                selected={page.selectedProjectId ?? ""}
                testID="mobile-home-composer-project-label"
                title={page.selectedProjectId === undefined ? projectLabel : MOBILE_COPY.projects}
              />
            )}
            {page.selectedProjectId === NO_PROJECT_OPTION_ID ? (
              <Text style={styles.contextText}>
                {t("A private folder is created when you send.")}
              </Text>
            ) : null}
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
                  accessibilityLabel={page.placementLabel ?? MOBILE_COPY.newThreadNoComputer}
                  numberOfLines={1}
                  style={styles.contextText}
                  testID="mobile-home-composer-host-label"
                >
                  {page.placementLabel ?? MOBILE_COPY.newThreadNoComputer}
                </Text>
              )}
            </View>
          </View>
        </ScrollView>

        {/* What must be read to send stands with the composer, above the keys:
            in the middle of the page it went out of sight wherever the
            keyboard left the question no room. */}
        <View style={styles.foot}>
          {page.promptLinkNotice === undefined ? null : (
            <View pointerEvents="none" style={styles.passing}>
              <ComposerSurface contentStyle={styles.passingContent} radius={22}>
                <Text
                  accessibilityLiveRegion="polite"
                  style={styles.contextText}
                  testID="mobile-new-thread-prompt-link-notice"
                >
                  {tShared(page.promptLinkNotice)}
                </Text>
              </ComposerSurface>
            </View>
          )}
          <View style={styles.above}>
            {page.checkout === undefined ? null : (
              <ScrollView
                contentContainerStyle={styles.checkout}
                horizontal
                keyboardShouldPersistTaps="handled"
                showsHorizontalScrollIndicator={false}
                style={styles.checkoutRow}
                testID="mobile-new-thread-checkout"
              >
                {page.checkout.allowsWorkspaceChoice ? (
                  <ChoicePill
                    onSelect={page.checkout.onSelectWorkspace}
                    options={WORKSPACES}
                    selected={page.checkout.workspace}
                    testID="mobile-new-thread-workspace"
                    title={MOBILE_COPY.newCodeWhere}
                  />
                ) : null}
                <ChoicePill
                  neutral="start"
                  onSelect={(id) => page.checkout?.onSelectChecked(id === "check")}
                  options={CHECKS}
                  selected={page.checkout.checked ? "check" : "start"}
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
                    title={t("Role")}
                  />
                )}
              </ScrollView>
            )}
            {page.checkout === undefined && page.coordinator !== undefined ? (
              <View style={styles.source}>
                <ChoicePill
                  neutral="thread"
                  onSelect={(id) => page.coordinator?.onToggle(id === "coordinator")}
                  options={THREAD_ROLES}
                  selected={page.coordinator.enabled ? "coordinator" : "thread"}
                  testID="mobile-new-thread-coordinator"
                  title={t("Role")}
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
                  {t`Base branch · ${page.linkedBranch}`}
                </Text>
                {page.onClearLinkedBranch === undefined ? null : (
                  <Pressable
                    accessibilityLabel={t`Remove base branch ${page.linkedBranch}`}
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
                      ? t("From terminal session…")
                      : t`From session · ${page.terminalSession.selectedTitle}`}
                  </Text>
                </Pressable>
                {page.terminalSession.selectedTitle === undefined ? null : (
                  <Pressable
                    accessibilityLabel={t("Remove terminal session")}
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
                  accessibilityLabel={t`Remove ${page.sourceLabel}`}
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
                  {tShared(page.placementDisabledReason)}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={10}
                  onPress={page.onRefreshHost}
                  testID="mobile-home-composer-refresh-host"
                >
                  <Text style={styles.refresh}>{MOBILE_COPY.newThreadTryAgain}</Text>
                </Pressable>
              </View>
            )}
            {page.pendingPromptLink === undefined ? null : (
              <View style={styles.confirmCard} testID="mobile-new-thread-prompt-link-confirm">
                <Text style={styles.contextText}>
                  {t(
                    "A draft is already open. Open the linked prompt in its place? Your current draft stays in Drafts.",
                  )}
                </Text>
                <View style={styles.confirmActions}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={page.creating}
                    onPress={page.pendingPromptLink.onReplace}
                    style={({ pressed }) => [
                      styles.confirmPrimary,
                      page.creating
                        ? { opacity: 0.5 }
                        : pressed
                          ? styles.confirmPressed
                          : undefined,
                    ]}
                    testID="mobile-new-thread-prompt-link-replace"
                  >
                    <Text style={styles.confirmPrimaryLabel}>{t("Replace draft")}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={page.creating}
                    onPress={page.pendingPromptLink.onKeep}
                    style={({ pressed }) => [
                      styles.confirmSecondary,
                      page.creating
                        ? { opacity: 0.5 }
                        : pressed
                          ? styles.confirmPressed
                          : undefined,
                    ]}
                    testID="mobile-new-thread-prompt-link-keep"
                  >
                    <Text style={styles.confirmSecondaryLabel}>{t("Keep current draft")}</Text>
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
                        {t`Draft: ${
                          draft.prompt.trim().length > 0
                            ? draft.prompt.trim()
                            : draft.attachmentCount === 1
                              ? t`${draft.attachmentCount} attachment`
                              : t`${draft.attachmentCount} attachments`
                        }`}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityLabel={t("Discard saved draft")}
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
                {tShared(page.draftNotice)}
              </Text>
            )}
            {page.error === undefined ? null : (
              <Text selectable style={styles.error}>
                {tShared(page.error)}
              </Text>
            )}
          </View>
          <FloatingComposer
            autoFocus={autoFocus}
            busy={page.creating}
            busyLabel={page.waits ? WAITING_FILES_COPY.keeping : MOBILE_COPY.newThreadCreating}
            sendLabel={page.waits ? WAITING_FILES_COPY.newThreadSend : undefined}
            editable={page.editable}
            inserts={page.inserts}
            agentMentionScope={page.agentMentionScope}
            providerDirectory={page.providerDirectory}
            modelDriverKind={page.modelDriverKind}
            modelLabel={page.modelLabel}
            onChangeText={page.onChangePrompt}
            {...(page.attachments.onPressAttach === undefined
              ? {}
              : { onPressAttach: page.attachments.onPressAttach })}
            onPressModel={page.onPressModel}
            onSubmit={page.onSubmit}
            placeholder={MOBILE_COPY.composerHome}
            slashCommands={page.slashCommands}
            slashProviderLabel={page.slashProviderLabel}
            testID="mobile-new-thread-composer"
            typedScope={page.typedScope}
            value={page.prompt}
            voice={page.voice}
          />
        </View>
      </KeyboardPage>
      <AddProjectSheet
        computers={projectComputers}
        onClose={() => setAddingProject(false)}
        onOpen={page.onProjectAdded}
        startsOn={page.selectedHostId}
        visible={addingProject}
      />
    </ScreenBody>
  );
}
