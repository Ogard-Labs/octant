import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { PreviewClient } from "@octant/client-runtime/preview-client";
import type { PreviewManifest, PreviewTextReply } from "@octant/contracts/previews";
import { useFileDisplay } from "../privacy/displayMask";
import { OctantAlert, type OctantAlertProps } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantField, OctantFieldDescription, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import {
  matchesSlideCell,
  officeFields,
  replaceOfficeField,
  selectionLabel,
  type OfficeSelection,
} from "./officeSelection";
import "../ui/base/octant-form-dialog.css";

type Edit = { readonly manifest: PreviewManifest; readonly selection: OfficeSelection };
type Source = Extract<PreviewTextReply, { kind: "ready" | "saved" }>;
type Read = NonNullable<PreviewClient["text"]>;
interface Notice {
  readonly tone: NonNullable<OctantAlertProps["tone"]>;
  readonly text: string;
}
const warning = (text: string): Notice => ({ tone: "warning", text });
const EditContext = createContext<((edit: Edit) => void) | undefined>(undefined);
const extensions = { document: /\.docx$/i, workbook: /\.xlsx$/i, slides: /\.pptx$/i };

function sourceRequest(target: PreviewManifest["target"], selection: OfficeSelection) {
  return {
    target,
    ...(selection.kind === "workbook" && { workbookCell: selection.workbookCell }),
  };
}

export function OfficeEditButton({ manifest, selection }: Edit) {
  const open = useContext(EditContext);
  if (!open || !extensions[selection.kind].test(manifest.target.displayName)) return null;
  return (
    <OctantButton
      type="button"
      variant="secondary"
      size="sm"
      onClick={() => open({ manifest, selection })}
    >
      Edit {selection.kind === "workbook" ? selection.address : selectionLabel(selection)}
    </OctantButton>
  );
}

/** Keep the reviewed selection and draft separate from the preview's refresh lifecycle. */
export function OfficeEditorScope(props: {
  readonly text: Read | undefined;
  readonly scope: string | undefined;
  readonly reconnecting: boolean;
  readonly manifest: PreviewManifest | undefined;
  readonly canRetry: boolean;
  readonly refresh: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  const [edit, setEdit] = useState<Edit>();
  const [notice, setNotice] = useState<Notice>();
  const display = useFileDisplay();
  const { text, manifest, refresh, reconnecting } = props;
  const titleId = useId();
  const operation = useRef(0);
  const activeRefresh = useRef(refresh);
  useLayoutEffect(() => {
    activeRefresh.current = refresh;
  }, [refresh]);
  const [source, setSource] = useState<Source>();
  useLayoutEffect(() => {
    setSource(undefined);
    setNotice(undefined);
    setEdit(undefined);
    return () => {
      operation.current++;
    };
  }, [text, props.scope]);
  const close = () => {
    operation.current++;
    setEdit(undefined);
    setNotice(undefined);
    setSource(undefined);
  };
  const open = async (entry: Edit) => {
    if (!text || reconnecting || edit) return;
    const request = ++operation.current;
    setEdit(entry);
    setNotice(undefined);
    try {
      const reply = await text(sourceRequest(entry.manifest.target, entry.selection));
      if (request !== operation.current) return;
      if (reply.kind !== "ready") {
        setNotice(
          warning(
            reply.kind === "unauthorized"
              ? "Editing requires an active local thread with folder access outside Plan."
              : "Octant can't safely edit this file. Open it in its original app.",
          ),
        );
        return;
      }
      if (reply.fileKey !== entry.manifest.sourceVersion.contentSha256) {
        setNotice(warning("The file changed. Refresh the preview before editing."));
        return;
      }
      setSource(reply);
    } catch {
      if (request === operation.current)
        setNotice({ tone: "danger", text: "Couldn't open the file for editing." });
    }
  };
  return (
    <EditContext
      value={
        !display.enabled && text && !reconnecting && manifest?.capabilities.canSelect
          ? open
          : undefined
      }
    >
      {props.children}
      {edit &&
        text &&
        (source || !display.enabled) &&
        (source ? (
          <ReviewOfficeEdit
            {...edit}
            source={source}
            text={text}
            close={close}
            reconnecting={reconnecting}
            shown={manifest?.sourceVersion.contentSha256}
            refresh={() => activeRefresh.current?.()}
            retry={props.canRetry && !reconnecting ? refresh : undefined}
            saved={() => {
              close();
              activeRefresh.current?.();
            }}
          />
        ) : (
          <OctantDialog
            className="octant-form-dialog"
            label={"Edit " + selectionLabel(edit.selection)}
            labelledBy={titleId}
            open
            onClose={close}
          >
            <OctantDialogHeader
              title={"Edit " + selectionLabel(edit.selection)}
              titleId={titleId}
              description={display.text(edit.manifest.target.displayName)}
            />
            <div className="octant-form-dialog__body">
              {notice === undefined ? (
                <p className="oct-meta" role="status">
                  Opening file…
                </p>
              ) : (
                <OctantAlert layout="row" tone={notice.tone}>
                  {notice.text}
                </OctantAlert>
              )}
            </div>
            <OctantDialogFooter>
              <OctantButton type="button" variant="secondary" onClick={close}>
                Cancel
              </OctantButton>
            </OctantDialogFooter>
          </OctantDialog>
        ))}
    </EditContext>
  );
}

/** The words of the file as they stand, in the well a document's text has. */
function FileText(props: { readonly label: string; readonly text: string }) {
  return (
    <OctantField>
      <p className="oct-meta font-medium">{props.label}</p>
      <p
        aria-label={props.label}
        className="document-text-well document-text-well--field max-h-[6lh] overflow-auto whitespace-pre-wrap wrap-anywhere"
        role="region"
        tabIndex={0}
      >
        {props.text || "Empty"}
      </p>
    </OctantField>
  );
}

/** Copies the proposal, so the person can take it to the place they choose anew. */
function CopyChange(props: { readonly change: string; readonly refused: () => void }) {
  const [state, setState] = useState<"copied" | "refused">();
  useEffect(() => {
    if (state === undefined) return;
    const timer = setTimeout(() => setState(undefined), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(props.change);
      setState("copied");
    } catch {
      setState("refused");
      props.refused();
    }
  };
  return (
    <OctantButton type="button" onClick={() => void copy()}>
      {state === "copied" ? "Copied" : state === "refused" ? "Not copied" : "Copy change"}
    </OctantButton>
  );
}

function ReviewOfficeEdit({
  manifest,
  selection,
  source,
  text,
  shown,
  refresh,
  retry,
  reconnecting,
  close,
  saved,
}: Edit & {
  readonly source: Source;
  readonly text: Read;
  /** The version the preview behind the dialog shows, once it has loaded. */
  readonly shown: string | undefined;
  readonly refresh: () => void;
  readonly retry: (() => void) | undefined;
  readonly reconnecting: boolean;
  readonly close: () => void;
  readonly saved: () => void;
}) {
  const titleId = useId();
  const fieldId = useId();
  const partId = useId();
  const display = useFileDisplay();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [fields] = useState(() =>
    officeFields(source.text, selection).filter((entry) => matchesSlideCell(selection, entry)),
  );
  const [index, setIndex] = useState(0);
  const field = fields[index];
  const [draft, setDraft] = useState(field?.value ?? "");
  const [notice, setNotice] = useState<Notice>();
  /** Set once Save is over for good: the host had another file, or its answer never came. */
  const [stopped, setStopped] = useState<"changed" | "unconfirmed">();
  /** The words the file had at this place when it was read after that. */
  const [latest, setLatest] = useState<{ readonly text: string; readonly fileKey: string }>();
  const [saving, setSaving] = useState(false);
  const live = useRef(true);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const waiting = shown === undefined;
  const changed = shown !== source.fileKey;
  // While a save is on its way its answer decides: a new version may be this very change.
  const over = stopped !== undefined || (changed && !waiting && !saving);
  useLayoutEffect(() => {
    // Save leaves the dialog when it is over, and may have held the focus.
    if (over && document.activeElement === document.body) fieldRef.current?.focus();
  }, [over]);
  // Keep the proposal in memory, with no editable or hidden source in the DOM.
  if (display.enabled) return null;
  const dirty = field !== undefined && draft !== field.value;
  const matches =
    field &&
    (selection.kind !== "document" || field.value === selection.text) &&
    (selection.kind !== "slides" || !field.speakerNotes || field.value === selection.notes);
  const multiline =
    selection.kind !== "workbook" &&
    !field?.speakerNotes &&
    (/[\r\n]/.test(draft) || (!!field?.tableCell && /[\u2028\u2029]/.test(draft)));
  const blankLine = field?.speakerNotes === true && /(^\n|\n\n|\n$)/.test(draft);
  const emptyLine = field?.identity !== undefined && (field.tableCell ? !draft.trim() : !draft);
  const blocked =
    !matches ||
    !dirty ||
    saving ||
    stopped !== undefined ||
    changed ||
    reconnecting ||
    multiline ||
    blankLine ||
    emptyLine;
  const title = "Edit " + selectionLabel(selection);
  const dismiss = () => {
    if (saving) return;
    if (!dirty) close();
    else setNotice(warning("Choose Cancel to discard your proposed change."));
  };
  const request = sourceRequest(manifest.target, selection);
  /**
   * Ends Save, and shows the file as it is now: its words at this place, and the
   * whole of it behind the dialog. A changed file may read the same here and be
   * another row, slide or picture, and nobody would see a save land there. So
   * Save never follows the change to the new version; the person chooses the
   * place again.
   */
  const stop = async (why: "changed" | "unconfirmed") => {
    setStopped(why);
    refresh();
    const now = await text(request).catch(() => undefined);
    if (!live.current || now?.kind !== "ready") return;
    const there = officeFields(now.text, selection).find(
      (item) => item.label === field?.label && item.identity === field.identity,
    );
    if (there) setLatest({ text: there.value, fileKey: now.fileKey });
  };
  const save = async () => {
    if (!field || blocked) return;
    setSaving(true);
    setNotice(undefined);
    try {
      const change = {
        revision: source.revision,
        text: replaceOfficeField(source.text, selection, field, draft),
      };
      const answer = await text({ ...request, change });
      if (!live.current) return;
      if (answer.kind === "saved") {
        saved();
        return;
      }
      if (answer.kind === "conflict") {
        void stop("changed");
      } else if (answer.kind === "unsupported") {
        setNotice({
          tone: "danger",
          text: "Octant can't preserve the file with this change. Try a smaller edit or use the original app.",
        });
      } else if (answer.kind === "too-large") {
        setNotice({ tone: "danger", text: "The edit exceeds the file size limit." });
      } else {
        void stop("unconfirmed");
      }
    } catch {
      if (live.current) void stop("unconfirmed");
    } finally {
      if (live.current) setSaving(false);
    }
  };
  // Read words count only while the preview knows of no newer version.
  const current =
    latest && (waiting || shown === latest.fileKey || !changed) ? latest.text : undefined;
  const ended = !over
    ? undefined
    : stopped === "unconfirmed"
      ? dirty
        ? "Couldn't confirm the save. Copy your change, then check the file before trying again."
        : "Couldn't confirm the save. Check the file before trying again."
      : dirty
        ? "The file changed. Copy your change, then choose the place again in the file."
        : "The file changed. Choose the place again in the file.";
  // How to change a save the host refused is no use once no save can follow.
  const standing = over
    ? notice?.tone === "danger"
      ? undefined
      : notice
    : (notice ??
      (reconnecting
        ? warning("Reconnecting to the thread. Save is unavailable.")
        : waiting
          ? warning(
              retry
                ? "The preview couldn't load. Retry to check the file before saving."
                : "Save is unavailable until the preview is ready.",
            )
          : blankLine
            ? warning("Remove blank lines from speaker notes.")
            : emptyLine
              ? warning(
                  field?.tableCell
                    ? "Keep some text in this cell."
                    : "Keep some text on this line.",
                )
              : multiline
                ? warning("Keep the text on one line.")
                : undefined));
  return (
    <OctantDialog
      className="octant-form-dialog"
      label={title}
      labelledBy={titleId}
      open
      onClose={dismiss}
      initialFocus={fieldRef}
    >
      <OctantDialogHeader
        title={title}
        titleId={titleId}
        description={display.text(manifest.target.displayName)}
      />
      <div className="octant-form-dialog__body">
        {!matches ? (
          <OctantAlert layout="row" tone="warning">
            The selected text can't be matched to an editable part of the file.
          </OctantAlert>
        ) : (
          <>
            {/* First, because it decides what the person does with the rest. */}
            {ended === undefined ? null : (
              <OctantAlert layout="row" tone="warning">
                {ended}
              </OctantAlert>
            )}
            {selection.kind === "slides" && (
              <OctantField>
                <OctantFieldLabel htmlFor={partId}>Slide text</OctantFieldLabel>
                <OctantSelectField
                  id={partId}
                  value={String(index)}
                  disabled={dirty || saving || changed || over}
                  options={fields.map((entry, i) => ({ label: entry.label, id: String(i) }))}
                  onValueChange={(value) => {
                    setIndex(Number(value));
                    setDraft(fields[Number(value)]?.value ?? "");
                  }}
                />
              </OctantField>
            )}
            <FileText label="Original" text={field.value} />
            {current !== undefined && <FileText label="Current file" text={current} />}
            <OctantField>
              <OctantFieldLabel className="oct-meta" htmlFor={fieldId}>
                Proposed change
              </OctantFieldLabel>
              <OctantTextarea
                {...(selection.kind === "workbook"
                  ? { "aria-describedby": `${fieldId}-note` }
                  : {})}
                id={fieldId}
                ref={fieldRef}
                rows={4}
                readOnly={saving}
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setNotice(undefined);
                }}
                onKeyDown={(event) => {
                  if (
                    (event.metaKey || event.ctrlKey) &&
                    event.key === "Enter" &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    void save();
                  }
                }}
              />
              {selection.kind === "workbook" && (
                <OctantFieldDescription id={`${fieldId}-note`}>
                  Keep the cell's type. Saving clears cached formula results on all sheets. Reopen
                  in Excel to recalculate.
                </OctantFieldDescription>
              )}
            </OctantField>
            {standing === undefined ? null : (
              <OctantAlert layout="row" tone={standing.tone}>
                {standing.text}
              </OctantAlert>
            )}
          </>
        )}
      </div>
      <OctantDialogFooter>
        {waiting && retry && !over && (
          <OctantButton type="button" variant="secondary" disabled={saving} onClick={retry}>
            Retry preview
          </OctantButton>
        )}
        <OctantButton type="button" variant="secondary" disabled={saving} onClick={close}>
          Cancel
        </OctantButton>
        {/* Once Save is over, the way on stands in its place. */}
        {!over ? (
          <OctantButton type="button" disabled={blocked} onClick={() => void save()}>
            {saving ? "Saving…" : "Save"}
          </OctantButton>
        ) : dirty ? (
          <CopyChange
            change={draft}
            refused={() => {
              fieldRef.current?.focus();
              fieldRef.current?.select();
            }}
          />
        ) : null}
      </OctantDialogFooter>
    </OctantDialog>
  );
}
