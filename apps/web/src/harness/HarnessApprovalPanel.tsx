import { useState, type ReactNode } from "react";
import type { NativeHarnessApproval, NativeHarnessChildApprovalOffer } from "@octant/contracts";
import {
  nativeHarnessApprovalCall,
  nativeHarnessApprovalDetail,
  nativeHarnessApprovalQuestion,
  nativeHarnessApprovalReason,
  nativeHarnessApprovalSessionAnswer,
} from "@octant/domain";
import { ApprovalOutsideContentNote } from "../composer/ApprovalOutsideContentNote";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import "./native-harness.css";

export interface HarnessApprovalPanelProps {
  readonly approval: NativeHarnessApproval;
  /** The longer answers the session's view says its children's asks can take. */
  readonly approvalAnswers?: ReadonlyArray<NativeHarnessChildApprovalOffer> | undefined;
  readonly busy: boolean;
  /**
   * The person's choice. `commandHosts` is the listed hosts they ticked for
   * this one command; it is absent when the approval listed none. The host
   * checks the answer against what it listed before anything is decided.
   */
  readonly onDecide: (
    decision: "approve" | "approve-always" | "deny",
    commandHosts: ReadonlyArray<{ readonly host: string; readonly port: number }> | undefined,
  ) => void;
  /** Why the last answer did not land, such as the host's refusal. */
  readonly error?: string | undefined;
  /**
   * Where the ask applies, at the foot's start, in place of the child's run
   * line: a parent's view names the child's connection and folder.
   */
  readonly where?: ReactNode;
  /** More of what the card is about, read before the answers: who asks, from a parent's view. */
  readonly children?: ReactNode;
}

const hostKey = (host: { readonly host: string; readonly port: number }) =>
  `${host.host}:${String(host.port)}`;

/** A child's run, provider and model as the approval names them. */
function childLine(approval: NativeHarnessApproval): ReactNode {
  if (approval.source === undefined) return undefined;
  return (
    <span title={String(approval.source.runId)}>
      Agent {String(approval.source.runId).slice(0, 8)} ·{" "}
      {approval.source.providerName ?? "Provider"} · {approval.source.modelId}
    </span>
  );
}

/**
 * One harness approval waiting on a person, on the card every ask is drawn on:
 * the tool, why it asks, the call in a well, the hosts a marked thread's
 * command may reach, and the answers, Deny first and Allow once last. It decides
 * nothing itself; the thread's session route does, after checking who asks,
 * so the same card serves the Agents tab and the stack above the thread's
 * composer.
 */
export function HarnessApprovalPanel(props: HarnessApprovalPanelProps) {
  const { approval, busy } = props;
  // The hosts ticked on a marked thread's command, starting from what the
  // host preselected; reset whenever a different approval is pending.
  const [tickedHosts, setTickedHosts] = useState<{
    readonly approvalId: string;
    readonly keys: ReadonlySet<string>;
  }>();
  const ticked =
    tickedHosts !== undefined && tickedHosts.approvalId === String(approval.id)
      ? tickedHosts.keys
      : new Set((approval.commandHosts ?? []).filter((entry) => entry.preselected).map(hostKey));
  const toggleHost = (key: string, on: boolean) => {
    const keys = new Set(ticked);
    if (on) keys.add(key);
    else keys.delete(key);
    setTickedHosts({ approvalId: String(approval.id), keys });
  };
  const listed = approval.commandHosts;
  const where = props.where ?? childLine(approval);
  const sessionAnswer = nativeHarnessApprovalSessionAnswer(approval, props.approvalAnswers);
  const detail = nativeHarnessApprovalDetail(approval);

  return (
    <OctantApprovalCard
      actions={
        // A dialog's order: the way out first, the answer that proceeds last.
        // Allowing for the session is a further choice between them, and the
        // only allow, still quiet, where the runtime has none for one call.
        <>
          <AskAnswer
            disabled={busy}
            onClick={() => props.onDecide("deny", undefined)}
            tone="way-out"
          >
            Deny
          </AskAnswer>
          {sessionAnswer === "offered" || sessionAnswer === "only" ? (
            <AskAnswer
              grantsAccess
              disabled={busy}
              onClick={() => props.onDecide("approve-always", undefined)}
              tone="quiet"
            >
              Allow for this session
            </AskAnswer>
          ) : null}
          {sessionAnswer === "only" || sessionAnswer === "host-only" ? null : (
            <AskAnswer
              grantsAccess
              disabled={busy}
              onClick={() =>
                props.onDecide(
                  "approve",
                  listed === undefined
                    ? undefined
                    : listed
                        .filter((entry) => ticked.has(hostKey(entry)))
                        .map((entry) => ({ host: entry.host, port: entry.port })),
                )
              }
              tone="proceed"
            >
              Allow once
            </AskAnswer>
          )}
        </>
      }
      context={
        <>
          <AskWell
            copyable
            label="The call it asks about"
            text={nativeHarnessApprovalCall(approval)}
          />
          {detail === undefined ? null : (
            <pre className="native-harness-question__detail">{detail}</pre>
          )}
        </>
      }
      detail={nativeHarnessApprovalReason(approval)}
      {...(props.error === undefined ? {} : { error: props.error })}
      kind="permission"
      label="Approval requested"
      requestId={String(approval.id)}
      requestKind={approval.source === undefined ? "lead-approval" : "child-approval"}
      {...(approval.source === undefined ? {} : { childRunId: String(approval.source.runId) })}
      summary={nativeHarnessApprovalQuestion(approval)}
      {...(where === undefined ? {} : { where })}
    >
      {props.children}
      {sessionAnswer === "host-only" ? (
        <p className="oct-row-detail">You can allow this only on the computer.</p>
      ) : null}
      {approval.shield === undefined ? null : (
        <p className="oct-row-detail">Octant Shield asks you: {approval.shield.reason}</p>
      )}
      {approval.outsideContent === undefined ? null : (
        <ApprovalOutsideContentNote outsideContent={approval.outsideContent} />
      )}
      {listed === undefined ? null : (
        <>
          <p className="oct-row-detail">
            {listed.length === 0
              ? "This command can reach no host: this thread and its Project allow none."
              : "This command can reach only the hosts you tick, and only while it runs."}
          </p>
          {listed.length === 0 ? null : (
            <ul aria-label="Hosts this command may reach" className="native-harness-egress__rules">
              {listed.map((entry) => {
                const key = hostKey(entry);
                return (
                  <li className="native-harness-egress__rule" key={key}>
                    <label className="native-harness-command-host">
                      <OctantCheckbox
                        checked={ticked.has(key)}
                        disabled={busy}
                        onChange={(event) => toggleHost(key, event.target.checked)}
                      />
                      <span className="native-harness-egress__label">
                        <span className="native-harness-egress__host">
                          {entry.port === 443 ? entry.host : key}
                        </span>
                        <span className="native-harness-egress__meta">
                          {entry.from === "thread-rule"
                            ? "Allowed on this thread"
                            : entry.from === "project-rule"
                              ? "Allowed in this Project"
                              : "Refused earlier"}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </OctantApprovalCard>
  );
}

/**
 * An approval the journal still holds as pending although the turn that asked
 * it died with a host restart. Nothing can run for it, so the card offers no
 * Allow or Deny, only what resumes the session (`children`, an `AskAnswer`
 * that proceeds); resuming settles the approval, and the agent asks again if
 * it still needs the call.
 */
export function HarnessApprovalLostPanel(props: {
  readonly approval: NativeHarnessApproval;
  readonly error?: string | undefined;
  readonly children: ReactNode;
}) {
  const { approval } = props;
  return (
    <OctantApprovalCard
      actions={props.children}
      context={
        <AskWell
          copyable
          label="The call it asks about"
          text={nativeHarnessApprovalCall(approval)}
        />
      }
      detail="Octant restarted while this was waiting, so it did not run. Resume to continue; the agent asks again if it still needs it."
      {...(props.error === undefined ? {} : { error: props.error })}
      kind="permission"
      label="Approval was waiting at restart"
      requestId={String(approval.id)}
      requestKind={approval.source === undefined ? "lead-approval" : "child-approval"}
      {...(approval.source === undefined ? {} : { childRunId: String(approval.source.runId) })}
      summary={nativeHarnessApprovalQuestion(approval)}
    />
  );
}
