import { useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, View } from "react-native";
import {
  loadMobileCanvas,
  loadMobileCanvasHistory,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { CanvasVersion } from "@octant/contracts";
import type {
  CanvasVersionHistory as History,
  CanvasVersionHistoryEntry,
} from "@octant/contracts/canvas-revision";
import { diffCanvasDefinitions } from "@octant/domain";
import { space, typography, useTheme } from "../../design-system";
import { spokenLocale, t, tShared } from "../language/translate";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { CanvasFullScreen } from "./CanvasFullScreen";

type Reading<T> =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly data: T }
  | { readonly kind: "unavailable" };

interface Props {
  readonly current: CanvasVersion;
  readonly transport: MobileRemoteTransport;
  readonly render: (version: CanvasVersion) => ReactNode;
  readonly onClose: () => void;
}

/** History is a separate reader. An old revision never enters the editor or its response state. */
export function CanvasVersionHistory(props: Props) {
  const { current, transport } = props;
  const { colors } = useTheme();
  const [history, setHistory] = useState<Reading<History>>({ kind: "loading" });
  const [entry, setEntry] = useState<CanvasVersionHistoryEntry>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setHistory({ kind: "loading" });
    void loadMobileCanvasHistory(transport, current.canvasId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted)
          setHistory(
            result.kind === "ready"
              ? { kind: "ready", data: result.history }
              : { kind: "unavailable" },
          );
      })
      .catch(() => {
        if (!controller.signal.aborted) setHistory({ kind: "unavailable" });
      });
    return () => controller.abort();
  }, [transport, current.canvasId, attempt]);
  const entries =
    history.kind === "ready"
      ? history.data.entries
          .filter((item) => item.sequence < current.sequence)
          .sort((a, b) => b.sequence - a.sequence)
      : [];
  const back = () => setEntry(undefined);
  return (
    <CanvasFullScreen
      title={entry === undefined ? t("Version history") : t`Version ${entry.sequence} · Read only`}
      onClose={props.onClose}
    >
      {entry === undefined ? (
        <ScrollView contentContainerStyle={styles.body}>
          <Text style={[styles.title, { color: colors.textStrong }]}>
            {current.definition.title}
          </Text>
          <Text style={[styles.note, { color: colors.textSecondary }]}>
            {entries.length === 0
              ? t`Version ${current.sequence}`
              : t`Viewing version ${current.sequence}. Open an earlier version to see what changed.`}
          </Text>
          {history.kind === "loading" ? (
            <ActivityIndicator color={colors.accent} />
          ) : history.kind === "unavailable" ? (
            <Unavailable
              text={t("Version history isn’t available for this connection.")}
              retry={() => retry(attempt + 1)}
            />
          ) : (
            <>
              {entries.length === 0 ? (
                <Text style={[styles.note, { color: colors.textSecondary }]}>
                  {t("No earlier versions are available.")}
                </Text>
              ) : (
                <ListSection title={t("Earlier versions")}>
                  {entries.map((item, index) => (
                    <ListRow
                      key={item.versionId}
                      icon="time-outline"
                      label={t`Version ${item.sequence} · ${item.title}`}
                      detail={new Date(item.createdAt).toLocaleString(spokenLocale(), {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                      last={index === entries.length - 1}
                      testID={`mobile-canvas-version-${item.sequence}`}
                      onPress={() => setEntry(item)}
                    />
                  ))}
                </ListSection>
              )}
              {history.data.truncated === true ? (
                <Text style={[styles.note, { color: colors.textSecondary }]}>
                  {t("Only the most recent versions are available here.")}
                </Text>
              ) : null}
            </>
          )}
        </ScrollView>
      ) : (
        <EarlierVersion {...props} entry={entry} onBack={back} />
      )}
    </CanvasFullScreen>
  );
}

function EarlierVersion({
  entry,
  transport,
  current,
  onBack,
  render,
}: Props & { readonly entry: CanvasVersionHistoryEntry; readonly onBack: () => void }) {
  const { colors } = useTheme();
  const [snapshot, setSnapshot] = useState<Reading<CanvasVersion>>({ kind: "loading" });
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setSnapshot({ kind: "loading" });
    void loadMobileCanvas(transport, current.canvasId, entry.versionId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted)
          setSnapshot(
            result.kind === "ready" && result.version.sequence === entry.sequence
              ? { kind: "ready", data: result.version }
              : { kind: "unavailable" },
          );
      })
      .catch(() => {
        if (!controller.signal.aborted) setSnapshot({ kind: "unavailable" });
      });
    return () => controller.abort();
  }, [transport, current.canvasId, entry, attempt]);
  return (
    <ScrollView contentContainerStyle={styles.body}>
      <View style={styles.back}>
        <ToolButton
          label={t("All versions")}
          onPress={onBack}
          testID="mobile-canvas-all-versions"
        />
      </View>
      {snapshot.kind === "loading" ? (
        <ActivityIndicator color={colors.accent} />
      ) : snapshot.kind === "unavailable" ? (
        <Unavailable
          text={t("This version isn’t available for this connection.")}
          retry={() => retry(attempt + 1)}
        />
      ) : (
        <>
          <Changes earlier={snapshot.data} current={current} />
          <Text accessibilityRole="header" style={[styles.title, { color: colors.textStrong }]}>
            {snapshot.data.definition.title}
          </Text>
          {render(snapshot.data)}
        </>
      )}
    </ScrollView>
  );
}

function Changes({
  earlier,
  current,
}: {
  readonly earlier: CanvasVersion;
  readonly current: CanvasVersion;
}) {
  const { colors } = useTheme();
  const diff = diffCanvasDefinitions(earlier.definition, current.definition);
  const labels = [
    ...(diff.titleChanged ? [t`Renamed to ${diff.laterTitle}`] : []),
    ...diff.blocks.map((change) => {
      const name = tShared(change.label);
      if (change.kind === "added") return t`Added · ${name}`;
      if (change.kind === "removed") return t`Removed · ${name}`;
      return t`Changed · ${name}`;
    }),
  ];
  return (
    <View style={[styles.changes, { backgroundColor: colors.surface }]}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.textStrong }]}>
        {t("What changed")}
      </Text>
      <Text
        style={[styles.note, { color: colors.textSecondary }]}
      >{t`Version ${earlier.sequence} → ${current.sequence}`}</Text>
      {labels.length === 0 ? (
        <Text style={[styles.note, { color: colors.textPrimary }]}>
          {t("The title and block contents are unchanged.")}
        </Text>
      ) : (
        labels.slice(0, 5).map((label, index) => (
          <Text style={[styles.note, { color: colors.textPrimary }]} key={index}>
            {label}
          </Text>
        ))
      )}
      {labels.length > 5 ? (
        <Text
          style={[styles.note, { color: colors.textSecondary }]}
        >{t`+${labels.length - 5} more changes`}</Text>
      ) : null}
    </View>
  );
}

function Unavailable({ text, retry }: { readonly text: string; readonly retry: () => void }) {
  const { colors } = useTheme();
  return (
    <View style={styles.back}>
      <Text style={[styles.note, { color: colors.textSecondary }]}>{text}</Text>
      <ToolButton label={t("Try again")} onPress={retry} />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { padding: space.md, gap: space.md },
  back: { alignItems: "flex-start", gap: space.sm },
  title: { ...typography.rowLabel, fontWeight: "600" },
  note: { ...typography.detail },
  changes: { padding: space.md, gap: space.xs },
});
