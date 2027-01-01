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
  const current = props.settings?.fallback.kind ?? "internal-only";
  const notMirrored = props.projects.filter(
    (status) => status.outcome === "refused" || status.outcome === "failed",
  );

  // Choosing the folder tier opens its field; the change is sent with the folder,
  // since a mirror with nowhere to write is no choice yet.
  const [choosingFolder, setChoosingFolder] = useState(false);
  const chosen = choosingFolder ? "global-folder" : current;
  const storedFolder =
    props.settings?.fallback.kind === "global-folder"
      ? props.settings.fallback.canonicalRoot
      : undefined;
  const bodyId = useId();

  return (
    <section aria-label="File mirroring" className="artifact-mirror">
      <div className="artifact-mirror__line">
        <span className="artifact-mirror__name">File mirroring</span>
        <span className="artifact-mirror__now">
          {TIERS.find((tier) => tier.kind === current)?.label}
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
            disabled={props.busy}
            // The arrows move and a press chooses, since choosing starts writing files.
            onValueChange={(value) => {
              const next = value[0];
              if (next === undefined) return;
              setChoosingFolder(next === "global-folder" && current !== "global-folder");
              if (next === current) return;
              if (next === "internal-only") props.onChangeDestination({ kind: "internal-only" });
              if (next === "project-repository") {
                props.onChangeDestination({
                  kind: "project-repository",
                  relativeDirectory: DEFAULT_REPOSITORY_FOLDER as never,
                });
              }
            }}
            value={[chosen]}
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

          {chosen === "global-folder" ? (
            <MirrorFolderField
              busy={props.busy}
              key="folder"
              label="Folder"
              onUse={(folder) => {
                props.onChangeDestination({
                  kind: "global-folder",
                  canonicalRoot: folder as never,
                });
                setChoosingFolder(false);
              }}
              placeholder="/Users/you/Artifacts"
              stored={storedFolder}
            />
          ) : chosen === "project-repository" ? (
            <MirrorFolderField
              busy={props.busy}
              key="repository"
              label="Folder inside the repository"
              onUse={(directory) =>
                props.onChangeDestination({
                  kind: "project-repository",
                  relativeDirectory: directory as never,
                })
              }
              placeholder={DEFAULT_REPOSITORY_FOLDER}
              stored={
                props.settings?.fallback.kind === "project-repository"
                  ? props.settings.fallback.relativeDirectory
                  : undefined
              }
            />
          ) : null}

          <label className="artifact-mirror__auto-commit check">
            <OctantCheckbox
              checked={props.settings?.autoCommit === true}
              disabled={props.busy || current !== "project-repository"}
              onChange={(event) => props.onChangeAutoCommit(event.target.checked)}
            />
            <span>
              Commit mirrored files automatically. Off by default. It commits the artifact files and
              nothing else, declines while anything else is staged, and never pushes.
            </span>
          </label>

          <p aria-live="polite" className="artifact-mirror__note">
            {props.message ?? (props.busy ? "Saving…" : "Saved automatically")}
          </p>
        </div>
      ) : null}
    </section>
  );
}

/** Where a tier writes: the folder it has now, and the button that puts another in its place. */
function MirrorFolderField(props: {
  readonly label: string;
  readonly stored: string | undefined;
  readonly placeholder: string;
  readonly busy: boolean;
  readonly onUse: (folder: string) => void;
}) {
  const id = useId();
  const [folder, setFolder] = useState(props.stored ?? "");
  const typed = folder.trim();
  return (
    <form
      className="artifact-mirror__field"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (typed.length > 0 && typed !== props.stored) props.onUse(typed);
      }}
    >
      <label className="oct-row-label" htmlFor={id}>
        {props.label}
      </label>
      <OctantInput
        disabled={props.busy}
        id={id}
        onChange={(event) => setFolder(event.target.value)}
        placeholder={props.placeholder}
        value={folder}
      />
      <OctantButton
        disabled={props.busy || typed.length === 0 || typed === props.stored}
        type="submit"
        variant="secondary"
      >
        Use this folder
      </OctantButton>
    </form>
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
