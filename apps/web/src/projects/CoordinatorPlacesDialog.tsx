import type {
  CoordinatorChangeEffect,
  CoordinatorPlaces,
  CoordinatorWorkerLevel,
} from "@octant/contracts";
import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { scrollFadeRef } from "../ui/scrollFade";
import { COORDINATOR_WORKER_LEVELS } from "./coordinatorChoices";
import {
  coordinatorPlaceRows,
  EFFECT_HEADINGS,
  foldersFull,
  placesFrom,
  placesSentence,
  projectsFull,
  samePlaces,
  toggleFolder,
  toggleProject,
} from "./coordinatorPlaces";
import "./coordinator-places-dialog.css";

/** What a scope change reaches, as the host lists it, or why it cannot be saved. */
export type CoordinatorPlacesPreview =
  | {
      readonly status: "ready";
      readonly digest: string;
      readonly effects: ReadonlyArray<CoordinatorChangeEffect>;
    }
  | { readonly status: "refused"; readonly message: string };

export interface CoordinatorPlacesChoice {
  readonly places: CoordinatorPlaces;
  /** Present once the host listed what the change reaches. */
  readonly digest?: string;
  /** Read only while the dialog makes a coordinator. */
  readonly workerLevel?: CoordinatorWorkerLevel;
}

const CHANGED_ELSEWHERE =
  "The places changed elsewhere while this was open. The list now shows what is saved. Make your change again.";
const NO_MATCH = "No other Project or folder matches.";

/** From here the list has a search field. Fewer are read at a glance. */
const SEARCH_FROM = 9;

/**
 * Where a coordinator may start workers beside its home Project
 * (docs/design/coordinator-threads.md § Projects and folders). The same dialog
 * serves a draft, a thread about to coordinate and a running coordinator. For
 * the last, `preview` asks the host what the change reaches. A change that
 * reaches work is shown as a second step of this dialog before it is saved.
 */
export function CoordinatorPlacesDialog(props: {
  /** What the dialog is about: the thread's title, or none for a draft. */
  readonly thread?: string;
  readonly home: ProjectId;
  readonly projects: ReadonlyArray<ProjectSummary>;
  /** What is saved now. A save made on anything older is not sent. */
  readonly places: CoordinatorPlaces;
  /** The thread does not coordinate yet, so the workers' level is chosen here too. */
  readonly makes?: boolean;
  /** The role was saved and the places were not: the level stands as it was chosen. */
  readonly levelSaved?: boolean;
  readonly preview?: (places: CoordinatorPlaces) => Promise<CoordinatorPlacesPreview>;
  /** Resolves with why the host refused, and with nothing once it is saved. */
  readonly onSave: (choice: CoordinatorPlacesChoice) => Promise<string | undefined>;
  readonly onClose: () => void;
}) {
  const saved = placesFrom(props.home, props.places);
  // The rows a closed Project keeps come from what was saved, so a Project
  // that is unticked here stays listed and nothing below it moves.
  const openOn = () => ({
    places: saved,
    rows: coordinatorPlaceRows({ home: props.home, projects: props.projects, places: saved }),
  });
  const [{ places: opened, rows }, setOpened] = useState(openOn);
  const [places, setPlaces] = useState(saved);
  const makes = props.makes === true && props.levelSaved !== true;
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState<CoordinatorWorkerLevel>();
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  const [reach, setReach] = useState<Extract<CoordinatorPlacesPreview, { status: "ready" }>>();
  const titleId = useId();
  const detailId = useId();
  const statusId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const answer = useRef<HTMLButtonElement>(null);
  const waited = useRef(false);
  useLayoutEffect(() => {
    // A held button gives up the focus. Nothing else took it, so it comes back.
    const lost =
      document.activeElement === document.body ||
      document.activeElement?.contains(answer.current) === true;
    if (waited.current && !pending && (lost || document.activeElement === answer.current)) {
      answer.current?.focus();
    }
    waited.current = pending;
  }, [pending]);
  // Cancel answers also while the computer does not. What was asked then goes
  // no further, and its late answer closes nothing that opened since.
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);
  // A long refusal takes its room from the bottom of the list. The step keeps
  // the height it had, so the dialog and every row stay where they are.
  const list = useRef<HTMLDivElement>(null);
  const room = useRef("");
  useLayoutEffect(() => {
    if (list.current === null) return;
    if (refusal === undefined) {
      list.current.style.height = "";
      room.current = getComputedStyle(list.current).height;
    } else {
      list.current.style.height = room.current;
    }
  });
  const step = reach === undefined ? "list" : "reach";
  const readStep = useRef(step);
  useEffect(() => {
    if (readStep.current === step) return;
    readStep.current = step;
    title.current?.focus();
  }, [step]);
  const back = () => setReach(undefined);
  const clearSearch = () => {
    setQuery("");
    search.current?.focus();
  };

  const change = (next: CoordinatorPlaces) => {
    setRefusal(undefined);
    setPlaces(next);
  };
  const wanted = query.trim().toLowerCase();
  const shown = rows.filter(
    (row) =>
      row.home ||
      [row.name, ...row.folders.map((folder) => folder.label)].some((text) =>
        text.toLowerCase().includes(wanted),
      ),
  );

  /** Whether this dialog's list is older than what is saved. It then shows that. */
  const changedElsewhere = () => {
    if (samePlaces(saved, opened)) return false;
    setOpened(openOn());
    setPlaces(saved);
    setReach(undefined);
    setRefusal(CHANGED_ELSEWHERE);
    return true;
  };
  const noMatch = shown.length < 2 && wanted !== "";

  const commit = async (digest?: string) => {
    const refused = await props.onSave({
      places,
      ...(digest === undefined ? {} : { digest }),
      ...(level === undefined ? {} : { workerLevel: level }),
    });
    if (left.current) return;
    setReach(undefined);
    if (refused === undefined) props.onClose();
    else setRefusal(refused);
  };
  const run = async (act: () => Promise<void>) => {
    setPending(true);
    setRefusal(undefined);
    try {
      await act();
    } catch {
      setReach(undefined);
      setRefusal("This computer did not answer. Nothing was changed. Try again.");
    } finally {
      setPending(false);
    }
  };
  const save = () => {
    if (changedElsewhere()) return;
    if (!makes && samePlaces(places, saved)) {
      props.onClose();
      return;
    }
    void run(async () => {
      if (props.preview === undefined) return commit();
      const preview = await props.preview(places);
      if (left.current) return;
      if (preview.status === "refused") setRefusal(preview.message);
      else if (preview.effects.length > 0) setReach(preview);
      else await commit(preview.digest);
    });
  };

  return (
    <OctantDialog
      className="coordinator-places-dialog"
      describedBy={detailId}
      initialFocus={title}
      label="Projects & folders"
      labelledBy={titleId}
      onClose={() => {
        if (reach === undefined) props.onClose();
        else back();
      }}
      onEscape={reach === undefined && query !== "" ? clearSearch : undefined}
      open
    >
      <OctantDialogHeader
        description={
          reach !== undefined ? (
            "This affects work already handed out."
          ) : props.thread === undefined ? (
            "Where this coordinator may start workers."
          ) : (
            <span className="coordinator-places-dialog__about">
              Where <span title={props.thread}>{props.thread}</span> may start workers.
            </span>
          )
        }
        descriptionId={detailId}
        key={step}
        title={reach === undefined ? "Projects & folders" : "Change where this coordinator works?"}
        titleId={titleId}
        titleRef={title}
      />
      {/* The list stays under the second step, out of reach, so Back finds every
          tick and the dialog keeps its size and place. */}
      <div className="coordinator-places-dialog__steps">
        <div className="coordinator-places-dialog__step" inert={reach !== undefined} ref={list}>
          {props.makes === true ? (
            <div className="coordinator-places-dialog__level">
              <span>Workers start at</span>
              <OctantSelectField
                aria-label="Workers start at"
                disabled={!makes || pending}
                onValueChange={(value) =>
                  setLevel(COORDINATOR_WORKER_LEVELS.find((entry) => entry.id === value)?.level)
                }
                options={COORDINATOR_WORKER_LEVELS.map((entry) => ({
                  id: entry.id,
                  label: entry.menuLabel,
                }))}
                value={level ?? ""}
              />
            </div>
          ) : null}
          {rows.length < SEARCH_FROM ? null : (
            <OctantInput
              aria-label="Search Projects and folders"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search Projects and folders"
              ref={search}
              type="search"
              value={query}
            />
          )}
          <ul
            aria-label="Projects"
            className="coordinator-places-dialog__list scroll-fade"
            data-searched={rows.length < SEARCH_FROM ? undefined : ""}
            ref={scrollFadeRef}
          >
            {shown.map((row) => {
              const chosen =
                row.home || places.projectIds.some((id) => String(id) === String(row.projectId));
              const detail = row.home ? "Home Project. Always part of it." : row.closed;
              return (
                <li key={String(row.projectId)}>
                  <label className="coordinator-places-dialog__row">
                    <OctantCheckbox
                      checked={chosen}
                      disabled={
                        pending ||
                        row.home ||
                        (!chosen && (row.closed !== undefined || projectsFull(places)))
                      }
                      onChange={() => change(toggleProject(places, row.projectId))}
                    />
                    <span className="coordinator-places-dialog__name">
                      <span>{row.name}</span>
                      {detail === undefined ? null : (
                        <span className="oct-row-detail">{detail}</span>
                      )}
                    </span>
                  </label>
                  {row.folders.length === 0 ? null : (
                    <ul aria-label={`Folders in ${row.name}`}>
                      {row.folders.map((folder) => {
                        const ticked = places.folders.some(
                          (entry) => String(entry.folderId) === String(folder.folderId),
                        );
                        return (
                          <li key={String(folder.folderId)}>
                            <label className="coordinator-places-dialog__row">
                              <OctantCheckbox
                                checked={ticked}
                                disabled={
                                  pending ||
                                  !chosen ||
                                  (!ticked && (row.closed !== undefined || foldersFull(places)))
                                }
                                onChange={() =>
                                  change(
                                    toggleFolder(places, {
                                      projectId: row.projectId,
                                      folderId: folder.folderId,
                                    }),
                                  )
                                }
                              />
                              <span className="coordinator-places-dialog__name">
                                {folder.label}
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
            {noMatch ? (
              <li className="oct-row-detail">
                {NO_MATCH}{" "}
                <OctantButton onClick={clearSearch} type="button" variant="link">
                  Clear search
                </OctantButton>
              </li>
            ) : null}
          </ul>
          {rows.length < SEARCH_FROM ? null : (
            <p className="sr-only" role="status">
              {noMatch ? NO_MATCH : ""}
            </p>
          )}
          {/* One place for the outcome and for a refusal, so a tick or a refused
          save never moves the answers under it. */}
          <div
            aria-live="polite"
            className="coordinator-places-dialog__status scroll-fade"
            data-refused={refusal === undefined ? undefined : ""}
            id={statusId}
            ref={scrollFadeRef}
          >
            {refusal === undefined ? (
              <p className="oct-row-detail">
                {placesSentence(rows, places)}
                {projectsFull(places) ? " That is the most Projects one coordinator can have." : ""}
                {foldersFull(places) ? " That is the most folders one coordinator can have." : ""}
              </p>
            ) : (
              <OctantAlert layout="row" tone="danger">
                {refusal}
              </OctantAlert>
            )}
          </div>
        </div>
        {reach === undefined ? null : (
          <div className="coordinator-places-dialog__step" data-reach="">
            <p className="oct-row-detail">
              No thread is deleted. If you add a place back later, you approve its work again.
            </p>
            <PlacesReach effects={reach.effects} projects={props.projects} />
          </div>
        )}
      </div>
      {reach === undefined ? (
        <OctantDialogFooter key="list-answers">
          <OctantButton onClick={props.onClose} type="button" variant="secondary">
            Cancel
          </OctantButton>
          <OctantButton disabled={pending} onClick={save} ref={answer} type="button">
            {makes ? "Make coordinator" : "Save"}
          </OctantButton>
        </OctantDialogFooter>
      ) : (
        <OctantDialogFooter key="reach-answers">
          <OctantButton onClick={back} type="button" variant="secondary">
            Back
          </OctantButton>
          <OctantButton
            disabled={pending}
            onClick={(event) => {
              // The second press of a double click on Save lands here, unread.
              if (event.detail > 1 || changedElsewhere()) return;
              void run(() => commit(reach.digest));
            }}
            type="button"
          >
            Save changes
          </OctantButton>
        </OctantDialogFooter>
      )}
    </OctantDialog>
  );
}

/** The work a change reaches, by what happens to it. */
function PlacesReach(props: {
  readonly effects: ReadonlyArray<CoordinatorChangeEffect>;
  readonly projects: ReadonlyArray<ProjectSummary>;
}) {
  const nameOf = (id: ProjectId) =>
    props.projects.find((project) => String(project.id) === String(id))?.name ?? "another Project";
  return (
    <div className="coordinator-places-dialog__reach scroll-fade" ref={scrollFadeRef}>
      {EFFECT_HEADINGS.map(({ kind, heading }) => {
        const effects = props.effects.filter((effect) => effect.kind === kind);
        return effects.length === 0 ? null : (
          <section key={kind}>
            <h3>{heading}</h3>
            <ul>
              {effects.map((effect) => (
                <li key={String(effect.subjectId)}>
                  {effect.title === undefined
                    ? `Work in ${nameOf(effect.projectId)}`
                    : `${effect.title} · ${nameOf(effect.projectId)}`}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
