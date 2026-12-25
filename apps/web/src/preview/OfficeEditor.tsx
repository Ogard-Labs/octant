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
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import {
  officeFields,
  replaceOfficeField,
  selectionLabel,
  type OfficeSelection,
} from "./officeSelection";

type Edit = { readonly manifest: PreviewManifest; readonly selection: OfficeSelection };
type Source = Extract<PreviewTextReply, { kind: "ready" | "saved" }>;
type Read = NonNullable<PreviewClient["text"]>;
const EditContext = createContext<((edit: Edit) => void) | undefined>(undefined);
const extensions = { document: /\.docx$/i, workbook: /\.xlsx$/i, slides: /\.pptx$/i };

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
      Edit {selectionLabel(selection)}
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
  const [notice, setNotice] = useState("");
  const { text, manifest, refresh, reconnecting } = props;
  const operation = useRef(0);
  const activeRefresh = useRef(refresh);
  useLayoutEffect(() => {
    activeRefresh.current = refresh;
  }, [refresh]);
  const [source, setSource] = useState<Source>();
  useLayoutEffect(() => {
    setSource(undefined);
    setNotice("");
    setEdit(undefined);
    return () => {
      operation.current++;
    };
  }, [text, props.scope]);
  const close = () => {
    operation.current++;
    setEdit(undefined);
    setNotice("");
    setSource(undefined);
  };
  const open = async (entry: Edit) => {
    if (!text || reconnecting || edit) return;
    const request = ++operation.current;
    setEdit(entry);
    setNotice("Opening file…");
    try {
      const reply = await text({ target: entry.manifest.target });
      if (request !== operation.current) return;
      if (reply.kind !== "ready") {
        setNotice(
          reply.kind === "unauthorized"
            ? "Editing requires an active local Work or Code thread outside Plan."
            : "Octant can’t safely edit this file. Open it in its original app.",
        );
        return;
      }
      if (reply.fileKey !== entry.manifest.sourceVersion.contentSha256) {
        setNotice("The file changed. Refresh the preview before editing.");
        return;
      }
      setSource(reply);
      setNotice("");
    } catch {
      if (request === operation.current) setNotice("Couldn’t open the file for editing.");
    }
  };
  return (
    <EditContext
      value={text && !reconnecting && manifest?.capabilities.canSelect ? open : undefined}
    >
      {props.children}
      {edit &&
        text &&
        (source ? (
          <ReviewOfficeEdit
            {...edit}
            source={source}
            text={text}
            close={close}
            reconnecting={reconnecting}
            changed={manifest?.sourceVersion.contentSha256 !== source.fileKey}
            waiting={!manifest}
            retry={props.canRetry && !reconnecting ? refresh : undefined}
            saved={() => {
              close();
              activeRefresh.current?.();
            }}
          />
        ) : (
          <OctantDialog label={"Edit " + selectionLabel(edit.selection)} open onClose={close}>
            <p role="status">{notice}</p>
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

function ReviewOfficeEdit({
  manifest,
  selection,
  source,
  text,
  changed,
  waiting,
  retry,
  reconnecting,
  close,
  saved,
}: Edit & {
  readonly source: Source;
  readonly text: Read;
  readonly changed: boolean;
  readonly waiting: boolean;
  readonly retry: (() => void) | undefined;
  readonly reconnecting: boolean;
  readonly close: () => void;
  readonly saved: () => void;
}) {
  const titleId = useId();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [fields] = useState(() => officeFields(source.text, selection));
  const [index, setIndex] = useState(0);
  const field = fields[index];
  const [draft, setDraft] = useState(field?.value ?? "");
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  const [latest, setLatest] = useState<string>();
  const [saving, setSaving] = useState(false);
  const live = useRef(true);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const dirty = field !== undefined && draft !== field.value;
  const matches =
    field &&
    (selection.kind !== "document" || field.value === selection.text) &&
    (selection.kind !== "slides" || !field.speakerNotes || field.value === selection.notes);
  const multiline = selection.kind !== "workbook" && !field?.speakerNotes && /[\r\n]/.test(draft);
  const blankLine = field?.speakerNotes === true && /(^\n|\n\n|\n$)/.test(draft);
  const blocked =
    !matches || !dirty || saving || conflict || changed || reconnecting || multiline || blankLine;
  const title = "Edit " + selectionLabel(selection);
  const dismiss = () => {
    if (saving) return;
    if (!dirty) close();
    else setNotice("Choose Cancel to discard your proposed change.");
  };
  const save = async () => {
    if (!field || blocked) return;
    setSaving(true);
    setNotice("");
    const target = manifest.target;
    try {
      const change = {
        revision: source.revision,
        text: replaceOfficeField(source.text, selection, field, draft),
      };
      const answer = await text({ target, change });
      if (!live.current) return;
      if (answer.kind === "saved") {
        saved();
        return;
      }
      if (answer.kind === "conflict") {
        setConflict(true);
        const current = await text({ target }).catch(() => undefined);
        if (live.current && current?.kind === "ready")
          setLatest(
            officeFields(current.text, selection).find((item) => item.label === field.label)?.value,
          );
      } else if (answer.kind === "unsupported") {
        setNotice(
          "Octant can’t preserve the file with this change. Try a smaller edit or use the original app.",
        );
      } else if (answer.kind === "too-large") {
        setNotice("The edit exceeds the file size limit.");
      } else {
        setConflict(true);
        setNotice(
          "Couldn’t confirm the save. Copy your change and check the file before trying again.",
        );
      }
    } catch {
      if (live.current) {
        setConflict(true);
        setNotice(
          "Couldn’t confirm the save. Copy your change and check the file before trying again.",
        );
      }
    } finally {
      if (live.current) setSaving(false);
    }
  };
  return (
    <OctantDialog label={title} labelledBy={titleId} open onClose={dismiss} initialFocus={fieldRef}>
      <OctantDialogHeader
        title={title}
        titleId={titleId}
        description={manifest.target.displayName}
      />
      <div className="grid min-w-0 gap-3 overflow-auto">
        {!matches ? (
          <p role="status">The selected text can’t be matched to an editable part of the file.</p>
        ) : (
          <>
            {selection.kind === "slides" && (
              <OctantSelectField
                aria-label="Slide text"
                value={String(index)}
                disabled={dirty || saving || changed || conflict}
                options={fields.map((entry, i) => ({ label: entry.label, id: String(i) }))}
                onValueChange={(value) => {
                  setIndex(Number(value));
                  setDraft(fields[Number(value)]?.value ?? "");
                }}
              />
            )}
            <div>
              <p className="oct-meta">Original</p>
              <p className="max-h-[6lh] overflow-auto whitespace-pre-wrap wrap-anywhere">
                {field.value || "Empty"}
              </p>
            </div>
            {latest !== undefined && (
              <div>
                <p className="oct-meta">Current file</p>
                <p className="max-h-[6lh] overflow-auto whitespace-pre-wrap wrap-anywhere">
                  {latest || "Empty"}
                </p>
              </div>
            )}
            <label className="grid min-w-0 gap-1">
              Proposed change
              <OctantTextarea
                ref={fieldRef}
                rows={4}
                readOnly={saving}
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  if (!conflict) setNotice("");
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
            </label>
            {selection.kind === "workbook" && (
              <p className="oct-meta">
                Keep the cell’s type. Saving clears cached formula results on all sheets. Reopen in
                Excel to recalculate.
              </p>
            )}
            {(notice || reconnecting || changed || conflict || multiline || blankLine) && (
              <p role="status">
                {notice ||
                  (reconnecting
                    ? "Reconnecting to the thread. Save is unavailable."
                    : waiting && !conflict
                      ? retry
                        ? "The preview couldn’t load. Retry to check the file before saving."
                        : "Save is unavailable until the preview is ready."
                      : changed || conflict
                        ? "The file changed. Copy your proposal, then cancel and refresh the preview."
                        : blankLine
                          ? "Remove blank lines from speaker notes."
                          : "Keep the text on one line.")}
              </p>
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
        <OctantButton type="button" variant="secondary" disabled={saving} onClick={close}>
          Cancel
        </OctantButton>
        <OctantButton type="button" disabled={blocked} onClick={() => void save()}>
          {saving ? "Saving…" : "Save"}
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
