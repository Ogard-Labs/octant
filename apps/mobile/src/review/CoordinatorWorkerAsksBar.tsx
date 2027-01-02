import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  mobileWaitingAskLine,
  readMobilePendingAsks,
  type MobileInboxRow,
  type MobileRemoteTransport,
  type MobileWaitingAsk,
} from "@octant/client-runtime";
import { WORKER_STATE_PRESENTATION } from "@octant/theme/work-presentation";
import { useTheme } from "../../design-system/theme";
import { radii, space, typography } from "../../design-system/tokens";
import type { BiometricAuthenticator } from "../security/BiometricGate";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { CodeApprovalCards } from "../surfaces/CodeApprovalCards";
import { PendingQuestionCards } from "../surfaces/PendingQuestionCards";
import { WorkRequestCards } from "../surfaces/WorkRequestCards";
import { FootCard } from "../ui/FootCard";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import { t, tShared } from "../language/translate";

/**
 * Protected secret, sign-in, unsupported, or originating-worker-only asks stay
 * on the worker's own protected surface so secrets never enter coordinator
 * views. Classified strictly from typed host facts, never English text checks.
 */
export function isProtectedWorkerAsk(ask: MobileWaitingAsk | undefined): boolean {
  if (ask === undefined) return false;
  return ask.secret === true || ask.protectedKind !== undefined || ask.requiresHostHandOff === true;
}

interface WaitingWorkerRequest {
  readonly key: string;
  readonly worker: MobileInboxRow;
  readonly ask: MobileWaitingAsk;
}

function requestIdentity(ask: MobileWaitingAsk, index: number): string {
  const base = ask.requestId ?? ask.reviewId ?? `ask-${String(index)}`;
  return ask.requestedAt === undefined ? base : `${base}:${ask.requestedAt}`;
}

function waitingAskSignature(ask: MobileWaitingAsk): string {
  return [
    ask.requestId ?? "",
    ask.reviewId ?? "",
    ask.askKind ?? "",
    ask.requestedAt ?? "",
    ask.label,
    ask.text ?? "",
    ask.question === true ? "q" : "",
    ask.decision === true ? "d" : "",
    ask.urgent === true ? "u" : "",
    ask.secret === true ? "s" : "",
    ask.protectedKind ?? "",
    ask.requiresHostHandOff === true ? "h" : "",
  ].join(":");
}

interface LiveAsksSnapshot {
  readonly signature: string;
  readonly byThread: ReadonlyMap<string, ReadonlyArray<MobileWaitingAsk>>;
  readonly authoritativeEmpty: boolean;
}

/**
 * Surfaces waiting child workers on a coordinator thread — presenting one
 * individual pending worker request at a time with inline answer controls
 * (reusing existing mobile approval and question cards via the worker's own
 * request and device identity, keeping the coordinator agent out of approvals),
 * plus a "Worker of …" or "Directed by …" jump strip on a thread it directs.
 */
export function CoordinatorWorkerAsksBar(props: {
  readonly selected: MobileInboxRow;
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly onOpenThread: (row: MobileInboxRow) => void;
  /** Authorized transport to answer worker requests inline; absent keeps open-worker links only. */
  readonly transport?: MobileRemoteTransport | undefined;
  readonly actsAsHostPerson?: boolean | undefined;
  readonly watchingOnly?: boolean | undefined;
  readonly offline?: boolean | undefined;
  readonly authenticator?: BiometricAuthenticator | undefined;
  /** Called when an inline worker request resolves so Inbox, Needs you, and rows stay in sync. */
  readonly onAnswered?: (() => void) | undefined;
}) {
  const { colors } = useTheme();
  const [showAllWorkers, setShowAllWorkers] = useState(false);
  const [selectedRequestKey, setSelectedRequestKey] = useState<string>();
  const [liveAsksSnapshot, setLiveAsksSnapshot] = useState<LiveAsksSnapshot>();
  const lastIndexRef = useRef(0);
  const reloadGenerationRef = useRef(0);

  const directorId = props.selected.coordinatorThreadId ?? props.selected.directorThreadId;
  const parentCoordinator = useMemo(() => {
    if (directorId === undefined) return undefined;
    return props.rows.find(
      (row) =>
        row.hostId === props.selected.hostId &&
        row.mode === props.selected.mode &&
        row.threadId === directorId,
    );
  }, [props.rows, directorId, props.selected.hostId, props.selected.mode]);

  const childWorkers = useMemo(() => {
    if (props.selected.coordinator !== true) return [];
    return props.rows.filter(
      (row) =>
        row.hostId === props.selected.hostId &&
        row.mode === props.selected.mode &&
        (row.coordinatorThreadId ?? row.directorThreadId) === props.selected.threadId,
    );
  }, [
    props.rows,
    props.selected.coordinator,
    props.selected.hostId,
    props.selected.mode,
    props.selected.threadId,
  ]);

  const childWorkerInboxSignature = useMemo(
    () =>
      childWorkers
        .map((worker) => {
          const asks =
            worker.waitingAsks !== undefined && worker.waitingAsks.length > 0
              ? worker.waitingAsks.map(waitingAskSignature).join(",")
              : worker.waitingAsk !== undefined
                ? waitingAskSignature(worker.waitingAsk)
                : "";
          return [
            worker.hostId,
            worker.mode,
            worker.threadId,
            worker.live ?? "",
            worker.awaitingKind ?? "",
            worker.freshness,
            worker.waitingSince ?? "",
            worker.completedAt ?? "",
            String(worker.waitingAsks?.length ?? (worker.waitingAsk === undefined ? 0 : 1)),
            asks,
          ].join("~");
        })
        .join("|"),
    [childWorkers],
  );

  const reloadPendingAsks = useCallback(
    async (options?: { readonly afterAnswer?: boolean }) => {
      if (
        props.transport === undefined ||
        props.offline === true ||
        childWorkerInboxSignature === ""
      ) {
        return;
      }
      const signature = childWorkerInboxSignature;
      const generation = ++reloadGenerationRef.current;
      try {
        const asks = await readMobilePendingAsks(props.transport);
        if (reloadGenerationRef.current === generation) {
          setLiveAsksSnapshot({
            signature,
            byThread: asks,
            authoritativeEmpty: options?.afterAnswer === true,
          });
        }
      } catch {
        // Never keep an older signature's cached snapshot overriding fresher inbox rows.
        if (reloadGenerationRef.current === generation) {
          setLiveAsksSnapshot((current) =>
            current?.signature === signature ? current : undefined,
          );
        }
      }
    },
    [childWorkerInboxSignature, props.offline, props.transport],
  );

  useEffect(() => {
    setLiveAsksSnapshot((current) =>
      current?.signature === childWorkerInboxSignature ? current : undefined,
    );
    void reloadPendingAsks({ afterAnswer: false });
  }, [childWorkerInboxSignature, reloadPendingAsks]);

  const handleSettled = useCallback(() => {
    void reloadPendingAsks({ afterAnswer: true });
    props.onAnswered?.();
  }, [props.onAnswered, reloadPendingAsks]);

  const activeLiveSnapshot =
    liveAsksSnapshot?.signature === childWorkerInboxSignature ? liveAsksSnapshot : undefined;

  const waitingRequests = useMemo<ReadonlyArray<WaitingWorkerRequest>>(() => {
    const items: WaitingWorkerRequest[] = [];
    for (const worker of childWorkers) {
      const threadKey = `${worker.mode}:${worker.threadId}`;
      const liveAsks = activeLiveSnapshot?.byThread.get(threadKey);
      let asks: ReadonlyArray<MobileWaitingAsk>;
      if (liveAsks !== undefined && liveAsks.length > 0) {
        asks = liveAsks;
      } else if (activeLiveSnapshot?.authoritativeEmpty === true) {
        asks = [];
      } else if (worker.waitingAsks !== undefined && worker.waitingAsks.length > 0) {
        asks = worker.waitingAsks;
      } else if (worker.waitingAsk !== undefined) {
        asks = [worker.waitingAsk];
      } else if (worker.live === "needs-input") {
        asks = [{ label: "Waiting for input", requiresHostHandOff: true }];
      } else {
        asks = [];
      }
      asks.forEach((ask, index) => {
        items.push({
          key: `${worker.hostId}:${worker.mode}:${worker.threadId}:${requestIdentity(ask, index)}`,
          worker,
          ask,
        });
      });
    }
    return items;
  }, [activeLiveSnapshot, childWorkers]);

  const waitingWorkerIds = useMemo(
    () => new Set(waitingRequests.map((item) => item.worker.threadId)),
    [waitingRequests],
  );

  if (parentCoordinator !== undefined) {
    const parentTitle = formatScreenshotSafeLabel(parentCoordinator.title);
    return (
      <View
        style={[styles.strip, { backgroundColor: colors.surface, borderColor: colors.edge }]}
        testID="mobile-worker-of-strip"
      >
        <View style={styles.stripLead}>
          <Icon color={colors.textSecondary} name="layers-outline" size={14} />
          <Text numberOfLines={1} style={[styles.stripLabel, { color: colors.textSecondary }]}>
            {props.selected.coordinatorThreadId === undefined
              ? t`Directed by ${parentTitle}`
              : t`Worker of ${parentTitle}`}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => props.onOpenThread(parentCoordinator)}
          style={[styles.jumpButton, { backgroundColor: colors.control, borderColor: colors.edge }]}
          testID="mobile-worker-open-coordinator"
        >
          <Text style={[styles.jumpLabel, { color: colors.textPrimary }]}>
            {t("Open coordinator")}
          </Text>
        </Pressable>
      </View>
    );
  }

  if (childWorkers.length === 0) return null;

  let activeIndex = 0;
  if (waitingRequests.length > 0 && selectedRequestKey !== undefined) {
    const foundIndex = waitingRequests.findIndex((item) => item.key === selectedRequestKey);
    activeIndex =
      foundIndex >= 0 ? foundIndex : Math.min(lastIndexRef.current, waitingRequests.length - 1);
  }
  lastIndexRef.current = activeIndex;
  const activeRequest = waitingRequests[activeIndex] ?? waitingRequests[0];

  const stepRequest = (delta: -1 | 1) => {
    if (waitingRequests.length < 2) return;
    const nextIndex = (activeIndex + delta + waitingRequests.length) % waitingRequests.length;
    const next = waitingRequests[nextIndex];
    if (next !== undefined) {
      lastIndexRef.current = nextIndex;
      setSelectedRequestKey(next.key);
    }
  };

  const renderInlineCardFor = (item: WaitingWorkerRequest) => {
    const { worker, ask } = item;
    const transport = props.transport;
    if (transport === undefined) return null;
    if (worker.mode === THREAD_ROUTE.checkout) {
      const isQuestion = ask.askKind === "question" || ask.question === true;
      const isApproval = ask.askKind === "approval" || (!isQuestion && ask.requestId !== undefined);
      if (isApproval) {
        return (
          <CodeApprovalCards
            actsAsHostPerson={props.actsAsHostPerson === true}
            {...(props.authenticator === undefined ? {} : { authenticator: props.authenticator })}
            key={`coord-approval:${item.key}`}
            onSettled={handleSettled}
            {...(ask.requestId === undefined ? {} : { onlyRequestId: ask.requestId })}
            threadId={worker.threadId}
            transport={transport}
            watchingOnly={props.watchingOnly === true}
          />
        );
      }
      if (isQuestion) {
        return (
          <PendingQuestionCards
            key={`coord-question:${item.key}`}
            mode={THREAD_ROUTE.checkout}
            onSettled={handleSettled}
            {...(ask.requestId === undefined ? {} : { onlyRequestId: ask.requestId })}
            threadId={worker.threadId}
            transport={transport}
            watchingOnly={props.watchingOnly === true}
          />
        );
      }
      return (
        <>
          <CodeApprovalCards
            actsAsHostPerson={props.actsAsHostPerson === true}
            {...(props.authenticator === undefined ? {} : { authenticator: props.authenticator })}
            key={`coord-approvals:${item.key}`}
            onSettled={handleSettled}
            threadId={worker.threadId}
            transport={transport}
            watchingOnly={props.watchingOnly === true}
          />
          <PendingQuestionCards
            key={`coord-questions:${item.key}`}
            mode={THREAD_ROUTE.checkout}
            onSettled={handleSettled}
            threadId={worker.threadId}
            transport={transport}
            watchingOnly={props.watchingOnly === true}
          />
        </>
      );
    }
    if (worker.mode === THREAD_ROUTE.folder && worker.projectId !== undefined) {
      return (
        <WorkRequestCards
          {...(props.authenticator === undefined ? {} : { authenticator: props.authenticator })}
          key={`coord-work-request:${item.key}`}
          onSettled={handleSettled}
          {...(ask.requestId === undefined ? {} : { onlyRequestId: ask.requestId })}
          projectId={worker.projectId}
          threadId={worker.threadId}
          transport={transport}
          watchingOnly={props.watchingOnly === true}
        />
      );
    }
    return null;
  };

  const renderWorkerRow = (
    worker: MobileInboxRow,
    inlineItem: WaitingWorkerRequest | undefined,
  ) => {
    const workerTitle = formatScreenshotSafeLabel(worker.title);
    const activeAsk = inlineItem?.ask ?? worker.waitingAsk;
    const protectedAsk = isProtectedWorkerAsk(activeAsk);
    const detail =
      activeAsk !== undefined
        ? protectedAsk
          ? tShared(activeAsk.label)
          : tShared(mobileWaitingAskLine(activeAsk))
        : tShared(
            WORKER_STATE_PRESENTATION[
              worker.live === "needs-input"
                ? "needs-you"
                : worker.live === "working"
                  ? "working"
                  : worker.completedAt !== undefined
                    ? "settled"
                    : "idle"
            ].label,
          );

    const canInline = inlineItem !== undefined && props.transport !== undefined;

    return (
      <View
        key={inlineItem?.key ?? worker.threadId}
        style={[styles.workerBlock, { borderTopColor: colors.edge }]}
        testID={`mobile-coordinator-worker-row-${worker.threadId}`}
      >
        <View style={styles.workerRow}>
          <View style={styles.workerBody}>
            <Text numberOfLines={1} style={[styles.workerTitle, { color: colors.textPrimary }]}>
              {workerTitle}
            </Text>
            <Text
              numberOfLines={2}
              style={[
                styles.workerDetail,
                {
                  color:
                    activeAsk !== undefined || worker.live === "needs-input"
                      ? colors.warning
                      : colors.textSecondary,
                },
              ]}
            >
              {tShared(detail)}
            </Text>
          </View>
          <Pressable
            accessibilityLabel={t`Open worker ${workerTitle}`}
            accessibilityRole="button"
            onPress={() => props.onOpenThread(worker)}
            style={[
              styles.jumpButton,
              { backgroundColor: colors.control, borderColor: colors.edge },
            ]}
            testID={`mobile-coordinator-open-worker-${worker.threadId}`}
          >
            <Text style={[styles.jumpLabel, { color: colors.textPrimary }]}>
              {t("Open worker")}
            </Text>
          </Pressable>
        </View>
        {!canInline ? null : props.offline === true ? (
          <Text
            style={[styles.noticeText, { color: colors.textSecondary }]}
            testID={`mobile-coordinator-worker-offline-${worker.threadId}`}
          >
            {t("Reconnect to answer this worker's request.")}
          </Text>
        ) : protectedAsk ? (
          <Text
            style={[styles.noticeText, { color: colors.textSecondary }]}
            testID={`mobile-coordinator-worker-protected-${worker.threadId}`}
          >
            {t("Open this worker to answer this protected request safely.")}
          </Text>
        ) : (
          <View
            style={styles.inlineCards}
            testID={`mobile-coordinator-worker-inline-${worker.threadId}`}
          >
            {props.watchingOnly === true ? (
              <Text
                style={[styles.noticeText, { color: colors.textSecondary }]}
                testID={`mobile-coordinator-worker-readonly-${worker.threadId}`}
              >
                {t(
                  "Read-only access on this device. Open the worker or use an authorized device to answer.",
                )}
              </Text>
            ) : null}
            {renderInlineCardFor(inlineItem)}
          </View>
        )}
      </View>
    );
  };

  return (
    <FootCard style={styles.card} testID="mobile-coordinator-workers-bar">
      <View style={styles.header}>
        <View style={styles.stripLead}>
          <Icon color={colors.textSecondary} name="people-outline" size={14} />
          <Text style={[styles.headerText, { color: colors.textSecondary }]}>
            {waitingWorkerIds.size > 0
              ? waitingWorkerIds.size === 1
                ? t`${String(waitingWorkerIds.size)} worker waiting · ${String(childWorkers.length)} total`
                : t`${String(waitingWorkerIds.size)} workers waiting · ${String(childWorkers.length)} total`
              : `${String(childWorkers.length)} ${childWorkers.length === 1 ? "worker" : "workers"}`}
          </Text>
        </View>
        <View style={styles.headerControls}>
          {!showAllWorkers && waitingRequests.length > 1 ? (
            <View style={styles.pager} testID="mobile-coordinator-ask-pager">
              <Pressable
                accessibilityLabel={t("Previous")}
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => stepRequest(-1)}
                style={[
                  styles.pagerButton,
                  { backgroundColor: colors.control, borderColor: colors.edge },
                ]}
                testID="mobile-coordinator-ask-prev"
              >
                <Icon color={colors.textPrimary} name="chevron-back" size={14} />
              </Pressable>
              <Text
                style={[styles.pagerCount, { color: colors.textSecondary }]}
                testID="mobile-coordinator-ask-position"
              >
                {t`${String(activeIndex + 1)} of ${String(waitingRequests.length)}`}
              </Text>
              <Pressable
                accessibilityLabel={t("Next")}
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => stepRequest(1)}
                style={[
                  styles.pagerButton,
                  { backgroundColor: colors.control, borderColor: colors.edge },
                ]}
                testID="mobile-coordinator-ask-next"
              >
                <Icon color={colors.textPrimary} name="chevron-forward" size={14} />
              </Pressable>
            </View>
          ) : null}
          {childWorkers.length > waitingWorkerIds.size || waitingRequests.length > 1 ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => setShowAllWorkers((value) => !value)}
              testID="mobile-coordinator-workers-toggle"
            >
              <Text style={[styles.toggleText, { color: colors.accent }]}>
                {showAllWorkers
                  ? waitingRequests.length > 0
                    ? t("Waiting only")
                    : t("Hide")
                  : t("Show all")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      {showAllWorkers
        ? childWorkers.map((worker) => renderWorkerRow(worker, undefined))
        : activeRequest === undefined
          ? null
          : renderWorkerRow(activeRequest.worker, activeRequest)}
    </FootCard>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
  },
  stripLead: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  stripLabel: {
    flexShrink: 1,
    fontSize: typography.caption.fontSize,
    fontWeight: "500",
  },
  card: {
    borderRadius: radii.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.xs,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    flexWrap: "wrap",
  },
  headerControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  headerText: {
    fontSize: typography.caption.fontSize,
    fontWeight: "600",
  },
  pager: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  pagerButton: {
    minWidth: 28,
    minHeight: 28,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  pagerCount: {
    fontSize: typography.caption.fontSize,
    fontVariant: ["tabular-nums"],
  },
  toggleText: {
    fontSize: typography.caption.fontSize,
    fontWeight: "500",
  },
  workerBlock: {
    paddingTop: space.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: space.xs,
  },
  workerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  workerBody: {
    flex: 1,
    gap: 2,
  },
  workerTitle: {
    fontSize: typography.rowLabel.fontSize,
    fontWeight: "500",
  },
  workerDetail: {
    fontSize: typography.caption.fontSize,
    lineHeight: 17,
  },
  noticeText: {
    fontSize: typography.caption.fontSize,
    lineHeight: 17,
  },
  inlineCards: {
    gap: space.xs,
  },
  jumpButton: {
    minHeight: 34,
    paddingHorizontal: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  jumpLabel: {
    fontSize: typography.caption.fontSize,
    fontWeight: "600",
  },
});
