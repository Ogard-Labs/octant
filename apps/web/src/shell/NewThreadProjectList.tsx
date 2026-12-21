import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ProjectId } from "@octant/contracts/projects";

// Shared with the Projects page, which names a Project's folder the same way.
export { shortFolderPath } from "../lib/homeRelativePath";
import { isApplePlatform } from "../platform";
import { ProjectMark } from "../projects/ProjectMark";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantKbd } from "../ui/base/OctantKbd";
import {
  OctantListbox,
  OctantListboxInput,
  OctantListboxOption,
  useOctantListbox,
} from "../ui/base/OctantListbox";
import { CircleDashed, Plus, Search } from "../ui/icons";

/** One Project New thread can start in: its name, the computer it is on and its folder. */
export interface NewThreadProjectChoice {
  readonly id: ProjectId;
  readonly name: string;
  /** The computer's name, "Local" for this one. */
  readonly location: string;
  /** The Project's folder; empty for a Project that has none (a Chat Project). */
  readonly folder: string;
}

export interface NewThreadProjectListProps {
  readonly coordinator?: boolean;
  readonly projects: ReadonlyArray<NewThreadProjectChoice>;
  readonly currentProjectId?: ProjectId | undefined;
  /** Whether the picker offers "No project" (starts an unscoped thread or default folder). */
  readonly offersNoProject: boolean;
  /** The Project picked, or undefined for No project. */
  readonly onPick: (projectId: ProjectId | undefined) => void;
  /** Opens the add-project flow directly from the picker. */
  readonly onAddProject?: () => void;
  /** Footer label for Escape (e.g., "Open draft" from the shell, "Close" from an open draft). */
  readonly closeHint?: string;
  /** Escape or a press outside. */
  readonly onClose: () => void;
}

type Row =
  | { readonly kind: "project"; readonly project: NewThreadProjectChoice }
  | { readonly kind: "no-project" }
  | { readonly kind: "add-project" };

const RESULTS_ID = "new-thread-projects-results";
const NO_PROJECT_LABEL = "No project";
const ADD_PROJECT_LABEL = "Add Project…";

/**
 * A folder by its last name; the row's tooltip holds the whole path. A path
 * cut in the middle ("/Volumes/…/repository") was noise beside a name a
 * person reads, and the place it lives is one hover away.
 */
function folderName(folder: string): string {
  return (
    folder
      .split(/[\\/]/)
      .filter((part) => part !== "")
      .at(-1) ?? folder
  );
}

function optionId(index: number): string {
  return `new-thread-projects-option-${index}`;
}

/**
 * The current Project first, then No project (when offered), then the rest in
 * the catalog's order, narrowed by what the person typed against the name and
 * the folder, ending with Add Project… when offered.
 */
export function newThreadProjectRows(input: {
  readonly projects: ReadonlyArray<NewThreadProjectChoice>;
  readonly currentProjectId?: ProjectId | undefined;
  readonly offersNoProject: boolean;
  readonly offersAddProject?: boolean;
  readonly query: string;
}): ReadonlyArray<Row> {
  const query = input.query.trim().toLowerCase();
  const matches = (text: string) => query === "" || text.toLowerCase().includes(query);
  const isCurrent = (project: NewThreadProjectChoice) =>
    input.currentProjectId !== undefined && String(project.id) === String(input.currentProjectId);
  const currentProjects = input.projects
    .filter(isCurrent)
    .filter((project) => matches(project.name) || matches(project.folder))
    .map((project): Row => ({ kind: "project", project }));
  const otherProjects = input.projects
    .filter((project) => !isCurrent(project))
    .filter((project) => matches(project.name) || matches(project.folder))
    .map((project): Row => ({ kind: "project", project }));
  const orderedProjects = [...currentProjects, ...otherProjects];
  const noProject: ReadonlyArray<Row> =
    input.offersNoProject && matches(NO_PROJECT_LABEL) ? [{ kind: "no-project" }] : [];
  const addProject: ReadonlyArray<Row> =
    input.offersAddProject === true && (query === "" || matches("add project"))
      ? [{ kind: "add-project" }]
      : [];
  const [firstProject, ...restProjects] = orderedProjects;
  return [
    ...(firstProject === undefined ? [] : [firstProject]),
    ...noProject,
    ...restProjects,
    ...addProject,
  ];
}

/**
 * Where New thread starts: a searchable Project picker over the window.
 * Picking a Project or No project opens a ready draft there; Add Project…
 * starts the add-project dialog; Escape closes or opens the ready draft screen
 * (maintainer decision, 2026-12-07). The first nine Projects answer Mod+1 to
 * Mod+9, and No project answers Alt+Mod+N.
 */
export function NewThreadProjectList(props: NewThreadProjectListProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const apple = isApplePlatform();
  const rows = useMemo(
    () =>
      newThreadProjectRows({
        projects: props.projects,
        currentProjectId: props.currentProjectId,
        offersNoProject: props.offersNoProject,
        offersAddProject: props.onAddProject !== undefined,
        query,
      }),
    [props.currentProjectId, props.offersNoProject, props.onAddProject, props.projects, query],
  );
  const pick = (row: Row | undefined) => {
    if (row === undefined) return;
    if (row.kind === "add-project") {
      props.onAddProject?.();
      return;
    }
    props.onPick(row.kind === "project" ? row.project.id : undefined);
  };
  const listbox = useOctantListbox({
    count: rows.length,
    onActivate: (index) => pick(rows[index]),
  });
  const active = listbox.activeIndex;
  const clearSearch = () => {
    setQuery("");
    listbox.setActiveIndex(0);
    inputRef.current?.focus();
  };
  const numbered: ReadonlyArray<Row> = rows.filter((row) => row.kind === "project").slice(0, 9);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const mod = apple ? event.metaKey : event.ctrlKey;
    if (mod && !event.altKey && !event.shiftKey && /^[1-9]$/.test(event.key)) {
      // The press is the list's even when no Project holds that number, so
      // the window's thread jumps do not open a thread behind the list.
      event.preventDefault();
      pick(numbered[Number(event.key) - 1]);
      return;
    }
    if (
      props.offersNoProject &&
      mod &&
      event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === "n"
    ) {
      event.preventDefault();
      props.onPick(undefined);
      return;
    }
    listbox.handleKeyDown(event);
  };
  return (
    <OctantDialog
      className="command-palette new-thread-projects"
      initialFocus={inputRef}
      label={props.coordinator ? "Start a coordinator in" : "Start a thread in"}
      onClose={props.onClose}
      open
      popupId="new-thread-projects-dialog"
    >
      <div className="command-palette__field">
        <Search aria-hidden="true" size={16} />
        <OctantListboxInput
          activeDescendantId={active >= 0 && rows.length > 0 ? optionId(active) : undefined}
          aria-label="Search Projects"
          autoComplete="off"
          controlsId={rows.length > 0 ? RESULTS_ID : undefined}
          expanded={rows.length > 0}
          onChange={(event) => {
            setQuery(event.target.value);
            listbox.setActiveIndex(0);
          }}
          onKeyDown={onKeyDown}
          placeholder="Search Projects…"
          ref={inputRef}
          value={query}
        />
      </div>
      {/* The command palette's empty line, outside the list, which holds options only. */}
      {rows.length === 0 ? (
        <p className="command-palette__empty">
          No Projects match.{" "}
          <OctantButton onClick={clearSearch} type="button" variant="link">
            Clear search
          </OctantButton>
        </p>
      ) : (
        <OctantListbox
          activeDescendantId={active >= 0 && rows.length > 0 ? optionId(active) : undefined}
          aria-label="Projects"
          className="command-palette__results new-thread-projects__list"
          id={RESULTS_ID}
        >
          {rows.map((row, index) => {
            const number = row.kind === "project" ? numbered.indexOf(row) + 1 : 0;
            const current =
              row.kind === "project" &&
              props.currentProjectId !== undefined &&
              String(row.project.id) === String(props.currentProjectId);
            // A folder named as its Project is said once, by the name above it.
            const folder = row.kind === "project" ? folderName(row.project.folder) : "";
            const locationPath =
              row.kind === "project"
                ? folder === "" || folder === row.project.name
                  ? row.project.location
                  : `${row.project.location} · ${folder}`
                : "";
            const detail =
              row.kind === "no-project"
                ? "Start without a project"
                : row.kind === "add-project"
                  ? "Choose a folder or clone a repository"
                  : current
                    ? `Current · ${locationPath}`
                    : locationPath;
            const rowKey =
              row.kind === "project"
                ? String(row.project.id)
                : row.kind === "no-project"
                  ? "no-project"
                  : "add-project";
            return (
              <OctantListboxOption
                as="div"
                className="command-palette__result new-thread-projects__row"
                data-active={index === active}
                data-row-kind={row.kind}
                id={optionId(index)}
                key={rowKey}
                onClick={() => pick(row)}
                onMouseMove={() => listbox.setActiveIndex(index)}
                selected={index === active}
                {...(row.kind === "project" && row.project.folder !== ""
                  ? { title: row.project.folder }
                  : {})}
              >
                <span aria-hidden="true" className="command-palette__result-icon">
                  {row.kind === "project" ? (
                    <ProjectMark name={row.project.name} projectId={String(row.project.id)} />
                  ) : row.kind === "no-project" ? (
                    <CircleDashed size={16} />
                  ) : (
                    <Plus size={16} />
                  )}
                </span>
                <span className="command-palette__result-copy">
                  <span className="command-palette__result-title new-thread-projects__name">
                    {row.kind === "project"
                      ? row.project.name
                      : row.kind === "no-project"
                        ? NO_PROJECT_LABEL
                        : ADD_PROJECT_LABEL}
                  </span>
                  <span className="command-palette__result-detail">{detail}</span>
                </span>
                <span className="new-thread-projects__trail">
                  {number > 0 ? (
                    <OctantKbd className="command-palette__shortcut">
                      {apple ? `⌘${number}` : `Ctrl+${number}`}
                    </OctantKbd>
                  ) : row.kind === "no-project" ? (
                    <OctantKbd className="command-palette__shortcut">
                      {apple ? "⌥⌘N" : "Alt+Ctrl+N"}
                    </OctantKbd>
                  ) : null}
                </span>
              </OctantListboxOption>
            );
          })}
        </OctantListbox>
      )}
      <footer className="command-palette__footer">
        <p className="command-palette__scope" role="note">
          Nothing starts until you send the first message.
        </p>
        <span aria-hidden="true" className="command-palette__footer-keys">
          {rows.length === 0 ? null : (
            <span className="command-palette__close-hint">
              <OctantKbd>↵</OctantKbd>
              <span>Select</span>
            </span>
          )}
          <span className="command-palette__close-hint">
            <OctantKbd>Esc</OctantKbd>
            <span>{props.closeHint ?? "Close"}</span>
          </span>
        </span>
      </footer>
    </OctantDialog>
  );
}
