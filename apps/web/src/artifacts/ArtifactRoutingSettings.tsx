import "../storage/storage.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createArtifactRoutingClient } from "@octant/client-runtime/artifact-mirror-client";
import { ArtifactKind } from "@octant/contracts/artifact-library";
import {
  ArtifactOutputFormat,
  type ArtifactRoute,
  type ArtifactRoutingCommand,
  type ArtifactRoutingView,
  type ArtifactTarget,
  type ArtifactDestination,
} from "@octant/contracts/artifact-rules";
import {
  ARTIFACT_TYPE_FOLDERS,
  artifactRouteKey,
  matchArtifactRoute,
} from "@octant/domain/artifact-route-policy";
import { absoluteTimeFormatter } from "../lib/relativeTime";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantInput } from "../ui/base/OctantInput";
import { StorageDialog } from "../storage/StorageDialog";
import { MaskedIdentity } from "../privacy/MaskedIdentity";
import { useHideAccountIdentities } from "../privacy/hideAccountIdentities";

const grouped = "octant/artifacts/{type}";
const cadence = { manual: "Manual", versioned: "Versioned copies", latest: "Keep latest" };
const statusText = {
  "saved-local": "Saved locally",
  "saved-online": "Saved to provider",
  conflict: "Conflict. Check the current file before choosing a new destination.",
  unavailable: "Destination unavailable. Check the folder or account.",
  unconfirmed: "Unconfirmed. Check the destination before saving elsewhere.",
  unsupported: "Choose a different format or a local folder for large files.",
  paused: "Paused. Review the folder and who has access.",
};

function defaultTarget(destination: ArtifactDestination): ArtifactTarget {
  return {
    id: destination.id,
    generation: destination.generation,
    layout: destination.online ? "" : grouped,
    format: "auto",
    cadence: "versioned",
  };
}
function scope(rule: ArtifactRoute, view: ArtifactRoutingView) {
  const project = view.projects.find((p) => p.id === rule.projectId);
  const artifact = view.artifacts.find((a) => a.id === rule.artifactId);
  return rule.artifactId
    ? (artifact?.name ?? "Unavailable artifact")
    : [
        rule.projectId ? (project?.name ?? "Unavailable Project") : "All Projects",
        rule.kind ? ARTIFACT_TYPE_FOLDERS[rule.kind] : "all types",
        ...(rule.includeUnfiled ? ["including unfiled"] : []),
      ].join(" · ");
}

export function ArtifactRoutingSettings(props: {
  readonly serverUrl: string;
  readonly windowCapability: string;
  readonly client?: ReturnType<typeof createArtifactRoutingClient>;
}) {
  const { serverUrl, windowCapability } = props;
  const timestampFormat = useTimestampFormat();
  const client = useMemo(
    () =>
      props.client ??
      createArtifactRoutingClient({
        baseUrl: serverUrl,
        windowCapability,
        fetch: globalThis.fetch,
      }),
    [serverUrl, windowCapability, props.client],
  );
  const [view, setView] = useState<ArtifactRoutingView>();
  const [draft, setDraft] = useState<ArtifactRoute>();
  const [editing, setEditing] = useState(false);
  const [manual, setManual] = useState(false);
  const [remove, setRemove] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const masked = useHideAccountIdentities();
  const run = useCallback(
    async (command?: ArtifactRoutingCommand, signal?: AbortSignal, manualSave = false) => {
      setBusy(true);
      setMessage(undefined);
      try {
        const answer = await client(command, signal);
        if (signal?.aborted) return;
        setView(answer);
        if (
          command?.kind === "confirm" ||
          command?.kind === "pause" ||
          command?.kind === "remove"
        ) {
          setDraft(undefined);
          setEditing(false);
          setManual(false);
          setRemove(undefined);
          if (command.kind === "confirm")
            setMessage(
              manualSave
                ? "See Recent saves for each destination’s result."
                : "Destination rule saved.",
            );
        }
      } catch (error) {
        if (!signal?.aborted) {
          if (command?.kind === "review-file") setManual(false);
          setMessage(error instanceof Error ? error.message : "Storage rules are unavailable.");
        }
      } finally {
        if (!signal?.aborted) setBusy(false);
      }
    },
    [client],
  );
  useEffect(() => {
    const stop = new AbortController();
    void run(undefined, stop.signal);
    return () => stop.abort();
  }, [run]);
  if (!view)
    return (
      <div className="storage-actions" role="status">
        {message ?? "Reading artifact destinations…"}
        {message ? (
          <OctantButton type="button" variant="secondary" onClick={() => void run()}>
            Try again
          </OctantButton>
        ) : null}
      </div>
    );

  const review = view.review;
  const close = () => {
    if (busy) return;
    setView({ ...view, review: undefined });
    setRemove(undefined);
    setEditing(false);
    setManual(false);
    setDraft(undefined);
    setMessage(undefined);
  };
  const destination = (id: string) =>
    view.destinations.find((d) => d.id === id)?.name ?? "Disconnected";
  const edit = (rule: ArtifactRoute) => {
    setMessage(undefined);
    setDraft(rule);
  };
  return (
    <section className="storage-stack" aria-label="Artifact destinations">
      <div className="storage-row">
        <div>
          <strong>Artifact destinations</strong>
          <p className="oct-row-detail">
            Save future versions to chosen folders. A rule for one artifact takes priority, then
            Project and type, Project, type and finally all Projects.
          </p>
        </div>
        <div className="storage-actions">
          <OctantButton
            variant="secondary"
            size="sm"
            type="button"
            disabled={busy}
            onClick={() => void run()}
          >
            Refresh
          </OctantButton>
          <OctantButton
            size="sm"
            type="button"
            disabled={busy || !view.destinations.length}
            onClick={() =>
              edit({
                enabled: false,
                includeUnfiled: false,
                keepMirror: true,
                targets: view.destinations[0] ? [defaultTarget(view.destinations[0])] : [],
              })
            }
          >
            Add rule
          </OctantButton>
        </div>
      </div>
      {!view.destinations.length ? (
        <p className="oct-row-detail">
          Choose a writable folder or connect storage above, then refresh destinations.
        </p>
      ) : null}
      {view.rules.map((rule, index) => {
        const manualFiles = rule.enabled
          ? view.artifacts.filter((a) => a.unsaved && matchArtifactRoute(view.rules, a) === rule)
          : [];
        return (
          <div className="storage-row" key={artifactRouteKey(rule)}>
            <div>
              <strong>{scope(rule, view)}</strong>
              <p className="oct-row-detail">
                {rule.enabled
                  ? rule.targets.map((t) => (
                      <span key={t.id}>
                        <MaskedIdentity kind="account" value={destination(t.id)} /> ·{" "}
                        {cadence[t.cadence]} · {t.format.toUpperCase()}{" "}
                      </span>
                    ))
                  : "Off"}
              </p>
            </div>
            <div className="storage-actions">
              {manualFiles.length ? (
                <OctantSelectField
                  aria-label="Save a current version"
                  value=""
                  options={[
                    { id: "", label: "Save a current version…" },
                    ...manualFiles.map((a) => ({ id: a.id, label: a.name })),
                  ]}
                  disabled={busy}
                  onValueChange={(artifactId) => {
                    if (artifactId) {
                      setManual(true);
                      void run({ kind: "review-file", version: view.version, index, artifactId });
                    }
                  }}
                />
              ) : null}
              <OctantButton
                size="sm"
                variant="secondary"
                type="button"
                disabled={busy}
                onClick={() => {
                  setEditing(true);
                  edit(rule);
                }}
              >
                Edit
              </OctantButton>
              {rule.enabled ? (
                <OctantButton
                  size="sm"
                  variant="secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => void run({ kind: "pause", version: view.version, index })}
                >
                  Pause
                </OctantButton>
              ) : (
                <OctantButton
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setRemove(index)}
                >
                  Remove
                </OctantButton>
              )}
            </div>
          </div>
        );
      })}
      {remove !== undefined ? (
        <StorageDialog
          title="Remove rule?"
          message={message}
          busy={busy}
          onClose={close}
          actions={
            <OctantButton
              type="button"
              disabled={busy}
              onClick={() => void run({ kind: "remove", version: view.version, index: remove })}
            >
              Remove rule
            </OctantButton>
          }
        >
          <p>
            A less specific rule may start saving future versions of these artifacts. Existing files
            stay in place.
          </p>
        </StorageDialog>
      ) : null}
      {view.receipts.length ? (
        <details>
          <summary>Recent saves</summary>
          {view.receipts.map((r) => (
            <p key={r.id}>
              {view.artifacts.find((a) => a.id === r.source)?.name ?? "Artifact"} · v{r.sequence} ·{" "}
              <MaskedIdentity kind="account" value={destination(r.destination)} /> ·{" "}
              {statusText[r.status]} · {absoluteTimeFormatter.format(r.at, timestampFormat)}
            </p>
          ))}
        </details>
      ) : null}
      {!draft && !review ? <div role="status">{message}</div> : null}
      {review ? (
        <StorageDialog
          title={manual ? "Review file save" : "Review destination rule"}
          onClose={close}
          busy={busy}
          message={message}
          actions={
            <OctantButton
              type="button"
              disabled={busy}
              onClick={() =>
                void run(
                  { kind: "confirm", version: view.version, id: review.id },
                  undefined,
                  manual,
                )
              }
            >
              {manual ? "Save this version" : "Save rule"}
            </OctantButton>
          }
        >
          {draft ? (
            <strong>
              {scope(draft, view)} · {draft.enabled ? "On" : "Off"}
            </strong>
          ) : null}
          {draft &&
          view.rules.some((rule) => artifactRouteKey(rule) === artifactRouteKey(draft)) ? (
            <p>This will replace the rule for this selection.</p>
          ) : null}
          {review.paths.length ? <strong>{manual ? "Save to" : "Example files"}</strong> : null}
          {review.paths.map((path, i) => (
            <div key={path}>
              <MaskedIdentity kind="account" value={path} />
              {draft?.targets[i] ? <p>{cadence[draft.targets[i].cadence]}</p> : null}
            </div>
          ))}
          {review.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
          {draft ? (
            <OctantButton
              variant="secondary"
              type="button"
              disabled={busy}
              onClick={() => setView({ ...view, review: undefined })}
            >
              Back to settings
            </OctantButton>
          ) : null}
        </StorageDialog>
      ) : draft ? (
        <StorageDialog
          title="Artifact destination rule"
          onClose={close}
          busy={busy}
          message={message}
          actions={
            <OctantButton
              type="button"
              disabled={busy}
              onClick={() => void run({ kind: "review", version: view.version, rule: draft })}
            >
              Review rule
            </OctantButton>
          }
        >
          <RuleEditor
            rule={draft}
            onChange={edit}
            view={view}
            masked={masked}
            busy={busy}
            fixedScope={editing}
          />
        </StorageDialog>
      ) : null}
    </section>
  );
}

function RuleEditor({
  view,
  rule,
  onChange,
  masked,
  busy,
  fixedScope,
}: {
  readonly view: ArtifactRoutingView;
  readonly rule: ArtifactRoute;
  readonly onChange: (rule: ArtifactRoute) => void;
  readonly masked: boolean;
  readonly busy: boolean;
  readonly fixedScope: boolean;
}) {
  const unused = view.destinations.find((d) => !rule.targets.some((t) => t.id === d.id));
  const update = (index: number, target: ArtifactTarget) =>
    onChange({ ...rule, targets: rule.targets.map((t, i) => (i === index ? target : t)) });
  return (
    <>
      <label>
        <OctantCheckbox
          checked={rule.enabled}
          disabled={busy}
          onChange={(e) => onChange({ ...rule, enabled: e.target.checked })}
        />
        Enable saves for this selection
      </label>
      <OctantSelectField
        aria-label="Artifact"
        disabled={busy || fixedScope}
        value={rule.artifactId ?? ""}
        options={[
          { id: "", label: "By Project and type" },
          ...view.artifacts.map((a) => ({ id: a.id, label: a.name })),
        ]}
        onValueChange={(artifactId) =>
          onChange({
            ...rule,
            artifactId: artifactId || undefined,
            kind: undefined,
            projectId: undefined,
          })
        }
      />
      {!rule.artifactId ? (
        <>
          <OctantSelectField
            aria-label="Project"
            disabled={busy || fixedScope}
            value={rule.projectId ?? ""}
            options={[
              { id: "", label: "All Projects" },
              ...view.projects.map((p) => ({ id: p.id, label: p.name })),
            ]}
            onValueChange={(projectId) =>
              onChange({ ...rule, projectId: projectId || undefined, includeUnfiled: false })
            }
          />
          <OctantSelectField
            aria-label="Artifact type"
            disabled={busy || fixedScope}
            value={rule.kind ?? ""}
            options={[
              { id: "", label: "All artifact types" },
              ...ArtifactKind.literals.map((id) => ({ id, label: ARTIFACT_TYPE_FOLDERS[id] })),
            ]}
            onValueChange={(value) =>
              onChange({ ...rule, kind: ArtifactKind.literals.find((id) => id === value) })
            }
          />
        </>
      ) : null}
      {!rule.projectId ? (
        <label>
          <OctantCheckbox
            disabled={busy}
            checked={rule.includeUnfiled}
            onChange={(e) => onChange({ ...rule, includeUnfiled: e.target.checked })}
          />
          Include threads without a Project
        </label>
      ) : null}
      {rule.enabled ? (
        <>
          {rule.targets.map((target, index) => {
            const dest = view.destinations.find((d) => d.id === target.id);
            return (
              <div key={target.id} className="storage-stack">
                <strong>{index === 0 ? "Primary destination" : "Extra copy"}</strong>
                <OctantSelectField
                  aria-label={"Destination " + String(index + 1)}
                  value={target.id}
                  disabled={busy}
                  options={view.destinations.map((d, i) => ({
                    id: d.id,
                    label: masked ? "Destination " + String(i + 1) : d.name,
                    disabled: d.id !== target.id && rule.targets.some((t) => t.id === d.id),
                  }))}
                  onValueChange={(value) => {
                    const next = view.destinations.find((d) => d.id === value);
                    if (next) update(index, defaultTarget(next));
                  }}
                />
                {masked && dest ? <MaskedIdentity kind="account" value={dest.name} /> : null}
                {!dest ? <span>Select a connected destination.</span> : null}
                {!dest?.online ? (
                  <>
                    <div className="storage-actions">
                      <OctantButton
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => update(index, { ...target, layout: grouped })}
                      >
                        Group by type
                      </OctantButton>
                      <OctantButton
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => update(index, { ...target, layout: "" })}
                      >
                        Flat folder
                      </OctantButton>
                    </div>
                    <label>
                      Subfolders
                      <OctantInput
                        disabled={busy}
                        placeholder="Flat folder"
                        value={target.layout}
                        onChange={(e) => update(index, { ...target, layout: e.target.value })}
                      />
                    </label>
                    <p className="oct-row-detail">
                      Use {"{type}"}, {"{project}"} and {"{date}"} in any order. Threads without a
                      Project use “unfiled”.
                    </p>
                  </>
                ) : (
                  <p>
                    Files go directly into the connected folder. Choose a sync folder to group files
                    or keep only the latest version.
                  </p>
                )}
                <OctantSelectField
                  aria-label="File format"
                  disabled={busy}
                  value={target.format}
                  options={ArtifactOutputFormat.literals.map((id) => ({
                    id,
                    label:
                      id === "auto"
                        ? "Choose by artifact type"
                        : id === "original"
                          ? "Original media"
                          : id === "bundle"
                            ? "Octant bundle with provenance"
                            : id.toUpperCase(),
                  }))}
                  onValueChange={(value) => {
                    const format = ArtifactOutputFormat.literals.find((id) => id === value);
                    if (format) update(index, { ...target, format });
                  }}
                />
                <OctantSelectField
                  aria-label="When to save"
                  disabled={busy}
                  value={target.cadence}
                  options={Object.entries(cadence).map(([id, label]) => ({
                    id,
                    label,
                    disabled: id === "latest" && dest?.online === true,
                  }))}
                  onValueChange={(value) => {
                    if (value === "latest" || value === "versioned" || value === "manual")
                      update(index, { ...target, cadence: value });
                  }}
                />
                {index > 0 ? (
                  <OctantButton
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() =>
                      onChange({ ...rule, targets: rule.targets.filter((_, i) => i !== index) })
                    }
                  >
                    Remove extra copy
                  </OctantButton>
                ) : null}
              </div>
            );
          })}
          {unused && rule.targets.length < 8 ? (
            <OctantButton
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() =>
                onChange({ ...rule, targets: [...rule.targets, defaultTarget(unused)] })
              }
            >
              Add extra copy
            </OctantButton>
          ) : null}
          <label>
            <OctantCheckbox
              disabled={busy}
              checked={rule.keepMirror}
              onChange={(e) => onChange({ ...rule, keepMirror: e.target.checked })}
            />
            Also keep existing file mirroring
          </label>
        </>
      ) : (
        <p>
          Off prevents less specific rules from saving these artifacts.{" "}
          {rule.keepMirror
            ? "Existing file mirroring continues."
            : "Existing file mirroring also stays off."}
        </p>
      )}
    </>
  );
}
