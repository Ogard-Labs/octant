import type {
  CloudDocumentDestination,
  CloudDocumentEdit,
} from "@octant/contracts/cloud-documents";
import { useState } from "react";
import { MaskedIdentity } from "../privacy/MaskedIdentity";
import { useHideAccountIdentities } from "../privacy/hideAccountIdentities";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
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
function native(format: Format) {
  return format === "docs" || format === "sheets" || format === "slides";
}

function createDestinations(documents: CloudDocuments) {
  return documents.destinations.filter((location) => location.formats.some(native));
}

export function canCreateDocument(documents: CloudDocuments) {
  return Boolean(documents.client.create && createDestinations(documents).length);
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
  readonly name: string;
  readonly onNameChange: (value: string) => void;
  readonly busy: boolean;
}) {
  const hiding = useHideAccountIdentities();
  const current = props.available.find((item) => item.opaqueRef === props.selected);
  return (
    <>
      <OctantSelectField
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
      <OctantInput
        aria-label="Name"
        placeholder="Name"
        value={props.name}
        autoComplete="off"
        maxLength={255}
        disabled={props.busy}
        onChange={(event) => props.onNameChange(event.currentTarget.value)}
      />
    </>
  );
}

export function CloudCopyForm(props: {
  readonly available: ReadonlyArray<CloudDestination>;
  readonly format: Format;
  readonly compare: boolean;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onCopy: (destination: CloudDocumentDestination) => void;
}) {
  const [name, setName] = useState("");
  const [selected, setSelected] = useState("");
  const [compared, setCompared] = useState(false);
  const extension = native(props.format) ? "" : "." + props.format;
  const ready =
    (!props.compare || compared) &&
    name.trim() &&
    name.trim().toLowerCase().endsWith(extension) &&
    props.available.some((item) => item.opaqueRef === selected);
  return (
    <form
      noValidate
      aria-label="Save a copy"
      className="grid min-w-0 gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !props.busy)
          props.onCopy({ name: name.trim(), destinationRef: selected, format: props.format });
      }}
    >
      <p>Save a copy · {formats[props.format]}</p>
      {props.compare && (
        <label className="flex items-start gap-2">
          <OctantCheckbox
            checked={compared}
            disabled={props.busy}
            onChange={(event) => setCompared(event.currentTarget.checked)}
          />
          Apply my edit to this selection in a copy of the current version
        </label>
      )}
      <Destination
        available={props.available}
        selected={selected}
        onSelect={setSelected}
        name={name}
        onNameChange={setName}
        busy={props.busy}
      />
      {extension && <p className="oct-meta">Include {extension} in the file name.</p>}
      <div className="flex flex-wrap gap-2">
        <OctantButton type="submit" disabled={props.busy || !ready}>
          Create copy
        </OctantButton>
        <OctantButton
          type="button"
          variant="outline"
          disabled={props.busy}
          onClick={props.onCancel}
        >
          Cancel
        </OctantButton>
      </div>
    </form>
  );
}

export function CloudDocumentCreate({
  documents,
  onBack,
}: {
  readonly documents: CloudDocuments;
  readonly onBack: () => void;
}) {
  const { client } = documents;
  const [name, setName] = useState("");
  const [selected, setSelected] = useState("");
  const [format, setFormat] = useState<Format>();
  const [anchor, setAnchor] = useState("");
  const [text, setText] = useState("");
  const [operation, setOperation] = useState<string>();
  const [status, setStatus] = useState<"saved" | "failed">();
  const { run, busy } = useCloudWrite();
  const available = createDestinations(documents);
  const options =
    available.find((item) => item.opaqueRef === selected)?.formats.filter(native) ?? [];
  const kind = format === "docs" ? "paragraph" : format === "sheets" ? "formula" : "shape";
  const ready = Boolean(
    client.create &&
    name.trim() &&
    anchor.trim() &&
    format &&
    native(format) &&
    options.includes(format),
  );
  const locked = busy || Boolean(operation);
  function submit() {
    const create = client.create;
    if (!ready || !format || !create || busy) return;
    const operationId = operation ?? globalThis.crypto.randomUUID();
    const edit: CloudDocumentEdit = { kind, anchor: anchor.trim(), text };
    void run(
      (signal) =>
        operation
          ? client.reconcile({ opaqueRef: selected, operationId }, signal)
          : create(
              { operationId, destinationRef: selected, name: name.trim(), format, edit },
              signal,
            ),
      (result) => {
        if (operation && result.outcome === "refused") return;
        if (result.outcome === "confirmed" && result.operation !== "create") return;
        setOperation(result.outcome === "unconfirmed" ? operationId : undefined);
        setStatus(
          result.outcome === "saved" || result.outcome === "confirmed"
            ? "saved"
            : result.outcome === "unconfirmed"
              ? undefined
              : "failed",
        );
      },
    );
  }
  return (
    <CloudPane title="New document" onBack={onBack} busy={busy}>
      {status === "saved" ? (
        <p role="status">Document created</p>
      ) : (
        <>
          <Destination
            available={available}
            selected={selected}
            onSelect={(id) => {
              setSelected(id);
              setFormat(undefined);
              setAnchor("");
            }}
            name={name}
            onNameChange={setName}
            busy={locked}
          />
          <OctantSelectField
            aria-label="Format"
            value={format ?? ""}
            placeholder="Choose a format"
            disabled={locked || !options.length}
            options={options.map((id) => ({ id, label: formats[id] }))}
            onValueChange={(value) => {
              const next = options.find((id) => id === value);
              setFormat(next);
              setAnchor(
                next === "docs" ? "1" : next === "slides" ? "title" : next === "sheets" ? "A1" : "",
              );
            }}
          />
          <OctantInput
            aria-label="Selection"
            placeholder="Paragraph, cell or shape"
            maxLength={256}
            value={anchor}
            autoComplete="off"
            disabled={locked || format !== "sheets"}
            onChange={(event) => setAnchor(event.currentTarget.value)}
          />
          <OctantTextarea
            aria-label="Initial content"
            placeholder="Initial content"
            value={text}
            maxLength={65536}
            readOnly={locked}
            onChange={(event) => setText(event.currentTarget.value)}
          />
          <div>
            <OctantButton disabled={!ready || busy} onClick={submit}>
              {operation ? "Check result" : "Create document"}
            </OctantButton>
          </div>
          {operation && (
            <OctantAlert layout="row" tone="warning">
              Creation is unconfirmed. Check the result before trying again.
            </OctantAlert>
          )}
          {status === "failed" && (
            <OctantAlert layout="row" tone="warning">
              The document couldn’t be created. Check the name and destination.
            </OctantAlert>
          )}
        </>
      )}
    </CloudPane>
  );
}
