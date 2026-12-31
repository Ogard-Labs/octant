import { changeMobileTodos, readMobileTodos } from "@octant/client-runtime/mobile-todo-client";
import type { Todo, TodoCommand, TodoListView } from "@octant/contracts/todos";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text, TextInput } from "../ui/Text";
import { MIN_TAP_TARGET } from "../ui/touchTarget";
import { Icon } from "../ui/Icon";
import { ChoicePill } from "../ui/ChoicePill";
import { STAGE_COLUMN_WIDTH } from "../navigation/columns";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { radii, useTheme } from "../../design-system";
import { MOBILE_COPY, MOBILE_SCREEN_TITLES } from "../copy";
import { UndoNotice } from "../inbox/UndoNotice";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { BottomSheet } from "../ui/BottomSheet";
import { ListRow, ListSection } from "../ui/NativeChrome";
import {
  mobileQuickAdd,
  mobileTickCommand,
  mobileTodoDetail,
  mobileTodoLinkCommand,
  mobileTodoSections,
  mobileTodoViewForRead,
  type MobileTodoQuickAddDraft,
  type MobileStartedThread,
} from "./todosPresentation";
import { PageScroll } from "../navigation/pageScroll";
import { ScreenBody } from "../navigation/ScreenBody";
import { t, tShared } from "../language/translate";

/** The host's change feed does not reach the phone; it reads while in front. */
const REREAD_MS = 30_000;

export interface TodosScreenProps {
  readonly draft: MobileTodoQuickAddDraft;
  readonly onDraftChange: (text: string) => void;
  readonly onDraftSubmitted: (draftId: string, text: string, hostId: string | undefined) => void;
  /** Opens the New thread page with the to-do in it; nothing starts until the person sends. */
  readonly onStart: (todo: Todo) => void;
  /** Threads a Start made that the list did not take, by to-do id. */
  readonly unlinked: ReadonlyMap<string, MobileStartedThread>;
  readonly onLinked: (todoId: string, thread: MobileStartedThread, linked: boolean) => void;
}

/**
 * The person's to-do list on the computer this phone is connected to: the open
 * ones, then those ticked off, with one line to add another. The computer
 * decides every change; a refusal (a list kept on another computer, a device
 * it does not let change the list) is shown as it said it.
 */
export function TodosScreen(props: TodosScreenProps) {
  const { colors, surfaceStyle } = useTheme();
  const glass = surfaceStyle === "glass";
  const { transport, hosts, inboxHostFilter, setInboxHostFilter } = useMobileSession();
  const [view, setView] = useState<TodoListView>();
  const [problem, setProblem] = useState<string>();
  const text = props.draft.text;
  const [busy, setBusy] = useState(false);
  const [actionId, setActionId] = useState<Todo["id"]>();
  const [completed, setCompleted] = useState<
    Pick<Todo, "id" | "version"> & { readonly text: string }
  >();
  const clearCompleted = useCallback(() => setCompleted(undefined), []);
  // Every answer is checked against the newest request made to the computer
  // in front: a slower read, or any reply from a computer the phone has since
  // left, is dropped rather than drawn under the new computer's name.
  const generation = useRef(0);
  const reads = useRef(0);
  const sending = useRef(false);
  const transportId = transport?.hostId;
  const selectedHostId = inboxHostFilter !== "all" ? inboxHostFilter : transportId;
  const hostName = hosts.find((host) => host.hostId === selectedHostId)?.label;
  const canSelectHost = hosts.length > 1 && !busy;

  const failureText = (reason: "unreachable" | "invalid" | "signed-out", unsaved: boolean) =>
    reason === "signed-out"
      ? MOBILE_COPY.todosSignedOut
      : unsaved
        ? MOBILE_COPY.todosUnsaved
        : MOBILE_COPY.todosUnreachable;

  // A reconnect to the same computer hands a new transport object; the list,
  // the draft and its id belong to the computer, so only a new computer resets
  // them. Requests always go through the newest transport.
  const transportRef = useRef(transport);
  transportRef.current = transport;

  const load = useCallback(async () => {
    const transport = transportRef.current;
    if (transport === undefined) return;
    const shownFor = generation.current;
    const ticket = ++reads.current;
    const result = await readMobileTodos(transport);
    if (shownFor !== generation.current || ticket !== reads.current) return;
    setView(mobileTodoViewForRead(result));
    if (result.status === "loaded") {
      setProblem(undefined);
    } else {
      setActionId(undefined);
      setCompleted(undefined);
      setProblem(
        result.status === "refused" ? result.refusal.message : failureText(result.reason, false),
      );
    }
  }, []);

  useEffect(() => {
    // Another computer is another list: nothing of the last one carries over.
    generation.current += 1;
    setView(undefined);
    setProblem(undefined);
    setBusy(false);
    setActionId(undefined);
    setCompleted(undefined);
    sending.current = false;
    void load();
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void load();
    }, REREAD_MS);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void load();
    });
    return () => {
      generation.current += 1;
      clearInterval(timer);
      subscription.remove();
    };
  }, [load, transportId]);

  const send = async (
    command: TodoCommand,
    acknowledgeDraftOnStaleSuccess = false,
  ): Promise<boolean> => {
    // A ref, not the busy state: two taps in one tick both saw busy as false.
    if (transport === undefined || view === undefined || sending.current) return false;
    sending.current = true;
    setBusy(true);
    const shownFor = generation.current;
    // A read already in flight began before this change; its answer is older.
    reads.current += 1;
    const result = await changeMobileTodos(transport, command);
    if (shownFor !== generation.current) {
      return acknowledgeDraftOnStaleSuccess && result.status === "loaded";
    }
    // A read that started while this change was in flight may have seen the
    // list before it; its answer is older than this one.
    reads.current += 1;
    sending.current = false;
    setBusy(false);
    setView(mobileTodoViewForRead(result));
    if (result.status === "loaded") {
      setProblem(undefined);
      if (command.kind === "set-todo-state") {
        const done = result.view.todos.find(
          (todo) => todo.id === command.todoId && todo.state === "done",
        );
        setCompleted(
          command.state === "done" && done
            ? { id: done.id, version: done.version, text: t("To-do completed") }
            : undefined,
        );
      }
      return true;
    }
    setActionId(undefined);
    setCompleted(undefined);
    setProblem(
      result.status === "refused" ? result.refusal.message : failureText(result.reason, true),
    );
    return false;
  };

  const add = async () => {
    if (sending.current || transport === undefined || view === undefined) return;
    const draft = mobileQuickAdd(text, props.draft.id);
    if (draft.status === "empty") return;
    if (draft.status === "too-long") {
      setProblem(MOBILE_COPY.todosTooLong);
      return;
    }
    const submitted = text;
    const submittedDraftId = props.draft.id;
    const submittedHostId = transportId;
    if (await send(draft.command, true)) {
      props.onDraftSubmitted(submittedDraftId, submitted, submittedHostId);
    }
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        shell: { flex: 1, backgroundColor: "transparent" },
        body: { paddingTop: mobileSpacing.sm, paddingBottom: mobileSpacing.xl },
        column: {
          width: "100%",
          maxWidth: STAGE_COLUMN_WIDTH,
          alignSelf: "center",
        },
        filter: { paddingHorizontal: mobileSpacing.md },
        addRow: {
          marginHorizontal: mobileSpacing.md,
          marginBottom: mobileSpacing.md,
          minHeight: 48,
          paddingLeft: 14,
          paddingRight: 8,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.edge,
          backgroundColor: glass ? colors.glassFillRegular : colors.surfaceElevatedSolid,
        },
        add: {
          flex: 1,
          minHeight: MIN_TAP_TARGET,
          color: colors.textPrimary,
          fontSize: mobileTypography.body.fontSize,
          paddingVertical: 10,
        },
        addButton: {
          minWidth: MIN_TAP_TARGET,
          minHeight: MIN_TAP_TARGET,
          alignItems: "center",
          justifyContent: "center",
        },
        addButtonPressed: { opacity: 0.6 },
        todoRow: { flexDirection: "row" },
        checkbox: {
          width: 48,
          minHeight: MIN_TAP_TARGET,
          alignItems: "center",
          justifyContent: "center",
        },
        checked: { backgroundColor: colors.controlPressed },
        title: { flex: 1 },
        todoName: {
          ...mobileTypography.rowLabel,
          color: colors.textPrimary,
          marginHorizontal: mobileSpacing.md,
          marginBottom: mobileSpacing.sm,
        },
        actions: { paddingBottom: mobileSpacing.lg },
        note: {
          ...mobileTypography.detail,
          color: colors.textSecondary,
          marginHorizontal: mobileSpacing.md,
          marginBottom: mobileSpacing.md,
        },
      }),
    [colors, glass],
  );

  const link = async (todo: Todo, thread: MobileStartedThread) => {
    if (await send(mobileTodoLinkCommand(String(todo.id), thread))) {
      props.onLinked(String(todo.id), thread, true);
      setActionId(undefined);
    }
  };

  const sections = mobileTodoSections(view?.todos ?? []);
  // The list can change on another device while the sheet or Undo is up.
  const actionTodo = view?.todos.find((todo) => todo.id === actionId && todo.state !== "dropped");
  const undoTodo =
    completed &&
    sections.done.find((todo) => todo.id === completed.id && todo.version === completed.version);
  const actionUnlinked =
    actionTodo === undefined ? undefined : props.unlinked.get(String(actionTodo.id));
  const actionDetail =
    actionTodo && mobileTodoDetail(actionTodo, { unlinked: actionUnlinked !== undefined });
  const row = (todo: Todo, last: boolean) => {
    const done = todo.state === "done";
    const open = () => setActionId(todo.id);
    return (
      <View key={todo.id} style={styles.todoRow}>
        <Pressable
          accessibilityLabel={done ? t`Open ${todo.title} again` : t`Tick off ${todo.title}`}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: done, disabled: busy }}
          aria-checked={done}
          disabled={busy}
          onPress={() => void send(mobileTickCommand(todo))}
          style={({ pressed }) => [styles.checkbox, pressed ? styles.checked : null]}
          testID={`mobile-todo-check-${todo.id}`}
        >
          <Icon
            color={done ? colors.success : colors.textSecondary}
            name={done ? "checkmark-circle" : "radio-button-off"}
            size={24}
          />
        </Pressable>
        <View style={styles.title}>
          <ListRow
            detail={mobileTodoDetail(todo, { unlinked: props.unlinked.has(String(todo.id)) })}
            disabled={busy}
            label={todo.title}
            labelTone={done ? colors.textSecondary : undefined}
            last={last}
            longPressLabel={MOBILE_COPY.todosActions}
            onLongPress={open}
            onPress={open}
            testID={`mobile-todo-${todo.id}`}
          />
        </View>
      </View>
    );
  };

  const canQuickAdd =
    transport !== undefined && view !== undefined && !busy && text.trim().length > 0;
  return (
    <ScreenBody style={styles.shell} testID="mobile-todos">
      <ScreenHeader
        subtitle={canSelectHost ? undefined : hostName}
        title={MOBILE_SCREEN_TITLES.todos}
      />
      <PageScroll contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.column}>
          {canSelectHost ? (
            <View style={styles.filter}>
              <ChoicePill
                look="filter"
                title={t("Computer")}
                options={hosts.map((host) => ({
                  id: host.hostId,
                  label: formatScreenshotSafeLabel(host.label),
                }))}
                selected={selectedHostId ?? ""}
                selectedLabel={
                  hostName ? formatScreenshotSafeLabel(hostName) : t("Computer unavailable")
                }
                onSelect={(id) => {
                  if (!sending.current && hosts.some((host) => host.hostId === id))
                    setInboxHostFilter(id);
                }}
                testID="mobile-todos-computer"
              />
            </View>
          ) : null}
          <View style={styles.addRow}>
            <Icon color={colors.textTertiary} name="add-circle-outline" size={20} />
            <TextInput
              accessibilityLabel={MOBILE_COPY.todosNew}
              editable={transport !== undefined}
              onChangeText={(next) => {
                props.onDraftChange(next);
                if (view !== undefined) setProblem(undefined);
              }}
              onSubmitEditing={() => void add()}
              placeholder={MOBILE_COPY.todosNew}
              placeholderTextColor={colors.textTertiary}
              returnKeyType="done"
              style={styles.add}
              testID="mobile-todos-add"
              value={text}
            />
            {canQuickAdd ? (
              <Pressable
                accessibilityLabel={t("Add to-do")}
                accessibilityRole="button"
                onPress={() => void add()}
                style={({ pressed }) => [
                  styles.addButton,
                  pressed ? styles.addButtonPressed : null,
                ]}
                testID="mobile-todos-add-submit"
              >
                <Icon color={colors.accent} name="arrow-up-circle" size={24} />
              </Pressable>
            ) : null}
          </View>
          {problem === undefined ? null : (
            <Text accessibilityRole="alert" style={styles.note}>
              {tShared(problem)}
            </Text>
          )}
          {transport === undefined ? (
            <Text style={styles.note}>{MOBILE_COPY.todosNoComputer}</Text>
          ) : view === undefined ? (
            problem === undefined ? (
              <Text style={styles.note}>{MOBILE_COPY.todosLoading}</Text>
            ) : null
          ) : sections.open.length + sections.done.length === 0 ? (
            <Text style={styles.note}>{MOBILE_COPY.todosEmpty}</Text>
          ) : null}
        </View>
        {transport !== undefined &&
        view !== undefined &&
        sections.open.length + sections.done.length > 0 ? (
          <>
            {sections.open.length === 0 ? null : (
              <ListSection flat testID="mobile-todos-open" title={MOBILE_COPY.todosOpen}>
                {sections.open.map((todo, index) => row(todo, index === sections.open.length - 1))}
              </ListSection>
            )}
            {sections.done.length === 0 ? null : (
              <ListSection flat testID="mobile-todos-done" title={MOBILE_COPY.todosDone}>
                {sections.done.map((todo, index) => row(todo, index === sections.done.length - 1))}
              </ListSection>
            )}
          </>
        ) : null}
      </PageScroll>
      {completed && undoTodo ? (
        <UndoNotice
          notice={completed}
          onGone={clearCompleted}
          onUndo={busy ? undefined : () => void send(mobileTickCommand(undoTodo))}
          reasons={undefined}
        />
      ) : null}
      <BottomSheet
        onClose={() => setActionId(undefined)}
        size="half"
        testID="mobile-todo-actions"
        title={actionTodo?.state === "done" ? MOBILE_COPY.todosDone : MOBILE_COPY.todosActions}
        visible={actionTodo !== undefined}
      >
        {actionTodo && (
          <ScrollView contentContainerStyle={styles.actions}>
            <Text style={styles.todoName}>{formatScreenshotSafeLabel(actionTodo.title, 280)}</Text>
            {actionDetail && <Text style={styles.note}>{actionDetail}</Text>}
            {problem === undefined ? null : <Text style={styles.note}>{tShared(problem)}</Text>}
            {actionTodo.state === "open" ? (
              <ListSection>
                <ListRow
                  accessory="none"
                  disabled={busy}
                  icon="play-outline"
                  label={MOBILE_COPY.todosStart}
                  last={actionUnlinked === undefined}
                  onPress={() => {
                    setActionId(undefined);
                    props.onStart(actionTodo);
                  }}
                  testID="mobile-todo-action-start"
                />
                {actionUnlinked === undefined ? null : (
                  <ListRow
                    accessory="none"
                    detail={MOBILE_COPY.todosNotLinked}
                    icon="link-outline"
                    label={MOBILE_COPY.todosLink}
                    last
                    onPress={busy ? undefined : () => void link(actionTodo, actionUnlinked)}
                    testID="mobile-todo-action-link"
                  />
                )}
              </ListSection>
            ) : (
              <Text style={styles.note}>{t("Use the checkbox to reopen this to-do.")}</Text>
            )}
            {actionTodo.notes !== "" && (
              <Text selectable style={styles.note}>
                {actionTodo.notes}
              </Text>
            )}
          </ScrollView>
        )}
      </BottomSheet>
    </ScreenBody>
  );
}
