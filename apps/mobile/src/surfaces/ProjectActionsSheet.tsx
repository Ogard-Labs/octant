import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, View } from "react-native";
import {
  fetchMobileProjectSummary,
  sendMobileProjectTerminal,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  decodeCodeCheckoutId,
  decodeCodeTerminalId,
  decodeThreadId,
  decodeProjectId,
  type CodeTerminalId,
  type ProjectAction,
  type ProjectTerminalResult,
} from "@octant/contracts";
import { fonts, radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { folderName } from "../panes/threadPanesPresentation";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { t, tShared } from "../language/translate";

type PreviewResult = Extract<ProjectTerminalResult, { readonly kind: "project-action-preview" }>;
type RunResult = Extract<ProjectTerminalResult, { readonly kind: "project-terminal" }>;

export interface ProjectActionsSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly transport: MobileRemoteTransport;
  readonly projectId: string;
  readonly projectName?: string | undefined;
  /** Optional initial saved actions; refreshed from the host when the sheet opens. */
  readonly initialActions?: ReadonlyArray<ProjectAction> | undefined;
  readonly checkoutThread?: { readonly threadId: string; readonly checkoutId: string } | undefined;
  readonly folderThreadId?: string | undefined;
  readonly actsAsHostPerson: boolean;
  readonly watchingOnly: boolean;
  readonly stale: boolean;
  readonly pollIntervalMs?: number | undefined;
}

const DEFAULT_POLL_MS = 1_000;
const PHONE_COLUMNS = 60;
const PHONE_ROWS = 30;

/**
 * Lists and runs a Project's saved terminal actions from the phone, strictly
 * for non-read-only host-person sessions. Always previews the host's resolved
 * action first and waits for an explicit Run tap before starting anything.
 */
export function ProjectActionsSheet(props: ProjectActionsSheetProps) {
  const {
    visible,
    onClose,
    transport,
    projectId,
    projectName,
    checkoutThread,
    folderThreadId,
    actsAsHostPerson,
    watchingOnly,
    stale,
  } = props;
  const { colors } = useTheme();
  const canRun = actsAsHostPerson && !watchingOnly && !stale;
  const pollMs = props.pollIntervalMs ?? DEFAULT_POLL_MS;

  const [loading, setLoading] = useState(false);
  const [actions, setActions] = useState<ReadonlyArray<ProjectAction>>(props.initialActions ?? []);
  const [error, setError] = useState<string>();
  const [selectedAction, setSelectedAction] = useState<ProjectAction>();
  const [preview, setPreview] = useState<PreviewResult>();
  const [run, setRun] = useState<RunResult>();
  const [terminalId, setTerminalId] = useState<CodeTerminalId>();
  const [output, setOutput] = useState("");
  const [busy, setBusy] = useState(false);
  const cursor = useRef(0);

  const resetRun = useCallback(() => {
    setSelectedAction(undefined);
    setPreview(undefined);
    setRun(undefined);
    setTerminalId(undefined);
    setOutput("");
    setError(undefined);
    cursor.current = 0;
  }, []);

  useEffect(() => {
    if (!visible) return;
    resetRun();
    if (!canRun) return;
    let active = true;
    setLoading(true);
    void fetchMobileProjectSummary(transport, projectId)
      .then((summary) => {
        if (!active) return;
        const saved =
          summary !== undefined && summary.type !== THREAD_ROUTE.text
            ? (summary.actions ?? [])
            : [];
        setActions(saved);
        setError(undefined);
      })
      .catch(() => {
        if (active && props.initialActions === undefined) {
          setError(t("Could not load saved actions for this Project."));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canRun, projectId, props.initialActions, resetRun, transport, visible]);

  const resolveThreadScope = () =>
    checkoutThread !== undefined
      ? {
          thread: {
            threadId: decodeThreadId(checkoutThread.threadId),
            checkoutId: decodeCodeCheckoutId(checkoutThread.checkoutId),
          },
        }
      : folderThreadId !== undefined
        ? { folderThreadId: decodeThreadId(folderThreadId) }
        : {};

  const handleSelectAction = async (action: ProjectAction) => {
    if (!canRun || busy) return;
    setSelectedAction(action);
    setPreview(undefined);
    setRun(undefined);
    setTerminalId(undefined);
    setOutput("");
    setError(undefined);
    cursor.current = 0;
    setBusy(true);
    try {
      const result = await sendMobileProjectTerminal(transport, {
        kind: "preview-action",
        projectId: decodeProjectId(projectId),
        actionId: action.id,
        ...resolveThreadScope(),
      });
      if (result.kind === "project-action-preview") {
        setPreview(result);
      } else {
        setError(
          result.kind === "project-terminal-refused"
            ? result.message
            : t("This action is unavailable on this computer."),
        );
      }
    } catch {
      setError(t("Could not check this action on the host."));
    } finally {
      setBusy(false);
    }
  };

  const handleStartAction = async () => {
    if (!canRun || preview === undefined || selectedAction === undefined || busy) return;
    const nextTerminalId = decodeCodeTerminalId(globalThis.crypto.randomUUID());
    setBusy(true);
    setError(undefined);
    try {
      const result = await sendMobileProjectTerminal(transport, {
        kind: "start-action",
        projectId: decodeProjectId(projectId),
        actionId: selectedAction.id,
        terminalId: nextTerminalId,
        columns: PHONE_COLUMNS,
        rows: PHONE_ROWS,
        ...(preview.action.thread === undefined ? {} : { thread: preview.action.thread }),
        ...(folderThreadId === undefined ? {} : { folderThreadId: decodeThreadId(folderThreadId) }),
        projectVersion: preview.projectVersion,
        ...(preview.action.server === undefined
          ? {}
          : { placementRevision: preview.action.server.placementRevision }),
      });
      if (result.kind === "project-terminal") {
        setTerminalId(nextTerminalId);
        setRun(result);
      } else {
        setError(
          result.kind === "project-terminal-refused"
            ? result.message
            : t("The action could not be started."),
        );
      }
    } catch {
      setError(t("Could not start the action on this computer."));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!visible || terminalId === undefined) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const result = await sendMobileProjectTerminal(
          transport,
          {
            kind: "read-output",
            projectId: decodeProjectId(projectId),
            terminalId,
            afterCharacters: cursor.current,
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (result.kind !== "project-terminal") {
          setError(
            result.kind === "project-terminal-refused"
              ? result.message
              : t("Run output is unavailable."),
          );
          return;
        }
        setRun(result);
        if (result.output !== undefined) {
          const delta = result.output;
          setOutput((current) => (delta.replace ? delta.text : `${current}${delta.text}`));
          cursor.current = delta.characters;
        }
        if (result.terminal.state === "running") {
          timer = setTimeout(() => void poll(), pollMs);
        }
      } catch {
        if (!controller.signal.aborted) {
          setError(t("Could not read action output from the host."));
        }
      }
    };
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [pollMs, projectId, terminalId, transport, visible]);

  const handleStopAction = async () => {
    if (!canRun || terminalId === undefined || busy) return;
    setBusy(true);
    try {
      const result = await sendMobileProjectTerminal(transport, {
        kind: "stop",
        projectId: decodeProjectId(projectId),
        terminalId,
      });
      if (result.kind === "project-terminal") {
        setRun(result);
      } else {
        setError(
          result.kind === "project-terminal-refused"
            ? result.message
            : t("Stopping the action was not confirmed."),
        );
      }
    } catch {
      setError(t("Stopping the action was not confirmed."));
    } finally {
      setBusy(false);
    }
  };

  const title =
    projectName === undefined
      ? MOBILE_COPY.projectActionsTitle
      : `${formatScreenshotSafeLabel(projectName)} · ${MOBILE_COPY.projectActionsTitle}`;
  const isRunning = run?.terminal.state === "running";

  return (
    <BottomSheet
      onClose={onClose}
      size="full"
      testID="mobile-project-actions-sheet"
      title={title}
      visible={visible}
    >
      <ScrollView contentContainerStyle={styles.content}>
        {!canRun ? (
          <ListSection>
            <ListNote
              last
              text={t("Only a device you paired with full access can run saved Project actions.")}
              tone={colors.textSecondary}
            />
          </ListSection>
        ) : loading ? (
          <ActivityIndicator color={colors.accent} style={styles.spinner} />
        ) : selectedAction === undefined ? (
          <ListSection title={MOBILE_COPY.projectActionsTitle}>
            {actions.length === 0 ? (
              <ListNote
                last
                text={tShared(error) ?? MOBILE_COPY.projectActionsEmpty}
                tone={error === undefined ? colors.textSecondary : colors.danger}
              />
            ) : (
              actions.map((action, index) => (
                <ListRow
                  accessory="chevron"
                  detail={action.command}
                  icon="play-outline"
                  key={String(action.id)}
                  label={formatScreenshotSafeLabel(action.name)}
                  last={index === actions.length - 1}
                  onPress={() => void handleSelectAction(action)}
                  testID={`mobile-project-action-row-${String(action.id)}`}
                />
              ))
            )}
          </ListSection>
        ) : (
          <View style={styles.detail} testID="mobile-project-action-detail">
            <Text style={[styles.heading, { color: colors.textStrong }]}>
              {formatScreenshotSafeLabel(selectedAction.name)}
            </Text>
            <View
              style={[
                styles.codeBox,
                { backgroundColor: colors.control, borderColor: colors.hairline },
              ]}
            >
              <Text style={[styles.mono, { color: colors.textPrimary }]}>
                {selectedAction.command}
              </Text>
            </View>
            {preview === undefined ? null : (
              <Text style={[styles.meta, { color: colors.textSecondary }]}>
                {[
                  folderName(preview.action.folder),
                  preview.action.branch ?? t("Project folder"),
                ].join(" · ")}
              </Text>
            )}
            {busy && preview === undefined ? (
              <Text style={[styles.meta, { color: colors.textSecondary }]}>
                {MOBILE_COPY.projectActionsReviewing}
              </Text>
            ) : null}
            {error === undefined ? null : (
              <Text
                style={[styles.meta, { color: colors.danger }]}
                testID="mobile-project-action-error"
              >
                {tShared(error)}
              </Text>
            )}
            <View style={styles.buttonRow}>
              {terminalId === undefined ? (
                <>
                  <ToolButton
                    disabled={busy || preview === undefined}
                    label={MOBILE_COPY.projectActionsRun}
                    onPress={() => void handleStartAction()}
                    primary
                    testID="mobile-project-action-run"
                  />
                  <ToolButton
                    disabled={busy}
                    label={t("Back")}
                    onPress={resetRun}
                    testID="mobile-project-action-back"
                  />
                </>
              ) : (
                <>
                  {isRunning ? (
                    <ToolButton
                      disabled={busy}
                      label={MOBILE_COPY.projectActionsStop}
                      onPress={() => void handleStopAction()}
                      primary
                      testID="mobile-project-action-stop"
                    />
                  ) : (
                    <ToolButton
                      disabled={busy}
                      label={t("Done")}
                      onPress={resetRun}
                      testID="mobile-project-action-done"
                    />
                  )}
                </>
              )}
            </View>
            {run === undefined ? null : (
              <View style={styles.outputSection}>
                <Text
                  style={[styles.meta, { color: colors.textSecondary }]}
                  testID="mobile-project-action-state"
                >
                  {isRunning
                    ? MOBILE_COPY.projectActionsRunning
                    : `${MOBILE_COPY.projectActionsFinished}${run.terminal.exitCode === undefined ? "" : t` (exit ${run.terminal.exitCode})`}`}
                </Text>
                <View
                  style={[
                    styles.codeBox,
                    { backgroundColor: colors.surfaceElevatedSolid, borderColor: colors.hairline },
                  ]}
                >
                  <Text
                    selectable
                    style={[styles.mono, { color: colors.textPrimary }]}
                    testID="mobile-project-action-output"
                  >
                    {output.length === 0 ? t("Waiting for output…") : output}
                  </Text>
                </View>
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: space.xl },
  spinner: { marginVertical: space.lg },
  detail: { paddingHorizontal: space.md, gap: space.sm },
  heading: {
    fontSize: typography.title.fontSize,
    fontWeight: typography.title.fontWeight,
  },
  meta: { fontSize: typography.detail.fontSize },
  codeBox: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    padding: space.sm,
  },
  mono: {
    fontFamily: fonts.mono,
    fontSize: typography.caption.fontSize,
    lineHeight: 18,
  },
  buttonRow: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
  outputSection: { gap: space.xs, paddingTop: space.xs },
});
