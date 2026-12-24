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
  readonly nameDisabled?: boolean;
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
      {props.name !== undefined && (
        <OctantInput
          aria-label="Name"
          placeholder="Name"
          value={props.name}
          autoComplete="off"
          maxLength={255}
          disabled={props.busy || props.nameDisabled}
          onChange={(event) => props.onNameChange(event.currentTarget.value)}
        />
      )}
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
              <OctantSelectField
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
              <OctantInput
                aria-label="Selection"
                placeholder="Paragraph, cell or shape"
                maxLength={256}
                value={anchor}
                autoComplete="off"
                disabled={busy || format !== "sheets"}
                onChange={(event) => update({ anchor: event.currentTarget.value })}
              />
              <OctantTextarea
                aria-label="Initial content"
                placeholder="Initial content"
                value={text}
                maxLength={65536}
                disabled={busy || !location}
                onChange={(event) => update({ text: event.currentTarget.value })}
              />
            </>
          )}
          <div>
            <OctantButton disabled={(!operation && !ready) || busy} onClick={submit}>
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
