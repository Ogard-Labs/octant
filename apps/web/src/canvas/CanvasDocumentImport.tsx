import { ArtifactField } from "./ArtifactParts";
import "../styles/canvas-forms.css";
import type {
  CanvasDocumentImportFormat,
  CanvasDocumentImportLeftOut,
  CanvasDocumentImportRequest,
  CanvasDocumentImportResult,
} from "@octant/contracts/canvas-document-import";
import { useId, useRef, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogFooter } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";
import { formatBytes } from "../ui/formatBytes";
import type { CanvasCreationContext } from "./CreateCanvasDraft";

type Imported = Extract<CanvasDocumentImportResult, { readonly kind: "imported" }>;

export interface CanvasDocumentImportProps {
  readonly context: CanvasCreationContext;
  readonly onImport: (request: CanvasDocumentImportRequest) => Promise<CanvasDocumentImportResult>;
  /** After the host wrote the new Canvas; the summary stays so the person reads what was left out. */
  readonly onImported?: (result: Imported) => void;
  readonly onClose: () => void;
}

/** Each format by its file's extension, with the most the host reads of it. */
const FORMATS: Readonly<
  Record<
    string,
    { readonly format: CanvasDocumentImportFormat; readonly label: string; readonly maxMb: number }
  >
> = {
  md: { format: "markdown", label: "Markdown file", maxMb: 1 },
  markdown: { format: "markdown", label: "Markdown file", maxMb: 1 },
  docx: { format: "word", label: "Word document", maxMb: 10 },
  pptx: { format: "powerpoint", label: "PowerPoint file", maxMb: 20 },
};

const ACCEPT = [
  ".md",
  ".markdown",
  ".docx",
  ".pptx",
  "text/markdown",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
].join(",");

function formatOf(file: File) {
  const extension = /\.([a-z]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? "";
  return FORMATS[extension];
}

/** A file's bytes as base64, a slice at a time so a large file never builds one huge string argument. */
function base64Of(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

/**
 * Brings a Word document, Markdown file, or PowerPoint file into a new Canvas.
 * The host reads the file within its bounds, follows nothing it points to, and
 * decides whether this window may create a Canvas at all; this form only
 * reads the file and reports back.
 */
export function CanvasDocumentImport(props: CanvasDocumentImportProps) {
  const [file, setFile] = useState<File | undefined>(undefined);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [imported, setImported] = useState<Imported | null>(null);
  const [pickerKey, setPickerKey] = useState(0);
  const fileId = useId();
  const chosenId = useId();
  const titleId = useId();
  const reasonId = useId();
  const fileInput = useRef<HTMLInputElement>(null);

  const reset = () => {
    setFile(undefined);
    setTitle("");
    setProblem(null);
    setImported(null);
    setPickerKey((key) => key + 1);
  };

  const submit = async (chosen: File) => {
    setProblem(null);
    const kind = formatOf(chosen);
    if (kind === undefined) {
      setProblem(
        "Choose a Word document (.docx), a Markdown file (.md), or a PowerPoint file (.pptx).",
      );
      return;
    }
    if (chosen.size > kind.maxMb * 1024 * 1024) {
      // Not worth reading into the window; the host refuses it the same way.
      setProblem(
        `This ${kind.label} is larger than ${String(kind.maxMb)} MB, the most Octant imports.`,
      );
      return;
    }
    setBusy(true);
    try {
      const content =
        kind.format === "markdown"
          ? await chosen.text()
          : base64Of(new Uint8Array(await chosen.arrayBuffer()));
      const typed = title.trim();
      const result = await props.onImport({
        schemaVersion: 1,
        kind: "canvas-document-import",
        requestId: crypto.randomUUID() as CanvasDocumentImportRequest["requestId"],
        hostId: props.context.hostId,
        mode: props.context.mode,
        workspace: props.context.workspace,
        originThreadId: props.context.originThreadId,
        requestedAuthority: props.context.requestedAuthority,
        format: kind.format,
        content,
        ...(typed.length === 0 ? {} : { title: typed }),
        ...(chosen.name.trim().length === 0 ? {} : { fileName: chosen.name }),
      });
      if (result.kind === "imported") {
        setImported(result);
        props.onImported?.(result);
      } else {
        setProblem(result.message);
      }
    } catch {
      setProblem("The file could not be imported. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (imported !== null) {
    return (
      <section
        aria-label="Imported document"
        className="artifact-panel"
        data-testid="canvas-import-document-result"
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
            Its headings, text, lists, tables, and code are artifact blocks you can edit. It is
            marked as content from outside Octant.
          </p>
        </OctantAlert>
        <LeftOutSummary leftOut={imported.leftOut} />
      </section>
    );
  }

  return (
    <form
      aria-label="Import a document"
      className="artifact-panel"
      data-dialog-body="true"
      data-testid="canvas-import-document-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && file !== undefined) void submit(file);
      }}
    >
      <h3 className="artifact-part__title">Import a document</h3>
      <p className="artifact-panel__note">
        Octant makes a new document from the text, tables and speaker notes in a Word, Markdown or
        PowerPoint file, and leaves its pictures out.
      </p>
      <div className="artifact-fields">
        <ArtifactField htmlFor={fileId} label="File">
          {/* The system's picker stands behind Octant's own button, and the file
          chosen is named in Octant's words: its name, its kind, and its size. */}
          <div className="canvas-import-file">
            {/* ui-boundary-exception: native-file-input */}
            <input
              accept={ACCEPT}
              data-testid="canvas-import-document-file"
              disabled={busy}
              hidden
              id={fileId}
              key={pickerKey}
              onChange={(event) => setFile(event.currentTarget.files?.[0])}
              ref={fileInput}
              type="file"
            />
            <OctantButton
              aria-describedby={chosenId}
              disabled={busy}
              onClick={() => fileInput.current?.click()}
              type="button"
              variant="secondary"
            >
              {file === undefined ? "Choose a file…" : "Choose another…"}
            </OctantButton>
            <span
              className="canvas-import-file__chosen"
              data-chosen={file === undefined ? undefined : "true"}
              id={chosenId}
            >
              {file === undefined ? "Nothing chosen yet" : chosenFile(file)}
            </span>
          </div>
        </ArtifactField>
        <ArtifactField htmlFor={titleId} label="Title (optional)">
          <OctantInput
            disabled={busy}
            id={titleId}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={file === undefined ? "Imported document" : file.name}
            value={title}
          />
        </ArtifactField>
      </div>
      {problem === null ? null : (
        <OctantAlert testId="canvas-import-document-problem" tone="warning">
          {problem}
        </OctantAlert>
      )}
      <OctantDialogFooter
        {...(file === undefined && !busy ? { reason: "Choose a file to import.", reasonId } : {})}
      >
        <OctantButton
          disabled={busy}
          onClick={() => {
            reset();
            props.onClose();
          }}
          type="button"
          variant="secondary"
        >
          Cancel
        </OctantButton>
        <OctantButton
          {...(file === undefined && !busy ? { "aria-describedby": reasonId } : {})}
          data-testid="canvas-import-document-submit"
          disabled={busy || file === undefined}
          type="submit"
        >
          {busy ? "Importing…" : "Import"}
        </OctantButton>
      </OctantDialogFooter>
    </form>
  );
}

/** A chosen file as the form names it: its name, then its kind where Octant reads it, and its size. */
function chosenFile(file: File): string {
  const kind = formatOf(file);
  const size = formatBytes(file.size);
  return `${file.name} · ${kind === undefined ? size : `${kind.label}, ${size}`}`;
}

function count(value: number, one: string, many: string): string {
  return `${String(value)} ${value === 1 ? one : many}`;
}

/** What the import left out, so the person reads it before relying on the Canvas. */
function LeftOutSummary(props: { readonly leftOut: CanvasDocumentImportLeftOut }) {
  const { images, markup, truncated } = props.leftOut;
  const items = [
    images === 0 ? null : count(images, "picture", "pictures"),
    markup === 0 ? null : count(markup, "piece of HTML", "pieces of HTML"),
    truncated ? "the part past what one artifact holds" : null,
  ].filter((item): item is string => item !== null);
  if (items.length === 0) {
    return (
      <p className="artifact-panel__note" data-testid="canvas-import-document-left-out">
        Nothing was left out.
      </p>
    );
  }
  return (
    <div className="canvas-html-import__dropped" data-testid="canvas-import-document-left-out">
      <p className="artifact-panel__note">Left out:</p>
      <ul className="canvas-html-import__drop-list">
        {items.map((item) => (
          <li key={item}>
            <span className="canvas-html-import__drop-count">{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
