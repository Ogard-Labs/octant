import type {
  CloudDocumentDestination,
  CloudDocumentEdit,
} from "@octant/contracts/cloud-documents";
import { useId, useState, type ReactNode } from "react";
import { MaskedIdentity } from "../privacy/MaskedIdentity";
import { useHideAccountIdentities } from "../privacy/hideAccountIdentities";
import { useFileDisplay } from "../privacy/displayMask";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialogFooter } from "../ui/base/OctantDialogParts";
import { OctantField, OctantFieldDescription, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { CloudPane } from "./CloudPane";
import type { CloudDocuments, CloudDestination } from "./cloudDocuments";
import { useCloudWrite } from "./useCloudWrite";

type Format = CloudDocumentDestination["format"];
const formats = {
  docs: "Google Docs",
  sheets: "Google Sheets",
  slides: "Google Slides",
  docx: "Word (.docx)",
  xlsx: "Excel (.xlsx)",
  pptx: "PowerPoint (.pptx)",
};
/** What a selection is called in the document it belongs to. */
export const selectionLabels = {
  paragraph: "Paragraph number",
  formula: "Cell or range",
  shape: "Shape ID",
};
function native(format: Format) {
  return format === "docs" || format === "sheets" || format === "slides";
}

interface Creation {
  readonly opaqueRef: string;
  readonly operationId: string;
  readonly pending: boolean;
  readonly observed: string | undefined;
}

/** The host may have confirmed a creation before its reply was lost. Keep
 * the operation ID across Back, without retaining a name or document body. */
export function useCloudCreations(documents: CloudDocuments) {
  const [local, setLocal] = useState<ReadonlyArray<Creation>>([]);
  const available = documents.client.create
    ? documents.destinations.filter((location) => location.formats.some(native))
    : [];
  const live = local.filter(({ opaqueRef }) =>
    available.some((item) => item.opaqueRef === opaqueRef),
  );
  if (live.length !== local.length) setLocal(live);
  function pending(location: CloudDestination) {
    const receipt = live.find(({ opaqueRef }) => opaqueRef === location.opaqueRef);
    if (receipt?.pending) {
      // A refreshed journal can supersede a request that never reached the host.
      return location.pendingCreationId && location.pendingCreationId !== receipt.observed
        ? location.pendingCreationId
        : receipt.operationId;
    }
    // A successful check may precede the next refresh of the host's roots.
    return receipt?.operationId === location.pendingCreationId
      ? undefined
      : location.pendingCreationId;
  }
  function record(next: Creation) {
    setLocal((previous) => [...previous.filter((item) => item.opaqueRef !== next.opaqueRef), next]);
  }
  return { available, pending, record };
}

export function copyDestinations(
  documents: CloudDocuments,
  format: Format | undefined,
  copyDestinationRef: string | undefined,
) {
  return documents.destinations.filter(
    (location) =>
      format !== undefined &&
      location.formats.includes(format) &&
      (copyDestinationRef === undefined || location.opaqueRef === copyDestinationRef),
  );
}

function Destination(props: {
  readonly available: ReadonlyArray<CloudDestination>;
  readonly selected: string;
  readonly onSelect: (value: string) => void;
  readonly name: string | undefined;
  readonly nameHint?: ReactNode;
  readonly nameDisabled?: boolean;
  readonly onNameChange: (value: string) => void;
  readonly busy: boolean;
}) {
  const hiding = useHideAccountIdentities();
  const id = useId();
  const current = props.available.find((item) => item.opaqueRef === props.selected);
  return (
    <>
      <OctantField>
        <OctantFieldLabel htmlFor={id + "-destination"}>Destination</OctantFieldLabel>
        <OctantSelectField
          id={id + "-destination"}
          aria-label="Destination"
          placeholder="Choose a destination"
          value={props.selected}
          options={props.available.map((item, index) => ({
            id: item.opaqueRef,
            label: item.label + " · " + (hiding ? "Account " + (index + 1) : item.account),
          }))}
          disabled={props.busy}
          onValueChange={props.onSelect}
        />
        {hiding && current && (
          <span className="oct-meta">
            Account · <MaskedIdentity kind="account" value={current.account} />
          </span>
        )}
      </OctantField>
      {props.name !== undefined && (
        <OctantField>
          <OctantFieldLabel htmlFor={id + "-name"}>Name</OctantFieldLabel>
          <OctantInput
            id={id + "-name"}
            value={props.name}
            autoComplete="off"
            maxLength={255}
            disabled={props.busy || props.nameDisabled}
            onChange={(event) => props.onNameChange(event.currentTarget.value)}
          />
          {props.nameHint}
        </OctantField>
      )}
    </>
  );
}

export function CloudCopyForm(props: {
  readonly available: ReadonlyArray<CloudDestination>;
  readonly format: Format;
  readonly compare: boolean;
  /** For a range shown as a table: how many of its cells differ from the current version. */
  readonly cells: number | undefined;
  /** The copy takes a change with it, and not only what was opened. */
  readonly changed: boolean;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onCopy: (destination: CloudDocumentDestination) => void;
}) {
  const [name, setName] = useState("");
  const [selected, setSelected] = useState("");
  const [compared, setCompared] = useState(false);
  const reasonId = useId();
  // Leave the form mounted so the original name and destination survive masking.
  if (useFileDisplay().enabled) return <p role="status">Copy form hidden.</p>;
  const extension = native(props.format) ? "" : "." + props.format;
  // The first thing the form still waits for, in the order of its fields.
  const reason =
    props.compare && !compared
      ? props.cells
        ? "Confirm that the copy gets your version."
        : "Confirm where your edit goes."
      : !props.available.some((item) => item.opaqueRef === selected)
        ? "Choose a destination."
        : !name.trim()
          ? "Enter a name."
          : !name.trim().toLowerCase().endsWith(extension)
            ? "End the name with " + extension + "."
            : undefined;
  return (
    <form
      noValidate
      aria-label="Save a copy"
      className="grid min-w-0 gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (reason === undefined && !props.busy)
          props.onCopy({ name: name.trim(), destinationRef: selected, format: props.format });
      }}
    >
      <h3 className="oct-meta">Save a copy · {formats[props.format]}</h3>
      {/* The host takes only a plain number as one, such as 1200 or -12.5. */}
      {props.format === "sheets" && props.changed && (
        <p className="oct-meta">
          In changed cells, dates, percentages and amounts such as 12.50 or 1,200 are saved as text.
        </p>
      )}
      {props.compare && (
        <label className="flex items-baseline gap-2">
          <OctantCheckbox
            checked={compared}
            disabled={props.busy}
            onChange={(event) => setCompared(event.currentTarget.checked)}
          />
          {!props.cells
            ? "Apply my edit to this selection in a copy of the current version"
            : props.cells === 1
              ? "Use my version of the marked cell in the copy, even if someone else changed that cell"
              : `Use my version of the ${props.cells} marked cells in the copy, even where someone else changed them`}
        </label>
      )}
      <Destination
        available={props.available}
        selected={selected}
        onSelect={setSelected}
        name={name}
        nameHint={
          extension && (
            <OctantFieldDescription>Include {extension} in the file name.</OctantFieldDescription>
          )
        }
        onNameChange={setName}
        busy={props.busy}
      />
      <OctantDialogFooter {...(props.busy ? {} : { reason, reasonId })}>
        <OctantButton
          type="button"
          variant="secondary"
          disabled={props.busy}
          onClick={props.onCancel}
        >
          Cancel
        </OctantButton>
        <OctantButton
          type="submit"
          {...(reason === undefined ? {} : { "aria-describedby": reasonId })}
          disabled={props.busy || reason !== undefined}
        >
          Create copy
        </OctantButton>
      </OctantDialogFooter>
    </form>
  );
}

interface CreationDraft {
  readonly opaqueRef: string;
  readonly name: string;
  readonly format: Format | undefined;
  readonly anchor: string;
  readonly text: string;
}

export function CloudDocumentCreate({
  documents,
  creations,
  onBack,
}: {
  readonly documents: CloudDocuments;
  readonly creations: ReturnType<typeof useCloudCreations>;
  readonly onBack: () => void;
}) {
  const { available, pending } = creations;
  const [selected, setSelected] = useState(() => {
    const only = available.length === 1 ? available[0] : undefined;
    return only && pending(only) ? only.opaqueRef : "";
  });
  const location = available.find((item) => item.opaqueRef === selected);
  if (selected && !location) setSelected("");
  // Unsubmitted text belongs to this form and this destination only.
  const [drafts, setDrafts] = useState<ReadonlyArray<CreationDraft>>([]);
  const live = drafts.filter(({ opaqueRef }) =>
    available.some((item) => item.opaqueRef === opaqueRef),
  );
  if (live.length !== drafts.length) setDrafts(live);
  return (
    <CreateForm
      key={location?.opaqueRef ?? ""}
      documents={documents}
      creations={creations}
      location={location}
      draft={live.find((draft) => draft.opaqueRef === selected)}
      onChange={(draft) => {
        setDrafts((previous) => {
          const others = previous.filter((item) => item.opaqueRef !== selected);
          return draft ? [...others, draft] : others;
        });
      }}
      onSelect={setSelected}
      onBack={onBack}
    />
  );
}

function CreateForm({
  documents,
  creations,
  location,
  draft,
  onChange,
  onSelect,
  onBack,
}: {
  readonly documents: CloudDocuments;
  readonly creations: ReturnType<typeof useCloudCreations>;
  readonly location: CloudDestination | undefined;
  readonly draft: CreationDraft | undefined;
  readonly onChange: (draft: CreationDraft | undefined) => void;
  readonly onSelect: (opaqueRef: string) => void;
  readonly onBack: () => void;
}) {
  const { client } = documents;
  const [status, setStatus] = useState<"saved" | "failed">();
  const { run, busy } = useCloudWrite();
  const selected = location?.opaqueRef ?? "";
  const { name = "", format, anchor = "", text = "" } = draft ?? {};
  function update(changes: Partial<CreationDraft>) {
    onChange({ opaqueRef: selected, name, format, anchor, text, ...changes });
  }
  const operation = location && creations.pending(location);
  const options = location?.formats.filter(native) ?? [];
  const kind = format === "docs" ? "paragraph" : format === "sheets" ? "formula" : "shape";
  const ready = Boolean(
    client.create &&
    name.trim() &&
    anchor.trim() &&
    format &&
    native(format) &&
    options.includes(format),
  );
  const id = useId();
  // The first thing the form still waits for, in the order of its fields.
  const reason =
    busy || operation || ready
      ? undefined
      : !location
        ? "Choose a destination."
        : !name.trim()
          ? "Enter a name."
          : !format
            ? "Choose a format."
            : "Enter a cell or range.";
  function submit() {
    const create = client.create;
    if (busy || !location || !create) return;
    const operationId = operation ?? globalThis.crypto.randomUUID();
    const edit: CloudDocumentEdit = { kind, anchor: anchor.trim(), text };
    const send = operation
      ? (signal: AbortSignal) => client.reconcile({ opaqueRef: selected, operationId }, signal)
      : ready && format
        ? (signal: AbortSignal) =>
            create(
              { operationId, destinationRef: selected, name: name.trim(), format, edit },
              signal,
            )
        : undefined;
    if (!send) return;
    void run(send, (result) => {
      if (operation && result.outcome === "refused") return;
      if (
        (result.outcome === "confirmed" || result.outcome === "write-refused") &&
        result.operation !== "create"
      )
        return;
      if (!operation && (result.outcome === "saved" || result.outcome === "unconfirmed"))
        onChange(undefined);
      creations.record({
        opaqueRef: selected,
        operationId,
        pending: result.outcome === "unconfirmed",
        observed: location.pendingCreationId,
      });
      setStatus(
        result.outcome === "saved" || result.outcome === "confirmed"
          ? "saved"
          : result.outcome === "unconfirmed"
            ? undefined
            : "failed",
      );
    });
  }
  if (useFileDisplay().enabled) {
    return (
      <CloudPane title="New document" onBack={onBack} busy={busy}>
        <p role="status">Document form hidden.</p>
      </CloudPane>
    );
  }
  return (
    <CloudPane title="New document" onBack={onBack} busy={busy}>
      {status === "saved" && <p role="status">Document created</p>}
      {(status !== "saved" || draft) && (
        <>
          <Destination
            available={creations.available}
            selected={selected}
            onSelect={onSelect}
            name={operation ? undefined : name}
            nameDisabled={!location}
            onNameChange={(name) => update({ name })}
            busy={busy}
          />
          {!operation && (
            <>
              <OctantField>
                <OctantFieldLabel htmlFor={id + "-format"}>Format</OctantFieldLabel>
                <OctantSelectField
                  id={id + "-format"}
                  aria-label="Format"
                  value={format ?? ""}
                  placeholder="Choose a format"
                  disabled={busy || !options.length}
                  options={options.map((id) => ({ id, label: formats[id] }))}
                  onValueChange={(value) => {
                    const next = options.find((id) => id === value);
                    update({
                      format: next,
                      anchor:
                        next === "docs"
                          ? "1"
                          : next === "slides"
                            ? "title"
                            : next === "sheets"
                              ? "A1"
                              : "",
                    });
                  }}
                />
              </OctantField>
              {/* Only a sheet has a choice of place: a document starts at its top. */}
              {format === "sheets" && (
                <OctantField>
                  <OctantFieldLabel htmlFor={id + "-anchor"}>
                    {selectionLabels.formula}
                  </OctantFieldLabel>
                  <OctantInput
                    id={id + "-anchor"}
                    maxLength={256}
                    value={anchor}
                    autoComplete="off"
                    disabled={busy}
                    onChange={(event) => update({ anchor: event.currentTarget.value })}
                  />
                </OctantField>
              )}
              <OctantField>
                <OctantFieldLabel htmlFor={id + "-text"}>Initial content</OctantFieldLabel>
                <OctantTextarea
                  id={id + "-text"}
                  value={text}
                  maxLength={65536}
                  disabled={busy || !location}
                  onChange={(event) => update({ text: event.currentTarget.value })}
                />
              </OctantField>
            </>
          )}
          {operation && (
            <OctantAlert layout="row" tone="warning">
              Creation is unconfirmed. Check the result before trying again.
            </OctantAlert>
          )}
          {status === "failed" && (
            <OctantAlert layout="row" tone="danger">
              Couldn't create the document. Check the name and destination.
            </OctantAlert>
          )}
          <OctantDialogFooter reason={reason} reasonId={id + "-reason"}>
            <OctantButton
              {...(reason === undefined ? {} : { "aria-describedby": id + "-reason" })}
              disabled={(!operation && !ready) || busy}
              onClick={submit}
            >
              {operation ? "Check result" : "Create document"}
            </OctantButton>
          </OctantDialogFooter>
        </>
      )}
    </CloudPane>
  );
}
