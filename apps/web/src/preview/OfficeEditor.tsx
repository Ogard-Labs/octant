import {
  createContext,
  useContext,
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
  officeFieldAgain,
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
const unconfirmed = warning(
  "Couldn't confirm the save. Reload the file to see whether it holds your change.",
);
const unreadable = warning("Couldn't reload the file. Your proposed change is still here.");
const placeGone = warning(
  "The file no longer has this place. Copy your proposed change, then cancel.",
);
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
              ? "Editing requires an active local Work or Code thread outside Plan."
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
              <OctantButton type="button" variant="outline" onClick={close}>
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
      <p className="oct-meta">{props.label}</p>
      <p
        aria-label={props.label}
        className="document-text-well max-h-[6lh] overflow-auto whitespace-pre-wrap wrap-anywhere"
        role="region"
        tabIndex={0}
      >
        {props.text || "Empty"}
      </p>
    </OctantField>
  );
}

function ReviewOfficeEdit({
  manifest,
  selection: opened,
  source: first,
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
  // What the change is made against: the file as it opened, or as last reloaded.
  const [base, setBase] = useState(() => ({
    source: first,
    selection: opened,
    fields: officeFields(first.text, opened).filter((entry) => matchesSlideCell(opened, entry)),
    /** The words this place had when it opened, once the file was reloaded. */
    earlier: undefined as string | undefined,
    /** The version the preview showed at the reload. */
    before: undefined as string | undefined,
  }));
  const { source, selection, fields } = base;
  // A refresh the reload asked for may show the version before it a while.
  const waiting = shown === undefined || (shown === base.before && shown !== source.fileKey);
  const changed = shown !== source.fileKey;
  const [index, setIndex] = useState(0);
  const field = fields[index];
  const [draft, setDraft] = useState(field?.value ?? "");
  const [notice, setNotice] = useState<Notice>();
  const [conflict, setConflict] = useState(false);
  const [latest, setLatest] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [reloading, setReloading] = useState(false);
  const live = useRef(true);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  // Keep the proposal in memory, with no editable or hidden source in the DOM.
  if (display.enabled) return null;
  const dirty = field !== undefined && draft !== field.value;
  // A reloaded file is compared by the person, and the host checks its place.
  const matches =
    field &&
    (base.earlier !== undefined ||
      ((selection.kind !== "document" || field.value === selection.text) &&
        (selection.kind !== "slides" || !field.speakerNotes || field.value === selection.notes)));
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
    reloading ||
    conflict ||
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
  /** Reads the file again under the proposed change. Nothing is saved: Save is the person's. */
  const reload = async () => {
    if (!field || saving || reloading || reconnecting) return;
    setReloading(true);
    setNotice(undefined);
    const answer = await text(sourceRequest(manifest.target, selection)).catch(() => undefined);
    if (!live.current) return;
    setReloading(false);
    if (answer?.kind !== "ready") {
      setConflict(true);
      setNotice(unreadable);
      return;
    }
    const again = officeFieldAgain(answer.text, selection, field);
    if (again === undefined) {
      setConflict(true);
      setLatest(undefined);
      setNotice(placeGone);
      return;
    }
    setBase({
      source: answer,
      selection: again.selection,
      fields: [again.field],
      earlier: base.earlier ?? field.value,
      before: shown,
    });
    setIndex(0);
    setConflict(false);
    setLatest(undefined);
    fieldRef.current?.focus();
    // Save waits until the preview behind the dialog shows this version too.
    if (shown !== answer.fileKey) refresh();
  };
  const save = async () => {
    if (!field || blocked) return;
    setSaving(true);
    setNotice(undefined);
    const target = manifest.target;
    try {
      const request = sourceRequest(target, selection);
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
        setConflict(true);
        const current = await text(request).catch(() => undefined);
        if (live.current && current?.kind === "ready")
          setLatest(officeFieldAgain(current.text, selection, field)?.field.value);
      } else if (answer.kind === "unsupported") {
        setNotice({
          tone: "danger",
          text: "Octant can't preserve the file with this change. Try a smaller edit or use the original app.",
        });
      } else if (answer.kind === "too-large") {
        setNotice({ tone: "danger", text: "The edit exceeds the file size limit." });
      } else {
        setConflict(true);
        setNotice(unconfirmed);
      }
    } catch {
      if (live.current) {
        setConflict(true);
        setNotice(unconfirmed);
      }
    } finally {
      if (live.current) setSaving(false);
    }
  };
  const current = latest ?? (base.earlier === undefined ? undefined : field?.value);
  const standing: Notice | undefined =
    notice ??
    (reconnecting
      ? warning("Reconnecting to the thread. Save is unavailable.")
      : waiting && !conflict
        ? warning(
            retry
              ? "The preview couldn't load. Retry to check the file before saving."
              : "Save is unavailable until the preview is ready.",
          )
        : changed || conflict
          ? warning("The file changed. Reload it to compare your change with it and save again.")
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
                : base.earlier === undefined
                  ? undefined
                  : {
                      tone: "neutral",
                      text: dirty
                        ? "The file is reloaded. Compare your change with it, then save."
                        : "The file already has this text. There is nothing to save.",
                    });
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
            {selection.kind === "slides" && (
              <OctantField>
                <OctantFieldLabel htmlFor={partId}>Slide text</OctantFieldLabel>
                <OctantSelectField
                  id={partId}
                  value={String(index)}
                  disabled={dirty || saving || changed || conflict}
                  options={fields.map((entry, i) => ({ label: entry.label, id: String(i) }))}
                  onValueChange={(value) => {
                    setIndex(Number(value));
                    setDraft(fields[Number(value)]?.value ?? "");
                  }}
                />
              </OctantField>
            )}
            <FileText label="Original" text={base.earlier ?? field.value} />
            {current !== undefined && <FileText label="Current file" text={current} />}
            <OctantField>
              <OctantFieldLabel htmlFor={fieldId}>Proposed change</OctantFieldLabel>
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
                  if (!conflict) setNotice(undefined);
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
        {waiting && retry && !conflict && (
          <OctantButton type="button" variant="secondary" disabled={saving} onClick={retry}>
            Retry preview
          </OctantButton>
        )}
        {field && (conflict || (changed && shown !== undefined) || reloading) && (
          <OctantButton
            type="button"
            variant="secondary"
            disabled={saving || reloading || reconnecting}
            onClick={() => void reload()}
          >
            {reloading ? "Reloading…" : "Reload file"}
          </OctantButton>
        )}
        <OctantButton type="button" variant="outline" disabled={saving} onClick={close}>
          Cancel
        </OctantButton>
        <OctantButton type="button" disabled={blocked} onClick={() => void save()}>
          {saving ? "Saving…" : "Save"}
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
