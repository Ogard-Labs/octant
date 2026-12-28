import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { ProjectRepositorySuggestion } from "@octant/contracts/project-repository-config";
import type { ProjectActionSuggestion } from "@octant/contracts/project-terminals";
import {
  MAX_PROJECT_ACTIONS,
  decodeProjectActions,
  type ProjectAction,
  type ProjectSummary,
} from "@octant/contracts/projects";
import { Plus, X } from "../ui/icons";
import { useEffect, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantInput } from "../ui/base/OctantInput";

type BoundProjectSummary = Extract<ProjectSummary, { readonly type: FolderBoundRoute }>;

export interface ProjectActionsSectionProps {
  readonly project: Pick<BoundProjectSummary, "id" | "actions"> & {
    readonly type?: FolderBoundRoute;
  };
  /** Asks the host what the Project's files suggest; absent when this window has no route to it. */
  readonly client?: Pick<ProjectTerminalClient, "execute">;
  readonly onChange: (actions: ReadonlyArray<ProjectAction>) => Promise<boolean>;
  readonly disabled?: boolean;
}

interface Row {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly directory: string;
  readonly preparesWorktrees?: true | undefined;
}

type Suggestions =
  | { readonly status: "loading" }
  | { readonly status: "failed" }
  | {
      readonly status: "loaded";
      readonly suggestions: ReadonlyArray<ProjectActionSuggestion>;
      readonly repository?: ProjectRepositorySuggestion | undefined;
    };

/** The last repository file the person added from, so a later edit of it can be called out. */
const adoptedKey = (projectId: unknown) => `octant.repository-suggestions.${String(projectId)}`;
const readAdopted = (projectId: unknown): string | undefined => {
  try {
    return localStorage.getItem(adoptedKey(projectId)) ?? undefined;
  } catch {
    return undefined;
  }
};

const rowsOf = (actions: ReadonlyArray<ProjectAction> | undefined): ReadonlyArray<Row> =>
  (actions ?? []).map((action) => ({ ...action, id: String(action.id) }));

/** The list a draft saves, or why it cannot be saved yet. */
function actionsOf(rows: ReadonlyArray<Row>): ReadonlyArray<ProjectAction> | undefined {
  try {
    return decodeProjectActions(
      rows.map((row) => ({
        id: row.id,
        name: row.name,
        command: row.command,
        directory: row.directory.trim() === "" ? "." : row.directory.trim(),
        ...(row.preparesWorktrees === true ? { preparesWorktrees: true } : {}),
      })),
    );
  } catch {
    return undefined;
  }
}

/**
 * A checkout Project's named terminal actions: a command and the folder it runs in,
 * shown as buttons in the Project header and the command palette. The person
 * writes each one or confirms a suggestion from the Project's own files; the
 * host decides whether the list may be saved and what running one may do.
 */
export function ProjectActionsSection(props: ProjectActionsSectionProps) {
  const saved = props.project.actions;
  const [rows, setRows] = useState<ReadonlyArray<Row>>(() => rowsOf(saved));
  // When another window saves a list, the draft follows it; otherwise a save
  // would send a stale draft under the refreshed version.
  const filledKey = JSON.stringify(saved ?? null);
  const [filledFrom, setFilledFrom] = useState(filledKey);
  if (filledFrom !== filledKey) {
    setFilledFrom(filledKey);
    setRows(rowsOf(saved));
  }
  const [pending, setPending] = useState(false);
  const [suggested, setSuggested] = useState<Suggestions>({ status: "loading" });
  const { client } = props;
  const projectId = props.project.id;
  useEffect(() => {
    if (client === undefined) {
      setSuggested({ status: "failed" });
      return undefined;
    }
    const controller = new AbortController();
    setSuggested({ status: "loading" });
    client.execute({ kind: "suggest-actions", projectId }, controller.signal).then(
      (answer) => {
        if (controller.signal.aborted) return;
        setSuggested(
          answer.kind === "project-action-suggestions"
            ? {
                status: "loaded",
                suggestions: answer.suggestions,
                repository: answer.repository,
              }
            : { status: "failed" },
        );
      },
      () => {
        if (!controller.signal.aborted) setSuggested({ status: "failed" });
      },
    );
    return () => controller.abort();
  }, [client, projectId]);

  const disabled = props.disabled === true || pending;
  const draft = actionsOf(rows);
  const changed = JSON.stringify(draft ?? rows) !== JSON.stringify(saved ?? []);
  const offered =
    suggested.status === "loaded"
      ? suggested.suggestions.filter(
          (suggestion) => !rows.some((row) => row.command === suggestion.command),
        )
      : [];

  const repository = suggested.status === "loaded" ? suggested.repository : undefined;
  const repositoryOffered =
    repository?.status === "found"
      ? repository.actions.filter(
          (action) =>
            !rows.some(
              (row) => row.command === action.command && row.directory === action.directory,
            ),
        )
      : [];
  // Action names are unique ignoring case, so an edited command under a saved
  // name has to take that row's place or the draft could not be saved.
  const sameName = (name: string) =>
    rows.find((row) => row.name.toLowerCase() === name.toLowerCase());
  const [adopted, setAdopted] = useState<string | undefined>(undefined);
  const changedFile =
    repository?.status === "found" &&
    readAdopted(projectId) !== undefined &&
    readAdopted(projectId) !== repository.digest;

  const update = (id: string, patch: Partial<Row>) =>
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  const add = (row: Omit<Row, "id">) =>
    setRows((current) => [...current, { id: crypto.randomUUID(), ...row }]);
  // A replaced command was not the one reviewed for automatic worktree setup.
  const replace = (name: string, row: Omit<Row, "id">) =>
    setRows((current) =>
      current.map((other) =>
        other.name.toLowerCase() === name.toLowerCase() ? { id: other.id, ...row } : other,
      ),
    );

  async function save() {
    if (draft === undefined) return;
    setPending(true);
    try {
      const saved = await props.onChange(draft);
      if (saved && adopted !== undefined) {
        try {
          localStorage.setItem(adoptedKey(projectId), adopted);
        } catch {
          // Without storage the next change of the file is simply not called out.
        }
      }
    } finally {
      setPending(false);
    }
  }

  const headingId = `project-actions-${props.project.id}`;
  return (
    <section aria-labelledby={headingId} className="project-provider-policy project-actions">
      <div className="project-provider-policy__header">
        <div>
          <h2 id={headingId}>Actions</h2>
          <p>
            Named commands like Run, Test, or Dev. Each shows as a button in this Project's header
            and in the command palette. Review its folder and branch before starting a dedicated run
            with output, exit status and Stop beside the thread.
          </p>
        </div>
      </div>
      {rows.map((row) => (
        <div className="project-actions__row" key={row.id}>
          <OctantInput
            aria-label="Action name"
            disabled={disabled}
            maxLength={40}
            onChange={(event) => update(row.id, { name: event.target.value })}
            placeholder="Name"
            value={row.name}
          />
          <OctantInput
            aria-label="Action command"
            disabled={disabled}
            maxLength={1_000}
            onChange={(event) => update(row.id, { command: event.target.value })}
            placeholder="Command"
            value={row.command}
          />
          <OctantInput
            aria-label="Action folder"
            disabled={disabled}
            onChange={(event) => update(row.id, { directory: event.target.value })}
            placeholder="Folder (project root)"
            value={row.directory === "." ? "" : row.directory}
          />
          <OctantButton
            aria-label={`Remove ${row.name === "" ? "action" : row.name}`}
            disabled={disabled}
            onClick={() => setRows((current) => current.filter((other) => other.id !== row.id))}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <X aria-hidden="true" size={16} />
          </OctantButton>
          {props.project.type !== THREAD_ROUTE.checkout ? null : (
            <label className="project-actions__preparation">
              <OctantCheckbox
                checked={row.preparesWorktrees === true}
                disabled={disabled}
                onChange={(event) =>
                  setRows((current) =>
                    current.map((other) => {
                      const { preparesWorktrees: _preparesWorktrees, ...rest } = other;
                      return event.target.checked
                        ? {
                            ...rest,
                            ...(other.id === row.id ? { preparesWorktrees: true as const } : {}),
                          }
                        : other.id === row.id
                          ? rest
                          : other;
                    }),
                  )
                }
              />
              <span>
                I reviewed this command and folder; prepare new worktrees automatically with thread
                access. Secrets and the parent environment are not copied.
              </span>
            </label>
          )}
        </div>
      ))}
      {changed && draft === undefined ? (
        <OctantFieldError>
          Each action needs a unique name, a one-line command, and a folder in the Project.
        </OctantFieldError>
      ) : null}
      {offered.length === 0 ? (
        suggested.status === "loading" ? (
          <p className="project-provider-policy__hint" role="status">
            Looking for commands in this Project's files…
          </p>
        ) : null
      ) : (
        <div className="project-actions__suggestions" role="group" aria-label="Suggested actions">
          <p className="project-provider-policy__hint">
            Found in this Project's files. Add the ones you want.
          </p>
          {offered.map((suggestion) => (
            <OctantButton
              disabled={disabled || rows.length >= MAX_PROJECT_ACTIONS}
              key={`${suggestion.source}:${suggestion.command}`}
              onClick={() =>
                add({
                  name: suggestion.name,
                  command: suggestion.command,
                  directory: suggestion.directory,
                })
              }
              size="sm"
              type="button"
              variant="ghost"
            >
              <Plus aria-hidden="true" size={16} />
              {suggestion.name}
              <span className="project-actions__source">
                {suggestion.command} · {suggestion.source}
              </span>
            </OctantButton>
          ))}
        </div>
      )}
      {repository?.status === "refused" ? (
        <p className="project-provider-policy__hint" role="status">
          {repository.message}
        </p>
      ) : null}
      {changedFile ? (
        <p className="project-provider-policy__hint" role="status">
          The repository's suggestions changed
        </p>
      ) : null}
      {repositoryOffered.length === 0 ? null : (
        <div
          className="project-actions__suggestions project-actions__repository"
          role="group"
          aria-label="From the repository"
        >
          <p className="project-provider-policy__hint">
            From the repository. Nothing is saved or run until you read each command, add it and
            save.
          </p>
          {repositoryOffered.map((action) => {
            const replacing = sameName(action.name) !== undefined;
            return (
              <div className="project-actions__suggestion" key={action.name}>
                <OctantButton
                  aria-label={`${replacing ? "Replace" : "Use"} ${action.name}`}
                  disabled={disabled || (!replacing && rows.length >= MAX_PROJECT_ACTIONS)}
                  onClick={() => {
                    const next = {
                      name: action.name,
                      command: action.command,
                      directory: action.directory,
                    };
                    if (replacing) replace(action.name, next);
                    else add(next);
                    if (repository?.status === "found") setAdopted(repository.digest);
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {replacing ? null : <Plus aria-hidden="true" size={16} />}
                  {replacing ? `Replace ${action.name}` : action.name}
                </OctantButton>
                <div>
                  <code>{action.command}</code>
                  {action.directory === "." ? null : (
                    <span className="project-actions__source">in {action.directory}</span>
                  )}
                </div>
                {repository?.status === "found" &&
                repository.setupAction?.toLowerCase() === action.name.toLowerCase() ? (
                  <span className="project-actions__source project-actions__note">
                    The repository suggests this as the worktree setup recipe. Enabling it stays
                    your review step below.
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
      <div>
        <OctantButton
          disabled={disabled || rows.length >= MAX_PROJECT_ACTIONS}
          onClick={() => add({ name: "", command: "", directory: "." })}
          size="sm"
          type="button"
          variant="ghost"
        >
          Add action
        </OctantButton>
        <OctantButton
          disabled={disabled || !changed || draft === undefined}
          onClick={() => void save()}
          size="sm"
          type="button"
          variant="secondary"
        >
          Save actions
        </OctantButton>
      </div>
    </section>
  );
}
