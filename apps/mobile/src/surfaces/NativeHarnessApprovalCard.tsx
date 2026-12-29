import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type {
  NativeHarnessApproval,
  NativeHarnessCommandHostChoice,
  NativeHarnessInteractionSource,
} from "@octant/contracts";
import {
  nativeHarnessApprovalCall,
  nativeHarnessApprovalDetail,
  nativeHarnessApprovalQuestion,
  nativeHarnessApprovalReason,
} from "@octant/domain";
import { GlassChip, useTheme } from "../../design-system";
import { ApprovalDecisionButtons } from "../approvals/ApprovalDecisionButtons";
import { MOBILE_COPY } from "../copy";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { AskCard, AskCardHead, AskWell } from "./AskCard";
import { OutsideContentNote } from "./OutsideContentNote";
import { t, tShared } from "../language/translate";

export type HarnessDecision = "approve" | "approve-always" | "deny";

/** Which child asks, on what, and where it works. */
export function harnessSourceLine(source: NativeHarnessInteractionSource): string {
  return [
    t`Agent ${String(source.runId).slice(0, 8)}`,
    source.providerName ?? String(source.providerInstanceId),
    String(source.modelId),
    source.targetFolder ?? t("No folder reported"),
  ].join(" · ");
}

function hostKey(entry: { readonly host: string; readonly port: number }): string {
  return `${entry.host}:${String(entry.port)}`;
}

/** One call the thread's agent, or a child of it, may not make without an answer. */
export function NativeHarnessApprovalCard(props: {
  readonly approval: NativeHarnessApproval;
  readonly busy: boolean;
  readonly watchingOnly: boolean;
  /**
   * The answer for the whole session it can take: beside Allow once, or in its
   * place. `host-only` can be denied here and allowed only on the computer.
   */
  readonly sessionAnswer?: "offered" | "only" | "host-only" | undefined;
  /** The last read failed: the ask stays, and nothing can be sent about it. */
  readonly stale: boolean;
  /** Settles with why the answer was not taken, or nothing once it was. */
  readonly onDecide: (
    decision: HarnessDecision,
    commandHosts: ReadonlyArray<NativeHarnessCommandHostChoice> | undefined,
  ) => Promise<string | undefined>;
}) {
  const { colors } = useTheme();
  const { approval, sessionAnswer } = props;
  const listed = approval.commandHosts;
  const detail = nativeHarnessApprovalDetail(approval);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(
    () => new Set((listed ?? []).filter((entry) => entry.preselected).map(hostKey)),
  );
  const [note, setNote] = useState<string>();
  const caption = [mobileTypography.caption, { color: colors.textSecondary }];
  const toggle = (key: string) =>
    setTicked((held) => {
      const next = new Set(held);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const decide = (decision: HarnessDecision) => {
    setNote(undefined);
    void props
      .onDecide(
        decision,
        listed === undefined || decision !== "approve"
          ? undefined
          : listed
              .filter((entry) => ticked.has(hostKey(entry)))
              .map((entry) => ({ host: entry.host, port: entry.port })),
      )
      .then(setNote);
  };
  return (
    <AskCard testID="mobile-native-harness-approval">
      <AskCardHead kind="permission" label={MOBILE_COPY.approvalRequested} />
      <Text style={[mobileTypography.rowLabel, { color: colors.textStrong }]}>
        {tShared(nativeHarnessApprovalQuestion(approval))}
      </Text>
      {approval.source === undefined ? null : (
        <Text style={caption}>{harnessSourceLine(approval.source)}</Text>
      )}
      <Text style={caption}>{tShared(nativeHarnessApprovalReason(approval))}</Text>
      <AskWell copyable value={nativeHarnessApprovalCall(approval)} />
      {detail === undefined ? null : (
        <AskWell testID="mobile-native-harness-approval-detail" value={detail} />
      )}
      {approval.shield === undefined ? null : (
        <Text style={caption}>{MOBILE_COPY.approvalShieldAsks(approval.shield.reason)}</Text>
      )}
      {approval.outsideContent === undefined ? null : (
        <OutsideContentNote outsideContent={approval.outsideContent} />
      )}
      {listed === undefined ? null : (
        <Text style={caption}>
          {listed.length === 0
            ? t("This command can reach no host: this thread and its Project allow none.")
            : props.watchingOnly
              ? t("Hosts offered for this command.")
              : t("This command can reach only the hosts you select, and only while it runs.")}
        </Text>
      )}
      {listed === undefined || listed.length === 0 ? null : (
        <View style={styles.hosts} testID="mobile-native-harness-command-hosts">
          {listed.map((entry) => {
            const key = hostKey(entry);
            const label = entry.port === 443 ? entry.host : key;
            return props.watchingOnly ? (
              <Text key={key} style={caption}>
                {label}
              </Text>
            ) : (
              <GlassChip
                active={ticked.has(key)}
                key={key}
                label={label}
                onPress={() => toggle(key)}
              />
            );
          })}
        </View>
      )}
      {/* A call after the thread took in outside content is answered once, and
          so is a child's unless the host marks a longer answer. Where that is
          the only allow, it is still the quiet one. */}
      {props.watchingOnly || sessionAnswer !== "host-only" ? null : (
        <Text style={caption}>{MOBILE_COPY.approvalAllowOnComputer}</Text>
      )}
      {props.watchingOnly ? null : (
        <ApprovalDecisionButtons
          allowLabel={sessionAnswer === "only" ? MOBILE_COPY.approvalAllowForSession : undefined}
          persistentGrant={sessionAnswer === "only"}
          allowSessionLabel={MOBILE_COPY.approvalAllowForSession}
          busy={props.busy || props.stale}
          onAllow={
            sessionAnswer === "host-only"
              ? undefined
              : () => decide(sessionAnswer === "only" ? "approve-always" : "approve")
          }
          onAllowSession={sessionAnswer === "offered" ? () => decide("approve-always") : undefined}
          onDeny={() => decide("deny")}
        />
      )}
      {props.stale ? (
        <Text style={caption} testID="mobile-native-harness-reconnecting">
          {MOBILE_COPY.approvalReconnecting}
        </Text>
      ) : null}
      {note === undefined ? null : (
        <Text accessibilityLiveRegion="polite" style={caption}>
          {tShared(note)}
        </Text>
      )}
    </AskCard>
  );
}

/**
 * An approval still pending although a restart ended the turn that asked it.
 * Nothing can run for it, so the card offers the way on instead of an answer
 * the computer would refuse.
 */
export function NativeHarnessLostApprovalCard(props: {
  readonly approval: NativeHarnessApproval;
  readonly busy: boolean;
  readonly note: string | undefined;
  /** Absent on a device that only watches the thread. */
  readonly onResume: (() => void) | undefined;
}) {
  const { colors } = useTheme();
  const caption = [mobileTypography.caption, { color: colors.textSecondary }];
  return (
    <AskCard testID="mobile-native-harness-approval-lost">
      <AskCardHead kind="permission" label={MOBILE_COPY.approvalLost} />
      <Text style={[mobileTypography.rowLabel, { color: colors.textStrong }]}>
        {tShared(nativeHarnessApprovalQuestion(props.approval))}
      </Text>
      <Text style={caption}>{MOBILE_COPY.approvalLostDetail}</Text>
      <AskWell copyable value={nativeHarnessApprovalCall(props.approval)} />
      {props.onResume === undefined ? null : (
        <View style={styles.resume}>
          <ToolButton
            busy={props.busy}
            label={props.busy ? MOBILE_COPY.harnessResuming : MOBILE_COPY.harnessResume}
            onPress={props.onResume}
            primary
            testID="mobile-native-harness-resume"
          />
        </View>
      )}
      {props.note === undefined ? null : (
        <Text accessibilityLiveRegion="polite" style={caption}>
          {tShared(props.note)}
        </Text>
      )}
    </AskCard>
  );
}

const styles = StyleSheet.create({
  // The chips draw 32pt and reach 44 with their slop, so the rows keep apart.
  hosts: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: mobileSpacing.sm,
    rowGap: 12,
    marginTop: mobileSpacing.xs,
  },
  resume: { flexDirection: "row", justifyContent: "flex-end" },
});
