import type { CodeBoardCard } from "@octant/contracts";
import type { CodeBranchPreview, CodeBranchPreviewQuery } from "@octant/contracts/code-operations";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { BoardEntry } from "../threadBoard/readThreadBoard";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { ArrowDown, ArrowUp, GitBranch } from "../ui/icons";
import type { CodeThreadOpenTarget } from "./CodeThreadBoard";
import "./board-branch-preview.css";

export type PreviewBranches = (
  query: CodeBranchPreviewQuery,
  signal: AbortSignal,
) => Promise<CodeBranchPreview>;

interface Choice extends CodeThreadOpenTarget {
  readonly checkoutId: CodeBoardCard["checkoutId"];
  readonly title: string;
  readonly branch: string;
  readonly worktree: string;
}

interface Props {
  readonly entries: ReadonlyArray<BoardEntry>;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly preview: PreviewBranches;
  readonly onOpenThread: ((target: CodeThreadOpenTarget) => void) | undefined;
}

function choices(entries: Props["entries"]) {
  const projects = new Map<Choice["projectId"], Choice[]>();
  for (const { card } of entries) {
    if (
      "binding" in card ||
      card.executing ||
      card.recovery.kind !== "ok" ||
      card.checkoutKind === "remote-root" ||
      card.checkoutKind === "plain-folder" ||
      card.worktree.kind !== "available" ||
      card.worktree.head.kind !== "branch" ||
      card.worktree.checkoutId !== card.checkoutId
    )
      continue;
    const { threadId, projectId, checkoutId, title } = card;
    const rows = projects.get(projectId) ?? [];
    rows.push({
      threadId,
      projectId,
      checkoutId,
      title,
      branch: card.worktree.head.name,
      worktree: card.worktree.path,
    });
    projects.set(projectId, rows);
  }
  return [...projects].filter(([, rows]) => new Set(rows.map((row) => row.branch)).size >= 2);
}

export function BoardBranchPreview(props: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const projects = choices(props.entries);
  const first = projects[0];
  if (!first) return null;
  return (
    <>
      <OctantButton
        type="button"
        variant="ghost"
        title="Preview branches"
        aria-label="Preview branches"
        ref={trigger}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <GitBranch aria-hidden="true" size={16} />
        <span className="board-branch-preview__label">Preview branches</span>
      </OctantButton>
      {open && (
        <BranchDialog
          {...props}
          projects={projects}
          initialProject={first[0]}
          trigger={trigger}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function BranchDialog(
  props: Props & {
    readonly projects: ReturnType<typeof choices>;
    readonly initialProject: Choice["projectId"];
    readonly trigger: RefObject<HTMLButtonElement | null>;
    readonly onClose: () => void;
  },
) {
  const titleId = useId();
  const descriptionId = useId();
  const reasonId = useId();
  const baseInput = useRef<HTMLInputElement>(null);
  const [projectId, setProject] = useState(props.initialProject);
  const [base, setBase] = useState("");
  const [criteria, setCriteria] = useState("");
  const [selected, setSelected] = useState<ReadonlyArray<Choice>>([]);
  const [result, setResult] = useState<CodeBranchPreview>();
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => pending.current?.abort(), []);
  const candidates = props.projects.find(([id]) => id === projectId)?.[1] ?? [];
  const remaining = candidates.filter(
    (row) => !selected.some((item) => item.threadId === row.threadId),
  );
  const snapshot = result?.kind === "preview" ? result : undefined;
  const baseBranch = base.trim();
  const acceptanceCriteria = criteria.trim();
  const reason =
    selected.length < 2
      ? "Choose two to six branches."
      : !baseBranch
        ? "Enter the local base branch."
        : selected.some((row) => row.branch === baseBranch)
          ? "Choose a separate base branch."
          : !acceptanceCriteria
            ? "Describe how to verify the result."
            : new TextEncoder().encode(acceptanceCriteria).length > 4096
              ? "Shorten the acceptance criteria."
              : undefined;

  function invalidate() {
    pending.current?.abort();
    pending.current = undefined;
    setResult(undefined);
    setBusy(false);
  }

  function changeOrder(next: ReadonlyArray<Choice>) {
    invalidate();
    setSelected(next);
  }

  async function check() {
    if (pending.current || reason) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setResult(undefined);
    try {
      const answer = await props.preview(
        {
          projectId,
          baseBranch,
          acceptanceCriteria,
          sources: selected.map(({ threadId, checkoutId, branch }) => ({
            threadId,
            checkoutId,
            branch,
          })),
          ...(snapshot ? { expectedRevision: snapshot.revision } : {}),
        },
        request.signal,
      );
      if (!request.signal.aborted) setResult(answer);
    } catch {
      if (!request.signal.aborted)
        setResult({
          kind: "refused",
          message:
            "The host could not check these branches. Check your access and the local branch names.",
        });
    } finally {
      if (pending.current === request) {
        pending.current = undefined;
        setBusy(false);
      }
    }
  }

  return (
    <OctantDialog
      open
      label="Preview branches"
      labelledBy={titleId}
      describedBy={descriptionId}
      className="board-branch-preview"
      initialFocus={baseInput}
      restoreFocus={props.trigger}
      onClose={props.onClose}
    >
      <OctantDialogHeader
        title="Preview branches"
        titleId={titleId}
        descriptionId={descriptionId}
        description="This preview changes nothing. Integration needs separate authorization."
      />
      <div className="board-branch-preview__fields">
        <label>
          Project
          <OctantSelectField
            aria-label="Project"
            value={projectId}
            options={props.projects.map(([id]) => ({
              id,
              label: props.projectNames.get(id) ?? id,
            }))}
            onValueChange={(value) => {
              const next = props.projects.find(([id]) => id === value);
              if (!next || next[0] === projectId) return;
              changeOrder([]);
              setProject(next[0]);
              setBase("");
              setCriteria("");
            }}
          />
        </label>
        <label>
          Base branch
          <OctantInput
            ref={baseInput}
            placeholder="e.g. main"
            autoComplete="off"
            spellCheck={false}
            maxLength={255}
            value={base}
            onChange={(event) => {
              invalidate();
              setBase(event.target.value);
            }}
          />
        </label>
      </div>
      {snapshot && (
        <div className="board-branch-preview__commit">
          Base commit <code>{snapshot.base.commit}</code>
        </div>
      )}
      <label>
        Acceptance criteria
        <OctantTextarea
          rows={2}
          maxLength={4096}
          placeholder="How will you verify the combined result?"
          value={criteria}
          onChange={(event) => {
            invalidate();
            setCriteria(event.target.value);
          }}
        />
      </label>
      <div className="board-branch-preview__count" aria-live="polite">
        Source order · {selected.length} of 6 selected
      </div>
      <ol aria-label="Source branches" className="board-branch-preview__rows">
        {[...selected, ...remaining].map((row, index) => {
          const checked = index < selected.length;
          const pin = snapshot?.sources[index];
          const duplicate = selected.some(
            (item) => item.checkoutId === row.checkoutId || item.branch === row.branch,
          );
          function move(delta: number) {
            if (index + delta < 0 || index + delta >= selected.length) return;
            const next = selected.slice();
            next.splice(index, 1);
            next.splice(index + delta, 0, row);
            changeOrder(next);
          }
          return (
            <li key={row.threadId}>
              <div className="board-branch-preview__row">
                <label>
                  <OctantCheckbox
                    checked={checked}
                    disabled={
                      !checked && (selected.length === 6 || duplicate || row.branch === baseBranch)
                    }
                    aria-label={`Select ${row.branch} from ${row.title}`}
                    onChange={() =>
                      changeOrder(
                        checked
                          ? selected.filter((item) => item.threadId !== row.threadId)
                          : [...selected, row],
                      )
                    }
                  />
                  <span>
                    {checked ? `${index + 1}. ` : ""}
                    {row.branch}
                    {pin && (
                      <span className="board-branch-preview__state">
                        {pin.state === "included" ? " · Already included" : " · Clean"}
                        {pin.dependsOn.length > 0
                          ? ` · Depends on ${pin.dependsOn.join(", ")}`
                          : ""}
                      </span>
                    )}
                  </span>
                </label>
                {checked && (
                  <div className="board-branch-preview__order">
                    <OctantIconButton
                      label={`Move ${row.branch} up`}
                      aria-disabled={index === 0}
                      onClick={() => move(-1)}
                    >
                      <ArrowUp size={16} />
                    </OctantIconButton>
                    <OctantIconButton
                      label={`Move ${row.branch} down`}
                      aria-disabled={index === selected.length - 1}
                      onClick={() => move(1)}
                    >
                      <ArrowDown size={16} />
                    </OctantIconButton>
                  </div>
                )}
              </div>
              <div className="board-branch-preview__detail">
                {props.onOpenThread ? (
                  <OctantButton
                    variant="link"
                    size="sm"
                    onClick={() => {
                      props.onClose();
                      props.onOpenThread?.({ threadId: row.threadId, projectId: row.projectId });
                    }}
                  >
                    {row.title}
                  </OctantButton>
                ) : (
                  row.title
                )}
                {" · "}
                {row.worktree}
                {pin && <code>{pin.commit}</code>}
              </div>
            </li>
          );
        })}
      </ol>
      {result?.kind === "refused" && (
        <OctantAlert layout="row" tone="warning">
          {result.message}
        </OctantAlert>
      )}
      {snapshot && (
        <OctantAlert layout="row" tone="success">
          No conflicts in this order. Criteria still need testing.
        </OctantAlert>
      )}
      <OctantDialogFooter reason={reason} reasonId={reasonId}>
        <OctantButton variant="outline" onClick={props.onClose}>
          Close
        </OctantButton>
        <OctantButton
          disabled={busy || !!reason}
          aria-describedby={reason ? reasonId : undefined}
          onClick={() => void check()}
        >
          {busy ? "Checking…" : snapshot ? "Recheck" : "Check branches"}
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
