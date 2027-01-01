import "../styles/artifacts.css";
import type {
  ArtifactMirrorDestination,
  ArtifactMirrorProjectStatus,
  ArtifactMirrorSettings as MirrorSettings,
} from "@octant/contracts/artifact-mirror";
import { Check, ChevronDown, ChevronUp } from "../ui/icons";
import { useId, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";

export interface ArtifactMirrorSettingsProps {
  readonly settings: MirrorSettings | undefined;
  /** Each Project's latest outcome for the destination it uses now, as the host reports it. */
  readonly projects: ReadonlyArray<ArtifactMirrorProjectStatus>;
  readonly busy: boolean;
  readonly defaultOpen?: boolean;
  readonly message?: string;
  readonly onChangeDestination: (destination: ArtifactMirrorDestination) => void;
  readonly onChangeAutoCommit: (autoCommit: boolean) => void;
  readonly onChooseFolderAgain: (status: ArtifactMirrorProjectStatus, folder: string) => void;
}

const DEFAULT_REPOSITORY_FOLDER = "docs/artifacts";

interface DestinationDraft {
  readonly version: MirrorSettings["version"] | undefined;
  readonly selected?: ArtifactMirrorDestination["kind"];
  readonly folder?: string;
  readonly directory?: string;
}

const TIERS = [
  {
    kind: "internal-only" as const,
    label: "Keep artifacts in Octant only",
    detail: "Default. Artifacts keep their history; no files are written.",
  },
  {
    kind: "global-folder" as const,
    label: "Mirror to a folder",
    detail:
      "A folder you pick, organized by Project. Put it inside a synced folder and your other devices get the files. Octant adds no cloud of its own.",
  },
  {
    kind: "project-repository" as const,
    label: "Mirror into the Project's repository",
    detail:
      "Written to the working folder only. You decide what to commit. Nothing is pushed automatically.",
  },
];

/**
 * Choosing whether artifacts become files, and where: one line in the page's
 * foot that says what is chosen now, and opens its settings in place.
 *
 * The wording says what each tier costs as well as what it gives, because the
 * one thing a person can get wrong here is assuming the folder is the artifact.
 * It is a copy: deleting a file does not delete the artifact, and editing one
 * changes nothing until it is imported, which adds a version.
 */
export function ArtifactMirrorSettings(props: ArtifactMirrorSettingsProps) {
  const [open, setOpen] = useState(props.defaultOpen === true);
  const fallback = props.settings?.fallback;
  const version = props.settings?.version;
  const [pending, setPending] = useState<DestinationDraft>({ version });
  const draft: DestinationDraft = pending.version === version ? pending : { version };
  const folder = draft.folder ?? (fallback?.kind === "global-folder" ? fallback.canonicalRoot : "");
  const directory =
    draft.directory ??
    (fallback?.kind === "project-repository"
      ? fallback.relativeDirectory
      : DEFAULT_REPOSITORY_FOLDER);
  const current = fallback?.kind;
  const chosen = draft.selected ?? current;
  const changed =
    !!fallback &&
    (chosen !== current ||
      (fallback.kind === "global-folder" && fallback.canonicalRoot !== folder.trim()) ||
      (fallback.kind === "project-repository" && fallback.relativeDirectory !== directory.trim()));
  const ready =
    chosen === "internal-only" ||
    (chosen === "global-folder" ? !!folder.trim() : !!directory.trim());
  const canApply = !props.busy && changed && ready;
  const notMirrored = props.projects.filter(
    (status) => status.outcome === "refused" || status.outcome === "failed",
  );

  const fieldId = useId();
  const bodyId = useId();

  return (
    <section aria-label="File mirroring" className="artifact-mirror">
      <div className="artifact-mirror__line">
        <span className="artifact-mirror__name">File mirroring</span>
        <span className="artifact-mirror__now">
          {TIERS.find((tier) => tier.kind === current)?.label ??
            (props.message ? "Unavailable" : "Loading…")}
        </span>
        <OctantButton
          aria-controls={open ? bodyId : undefined}
          aria-expanded={open}
          aria-label={open ? "Hide file mirroring settings" : "Configure file mirroring"}
          onClick={() => setOpen((currentOpen) => !currentOpen)}
          size="sm"
          type="button"
          variant="ghost"
        >
          {open ? "Hide" : "Configure"}
          {open ? (
            <ChevronDown aria-hidden="true" size={16} />
          ) : (
            <ChevronUp aria-hidden="true" size={16} />
          )}
        </OctantButton>
      </div>

      {notMirrored.length === 0 ? null : (
        // Outside the collapsed body: a mirror that stopped writing is the one
        // thing here a person needs to see without opening anything.
        <ul aria-label="Projects not being mirrored" className="artifact-mirror__refusals">
          {notMirrored.map((status) => (
            <RefusedProjectMirror
              busy={props.busy}
              key={String(status.projectId)}
              onChooseFolderAgain={props.onChooseFolderAgain}
              status={status}
            />
          ))}
        </ul>
      )}

      {open ? (
        <div className="artifact-mirror__body" id={bodyId}>
          <p className="artifact-mirror__note">
            Octant keeps every artifact and its history itself. A mirrored file is a copy for other
            tools: deleting one does not delete the artifact, and editing one changes nothing until
            you import it, which adds a new version.
          </p>

          <OctantToggleGroup<ArtifactMirrorDestination["kind"]>
            aria-label="Artifact file destination"
            className="artifact-mirror__tiers"
            disabled={props.busy || !fallback}
            onValueChange={(value) => {
              const next = value[0];
              if (next) setPending({ ...draft, selected: next });
            }}
            value={chosen ? [chosen] : []}
          >
            {TIERS.map((tier) => (
              <OctantToggleGroupItem
                className="artifact-mirror__tier"
                key={tier.kind}
                value={tier.kind}
              >
                <span aria-hidden="true" className="artifact-mirror__check">
                  {chosen === tier.kind ? <Check size={16} /> : null}
                </span>
                <span className="artifact-mirror__tier-body">
                  <span className="oct-row-label">{tier.label}</span>
                  <span className="oct-meta">{tier.detail}</span>
                </span>
              </OctantToggleGroupItem>
            ))}
          </OctantToggleGroup>

          <form
            className="artifact-mirror__field"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (!canApply) return;
              if (chosen === "internal-only") props.onChangeDestination({ kind: chosen });
              if (chosen === "global-folder")
                props.onChangeDestination({ kind: chosen, canonicalRoot: folder.trim() });
              if (chosen === "project-repository")
                props.onChangeDestination({ kind: chosen, relativeDirectory: directory.trim() });
            }}
          >
            {!chosen || chosen === "internal-only" ? null : (
              <>
                <label className="oct-row-label" htmlFor={fieldId}>
                  {chosen === "global-folder" ? "Folder" : "Folder inside the repository"}
                </label>
                <OctantInput
                  disabled={props.busy}
                  id={fieldId}
                  key={chosen}
                  onChange={(event) =>
                    chosen === "global-folder"
                      ? setPending({ ...draft, folder: event.target.value })
                      : setPending({ ...draft, directory: event.target.value })
                  }
                  placeholder={
                    chosen === "global-folder" ? "/Users/you/Artifacts" : DEFAULT_REPOSITORY_FOLDER
                  }
                  value={chosen === "global-folder" ? folder : directory}
                />
              </>
            )}
            <OctantButton disabled={!canApply} type="submit" variant="secondary">
              Apply destination
            </OctantButton>
          </form>

          <label className="artifact-mirror__auto-commit check">
            <OctantCheckbox
              checked={props.settings?.autoCommit === true}
              disabled={props.busy || changed || current !== "project-repository"}
              onChange={(event) => props.onChangeAutoCommit(event.target.checked)}
            />
            <span>
              Commit mirrored files automatically. Off by default. It commits the artifact files and
              nothing else, declines while anything else is staged, and never pushes.
            </span>
          </label>

          {props.message === undefined ? null : (
            <p className="artifact-mirror__note" role="status">
              {props.message}
            </p>
          )}

          {fallback ? (
            <p aria-live="polite" className="artifact-mirror__note">
              {props.busy ? "Saving…" : changed ? "Changes not applied" : "Current destination"}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/**
 * One Project whose last mirror wrote nothing, in the host's words.
 *
 * Choosing the folder again asks for the path rather than resubmitting the
 * stored one: a folder refused because it now resolves through a link would
 * otherwise be re-stored at wherever that link points with one click.
 */
function RefusedProjectMirror(props: {
  readonly status: ArtifactMirrorProjectStatus;
  readonly busy: boolean;
  readonly onChooseFolderAgain: (status: ArtifactMirrorProjectStatus, folder: string) => void;
}) {
  const { status } = props;
  const [choosing, setChoosing] = useState(false);
  const [folder, setFolder] = useState("");
  const storedFolder =
    status.destination.kind === "global-folder" ? status.destination.canonicalRoot : undefined;

  return (
    <li className="artifact-mirror__refusal">
      <span className="oct-row-label">{status.projectName}</span>
      <span className="oct-meta">
        {status.detail ?? "The last change in this Project was not mirrored."}
      </span>
      {storedFolder === undefined ? null : <span className="oct-meta">Folder: {storedFolder}</span>}
      {storedFolder === undefined ? null : choosing ? (
        <form
          className="artifact-mirror__refusal-choice"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const chosen = folder.trim();
            if (chosen.length === 0) return;
            props.onChooseFolderAgain(status, chosen);
            setChoosing(false);
            setFolder("");
          }}
        >
          <label className="artifact-mirror__field">
            <span>
              {status.source === "project"
                ? `Folder for ${status.projectName}`
                : "Folder for every Project without its own"}
            </span>
            <OctantInput
              disabled={props.busy}
              onChange={(event) => setFolder(event.target.value)}
              placeholder="/Users/you/Artifacts"
              value={folder}
            />
          </label>
          <OctantButton
            disabled={props.busy || folder.trim().length === 0}
            size="sm"
            type="submit"
            variant="secondary"
          >
            Use this folder
          </OctantButton>
        </form>
      ) : (
        <OctantButton
          disabled={props.busy}
          onClick={() => setChoosing(true)}
          size="sm"
          type="button"
          variant="ghost"
        >
          Choose the folder again
        </OctantButton>
      )}
    </li>
  );
}
