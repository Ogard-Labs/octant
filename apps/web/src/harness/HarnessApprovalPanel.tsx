import { useState, type ReactNode } from "react";
import type { NativeHarnessApproval } from "@octant/contracts";
import { ApprovalOutsideContentNote } from "../composer/ApprovalOutsideContentNote";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import "./native-harness.css";

export interface HarnessApprovalPanelProps {
  readonly approval: NativeHarnessApproval;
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

/**
 * What the call does, as the card's question puts it. The tool's own name
 * ("bash") and the approval class ("shell-commands") are the host's words;
 * a person reads what wants to happen.
 */
const TOOL_QUESTIONS: Readonly<Record<NativeHarnessApproval["toolName"], string>> = {
  read: "Read a file",
  grep: "Search the files",
  glob: "Find files",
  bash: "Run a shell command",
  edit: "Edit a file",
  write: "Write a file",
  "web-fetch": "Open a web page",
  "web-search": "Search the web",
  "todo-write": "Update its list of steps",
  "context-remaining": "Check the context left",
  "journal-lookup": "Read the thread's history",
  "second-opinion": "Ask another model",
  "ask-user": "Ask you a question",
  goal: "Set the thread's goal",
  "goal-check": "Check the thread's goal",
  skill: "Use a skill",
  diagnostics: "Read the code's problems",
  delegate: "Start a child run",
  "provider-action": "Run a provider action",
};

function toolLabel(approval: NativeHarnessApproval): string {
  return TOOL_QUESTIONS[approval.toolName];
}

/** Why the card asks, by the kind of call the thread checks with the person first. */
const CLASS_REASONS: Readonly<Record<string, string>> = {
  "shell-commands": "This thread asks before it runs a command.",
  terminal: "This thread asks before it uses the terminal.",
  "network-access": "This thread asks before it reaches the network.",
};

function askReason(approval: NativeHarnessApproval): string {
  return CLASS_REASONS[approval.approvalClass] ?? "This thread asks before it does this.";
}

/** The call itself: the host's summary without the tool name it starts with. */
function callOf(approval: NativeHarnessApproval): string {
  return approval.summary.replace(/^[a-z-]+: /, "");
}

/** A child's run, provider and model as the approval names them. */
function childLine(approval: NativeHarnessApproval): ReactNode {
  if (approval.source === undefined) return undefined;
  return (
    <span title={String(approval.source.runId)}>
      Child {String(approval.source.runId).slice(0, 8)} ·{" "}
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

  return (
    <OctantApprovalCard
      actions={
        // A dialog's order: the way out first, the answer that proceeds last.
        // Allowing for the session is a further choice between them.
        <>
          <AskAnswer
            disabled={busy}
            onClick={() => props.onDecide("deny", undefined)}
            tone="way-out"
          >
            Deny
          </AskAnswer>
          {approval.source === undefined && approval.singleUse !== true ? (
            <AskAnswer
              grantsAccess
              disabled={busy}
              onClick={() => props.onDecide("approve-always", undefined)}
              tone="quiet"
            >
              Allow for this session
            </AskAnswer>
          ) : null}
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
        </>
      }
      context={
        <>
          <AskWell copyable label="The call it asks about" text={callOf(approval)} />
          {approval.detail === undefined ? null : (
            <pre className="native-harness-question__detail">{approval.detail}</pre>
          )}
        </>
      }
      detail={
        approval.source === undefined ? askReason(approval) : "Allow this request for this child."
      }
      {...(props.error === undefined ? {} : { error: props.error })}
      kind="permission"
      label="Approval requested"
      summary={toolLabel(approval)}
      {...(where === undefined ? {} : { where })}
    >
      {props.children}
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
      context={<AskWell copyable label="The call it asks about" text={callOf(approval)} />}
      detail="Octant restarted while this was waiting, so it did not run. Resume to continue; the agent asks again if it still needs it."
      {...(props.error === undefined ? {} : { error: props.error })}
      kind="permission"
      label="Approval was waiting at restart"
      summary={toolLabel(approval)}
    />
  );
}
