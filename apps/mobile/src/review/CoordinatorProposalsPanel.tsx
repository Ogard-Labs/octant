import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useEffect, useState } from "react";
import { AppState, Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { samePolledValue } from "../runtime/usePolledResource";
import {
  approveCoordinatorProposal,
  approveMobileWorkCoordinatorProposal,
  coordinatorProposalApprovalBlock,
  coordinatorProposalHasPrerequisites,
  coordinatorProposalPlace,
  coordinatorProposalResumable,
  declineCoordinatorProposal,
  declineMobileWorkCoordinatorProposal,
  loadMobileCoordinatorProposals,
  loadMobileWorkCoordinatorProposals,
  mobileCoordinatorProposalPort,
  MobileInboxFailure,
  queueCoordinatorProposal,
  resumeCoordinatorProposal,
  type MobileCoordinatorProposal,
  type MobileRemoteTransport,
  type MobileWorkCoordinatorProposal,
} from "@octant/client-runtime";
import type { ThreadWithCheckout, ThreadWithFolderGrant } from "@octant/contracts";
import { accessLevelName } from "@octant/domain/access-level-names";
import { useTheme } from "../../design-system/theme";
import { radii, space, typography } from "../../design-system/tokens";
import { AskCard, AskCardHead, AskWell } from "../surfaces/AskCard";
import { AskSlot } from "../surfaces/AskSlot";
import { t, tShared } from "../language/translate";
import { routineScopeLabel, type ThreadRoutineScope } from "./threadRoutineScope";

type CoordinatorProposalProps = { readonly scope?: ThreadRoutineScope | undefined } & (
  | {
      readonly mode?: typeof THREAD_ROUTE.checkout;
      readonly transport: MobileRemoteTransport;
      readonly thread: ThreadWithCheckout;
      /** What the host said of this session; absent or false shows no decision. */
      readonly actsAsHostPerson?: boolean;
      /** The name of a Project on this computer, for work that goes to another one. */
      readonly projectNameOf?: (projectId: string) => string | undefined;
    }
  | {
      readonly mode: typeof THREAD_ROUTE.folder;
      readonly transport: MobileRemoteTransport;
      readonly thread: ThreadWithFolderGrant;
      /** What the host said of this session; absent or false shows no decision. */
      readonly actsAsHostPerson?: boolean;
    }
);

type ProposalItem =
  | { readonly mode: typeof THREAD_ROUTE.checkout; readonly entry: MobileCoordinatorProposal }
  | { readonly mode: typeof THREAD_ROUTE.folder; readonly entry: MobileWorkCoordinatorProposal };

/**
 * A Code or Work coordinator's pending proposed workers on the phone
 * (docs/design/coordinator-threads.md#the-start-setting). A phone the host's
 * own person paired approves a worker as it was asked for, or declines it,
 * and the host journals the phone as the actor; choosing another provider,
 * checkout or level stays with the review at a window on the host. Every
 * other session sees what waits and where to approve it, since the host
 * refuses its decision. Work for another Project names it. What is on hold or
 * left behind says why it cannot be approved.
 */
export function CoordinatorProposalsPanel(props: CoordinatorProposalProps) {
  return (
    <ThreadProposals
      key={JSON.stringify([
        props.transport.hostId,
        props.mode,
        props.thread.projectId,
        props.thread.id,
      ])}
      {...props}
    />
  );
}

function ThreadProposals(props: CoordinatorProposalProps) {
  const { colors } = useTheme();
  const mode = props.mode ?? THREAD_ROUTE.checkout;
  const { transport } = props;
  const { id, projectId } = props.thread;
  const threadId = String(id);
  const [proposals, setProposals] = useState<{
    readonly transport: MobileRemoteTransport;
    readonly threadId: string;
    readonly mode: FolderBoundRoute;
    readonly entries: ReadonlyArray<ProposalItem>;
  }>();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [problem, setProblem] = useState<"failed" | "refused">();

  const decide = async (run: () => Promise<string | undefined>) => {
    setBusy(true);
    setMessage(undefined);
    try {
      setMessage(await run());
    } catch {
      setMessage(t("The decision reply was lost. Refresh before deciding again."));
    } finally {
      setBusy(false);
      setRevision((value) => value + 1);
    }
  };

  const approve = (item: ProposalItem) =>
    decide(async () => {
      if (item.mode === THREAD_ROUTE.folder && props.mode === THREAD_ROUTE.folder) {
        const approved = await approveMobileWorkCoordinatorProposal({
          transport,
          entry: item.entry,
          coordinator: props.thread,
        });
        if (approved.status !== "approved") return approved.message;
        return t("Worker approved and started.");
      }
      if (item.mode === THREAD_ROUTE.checkout && props.mode !== THREAD_ROUTE.folder) {
        // The phone has no graph, so it cannot tell whether the work a worker
        // waits for is done. Octant can. It holds the approved worker and
        // starts it once that work settles, at once when it already has.
        if (coordinatorProposalHasPrerequisites(item.entry)) {
          const queued = await queueCoordinatorProposal({
            port: mobileCoordinatorProposalPort(transport),
            entry: item.entry,
          });
          if (queued.status === "refused") return queued.message;
          return t("Worker approved. It starts when the work it waits for is done.");
        }
        const approved = await approveCoordinatorProposal({
          port: mobileCoordinatorProposalPort(transport),
          entry: item.entry,
          coordinator: props.thread,
        });
        if (approved.status !== "approved") return approved.message;
        return t("Worker approved and started.");
      }
      return t("This proposal could not be matched to the open coordinator.");
    });

  const decline = (item: ProposalItem) =>
    decide(async () => {
      if (item.mode === THREAD_ROUTE.folder) {
        const declined = await declineMobileWorkCoordinatorProposal({
          transport,
          entry: item.entry,
        });
        return declined.status === "declined" ? t("Worker declined.") : declined.message;
      }
      const declined = await declineCoordinatorProposal({
        port: mobileCoordinatorProposalPort(transport),
        entry: item.entry,
      });
      return declined.status === "declined" ? t("Worker declined.") : declined.message;
    });

  const resume = (entry: MobileCoordinatorProposal) =>
    decide(async () => {
      const resumed = await resumeCoordinatorProposal({
        port: mobileCoordinatorProposalPort(transport),
        entry,
      });
      return resumed.status === "refused"
        ? resumed.message
        : t("Resumed. The worker waits for your approval.");
    });

  useEffect(() => {
    let disposed = false;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const isActive = () =>
      AppState?.currentState === undefined || AppState.currentState === "active";
    const read = async () => {
      if (disposed || !isActive()) return;
      const run = ++generation;
      clearTimeout(timer);
      timer = undefined;
      try {
        const entries: ReadonlyArray<ProposalItem> =
          props.mode === THREAD_ROUTE.folder
            ? (
                await loadMobileWorkCoordinatorProposals(transport, {
                  id: props.thread.id,
                  projectId: props.thread.projectId,
                })
              ).map((entry) => ({ mode: THREAD_ROUTE.folder, entry }))
            : (
                await loadMobileCoordinatorProposals(transport, {
                  id: props.thread.id,
                  projectId: props.thread.projectId,
                })
              ).map((entry) => ({ mode: THREAD_ROUTE.checkout, entry }));
        if (!disposed && run === generation) {
          setProblem(undefined);
          setProposals((previous) =>
            previous?.transport === transport &&
            previous.threadId === threadId &&
            previous.mode === mode &&
            samePolledValue(previous.entries, entries)
              ? previous
              : { transport, threadId, mode, entries },
          );
        }
      } catch (error) {
        if (!disposed && run === generation) {
          if (error instanceof MobileInboxFailure && error.category === "rejected") {
            setProposals(undefined);
            setMessage(undefined);
            setProblem("refused");
          } else {
            setProblem("failed");
          }
        }
      }
      if (!disposed && run === generation && isActive()) {
        timer = setTimeout(() => void read(), 10_000);
      }
    };
    void read();
    const subscription =
      typeof AppState?.addEventListener === "function"
        ? AppState.addEventListener("change", (next) => {
            generation += 1;
            clearTimeout(timer);
            timer = undefined;
            if (next === "active") void read();
          })
        : undefined;
    return () => {
      disposed = true;
      generation += 1;
      clearTimeout(timer);
      subscription?.remove();
    };
  }, [
    transport,
    id,
    threadId,
    projectId,
    mode,
    props.mode,
    props.thread.id,
    props.thread.projectId,
    revision,
  ]);

  const entries =
    proposals?.transport === transport && proposals.threadId === threadId && proposals.mode === mode
      ? proposals.entries
      : [];
  const { scope } = props;
  const failed = problem !== undefined || scope?.connected === false;
  const canAct = !failed && props.actsAsHostPerson === true && !scope?.watchingOnly;
  const refresh = () => {
    if (scope?.connected === false) scope.onRefresh();
    setRevision((value) => value + 1);
  };
  const hint = failed
    ? problem === "refused"
      ? t("This computer has not granted access to worker proposals.")
      : t("Refresh to check worker proposals before deciding.")
    : t("This session is view-only. Approve at a window on this computer.");
  const guidance = (
    <Text style={[styles.meta, { color: colors.textSecondary }]}>
      {scope === undefined ? null : `${routineScopeLabel(scope)}\n`}
      {hint}
      {scope === undefined ? null : (
        <Text
          accessibilityRole="link"
          style={{ color: colors.accent }}
          onPress={failed ? refresh : scope.onDetails}
          testID="mobile-coordinator-proposals-help"
        >
          {failed ? ` ${t("Refresh")}` : ` ${t("Thread details")}`}
        </Text>
      )}
    </Text>
  );
  if (entries.length === 0 && message === undefined)
    return scope?.coordinator && problem ? guidance : null;

  return (
    <View style={styles.stack} testID="mobile-coordinator-proposals">
      {entries.map((item) => {
        const proposal = item.entry.proposal;
        const requestedLevel =
          item.mode === THREAD_ROUTE.folder
            ? item.entry.proposal.workerOptions === undefined
              ? undefined
              : tShared(accessLevelName(item.entry.proposal.workerOptions.access))
            : item.entry.proposal.workerOptions === undefined
              ? undefined
              : tShared(accessLevelName(item.entry.proposal.workerOptions.executionPolicy));
        const code = item.mode === THREAD_ROUTE.checkout ? item.entry : undefined;
        const blocked = code === undefined ? undefined : coordinatorProposalApprovalBlock(code);
        const held = code !== undefined && coordinatorProposalResumable(code);
        const away =
          code !== undefined && String(code.proposal.projectId) !== String(projectId)
            ? code.proposal
            : undefined;
        const placeName =
          away === undefined || props.mode === THREAD_ROUTE.folder
            ? undefined
            : props.projectNameOf?.(String(away.projectId));
        const cannotApprove = busy || blocked !== undefined;
        return (
          <AskSlot key={String(proposal.id)}>
            <AskCard accessibilityLabel={t`Proposed worker: ${proposal.title}`}>
              <AskCardHead
                kind="proposal"
                label={
                  blocked === undefined
                    ? t("Worker · waiting for approval")
                    : held
                      ? t("Worker · on hold")
                      : t("Worker")
                }
              />
              <Text style={[styles.title, { color: colors.textStrong }]}>{proposal.title}</Text>
              <AskWell value={proposal.intent} />
              {away === undefined ? null : (
                <Text style={[styles.meta, { color: colors.textSecondary }]}>
                  {[
                    placeName === undefined
                      ? t("Works in another Project")
                      : t`Works in ${placeName}`,
                    ...placeFacts(away),
                  ].join(" · ")}
                </Text>
              )}
              {requestedLevel === undefined ? null : (
                <Text
                  style={[styles.meta, { color: colors.textSecondary }]}
                >{t`Requested level: ${requestedLevel} or lower`}</Text>
              )}
              {blocked === undefined ? null : (
                <Text style={[styles.meta, { color: colors.textSecondary }]}>
                  {tShared(blocked)}
                </Text>
              )}
              {canAct ? (
                <View style={styles.actions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    onPress={() => void decline(item)}
                    style={[
                      styles.secondaryButton,
                      { borderColor: colors.hairlineStrong, opacity: busy ? 0.5 : 1 },
                    ]}
                  >
                    <Text style={[styles.secondaryLabel, { color: colors.textPrimary }]}>
                      {t("Decline")}
                    </Text>
                  </Pressable>
                  {code !== undefined && held ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ disabled: busy }}
                      disabled={busy}
                      onPress={() => void resume(code)}
                      style={[
                        styles.secondaryButton,
                        { borderColor: colors.hairlineStrong, opacity: busy ? 0.5 : 1 },
                      ]}
                    >
                      <Text style={[styles.secondaryLabel, { color: colors.textPrimary }]}>
                        {t("Resume")}
                      </Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ disabled: cannotApprove }}
                    disabled={cannotApprove}
                    {...(blocked === undefined ? {} : { accessibilityHint: tShared(blocked) })}
                    onPress={() => void approve(item)}
                    style={[
                      styles.primaryButton,
                      { backgroundColor: colors.proceedFill, opacity: cannotApprove ? 0.5 : 1 },
                    ]}
                  >
                    <Text style={[styles.primaryLabel, { color: colors.proceedLabel }]}>
                      {item.mode === THREAD_ROUTE.checkout &&
                      coordinatorProposalHasPrerequisites(item.entry)
                        ? t("Approve")
                        : t("Approve and start")}
                    </Text>
                  </Pressable>
                </View>
              ) : (
                guidance
              )}
            </AskCard>
          </AskSlot>
        );
      })}
      {message === undefined ? null : (
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.meta, { color: colors.textSecondary }]}
        >
          {tShared(message)}
        </Text>
      )}
    </View>
  );
}

/**
 * Where work for another Project goes. Each label is a phrase of its own with
 * the folder or branch in it, so it is translated whatever the name is.
 */
function placeFacts(proposal: Parameters<typeof coordinatorProposalPlace>[0]) {
  const { folder, base } = coordinatorProposalPlace(proposal);
  return [
    ...(folder === undefined ? [] : [t`Folder: ${folder}`]),
    "branch" in base
      ? t`Base: ${base.branch}`
      : base.from === "prerequisite"
        ? t("Branches from prerequisite")
        : t("Base: its own base branch"),
  ];
}

const styles = StyleSheet.create({
  stack: { gap: space.sm },
  title: {
    fontSize: typography.body.fontSize,
    fontWeight: "600",
  },
  meta: {
    fontSize: typography.caption.fontSize,
    lineHeight: 18,
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
    marginTop: space.xs,
  },
  primaryButton: {
    minHeight: 44,
    flexGrow: 1,
    maxWidth: "100%",
    paddingHorizontal: space.md,
    borderRadius: radii.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryLabel: {
    fontSize: typography.rowLabel.fontSize,
    fontWeight: "600",
  },
  secondaryButton: {
    minHeight: 44,
    flexGrow: 1,
    maxWidth: "100%",
    paddingHorizontal: space.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryLabel: {
    fontSize: typography.rowLabel.fontSize,
    fontWeight: "500",
  },
});
