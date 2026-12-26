import "../styles/project-memory.css";
import type {
  ActiveMemoryEntry,
  AgentAuthoredMemoryProvenance,
  MemoryEntry,
  MemoryEntryId,
  MemoryKind,
  ProjectId,
  ProjectMemoryView,
  ProjectSummary,
} from "@octant/contracts/projects";
import { useEffect, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { X } from "../ui/icons";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { MemoryEntryDialog } from "./MemoryEntryDialog";
import { MemoryTransferDialog } from "./MemoryTransferDialog";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { interfaceLocale } from "../theme/interfaceLocale";

type InspectorDialog =
  | { readonly kind: "create" }
  | { readonly kind: "supersede"; readonly entry: ActiveMemoryEntry }
  | { readonly kind: "retract"; readonly entry: ActiveMemoryEntry }
  | { readonly kind: "transfer"; readonly entry: ActiveMemoryEntry };

const memoryTimestampFormatter = new Intl.DateTimeFormat(interfaceLocale, {
  dateStyle: "medium",
  timeStyle: "short",
});

export interface ProjectMemoryInspectorProps {
  readonly busy: boolean;
  readonly embedded?: boolean;
  readonly errorMessage?: string;
  readonly memory?: ProjectMemoryView;
  readonly onClose?: () => void;
  readonly onCreate: (kind: MemoryKind, content: string) => Promise<boolean>;
  readonly onLoad: (projectId: ProjectId) => Promise<void>;
  readonly onRetract: (entryId: MemoryEntryId, reason: string) => Promise<boolean>;
  readonly onRetry: (projectId: ProjectId) => Promise<void>;
  readonly onSupersede: (entryId: MemoryEntryId, content: string) => Promise<boolean>;
  readonly onTransfer: (
    entryId: MemoryEntryId,
    destinationProjectId: ProjectId,
  ) => Promise<boolean>;
  readonly project: ProjectSummary;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly readOnly?: boolean;
  readonly status: "idle" | "loading" | "ready" | "error" | "conflict-reload";
}

const kinds: ReadonlyArray<MemoryKind> = ["decision", "fact", "preference", "summary", "outcome"];

export function ProjectMemoryInspector(props: ProjectMemoryInspectorProps) {
  const [filter, setFilter] = useState<MemoryKind | "all">("all");
  const [dialog, setDialog] = useState<InspectorDialog>();
  const dialogOpener = useRef<HTMLElement | undefined>(undefined);
  const readOnly = props.readOnly === true || props.project.lifecycle === "archived";
  const memory =
    props.memory !== undefined && String(props.memory.projectId) === String(props.project.id)
      ? props.memory
      : undefined;
  const mutationsAvailable = !readOnly && props.status === "ready" && memory !== undefined;
  const loadingOwner =
    !readOnly && (props.status === "idle" || (props.status === "ready" && memory === undefined));
  const hasStatus =
    readOnly ||
    loadingOwner ||
    props.status === "loading" ||
    props.status === "conflict-reload" ||
    props.status === "error";
  const destinations = props.projects.filter(
    (project) => project.lifecycle === "active" && project.id !== props.project.id,
  );

  useEffect(() => {
    void props.onLoad(props.project.id);
  }, [props.onLoad, props.project.id]);

  useEffect(() => {
    setDialog(undefined);
  }, [props.project.id]);

  function openDialog(next: InspectorDialog, opener: HTMLElement): void {
    dialogOpener.current = opener;
    setDialog(next);
  }

  function closeDialog(): void {
    const opener = dialogOpener.current;
    setDialog(undefined);
    queueMicrotask(() => opener?.focus());
  }

  const active = memory?.active.filter((entry) => filter === "all" || entry.kind === filter) ?? [];
  const history =
    memory?.history.filter((entry) => filter === "all" || entry.kind === filter) ?? [];
  // Before the first entry there is nothing to filter, count or audit.
  const holdsEntries =
    memory !== undefined && (memory.active.length > 0 || memory.history.length > 0);
  const InspectorRoot = props.embedded ? "div" : "aside";

  return (
    <InspectorRoot
      {...(props.embedded ? {} : { "aria-label": "Project memory" })}
      className={`project-memory-inspector window-no-drag${props.embedded ? " project-memory-inspector--embedded" : ""}`}
    >
      {/* On the Project page the row that opens this panel already says
          Memory, so the panel carries no heading of its own. */}
      {props.embedded ? null : (
        <header className="project-memory-inspector__header">
          <div>
            <span>Project context</span>
            <h2>Memory</h2>
            <p>{props.project.name}</p>
          </div>
          {props.onClose === undefined ? null : (
            <OctantButton
              aria-label="Close Project memory"
              onClick={props.onClose}
              size="icon"
              type="button"
              variant="ghost"
            >
              <X aria-hidden="true" size={16} />
            </OctantButton>
          )}
        </header>
      )}
      <div className="project-memory-inspector__toolbar">
        {holdsEntries ? (
          <label>
            <span className="sr-only">Filter memory by kind</span>
            <OctantSelectField
              aria-label="Filter memory by kind"
              onValueChange={(value) => setFilter(value as MemoryKind | "all")}
              options={[
                { id: "all", label: "All kinds" },
                ...kinds.map((kind) => ({
                  id: kind,
                  label: kindLabel(kind),
                })),
              ]}
              value={filter}
            />
          </label>
        ) : memory === undefined ? null : (
          <p className="project-memory-inspector__blank">
            {readOnly
              ? "Nothing was saved in this Project's memory."
              : "Facts and decisions agents should remember about this Project."}
          </p>
        )}
        {readOnly ? null : (
          <OctantButton
            className="project-button"
            disabled={!mutationsAvailable}
            onClick={(event) => openDialog({ kind: "create" }, event.currentTarget)}
            type="button"
            variant="outline"
          >
            Add memory
          </OctantButton>
        )}
      </div>
      {hasStatus ? (
        <div className="project-memory-status-stack">
          {readOnly ? (
            <p className="project-memory-inspector__readonly">
              Archived Project · memory is read-only
            </p>
          ) : null}
          {loadingOwner || props.status === "loading" ? (
            <p role="status">Loading Project memory…</p>
          ) : null}
          {props.status === "conflict-reload" ? (
            <p role="status">Reloading Project memory…</p>
          ) : null}
          {props.status === "error" ? (
            <OctantAlert
              className="project-memory-inspector__error"
              onRetry={() => void props.onRetry(props.project.id)}
              tone="danger"
            >
              <p>{props.errorMessage ?? "Project memory is unavailable."}</p>
            </OctantAlert>
          ) : null}
        </div>
      ) : null}
      {props.status === "ready" && memory !== undefined && holdsEntries ? (
        <div className="project-memory-scroll">
          <MemorySection
            title="Active memory"
            count={active.length}
            empty={filter === "all" ? "No approved entries." : "No approved entries of this kind."}
          >
            {active.map((entry) => (
              <MemoryRow
                entry={entry}
                key={entry.id}
                readOnly={!mutationsAvailable}
                onRetract={(opener) => openDialog({ kind: "retract", entry }, opener)}
                onSupersede={(opener) => openDialog({ kind: "supersede", entry }, opener)}
                onTransfer={(opener) => openDialog({ kind: "transfer", entry }, opener)}
              />
            ))}
          </MemorySection>
          {memory.history.length === 0 ? null : (
            <MemorySection
              title="Audit history"
              count={history.length}
              empty="No superseded or retracted entries of this kind."
            >
              {history.map((entry) => (
                <MemoryRow entry={entry} key={entry.id} readOnly />
              ))}
            </MemorySection>
          )}
        </div>
      ) : null}
      <OctantDialogPresence>
        {dialog?.kind === "transfer" ? (
          <MemoryTransferDialog
            busy={props.busy}
            destinations={destinations}
            entry={dialog.entry}
            onClose={closeDialog}
            onTransfer={props.onTransfer}
          />
        ) : dialog === undefined ? null : (
          <MemoryEntryDialog
            busy={props.busy}
            mode={
              dialog.kind === "create"
                ? dialog
                : { kind: dialog.kind, entryId: dialog.entry.id, content: dialog.entry.content }
            }
            onClose={closeDialog}
            onCreate={props.onCreate}
            onRetract={props.onRetract}
            onSupersede={props.onSupersede}
          />
        )}
      </OctantDialogPresence>
    </InspectorRoot>
  );
}

function MemorySection(props: {
  readonly children: React.ReactNode;
  readonly count: number;
  readonly empty: string;
  readonly title: string;
}) {
  return (
    <section className="memory-section" aria-label={props.title}>
      <header>
        <h3>{props.title}</h3>
        <span>{props.count}</span>
      </header>
      {props.count === 0 ? <p className="memory-section__empty">{props.empty}</p> : props.children}
    </section>
  );
}

function MemoryRow(props: {
  readonly entry: MemoryEntry;
  readonly readOnly: boolean;
  readonly onRetract?: (opener: HTMLElement) => void;
  readonly onSupersede?: (opener: HTMLElement) => void;
  readonly onTransfer?: (opener: HTMLElement) => void;
}) {
  const entry = props.entry;
  return (
    <article className="memory-row" data-status={entry.status}>
      <div className="memory-row__meta">
        <span data-kind={entry.kind}>{kindLabel(entry.kind)}</span>
        <span>{statusLabel(entry.status)}</span>
        <time dateTime={entry.updatedAt}>{formatTimestamp(entry.updatedAt)}</time>
      </div>
      <p className="memory-row__content">{entry.content}</p>
      {entry.provenance.kind === "agent-authored" ? (
        <p className="memory-row__source">
          {agentProvenanceLabel(entry.provenance)}.{" "}
          {entry.provenance.unconfirmed === true
            ? "Nobody was asked"
            : `Approved by ${formatActor(entry.author)}`}
        </p>
      ) : (
        <p className="memory-row__source">Original author: {formatActor(entry.author)}</p>
      )}
      {entry.provenance.kind === "transferred" ? (
        <OctantCollapsible className="memory-row__audit" summary="Transfer provenance">
          <dl>
            <dt>Source Project</dt>
            <dd>{entry.provenance.sourceProjectId}</dd>
            <dt>Source entry</dt>
            <dd>{entry.provenance.sourceEntryId}</dd>
            <dt>Destination Project</dt>
            <dd>{entry.provenance.destinationProjectId}</dd>
            <dt>Destination entry</dt>
            <dd>{entry.id}</dd>
            <dt>Selected content at transfer</dt>
            <dd>{entry.provenance.selectedContent}</dd>
            <dt>Transfer actor</dt>
            <dd>{formatActor(entry.provenance.transferredBy)}</dd>
            <dt>Transferred at</dt>
            <dd>{formatTimestamp(entry.provenance.transferredAt)}</dd>
          </dl>
        </OctantCollapsible>
      ) : null}
      {entry.status === "superseded" ? (
        <p className="memory-row__audit-note">Replaced by {entry.supersededBy}</p>
      ) : null}
      {entry.status === "retracted" ? (
        <div className="memory-row__audit-note">
          <strong>Retraction reason</strong>
          <p>{entry.retractionReason}</p>
          <dl>
            <dt>Retraction actor</dt>
            <dd>
              {entry.retractionOrigin === undefined
                ? formatActor(entry.retractedBy)
                : `${agentRetractionLabel(entry.retractionOrigin)}. ${
                    entry.retractionOrigin.unconfirmed === true
                      ? "Nobody was asked"
                      : `Approved by ${formatActor(entry.retractedBy)}`
                  }`}
            </dd>
            <dt>Retracted at</dt>
            <dd>{formatTimestamp(entry.retractedAt)}</dd>
          </dl>
        </div>
      ) : null}
      {!props.readOnly && entry.status === "active" ? (
        <div className="memory-row__actions">
          <OctantButton
            aria-label={`Replace ${entry.content}`}
            onClick={(event) => props.onSupersede?.(event.currentTarget)}
            type="button"
            variant="ghost"
          >
            Replace
          </OctantButton>
          <OctantButton
            aria-label={`Retract ${entry.content}`}
            onClick={(event) => props.onRetract?.(event.currentTarget)}
            type="button"
            variant="ghost"
          >
            Retract
          </OctantButton>
          <OctantButton
            aria-label={`Transfer ${entry.content}`}
            onClick={(event) => props.onTransfer?.(event.currentTarget)}
            type="button"
            variant="ghost"
          >
            Transfer
          </OctantButton>
        </div>
      ) : null}
    </article>
  );
}

function kindLabel(kind: MemoryKind): string {
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

function statusLabel(status: MemoryEntry["status"]): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function formatTimestamp(value: string): string {
  return memoryTimestampFormatter.format(new Date(value));
}

const MODE_LABEL = { chat: "Chat", work: "Work", code: "Code" } as const;

/**
 * Where an agent-written entry came from. A purged thread leaves only its
 * mode, so the label never names a thread that no longer exists.
 */
function agentProvenanceLabel(provenance: AgentAuthoredMemoryProvenance): string {
  const where = `Written by an agent in a ${MODE_LABEL[provenance.mode]} thread`;
  return provenance.threadId === undefined ? where : `${where} · ${provenance.threadId}`;
}

/** Who retracted an entry an agent took out, with the same thread rule as its writes. */
function agentRetractionLabel(origin: AgentAuthoredMemoryProvenance): string {
  const where = `Retracted by an agent in a ${MODE_LABEL[origin.mode]} thread`;
  return origin.threadId === undefined ? where : `${where} · ${origin.threadId}`;
}

function formatActor(actor: {
  readonly actorId: string;
  readonly kind:
    | "local-user"
    | "system"
    | "remote-device"
    | "owner-unlock"
    | "agent"
    | "peer-agent";
}) {
  const label =
    actor.kind === "local-user"
      ? "Local user"
      : actor.kind === "remote-device"
        ? "Remote device"
        : actor.kind === "owner-unlock"
          ? "Owner device"
          : actor.kind === "agent"
            ? "Agent"
            : actor.kind === "peer-agent"
              ? "Agent on another member"
              : "System";
  return `${label} · ${actor.actorId}`;
}
