import { THREAD_WORKSPACE } from "@octant/contracts/thread-protocol";
import type { AgentRunResultPacket } from "@octant/contracts";
import { ChevronDown } from "../ui/icons";
import { useId, useState, type ReactNode } from "react";
import { Markdown } from "../markdown/Markdown";
import { OctantButton } from "../ui/base/OctantButton";
import { subagentStatusWord } from "./subagentStatus";
import type { AgentResultReviewRequest } from "../gitHistory/SavedAgentReview";
import { latestResultPacket } from "./AgentResultPreview";
import { isActiveAgentHierarchyStatus } from "./buildAgentHierarchyModel";
import { agentRunRecoveryLabel } from "./agentsCenterModel";
import { useSubagentModelName } from "./subagentProviders";

/**
 * What each attempt of an agent left behind. Only what there is gets a
 * heading: an attempt that left no files says nothing about files. Ids and
 * references stay behind Technical details, for a person who must quote one.
 */
export function AgentRunResults(props: {
  readonly packets: ReadonlyArray<AgentRunResultPacket> | undefined;
  readonly truncated: boolean;
  /** What the page already shows, so the results do not say it again. */
  readonly shown?: {
    readonly reply?: string | undefined;
    readonly reason?: string | undefined;
  };
  readonly onReviewChanges?: (request: AgentResultReviewRequest) => void;
}) {
  // The page says what an attempt waits for. One that stopped partway may have
  // changed files or run checks, and those are to be read before it goes on.
  const packets = (props.packets ?? []).filter(
    (packet) => packet.lifecycleStatus !== "waiting" || hasEvidence(packet),
  );
  if (packets.length === 0 && !props.truncated) return null;
  const latest = latestResultPacket(packets);
  const attempts = packets.length > 1;
  const review =
    props.onReviewChanges === undefined ? {} : { onReviewChanges: props.onReviewChanges };
  return (
    <section aria-label="Results" className="agent-results">
      {props.truncated ? (
        <p className="agent-run-detail__note">Results of earlier attempts are not kept.</p>
      ) : null}
      {packets.map((packet) =>
        attempts ? (
          <Attempt
            initiallyOpen={packet.generation === latest?.generation}
            key={packet.generation}
            packet={packet}
            {...(props.shown === undefined || packet !== latest ? {} : { shown: props.shown })}
            {...review}
          />
        ) : (
          <AttemptBody
            key={packet.generation}
            packet={packet}
            {...(props.shown === undefined ? {} : { shown: props.shown })}
            {...review}
          />
        ),
      )}
    </section>
  );
}

function hasEvidence(packet: AgentRunResultPacket): boolean {
  return (
    packet.files.items.length > 0 ||
    packet.checks.items.length > 0 ||
    (packet.files.reviewStatus === "available" && packet.review !== undefined)
  );
}

interface AttemptProps {
  readonly packet: AgentRunResultPacket;
  readonly shown?: {
    readonly reply?: string | undefined;
    readonly reason?: string | undefined;
  };
  readonly onReviewChanges?: (request: AgentResultReviewRequest) => void;
}

function Attempt(props: AttemptProps & { readonly initiallyOpen: boolean }) {
  const { initiallyOpen, ...body } = props;
  const [open, setOpen] = useState(initiallyOpen);
  const contentId = useId();
  const model = useSubagentModelName(
    String(props.packet.providerInstanceId),
    String(props.packet.modelId),
  );
  return (
    <section aria-label={`Attempt ${props.packet.generation}`} className="agent-result">
      <OctantButton
        aria-expanded={open}
        aria-controls={open ? contentId : undefined}
        className="agent-result__toggle"
        onClick={() => setOpen((value) => !value)}
        size="xs"
        variant="ghost"
      >
        Attempt {props.packet.generation} · {subagentStatusWord(props.packet.lifecycleStatus)} ·{" "}
        {model}
        <ChevronDown aria-hidden="true" size={12} />
      </OctantButton>
      {open ? (
        <div id={contentId}>
          <AttemptBody {...body} />
        </div>
      ) : null}
    </section>
  );
}

function AttemptBody(props: AttemptProps) {
  const { packet, shown } = props;
  const canReview =
    packet.workspace.kind === THREAD_WORKSPACE.checkout &&
    packet.files.reviewStatus === "available" &&
    packet.review !== undefined &&
    props.onReviewChanges !== undefined;
  const summary = packet.reportedSummary;
  const saysMore =
    summary.status === "available" &&
    summary.text !== undefined &&
    summary.text.trim() !== shown?.reply?.trim();
  // What a waiting attempt waits for stands at the top of the page already.
  const stops =
    packet.lifecycleStatus === "waiting"
      ? []
      : [
          ...new Set(
            packet.blockers.items.map((item) => agentRunRecoveryLabel(item.text) ?? item.text),
          ),
        ].filter((text) => text !== shown?.reason);
  const references = [
    ...(summary.reference === undefined ? [] : [{ of: "Summary", reference: summary.reference }]),
    ...packet.files.items.map((file) => ({ of: file.path, reference: file.reference })),
    ...packet.checks.items.map((check) => ({ of: check.label, reference: check.reference })),
    ...packet.blockers.items.map((item) => ({ of: "Stop", reference: item.reference })),
  ];
  // An attempt still under way that has recorded nothing has only ids to show.
  const recorded = saysMore || summary.truncated || stops.length > 0 || hasEvidence(packet);
  if (!recorded && isActiveAgentHierarchyStatus(packet.lifecycleStatus)) return null;
  return (
    <div className="agent-result__body">
      {saysMore ? (
        <>
          <h3>Summary</h3>
          <Markdown body={summary.text ?? ""} className="thread-rich-text" />
        </>
      ) : null}
      {summary.truncated ? <p>The summary was cut short.</p> : null}
      {stops.length === 0 ? null : (
        <>
          <h3>What stopped it</h3>
          {stops.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </>
      )}
      {packet.files.items.length === 0 && !canReview ? null : (
        <>
          <h3>Files</h3>
          {packet.files.items.length === 0 ? null : (
            <p className="agent-run-detail__note">
              Reported by the agent, not checked by Octant.
              {packet.files.status === "truncated" ? " The list is cut short." : ""}
            </p>
          )}
          <ul>
            {packet.files.items.map((file, index) => (
              <li key={`${file.reference}:${index}`}>
                <p>
                  {canReview && packet.review?.changedPaths.includes(file.path) ? (
                    <OctantButton
                      className="agent-result__file"
                      variant="link"
                      size="xs"
                      aria-label={`Review ${file.path}`}
                      onClick={() => props.onReviewChanges?.({ packet, filePath: file.path })}
                    >
                      {file.path}
                    </OctantButton>
                  ) : (
                    file.path
                  )}{" "}
                  · {file.change}
                </p>
                {canReview && !packet.review?.changedPaths.includes(file.path) ? (
                  <p className="agent-run-detail__note">
                    {packet.review?.truncated
                      ? "Not in the retained part of the captured changes."
                      : "Not listed in captured changes."}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
          {canReview ? (
            <OctantButton
              className="agent-result__review"
              variant="secondary"
              size="sm"
              onClick={() => props.onReviewChanges?.({ packet })}
            >
              Review changes
            </OctantButton>
          ) : null}
        </>
      )}
      {packet.checks.items.length === 0 ? null : (
        <>
          <h3>Checks</h3>
          {packet.checks.status === "truncated" ? (
            <p className="agent-run-detail__note">The list is cut short.</p>
          ) : null}
          <ul>
            {packet.checks.items.map((check, index) => (
              <li key={`${check.reference}:${index}`}>
                <p>
                  {check.label} · {check.outcome}
                </p>
                {check.toolExecution === undefined ? null : (
                  <ResultDisclosure label="Check evidence">
                    <p>
                      {check.toolExecution.toolName} ·{" "}
                      {check.toolExecution.isError ? "Tool returned an error" : "Tool completed"}
                    </p>
                    <pre className="agent-result__output">{check.toolExecution.output}</pre>
                    {check.toolExecution.truncated ? <p>Recorded output is cut short.</p> : null}
                  </ResultDisclosure>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <ResultDisclosure label="Technical details">
        <p>
          Run: {packet.runId} · Parent: {packet.parentThreadId}
        </p>
        <p>
          Provider ID: {packet.providerInstanceId} · Model: {packet.modelId}
        </p>
        <p>
          Execution: {packet.executionKind} · Recorded: {packet.occurredAt}
        </p>
        <p>{agentResultWorkspaceLabel(packet)}</p>
        {references.map(({ of, reference }, index) => (
          <p key={`${reference}:${index}`}>
            {of}: <code>{reference}</code>
          </p>
        ))}
      </ResultDisclosure>
    </div>
  );
}

export function ResultDisclosure(props: { readonly label: string; readonly children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="agent-result__disclosure">
      <OctantButton
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
        size="xs"
        variant="ghost"
      >
        {props.label}
        <ChevronDown aria-hidden="true" size={12} />
      </OctantButton>
      {open ? (
        <div id={id} className="agent-result__evidence">
          {props.children}
        </div>
      ) : null}
    </div>
  );
}

export function agentResultWorkspaceLabel(packet: AgentRunResultPacket): string {
  const workspace = packet.workspace;
  if (workspace.kind === THREAD_WORKSPACE.text) return "This agent has no folder access.";
  if (workspace.kind === THREAD_WORKSPACE.folder)
    return `Workspace: ${workspace.canonicalRoot} · Binding: ${workspace.bindingRevisionId}`;
  return `Workspace: ${workspace.worktreeRoot} · Checkout: ${workspace.checkoutRoot} · ${workspace.verified ? "Verified workspace receipt" : "Unverified workspace receipt"}`;
}
