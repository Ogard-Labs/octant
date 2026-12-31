import { ArtifactField } from "./ArtifactParts";
import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import "../styles/canvas-forms.css";
import type { ArtifactLibraryImageEntry } from "@octant/contracts/artifact-library";
import type { ProjectId } from "@octant/contracts/projects";
import type { ModelPickerSelection, PickerGroup } from "@octant/domain";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { useKeptDraft } from "../ui/useKeptDraft";
import { selectedModelReadsImages } from "../folder/composer/useFolderComposerImages";
import {
  CANVAS_GENERATOR_KINDS,
  CANVAS_GENERATOR_LABELS,
  CANVAS_GENERATOR_MAX_FILES,
  CANVAS_GENERATOR_MAX_IMAGES,
  canvasGeneratorFileRefusal,
  canvasGeneratorPickerGroups,
  canvasGeneratorPrompt,
  canvasGeneratorSelection,
  canvasGeneratorTitle,
} from "./canvasGenerator";
import type { CanvasGeneratorKind } from "./canvasGeneratorContext";
import { CanvasPictureThumb } from "./CanvasPictureThumb";

/** Where the generator's thread opens: an ordinary text thread, or the current Project. */
export type CanvasGeneratorPlace =
  | { readonly kind: "folderless" }
  | {
      readonly kind: "project";
      readonly mode: FolderBoundRoute;
      readonly projectId: ProjectId;
    };

/** The thread to start: its title, its first message, its model, and its pictures. */
export interface CanvasGeneratorRequest {
  readonly kind: CanvasGeneratorKind;
  readonly title: string;
  readonly prompt: string;
  readonly selection: ModelPickerSelection;
  readonly place: CanvasGeneratorPlace;
  /** Generated pictures that go with the first message, as the person chose them. */
  readonly pictures: ReadonlyArray<File>;
}

/** The folder or checkout Project on screen, which the generator may start in. */
export interface CanvasGeneratorProject {
  readonly mode: FolderBoundRoute;
  readonly projectId: ProjectId;
  readonly name: string;
  /** That mode's models, under the Project's own provider policy. */
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly preferred?: ModelPickerSelection;
}

/** Where the dialog reads the person's generated pictures: the host's library and its image files. */
export interface CanvasGeneratorPictures {
  readonly list: () => Promise<ReadonlyArray<ArtifactLibraryImageEntry>>;
  readonly read: (entry: ArtifactLibraryImageEntry) => Promise<Blob>;
}

export interface CanvasGeneratorDialogProps {
  readonly initialKind: CanvasGeneratorKind;
  /** The window's Chat models; the dialog offers those that can call the Canvas tool. */
  readonly groups: ReadonlyArray<PickerGroup>;
  /** The person's Chat choice, offered first when it can call the tool. */
  readonly preferred?: ModelPickerSelection;
  /** The current folder or checkout Project; absent when Chat is on screen or there is none. */
  readonly project?: CanvasGeneratorProject;
  /** The person's generated pictures; absent where the window has no image library. */
  readonly pictures?: CanvasGeneratorPictures;
  /** Starts the thread; resolves to why it could not, or undefined once it has. */
  readonly onStart: (request: CanvasGeneratorRequest) => Promise<string | undefined>;
  readonly onClose: () => void;
  readonly onOpenProviderSettings?: () => void;
}

const PLACEHOLDERS: Readonly<Record<CanvasGeneratorKind, string>> = {
  look: "Calm and warm, for client reports: a serif heading, an ink-blue accent, dark mode.",
  deck: "A ten-slide quarterly review for the board, with a metrics slide and a roadmap.",
  document: "A design review: context, options with trade-offs, the decision, open questions.",
  dashboard: "Weekly product health: active users, retention, errors, and releases.",
  sheet: "A hiring budget: roles, start months, salaries, and the yearly total.",
};

interface ChosenPicture {
  readonly key: string;
  readonly label: string;
  readonly file: File;
  readonly previewUrl: string;
}

type PictureList =
  | { readonly status: "closed" }
  | { readonly status: "loading" }
  | { readonly status: "failed" }
  | { readonly status: "ready"; readonly entries: ReadonlyArray<ArtifactLibraryImageEntry> };

function pictureKey(entry: ArtifactLibraryImageEntry): string {
  return `${String(entry.jobId)}:${String(entry.attachmentId)}`;
}

function pictureLabel(entry: ArtifactLibraryImageEntry): string {
  return entry.prompt ?? "Generated picture";
}

/**
 * Ask an agent to make a look or a template. The dialog starts an ordinary
 * thread with the chosen model and a first message that sends it to the
 * Canvas tool's guide: in Chat it starts at once, and in the current Work or
 * checkout Project it opens that Project's new thread with the request ready to
 * send, so the agent can read the Project's pictures. Pictures the person
 * generated go with the message. The agent makes the work in a Canvas and
 * checks it with preview, and the person saves it from that Canvas.
 */
export function CanvasGeneratorDialog(props: CanvasGeneratorDialogProps) {
  const fieldId = useId();
  const { project, pictures: pictureSource } = props;
  const [kind, setKind] = useState<CanvasGeneratorKind>(props.initialKind);
  // A look and a template are asked for in different words, so each keeps its own.
  const draftKey = `canvas-generator:${props.initialKind === "look" ? "look" : "template"}`;
  const [description, setDescription, dropDescription] = useKeptDraft(draftKey, "");
  // The current Project is the default place: its files are what a person
  // starting there most likely means.
  const [inProject, setInProject] = useState(project !== undefined);
  const placeGroups = inProject && project !== undefined ? project.groups : props.groups;
  const placePreferred = inProject && project !== undefined ? project.preferred : props.preferred;
  const groups = useMemo(() => canvasGeneratorPickerGroups(placeGroups), [placeGroups]);
  const [selection, setSelection] = useState<ModelPickerSelection | undefined>(() =>
    canvasGeneratorSelection(groups, placePreferred),
  );
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | undefined>(undefined);
  const [chosen, setChosen] = useState<ReadonlyArray<ChosenPicture>>([]);
  const [list, setList] = useState<PictureList>({ status: "closed" });
  const [fetching, setFetching] = useState<string | undefined>(undefined);
  // A path names a file only in its own Project, so each Project keeps its own.
  const [files, setFiles, dropFiles] = useKeptDraft<ReadonlyArray<string>>(
    `${draftKey}:files:${project === undefined ? "" : String(project.projectId)}`,
    [],
  );
  const dropDrafts = () => {
    dropDescription();
    dropFiles();
  };
  const [fileDraft, setFileDraft] = useState("");
  const [fileRefusal, setFileRefusal] = useState<string | undefined>(undefined);
  const previews = useRef(new Set<string>());

  useEffect(() => {
    const urls = previews.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  function choosePlace(nextInProject: boolean): void {
    if (nextInProject === inProject) return;
    setInProject(nextInProject);
    const nextGroups = canvasGeneratorPickerGroups(
      nextInProject && project !== undefined ? project.groups : props.groups,
    );
    setSelection(
      canvasGeneratorSelection(
        nextGroups,
        nextInProject && project !== undefined ? project.preferred : props.preferred,
      ),
    );
  }

  async function openPictures(): Promise<void> {
    if (pictureSource === undefined) return;
    if (list.status === "ready" || list.status === "loading") {
      setList({ status: "closed" });
      return;
    }
    setList({ status: "loading" });
    try {
      const entries = await pictureSource.list();
      setList({ status: "ready", entries });
    } catch {
      setList({ status: "failed" });
    }
  }

  async function addPicture(entry: ArtifactLibraryImageEntry): Promise<void> {
    if (pictureSource === undefined || chosen.length >= CANVAS_GENERATOR_MAX_IMAGES) return;
    const key = pictureKey(entry);
    if (chosen.some((picture) => picture.key === key)) return;
    setFetching(key);
    setRefusal(undefined);
    try {
      const blob = await pictureSource.read(entry);
      const extension = entry.mime.replace("image/", "").replace("jpeg", "jpg");
      const file = new File([blob], `reference-${String(chosen.length + 1)}.${extension}`, {
        type: entry.mime,
      });
      const previewUrl = URL.createObjectURL(file);
      previews.current.add(previewUrl);
      setChosen((current) => [...current, { key, label: pictureLabel(entry), file, previewUrl }]);
    } catch {
      setRefusal("That picture could not be read. Try another.");
    } finally {
      setFetching(undefined);
    }
  }

  function removePicture(key: string): void {
    setChosen((current) =>
      current.filter((picture) => {
        if (picture.key !== key) return true;
        URL.revokeObjectURL(picture.previewUrl);
        previews.current.delete(picture.previewUrl);
        return false;
      }),
    );
  }

  function addFile(): void {
    const path = fileDraft.trim();
    const refused = canvasGeneratorFileRefusal(path);
    if (refused !== undefined) {
      setFileRefusal(refused);
      return;
    }
    if (files.includes(path)) {
      setFileRefusal("That picture is already a reference.");
      return;
    }
    setFiles([...files, path]);
    setFileDraft("");
    setFileRefusal(undefined);
  }

  const projectFiles = inProject ? files : [];
  // A model that cannot read pictures would be handed ones it drops.
  const unreadable =
    chosen.length > 0 &&
    selection !== undefined &&
    selectedModelReadsImages(groups, selection) === false;

  async function start(): Promise<void> {
    if (selection === undefined || busy || unreadable) return;
    setBusy(true);
    setRefusal(undefined);
    let failed: string | undefined;
    try {
      failed = await props.onStart({
        kind,
        title: canvasGeneratorTitle(kind),
        prompt: canvasGeneratorPrompt(kind, description, {
          pictures: chosen.length,
          files: projectFiles,
        }),
        selection,
        place:
          inProject && project !== undefined
            ? { kind: "project", mode: project.mode, projectId: project.projectId }
            : { kind: "folderless" },
        pictures: chosen.map((picture) => picture.file),
      });
    } catch {
      failed = "The thread could not be started. Try again.";
    }
    setBusy(false);
    if (failed === undefined) {
      dropDrafts();
      props.onClose();
    } else setRefusal(failed);
  }

  const placeName = project?.name;
  return (
    <OctantDialog
      className="canvas-generator-dialog"
      describedBy={`${fieldId}-about`}
      label={kind === "look" ? "New look" : "New template"}
      labelledBy={`${fieldId}-heading`}
      onClose={() => {
        if (!busy) props.onClose();
      }}
      open
    >
      <form
        className="artifact-panel"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void start();
        }}
      >
        <OctantDialogHeader
          description={
            inProject && placeName !== undefined
              ? `It opens as a new thread in ${placeName}, ready for you to send. The agent makes it in an artifact you can watch, and you save it from that artifact when it is right.`
              : "An agent makes it in a new thread, in an artifact you can watch, and checks its work. You save it from that artifact when it is right."
          }
          descriptionId={`${fieldId}-about`}
          title={kind === "look" ? "New look" : "New template"}
          titleId={`${fieldId}-heading`}
        />
        <div className="canvas-generator__fields artifact-fields">
          <ArtifactField htmlFor={`${fieldId}-kind`} label="What to make">
            <OctantSelectField
              disabled={busy}
              id={`${fieldId}-kind`}
              onValueChange={(value) => {
                const next = CANVAS_GENERATOR_KINDS.find((candidate) => candidate === value);
                if (next !== undefined) setKind(next);
              }}
              options={CANVAS_GENERATOR_KINDS.map((id) => ({
                id,
                label: CANVAS_GENERATOR_LABELS[id],
              }))}
              value={kind}
            />
          </ArtifactField>
          <ArtifactField htmlFor={`${fieldId}-description`} label="Describe it">
            <OctantTextarea
              disabled={busy}
              id={`${fieldId}-description`}
              maxLength={4000}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={PLACEHOLDERS[kind]}
              rows={4}
              value={description}
            />
          </ArtifactField>
          {placeName === undefined ? null : (
            <>
              <ArtifactField htmlFor={`${fieldId}-place`} label="Where">
                <OctantSelectField
                  disabled={busy}
                  id={`${fieldId}-place`}
                  onValueChange={(value) => choosePlace(value === "project")}
                  options={[
                    { id: "project", label: placeName },
                    { id: "folderless", label: "A new thread without a folder" },
                  ]}
                  value={inProject ? "project" : "folderless"}
                />
              </ArtifactField>
            </>
          )}
          <ArtifactField labelId={`${fieldId}-model`} label="Model">
            {groups.length === 0 ? (
              <p className="artifact-panel__note" role="note">
                No model here can make artifacts. Turn on one that can in Settings.
              </p>
            ) : (
              <ComposerModelPicker
                ariaLabel="Model that makes it"
                disabled={busy}
                groups={groups}
                menuSide="bottom"
                onSelect={(next) =>
                  setSelection({
                    providerInstanceId: next.providerInstanceId,
                    modelId: next.modelId,
                  })
                }
                {...(props.onOpenProviderSettings === undefined
                  ? {}
                  : { onOpenSettings: props.onOpenProviderSettings })}
                rememberChoice={false}
                {...(selection === undefined
                  ? {}
                  : {
                      selectedModelId: selection.modelId,
                      selectedProviderInstanceId: selection.providerInstanceId,
                    })}
              />
            )}
          </ArtifactField>
          {unreadable ? (
            <p className="artifact-panel__note" role="note">
              This model does not read pictures. Choose one that does, or remove the pictures.
            </p>
          ) : null}
          {pictureSource === undefined && !inProject ? null : (
            <section
              aria-labelledby={`${fieldId}-references`}
              className="canvas-generator__references"
            >
              <h3 className="artifact-part__title" id={`${fieldId}-references`}>
                References
              </h3>
              {chosen.length === 0 && projectFiles.length === 0 ? (
                <p className="artifact-panel__note">
                  {inProject
                    ? "Optional: pictures you generated, or pictures in this Project, for the agent to take the look from."
                    : "Optional: pictures you generated, for the agent to take the look from."}
                </p>
              ) : (
                <ul aria-label="Chosen references" className="canvas-generator__chosen">
                  {chosen.map((picture) => (
                    <li className="canvas-generator__chosen-item" key={picture.key}>
                      <img alt="" className="canvas-generator__thumb" src={picture.previewUrl} />
                      <span className="canvas-generator__chosen-label">{picture.label}</span>
                      <OctantButton
                        aria-label={`Remove ${picture.label}`}
                        disabled={busy}
                        onClick={() => removePicture(picture.key)}
                        type="button"
                        variant="ghost"
                      >
                        Remove
                      </OctantButton>
                    </li>
                  ))}
                  {projectFiles.map((path) => (
                    <li className="canvas-generator__chosen-item" key={path}>
                      <span className="canvas-generator__chosen-label">{path}</span>
                      <OctantButton
                        aria-label={`Remove ${path}`}
                        disabled={busy}
                        onClick={() => setFiles(files.filter((file) => file !== path))}
                        type="button"
                        variant="ghost"
                      >
                        Remove
                      </OctantButton>
                    </li>
                  ))}
                </ul>
              )}
              {pictureSource === undefined ? null : (
                <span>
                  <OctantButton
                    aria-expanded={list.status === "ready" || list.status === "loading"}
                    disabled={busy || chosen.length >= CANVAS_GENERATOR_MAX_IMAGES}
                    onClick={() => void openPictures()}
                    type="button"
                    variant="secondary"
                  >
                    Add a generated picture…
                  </OctantButton>
                </span>
              )}
              {list.status === "loading" ? (
                <p className="artifact-panel__note">Reading your pictures…</p>
              ) : list.status === "failed" ? (
                <p className="artifact-panel__note">Your pictures could not be read.</p>
              ) : list.status === "ready" && list.entries.length === 0 ? (
                <p className="artifact-panel__note">You have no generated pictures yet.</p>
              ) : list.status === "ready" ? (
                <ul aria-label="Your generated pictures" className="canvas-image-picker__grid">
                  {list.entries.map((entry) => {
                    const key = pictureKey(entry);
                    const taken = chosen.some((picture) => picture.key === key);
                    return (
                      <li key={key}>
                        <OctantButton
                          aria-pressed={taken}
                          className="canvas-generator__picture"
                          disabled={
                            busy ||
                            taken ||
                            fetching !== undefined ||
                            chosen.length >= CANVAS_GENERATOR_MAX_IMAGES
                          }
                          onClick={() => void addPicture(entry)}
                          type="button"
                          variant="bare"
                        >
                          {pictureSource === undefined ? null : (
                            <CanvasPictureThumb read={pictureSource.read} source={entry} />
                          )}
                          <span
                            className="canvas-generator__picture-name"
                            title={pictureLabel(entry)}
                          >
                            {pictureLabel(entry)}
                          </span>
                          {entry.projectName === undefined ? null : (
                            <span className="canvas-generator__picture-project">
                              {entry.projectName}
                            </span>
                          )}
                        </OctantButton>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {inProject ? (
                <div className="canvas-generator__file-row">
                  <OctantInput
                    aria-label="Picture in this Project"
                    disabled={busy || files.length >= CANVAS_GENERATOR_MAX_FILES}
                    onChange={(event) => {
                      setFileDraft(event.target.value);
                      setFileRefusal(undefined);
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      addFile();
                    }}
                    placeholder="brand/moodboard.png"
                    value={fileDraft}
                  />
                  <OctantButton
                    disabled={busy || files.length >= CANVAS_GENERATOR_MAX_FILES}
                    onClick={addFile}
                    type="button"
                    variant="secondary"
                  >
                    Add
                  </OctantButton>
                </div>
              ) : null}
              {fileRefusal === undefined ? null : (
                <p className="artifact-panel__note" role="note">
                  {fileRefusal}
                </p>
              )}
            </section>
          )}
        </div>
        {refusal === undefined ? null : (
          <OctantAlert tone="danger" layout="row">
            {refusal}
          </OctantAlert>
        )}
        <OctantDialogFooter>
          <OctantButton
            disabled={busy}
            onClick={() => {
              dropDrafts();
              props.onClose();
            }}
            type="button"
            variant="secondary"
          >
            Cancel
          </OctantButton>
          <OctantButton disabled={busy || selection === undefined || unreadable} type="submit">
            {inProject ? "Open the thread" : "Start"}
          </OctantButton>
        </OctantDialogFooter>
      </form>
    </OctantDialog>
  );
}
