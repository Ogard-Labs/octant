import { ArtifactField } from "./ArtifactParts";
import { OctantDialogFooter } from "../ui/base/OctantDialogParts";
import "../styles/canvas-forms.css";
import {
  CANVAS_HTML_IMPORT_MAX_BYTES,
  type CanvasHtmlImportDrop,
  type CanvasHtmlImportDropKind,
  type CanvasHtmlImportRequest,
  type CanvasHtmlImportResult,
} from "@octant/contracts/canvas-cards";
import { useId, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import type { CanvasCreationContext } from "./CreateCanvasDraft";

type Imported = Extract<CanvasHtmlImportResult, { readonly kind: "imported" }>;

export interface CanvasHtmlImportProps {
  readonly context: CanvasCreationContext;
  readonly onImport: (request: CanvasHtmlImportRequest) => Promise<CanvasHtmlImportResult>;
  /** After the host wrote the new Canvas; the summary stays so the person reads what was taken out. */
  readonly onImported?: (result: Imported) => void;
  /**
   * Opens on the form, for a caller that offers its own Import HTML… button.
   * Cancel then calls `onClose` instead of folding back to this form's button.
   */
  readonly startOpen?: boolean;
  readonly onClose?: () => void;
}

const DROP_LABEL: Record<CanvasHtmlImportDropKind, readonly [string, string]> = {
  "script-file": ["script file", "script files"],
  stylesheet: ["stylesheet", "stylesheets"],
  file: ["image, font, or media file", "images, fonts, or media files"],
  link: ["link out of the page", "links out of the page"],
  "embedded-document": ["embedded page", "embedded pages"],
  "form-target": ["form destination", "form destinations"],
  "page-setting": ["page setting", "page settings"],
  "svg-animation": ["SVG animation", "SVG animations"],
};

/**
 * Brings an HTML page into a new Canvas: a file the person chooses, or markup
 * they paste. The host decides everything that matters (the size bound, the
 * frame the page is drawn in, what is taken out, and whether this window may
 * create a Canvas at all); this form only reads the file and reports back.
 */
export function CanvasHtmlImport(props: CanvasHtmlImportProps) {
  const [open, setOpen] = useState(props.startOpen === true);
  const [source, setSource] = useState<"file" | "paste">("file");
  const [file, setFile] = useState<File | undefined>(undefined);
  const [pasted, setPasted] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [imported, setImported] = useState<Imported | null>(null);
  const [pickerKey, setPickerKey] = useState(0);
  const fileId = useId();
  const pasteId = useId();
  const titleId = useId();

  const reset = () => {
    setFile(undefined);
    setPasted("");
    setTitle("");
    setProblem(null);
    setImported(null);
    setPickerKey((key) => key + 1);
  };

  const ready = source === "file" ? file !== undefined : pasted.trim().length > 0;

  const submit = async () => {
    setProblem(null);
    if (source === "file" && file !== undefined && file.size > CANVAS_HTML_IMPORT_MAX_BYTES) {
      // Not worth reading into the window; the host refuses it the same way.
      setProblem(
        `This page is larger than ${String(CANVAS_HTML_IMPORT_MAX_BYTES / 1024)} KB, the most Octant imports.`,
      );
      return;
    }
    setBusy(true);
    try {
      const html = source === "file" ? await (file?.text() ?? Promise.resolve("")) : pasted;
      const typed = title.trim();
      const result = await props.onImport({
        schemaVersion: 1,
        kind: "canvas-html-import",
        requestId: crypto.randomUUID() as CanvasHtmlImportRequest["requestId"],
        hostId: props.context.hostId,
        mode: props.context.mode,
        workspace: props.context.workspace,
        originThreadId: props.context.originThreadId,
        requestedAuthority: props.context.requestedAuthority,
        source,
        html,
        ...(typed.length === 0 ? {} : { title: typed }),
        ...(source === "file" && file !== undefined && file.name.trim().length > 0
          ? { fileName: file.name }
          : {}),
      });
      if (result.kind === "imported") {
        setImported(result);
        props.onImported?.(result);
      } else {
        setProblem(result.message);
      }
    } catch {
      setProblem("The page could not be imported. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <div className="artifact-panel">
        <OctantButton
          data-testid="canvas-import-html-open"
          onClick={() => setOpen(true)}
          size="sm"
          type="button"
          variant="secondary"
        >
          Import HTML…
        </OctantButton>
      </div>
    );
  }

  if (imported !== null) {
    return (
      <section
        aria-label="Imported page"
        className="artifact-panel"
        data-testid="canvas-import-html-result"
      >
        <OctantAlert
          title={`“${imported.card.title}” is ready`}
          tone="success"
          action={
            <OctantButton onClick={reset} size="sm" type="button" variant="ghost">
              Import another
            </OctantButton>
          }
        >
          <p className="artifact-panel__line">
            {imported.frame === "running"
              ? "It runs its own script, contained like any artifact prototype: it starts when you open it in the sidebar, or when you press Run in the thread."
              : "It is drawn as a static page and runs no script."}
          </p>
          {(imported.kitLibraries?.length ?? 0) > 0 ? (
            <p className="artifact-panel__line" data-testid="canvas-import-html-kit">
              {kitLibrariesLine(imported.kitLibraries ?? [])}
            </p>
          ) : null}
        </OctantAlert>
        <DroppedSummary dropped={imported.dropped} />
      </section>
    );
  }

  return (
    <form
      aria-label="Import HTML"
      className="artifact-panel"
      data-dialog-body="true"
      data-testid="canvas-import-html-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && ready) void submit();
      }}
    >
      <h3 className="artifact-part__title">Import HTML</h3>
      <p className="artifact-panel__note">
        Octant makes a new design from one HTML page, takes out anything it would load from the
        internet, and tells you what it removed.
      </p>
      <div className="artifact-fields">
        <ArtifactField label="Page from">
          <OctantToggleGroup<"file" | "paste">
            aria-label="Page from"
            onValueChange={(value) => {
              const selected = value[0];
              if (selected !== undefined) setSource(selected);
            }}
            value={[source]}
          >
            <OctantToggleGroupItem value="file">File</OctantToggleGroupItem>
            <OctantToggleGroupItem value="paste">Paste</OctantToggleGroupItem>
          </OctantToggleGroup>
        </ArtifactField>
        {source === "file" ? (
          <ArtifactField htmlFor={fileId} label="HTML file">
            <OctantInput
              accept=".html,.htm,text/html"
              data-testid="canvas-import-html-file"
              disabled={busy}
              id={fileId}
              key={pickerKey}
              onChange={(event) => setFile(event.currentTarget.files?.[0])}
              type="file"
            />
          </ArtifactField>
        ) : (
          <ArtifactField htmlFor={pasteId} label="Page HTML">
            <OctantTextarea
              className="canvas-html-import__paste"
              data-testid="canvas-import-html-paste"
              disabled={busy}
              id={pasteId}
              onChange={(event) => setPasted(event.target.value)}
              placeholder="<!doctype html>…"
              spellCheck={false}
              value={pasted}
            />
          </ArtifactField>
        )}
        <ArtifactField htmlFor={titleId} label="Title (optional)">
          <OctantInput
            disabled={busy}
            id={titleId}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={source === "file" && file !== undefined ? file.name : "Imported page"}
            value={title}
          />
        </ArtifactField>
      </div>
      {problem === null ? null : (
        <OctantAlert testId="canvas-import-html-problem" tone="warning">
          {problem}
        </OctantAlert>
      )}
      <OctantDialogFooter>
        <OctantButton
          disabled={busy}
          onClick={() => {
            reset();
            if (props.onClose === undefined) setOpen(false);
            else props.onClose();
          }}
          type="button"
          variant="secondary"
        >
          Cancel
        </OctantButton>
        <OctantButton
          data-testid="canvas-import-html-submit"
          disabled={busy || !ready}
          type="submit"
        >
          {busy ? "Importing…" : "Import"}
        </OctantButton>
      </OctantDialogFooter>
    </form>
  );
}

/** What the import took out, kind by kind, with a few of the addresses as text. */
export function DroppedSummary(props: { readonly dropped: ReadonlyArray<CanvasHtmlImportDrop> }) {
  if (props.dropped.length === 0) {
    return (
      <p className="artifact-panel__note" data-testid="canvas-import-html-dropped">
        Nothing needed to be taken out.
      </p>
    );
  }
  return (
    <div className="canvas-html-import__dropped" data-testid="canvas-import-html-dropped">
      <p className="artifact-panel__note">
        Taken out, because an artifact design loads nothing from the internet and links nowhere
        outside itself:
      </p>
      <ul className="canvas-html-import__drop-list">
        {props.dropped.map((drop) => {
          const [one, many] = DROP_LABEL[drop.kind];
          return (
            <li key={drop.kind}>
              <span className="canvas-html-import__drop-count">
                {drop.count} {drop.count === 1 ? one : many}
              </span>
              {drop.examples.length === 0 ? null : (
                <span className="canvas-html-import__drop-examples">
                  {drop.examples.join(", ")}
                  {drop.count > drop.examples.length ? ", …" : ""}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Which kit libraries an imported page uses in place of its own copies: one
 * library may have been several files (React and its DOM), so the line names
 * each library once, and a copy for each.
 */
function kitLibrariesLine(libraries: ReadonlyArray<string>): string {
  const names = new Intl.ListFormat("en", { type: "conjunction" }).format(libraries);
  return `It uses ${names} from Octant's library kit, not the ${
    libraries.length === 1 ? "copy" : "copies"
  } the page loaded.`;
}
