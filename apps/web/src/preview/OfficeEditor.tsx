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
import { officePlaceAt, officePlaceNow, type OfficePlace } from "./officePlace";
import {
  matchesSlideCell,
  officeFields,
  replaceOfficeField,
  sameField,
  selectionLabel,
  type Field,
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
const reloaded: Notice = {
  tone: "neutral",
  text: "The file is reloaded. This is its text now.",
};
const EditContext = createContext<((edit: Edit) => void) | undefined>(undefined);
const extensions = { document: /\.docx$/i, workbook: /\.xlsx$/i, slides: /\.pptx$/i };

function sourceRequest(target: PreviewManifest["target"], selection: OfficeSelection) {
  return {
    target,
    ...(selection.kind === "workbook" && { workbookCell: selection.workbookCell }),
  };
}

/** The file as it is now, unless the host could not read it or no longer opens this place. */
type Again =
  | { readonly kind: "unread" | "closed" }
  | {
      readonly kind: "read";
      readonly source: Source;
      /** Where the change certainly belongs. */
      readonly place: OfficePlace | undefined;
      /** What has its number now, which may be another text. */
      readonly there: OfficePlace | undefined;
    };

async function readAgain(
  read: (selection: OfficeSelection) => Promise<PreviewTextReply | undefined>,
  before: string,
  edited: OfficePlace,
  change: string,
): Promise<Again> {
  const sheet = edited.selection.kind === "workbook";
  let source = await read(edited.selection);
  // The host opens no sheet for a cell that is empty now or holds a formula.
  if (sheet && source?.kind === "unsupported") return { kind: "closed" };
  if (source?.kind !== "ready") return { kind: "unread" };
  const { text, fileKey } = source;
  const place = officePlaceNow(before, text, edited, change);
  // A sheet is read for one cell. One that moved is read again, so the host
  // checks Save against the cell it writes to.
  if (sheet && place && selectionLabel(place.selection) !== selectionLabel(edited.selection)) {
    source = await read(place.selection);
    if (source?.kind === "unsupported") return { kind: "closed" };
    if (source?.kind !== "ready" || source.fileKey !== fileKey) return { kind: "unread" };
  }
  return { kind: "read", source, place, there: officePlaceAt(text, edited) };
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
    <OctantButton size="sm" type="button" variant="secondary" onClick={() => void copy()}>
      {state === "copied" ? "Copied" : state === "refused" ? "Not copied" : "Copy change"}
    </OctantButton>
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
  /** Set once a reload could not tell where the change belongs. */
  const [lost, setLost] = useState<"gone" | "unsure">();
  /** The words at this place in the last copy read, and the version the preview showed then. */
  const [latest, setLatest] = useState<{
    readonly text: string;
    readonly fileKey: string;
    readonly beside: string | undefined;
  }>();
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
  /** Reads the file as it is now and shows the words it has at this place. */
  const readNow = async (edited: Field): Promise<Again> => {
    const again = await readAgain(
      (at) => text(sourceRequest(manifest.target, at)).catch(() => undefined),
      source.text,
      { selection, field: edited },
      draft,
    );
    const now = again.kind === "read" ? (again.place ?? again.there) : undefined;
    if (live.current)
      setLatest(
        again.kind === "read" && now
          ? { text: now.field.value, fileKey: again.source.fileKey, beside: shown }
          : undefined,
      );
    return again;
  };
  /**
   * Puts the proposal beside the file as it is now. Nothing is saved: Save is
   * the person's, and it is offered only where the change certainly belongs.
   */
  const reload = async () => {
    if (!field || saving || reloading || reconnecting) return;
    setReloading(true);
    setNotice(undefined);
    const again = await readNow(field);
    if (!live.current) return;
    setReloading(false);
    fieldRef.current?.focus();
    if (again.kind === "unread") {
      setConflict(true);
      setNotice(unreadable);
      return;
    }
    const newer = again.kind === "read" ? again : undefined;
    // Save waits until the preview behind the dialog shows this version too.
    if (shown !== newer?.source.fileKey) refresh();
    // With nothing typed there is nothing to misplace: the dialog follows the file.
    const now = newer?.place ?? (dirty ? undefined : newer?.there);
    if (!newer || !now) {
      setConflict(true);
      setLost(newer && !newer.there ? "gone" : "unsure");
      return;
    }
    const choices = dirty
      ? [now.field]
      : officeFields(newer.source.text, now.selection).filter(
          (entry) => sameField(entry, now.field) || matchesSlideCell(now.selection, entry),
        );
    setBase({
      source: newer.source,
      selection: now.selection,
      fields: choices,
      earlier: dirty ? (base.earlier ?? field.value) : undefined,
      before: shown,
    });
    setIndex(choices.findIndex((entry) => sameField(entry, now.field)));
    setConflict(false);
    setLost(undefined);
    if (!dirty) {
      setDraft(now.field.value);
      setNotice(reloaded);
    }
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
      const answer = await text({ ...sourceRequest(manifest.target, selection), change });
      if (!live.current) return;
      if (answer.kind === "saved") {
        saved();
        return;
      }
      if (answer.kind === "conflict") {
        setConflict(true);
        setLatest(undefined);
        await readNow(field);
      } else if (answer.kind === "unsupported") {
        setNotice({
          tone: "danger",
          text: "Octant can't preserve the file with this change. Try a smaller edit or use the original app.",
        });
      } else if (answer.kind === "too-large") {
        setNotice({ tone: "danger", text: "The edit exceeds the file size limit." });
      } else {
        setConflict(true);
        setLatest(undefined);
        setNotice(unconfirmed);
      }
    } catch {
      if (live.current) {
        setConflict(true);
        setLatest(undefined);
        setNotice(unconfirmed);
      }
    } finally {
      if (live.current) setSaving(false);
    }
  };
  const original = base.earlier ?? field?.value;
  // The words of the file as last read, while no newer version is known, and
  // only where they differ from the original above them.
  const current =
    latest &&
    latest.text !== original &&
    (shown === undefined || shown === latest.fileKey || shown === latest.beside)
      ? latest.text
      : undefined;
  const misplaced =
    lost &&
    warning(
      lost === "gone"
        ? dirty
          ? "The file no longer has this place. Copy your change, then choose where it belongs."
          : "The file no longer has this place. Choose another in the file."
        : dirty
          ? "Octant can't tell where this change belongs now. Copy it, then choose the place again in the file."
          : "Octant can't tell where this text is now. Choose the place again in the file.",
    );
  const standing: Notice | undefined =
    notice ??
    misplaced ??
    (reconnecting
      ? warning("Reconnecting to the thread. Save is unavailable.")
      : waiting && !conflict
        ? warning(
            retry
              ? "The preview couldn't load. Retry to check the file before saving."
              : "Save is unavailable until the preview is ready.",
          )
        : changed || conflict
          ? warning(
              dirty
                ? "The file changed. Reload it to see whether your change still fits."
                : "The file changed. Reload it to see its text now.",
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
                : base.earlier === undefined
                  ? undefined
                  : {
                      tone: "neutral",
                      text: !dirty
                        ? "The file already has this text. There is nothing to save."
                        : field.value === original
                          ? "The file is reloaded. It still has the original text here, so you can save your change."
                          : "The file is reloaded. Save replaces the text it has here now.",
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
            <FileText label="Original" text={original ?? ""} />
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
                readOnly={saving || reloading}
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  if (!conflict || lost) setNotice(undefined);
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
              <OctantAlert
                action={
                  lost && dirty ? (
                    <CopyChange
                      change={draft}
                      refused={() => {
                        fieldRef.current?.focus();
                        fieldRef.current?.select();
                      }}
                    />
                  ) : undefined
                }
                layout="row"
                tone={standing.tone}
              >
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
        {lost === undefined && (
          <OctantButton type="button" disabled={blocked} onClick={() => void save()}>
            {saving ? "Saving…" : "Save"}
          </OctantButton>
        )}
      </OctantDialogFooter>
    </OctantDialog>
  );
}
