import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, AppState, Image, ScrollView, StyleSheet, View } from "react-native";
import { Text, TextInput } from "../ui/Text";
import {
  sendMobileProjectBrowser,
  sendMobileProjectTerminal,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  decodeCodeTerminalId,
  decodeProjectId,
  decodeThreadId,
  type CodeTerminalId,
  type ProjectBrowserView,
  type ProjectTerminalView,
  type RunningProjectShell,
} from "@octant/contracts";
import { radii, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { BottomSheet } from "../ui/BottomSheet";
import { KeyboardPage } from "../ui/KeyboardRoom";
import { ToolButton } from "../ui/ToolButton";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { projectPageAddress } from "./projectToolsPresentation";
import { TerminalScreen, type TerminalSnapshot } from "../terminal/terminalScreen";
import { TerminalView } from "../terminal/TerminalView";
import { createTerminalSender, type TerminalSender } from "../terminal/terminalSender";
import { t, tShared } from "../language/translate";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";

/**
 * The size a shell starts at before the terminal view has measured how many
 * cells fit; the view's first measure resizes it to the real screen.
 */
const PHONE_TERMINAL_COLUMNS = 60;
const PHONE_TERMINAL_ROWS = 30;
/** The largest size the host takes (`TerminalGeometry`). */
const MAX_TERMINAL_CELLS = 500;

export interface ProjectTerminalSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly transport: MobileRemoteTransport;
  readonly projectId: string;
  readonly projectName?: string | undefined;
  /** Set when opened from a folder thread so the host binds the thread's folder and posture. */
  readonly folderThreadId?: string | undefined;
  /** Optional handler to open a tapped file path from terminal output. */
  readonly onOpenFile?: ((path: string) => void) | undefined;
  /** Optional handler to revoke an active Terminal Browser grant on a checkout thread terminal. */
  readonly onRevokeBrowserGrant?: ((terminalId: string) => Promise<string | undefined>) | undefined;
  readonly pollIntervalMs?: number;
}

type TerminalState =
  | { readonly kind: "idle" }
  /** The Project has running shells: the person picks one up or opens a new one. */
  | { readonly kind: "choosing"; readonly shells: ReadonlyArray<RunningProjectShell> }
  | { readonly kind: "starting" }
  | {
      readonly kind: "open";
      readonly terminalId: CodeTerminalId;
      readonly view: ProjectTerminalView;
      /** What is typed goes to this shell, and to no shell opened after it. */
      readonly sender: TerminalSender;
    }
  | { readonly kind: "refused"; readonly message: string };

/** The shell the sheet shows: a new one, or one the person picked up. */
type ShellChoice =
  | { readonly kind: "new" }
  | { readonly kind: "pick-up"; readonly terminalId: CodeTerminalId; readonly label: string };

function shellLabel(shell: RunningProjectShell): string {
  return shell.openedFrom.kind === "here"
    ? MOBILE_COPY.projectTerminalRunningHere
    : shell.openedFrom.kind === "window"
      ? MOBILE_COPY.projectTerminalRunningAtComputer
      : MOBILE_COPY.projectTerminalRunningOn(formatScreenshotSafeLabel(shell.openedFrom.name));
}

const terminalNumber = (id: CodeTerminalId) => String(id).slice(-6);

/**
 * A shell in this Project's folder, as the paired browser's Project tools
 * open it: the shell's screen drawn from the raw output read from the host
 * (`TerminalView`), sized to the cells that fit, with the keyboard and a row
 * of the keys it lacks. When the Project already has running shells the sheet
 * lists them first, each with where it was opened, beside New terminal. The
 * host decides the folder, the posture and which shells this phone may pick
 * up. Closing the sheet leaves the shell running, opened here or picked up:
 * Stop terminal ends it, and so does revoking the phone that opened it.
 */
export function ProjectTerminalSheet(props: ProjectTerminalSheetProps) {
  const { colors } = useTheme();
  const [state, setState] = useState<TerminalState>({ kind: "idle" });
  const [snapshot, setSnapshot] = useState<TerminalSnapshot>();
  const [note, setNote] = useState<string>();
  const screen = useRef<TerminalScreen | undefined>(undefined);
  const sender = useRef<TerminalSender | undefined>(undefined);
  const size = useRef({ columns: PHONE_TERMINAL_COLUMNS, rows: PHONE_TERMINAL_ROWS });
  // Which open of the sheet a start belongs to: a shell that finishes starting
  // after the sheet closed was never shown, so it is stopped, not adopted.
  const generation = useRef(0);
  const running = useRef<CodeTerminalId | undefined>(undefined);
  const offset = useRef(0);
  // A picked-up shell's recent output is drawn first. A question a program
  // asked in it was answered long ago, so the screen's replies are dropped
  // until that output is drawn; sent, they would be typed into the shell.
  const drawingRecentOutput = useRef(false);
  const { transport, projectId, visible, folderThreadId } = props;
  const target = useMemo(
    () => ({ transport, projectId, folderThreadId }),
    [transport, projectId, folderThreadId],
  );
  const [selected, select] = useState<{
    readonly target: typeof target;
    readonly choice: ShellChoice;
  }>();
  const choice = selected?.target === target ? selected.choice : undefined;
  const [paused, setPaused] = useState<string>();
  const inputEpoch = useRef(0);
  const pause = useCallback((why: string) => {
    inputEpoch.current++;
    sender.current?.discardPending();
    setPaused(why);
  }, []);

  // Each time the sheet opens it asks which of the Project's shells are
  // running. With none to pick up (or no answer) it opens a new one at once.
  useEffect(() => {
    if (!visible) return;
    let current = true;
    void sendMobileProjectTerminal(transport, {
      kind: "list-running",
      projectId: decodeProjectId(projectId),
    })
      .then((answer) => (answer.kind === "project-shells-running" ? answer.shells : []))
      .catch((): ReadonlyArray<RunningProjectShell> => [])
      .then((shells) => {
        if (!current) return;
        if (shells.length === 0) select({ target, choice: { kind: "new" } });
        else setState({ kind: "choosing", shells });
      });
    return () => {
      current = false;
      select(undefined);
      setState({ kind: "idle" });
    };
  }, [visible, transport, projectId, target]);

  useEffect(() => {
    if (!visible || choice === undefined) return;
    const startedFor = ++generation.current;
    const project = decodeProjectId(projectId);
    const pickedUp = choice.kind === "pick-up";
    const terminalId =
      choice.kind === "pick-up"
        ? choice.terminalId
        : decodeCodeTerminalId(globalThis.crypto.randomUUID());
    // A start the person never saw open is undone. A shell that did open is
    // left running when the sheet closes, so a command outlives the sheet.
    const stop = () => {
      if (pickedUp) return;
      void sendMobileProjectTerminal(transport, {
        kind: "stop",
        projectId: project,
        terminalId,
      }).catch(() => undefined);
    };
    const opening = createTerminalSender(async (item) => {
      if (startedFor !== generation.current || running.current !== terminalId) return;
      try {
        const answer = await sendMobileProjectTerminal(
          transport,
          item.kind === "write"
            ? { kind: "write", projectId: project, terminalId, data: item.data }
            : {
                kind: "resize",
                projectId: project,
                terminalId,
                columns: item.columns,
                rows: item.rows,
              },
        );
        if (item.kind === "write" && startedFor === generation.current) {
          if (answer.kind === "project-terminal-refused") opening.discardPending();
          setNote(answer.kind === "project-terminal-refused" ? answer.message : undefined);
        }
      } catch {
        // A lost size is resent with the next change; the next read says
        // whether the shell is still there.
        if (item.kind === "write" && startedFor === generation.current) {
          setNote(MOBILE_COPY.approvalSendFailed);
          pause(MOBILE_COPY.approvalReconnecting);
        }
      }
    });
    sender.current = opening;
    // A program's questions (where is the cursor, what terminal is this) go
    // back to the shell as typed input, as a terminal's answers do.
    drawingRecentOutput.current = pickedUp;
    const opened = new TerminalScreen(size.current.columns, size.current.rows, (reply) => {
      if (running.current === terminalId && !drawingRecentOutput.current) opening.write(reply);
    });
    screen.current = opened;
    setSnapshot(opened.snapshot());
    setNote(undefined);
    setPaused(undefined);
    offset.current = 0;
    setState({ kind: "starting" });
    void (async () => {
      try {
        const startSize = size.current;
        const started = await sendMobileProjectTerminal(
          transport,
          pickedUp
            ? { kind: "attach", projectId: project, terminalId }
            : {
                kind: "start",
                projectId: project,
                terminalId,
                columns: startSize.columns,
                rows: startSize.rows,
                ...(folderThreadId === undefined
                  ? {}
                  : { folderThreadId: decodeThreadId(folderThreadId) }),
              },
        );
        if (startedFor !== generation.current) {
          stop();
          return;
        }
        if (started.kind === "project-terminal-refused") {
          setState({ kind: "refused", message: started.message });
          return;
        }
        if (
          started.kind !== "project-terminal" ||
          started.terminal.state !== "running" ||
          started.terminal.terminalId !== terminalId ||
          started.terminal.projectId !== project
        ) {
          setState({
            kind: "refused",
            message: pickedUp
              ? MOBILE_COPY.projectTerminalGone
              : MOBILE_COPY.projectTerminalDidNotStart,
          });
          return;
        }
        running.current = terminalId;
        setState({ kind: "open", terminalId, view: started.terminal, sender: opening });
        // The view measured while the shell was starting. A shell picked up
        // is told this phone's size too; the host applies it once the phone
        // types, since the shell follows whoever typed last.
        if (pickedUp || size.current !== startSize)
          opening.resize(size.current.columns, size.current.rows);
      } catch {
        // The reply was lost, not necessarily the start: stop whatever began.
        stop();
        if (startedFor === generation.current) {
          setState({ kind: "refused", message: MOBILE_COPY.projectTerminalCouldNotStart });
        }
      }
    })();
    return () => {
      generation.current += 1;
      inputEpoch.current++;
      running.current = undefined;
      opening.close();
      setState({ kind: "idle" });
    };
  }, [visible, transport, projectId, folderThreadId, choice, pause]);

  const openTerminal = state.kind === "open" ? state.terminalId : undefined;
  const shellSender = state.kind === "open" ? state.sender : undefined;
  const shellRunning = state.kind === "open" && state.view.state === "running";
  const accepting = shellRunning && paused === undefined && choice !== undefined;
  const writingAt = inputEpoch.current;
  useEffect(() => {
    if (openTerminal === undefined || !shellRunning) return;
    const project = decodeProjectId(projectId);
    let reading = false;
    let current = true;
    const read = async () => {
      if (
        !current ||
        reading ||
        (AppState?.currentState !== undefined && AppState.currentState !== "active")
      ) {
        return;
      }
      reading = true;
      const request = inputEpoch.current;
      try {
        const answer = await sendMobileProjectTerminal(transport, {
          kind: "read-output",
          projectId: project,
          terminalId: openTerminal,
          afterCharacters: offset.current,
        });
        if (!current || running.current !== openTerminal || request !== inputEpoch.current) return;
        if (answer.kind === "project-terminal-refused") {
          pause(answer.message);
          return;
        }
        if (
          answer.kind !== "project-terminal" ||
          answer.terminal.terminalId !== openTerminal ||
          answer.terminal.projectId !== project ||
          answer.terminal.uncertainty !== undefined
        ) {
          pause(MOBILE_COPY.approvalReconnecting);
          return;
        }
        setPaused(undefined);
        const received = answer.output;
        const drawn = screen.current;
        if (received !== undefined && drawn !== undefined) {
          offset.current = received.characters;
          // The reader's offset fell out of what the host keeps: start the
          // screen over from the tail it sent.
          if (received.replace) {
            drawingRecentOutput.current = true;
            drawn.reset();
          }
          drawn.write(received.text);
          drawingRecentOutput.current = false;
          setSnapshot(drawn.snapshot());
        }
        setState((current) =>
          current.kind === "open" && current.terminalId === openTerminal
            ? { ...current, view: answer.terminal }
            : current,
        );
      } catch {
        if (current && running.current === openTerminal) pause(MOBILE_COPY.approvalReconnecting);
      } finally {
        reading = false;
      }
    };
    void read();
    const timer = setInterval(() => void read(), props.pollIntervalMs ?? 700);
    const appStateSub =
      typeof AppState?.addEventListener === "function"
        ? AppState.addEventListener("change", (next) => {
            if (next === "active") void read();
            else pause(MOBILE_COPY.approvalReconnecting);
          })
        : undefined;
    return () => {
      current = false;
      clearInterval(timer);
      appStateSub?.remove();
    };
  }, [openTerminal, shellRunning, transport, projectId, props.pollIntervalMs, pause]);

  const resized = (columns: number, rows: number) => {
    size.current = {
      columns: Math.min(columns, MAX_TERMINAL_CELLS),
      rows: Math.min(rows, MAX_TERMINAL_CELLS),
    };
    const drawn = screen.current;
    if (drawn !== undefined) {
      drawn.resize(size.current.columns, size.current.rows);
      setSnapshot(drawn.snapshot());
    }
    if (running.current !== undefined)
      sender.current?.resize(size.current.columns, size.current.rows);
  };

  return (
    <BottomSheet
      onClose={props.onClose}
      size="full"
      testID="mobile-project-terminal"
      title={
        state.kind === "open" && state.view.runningProgram !== undefined
          ? `${MOBILE_COPY.projectTerminalTitle} · ${state.view.runningProgram}`
          : MOBILE_COPY.projectTerminalTitle
      }
      visible={props.visible}
    >
      <KeyboardPage style={styles.terminalBody}>
        {state.kind === "open" ? (
          <View style={styles.row} testID="mobile-project-terminal-target">
            <Text style={[mobileTypography.caption, { color: colors.textPrimary }]}>
              {t`Session ${terminalNumber(state.terminalId)}`}
            </Text>
            <Text
              numberOfLines={1}
              style={[mobileTypography.caption, { color: colors.textSecondary, flex: 1 }]}
            >
              {[
                props.projectName ? formatScreenshotSafeLabel(props.projectName) : undefined,
                choice?.kind === "pick-up" ? choice.label : MOBILE_COPY.projectTerminalRunningHere,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
        ) : (
          <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
            {MOBILE_COPY.projectToolsLifetime}
          </Text>
        )}
        {paused !== undefined && shellRunning ? (
          <Text
            accessibilityLiveRegion="polite"
            style={[mobileTypography.caption, { color: colors.textSecondary }]}
            testID="mobile-project-terminal-paused"
          >
            {t`${tShared(paused)} Input paused.`}
          </Text>
        ) : null}
        {state.kind === "starting" ? <ActivityIndicator color={colors.accent} /> : null}
        {state.kind === "choosing" ? (
          <View style={styles.choices}>
            {state.shells.map((shell) => (
              <ToolButton
                key={String(shell.terminalId)}
                label={
                  state.shells.some(
                    (other) => other !== shell && shellLabel(other) === shellLabel(shell),
                  )
                    ? `${shellLabel(shell)} · ${terminalNumber(shell.terminalId)}`
                    : shellLabel(shell)
                }
                onPress={() =>
                  select({
                    target,
                    choice: {
                      kind: "pick-up",
                      terminalId: shell.terminalId,
                      label: shellLabel(shell),
                    },
                  })
                }
                testID={`mobile-project-terminal-running-${String(shell.terminalId)}`}
              />
            ))}
            <ToolButton
              label={MOBILE_COPY.projectTerminalNew}
              onPress={() => select({ target, choice: { kind: "new" } })}
              primary
              testID="mobile-project-terminal-new"
            />
          </View>
        ) : null}
        {state.kind === "refused" ? (
          <Text
            style={[mobileTypography.body, { color: colors.textPrimary }]}
            testID="mobile-project-terminal-refused"
          >
            {tShared(state.message)}
          </Text>
        ) : null}
        {/* Drawn while the shell starts too, so it starts at the size that fits. */}
        {state.kind === "refused" || state.kind === "choosing" || snapshot === undefined ? null : (
          <TerminalView
            accepting={accepting}
            // Bound to the shell drawn now: a paste whose clipboard read
            // outlasts a close and reopen goes to that shell's closed sender,
            // never to the new shell.
            onInput={(data) => {
              if (accepting && openTerminal === running.current && inputEpoch.current === writingAt)
                shellSender?.write(data);
            }}
            onOpenFile={props.onOpenFile}
            onSize={resized}
            snapshot={snapshot}
            testID="mobile-project-terminal-output"
          />
        )}
        {state.kind === "open" && state.view.state !== "running" ? (
          <Text style={[mobileTypography.body, { color: colors.textSecondary }]}>
            {MOBILE_COPY.projectTerminalEnded}
          </Text>
        ) : null}
        {/* Closing the sheet leaves the shell running, so the sheet has its own Stop. */}
        {state.kind === "open" && shellRunning ? (
          <View style={styles.choices}>
            {props.onRevokeBrowserGrant === undefined ? null : (
              <ToolButton
                label={t("Revoke Browser access")}
                onPress={() => {
                  const picked = String(state.terminalId);
                  void props
                    .onRevokeBrowserGrant?.(picked)
                    .then((reply) =>
                      setNote(reply ?? t("Revoked Browser access for this terminal.")),
                    )
                    .catch(() => setNote(t("Could not revoke Browser access.")));
                }}
                testID="mobile-project-terminal-revoke-browser"
              />
            )}
            <ToolButton
              label={MOBILE_COPY.projectTerminalStop}
              onPress={() => {
                const picked = state.terminalId;
                void sendMobileProjectTerminal(transport, {
                  kind: "stop",
                  projectId: decodeProjectId(projectId),
                  terminalId: picked,
                })
                  .then((answer) => {
                    if (answer.kind === "project-terminal-refused") setNote(answer.message);
                    else if (answer.kind === "project-terminal")
                      setState((current) =>
                        current.kind === "open" && current.terminalId === picked
                          ? { ...current, view: answer.terminal }
                          : current,
                      );
                  })
                  .catch(() => setNote(MOBILE_COPY.approvalSendFailed));
              }}
              testID="mobile-project-terminal-stop"
            />
          </View>
        ) : null}
        {note === undefined ? null : (
          <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
            {tShared(note)}
          </Text>
        )}
      </KeyboardPage>
    </BottomSheet>
  );
}

export interface ProjectPageSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly transport: MobileRemoteTransport;
  readonly projectId: string;
}

/**
 * The device's own Private page for this Project: an address to open, the
 * page's picture, title and address as the host last saw it, Refresh, and
 * Close page. A profile page holds the person's sign-ins and stays at a
 * window on the computer; the host says so if one is asked for.
 */
export function ProjectPageSheet(props: ProjectPageSheetProps) {
  const { colors } = useTheme();
  const [address, setAddress] = useState("");
  const [view, setView] = useState<ProjectBrowserView>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();
  const { transport, projectId, visible } = props;
  // Only the newest request's reply is shown. The sheet stays mounted while
  // closed, so a reply to an Open sent before it closed, or to an earlier
  // Refresh, would otherwise land on the page opened after it.
  const latest = useRef(0);

  const send = async (command: "current" | "stop" | { readonly url: string }) => {
    const ticket = ++latest.current;
    setBusy(true);
    try {
      const project = decodeProjectId(projectId);
      const answer = await sendMobileProjectBrowser(
        transport,
        typeof command === "string"
          ? { kind: command, projectId: project }
          : { kind: "open", projectId: project, url: command.url, profile: "private" },
      );
      if (ticket !== latest.current) return;
      if (answer.kind === "project-browser-refused") {
        setNote(answer.message);
        return;
      }
      setNote(undefined);
      setView(answer.browser);
    } catch {
      if (ticket === latest.current) setNote(MOBILE_COPY.approvalSendFailed);
    } finally {
      if (ticket === latest.current) setBusy(false);
    }
  };

  useEffect(() => {
    if (!visible) return;
    setView(undefined);
    setNote(undefined);
    void send("current");
    return () => {
      // Closing, or another host or Project, makes every reply in flight obsolete.
      latest.current += 1;
      setBusy(false);
    };
    // `send` reads only what the effect names.
  }, [visible, transport, projectId]);

  const open = () => {
    const url = projectPageAddress(address);
    if (url !== undefined) void send({ url });
  };
  const page = view?.context === undefined ? undefined : view.page;

  return (
    <BottomSheet
      onClose={props.onClose}
      size="full"
      testID="mobile-project-page"
      title={MOBILE_COPY.projectPageTitle}
      visible={props.visible}
    >
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
          {MOBILE_COPY.projectPageHelp}
        </Text>
        <View style={styles.row}>
          <TextInput
            accessibilityLabel={MOBILE_COPY.projectPageAddress}
            autoCapitalize="none"
            autoCorrect={false}
            inputMode="url"
            onChangeText={setAddress}
            onSubmitEditing={open}
            placeholder={MOBILE_COPY.projectPageAddressPlaceholder}
            placeholderTextColor={colors.textSecondary}
            returnKeyType="go"
            style={[
              styles.input,
              {
                color: colors.textPrimary,
                borderColor: colors.hairlineStrong,
                backgroundColor: colors.control,
              },
            ]}
            testID="mobile-project-page-address"
            value={address}
          />
          <ToolButton
            disabled={busy || projectPageAddress(address) === undefined}
            label={MOBILE_COPY.projectPageOpen}
            onPress={open}
            primary
            testID="mobile-project-page-open"
          />
        </View>
        {busy ? <ActivityIndicator color={colors.accent} /> : null}
        {page === undefined ? null : (
          <View style={styles.page} testID="mobile-project-page-view">
            {page.title === undefined ? null : (
              <Text style={[mobileTypography.section, { color: colors.textPrimary }]}>
                {page.title}
              </Text>
            )}
            {page.url === undefined ? null : (
              <Text selectable style={[mobileTypography.caption, { color: colors.textSecondary }]}>
                {page.url}
              </Text>
            )}
            {page.screenshotDataUrl === undefined ? null : (
              <Image
                accessibilityLabel={page.title ?? MOBILE_COPY.projectPageTitle}
                resizeMode="contain"
                source={{ uri: page.screenshotDataUrl }}
                style={[
                  styles.picture,
                  { borderColor: colors.hairlineStrong, backgroundColor: colors.control },
                ]}
                testID="mobile-project-page-picture"
              />
            )}
            <View style={styles.row}>
              <ToolButton
                disabled={busy}
                label={MOBILE_COPY.projectPageRefresh}
                onPress={() => void send("current")}
                testID="mobile-project-page-refresh"
              />
              <ToolButton
                disabled={busy}
                label={MOBILE_COPY.projectPageClose}
                onPress={() => void send("stop")}
                testID="mobile-project-page-close"
              />
            </View>
          </View>
        )}
        {note === undefined ? null : (
          <Text
            style={[mobileTypography.body, { color: colors.textPrimary }]}
            testID="mobile-project-page-note"
          >
            {tShared(note)}
          </Text>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

export { ToolButton };

const styles = StyleSheet.create({
  body: { paddingHorizontal: mobileSpacing.md, gap: mobileSpacing.sm },
  terminalBody: {
    flex: 1,
    paddingHorizontal: mobileSpacing.md,
    paddingBottom: mobileSpacing.sm,
    gap: mobileSpacing.sm,
  },
  row: { flexDirection: "row", alignItems: "center", gap: mobileSpacing.xs },
  choices: { gap: mobileSpacing.sm },
  input: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: mobileSpacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
  },
  page: { gap: mobileSpacing.xs },
  picture: {
    width: "100%",
    aspectRatio: 4 / 3,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
  },
});
