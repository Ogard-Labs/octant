import type {
  CloudDocumentDestination,
  CloudDocumentEdit,
  CloudDocumentEntry,
  CloudDocumentOpenResult,
  CloudDocumentReconciliation,
  CloudDocumentResult,
} from "@octant/contracts/cloud-documents";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useFileDisplay } from "../privacy/displayMask";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantField, OctantFieldDescription, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { scrollFadeInlineRef } from "../ui/scrollFade";
import { CloudCopyForm, copyDestinations, selectionLabels } from "./CloudDocumentDestination";
import { CloudEntries } from "./CloudFolder";
import { CloudDocumentText, passageName } from "./CloudDocumentText";
import { CloudPane } from "./CloudPane";
import { CloudSheetRange, UNCERTAIN_RANGE } from "./CloudSheetRange";
import type { CloudDocuments, CloudRoot } from "./cloudDocuments";
import { rangeCells } from "./sheetRangeText";
import { useCloudWrite } from "./useCloudWrite";
import { useSheetRangeEdit } from "./useSheetRangeEdit";

type Opened = Extract<CloudDocumentOpenResult, { outcome: "opened" }>;
type Draft = NonNullable<Opened["draft"]> & {
  /** Local only. A copy comparison never authorizes replacing the original. */
  readonly onCopyRefusal?: "copy-only" | "conflict" | "refused";
};
type Native = Exclude<CloudDocumentEdit, { kind: "bytes" }>;
const conflictNotice = "The original changed. The earlier change wasn't saved.";
const fileConflictNotice =
  "The earlier copy wasn't created. Check the original file and the destination name.";
const refusedNotice = "Couldn't save the earlier change. Check your access.";
// A refusal names no reason. For a Google sheet, the one kind that opens as
// cells, it is most often something in the sheet that a copy would lose.
const sheetLimits =
  "Octant can't copy a sheet with parts such as merged cells, charts, filters, dropdowns or protected ranges, and your access may be the reason too.";
const refusedSheetNotice = `The earlier copy wasn't created. ${sheetLimits}` as const;
type Success = "Saved" | "Copy saved";
interface CheckedSave {
  readonly operationId: string;
  readonly notice:
    | Success
    | typeof conflictNotice
    | typeof fileConflictNotice
    | typeof refusedNotice
    | typeof refusedSheetNotice;
}
function refusalNotice(kind: CloudDocumentEdit["kind"], isCopy: boolean) {
  return isCopy && kind === "formula" ? refusedSheetNotice : refusedNotice;
}
function isRefusedNotice(notice: CheckedSave["notice"]) {
  return notice === refusedNotice || notice === refusedSheetNotice;
}
function isConflictNotice(notice: CheckedSave["notice"]) {
  return notice === conflictNotice || notice === fileConflictNotice;
}
interface ReadRequest {
  readonly anchor?: string;
  readonly draft?: Draft;
  readonly checked?: CheckedSave;
  readonly refusedCheck?: { readonly operationId: string; readonly destinationRef?: string };
}
interface ActiveRead extends ReadRequest {
  readonly destinations: readonly string[];
  /** A passage pressed in the text: the page stands while the host opens it. */
  readonly picked?: boolean;
}

function officeDestinations(documents: CloudDocuments) {
  return documents.destinations
    .filter(({ formats }) => formats.some((f) => f === "docx" || f === "xlsx" || f === "pptx"))
    .map(({ opaqueRef }) => opaqueRef);
}

interface ReaderProps {
  readonly documents: CloudDocuments;
  readonly root: CloudRoot;
  readonly entry: CloudDocumentEntry;
  /** The line over the document: the account and what it may do, or that a change becomes a copy. */
  readonly detail: (copyOnly?: boolean) => ReactNode;
  readonly onChoose: (entry: CloudDocumentEntry) => void;
  readonly onBack: () => void;
}

// A checked operation can belong to a selection that no longer exists.
// Report the outcome without attaching its draft to the fallback selection.
function checkedResult(
  result: CloudDocumentReconciliation,
  opaqueRef: string,
  operationId: string,
  kind: CloudDocumentEdit["kind"],
): ReadRequest {
  switch (result.outcome) {
    case "confirmed":
      return {
        checked: { operationId, notice: result.operation === "copy" ? "Copy saved" : "Saved" },
      };
    case "saved":
      return {
        checked: { operationId, notice: result.opaqueRef === opaqueRef ? "Saved" : "Copy saved" },
      };
    case "conflict":
      return {
        checked: { operationId, notice: kind === "bytes" ? fileConflictNotice : conflictNotice },
      };
    case "write-refused":
      return {
        checked: { operationId, notice: refusalNotice(kind, result.operation === "copy") },
      };
    default:
      return {};
  }
}

function refusedCopy(draft: Draft): Draft {
  // After a fresh open the reader no longer knows how this copy was prepared.
  // Keep it copy-only instead of promoting the copy revision to a replacement.
  return { ...draft, outcome: draft.onCopyRefusal ?? "copy-only" };
}

function sameSelection(a: CloudDocumentEdit, b: CloudDocumentEdit) {
  return a.kind === b.kind && (a.kind === "bytes" || (b.kind !== "bytes" && a.anchor === b.anchor));
}

function pendingOperation(opened: Opened) {
  return (
    opened.pendingOperationId ??
    (opened.draft?.outcome === "unconfirmed" ? opened.draft.operationId : undefined)
  );
}

function restoredDraft(opened: Opened, draft: Draft | undefined): Draft | undefined {
  if (!draft) return opened.draft;
  const pending = pendingOperation(opened);
  if (pending && pending !== draft.operationId) return opened.draft;
  if (draft.outcome === "unconfirmed") {
    // A successful copy also leaves no draft. After a refused check, keep
    // checking the same operation until the host reports its outcome.
    return opened.draft?.operationId === draft.operationId && opened.draft.outcome !== "unconfirmed"
      ? opened.draft
      : draft;
  }
  // Only the host can compare the original version with this fresh read.
  if (
    draft.edit.kind === "bytes" &&
    draft.outcome === "conflict" &&
    opened.draft?.operationId === draft.operationId &&
    opened.draft.outcome === "conflict"
  )
    return opened.draft;
  return draft;
}

function unresolvedCheck(opened: Opened, request: ActiveRead) {
  const check = request.refusedCheck;
  if (!check) return;
  const pending = pendingOperation(opened);
  if (pending) return pending === check.operationId ? check : undefined;
  if (opened.draft?.operationId === check.operationId) return;
  // A hidden Office operation still blocks copies at the host. Only keep
  // the check when the source allows copying and the destinations survive.
  // Never bring back cached bytes to do so.
  if (opened.content.kind === "bytes" && (!opened.canCopy || !request.destinations.length)) return;
  return check;
}

/** What a checked save came to: a quiet line when it was saved, an alert when it was not. */
function CheckedNotice(props: {
  readonly notice: CheckedSave["notice"];
  /** Another draft or check is on the page, so the line says which save it means. */
  readonly earlier?: boolean;
  /** The original stands on the page and takes edits, so the change can be made again. */
  readonly editable?: boolean;
}) {
  const { notice } = props;
  if (isConflictNotice(notice) || isRefusedNotice(notice)) {
    return (
      <OctantAlert layout="row" tone={isRefusedNotice(notice) ? "danger" : "warning"}>
        {notice}
        {notice === conflictNotice && props.editable === true && props.earlier !== true ? (
          <span> This is the original as it is now. Make your change again here.</span>
        ) : null}
      </OctantAlert>
    );
  }
  return (
    <p className="oct-meta" role="status">
      {props.earlier !== true
        ? notice
        : notice === "Saved"
          ? "Earlier change saved."
          : "Earlier copy saved."}
    </p>
  );
}

/** Reload only the same selection. Never move a draft to another revision or anchor. */
export function CloudDocumentReader(props: ReaderProps) {
  const display = useFileDisplay();
  const {
    entry,
    documents: { client },
  } = props;
  const destinations = officeDestinations(props.documents);
  const [request, setRequest] = useState<ActiveRead | undefined>({ destinations });
  const [read, setRead] = useState<CloudDocumentOpenResult>();
  const [reads, setReads] = useState(0);
  const page = useRef<HTMLDivElement>(null);
  const scrolled = useRef(0);
  const [copyTarget, setCopyTarget] = useState<string>();
  const opaqueRef = entry.opaqueRef;
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const { anchor, draft } = request;
    void client
      .open(
        {
          opaqueRef,
          ...(anchor ? { anchor } : {}),
          ...(request.refusedCheck && !anchor && { checkCopyId: request.refusedCheck.operationId }),
        },
        signal,
      )
      .then((opened) => {
        if (signal.aborted) return;
        setReads((count) => count + 1);
        if (opened.outcome === "refused") return setRead(opened);
        const { content } = opened;
        const proposal = restoredDraft(opened, draft);
        if (
          (anchor && (!("anchor" in content) || content.anchor !== anchor)) ||
          (entry.kind === "message") !== (content.kind === "message") ||
          (entry.kind === "attachment" && content.kind !== "bytes") ||
          (proposal && (content.kind === "message" || !sameSelection(content, proposal.edit)))
        ) {
          setRead({ outcome: "refused" });
          return;
        }
        setRead(proposal ? { ...opened, draft: proposal } : opened);
      })
      .catch(() => {
        if (!signal.aborted) setRead({ outcome: "refused" });
      });
    return () => controller.abort();
  }, [client, entry.kind, opaqueRef, request]);

  // The page that opens a passage replaces the one it was pressed on, so it is
  // put back where that one stood.
  const picked = request?.picked === true;
  useLayoutEffect(() => {
    if (!picked || page.current === null) return;
    page.current.scrollTop = scrolled.current;
    page.current.querySelector(".cloud-text__editor")?.scrollIntoView?.({ block: "nearest" });
  }, [picked, reads]);

  function reload(next: ReadRequest) {
    setRead(undefined);
    setCopyTarget(undefined);
    setRequest({ ...next, destinations });
  }
  function pick(anchor: string) {
    setCopyTarget(undefined);
    scrolled.current = page.current?.scrollTop ?? 0;
    setRequest({ anchor, destinations, picked: true });
  }
  if (request && read?.outcome === "opened" && read.content.kind !== "message") {
    const check = unresolvedCheck(read, request);
    const destination = copyTarget ?? check?.destinationRef;
    // Only a locally submitted copy names its destination. A reopened byte
    // draft could depend on any Office grant present when the read began.
    // Retire the view without starting a provider read on a grant refresh.
    if (read.content.kind === "bytes") {
      const required = destination
        ? [destination]
        : pendingOperation(read) || check
          ? request.destinations
          : [];
      if (required.some((ref) => !destinations.includes(ref))) {
        setRequest(undefined);
        setRead({ outcome: "refused" });
        return null;
      }
    }
    return (
      <Selection
        key={reads}
        {...props}
        anchor={request.anchor}
        onPick={pick}
        page={page}
        opened={check ? { ...read, pendingOperationId: check.operationId } : read}
        content={read.content}
        checked={request.checked}
        copyTarget={destination}
        onCopyTarget={setCopyTarget}
        onReload={reload}
      />
    );
  }
  return (
    <CloudPane title={entry.title} onBack={props.onBack}>
      <p className="oct-meta">{props.detail()}</p>
      {request?.checked && <CheckedNotice notice={request.checked.notice} />}
      {!read ? (
        <OctantEmpty
          state="loading"
          title={entry.kind === "message" ? "Opening message" : "Opening document"}
        />
      ) : read.outcome === "refused" ? (
        entry.kind === "message" ? (
          <OctantAlert layout="row" tone="danger" onRetry={() => reload({ ...request })}>
            Couldn't open the message. You can still check for attachments.
          </OctantAlert>
        ) : (
          <OctantEmpty
            state="warning"
            title="Couldn't open this item"
            message="Check this account's access."
            action={{ label: "Try again", onClick: () => reload({ ...request }) }}
          />
        )
      ) : (
        read.content.kind === "message" && (
          <p className="whitespace-pre-wrap">{display.lines(read.content.text)}</p>
        )
      )}
      {entry.kind === "message" && <MailAttachments {...props} />}
    </CloudPane>
  );
}

function MailAttachments(props: ReaderProps) {
  const [show, setShow] = useState(false);
  return show ? (
    <CloudEntries
      client={props.documents.client}
      opaqueRef={props.entry.opaqueRef}
      query=""
      onChoose={props.onChoose}
      place="message"
    />
  ) : (
    <div>
      <OctantButton variant="secondary" onClick={() => setShow(true)}>
        Show attachments
      </OctantButton>
    </div>
  );
}

function Selection(
  props: ReaderProps & {
    readonly opened: Opened;
    readonly content: CloudDocumentEdit;
    readonly checked: CheckedSave | undefined;
    /** The passage the last request named: the one opened, or the one being opened. */
    readonly anchor: string | undefined;
    readonly page: RefObject<HTMLDivElement | null>;
    readonly onPick: (anchor: string) => void;
    readonly copyTarget: string | undefined;
    readonly onCopyTarget: (ref: string | undefined) => void;
    readonly onReload: (request: ReadRequest) => void;
  },
) {
  const { documents, root, entry, opened, content, copyTarget } = props;
  const display = useFileDisplay();
  const { client } = documents;
  const { opaqueRef } = entry;
  const [base, setBase] = useState({ content, revision: opened.revision });
  const [edit, setEdit] = useState(opened.draft?.edit ?? content);
  const [draft, setDraft] = useState<Draft | undefined>(opened.draft);
  const [success, setSuccess] = useState<Success>();
  const [checked, setChecked] = useState(props.checked);
  const [anchor, setAnchor] = useState(edit.kind === "bytes" ? "" : edit.anchor);
  const changedAnchor = edit.kind !== "bytes" && anchor !== edit.anchor;
  const [copy, setCopy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // The whole text is on the page: a passage is edited where it stands, and
  // nothing is being edited until one is pressed.
  const { passages } = opened;
  const [editing, setEditing] = useState(
    props.anchor !== undefined ||
      opened.draft !== undefined ||
      opened.pendingOperationId !== undefined ||
      props.checked !== undefined,
  );
  const opening =
    props.anchor !== undefined &&
    base.content.kind !== "bytes" &&
    props.anchor !== base.content.anchor
      ? props.anchor
      : undefined;
  const { busy, run } = useCloudWrite();
  const outcome = draft?.outcome;
  const conflict = outcome === "conflict";
  const compare = conflict && edit.kind !== "bytes";
  const sourceChanged = draft?.sourceChanged;
  const reviewFile = conflict && edit.kind === "bytes" && sourceChanged !== false;
  const pendingId =
    opened.pendingOperationId ?? (outcome === "unconfirmed" ? draft?.operationId : undefined);
  const pending = pendingId !== undefined;
  const checkingCopy =
    copyTarget !== undefined ||
    (draft?.operationId === pendingId && draft?.onCopyRefusal !== undefined);
  const matchingDraft = checked && draft && checked.operationId === draft.operationId;
  const describedByDraft =
    matchingDraft &&
    ((conflict && isConflictNotice(checked.notice)) ||
      (outcome === "refused" && isRefusedNotice(checked.notice)));
  const locked = busy || pending || copy;
  const dirty =
    edit.kind !== "bytes" && base.content.kind !== "bytes" && edit.text !== base.content.text;
  const writable =
    root.service === "files" &&
    root.access === "read-write" &&
    entry.kind === "document" &&
    edit.kind !== "bytes";
  const canSave = writable && opened.canSave && !conflict && outcome !== "copy-only";
  const destinations = copyDestinations(documents, opened.copyFormat, opened.copyDestinationRef);
  const canCopy = opened.canCopy && destinations.length > 0;
  const editable = writable && (canSave || canCopy);
  const change = useCallback((text: string) => {
    setSuccess(undefined);
    setChecked(undefined);
    setEdit((current) => (current.kind === "bytes" ? current : { ...current, text }));
  }, []);
  const isRange = edit.kind === "formula" && edit.anchor.includes(":");
  // A range is one table, read and edited in the same cells, or one text where
  // its cells are uncertain. Decided once for what was opened, so that a text
  // being corrected is never swapped for a table under the caret.
  const [asTable] = useState(
    () => edit.kind === "formula" && rangeCells(edit.anchor, edit.text) !== undefined,
  );
  const sheet = useSheetRangeEdit(
    asTable && edit.kind === "formula" && base.content.kind === "formula"
      ? {
          anchor: edit.anchor,
          text: edit.text,
          original: base.content.text,
          word: compare ? "Now" : "Was",
          held: display.enabled || !editable || locked || changedAnchor,
          onChange: change,
        }
      : undefined,
  );
  // Access that goes away under a person who is typing holds the table. It stays
  // the one that takes edits, or the open cell would close without being written.
  const [wasEditable, setWasEditable] = useState(editable);
  if (editable && !wasEditable) setWasEditable(true);
  // An account that can only read says so in the line over the page.
  const rangeNote =
    (writable && !editable ? "These cells can only be read here. " : "") +
    "Formats and formula results aren't shown.";
  const uncertainOriginal =
    isRange &&
    base.content.kind === "formula" &&
    rangeCells(base.content.anchor, base.content.text) === undefined;
  const unsaved =
    asTable && sheet.count !== undefined
      ? compare
        ? sheet.count === 1
          ? "1 cell differs from the current version"
          : `${sheet.count} cells differ from the current version`
        : sheet.count === 1
          ? "1 unsaved change"
          : `${sheet.count} unsaved changes`
      : "Unsaved changes";

  function finish(
    result: CloudDocumentResult,
    operationId: string,
    revision: string,
    isCopy?: boolean,
  ) {
    setCopy(false);
    if (result.outcome === "saved") {
      const created = result.opaqueRef !== opaqueRef;
      if (isCopy === undefined || created === isCopy) {
        if (created) {
          props.onCopyTarget(undefined);
          setSuccess("Copy saved");
          setDraft(undefined);
          setEdit(base.content);
        } else {
          setSuccess("Saved");
          setDraft(undefined);
          setBase({ content: edit, revision: result.revision });
        }
        return;
      }
    }
    const next: Draft = {
      operationId,
      edit,
      revision: isCopy && compare && draft ? draft.revision : revision,
      ...(isCopy
        ? { onCopyRefusal: compare ? "conflict" : canSave ? "refused" : "copy-only" }
        : {}),
      outcome: result.outcome === "saved" ? "unconfirmed" : result.outcome,
    };
    if (next.outcome === "refused" && isCopy) {
      props.onReload({
        draft: refusedCopy(next),
        checked: { operationId, notice: refusalNotice(edit.kind, true) },
        ...(edit.kind === "bytes" ? {} : { anchor: edit.anchor }),
      });
    } else if (next.outcome === "conflict" || next.outcome === "refused") {
      props.onReload({ draft: next, ...(edit.kind === "bytes" ? {} : { anchor: edit.anchor }) });
    } else setDraft(next);
  }
  function save(destination?: CloudDocumentDestination) {
    if (
      display.enabled ||
      pending ||
      busy ||
      changedAnchor ||
      reviewFile ||
      (destination ? !canCopy : !canSave || !dirty)
    )
      return;
    const operationId = globalThis.crypto.randomUUID();
    // Only the explicit comparison in the copy form can adopt the displayed revision.
    const revision = destination && compare ? base.revision : (draft?.revision ?? base.revision);
    const command = { operationId, opaqueRef, revision, edit };
    setSuccess(undefined);
    setChecked(undefined);
    props.onCopyTarget(destination?.destinationRef);
    void run(
      (signal) =>
        destination
          ? client.saveCopy({ ...command, ...destination }, signal)
          : client.save(command, signal),
      (result) => finish(result, operationId, revision, Boolean(destination)),
    );
  }

  const shown = passages?.map((passage) =>
    base.content.kind !== "bytes" && passage.anchor === base.content.anchor
      ? { ...passage, text: base.content.text }
      : passage,
  );
  const passage =
    edit.kind === "bytes"
      ? undefined
      : shown?.find((candidate) => candidate.anchor === edit.anchor);
  const copyForm =
    copy && opened.copyFormat ? (
      <CloudCopyForm
        available={destinations}
        format={opened.copyFormat}
        compare={compare}
        // How many cells of the copy get this version, whoever changed them.
        cells={asTable ? sheet.count : undefined}
        changed={dirty}
        busy={busy}
        onCancel={() => setCopy(false)}
        onCopy={save}
      />
    ) : null;
  const undo = sheet.changed && (
    <OctantButton
      disabled={!sheet.canUndo}
      focusableWhenDisabled
      onClick={sheet.undo}
      variant="ghost"
    >
      Undo
    </OctantButton>
  );
  const status = (
    <span className="oct-meta" role="status">
      {busy ? "Saving…" : (sheet.refusal ?? success ?? (dirty ? unsaved : ""))}
    </span>
  );
  // With the current version below, the actions are a table away from the cells
  // being changed. What a change came to, and Undo, stand right under them.
  const underTable = compare && asTable && !pending;
  const outcomeParts = (
    <>
      {checked && !describedByDraft && (
        <CheckedNotice
          earlier={draft !== undefined || pending}
          editable={editable}
          notice={checked.notice}
        />
      )}
      {pending ? (
        <>
          <OctantAlert layout="row" tone="warning">
            This save is unconfirmed. Check the result before trying again.
          </OctantAlert>
          <div>
            <OctantButton
              disabled={busy}
              onClick={() =>
                void run(
                  (signal) =>
                    client.reconcile(
                      { opaqueRef: copyTarget ?? opaqueRef, operationId: pendingId },
                      signal,
                    ),
                  (result) => {
                    if (result.outcome === "unconfirmed") return;
                    const verified =
                      result.outcome === "confirmed" || result.outcome === "write-refused";
                    if (
                      verified &&
                      (result.operation === "create" ||
                        (checkingCopy && result.operation !== "copy"))
                    )
                      return;
                    if (verified || opened.pendingOperationId || result.outcome === "refused") {
                      const proposal = draft?.operationId === pendingId ? draft : undefined;
                      // Native copies use the source grant. Only the host
                      // can restore bytes from an independent copy.
                      props.onReload({
                        ...checkedResult(result, opaqueRef, pendingId, edit.kind),
                        ...(edit.kind === "bytes" ? {} : { anchor: edit.anchor }),
                        ...(result.outcome === "refused"
                          ? {
                              refusedCheck: {
                                operationId: pendingId,
                                ...(copyTarget && { destinationRef: copyTarget }),
                              },
                              ...(proposal && edit.kind !== "bytes" && { draft: proposal }),
                            }
                          : {}),
                        // The words still at hand stand beside the current version.
                        ...(proposal &&
                        result.outcome === "conflict" &&
                        !checkingCopy &&
                        edit.kind !== "bytes"
                          ? { draft: { ...proposal, outcome: "conflict" as const } }
                          : {}),
                        ...(proposal && result.outcome === "write-refused"
                          ? {
                              draft:
                                result.operation === "copy"
                                  ? refusedCopy(proposal)
                                  : { ...proposal, outcome: "refused" },
                            }
                          : {}),
                      });
                      return;
                    }
                    finish(
                      result,
                      pendingId,
                      draft?.revision ?? base.revision,
                      checkingCopy ? true : undefined,
                    );
                  },
                )
              }
            >
              Check result
            </OctantButton>
          </div>
        </>
      ) : (
        <>
          {conflict && base.content.kind === "bytes" && (
            <>
              <OctantAlert layout="row" tone="warning">
                {sourceChanged === false
                  ? "No copy was created. Choose a different name or destination."
                  : sourceChanged
                    ? "The original changed. No copy was created."
                    : "No copy was created. Review the current version and choose a different name or destination."}
              </OctantAlert>
              {reviewFile && (
                <>
                  <h3 className="oct-meta">Current version</h3>
                  <FileBytes base64={base.content.base64} />
                  {canCopy && (
                    <div>
                      <OctantButton
                        variant="secondary"
                        disabled={display.enabled}
                        onClick={() => {
                          setEdit(base.content);
                          setDraft(undefined);
                          setChecked(undefined);
                        }}
                      >
                        Use current version
                      </OctantButton>
                    </div>
                  )}
                </>
              )}
            </>
          )}
          {compare && (
            <>
              <OctantAlert layout="row" tone="warning">
                The original changed. Your edits are still here.
              </OctantAlert>
              {base.content.kind !== "bytes" && (
                <div className={"grid min-w-0 " + (isRange ? "gap-3" : "gap-1")}>
                  {isRange ? (
                    <CloudSheetRange
                      anchor={base.content.anchor}
                      // Said once, over the first table on the page.
                      note={asTable ? undefined : rangeNote}
                      text={base.content.text}
                      title="Current version"
                    />
                  ) : (
                    <>
                      <h3 className="oct-meta">
                        {shown
                          ? "Current version"
                          : "Current version · " + display.text(base.content.anchor)}
                      </h3>
                      <p className="whitespace-pre-wrap">{display.lines(base.content.text)}</p>
                    </>
                  )}
                  <p className="oct-meta">
                    The selection may have moved. Compare it with your edit before copying.
                  </p>
                </div>
              )}
            </>
          )}
          {outcome === "refused" && (
            <OctantAlert layout="row" tone="danger">
              {edit.kind === "formula"
                ? `No copy was created. ${sheetLimits}`
                : "Couldn't save your changes. Check your access."}
            </OctantAlert>
          )}
          {copyForm ?? (
            <div className="flex flex-wrap items-center gap-2">
              {canSave && (
                <OctantButton disabled={display.enabled || !dirty || busy} onClick={() => save()}>
                  Save
                </OctantButton>
              )}
              {canCopy && !reviewFile && (
                <OctantButton
                  variant="secondary"
                  disabled={display.enabled || busy || changedAnchor}
                  onClick={() => setCopy(true)}
                >
                  Save a copy…
                </OctantButton>
              )}
              {!underTable && undo}
              {shown && edit.kind !== "bytes" && draft === undefined && (
                <OctantButton
                  disabled={busy}
                  onClick={() => {
                    setEdit(base.content);
                    setSuccess(undefined);
                    setChecked(undefined);
                    setEditing(false);
                  }}
                  variant="ghost"
                >
                  {dirty ? "Cancel" : "Done"}
                </OctantButton>
              )}
              {!underTable && status}
            </div>
          )}
        </>
      )}
    </>
  );

  return (
    <CloudPane
      title={entry.title}
      onBack={() => (dirty || pending ? setLeaving(true) : props.onBack())}
      busy={busy}
      page={props.page}
      actions={
        shown && !editing && canCopy && !copy && !pending ? (
          <OctantButton
            disabled={display.enabled || busy}
            onClick={() => setCopy(true)}
            variant="ghost"
          >
            Save a copy…
          </OctantButton>
        ) : null
      }
    >
      <p className="oct-meta">{props.detail(editable && !canSave && !conflict)}</p>
      {shown && (
        <p className="oct-meta">
          {edit.kind === "shape"
            ? "Slide layout, pictures and formatting aren't shown."
            : "Page layout, pictures and formatting aren't shown."}
        </p>
      )}
      {edit.kind === "bytes" ? (
        <>
          {reviewFile && <h3 className="oct-meta">Earlier version</h3>}
          <FileBytes base64={edit.base64} />
          {outcomeParts}
        </>
      ) : shown ? (
        <>
          {/* A copy can be made with no passage open, so its answer has to be
              said here: the editor that would say it is not on the page. */}
          {editing ? null : pending ? (
            outcomeParts
          ) : (
            <>
              {copyForm}
              {success && (
                <p className="oct-meta" role="status">
                  {success}
                </p>
              )}
            </>
          )}
          <CloudDocumentText
            editing={editing ? edit.anchor : undefined}
            onOpen={
              !editable || display.enabled || dirty || locked
                ? undefined
                : (picked) => {
                    if (base.content.kind !== "bytes" && picked === base.content.anchor)
                      setEditing(true);
                    else props.onPick(picked);
                  }
            }
            opening={opening}
            passages={shown}
          >
            <PassageEditor label={passage ? passageName(passage) : "Selected text"}>
              <SelectionField
                autoFocus
                edit={edit}
                label={passage ? passageName(passage) : "Selected text"}
                readOnly={display.enabled || !editable || locked || opening !== undefined}
                onChange={change}
              />
              {outcomeParts}
            </PassageEditor>
          </CloudDocumentText>
        </>
      ) : (
        <>
          <NativeSelection
            edit={edit}
            uncertain={isRange && !asTable && !(compare && uncertainOriginal)}
            table={
              asTable || (isRange && !editable && !dirty) ? (
                <>
                  <CloudSheetRange
                    anchor={edit.anchor}
                    editing={wasEditable || dirty ? sheet.editing : undefined}
                    note={rangeNote}
                    text={edit.text}
                    title={compare ? "Your version" : undefined}
                  />
                  {underTable && (
                    <div className="flex flex-wrap items-center gap-2">
                      {undo}
                      {status}
                    </div>
                  )}
                </>
              ) : null
            }
            anchor={anchor}
            onAnchorChange={setAnchor}
            locked={locked}
            editable={editable}
            dirty={dirty}
            onChange={change}
            onSelect={(anchor) => props.onReload({ anchor })}
          />
          {outcomeParts}
        </>
      )}
      <OctantDialogPresence>
        {leaving && (
          <OctantConfirmDialog
            title="Leave this document?"
            confirmLabel="Leave document"
            onCancel={() => setLeaving(false)}
            onConfirm={props.onBack}
          >
            {pending ? "This save is still unconfirmed." : "You have unsaved changes."}
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </CloudPane>
  );
}

// Keep navigation inside the focused preview, even when the browser is still
// scrolling in the opposite direction. Leave edits and selection to the browser.
function navigatePreview(event: KeyboardEvent<HTMLParagraphElement | HTMLTextAreaElement>) {
  if (event.key !== "Home" && event.key !== "End") return;
  if (event.shiftKey || event.altKey || event.metaKey) return;
  const preview = event.currentTarget;
  const start = event.key === "Home";
  if (preview instanceof HTMLTextAreaElement) {
    if (!preview.readOnly || !event.ctrlKey) return;
    const position = start ? 0 : preview.value.length;
    preview.setSelectionRange(position, position);
  } else if (event.ctrlKey) return;
  event.preventDefault();
  preview.scrollTop = start ? 0 : preview.scrollHeight - preview.clientHeight;
}

/** The editor in the text: it stands where its passage stood, and the page does not move. */
function PassageEditor(props: { readonly label: string; readonly children: ReactNode }) {
  const editor = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    // The passage's own line may be the last one in view, with its answers below it.
    editor.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <section aria-label={props.label} className="cloud-text__editor" ref={editor}>
      {props.children}
    </section>
  );
}

function SelectionField(props: {
  readonly edit: Native;
  readonly label: string;
  readonly hint?: string | undefined;
  readonly readOnly: boolean;
  readonly autoFocus?: boolean;
  readonly onChange: (text: string) => void;
}) {
  const { edit, hint } = props;
  const display = useFileDisplay();
  const id = useId();
  return (
    <OctantField>
      <OctantFieldLabel htmlFor={id + "-text"}>{props.label}</OctantFieldLabel>
      {hint && <OctantFieldDescription id={id + "-hint"}>{hint}</OctantFieldDescription>}
      <OctantTextarea
        id={id + "-text"}
        aria-describedby={hint ? id + "-hint" : undefined}
        autoFocus={props.autoFocus}
        className={
          edit.kind === "formula"
            ? "cloud-document-cells scroll-fade scroll-fade--inline"
            : "cloud-document-text"
        }
        ref={edit.kind === "formula" ? scrollFadeInlineRef : undefined}
        onKeyDown={edit.kind === "formula" ? undefined : navigatePreview}
        value={display.lines(edit.text)}
        // A row of cells is one line, its tabs on one set of stops; wrapped, a date broke in two.
        wrap={edit.kind === "formula" ? "off" : undefined}
        maxLength={65536}
        readOnly={props.readOnly}
        onChange={
          display.enabled ? undefined : (event) => props.onChange(event.currentTarget.value)
        }
      />
    </OctantField>
  );
}

function NativeSelection(props: {
  readonly edit: Native;
  /** A range as its table, read and edited in the same cells, in place of the field. */
  readonly table: ReactNode;
  /** A range edited as text, because its cells can't be told apart. */
  readonly uncertain: boolean;
  readonly anchor: string;
  readonly onAnchorChange: (anchor: string) => void;
  readonly dirty: boolean;
  readonly locked: boolean;
  readonly editable: boolean;
  readonly onChange: (text: string) => void;
  readonly onSelect: (anchor: string) => void;
}) {
  const { edit, anchor } = props;
  const display = useFileDisplay();
  const shownAnchor = display.text(edit.anchor);
  const label = { paragraph: "Paragraph", formula: "Formula", shape: "Shape" }[edit.kind];
  const hint = {
    paragraph: "Page layout and formatting aren't shown.",
    shape: "Slide layout and formatting aren't shown.",
    formula: edit.anchor.includes(":")
      ? "Separate cells with tabs and rows with line breaks."
      : undefined,
  }[edit.kind];
  const disabled = display.enabled || props.locked || props.dirty;
  const id = useId();
  const field = (
    <SelectionField
      edit={edit}
      hint={hint}
      label={
        label + " · " + shownAnchor + (props.editable && !display.enabled ? "" : " · Read only")
      }
      onChange={props.onChange}
      readOnly={display.enabled || !props.editable || props.locked || anchor !== edit.anchor}
    />
  );
  return (
    <>
      <form
        noValidate
        className="flex min-w-0 flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled && anchor.trim()) props.onSelect(anchor.trim());
        }}
      >
        <OctantField className="cloud-document-address min-w-0">
          <OctantFieldLabel htmlFor={id + "-anchor"}>{selectionLabels[edit.kind]}</OctantFieldLabel>
          <OctantInput
            id={id + "-anchor"}
            value={display.text(anchor)}
            autoComplete="off"
            maxLength={256}
            disabled={disabled}
            onChange={
              display.enabled
                ? undefined
                : (event) => props.onAnchorChange(event.currentTarget.value)
            }
          />
        </OctantField>
        <OctantButton type="submit" variant="secondary" disabled={disabled || !anchor.trim()}>
          Open selection
        </OctantButton>
      </form>
      {props.table ? (
        <div className="grid min-w-0 gap-3">{props.table}</div>
      ) : (
        <>
          {props.uncertain && <p className="oct-meta">{UNCERTAIN_RANGE}</p>}
          {field}
        </>
      )}
    </>
  );
}

/** Never interpret remote bytes as markup, evaluate formulas or create a download URL. */
function FileBytes({ base64 }: { readonly base64: string }) {
  const display = useFileDisplay();
  const size = (base64.length / 4) * 3 - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);
  let text: string | undefined;
  if (size <= 65536) {
    try {
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(
        Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
      );
      if (!decoded.includes("\0")) text = decoded;
    } catch {
      // Binary attachments need a structured preview from the host.
    }
  }
  return (
    <>
      <p className="oct-meta">
        Read only · {size.toLocaleString("en-US")} {size === 1 ? "byte" : "bytes"}
        {text !== undefined && " · Plain text"}
      </p>
      {text === undefined ? (
        <p>A preview isn't available for this file.</p>
      ) : (
        <p
          className="cloud-document-text document-text-well"
          role="region"
          aria-label="Plain text preview"
          tabIndex={0}
          onKeyDown={navigatePreview}
        >
          {display.lines(text)}
        </p>
      )}
    </>
  );
}
