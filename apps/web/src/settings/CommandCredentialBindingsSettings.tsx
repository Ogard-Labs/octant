import { OctantAlert } from "../ui/base/OctantAlert";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { CommandCredentialsClient } from "@octant/client-runtime/command-credentials-client";
import {
  decodeCommandCredentialCommand,
  type CommandCredentialBinding,
  type CommandCredentialResult,
} from "@octant/contracts/command-credentials";
import { useNumberedNames, useSettingsDisplay } from "../privacy/displayMask";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantButton } from "../ui/base/OctantButton";
import {
  OctantField,
  OctantFieldDescription,
  OctantFieldError,
  OctantFieldLabel,
} from "../ui/base/OctantField";
import { SettingAnchor, SettingsCompactRow, SettingsEmptyRow, SettingsSection } from "./primitives";
import { SettingsFormDialog } from "./SettingsFormDialog";
import "../credentials/credentialRequests.css";

const EMPTY_DRAFT = {
  label: "",
  executable: "",
  args: "",
  directory: "",
  account: "",
  environment: "",
  timeout: "60",
};

export function CommandCredentialBindingsSettings(props: {
  readonly client: CommandCredentialsClient | undefined;
  /** No store is linked, so the section is drawn only to take a saved command away. */
  readonly hiddenWhileEmpty?: boolean;
  readonly projectNames: ReadonlyMap<string, string>;
}) {
  const display = useSettingsDisplay();
  const clientIdentity = useRef({ client: props.client });
  if (clientIdentity.current.client !== props.client)
    clientIdentity.current = { client: props.client };
  const id = useId();
  const [bindings, setBindings] = useState<ReadonlyArray<CommandCredentialBinding>>([]);
  const bindingName = useNumberedNames(
    bindings.map((binding) => binding.bindingId),
    (number) => `Command ${number}`,
  );
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [project, setProject] = useState("");
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [adding, setAdding] = useState(false);
  // Save stays solid: pressed with no Project chosen, the Project field says
  // so under itself. Held grey beside an outlined Cancel, it gave no reason.
  const [projectMissing, setProjectMissing] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const accept = (result: CommandCredentialResult) => {
    if (result.kind === "command-credential-view") {
      setBindings(result.bindings);
      setMessage(undefined);
    } else if (result.kind === "command-credential-refused") {
      setBindings([]);
      setMessage(result.message);
    }
  };
  useEffect(() => {
    const abort = new AbortController();
    setBindings([]);
    setAdding(false);
    setDraft(EMPTY_DRAFT);
    setProject("");
    setProjectMissing(false);
    setBusy(false);
    setMessage(undefined);
    void props.client
      ?.read(undefined, abort.signal)
      .then((result) => {
        if (!abort.signal.aborted) accept(result);
      })
      .catch(() => {
        if (!abort.signal.aborted) setMessage("Credential commands could not be read.");
      });
    return () => abort.abort();
  }, [props.client]);
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (props.client === undefined || busy || display.enabled) return;
    if (project === "" || !props.projectNames.has(project)) {
      setProjectMissing(true);
      document.getElementById(`${id}-project`)?.focus();
      return;
    }
    // Build the request from the original draft, never a display value.
    const text = (name: keyof typeof draft) => draft[name].trim();
    const captured = clientIdentity.current;
    setBusy(true);
    setMessage(undefined);
    try {
      const environment = text("environment")
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const match =
            /^([A-Z_][A-Z0-9_]*)=op:\/\/([a-z0-9]{26})\/([a-z0-9]{26})\/(?:([A-Za-z0-9_-]+)\/)?([A-Za-z0-9_-]+)$/i.exec(
              line.trim(),
            );
          if (match === null) throw Error("reference");
          return {
            name: match[1],
            vaultId: match[2],
            itemId: match[3],
            ...(match[4] === undefined ? {} : { sectionId: match[4] }),
            fieldId: match[5],
          };
        });
      const command = decodeCommandCredentialCommand({
        kind: "save",
        definition: {
          label: text("label"),
          projectId: project,
          executable: text("executable"),
          args: text("args") === "" ? [] : text("args").split("\n"),
          directory: text("directory"),
          accountId: text("account"),
          environment,
          timeoutMs: Number(text("timeout")) * 1000,
        },
      });
      const result = await props.client.execute(command);
      if (clientIdentity.current !== captured) return;
      accept(result);
      if (result.kind === "command-credential-view") {
        setDraft(EMPTY_DRAFT);
        setAdding(false);
      }
    } catch {
      if (clientIdentity.current !== captured) return;
      setMessage(
        "Use a Project, an absolute executable, an account ID and 1–8 ENV=op://vaultID/itemID/[sectionID/]fieldID mappings. Enter references, never values.",
      );
    } finally {
      if (clientIdentity.current === captured) setBusy(false);
    }
  };
  if (props.client === undefined) return null;
  if (props.hiddenWhileEmpty === true && bindings.length === 0 && message === undefined)
    return null;
  const remove = (binding: CommandCredentialBinding) => {
    if (display.enabled) return;
    const captured = clientIdentity.current;
    setBusy(true);
    void props.client
      ?.execute({
        kind: "remove",
        bindingId: binding.bindingId,
        expectedRevision: binding.revision,
      })
      .then((result) => {
        if (clientIdentity.current === captured) accept(result);
      })
      .catch(() => {
        if (clientIdentity.current === captured) setMessage("The binding could not be removed.");
      })
      .finally(() => {
        if (clientIdentity.current === captured) setBusy(false);
      });
  };
  const field = (name: keyof typeof draft) => ({
    name,
    ...display.field(
      draft[name],
      (value) => setDraft((current) => ({ ...current, [name]: value })),
      "secret",
    ),
  });
  const problem =
    message === undefined || !display.enabled ? message : "The credential command request failed.";
  // The form is long and used rarely, so it waits behind its row in the
  // shared Settings form dialog; every field, check and save is as it was.
  return (
    <SettingsSection
      title="Credential commands"
      description="A command you save for a Project, which an agent can ask to run with your passwords and keys. Every run asks you for the secrets and for the command. With Strict on, the command stays inside the thread’s limits, at Full access too. None can run at Plan."
      actions={
        <OctantButton
          disabled={busy || display.enabled}
          onClick={() => {
            setMessage(undefined);
            setAdding(true);
          }}
          ref={opener}
          size="sm"
          type="button"
          variant="secondary"
        >
          New command…
        </OctantButton>
      }
    >
      {/* New command… heads the section, as Add ACP agent heads its own, and
          an empty list is the one grey line every empty list is: a row named
          "Credential commands" saying "None saved." was a third empty look on
          the page beside "No thread has an active secret." */}
      <SettingAnchor className="setgroup" landsOn="section" settingId="credential-commands">
        {bindings.length === 0 ? (
          <SettingsEmptyRow>No credential command saved.</SettingsEmptyRow>
        ) : null}
        {bindings.map((binding) => (
          <SettingsCompactRow
            detail={
              display.enabled ? undefined : (
                <code className="credential-request-code">
                  {binding.definition.executable}{" "}
                  {binding.definition.args.map((arg) => JSON.stringify(arg)).join(" ")}
                </code>
              )
            }
            key={binding.bindingId}
            label={bindingName(binding.bindingId, binding.definition.label)}
            meta={
              display.enabled
                ? "Binding details hidden"
                : `${
                    props.projectNames.get(String(binding.definition.projectId)) ?? "Project"
                  } · Account ${binding.definition.accountId} · op ${binding.credentialVersion}`
            }
          >
            <OctantButton
              aria-label={`Remove ${bindingName(binding.bindingId, binding.definition.label)}`}
              disabled={busy || display.enabled}
              onClick={() => remove(binding)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Remove binding
            </OctantButton>
          </SettingsCompactRow>
        ))}
      </SettingAnchor>
      {problem === undefined || adding ? null : <OctantAlert tone="danger">{problem}</OctantAlert>}
      <SettingsFormDialog
        description="A fixed command the agent may run with credentials from 1Password. Enter references, never values."
        onClose={() => {
          setAdding(false);
          setDraft(EMPTY_DRAFT);
          setMessage(undefined);
          setProjectMissing(false);
        }}
        onSubmit={(event) => void save(event)}
        open={adding}
        pending={busy}
        problem={problem === undefined ? undefined : <OctantFieldError>{problem}</OctantFieldError>}
        submitDisabled={display.enabled}
        reason="Command details are hidden."
        restoreFocus={opener}
        submitLabel={busy ? "Verifying…" : "Save command binding"}
        title="New credential command"
      >
        <OctantField>
          <OctantFieldLabel htmlFor={`${id}-project`}>Project</OctantFieldLabel>
          <OctantSelectField
            {...(projectMissing ? { "aria-describedby": `${id}-project-error` } : {})}
            id={`${id}-project`}
            key={String(display.enabled)}
            disabled={display.enabled}
            value={display.enabled ? "" : project}
            onValueChange={(value) => {
              setProject(value);
              setProjectMissing(false);
            }}
            placeholder={display.enabled ? "Project hidden" : "Choose a Project"}
            options={
              display.enabled ? [] : [...props.projectNames].map(([id, label]) => ({ id, label }))
            }
          />
          {projectMissing ? (
            <OctantFieldError id={`${id}-project-error`}>Choose a Project.</OctantFieldError>
          ) : null}
        </OctantField>
        <OctantField>
          <OctantFieldLabel htmlFor={`${id}-label`}>Command name</OctantFieldLabel>
          <OctantInput
            autoComplete="off"
            id={`${id}-label`}
            {...field("label")}
            required
            maxLength={80}
          />
        </OctantField>
        <OctantField>
          <OctantFieldLabel htmlFor={`${id}-executable`}>Recipient executable</OctantFieldLabel>
          <OctantInput
            autoComplete="off"
            id={`${id}-executable`}
            {...field("executable")}
            required
            placeholder="/absolute/path/to/client"
          />
        </OctantField>
        <OctantField>
          {/* Short labels with their detail under the field: a label carrying
              its format wrapped onto two lines in the dialog. */}
          <OctantFieldLabel htmlFor={`${id}-args`}>Fixed arguments</OctantFieldLabel>
          <OctantTextarea
            aria-describedby={`${id}-args-help`}
            id={`${id}-args`}
            {...field("args")}
            rows={3}
          />
          <OctantFieldDescription id={`${id}-args-help`}>One per line.</OctantFieldDescription>
        </OctantField>
        <OctantField>
          <OctantFieldLabel htmlFor={`${id}-directory`}>Directory in the Project</OctantFieldLabel>
          <OctantInput
            aria-describedby={`${id}-directory-help`}
            autoComplete="off"
            id={`${id}-directory`}
            {...field("directory")}
          />
          <OctantFieldDescription id={`${id}-directory-help`}>
            Empty runs it at the Project&apos;s root.
          </OctantFieldDescription>
        </OctantField>
        <OctantField>
          <OctantFieldLabel htmlFor={`${id}-account`}>1Password account ID</OctantFieldLabel>
          <OctantInput
            autoComplete="off"
            id={`${id}-account`}
            {...field("account")}
            required
            minLength={26}
            maxLength={26}
          />
        </OctantField>
        <OctantField>
          <OctantFieldLabel htmlFor={`${id}-environment`}>Credential references</OctantFieldLabel>
          <OctantTextarea
            aria-describedby={`${id}-environment-help`}
            id={`${id}-environment`}
            {...field("environment")}
            required
            rows={4}
            spellCheck={false}
          />
          <OctantFieldDescription id={`${id}-environment-help`}>
            {display.enabled ? "One mapping per line." : "One ENV=op://… mapping per line."}
          </OctantFieldDescription>
        </OctantField>
        <OctantField>
          <OctantFieldLabel htmlFor={`${id}-timeout`}>Run timeout</OctantFieldLabel>
          <OctantInput
            aria-describedby={`${id}-timeout-help`}
            id={`${id}-timeout`}
            {...field("timeout")}
            type={display.enabled ? "text" : "number"}
            min={1}
            max={300}
            required
          />
          <OctantFieldDescription id={`${id}-timeout-help`}>
            Seconds, at most 300.
          </OctantFieldDescription>
        </OctantField>
        <p className="oct-meta">
          The recipient and its descendants receive these credentials. Full access with Strict off
          permits ordinary file and network access; Strict and other supported postures keep the
          recipient OS-confined with per-command network rules while the credential tool
          authenticates outside its sandbox. Choose an executable you trust. Output concealment
          cannot prevent deliberate disclosure. A supported local op 2 CLI is pinned when saved;
          replacing either executable requires a new binding.
        </p>
      </SettingsFormDialog>
    </SettingsSection>
  );
}
