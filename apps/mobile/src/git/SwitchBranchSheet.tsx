import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import {
  loadMobileBranchChoices,
  switchMobileCodeBranch,
  type MobileBranchChoices,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { CodeOperationCommand, ThreadWithCheckout } from "@octant/contracts";
import { space, typography, useTheme } from "../../design-system";
import { BottomSheet } from "../ui/BottomSheet";
import { EmptyPlace } from "../ui/EmptyPlace";
import { fieldPaint } from "../ui/fieldPaint";
import { hapticSelect } from "../ui/haptics";
import { Icon } from "../ui/Icon";
import { KeyboardPage } from "../ui/KeyboardRoom";
import { ListNote, ListSection } from "../ui/NativeChrome";
import { Text, TextInput } from "../ui/Text";
import { CODE_GIT_COPY as COPY } from "./codeGitCopy";
import { confirmGit, gitTarget } from "./gitTarget";
import {
  announceGitOutcome,
  GitNoticeCard,
  SheetButton,
  SheetFooter,
  TOUCH_TARGET,
  type GitNotice,
} from "./GitSheetParts";
import { tShared } from "../language/translate";

/** Branches and files drawn at once; searching reaches the rest. */
const SHOWN = 100;

export interface SwitchBranchSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly transport: MobileRemoteTransport;
  readonly thread: ThreadWithCheckout;
  readonly confirmOperation?:
    | ((command: CodeOperationCommand) => Promise<string | undefined>)
    | undefined;
  readonly onSwitched: (branch: string) => void;
  readonly onCommitFirst: () => void;
}

/**
 * Moves the thread's checkout to another local branch. With uncommitted
 * changes the person first sees them and chooses to commit or to stash; a
 * checkout that moved since is read and shown again, never stashed unseen.
 */
export function SwitchBranchSheet(props: SwitchBranchSheetProps) {
  const { colors } = useTheme("sheet");
  const { thread, transport, visible } = props;
  const [choices, setChoices] = useState<MobileBranchChoices | undefined>();
  const [unread, setUnread] = useState<string | undefined>();
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState<string | undefined>();
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<GitNotice | undefined>();
  const generation = useRef(0);

  const read = useCallback(async () => {
    const mine = ++generation.current;
    const answer = await loadMobileBranchChoices(transport, thread);
    if (mine !== generation.current) return;
    if (answer.status !== "ready") {
      setChoices(undefined);
      setUnread(answer.message);
      return;
    }
    setUnread(undefined);
    setChoices(answer.value);
    setTarget((branch) =>
      answer.value.branches.some(
        (entry) => entry.name === branch && !entry.current && !entry.heldElsewhere,
      )
        ? branch
        : undefined,
    );
  }, [thread, transport]);
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    if (!visible) return;
    setChoices(undefined);
    setUnread(undefined);
    setQuery("");
    setTarget(undefined);
    setDirty(false);
    setNotice(undefined);
    void readRef.current();
    return () => {
      generation.current++;
    };
  }, [visible, thread.id, thread.checkoutId, transport.hostId]);

  const say = (next: GitNotice) => {
    setNotice(next);
    announceGitOutcome(next);
  };

  const summary = gitTarget(thread, choices?.current, choices?.headOid, target);
  const go = async (mode: "refuse" | "stash") => {
    if (busy || choices === undefined || target === undefined) return;
    // The list already shows what is in the way, so ask before sending anything.
    if (mode === "refuse" && choices.changedPaths.length > 0) {
      setNotice(undefined);
      setDirty(true);
      return;
    }
    setBusy(true);
    setNotice(undefined);
    const outcome = await switchMobileCodeBranch({
      transport,
      thread,
      branch: target,
      stateToken: choices.stateToken,
      dirty: mode,
      ...confirmGit(props.confirmOperation, summary),
    });
    if (outcome.status === "switched") {
      setBusy(false);
      announceGitOutcome({ tone: "done", text: COPY.switched(outcome.branch) });
      props.onSwitched(outcome.branch);
      return;
    }
    // Whatever stopped it, the next choice is made on what the checkout holds now.
    if (outcome.status !== "refused" || outcome.reason !== "cancelled") await read();
    setBusy(false);
    if (outcome.status === "dirty") setDirty(true);
    else if (outcome.status === "changed") {
      setDirty(mode === "stash");
      say({ tone: "failed", text: COPY.checkoutChanged });
    } else {
      setDirty(false);
      say({
        tone: outcome.reason === "cancelled" ? "quiet" : "failed",
        text: COPY.switchRefusal(outcome),
      });
    }
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        page: { flex: 1 },
        content: { paddingTop: space.sm, paddingBottom: space.lg },
        search: {
          ...fieldPaint(colors),
          minHeight: TOUCH_TARGET,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          marginHorizontal: space.md,
          paddingHorizontal: 12,
        },
        input: {
          flex: 1,
          minHeight: TOUCH_TARGET,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
        },
        row: {
          minHeight: TOUCH_TARGET + 4,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingHorizontal: space.md,
          paddingVertical: space.sm,
        },
        divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.edge },
        words: { flex: 1, gap: 1 },
        name: {
          color: colors.textPrimary,
          fontSize: typography.rowLabel.fontSize,
          lineHeight: typography.rowLabel.lineHeight,
        },
        detail: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          lineHeight: typography.detail.lineHeight,
        },
        text: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          lineHeight: 20,
          paddingHorizontal: space.md * 2,
          paddingBottom: space.md,
          width: "100%",
          maxWidth: 720,
          alignSelf: "center",
        },
      }),
    [colors],
  );

  const branches = choices?.branches ?? [];
  const needle = query.trim().toLowerCase();
  const found = branches.filter((branch) => branch.name.toLowerCase().includes(needle));
  // The branch the checkout is on leads, whatever the host's order.
  const ordered = [...found.filter((b) => b.current), ...found.filter((b) => !b.current)];
  const free = branches.some((branch) => !branch.current && !branch.heldElsewhere);

  const body = () => {
    if (choices === undefined) {
      return unread === undefined ? (
        <ActivityIndicator
          accessibilityLabel={COPY.switchReading}
          color={colors.accent}
          style={{ marginVertical: space.lg }}
        />
      ) : (
        <EmptyPlace
          actions={[
            { label: COPY.readAgain, onPress: () => void read(), testID: "mobile-switch-reread" },
          ]}
          text={unread}
        />
      );
    }
    if (dirty && target !== undefined) {
      const more = choices.changedPaths.length - SHOWN;
      return (
        <View style={styles.page} testID="mobile-switch-dirty">
          <ScrollView contentContainerStyle={styles.content} style={styles.page}>
            {notice === undefined ? null : (
              <GitNoticeCard notice={notice} testID="mobile-switch-notice" />
            )}
            <Text style={styles.text}>{COPY.dirtyBody}</Text>
            <ListSection footer={COPY.stashNote} title={COPY.dirtyTitle}>
              {choices.changedPaths.slice(0, SHOWN).map((path, index, shown) => (
                <ListNote key={path} last={index === shown.length - 1 && more <= 0} text={path} />
              ))}
              {more > 0 ? <ListNote last text={COPY.moreChanges(more)} /> : null}
            </ListSection>
          </ScrollView>
          <SheetFooter note={summary}>
            <SheetButton
              busy={busy}
              label={busy ? COPY.switching : COPY.stashAndSwitch}
              onPress={() => void go("stash")}
              testID="mobile-switch-stash"
            />
            <SheetButton
              disabled={busy}
              label={COPY.commitFirst}
              look="quiet"
              onPress={props.onCommitFirst}
              testID="mobile-switch-commit-first"
            />
            <SheetButton
              disabled={busy}
              label={COPY.back}
              look="quiet"
              onPress={() => {
                setNotice(undefined);
                setDirty(false);
              }}
              testID="mobile-switch-back"
            />
          </SheetFooter>
        </View>
      );
    }
    return (
      <KeyboardPage style={styles.page}>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          style={styles.page}
        >
          {notice === undefined ? null : (
            <GitNoticeCard notice={notice} testID="mobile-switch-notice" />
          )}
          <ListSection>
            <View style={styles.search}>
              <Icon color={colors.textTertiary} name="search" size={18} />
              <TextInput
                accessibilityLabel={COPY.search}
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={setQuery}
                placeholder={COPY.search}
                placeholderTextColor={colors.textTertiary}
                returnKeyType="search"
                style={styles.input}
                testID="mobile-switch-search"
                value={query}
              />
            </View>
          </ListSection>
          <ListSection
            footer={ordered.length > SHOWN ? COPY.moreChanges(ordered.length - SHOWN) : undefined}
            title={COPY.localBranches}
          >
            {ordered.length === 0 ? (
              <ListNote last text={COPY.noMatch} tone={colors.textSecondary} />
            ) : (
              <View accessibilityLabel={COPY.localBranches} accessibilityRole="radiogroup">
                {ordered.slice(0, SHOWN).map((branch, index) => {
                  const fixed = branch.current || branch.heldElsewhere;
                  const detail = branch.current
                    ? COPY.current
                    : branch.heldElsewhere
                      ? COPY.heldElsewhere
                      : undefined;
                  const checked = branch.name === target;
                  return (
                    <Pressable
                      accessibilityLabel={
                        detail === undefined ? branch.name : COPY.rowLabel(branch.name, detail)
                      }
                      accessibilityRole="radio"
                      accessibilityState={{ checked, disabled: fixed || busy }}
                      disabled={fixed || busy}
                      key={branch.name}
                      onPress={() => {
                        hapticSelect();
                        setTarget(branch.name);
                      }}
                      style={[
                        styles.row,
                        index > 0 ? styles.divided : null,
                        branch.heldElsewhere ? { opacity: 0.55 } : null,
                      ]}
                      testID={`mobile-switch-branch-${branch.name}`}
                    >
                      <Icon color={colors.textSecondary} name="git-branch-outline" size={18} />
                      <View style={styles.words}>
                        <Text style={styles.name}>{branch.name}</Text>
                        {detail === undefined ? null : (
                          <Text style={styles.detail}>{tShared(detail)}</Text>
                        )}
                      </View>
                      {checked ? <Icon color={colors.accent} name="checkmark" size={20} /> : null}
                    </Pressable>
                  );
                })}
              </View>
            )}
          </ListSection>
        </ScrollView>
        <SheetFooter
          note={!free ? COPY.noOtherBranch : target === undefined ? COPY.choose : summary}
        >
          {free ? (
            <SheetButton
              busy={busy}
              disabled={target === undefined}
              label={
                busy
                  ? COPY.switching
                  : target === undefined
                    ? COPY.switchTitle
                    : COPY.switchTo(target)
              }
              onPress={() => void go("refuse")}
              testID="mobile-switch-submit"
            />
          ) : null}
        </SheetFooter>
      </KeyboardPage>
    );
  };

  return (
    <BottomSheet
      dismissible={!busy}
      onClose={props.onClose}
      size="full"
      testID="mobile-switch-sheet"
      title={COPY.switchTitle}
      visible={visible}
    >
      {body()}
    </BottomSheet>
  );
}
