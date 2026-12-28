import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type ScrollViewInstance,
} from "react-native";
import {
  carryMobileCommitChoice,
  commitMobileCodeChanges,
  draftMobileCommitMessage,
  initialMobileCommitChoice,
  isMobileBranchName,
  loadMobileCommitChanges,
  loadMobileWorkingTreeFileDiff,
  pushMobileCodeBranch,
  type MobileCommitChanges,
  type MobileCommitFile,
  type MobileRemoteTransport,
  type MobileWorkingTreeFileRead,
} from "@octant/client-runtime";
import type { CodeOperationCommand, ThreadWithCheckout } from "@octant/contracts";
import { decidesCodeEffectsByApproval } from "@octant/domain";
import { radii, space, typography, useTheme } from "../../design-system";
import { ChangedFilePager } from "../pulls/ChangedFilePager";
import { BottomSheet } from "../ui/BottomSheet";
import { EmptyPlace } from "../ui/EmptyPlace";
import { hapticSelect } from "../ui/haptics";
import { Icon } from "../ui/Icon";
import { KeyboardPage } from "../ui/KeyboardRoom";
import { ListNote, ListSection } from "../ui/NativeChrome";
import { Text, TextInput } from "../ui/Text";
import { UnifiedDiff } from "../ui/UnifiedDiff";
import { CODE_GIT_COPY as COPY } from "./codeGitCopy";
import { confirmGit, gitTarget, pushTarget } from "./gitTarget";
import {
  announceGitOutcome,
  GitNoticeCard,
  SheetButton,
  SheetFooter,
  TOUCH_TARGET,
  type GitNotice,
} from "./GitSheetParts";
import { t, tShared } from "../language/translate";

/** Rows drawn at once; a checkout can hold thousands of changes. */
const PAGE = 200;

interface CommitForm {
  readonly message: string;
  readonly onNewBranch: boolean;
  readonly branchName: string;
  /** The list the ticks were made on, and the ticks. Absent until one was read. */
  readonly list?: { readonly changes: MobileCommitChanges; readonly chosen: ReadonlySet<string> };
  /** The person ticked or wrote something, so the form is worth keeping. */
  readonly touched: boolean;
}

const EMPTY_FORM: CommitForm = { message: "", onNewBranch: false, branchName: "", touched: false };

/**
 * Forms begun and not committed, by computer and thread, so a sheet closed to
 * look at something else comes back as it was left. Only for as long as the
 * app runs.
 */
const begun = new Map<string, CommitForm>();

interface Committed {
  readonly count: number;
  readonly left: number;
  readonly branch?: string;
  readonly target?: MobileCommitChanges["push"];
  readonly pushed: boolean;
}

export interface CodeCommitSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly transport: MobileRemoteTransport;
  readonly thread: ThreadWithCheckout;
  /** The host lets this person move the checkout, so a new branch is offered. */
  readonly canMakeBranch: boolean;
  /** The host can draft a message; it has no model session on a server's checkout. */
  readonly canSuggest: boolean;
  readonly confirmOperation?:
    | ((command: CodeOperationCommand) => Promise<string | undefined>)
    | undefined;
  /** The checkout is not as the place under the sheet drew it. */
  readonly onChanged: () => void;
  /** Whether a pull request can still be opened for the branch the commit is on. */
  readonly offersPullRequest: (branch: string) => Promise<boolean>;
  readonly onCreatePullRequest: (justPushed: MobileCommitChanges["push"]) => void;
}

/**
 * Commits the files the person ticks, with their message, on the branch the
 * checkout is on or on a new one. The host decides every step on the state the
 * person was shown; when the checkout has moved, the list is read again and
 * the message and ticks stay.
 */
export function CodeCommitSheet(props: CodeCommitSheetProps) {
  const scope = JSON.stringify([props.transport.hostId, props.thread.id, props.thread.checkoutId]);
  return <CommitForCheckout key={scope} {...props} scope={scope} />;
}

function CommitForCheckout(props: CodeCommitSheetProps & { readonly scope: string }) {
  const { colors } = useTheme();
  const { confirmOperation, onChanged, thread, transport, visible } = props;
  const key = props.scope;
  const generation = useRef(0);
  const [form, setFormState] = useState<CommitForm>(() => begun.get(key) ?? EMPTY_FORM);
  const formRef = useRef(form);
  const setForm = useCallback(
    (next: CommitForm) => {
      formRef.current = next;
      if (next.touched) begun.set(key, next);
      else begun.delete(key);
      setFormState(next);
    },
    [key],
  );
  const [unread, setUnread] = useState<string | undefined>();
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState<"commit" | "suggest" | "push" | undefined>();
  const [notice, setNotice] = useState<GitNotice | undefined>();
  const [committed, setCommitted] = useState<Committed | undefined>();
  const [pullRequest, setPullRequest] = useState(false);
  const [open, setOpen] = useState<string | undefined>();
  const [shownRows, setShownRows] = useState(PAGE);
  const scroll = useRef<ScrollViewInstance>(null);

  const say = (next: GitNotice | undefined) => {
    setNotice(next);
    if (next === undefined) return;
    announceGitOutcome(next);
    scroll.current?.scrollTo({ y: 0, animated: true });
  };

  /** Puts a newer list in place, with the ticks carried over, and says what appeared. */
  const adopt = useCallback(
    (changes: MobileCommitChanges, more: Partial<CommitForm> = {}): number => {
      const current = formRef.current;
      const carried =
        current.list === undefined
          ? { chosen: initialMobileCommitChoice(changes), appeared: 0 }
          : carryMobileCommitChoice({
              before: current.list.changes,
              chosen: current.list.chosen,
              after: changes,
            });
      setForm({ ...current, ...more, list: { changes, chosen: carried.chosen } });
      setOpen((path) => (changes.files.some((file) => file.path === path) ? path : undefined));
      return carried.appeared;
    },
    [setForm],
  );

  const read = useCallback(async () => {
    const id = ++generation.current;
    setReading(true);
    // Ticks nobody made are not carried: an untouched form starts afresh.
    if (!formRef.current.touched) setForm(EMPTY_FORM);
    const answer = await loadMobileCommitChanges(transport, thread);
    if (generation.current !== id) return;
    setReading(false);
    if (answer.status !== "ready") {
      setUnread(answer.message);
      return;
    }
    setUnread(undefined);
    const before = formRef.current.list?.changes;
    const appeared = adopt(answer.value);
    if (before && before.stateToken !== answer.value.stateToken) {
      setNotice({
        tone: "quiet",
        text: [
          t("Checkout updated. Review the branch, revision and selected files again."),
          ...(appeared ? [COPY.appeared(appeared)] : []),
        ].join(" "),
      });
    } else if (appeared > 0) setNotice({ tone: "quiet", text: COPY.appeared(appeared) });
  }, [adopt, setForm, thread, transport]);

  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    if (!visible) return;
    setNotice(undefined);
    setCommitted(undefined);
    setPullRequest(false);
    setOpen(undefined);
    setShownRows(PAGE);
    void readRef.current();
    return () => {
      generation.current++;
    };
  }, [key, visible]);

  const list = form.list;
  const files = list?.changes.files ?? [];
  const chosen = list?.chosen ?? new Set<string>();
  const head = list?.changes.head;
  const branchName = form.branchName.trim();
  const canBranch = props.canMakeBranch && head?.kind !== "unborn";
  const newBranch = canBranch && form.onNewBranch;
  const summary = gitTarget(
    thread,
    head?.kind === "detached" ? undefined : head?.name,
    list?.changes.headOid,
    newBranch ? branchName : undefined,
  );
  const conflictOut = files.some((file) => file.kind === "conflict" && !chosen.has(file.path));
  const missing = reading
    ? COPY.reading
    : (unread ??
      (conflictOut
        ? COPY.conflictLeftOut
        : chosen.size === 0
          ? COPY.needsFiles
          : form.message.trim() === ""
            ? COPY.needsMessage
            : newBranch && branchName === ""
              ? COPY.needsBranch
              : newBranch && !isMobileBranchName(branchName)
                ? COPY.newBranchInvalid
                : undefined));

  const choose = (paths: ReadonlySet<string>) => {
    if (list === undefined) return;
    hapticSelect();
    setForm({ ...formRef.current, touched: true, list: { ...list, chosen: paths } });
  };
  const toggle = (path: string) => {
    const next = new Set(chosen);
    if (!next.delete(path)) next.add(path);
    choose(next);
  };
  const everyFile = initialMobileCommitChoice({ files });
  const allIncluded = everyFile.size > 0 && [...everyFile].every((path) => chosen.has(path));

  const commit = async () => {
    if (busy !== undefined || list === undefined || missing !== undefined) return;
    setBusy("commit");
    setNotice(undefined);
    const outcome = await commitMobileCodeChanges({
      transport,
      thread,
      changes: list.changes,
      chosen: list.chosen,
      message: form.message.trim(),
      ...(newBranch ? { newBranch: branchName } : {}),
      ...confirmGit(confirmOperation, summary),
    });
    setBusy(undefined);
    if (outcome.status === "committed" || outcome.branchMade !== undefined) onChanged();
    // The branch exists now, so the next try commits on it instead of making it again.
    const madeBranch =
      outcome.branchMade === undefined ? {} : { onNewBranch: false, branchName: "" };
    if (outcome.status === "committed") {
      const count = list.chosen.size;
      const target = outcome.changes?.push;
      setCommitted({
        count,
        left: outcome.changes?.files.length ?? 0,
        pushed: false,
        ...(outcome.branch === undefined ? {} : { branch: outcome.branch }),
        ...(target && target.branch === outcome.branch ? { target } : {}),
      });
      setForm(EMPTY_FORM);
      say({ tone: "done", text: COPY.committed(count, outcome.branch) });
      if (outcome.branch !== undefined) {
        setPullRequest(await props.offersPullRequest(outcome.branch).catch(() => false));
      }
      return;
    }
    const made = outcome.branchMade === undefined ? [] : [COPY.branchMade(outcome.branchMade)];
    if (outcome.status === "changed") {
      const appeared = adopt(outcome.changes, { touched: true, ...madeBranch });
      say({
        tone: "failed",
        text: [
          COPY.changedMeanwhile,
          ...made,
          ...(appeared > 0 ? [COPY.appeared(appeared)] : []),
          COPY.lookAgain,
        ].join(" "),
      });
      return;
    }
    if (outcome.changes !== undefined) adopt(outcome.changes, { touched: true, ...madeBranch });
    else setForm({ ...formRef.current, ...madeBranch });
    say({
      tone: outcome.reason === "cancelled" ? "quiet" : "failed",
      text: [COPY.commitRefusal(outcome), ...made].join(" "),
    });
  };

  const suggest = async () => {
    if (busy !== undefined || list === undefined || chosen.size === 0 || reading || unread) return;
    setBusy("suggest");
    setNotice(undefined);
    const outcome = await draftMobileCommitMessage({
      transport,
      thread,
      changes: list.changes,
      chosen: list.chosen,
      ...confirmGit(
        confirmOperation,
        gitTarget(thread, head?.kind === "detached" ? undefined : head?.name, list.changes.headOid),
      ),
    });
    setBusy(undefined);
    if (outcome.status === "drafted") {
      adopt(outcome.changes, { touched: true, message: outcome.message });
      return;
    }
    const appeared = outcome.changes === undefined ? 0 : adopt(outcome.changes, { touched: true });
    say(
      outcome.status === "no-draft"
        ? { tone: "failed", text: COPY.noDraft }
        : outcome.status === "changed"
          ? {
              tone: "failed",
              text: [
                COPY.changedMeanwhile,
                ...(appeared > 0 ? [COPY.appeared(appeared)] : []),
              ].join(" "),
            }
          : {
              tone: outcome.reason === "cancelled" ? "quiet" : "failed",
              text: COPY.commitRefusal(outcome),
            },
    );
  };

  const push = async () => {
    if (busy !== undefined || !committed?.target) return;
    setBusy("push");
    setNotice(undefined);
    const outcome = await pushMobileCodeBranch({
      transport,
      thread,
      shownTarget: committed.target,
      ...confirmGit(confirmOperation, pushTarget(thread, committed.target)),
    });
    setBusy(undefined);
    if (outcome.status === "pushed") {
      onChanged();
      setCommitted({ ...committed, pushed: true });
      say({ tone: "done", text: COPY.pushed(outcome.branch, outcome.remote) });
      return;
    }
    if (outcome.reason === "changed" || outcome.reason === "branch-moved") {
      setCommitted({ ...committed, target: undefined });
      say({
        tone: "failed",
        text: t(
          "The branch or revision changed. The commit is still saved. Return to Git to review the updated push target.",
        ),
      });
      return;
    }
    say({
      tone: outcome.reason === "cancelled" ? "quiet" : "failed",
      text: COPY.pushRefusal(outcome),
    });
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        page: { flex: 1 },
        content: { paddingTop: space.sm, paddingBottom: space.lg },
        input: {
          minHeight: TOUCH_TARGET,
          paddingHorizontal: space.md,
          paddingVertical: 12,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          lineHeight: typography.body.lineHeight,
        },
        message: { minHeight: 96, textAlignVertical: "top" },
        choice: {
          minHeight: TOUCH_TARGET + 4,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingHorizontal: space.md,
          paddingVertical: space.xs,
        },
        divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
        words: { flex: 1, gap: 1 },
        label: {
          color: colors.textPrimary,
          fontSize: typography.rowLabel.fontSize,
          lineHeight: typography.rowLabel.lineHeight,
        },
        detail: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          lineHeight: typography.detail.lineHeight,
        },
        branchInput: {
          marginHorizontal: space.md,
          marginBottom: space.md,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.instrumentWell,
        },
        more: { minHeight: TOUCH_TARGET, alignItems: "center", justifyContent: "center" },
        moreText: { color: colors.accent, fontSize: typography.detail.fontSize },
      }),
    [colors],
  );

  const opened = files.find((file) => file.path === open);
  const asks = decidesCodeEffectsByApproval(thread.executionPolicy);

  const radio = (input: {
    readonly checked: boolean;
    readonly label: string;
    readonly detail?: string;
    readonly divided?: boolean;
    readonly onPress: () => void;
    readonly testID: string;
  }) => (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: input.checked, disabled: busy !== undefined }}
      disabled={busy !== undefined}
      onPress={input.onPress}
      style={[styles.choice, input.divided === true ? styles.divided : null]}
      testID={input.testID}
    >
      <View style={styles.words}>
        <Text style={styles.label}>{input.label}</Text>
        {input.detail === undefined ? null : (
          <Text style={styles.detail}>{tShared(input.detail)}</Text>
        )}
      </View>
      {input.checked ? <Icon color={colors.accent} name="checkmark" size={20} /> : null}
    </Pressable>
  );

  const body = () => {
    if (committed !== undefined) {
      return (
        <View style={styles.page} testID="mobile-commit-done">
          <ScrollView contentContainerStyle={styles.content} ref={scroll}>
            {notice === undefined ? null : (
              <GitNoticeCard notice={notice} testID="mobile-commit-notice" />
            )}
            <ListSection>
              {committed.left === 0 ? null : (
                <ListNote last={committed.pushed} text={COPY.leftOver(committed.left)} />
              )}
              {committed.pushed ? (
                committed.left === 0 ? (
                  <ListNote last text={COPY.nothingToCommit} />
                ) : null
              ) : (
                <ListNote last text={COPY.notPushedYet} />
              )}
            </ListSection>
          </ScrollView>
          <SheetFooter
            note={
              committed.pushed || committed.target === undefined
                ? undefined
                : pushTarget(thread, committed.target)
            }
          >
            {committed.pushed ||
            committed.branch === undefined ||
            committed.target === undefined ? null : (
              <SheetButton
                busy={busy === "push"}
                label={busy === "push" ? COPY.pushing : COPY.push(committed.target.remote)}
                onPress={() => void push()}
                testID="mobile-commit-push"
              />
            )}
            {pullRequest && committed.target !== undefined ? (
              <SheetButton
                disabled={busy !== undefined}
                label={COPY.createPullRequest}
                look={committed.pushed ? "proceed" : "quiet"}
                onPress={() =>
                  props.onCreatePullRequest(committed.pushed ? committed.target : undefined)
                }
                testID="mobile-commit-create-pr"
              />
            ) : null}
            <SheetButton
              disabled={busy !== undefined}
              label={COPY.done}
              look="quiet"
              onPress={props.onClose}
              testID="mobile-commit-close"
            />
          </SheetFooter>
        </View>
      );
    }
    if (list === undefined) {
      return unread === undefined || reading ? (
        <ActivityIndicator
          accessibilityLabel={COPY.reading}
          color={colors.accent}
          style={{ marginVertical: space.lg }}
        />
      ) : (
        <EmptyPlace
          actions={[
            { label: COPY.readAgain, onPress: () => void read(), testID: "mobile-commit-reread" },
          ]}
          icon="alert-circle-outline"
          text={unread}
        />
      );
    }
    if (opened !== undefined) {
      return (
        <CommitFileDiff
          file={opened}
          files={files.filter(hasDiff)}
          onBack={() => setOpen(undefined)}
          onOpen={setOpen}
          stateToken={list.changes.stateToken}
          thread={thread}
          transport={transport}
        />
      );
    }
    if (files.length === 0 && !form.touched) {
      return (
        <View style={styles.page}>
          {notice === undefined ? null : (
            <GitNoticeCard notice={notice} testID="mobile-commit-notice" />
          )}
          <EmptyPlace
            actions={[
              { label: COPY.readAgain, onPress: () => void read(), testID: "mobile-commit-reread" },
            ]}
            icon="checkmark-circle-outline"
            text={COPY.nothingToCommit}
          />
        </View>
      );
    }
    return (
      <KeyboardPage style={styles.page}>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          ref={scroll}
          style={styles.page}
        >
          {notice === undefined ? null : (
            <GitNoticeCard notice={notice} testID="mobile-commit-notice" />
          )}
          {unread ? (
            <SheetButton
              label={COPY.readAgain}
              disabled={reading}
              onPress={() => void read()}
              testID="mobile-commit-reread"
            />
          ) : null}
          <ListSection
            footer={asks ? COPY.asksFirst : props.canSuggest ? COPY.suggestNote : undefined}
            title={COPY.messageLabel}
          >
            <TextInput
              accessibilityLabel={COPY.messageLabel}
              editable={busy === undefined}
              multiline
              onChangeText={(message) => setForm({ ...formRef.current, touched: true, message })}
              placeholder={COPY.messagePlaceholder}
              placeholderTextColor={colors.textTertiary}
              style={[styles.input, styles.message]}
              testID="mobile-commit-message"
              value={form.message}
            />
            {props.canSuggest ? (
              <Pressable
                accessibilityLabel={COPY.suggestLabel}
                accessibilityRole="button"
                accessibilityState={{
                  disabled:
                    busy !== undefined || chosen.size === 0 || reading || unread !== undefined,
                  busy: busy === "suggest",
                }}
                disabled={
                  busy !== undefined || chosen.size === 0 || reading || unread !== undefined
                }
                onPress={() => void suggest()}
                style={[
                  styles.choice,
                  styles.divided,
                  chosen.size === 0 ? { opacity: 0.45 } : null,
                ]}
                testID="mobile-commit-suggest"
              >
                {busy === "suggest" ? (
                  <ActivityIndicator color={colors.accent} size="small" />
                ) : (
                  <Icon color={colors.accent} name="sparkles-outline" size={20} />
                )}
                <Text style={[styles.label, { color: colors.accent }]}>
                  {busy === "suggest" ? COPY.drafting : COPY.suggest}
                </Text>
              </Pressable>
            ) : null}
          </ListSection>
          <ListSection title={COPY.branchLabel}>
            {canBranch ? (
              <View accessibilityLabel={COPY.branchLabel} accessibilityRole="radiogroup">
                {radio({
                  checked: !newBranch,
                  label: head?.kind === "branch" ? COPY.onBranch(head.name) : COPY.detached,
                  onPress: () => setForm({ ...formRef.current, onNewBranch: false }),
                  testID: "mobile-commit-current-branch",
                })}
                {radio({
                  checked: newBranch,
                  label: COPY.onNewBranch,
                  detail: COPY.onNewBranchDetail,
                  divided: true,
                  onPress: () => setForm({ ...formRef.current, touched: true, onNewBranch: true }),
                  testID: "mobile-commit-new-branch",
                })}
                {newBranch ? (
                  <TextInput
                    accessibilityLabel={COPY.newBranchLabel}
                    autoCapitalize="none"
                    autoComplete="off"
                    autoCorrect={false}
                    editable={busy === undefined}
                    onChangeText={(name) =>
                      setForm({ ...formRef.current, touched: true, branchName: name })
                    }
                    placeholder={COPY.newBranchPlaceholder}
                    placeholderTextColor={colors.textTertiary}
                    spellCheck={false}
                    style={[styles.input, styles.branchInput]}
                    testID="mobile-commit-branch-name"
                    value={form.branchName}
                  />
                ) : null}
              </View>
            ) : (
              <ListNote
                last
                text={
                  head === undefined || head.kind === "detached"
                    ? COPY.detached
                    : COPY.onBranch(head.name)
                }
              />
            )}
          </ListSection>
          <ListSection
            action={{
              label: allIncluded ? COPY.leaveAllOut : COPY.includeAll,
              onPress: () => {
                if (busy === undefined)
                  choose(allIncluded ? new Set() : new Set([...chosen, ...everyFile]));
              },
              testID: "mobile-commit-toggle-all",
            }}
            footer={COPY.included(chosen.size)}
            title={COPY.uncommitted(files.length)}
          >
            {files.slice(0, shownRows).map((file, index) => (
              <CommitFileRow
                checked={chosen.has(file.path)}
                disabled={busy !== undefined}
                divided={index > 0}
                file={file}
                key={file.path}
                onOpen={hasDiff(file) ? () => setOpen(file.path) : undefined}
                onToggle={() => toggle(file.path)}
                testID={`mobile-commit-file-${String(index)}`}
              />
            ))}
            {files.length > shownRows ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setShownRows((rows) => rows + PAGE)}
                style={[styles.more, styles.divided]}
                testID="mobile-commit-more"
              >
                <Text style={styles.moreText}>
                  {COPY.showMore(Math.min(PAGE, files.length - shownRows))}
                </Text>
              </Pressable>
            ) : null}
          </ListSection>
        </ScrollView>
        <SheetFooter note={busy === undefined && missing ? [summary, missing].join("\n") : summary}>
          <SheetButton
            busy={busy === "commit"}
            disabled={busy !== undefined || missing !== undefined}
            label={busy === "commit" ? COPY.committing : COPY.commitButton(chosen.size)}
            onPress={() => void commit()}
            testID="mobile-commit-submit"
          />
        </SheetFooter>
      </KeyboardPage>
    );
  };

  return (
    <BottomSheet
      dismissible={busy === undefined}
      onClose={props.onClose}
      size="full"
      testID="mobile-commit-sheet"
      title={COPY.commitTitle}
      visible={visible}
    >
      {body()}
    </BottomSheet>
  );
}

/** Git shows no lines for a file it does not track yet. */
function hasDiff(file: MobileCommitFile): boolean {
  return !file.untracked;
}

/** One changed file: its tick on the leading edge, and its name, which opens the diff. */
function CommitFileRow(props: {
  readonly file: MobileCommitFile;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly divided: boolean;
  readonly onToggle: () => void;
  readonly onOpen: (() => void) | undefined;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  const { file } = props;
  const cut = file.path.lastIndexOf("/");
  const change =
    file.kind === "renamed" && file.originalPath !== undefined
      ? COPY.renamedFrom(file.originalPath)
      : COPY.change(file.kind);
  const place = cut === -1 ? change : `${change} · ${file.path.slice(0, cut)}`;
  const tone = file.kind === "conflict" ? colors.danger : colors.textSecondary;
  const words = (
    <View style={rowStyles.words}>
      <Text numberOfLines={2} style={[rowStyles.name, { color: colors.textPrimary }]}>
        {file.path.slice(cut + 1)}
      </Text>
      <Text numberOfLines={2} style={[rowStyles.place, { color: tone }]}>
        {place}
      </Text>
    </View>
  );
  const box = (
    <Icon
      color={props.checked ? colors.accent : colors.textTertiary}
      name={props.checked ? "checkbox-outline" : "square-outline"}
      size={24}
    />
  );
  const tick = {
    accessibilityLabel: COPY.rowLabel(file.path, COPY.change(file.kind)),
    accessibilityRole: "checkbox" as const,
    accessibilityState: { checked: props.checked, disabled: props.disabled },
    disabled: props.disabled,
    onPress: props.onToggle,
    testID: props.testID,
  };
  const line = props.divided
    ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline }
    : null;
  // A file with no lines to show is one target: the whole row ticks it.
  if (props.onOpen === undefined) {
    return (
      <Pressable {...tick} style={[rowStyles.row, line]}>
        <View style={rowStyles.tick}>{box}</View>
        {words}
      </Pressable>
    );
  }
  return (
    <View style={[rowStyles.row, line]}>
      <Pressable {...tick} style={rowStyles.tick}>
        {box}
      </Pressable>
      <Pressable
        accessibilityLabel={COPY.openDiff(file.path)}
        accessibilityRole="button"
        onPress={props.onOpen}
        style={rowStyles.open}
        testID={`${props.testID}-open`}
      >
        {words}
        <Icon color={colors.textTertiary} name="chevron-forward" size={17} />
      </Pressable>
    </View>
  );
}

const rowStyles = StyleSheet.create({
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", paddingRight: space.md },
  tick: { width: 56, minHeight: 56, alignItems: "center", justifyContent: "center" },
  open: { flex: 1, minHeight: 56, flexDirection: "row", alignItems: "center", gap: space.sm },
  words: { flex: 1, paddingVertical: 6, gap: 1 },
  name: { fontSize: typography.rowLabel.fontSize, lineHeight: typography.rowLabel.lineHeight },
  place: { fontSize: typography.detail.fontSize, lineHeight: typography.detail.lineHeight },
});

/** One file's changes, read when it is opened, with steps to the files beside it. */
function CommitFileDiff(props: {
  readonly file: MobileCommitFile;
  readonly files: ReadonlyArray<MobileCommitFile>;
  readonly stateToken: string;
  readonly thread: ThreadWithCheckout;
  readonly transport: MobileRemoteTransport;
  readonly onOpen: (path: string) => void;
  readonly onBack: () => void;
}) {
  const { colors } = useTheme();
  const { file, stateToken, thread, transport } = props;
  const at = `${stateToken}:${file.path}`;
  const [answer, setAnswer] = useState<
    { readonly at: string; readonly read: MobileWorkingTreeFileRead } | undefined
  >();
  useEffect(() => {
    let current = true;
    void loadMobileWorkingTreeFileDiff(
      transport,
      { threadId: String(thread.id), checkoutId: String(thread.checkoutId) },
      file.originalPath === undefined ? [file.path] : [file.originalPath, file.path],
    ).then((read) => {
      if (current) setAnswer({ at, read });
    });
    return () => {
      current = false;
    };
  }, [at, file.originalPath, file.path, thread.checkoutId, thread.id, transport]);
  // A step to another file hides the previous answer at once.
  const read = answer?.at === at ? answer.read : undefined;
  return (
    <ChangedFilePager
      backLabel={COPY.allFiles}
      backTestID="mobile-commit-diff-back"
      files={props.files}
      onBack={props.onBack}
      onOpen={props.onOpen}
      path={file.path}
      style={{ flex: 1 }}
      testID="mobile-commit-diff"
    >
      {read === undefined ? (
        <ActivityIndicator color={colors.accent} style={{ marginVertical: space.lg }} />
      ) : read.status === "update-required" ? (
        <ListNote last text={COPY.diffUpdate} />
      ) : read.status !== "ready" ? (
        <ListNote last text={tShared(read.message)} tone={colors.textSecondary} />
      ) : read.value.file.binary ? (
        <ListNote last text={COPY.binary} />
      ) : (
        <>
          {read.value.truncated ? <ListNote last text={COPY.diffCut} /> : null}
          <UnifiedDiff file={read.value.file} key={file.path} />
        </>
      )}
    </ChangedFilePager>
  );
}
