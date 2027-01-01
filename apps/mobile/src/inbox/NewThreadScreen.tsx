import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useEffect, useMemo, useState } from "react";
import type { NewThreadWorkspace } from "@octant/contracts";
import { Pressable, ScrollView, StyleSheet, View, type LayoutRectangle } from "react-native";
import { Text } from "../ui/Text";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LARGE_TEXT, radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { WAITING_FILES_COPY } from "../outbox/waitingFilesCopy";
import { STAGE_COLUMN_WIDTH } from "../navigation/columns";
import { StartScenery } from "../navigation/pageScenery";
import { ScreenBody } from "../navigation/ScreenBody";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { StageHeaderBar, type StageBarControls } from "../navigation/StageHeaderBar";
import { ChoicePill, PILL_HEIGHT } from "../ui/ChoicePill";
import { ComposerSurface } from "../ui/ComposerSurface";
import { FloatingComposer } from "../ui/FloatingComposer";
import { FootCard } from "../ui/FootCard";
import { FileMark } from "../ui/FileMark";
import { Icon } from "../ui/Icon";
import { BottomSheet } from "../ui/BottomSheet";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { ToolButton } from "../ui/ToolButton";
import type { MobileIssueRouteParams } from "../issues/issuePresentation";
import { KeyboardPage, useKeyboardHeight } from "../ui/KeyboardRoom";
import { useTextScale } from "../ui/textSizes";
import { ADD_PROJECT_COPY } from "../projects/addProjectCopy";
import { AddProjectSheet } from "../projects/AddProjectSheet";
import { useProjectComputers } from "../projects/useProjectComputers";
import {
  NO_PROJECT_OPTION_ID,
  WITHOUT_FOLDER_OPTION_ID,
  useNewThreadPage,
} from "./NewThreadContext";
import { MissingDraftFiles } from "./MissingDraftFiles";
import { t, tShared } from "../language/translate";

const WORKSPACES: ReadonlyArray<{ readonly id: NewThreadWorkspace; readonly label: string }> = [
  { id: "managed-worktree", label: MOBILE_COPY.newCodeWorktree },
  { id: "current-checkout", label: MOBILE_COPY.newCodeCheckout },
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
export function NewThreadScreen(props: {
  readonly stageBar?: StageBarControls | undefined;
  readonly onOpenIssue?: (issue: MobileIssueRouteParams) => void;
}) {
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
        foot: { width: "100%", maxWidth: STAGE_COLUMN_WIDTH, alignSelf: "center" },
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
        checkoutRow: {
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: space.sm,
        },
        sourceLink: { flexShrink: 1, minHeight: PILL_HEIGHT, justifyContent: "center" },
        files: { gap: space.sm },
        file: {
          maxWidth: 230,
          minHeight: 30,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 10,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.edge,
          backgroundColor: colors.control,
        },
        drafts: { gap: 4 },
        // What the person reads here stands on the message box's own material,
        // never straight on the picture.
        notes: { padding: space.md, borderRadius: radii.md, gap: space.sm },
        source: {
          alignSelf: "flex-start",
          maxWidth: "100%",
          minHeight: PILL_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 12,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.edge,
          backgroundColor: colors.control,
        },
        sourceOpen: {
          flexShrink: 1,
          minHeight: PILL_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        },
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
        confirm: { gap: space.sm },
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
          borderColor: colors.edge,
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
          borderColor: colors.edge,
          backgroundColor: colors.control,
        },
        error: { color: colors.danger, fontSize: typography.caption.fontSize, lineHeight: 18 },
      }),
    [colors],
  );

  const keyboardHeight = useKeyboardHeight();
  const keyboard = keyboardHeight > 0;
  const largeText = useTextScale() >= LARGE_TEXT;
  const coordinator = page.coordinator?.enabled === true;
  // Give the destination controls the space of the opening question while
  // typing at larger sizes. The coordinator heading still identifies the role.
  const showHeading = coordinator || !keyboard || !largeText;
  const [optionsOpen, showOptions] = useState(false);
  const projectLabel = page.projectLabel ?? t("Choose project");
  const folderless = page.mode === THREAD_ROUTE.text && page.projectLabel === undefined;
  const destination = [
    folderless ? t("Without a folder") : projectLabel,
    page.projects.find((item) => item.id === page.selectedProjectId)?.detail,
    page.placementLabel ?? page.hosts.find((item) => item.id === page.selectedHostId)?.label,
  ]
    .filter(Boolean)
    .join(" · ");
  const issue = page.sourceIssue;
  const role = coordinator ? t("Coordinator") : t("Thread");
  const before = page.checkout?.checked
    ? MOBILE_COPY.newCodeCheckFirst
    : MOBILE_COPY.newCodeStartNow;
  const optionCount = page.coordinator === undefined ? 1 : 2;
  const checkoutLabel = WORKSPACES.find((option) => option.id === page.checkout?.workspace)?.label;
  const [addingProject, setAddingProject] = useState(false);
  const projectComputers = useProjectComputers();
  const canAddProject = projectComputers.length > 0 && !page.creating;
  const told =
    page.placementDisabledReason !== undefined ||
    page.pendingPromptLink !== undefined ||
    page.draftNotice !== undefined ||
    page.error !== undefined;
  const fileStatus = (id: string) => {
    switch (page.attachments.progress.get(id)) {
      case "uploaded":
        return t("Uploaded");
      case "uploading":
        return t("Uploading…");
      case "failed":
        return t("Upload failed");
      default:
        return t("On device");
    }
  };
  const hostChosen = page.hosts.length > 1 && page.selectedHostId !== undefined;
  // Worked out from sizes: a browser tells of no view that only moves.
  const [room, setRoom] = useState<LayoutRectangle>();
  const [foot, setFoot] = useState<LayoutRectangle>();
  const [words, setWords] = useState<LayoutRectangle>();
  const start = useMemo(() => {
    if (room === undefined || foot === undefined || words === undefined) return undefined;
    const lift = Math.max(0, keyboardHeight - insets.bottom);
    const height = room.height - lift;
    return {
      width: room.width,
      height,
      covered: insets.bottom,
      lift,
      words: {
        middle: (height - foot.height) / 2,
        width: words.width,
        height: words.height,
      },
    };
  }, [foot, insets.bottom, keyboardHeight, room, words]);
  return (
    <ScreenBody style={styles.page} testID="mobile-new-thread-screen">
      {props.stageBar === undefined ? (
        <ScreenHeader title={MOBILE_COPY.newThread} subtitle={keyboard ? destination : undefined} />
      ) : (
        <StageHeaderBar
          controls={props.stageBar}
          title={MOBILE_COPY.newThread}
          subtitle={keyboard ? destination : undefined}
        />
      )}
      <KeyboardPage
        leaves={insets.bottom}
        onLayout={(event) => setRoom(event.nativeEvent.layout)}
        style={styles.fill}
      >
        {/* Inside what the keyboard leaves, so the picture rides up with the page. */}
        <View style={styles.fill}>
          <StartScenery page={start} />
          <ScrollView
            contentContainerStyle={styles.hero}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            style={styles.fill}
          >
            <View
              onLayout={(event) => setWords(event.nativeEvent.layout)}
              style={styles.question}
              testID="mobile-home-composer-context"
            >
              {showHeading ? (
                <Text
                  accessibilityRole="header"
                  maxFontSizeMultiplier={QUESTION_TEXT_SCALE}
                  style={styles.headline}
                >
                  {coordinator ? t("New coordinator") : t("What would you like to do?")}
                </Text>
              ) : null}
              {coordinator ? (
                <Text style={styles.contextText}>
                  {t("One thread plans the work and hands it to workers.")}
                </Text>
              ) : null}
              {page.projects.length === 0 && !canAddProject ? (
                <Text style={styles.contextText} testID="mobile-home-composer-project-label">
                  {folderless ? t("Without a folder") : projectLabel}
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
                  options={
                    page.canStartWithoutFolder
                      ? [
                          { id: WITHOUT_FOLDER_OPTION_ID, label: t("Without a folder") },
                          ...page.projects,
                        ]
                      : page.projects
                  }
                  selectedLabel={folderless ? projectLabel : undefined}
                  selected={page.selectedProjectId ?? (folderless ? WITHOUT_FOLDER_OPTION_ID : "")}
                  testID="mobile-home-composer-project-label"
                  title={page.selectedProjectId === undefined ? projectLabel : MOBILE_COPY.projects}
                />
              )}
              {folderless &&
              page.canStartWithoutFolder &&
              (page.projects.length > 0 || canAddProject) ? (
                <Text style={styles.contextText}>{t("Without a folder")}</Text>
              ) : null}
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
          <View onLayout={(event) => setFoot(event.nativeEvent.layout)} style={styles.foot}>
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
                <View style={styles.checkoutRow} testID="mobile-new-thread-checkout">
                  {page.checkout.allowsWorkspaceChoice ? (
                    <ChoicePill
                      onSelect={page.checkout.onSelectWorkspace}
                      options={WORKSPACES}
                      selected={page.checkout.workspace}
                      testID="mobile-new-thread-workspace"
                      title={MOBILE_COPY.newCodeWhere}
                    />
                  ) : null}
                  <ToolButton
                    label={t`Options · ${optionCount}`}
                    accessibilityLabel={[t("Options"), before, page.coordinator ? role : undefined]
                      .filter(Boolean)
                      .join(", ")}
                    onPress={() => showOptions(true)}
                    testID="mobile-new-thread-options"
                  />
                </View>
              )}
              {page.checkout === undefined && page.coordinator !== undefined ? (
                <View style={styles.checkoutRow}>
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
              {page.attachments.held.length === 0 &&
              page.attachments.missing.names.length === 0 ? null : (
                <ScrollView
                  horizontal
                  keyboardShouldPersistTaps="handled"
                  style={{ flexGrow: 0 }}
                  contentContainerStyle={styles.files}
                  testID="mobile-new-thread-attachments"
                >
                  <MissingDraftFiles {...page.attachments.missing} />
                  {page.attachments.held.map((file) => (
                    <View key={file.id} style={styles.file}>
                      <FileMark path={file.displayName} size={15} />
                      <Text numberOfLines={1} style={styles.contextText}>
                        {file.displayName}
                      </Text>
                      <Text
                        accessibilityLiveRegion="polite"
                        style={{
                          ...typography.meta,
                          color:
                            page.attachments.progress.get(file.id) === "failed"
                              ? colors.danger
                              : colors.textSecondary,
                        }}
                      >
                        {fileStatus(file.id)}
                      </Text>
                      <Pressable
                        disabled={page.creating}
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
                    style={styles.sourceOpen}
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
                  {issue && props.onOpenIssue ? (
                    <Pressable
                      accessibilityRole="link"
                      accessibilityLabel={t`Open ${page.sourceLabel}`}
                      hitSlop={8}
                      style={styles.sourceLink}
                      onPress={() => props.onOpenIssue?.(issue)}
                      testID="mobile-new-thread-source-issue"
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.contextText, { color: colors.accent }]}
                      >
                        {page.sourceLabel}
                      </Text>
                    </Pressable>
                  ) : (
                    <Text numberOfLines={1} style={styles.contextText}>
                      {page.sourceLabel}
                    </Text>
                  )}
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
              {page.savedDrafts.length === 0 ? null : (
                <View style={styles.drafts} testID="mobile-new-thread-saved-drafts">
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
              {told ? (
                <FootCard style={styles.notes}>
                  {page.placementDisabledReason === undefined ? null : (
                    <View style={styles.drafts}>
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
                    <View style={styles.confirm} testID="mobile-new-thread-prompt-link-confirm">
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
                          <Text style={styles.confirmSecondaryLabel}>
                            {t("Keep current draft")}
                          </Text>
                        </Pressable>
                      </View>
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
                </FootCard>
              ) : null}
            </View>
            <FloatingComposer
              autoFocus={autoFocus}
              busy={page.creating}
              busyLabel={page.waits ? WAITING_FILES_COPY.keeping : MOBILE_COPY.newThreadCreating}
              sendLabel={page.waits ? WAITING_FILES_COPY.newThreadSend : undefined}
              sendHeld={page.attachments.missing.names.length > 0}
              editable={page.editable}
              inserts={page.inserts}
              openInsertRef={page.openInsertRef}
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
              slashMentions={page.slashMentions}
              slashProviderLabel={page.slashProviderLabel}
              testID="mobile-new-thread-composer"
              typedScope={page.typedScope}
              value={page.prompt}
              voice={page.voice}
            />
          </View>
        </View>
      </KeyboardPage>
      {page.checkout && optionsOpen ? (
        <BottomSheet
          title={t("Options")}
          onClose={() => showOptions(false)}
          size="fitted"
          visible
          testID="mobile-new-thread-options-sheet"
        >
          <ListSection
            title={destination}
            footer={page.checkout.allowsWorkspaceChoice ? checkoutLabel : undefined}
          >
            <ListRow
              label={MOBILE_COPY.newCodeCheckFirst}
              detail={before}
              accessory={page.checkout.checked ? "check" : "none"}
              onPress={() => page.checkout?.onSelectChecked(!page.checkout.checked)}
              last={!page.coordinator}
              testID="mobile-new-thread-check"
            />
            {page.coordinator ? (
              <ListRow
                label={t("Start as coordinator")}
                detail={role}
                accessory={page.coordinator.enabled ? "check" : "none"}
                onPress={() => page.coordinator?.onToggle(!page.coordinator.enabled)}
                testID="mobile-new-thread-coordinator"
                last
              />
            ) : null}
          </ListSection>
        </BottomSheet>
      ) : null}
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
