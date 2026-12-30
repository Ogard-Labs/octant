import type {
  CoordinatorChangeEffect,
  CoordinatorPlaces,
  CoordinatorWorkerLevel,
} from "@octant/contracts";
import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import { useId, useRef, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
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

/** From here the list has a search field. Fewer are read at a glance. */
const SEARCH_FROM = 9;

/**
 * Where a coordinator may start workers beside its home Project
 * (docs/design/coordinator-threads.md § Projects and folders). The same dialog
 * serves a draft, a thread about to coordinate and a running coordinator. For
 * the last, `preview` asks the host what the change reaches, and a change that
 * reaches work is confirmed over the list first, so Cancel there keeps every tick.
 */
export function CoordinatorPlacesDialog(props: {
  /** What the dialog is about: the thread's title, or none for a draft. */
  readonly thread?: string;
  readonly home: ProjectId;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly places: CoordinatorPlaces;
  /** The thread does not coordinate yet, so the workers' level is chosen here too. */
  readonly makes?: boolean;
  readonly preview?: (places: CoordinatorPlaces) => Promise<CoordinatorPlacesPreview>;
  /** Resolves with why the host refused, and with nothing once it is saved. */
  readonly onSave: (choice: CoordinatorPlacesChoice) => Promise<string | undefined>;
  readonly onClose: () => void;
}) {
  const [places, setPlaces] = useState(() => placesFrom(props.home, props.places));
  // The rows a closed Project keeps come from what was saved, so a Project
  // that is unticked here stays listed and nothing below it moves.
  const [rows] = useState(() =>
    coordinatorPlaceRows({
      home: props.home,
      projects: props.projects,
      places: placesFrom(props.home, props.places),
    }),
  );
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState<CoordinatorWorkerLevel>();
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  const [reach, setReach] = useState<Extract<CoordinatorPlacesPreview, { status: "ready" }>>();
  const titleId = useId();
  const detailId = useId();
  const statusId = useId();
  const title = useRef<HTMLHeadingElement>(null);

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

  const commit = async (digest?: string) => {
    const refused = await props.onSave({
      places,
      ...(digest === undefined ? {} : { digest }),
      ...(level === undefined ? {} : { workerLevel: level }),
    });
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
    if (props.makes !== true && samePlaces(places, placesFrom(props.home, props.places))) {
      props.onClose();
      return;
    }
    void run(async () => {
      if (props.preview === undefined) return commit();
      const preview = await props.preview(places);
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
        if (!pending) props.onClose();
      }}
      open
    >
      <OctantDialogHeader
        description={
          props.thread === undefined
            ? "Where this coordinator may start workers."
            : `${props.thread}: where this coordinator may start workers.`
        }
        descriptionId={detailId}
        title="Projects & folders"
        titleId={titleId}
        titleRef={title}
      />
      {props.makes === true ? (
        <div className="coordinator-places-dialog__level">
          <span>Workers start at</span>
          <OctantSelectField
            aria-label="Workers start at"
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
          type="search"
          value={query}
        />
      )}
      <ul
        aria-label="Projects"
        className="coordinator-places-dialog__list"
        data-searched={rows.length < SEARCH_FROM ? undefined : ""}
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
                  {detail === undefined ? null : <span className="oct-row-detail">{detail}</span>}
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
                          <span className="coordinator-places-dialog__name">{folder.label}</span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
        {shown.length < 2 && wanted !== "" ? (
          <li className="oct-row-detail">No other Project or folder matches.</li>
        ) : null}
      </ul>
      {/* One place for the outcome and for a refusal, with the room of either,
          so a tick or a refused save never moves the answers under it. */}
      <div aria-live="polite" className="coordinator-places-dialog__status" id={statusId}>
        {refusal === undefined ? (
          <p className="oct-row-detail">
            {placesSentence(rows, places)}
            {projectsFull(places) ? " That is the most Projects one coordinator can have." : ""}
          </p>
        ) : (
          <OctantAlert layout="row" tone="danger">
            {refusal}
          </OctantAlert>
        )}
      </div>
      <OctantDialogFooter>
        <OctantButton disabled={pending} onClick={props.onClose} type="button" variant="outline">
          Cancel
        </OctantButton>
        <OctantButton disabled={pending} onClick={save} type="button">
          {props.makes === true ? "Make coordinator" : "Save"}
        </OctantButton>
      </OctantDialogFooter>
      {reach === undefined ? null : (
        <OctantConfirmDialog
          confirmLabel="Save changes"
          details={<PlacesReach effects={reach.effects} projects={props.projects} />}
          onCancel={() => setReach(undefined)}
          onConfirm={() => void run(() => commit(reach.digest))}
          pending={pending}
          title="Change where this coordinator works?"
        >
          This reaches work it already gave out. No thread is deleted, and adding a place back
          approves nothing again.
        </OctantConfirmDialog>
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
    <div className="coordinator-places-dialog__reach">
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
