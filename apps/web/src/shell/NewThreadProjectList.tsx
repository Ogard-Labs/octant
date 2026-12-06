import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ProjectId } from "@octant/contracts/projects";
import { homeRelativePath } from "../lib/homeRelativePath";
import { isApplePlatform } from "../platform";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantKbd } from "../ui/base/OctantKbd";
import {
  OctantListbox,
  OctantListboxInput,
  OctantListboxOption,
  useOctantListbox,
} from "../ui/base/OctantListbox";
import { CornerDownLeft, Search } from "../ui/icons";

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
  readonly projects: ReadonlyArray<NewThreadProjectChoice>;
  readonly currentProjectId?: ProjectId | undefined;
  /** Whether the mode can start a thread with no folder, which No project offers. */
  readonly offersNoProject: boolean;
  /** The Project picked, or undefined for No project. */
  readonly onPick: (projectId: ProjectId | undefined) => void;
  /** Escape or a press outside: nothing changes. */
  readonly onClose: () => void;
}

type Row =
  | { readonly kind: "project"; readonly project: NewThreadProjectChoice }
  | { readonly kind: "no-project" };

const RESULTS_ID = "new-thread-projects-results";
const NO_PROJECT_LABEL = "No project";

function optionId(index: number): string {
  return `new-thread-projects-option-${index}`;
}

/**
 * The current Project first, then the rest in the catalog's order, narrowed by
 * what the person typed against the name and the folder. No project ends the
 * list where the mode offers it and the words still match it.
 */
export function newThreadProjectRows(input: {
  readonly projects: ReadonlyArray<NewThreadProjectChoice>;
  readonly currentProjectId?: ProjectId | undefined;
  readonly offersNoProject: boolean;
  readonly query: string;
}): ReadonlyArray<Row> {
  const query = input.query.trim().toLowerCase();
  const matches = (text: string) => query === "" || text.toLowerCase().includes(query);
  const isCurrent = (project: NewThreadProjectChoice) =>
    input.currentProjectId !== undefined && String(project.id) === String(input.currentProjectId);
  const ordered = [
    ...input.projects.filter(isCurrent),
    ...input.projects.filter((project) => !isCurrent(project)),
  ];
  return [
    ...ordered
      .filter((project) => matches(project.name) || matches(project.folder))
      .map((project): Row => ({ kind: "project", project })),
    ...(input.offersNoProject && matches(NO_PROJECT_LABEL)
      ? [{ kind: "no-project" } as const]
      : []),
  ];
}

/**
 * Where New thread starts: a list of Projects over the window. Picking one
 * opens a ready draft in it; Escape closes the list and changes nothing
 * (maintainer decision, 2026-12-05). The first nine Projects answer Mod+1 to
 * Mod+9, so a person who knows the order never leaves the keyboard's home row.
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
        query,
      }),
    [props.currentProjectId, props.offersNoProject, props.projects, query],
  );
  const pick = (row: Row | undefined) => {
    if (row === undefined) return;
    props.onPick(row.kind === "project" ? row.project.id : undefined);
  };
  const listbox = useOctantListbox({
    count: rows.length,
    onActivate: (index) => pick(rows[index]),
  });
  const active = listbox.activeIndex;
  const numbered: ReadonlyArray<Row> = rows.filter((row) => row.kind === "project").slice(0, 9);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const mod = apple ? event.metaKey : event.ctrlKey;
    if (mod && !event.altKey && !event.shiftKey && /^[1-9]$/.test(event.key)) {
      const row = numbered[Number(event.key) - 1];
      if (row === undefined) return;
      event.preventDefault();
      pick(row);
      return;
    }
    listbox.handleKeyDown(event);
  };
  return (
    <OctantDialog
      className="command-palette new-thread-projects"
      initialFocus={inputRef}
      label="Start a thread in"
      onClose={props.onClose}
      open
      popupId="new-thread-projects-dialog"
    >
      <div className="command-palette__field">
        <Search aria-hidden="true" size={14} />
        <OctantListboxInput
          activeDescendantId={active >= 0 && rows.length > 0 ? optionId(active) : undefined}
          aria-label="Search Projects"
          autoComplete="off"
          controlsId={RESULTS_ID}
          expanded={rows.length > 0}
          onChange={(event) => {
            setQuery(event.target.value);
            listbox.setActiveIndex(0);
          }}
          onKeyDown={onKeyDown}
          placeholder="Start a thread in…"
          ref={inputRef}
          value={query}
        />
      </div>
      <OctantListbox
        activeDescendantId={active >= 0 && rows.length > 0 ? optionId(active) : undefined}
        aria-label="Projects"
        className="command-palette__results"
        id={RESULTS_ID}
      >
        {rows.length === 0 ? <p className="command-palette__empty">No Project matches.</p> : null}
        {rows.map((row, index) => {
          const number = numbered.indexOf(row) + 1;
          const current =
            row.kind === "project" &&
            props.currentProjectId !== undefined &&
            String(row.project.id) === String(props.currentProjectId);
          const detail =
            row.kind === "no-project"
              ? "A thread with no folder"
              : row.project.folder === ""
                ? row.project.location
                : `${row.project.location} · ${homeRelativePath(row.project.folder)}`;
          return (
            <OctantListboxOption
              as="div"
              className="command-palette__result new-thread-projects__row"
              data-active={index === active}
              id={optionId(index)}
              key={row.kind === "project" ? String(row.project.id) : "no-project"}
              onClick={() => pick(row)}
              onMouseMove={() => listbox.setActiveIndex(index)}
              selected={index === active}
              {...(row.kind === "project" && row.project.folder !== ""
                ? { title: row.project.folder }
                : {})}
            >
              <span className="command-palette__result-title new-thread-projects__name">
                {row.kind === "project" ? row.project.name : NO_PROJECT_LABEL}
              </span>
              <span className="command-palette__result-detail">{detail}</span>
              {current ? <span className="new-thread-projects__current">Current</span> : null}
              {number > 0 ? (
                <OctantKbd className="command-palette__shortcut">
                  {apple ? `⌘${number}` : `Ctrl+${number}`}
                </OctantKbd>
              ) : null}
              <span
                aria-hidden={index !== active}
                className="command-palette__result-hint"
                data-visible={index === active}
              >
                <CornerDownLeft aria-hidden="true" size={12} />
                <span>Enter</span>
              </span>
            </OctantListboxOption>
          );
        })}
      </OctantListbox>
      <footer className="command-palette__footer">
        <p className="command-palette__scope" role="note">
          Nothing starts until you send the first message.
        </p>
        <span aria-hidden="true" className="command-palette__close-hint">
          <OctantKbd>Esc</OctantKbd>
          <span>Close</span>
        </span>
      </footer>
    </OctantDialog>
  );
}
