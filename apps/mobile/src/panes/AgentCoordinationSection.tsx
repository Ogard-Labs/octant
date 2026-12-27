import {
  commandMobileNativeHarnessSession,
  loadMobileNativeHarnessSession,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  nativeHarnessInterventionText,
  nativeHarnessRestartsLabel,
  nativeHarnessRouteSentence,
  nativeHarnessSessionHeld,
  nativeHarnessStatusLabel,
  nativeHarnessTaskLabel,
  readableModelId,
  sessionStatsInputOf,
  threadStats,
} from "@octant/domain";
import { useCallback, useState, type ReactElement } from "react";
import { View } from "react-native";
import { useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { usePolledResource } from "../runtime/usePolledResource";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { t, tShared } from "../language/translate";

type StatKey = ReturnType<typeof threadStats>[number]["key"];

export const STAT_NAMES: Readonly<Record<StatKey, string>> = {
  turns: t("Turns"),
  input: t("Input"),
  output: t("Output"),
  reasoning: t("Thinking"),
  cache: t("Cache hit"),
  speed: t("Speed"),
  "first-token": t("First token"),
  cost: t("Cost"),
};

/** Context & usage states these for the thread, and Turns has a row of its own. */
const STATED_ELSEWHERE: ReadonlySet<StatKey> = new Set(["turns", "input", "output"]);
/** The newest routes and advisor lines; older ones are the journal's. */
const NEWEST = 5;

/**
 * How an Octant Harness session is doing: its status, the model that leads it,
 * its tasks, where its jobs ran and what its advisor said, with Pause and
 * Resume. Nothing is drawn for a thread that has no such session.
 */
export function AgentCoordinationSection(props: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly watchingOnly: boolean;
}) {
  const { colors } = useTheme();
  const { transport, threadId } = props;
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  const load = useCallback(
    () => loadMobileNativeHarnessSession({ transport, threadId }),
    [transport, threadId],
  );
  const resource = usePolledResource(load, { intervalMs: 8_000 });
  const view = resource.value;
  if (view === undefined || view === null || !("session" in view)) return null;

  const { session } = view;
  const held = nativeHarnessSessionHeld(session.status);
  const pauseOrResume = async () => {
    setBusy(true);
    try {
      const result = await commandMobileNativeHarnessSession({
        transport,
        threadId,
        kind: held ? "resume-native-harness-session" : "pause-native-harness-session",
        sessionId: String(session.id),
        expectedVersion: session.version,
        ...(session.status === "recovery-required" ? { continueInterrupted: true } : {}),
      });
      setRefusal(result.ok ? undefined : (result.message ?? MOBILE_COPY.harnessRefused));
    } catch {
      setRefusal(MOBILE_COPY.approvalSendFailed);
    } finally {
      setBusy(false);
      void resource.reload();
    }
  };

  const restarts = tShared(nativeHarnessRestartsLabel(session.cutovers));
  const rows: ReadonlyArray<(last: boolean) => ReactElement> = [
    (last) => (
      <ListRow
        key="status"
        label={MOBILE_COPY.harnessStatus}
        last={last}
        value={tShared(nativeHarnessStatusLabel(session.status))}
      />
    ),
    ...(session.detail === undefined
      ? []
      : [
          (last: boolean) => (
            <ListNote
              key="detail"
              last={last}
              text={session.detail ?? ""}
              tone={colors.textSecondary}
            />
          ),
        ]),
    (last) => (
      <ListRow
        key="model"
        label={MOBILE_COPY.harnessModel}
        last={last}
        value={readableModelId(String(session.lead.modelId))}
      />
    ),
    (last) => (
      <ListRow
        key="turns"
        label={MOBILE_COPY.harnessTurns}
        last={last}
        value={String(session.turnsRun)}
      />
    ),
    ...(restarts === undefined
      ? []
      : [
          (last: boolean) => (
            <ListRow
              key="restarts"
              label={MOBILE_COPY.harnessRestarts}
              last={last}
              value={restarts}
            />
          ),
        ]),
    ...threadStats(sessionStatsInputOf(view))
      .filter((stat) => !STATED_ELSEWHERE.has(stat.key))
      .map((stat) => (last: boolean) => (
        <ListRow
          accessibilityLabel={tShared(stat.label)}
          key={stat.key}
          label={STAT_NAMES[stat.key]}
          last={last}
          value={tShared(stat.text)}
        />
      )),
    ...(view.tasks ?? []).map((task, index) => (last: boolean) => (
      <ListNote
        key={`task:${String(index)}`}
        last={last}
        testID="mobile-pane-harness-task"
        text={`${tShared(nativeHarnessTaskLabel(task.status))}: ${task.title}`}
      />
    )),
    ...view.routes
      .slice(-NEWEST)
      .map((route, index) => (last: boolean) => (
        <ListNote
          key={`route:${String(index)}`}
          last={last}
          text={tShared(nativeHarnessRouteSentence(route))}
          tone={colors.textSecondary}
        />
      )),
    ...view.interventions
      .slice(-NEWEST)
      .map((intervention, index) => (last: boolean) => (
        <ListNote
          key={`advisor:${String(index)}`}
          last={last}
          text={MOBILE_COPY.harnessAdvisor(tShared(nativeHarnessInterventionText(intervention)))}
          tone={colors.textSecondary}
        />
      )),
    ...(props.watchingOnly
      ? []
      : [
          (last: boolean) => (
            <ListRow
              disabled={busy || resource.error !== undefined}
              icon={held ? "play-outline" : "pause-circle-outline"}
              key="pause"
              label={held ? MOBILE_COPY.harnessResume : MOBILE_COPY.harnessPause}
              last={last}
              onPress={() => void pauseOrResume()}
              testID="mobile-pane-harness-pause"
            />
          ),
        ]),
    ...(refusal === undefined
      ? []
      : [
          (last: boolean) => (
            <ListNote key="refusal" last={last} text={tShared(refusal)} tone={colors.danger} />
          ),
        ]),
  ];
  return (
    <View testID="mobile-pane-harness">
      <ListSection title={MOBILE_COPY.harnessSection}>
        {rows.map((row, index) => row(index === rows.length - 1))}
      </ListSection>
    </View>
  );
}
